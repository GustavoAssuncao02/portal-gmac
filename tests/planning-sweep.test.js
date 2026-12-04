import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { notificationDefaults, notificationPreference } from '../server/notificationRules.js'
import { addDays, dayStart, localDay } from '../server/planningRules.js'

// O planejamento que se ajusta sozinho (2026-12-03), through the portal: the padlock, what a person places, the notices and
// the holidays. The days are the working days of a week ahead, so the test runs on any day.
const at = (date, time) => Date.parse(`${date}T${time}:00-03:00`)
const iso = (date, time) => new Date(at(date, time)).toISOString()
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay()
// A Monday at least a week ahead, whose week (and the next) has no holiday of its own in the list.
async function setup(t) {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const call = (...args) => fixture.adminRequest(...args)
  let monday = addDays(localDay(Date.now()), 7)
  while (weekdayOf(monday) !== 1) monday = addDays(monday, 1)
  const day = (index) => addDays(monday, index)
  await fixture.mutateStore((store) => {
    store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }, { id: 'freza', name: 'Freza 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }]
    // Every holiday of these weeks is answered as worked: the test is about the days of the plan.
    store.planningHolidayAnswers = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [addDays(monday, index), { work: true }]))
  })
  const makeOrder = async (deadline = addDays(monday, 25), turningMinutes = 240) => {
    const offer = (await call('/offers', 'POST', { ...offerDraft, quantity: 10, deadline })).data.item
    await call(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', strictProcess: true, stages: ['turning', 'milling'], stageTimes: { turning: turningMinutes, milling: 120 }, stageResources: { turning: { type: 'machine', id: 'torno' }, milling: { type: 'machine', id: 'freza' } } })
    await call(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await call(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  const operate = (code, fields, event) => fixture.mutateStore((store) => {
    const order = store.orders.find((item) => item.code === code)
    order.operation = { status: 'waiting', stages: [{ key: 'turning', code: 'turning', name: 'Tornearia' }, { key: 'milling', code: 'milling', name: 'Freza' }], stageCounts: {}, stageTimeMs: {}, activeSessions: [], ...order.operation, ...fields }
    order.operationEvents = [...order.operationEvents || [], ...event ? [event] : []]
  })
  const plan = async (code, stageCode, resourceId, start, minutes) => {
    const result = await call('/planning/blocks', 'POST', { orderCode: code, stageCode, resourceType: 'machine', resourceId, start, minutes })
    assert.equal(result.status, 201, result.data?.message)
    await fixture.mutateStore((store) => { const block = store.planningBlocks.find((item) => item.id === result.data.item.id); block.createdAt = block.updatedAt = new Date(dayStart(monday) - 86400000).toISOString() })
    return result.data.item
  }
  const blocks = () => fixture.mutateStore((store) => structuredClone(store.planningBlocks))
  const notices = () => fixture.mutateStore((store) => structuredClone((store.operationalNotifications || []).filter((item) => String(item.type).startsWith('planning-'))))
  return { fixture, call, day, makeOrder, operate, plan, blocks, notices }
}

test('automatic planning: an early stage pulls the next one, a late one pushes it, the padlock holds and the moves are listed', async (t) => {
  const { fixture, call, day, makeOrder, operate, plan, blocks, notices } = await setup(t)
  const order = await makeOrder()
  const turning = await plan(order.code, 'turning', 'torno', iso(day(0), '08:00'), 240)
  const milling = await plan(order.code, 'milling', 'freza', iso(day(0), '13:00'), 120)
  assert.deepEqual(await fixture.planningSweep(at(day(0), '07:45')), [], 'on time, nothing moves')

  // Tornearia done at 10:00 (planned until 12:00): Freza goes from 13:00 to 11:00.
  await operate(order.code, { stageCounts: { turning: 10, milling: 0 } }, { type: 'stage_progress', stageKey: 'turning', stageTotal: 10, at: iso(day(0), '10:00') })
  assert.equal((await fixture.planningSweep(at(day(0), '10:01'))).length, 1)
  let current = (await blocks()).find((item) => item.id === milling.id)
  assert.equal(current.start, iso(day(0), '11:00'))
  assert.equal(current.plan.cause.kind, 'early')
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:02')), [], 'the same moment again changes nothing')
  const moves = (await call('/planning/moves')).data.items
  assert.deepEqual(moves.map((item) => [item.orderCode, item.stageCode, item.resourceName, item.from, item.to, item.cause.kind]), [[order.code, 'milling', 'Freza 01', iso(day(0), '13:00'), iso(day(0), '11:00'), 'early']])

  // Saving the block without changing its time keeps it following the plan; a person moving it makes it theirs.
  const body = (fields = {}) => ({ orderCode: order.code, stageCode: 'milling', resourceType: 'machine', resourceId: 'freza', start: iso(day(0), '11:00'), minutes: 120, ...fields })
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ quantity: 10 }))).status, 200)
  assert.ok((await blocks()).find((item) => item.id === milling.id).plan, 'the same place: still following')
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:03')), [])
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ start: iso(day(0), '15:00') }))).status, 200)
  // The test runs before these days: the time the person placed it is theirs too.
  await fixture.mutateStore((store) => { store.planningBlocks.find((item) => item.id === milling.id).updatedAt = iso(day(0), '10:04') })
  current = (await blocks()).find((item) => item.id === milling.id)
  assert.deepEqual([current.plan, current.locked], [undefined, undefined])
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:04')), [], 'placed by a person after the stage was done: it stays')

  // The padlock: the late stage of another OS on the machine does not move it.
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ start: iso(day(0), '15:00'), locked: true }))).status, 200)
  assert.equal((await blocks()).find((item) => item.id === milling.id).locked, true)
  assert.equal((await call(`/planning?from=${day(0)}`)).data.blocks.find((item) => item.id === milling.id).locked, true)
  assert.equal((await notices()).length, 0)
  assert.equal((await call(`/planning/blocks/${turning.id}`, 'DELETE')).status, 204)
})

