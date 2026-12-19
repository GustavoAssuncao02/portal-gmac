import assert from 'node:assert/strict'
import test from 'node:test'
import { adjustPlan } from '../server/planningAdjust.js'
import { ALL_DAY, WORK_HOURS, addDays, blockStart, causeText, clockTime, dayStart, localDay, placeEmergency } from '../server/planningRules.js'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// An emergency OS passes in front of the other ones (2026-12-19).
const D = '2026-12-02', N = '2026-12-03' // Wednesday, Thursday
const ms = (time, day = D) => Date.parse(`${day}T${time}:00-03:00`), at = (time, day) => new Date(ms(time, day)).toISOString()
const shown = (pieces) => pieces.map((piece) => `${localDay(piece.start).slice(8)} ${clockTime(piece.start)}-${clockTime(piece.end)}`).join(' | ')
const planned = (id, start, minutes, extra = {}) => ({ id, orderCode: `OS-${id}`, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start, minutes, status: 'planned', running: false, urgency: 'normal', ...extra })
const inUse = (id, start, minutes) => planned(id, start, minutes, { status: 'running', running: true })
const place = (blocks, options = {}) => { const result = placeEmergency({ blocks, orderCode: 'OS-E', from: ms('22:00'), minutes: 60, now: ms('22:00'), ...options }); return { at: shown(result.pieces), passed: result.passed.map((item) => item.id), stays: result.stays.map((item) => item.id) } }

test('where an emergency goes: after what the machine is doing, in front of what is planned, and after it with the arrow', () => {
  // The example of the request: the torno is in use until 04:00 and has another OS from 04:00 to 05:00.
  const night = [inUse('A', at('20:00'), 480), planned('B', at('04:00', N), 60)]
  for (const hours of [WORK_HOURS, ALL_DAY]) {
    assert.deepEqual(place(night, { hours }), { at: '03 04:00-05:00', passed: ['B'], stays: [] })
    assert.deepEqual(place(night, { hours, behind: ['B'] }), { at: '03 05:00-06:00', passed: [], stays: ['B'] }, 'the arrow: after B')
  }
  // Nothing at night on the machine: the suggestion keeps to the working hours, in front of the first OS of the day.
  assert.deepEqual(place([planned('B', at('07:30', N), 120)]), { at: '03 07:30-08:30', passed: ['B'], stays: [] })
  // A longer stage passes two OS; after the first one it passes only the second; after both, none.
  const day = [planned('B', at('08:00', N), 60), planned('C', at('09:00', N), 60)], from = ms('08:00', N)
  assert.deepEqual(place(day, { from, minutes: 90 }), { at: '03 08:00-09:30', passed: ['B', 'C'], stays: [] })
  assert.deepEqual(place(day, { from, minutes: 90, behind: ['B'] }), { at: '03 09:00-10:30', passed: ['C'], stays: ['B'] })
  assert.deepEqual(place(day, { from, minutes: 90, behind: ['B', 'C'] }), { at: '03 10:00-11:30', passed: [], stays: ['B', 'C'] })
  // What will already have started when the stage can start is not interrupted, unless it is chosen (the left arrow).
  assert.deepEqual(place(day, { from: ms('08:30', N) }), { at: '03 09:00-10:00', passed: ['C'], stays: ['B'] })
  assert.deepEqual(place(day, { from: ms('08:30', N), ahead: ['B'] }), { at: '03 08:30-09:30', passed: ['B', 'C'], stays: [] })
  // The padlock, another emergency and the OS itself are never passed; `passes`: only what the screen showed.
  for (const extra of [{ locked: true }, { urgency: 'emergency' }, { orderCode: 'OS-E' }]) assert.deepEqual(place([planned('B', at('08:00', N), 60, extra), day[1]], { from }), { at: '03 09:00-10:00', passed: ['C'], stays: [] })
  assert.deepEqual(place(day, { from, passes: ['C'] }), { at: '03 09:00-10:00', passed: ['C'], stays: [] })
  // A late stage somebody is on in the working hours says nothing about the night: the next working day.
  assert.equal(place([planned('A', at('08:00'), 240, { status: 'late', running: true })], { from: ms('16:00'), now: ms('16:00') }).at, '03 07:30-08:30')
})

const order = (code, stages, urgency = 'normal') => ({ code, quantity: 10, deadline: '2026-12-31', resources: { urgency, strictProcess: true, stages: Object.keys(stages), stageTimes: stages }, operation: { status: 'waiting', stages: Object.keys(stages).map((key) => ({ key, code: key, name: key })), stageCounts: {}, stageTimeMs: {}, activeSessions: [] }, operationEvents: [] })
const block = (id, orderCode, stageCode, machine, start, minutes, extra = {}) => ({ id, orderCode, stageCode, resourceType: 'machine', resourceId: machine, start, minutes, quantity: null, createdAt: at('08:00', '2026-12-01'), updatedAt: at('08:00', '2026-12-01'), ...extra })
const times = (blocks) => Object.fromEntries([...blocks].sort((left, right) => blockStart(left) - blockStart(right)).map((item) => [item.id, `${localDay(blockStart(item)).slice(8)} ${clockTime(blockStart(item))}`]))

