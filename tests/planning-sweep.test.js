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

  // Tornearia done at 10:00 (planned until the lunch): Freza, right after it, goes from 13:00 to 10:15, until the lunch, and
  // ends after it.
  await operate(order.code, { stageCounts: { turning: 10, milling: 0 } }, { type: 'stage_progress', stageKey: 'turning', stageTotal: 10, at: iso(day(0), '10:00') })
  assert.equal((await fixture.planningSweep(at(day(0), '10:01'))).length, 1)
  let current = (await blocks()).find((item) => item.id === milling.id)
  assert.deepEqual([current.start, current.minutes], [iso(day(0), '10:15'), 105])
  assert.deepEqual((await blocks()).filter((item) => item.stageCode === 'milling' && item.id !== milling.id).map((item) => [item.start, item.minutes]), [[iso(day(0), '13:00'), 15]])
  assert.equal(current.plan.cause.kind, 'early')
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:02')), [], 'the same moment again changes nothing')
  const moves = (await call('/planning/moves')).data.items
  assert.deepEqual(moves.map((item) => [item.orderCode, item.stageCode, item.resourceName, item.from, item.to, item.cause.kind]), [[order.code, 'milling', 'Freza 01', iso(day(0), '13:00'), iso(day(0), '10:15'), 'early']])

  // Saving the block without changing its time keeps it following the plan; a person moving it makes it theirs.
  const body = (fields = {}) => ({ orderCode: order.code, stageCode: 'milling', resourceType: 'machine', resourceId: 'freza', start: iso(day(0), '10:15'), minutes: 105, ...fields })
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ quantity: 10 }))).status, 200)
  assert.ok((await blocks()).find((item) => item.id === milling.id).plan, 'the same place: still following')
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:03')), [])
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ start: iso(day(0), '15:00') }))).status, 200)
  assert.deepEqual((await blocks()).filter((item) => item.stageCode === 'milling').map((item) => [item.start, item.minutes]), [[iso(day(0), '15:00'), 120]], 'moved by a person, what went on after the lunch comes along')
  // The test runs before these days: the time the person placed it is theirs too.
  await fixture.mutateStore((store) => { store.planningBlocks.find((item) => item.id === milling.id).updatedAt = iso(day(0), '10:04') })
  current = (await blocks()).find((item) => item.id === milling.id)
  assert.deepEqual([current.plan, current.locked], [undefined, undefined])
  assert.deepEqual(await fixture.planningSweep(at(day(0), '10:04')), [], 'placed by a person after the stage was done: it stays')

  // The padlock: the late stage of another OS on the machine does not move it.
  assert.equal((await call(`/planning/blocks/${milling.id}`, 'PUT', body({ start: iso(day(0), '15:00'), minutes: 120, locked: true }))).status, 200)
  assert.equal((await blocks()).find((item) => item.id === milling.id).locked, true)
  assert.equal((await call(`/planning?from=${day(0)}`)).data.blocks.find((item) => item.id === milling.id).locked, true)
  assert.equal((await notices()).length, 0)
  assert.equal((await call(`/planning/blocks/${turning.id}`, 'DELETE')).status, 204)
})

// 2026-12-04: a stage dragged earlier brings the next stage of the OS along, keeping the distance, and dragged back lets it go
// back; a stage moved by a person forgets what it had noted.
test('automatic planning: a stage dragged earlier brings the next one of the OS along, and back lets it go back', async (t) => {
  const { fixture, call, day, makeOrder, plan, blocks } = await setup(t)
  const order = await makeOrder()
  const turning = await plan(order.code, 'turning', 'torno', iso(day(0), '10:00'), 240)
  const milling = await plan(order.code, 'milling', 'freza', iso(day(0), '15:00'), 120)
  const move = (block, stageCode, resourceId, start, minutes) => call(`/planning/blocks/${block.id}`, 'PUT', { orderCode: order.code, stageCode, resourceType: 'machine', resourceId, start, minutes })
  assert.equal((await move(turning, 'turning', 'torno', iso(day(0), '08:00'), 240)).status, 200)
  let next = (await blocks()).find((item) => item.id === milling.id)
  assert.equal(next.after.turning.end, iso(day(0), '14:00'), 'the next stage notes where the torno ended')
  // The test runs before these days: the drag counts as made after the next stage was placed.
  await fixture.mutateStore((store) => { store.planningBlocks.find((item) => item.id === milling.id).after.turning.at = iso(day(0), '06:00') })
  assert.equal((await fixture.planningSweep(at(day(0), '07:00'))).length, 1)
  next = (await blocks()).find((item) => item.id === milling.id)
  assert.deepEqual([next.start, next.plan.cause.kind], [iso(day(0), '14:00'), 'order-early'], 'one working hour after it, as before, without the lunch')
  // Dragged back: the note stays as it was and the next stage goes back to its time.
  assert.equal((await move(turning, 'turning', 'torno', iso(day(0), '10:00'), 240)).status, 200)
  assert.equal((await blocks()).find((item) => item.id === milling.id).after.turning.end, iso(day(0), '14:00'))
  assert.equal((await fixture.planningSweep(at(day(0), '07:01'))).length, 1)
  assert.equal((await blocks()).find((item) => item.id === milling.id).start, iso(day(0), '15:00'))
  // Moved by a person: its own place, nothing noted.
  assert.equal((await move(milling, 'milling', 'freza', iso(day(0), '16:00'), 60)).status, 200)
  assert.equal((await blocks()).find((item) => item.id === milling.id).after, undefined)
})