test('automatic planning: a late stage pushes the next ones past the delivery day, with one notice that can be turned off', async (t) => {
  const { fixture, call, day, makeOrder, operate, plan, blocks, notices } = await setup(t)
  const order = await makeOrder(day(1), 60)
  await plan(order.code, 'turning', 'torno', iso(day(1), '13:00'), 60)
  const milling = await plan(order.code, 'milling', 'freza', iso(day(1), '15:30'), 120)
  // Tornearia should end at 14:00; somebody has been on it since 13:00 and no piece is done at 15:20: an hour more.
  await operate(order.code, { stageCounts: { turning: 0, milling: 0 }, activeSessions: [{ id: 's', employeeName: 'ANA', stageKey: 'turning', startedAt: iso(day(1), '13:00'), stageSince: iso(day(1), '13:00') }] })
  assert.equal((await fixture.planningSweep(at(day(1), '15:20'))).length, 1)
  // It ends at 16:30 at best: Freza has an hour of the day and goes on the next working day.
  const pieces = (await blocks()).filter((item) => item.stageCode === 'milling').sort((left, right) => left.start.localeCompare(right.start))
  assert.deepEqual(pieces.map((item) => [item.start, item.minutes]), [[iso(day(1), '16:30'), 60], [iso(day(2), '07:30'), 60]])
  assert.equal(pieces[0].id, milling.id)
  const shown = (await call(`/planning?from=${day(1)}&to=${day(2)}`)).data.blocks.filter((item) => item.stageCode === 'milling')
  assert.deepEqual(shown.map((item) => item.pastDeadline).sort(), [false, true], 'only what goes past the delivery day is marked')
  const list = await notices()
  assert.equal(list.length, 1)
  assert.equal(list[0].type, 'planning-deadline')
  assert.match(list[0].description, new RegExp(`${order.code}.*às 08:30`))
  // Later still: pushed again, but the notice is given once per deadline.
  assert.ok((await fixture.planningSweep(at(day(1), '15:50'))).length)
  assert.equal((await notices()).length, 1)
  // Both notices follow the same choice of Configurações, on by default.
  assert.deepEqual([notificationPreference['planning-deadline'], notificationPreference['planning-holiday'], notificationDefaults.planningNotices], ['planningNotices', 'planningNotices', true])
})