test('the OS passed goes after the emergency, with what depends on it, and comes back when the emergency leaves the plan', () => {
  const orders = [order('OS-E', { turning: 60, milling: 60 }, 'emergency'), order('OS-B', { turning: 60, milling: 60 }), order('OS-C', { turning: 60 }), order('OS-D', { milling: 60 })]
  const blocks = [
    block('e1', 'OS-E', 'turning', 'torno', at('08:00'), 60), block('e2', 'OS-E', 'milling', 'freza', at('09:00'), 60),
    block('b1', 'OS-B', 'turning', 'torno', at('08:00'), 60, { passedBy: ['OS-E'] }), block('b2', 'OS-B', 'milling', 'freza', at('09:00'), 60, { passedBy: ['OS-E'] }),
    block('c1', 'OS-C', 'turning', 'torno', at('09:00'), 60), block('d1', 'OS-D', 'milling', 'freza', at('13:00'), 60),
  ]
  const run = (list, now = ms('07:00')) => adjustPlan({ blocks: list, orders, now, hours: WORK_HOURS })
  const result = run(blocks)
  assert.deepEqual(times(result.blocks), { e1: '02 08:00', e2: '02 09:00', b1: '02 09:00', c1: '02 10:00', b2: '02 10:00', d1: '02 13:00' }, 'the order of the agenda goes on behind the emergency')
  const cause = result.changes.find((item) => item.orderCode === 'OS-B' && item.stageCode === 'turning').cause
  assert.deepEqual(cause, { kind: 'emergency', orderCode: 'OS-E', stageCode: 'turning', stageName: 'Tornearia' })
  assert.equal(causeText(cause), 'a OS-E, emergencial, passou na frente (etapa Tornearia)')
  assert.equal(result.changes.find((item) => item.orderCode === 'OS-C').cause.kind, 'emergency', 'what is pushed along tells the same reason')
  assert.equal(run(result.blocks).changes.length, 0, 'it stays there')
  // Without the emergency in the plan, each one goes back to its time.
  const back = run(result.blocks.filter((item) => item.orderCode !== 'OS-E'))
  assert.deepEqual(times(back.blocks), { b1: '02 08:00', b2: '02 09:00', c1: '02 09:00', d1: '02 13:00' })
})

test('Planejar OS of an emergency: the preview changes nothing, the plan passes only what was shown, and the OS passed goes after it', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  await fixture.mutateStore((store) => { store.machines = ['torno', 'freza'].map((id) => ({ id, name: id === 'torno' ? 'Torno 01' : 'Freza 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 })); store.planningWorkHours = ALL_DAY })
  const create = async (service, urgency, deadline = offerDraft.deadline) => {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, deadline })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', urgency, stages: ['turning', 'milling'], stageTimes: { turning: 60, milling: 60 }, stageResources: { turning: { type: 'machine', id: 'torno' }, milling: { type: 'machine', id: 'freza' } } })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  const normal = await create('Bucha comum', 'normal'), urgent = await create('Eixo urgente', 'emergency')
  const day = addDays(localDay(Date.now()), 2), time = (hour) => new Date(dayStart(day) + hour * 3600000).toISOString()
  assert.deepEqual([...new Set((await fixture.adminRequest(`/planning?from=${day}`)).data.backlog.map((row) => row.orderCode))], [urgent.code, normal.code], 'the emergency first')
  const stage = (code, stageCode, hour, extra = {}) => ({ orderCode: code, stageCode, resourceType: 'machine', resourceId: stageCode === 'turning' ? 'torno' : 'freza', start: time(hour), minutes: 60, suggested: true, ...extra })
  const first = (await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [stage(normal.code, 'turning', 4), stage(normal.code, 'milling', 5)] })).data.items
  const blocks = async () => Object.fromEntries((await fixture.adminRequest(`/planning?from=${day}`)).data.blocks.map((item) => [`${item.orderCode === normal.code ? 'normal' : 'urgent'} ${item.stageCode}`, clockTime(blockStart(item))]))

  const items = [stage(urgent.code, 'turning', 4, { passing: [first[0].id] }), stage(urgent.code, 'milling', 5, { passing: [first[1].id] })]
  const preview = await fixture.adminRequest('/planning-preview', 'POST', { items })
  assert.equal(preview.status, 200, preview.data?.message)
  assert.deepEqual(preview.data.moves.map((move) => [move.orderCode, move.stageCode, move.resourceKey, move.resourceName, clockTime(move.from[0].start), clockTime(move.to[0].start), move.causedBy]), [[normal.code, 'turning', 'machine:torno', 'Torno 01', '04:00', '05:00', 'turning'], [normal.code, 'milling', 'machine:freza', 'Freza 01', '05:00', '06:00', 'milling']])
  assert.deepEqual(await blocks(), { 'normal turning': '04:00', 'normal milling': '05:00' }, 'nothing is saved')
  assert.equal((await fixture.request('/planning-preview', 'POST', { items }, { Authorization: `Bearer ${fixture.operatorToken}` })).status, 401)

  // An OS the screen did not show is not passed: the stage goes after it. By hand on it, refused; a normal OS never passes.
  const unseen = await fixture.adminRequest('/planning-preview', 'POST', { items: [stage(urgent.code, 'turning', 4)] })
  assert.deepEqual(unseen.data.moves, [])
  assert.equal((await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [stage(urgent.code, 'turning', 4, { suggested: false })] })).status, 409)

  const saved = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items })
  assert.equal(saved.status, 201, saved.data?.message)
  assert.deepEqual(saved.data.items.map((item) => clockTime(blockStart(item))), ['04:00', '05:00'])
  await fixture.planningSweep()
  assert.deepEqual(await blocks(), { 'urgent turning': '04:00', 'normal turning': '05:00', 'urgent milling': '05:00', 'normal milling': '06:00' }, 'as the preview said')
  // Taken out of the plan, the emergency passes nothing any more.
  for (const item of saved.data.items) assert.equal((await fixture.adminRequest(`/planning/blocks/${item.id}`, 'DELETE')).status, 204)
  await fixture.planningSweep()
  assert.deepEqual(await blocks(), { 'normal turning': '04:00', 'normal milling': '05:00' })
  await fixture.mutateStore((store) => { assert.ok(store.planningBlocks.every((item) => !item.passedBy)) })
})