// 2026-12-04 ("todas precisam vir junto"): a stage moved on its machine notes its place on the block right after it there
// (another OS); that one and the next stage of its OS come along, and go back when the stage goes back.
test('automatic planning: a stage moved earlier brings the next OS of the machine along, and back lets it go back', async (t) => {
  const { fixture, call, day, makeOrder, plan, blocks } = await setup(t)
  const first = await makeOrder(), second = await makeOrder()
  const turning = await plan(first.code, 'turning', 'torno', iso(day(0), '10:00'), 120)
  const next = await plan(second.code, 'turning', 'torno', iso(day(0), '13:00'), 120)
  const milling = await plan(second.code, 'milling', 'freza', iso(day(0), '15:00'), 60)
  const move = (block, orderCode, stageCode, resourceId, start, minutes) => call(`/planning/blocks/${block.id}`, 'PUT', { orderCode, stageCode, resourceType: 'machine', resourceId, start, minutes })
  const find = async (block) => (await blocks()).find((item) => item.id === block.id)
  assert.equal((await move(turning, first.code, 'turning', 'torno', iso(day(0), '08:00'), 120)).status, 200)
  const note = (await find(next)).afterMachine
  assert.deepEqual([note.orderCode, note.stageCode, note.start, note.end], [first.code, 'turning', iso(day(0), '10:00'), iso(day(0), '12:00')])
  assert.equal((await find(milling)).afterMachine, undefined, 'another machine: nothing noted')
  // The test runs before these days: the move counts as made after the blocks were placed.
  await fixture.mutateStore((store) => { store.planningBlocks.find((item) => item.id === next.id).afterMachine.at = iso(day(0), '06:00') })
  assert.equal((await fixture.planningSweep(at(day(0), '07:00'))).length, 2)
  assert.deepEqual([(await find(next)).start, (await find(next)).plan.cause.kind, (await find(milling)).start], [iso(day(0), '10:00'), 'machine-moved', iso(day(0), '13:00')])
  // Back to its place: the note stays as it was and they go back.
  assert.equal((await move(turning, first.code, 'turning', 'torno', iso(day(0), '10:00'), 120)).status, 200)
  assert.equal((await find(next)).afterMachine.start, iso(day(0), '10:00'))
  assert.equal((await fixture.planningSweep(at(day(0), '07:01'))).length, 2)
  assert.deepEqual([(await find(next)).start, (await find(milling)).start], [iso(day(0), '13:00'), iso(day(0), '15:00')])
  // Moved by a person: its own place, nothing noted.
  assert.equal((await move(next, second.code, 'turning', 'torno', iso(day(1), '08:00'), 120)).status, 200)
  assert.equal((await find(next)).afterMachine, undefined)
})

// 2026-12-04: no limit of days for a stage (OS-2026-0041, 3840 h, was refused with "até 14 dias"); Planejar OS splits it in
// the working hours. Only a time that can only be a typing mistake is refused.
test('planning: a long stage has no limit of days, it is split in the working hours', async (t) => {
  const { call, day, makeOrder } = await setup(t)
  const order = await makeOrder()
  const body = (minutes) => ({ items: [{ orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: iso(day(0), '07:30'), minutes, suggested: true }] })
  const result = await call('/planning/blocks/batch', 'POST', body(3840 * 60))
  assert.equal(result.status, 201, result.data?.message)
  const pieces = result.data.items
  assert.equal(pieces.reduce((sum, item) => sum + item.minutes, 0), 3840 * 60)
  assert.equal(pieces.length, 873, '44 hours a week, before and after the lunch, with the Friday until 16:30')
  assert.ok(pieces.every((item) => item.minutes <= 270 && [1, 2, 3, 4, 5].includes(new Date(Date.parse(item.start) - 3 * 3600000).getUTCDay())))
  const typo = await call('/planning/blocks/batch', 'POST', body(5000 * 60 + 1))
  assert.equal(typo.status, 400)
  assert.match(typo.data.message, /até 5\.000 horas/)
})

test('planning: the Expediente changed in Produtividade changes the suggestions and the holidays to answer', async (t) => {
  const { fixture, call, day, makeOrder } = await setup(t)
  const order = await makeOrder(), friday = day(4), saturday = day(5)
  const suggest = async () => {
    const result = await call('/planning/blocks/batch', 'POST', { items: [{ orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: iso(friday, '13:00'), minutes: 240, suggested: true }] })
    assert.equal(result.status, 201, result.data?.message)
    for (const item of result.data.items) await call(`/planning/blocks/${item.id}`, 'DELETE')
    return result.data.items.map((item) => [item.start, item.minutes])
  }
  assert.deepEqual(await suggest(), [[iso(friday, '13:00'), 210], [iso(day(7), '07:30'), 30]])
  assert.equal((await call('/planning/holidays', 'POST', { date: saturday, name: 'Aniversário da cidade' })).status, 400, 'nobody works on a Saturday')
  const normal = { start: '07:30', lunchStart: '12:00', lunchEnd: '13:00', end: '17:30' }
  const saved = await call('/productivity/schedule', 'PUT', { from: friday, week: [null, normal, normal, normal, normal, { ...normal, end: '15:00' }, { start: '07:30', end: '11:30' }] })
  assert.equal(saved.status, 200, saved.data?.message)
  assert.deepEqual(await suggest(), [[iso(friday, '13:00'), 120], [iso(saturday, '07:30'), 120]])
  assert.equal((await call('/planning/holidays', 'POST', { date: saturday, name: 'Aniversário da cidade' })).status, 201)
  const text = (await call(`/planning?from=${friday}`)).data.workHours
  assert.deepEqual([text.versions.length, text.versions[1].from, text.versions[1].week[5].end, text.versions[1].week[6]], [2, friday, 900, { start: 450, end: 690 }])
  await fixture.mutateStore((store) => { delete store.productivitySchedule })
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