test('automatic planning: holidays wait for an answer, are skipped meanwhile with a notice and are used once somebody says so', async (t) => {
  const { fixture, call, day, makeOrder, operate, plan, blocks, notices } = await setup(t)
  const order = await makeOrder(undefined, 60), today = localDay(Date.now())
  assert.equal((await call('/planning/holidays', 'POST', { date: addDays(today, -1), name: 'Ontem' })).status, 400)
  assert.equal((await call('/planning/holidays', 'POST', { date: day(5), name: 'Sábado' })).status, 400, 'not a working day')
  assert.equal((await call('/planning/holidays', 'POST', { date: day(1), name: '  ' })).status, 400)
  const added = await call('/planning/holidays', 'POST', { date: day(1), name: 'Feriado municipal' })
  assert.equal(added.status, 201, added.data?.message)
  assert.equal((await call('/planning/holidays', 'POST', { date: day(1), name: 'De novo' })).status, 409)
  // Takes the answer back: nobody answered.
  assert.equal((await call(`/planning/holidays/${day(1)}`, 'PUT', { work: null })).data.items.find((item) => item.date === day(1)).work, null)
  assert.equal((await call(`/planning/holidays/${day(2)}`, 'PUT', { work: true })).status, 404, 'not a holiday')
  assert.equal((await call(`/planning/holidays/${day(1)}`, 'PUT', { work: 'sim' })).status, 400)

  await plan(order.code, 'turning', 'torno', iso(day(0), '13:00'), 60)
  const milling = await plan(order.code, 'milling', 'freza', iso(day(0), '15:30'), 120)
  await operate(order.code, { stageCounts: { turning: 0, milling: 0 }, activeSessions: [{ id: 's', employeeName: 'ANA', stageKey: 'turning', startedAt: iso(day(0), '13:00'), stageSince: iso(day(0), '13:00') }] })
  await fixture.planningSweep(at(day(0), '15:20'))
  const starts = async () => (await blocks()).filter((item) => item.stageCode === 'milling').map((item) => item.start).sort()
  assert.deepEqual(await starts(), [iso(day(0), '16:30'), iso(day(2), '07:30')], 'the unanswered holiday is skipped')
  const list = await notices()
  assert.deepEqual(list.map((item) => item.type), ['planning-holiday'])
  assert.match(list[0].description, /Feriado municipal/)
  // Somebody says the factory works that day: the rest goes there. `Não` takes it out again.
  await call(`/planning/holidays/${day(1)}`, 'PUT', { work: true })
  await fixture.planningSweep(at(day(0), '15:21'))
  assert.deepEqual(await starts(), [iso(day(0), '16:30'), iso(day(1), '07:30')])
  await call(`/planning/holidays/${day(1)}`, 'PUT', { work: false })
  await fixture.planningSweep(at(day(0), '15:22'))
  assert.deepEqual(await starts(), [iso(day(0), '16:30'), iso(day(2), '07:30')])
  assert.equal((await notices()).length, 1)

  // Planejar OS: an answered "não" is skipped by the suggestions; one nobody answered is the screen's to ask.
  const other = await makeOrder()
  const batch = (start) => call('/planning/blocks/batch', 'POST', { items: [{ orderCode: other.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start, minutes: 60, suggested: true }] })
  assert.equal((await batch(iso(day(1), '07:30'))).data.items[0].start, iso(day(2), '07:30'))
  assert.equal((await call(`/planning/holidays/${day(1)}`, 'DELETE')).status, 200)
  assert.equal((await call(`/planning/holidays/${day(1)}`, 'DELETE')).status, 404)
  assert.ok(milling.id)
})
