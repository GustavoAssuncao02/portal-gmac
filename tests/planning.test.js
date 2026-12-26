import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { ALL_DAY, DAY_MS, LATE_GRACE_MS, SLOT_MS, WORK_HOURS, addDays, blockOccupancy, blockState, clashWith, clockTime, dayStart, firstFree, handPieces, holdReason, isWorkday, localDay, orderForecast, planningBacklog, planningSnapshot, scheduleHours, workBetween, workHoursText, workPieces } from '../server/planningRules.js'
import { DEFAULT_WEEK, scheduleVersions } from '../server/productivityRules.js'

const at = (date, time) => new Date(Date.parse(`${date}T${time}:00-03:00`)).toISOString()

test('planning: blocks per machine on the 15-minute grid, what is left to plan, live status and the operator queue by sector', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  // The suggestions keep to the working hours; the test, which runs on any day and at any time, uses the whole day.
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }, { id: 'plasma', name: 'Plasma 01', sectors: ['Caldeiraria'], sector: 'Caldeiraria', hourlyRate: 90 }]; store.planningWorkHours = ALL_DAY })
  const usinagem = (await fixture.adminRequest('/sectors', 'POST', { name: 'Usinagem' })).data.item
  const ana = (await fixture.adminRequest('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', sectorIds: [usinagem.id] })).data.item
  const bruno = (await fixture.adminRequest('/employees', 'POST', { name: 'Bruno Teste', cpf: '00000000002' })).data.item
  // The labor service of Usinagem (the default Tornearia): Ana's sector queue shows it. The list comes by name, so it is picked by name.
  const service = (await fixture.adminRequest('/labor-services')).data.items.find((item) => item.name === 'Tornearia')
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 10 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning', 'painting'], stageTimes: { turning: 120, painting: 60 }, stageResources: { turning: { type: 'machine', id: 'torno' } } })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offerDraft.deadline } })
  const order = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item

  const today = localDay(Date.now()), tomorrow = addDays(today, 1)
  assert.equal((await fixture.request(`/planning?from=${today}`, 'GET', undefined, operator)).status, 401, 'the plan is for the administrative portal')
  assert.equal((await fixture.adminRequest(`/planning?from=${today}&to=${addDays(today, 70)}`)).status, 400)
  let plan = (await fixture.adminRequest(`/planning?from=${tomorrow}`)).data
  assert.deepEqual(plan.backlog.map((row) => [row.stageCode, row.toPlanMinutes, row.suggested?.id ?? null]), [['turning', 120, 'torno'], ['painting', 60, null]])
  assert.deepEqual(plan.resources.find((item) => item.id === 'torno').sectors, ['Usinagem'])

  const block = (fields) => ({ orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: at(tomorrow, '08:00'), minutes: 120, ...fields })
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ start: at(tomorrow, '08:07') }))).status, 400, 'the start is on the 15-minute grid')
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ stageCode: 'milling' }))).status, 400)
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ resourceId: 'nada' }))).status, 400)
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ minutes: 0 }))).status, 400)
  // Tornearia is made on the Torno, as defined in the OS: the plan cannot put it on another machine.
  const elsewhere = await fixture.adminRequest('/planning/blocks', 'POST', block({ resourceId: 'plasma' }))
  assert.equal(elsewhere.status, 400)
  assert.match(elsewhere.data.message, /Tornearia .* é feita em Torno 01/)
  const first = (await fixture.adminRequest('/planning/blocks', 'POST', block())).data.item
  assert.ok(first.id && first.createdBy)
  const clash = await fixture.adminRequest('/planning/blocks', 'POST', block({ start: at(tomorrow, '09:30'), stageCode: 'painting' }))
  assert.equal(clash.status, 409)
  const dayOf = (day) => day.split('-').reverse().slice(0, 2).join('/')
  assert.equal(clash.data.message, `Horário indisponível para a etapa Pintura da ${order.code} às 09:30 de ${dayOf(tomorrow)}. A máquina Torno 01 está reservada para a ${order.code} (etapa Tornearia) das 08:00 às 10:00. Primeiro horário livre da máquina Torno 01 para essa etapa: 10:00 de ${dayOf(tomorrow)}.`)
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ start: at(tomorrow, '10:00'), stageCode: 'painting', minutes: 30 }))).status, 201, 'right after the previous one')
  // Labor services are people: blocks may overlap.
  for (let index = 0; index < 2; index += 1) assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', block({ resourceType: 'labor-service', resourceId: service.id, stageCode: 'painting', minutes: 15 }))).status, 201)

  plan = (await fixture.adminRequest(`/planning?from=${tomorrow}`)).data
  assert.equal(plan.blocks.length, 4)
  assert.ok(plan.blocks.every((item) => item.status === 'planned' && item.service === offerDraft.service.toUpperCase() && item.stageName))
  assert.deepEqual(plan.backlog.map((row) => row.stageCode), [], 'turning (120 min) and painting (60 min) are fully planned')
  assert.equal((await fixture.adminRequest(`/planning/blocks/${first.id}`, 'PUT', block({ start: at(tomorrow, '09:45') }))).status, 409, 'moving onto the next block')
  assert.equal((await fixture.adminRequest(`/planning/blocks/${first.id}`, 'PUT', block({ start: at(tomorrow, '06:00') }))).status, 200)
  assert.equal((await fixture.adminRequest(`/planning?from=${tomorrow}`)).data.blocks.find((item) => item.id === first.id).end, at(tomorrow, '08:00'))

  // Planejar OS: the stages go together, all or none, each one checked against the plan and the others.
  const later = addDays(today, 5)
  const both = (paintingAt) => ({ items: [block({ start: at(later, '08:00') }), block({ stageCode: 'painting', start: at(later, paintingAt), minutes: 60 })] })
  const crossed = await fixture.adminRequest('/planning/blocks/batch', 'POST', both('09:00'))
  assert.equal(crossed.status, 409)
  assert.match(crossed.data.message, /A máquina Torno 01 está reservada para a/)
  assert.equal((await fixture.adminRequest(`/planning?from=${later}`)).data.blocks.length, 0, 'nothing of a refused batch is kept')
  assert.equal((await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [] })).status, 400)
  const batch = await fixture.adminRequest('/planning/blocks/batch', 'POST', both('10:00'))
  assert.equal(batch.status, 201)
  assert.deepEqual(batch.data.items.map((item) => [item.stageCode, item.start]), [['turning', at(later, '08:00')], ['painting', at(later, '10:00')]])
  for (const item of batch.data.items) assert.equal((await fixture.adminRequest(`/planning/blocks/${item.id}`, 'DELETE')).status, 204)
  // The time Planejar OS suggested (not changed by hand) is accepted even when it is busy now: the stage goes to the
  // first free time from there, after the stage before it. A time set by hand stays refused (above).
  const accepted = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: both('09:00').items.map((item) => ({ ...item, suggested: true })) })
  assert.equal(accepted.status, 201, accepted.data?.message)
  assert.deepEqual(accepted.data.items.map((item) => [item.stageCode, item.start]), [['turning', at(later, '08:00')], ['painting', at(later, '10:00')]])
  const after = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [{ ...block({ start: at(later, '09:00'), minutes: 30 }), suggested: true }] })
  assert.deepEqual([after.status, after.data.items?.[0].start], [201, at(later, '11:00')], 'the Torno is busy until 11:00 (Tornearia, then Pintura)')
  for (const item of [...accepted.data.items, ...after.data.items]) assert.equal((await fixture.adminRequest(`/planning/blocks/${item.id}`, 'DELETE')).status, 204)

  // With the Expediente of Produtividade (Friday until 16:30): the 2 hours of Tornearia suggested on a
  // Friday at 15:30 go 1 hour until 16:30 and 1 hour on Monday from 07:30, and the Pintura after it on Monday. A time
  // set by hand out of the hours is taken as it is.
  await fixture.mutateStore((store) => { store.planningWorkHours = null })
  assert.deepEqual((await fixture.adminRequest(`/planning?from=${today}`)).data.workHours, scheduleHours(scheduleVersions({})))
  const friday = '2027-03-05', monday = '2027-03-08'
  const split = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [{ ...block({ start: at(friday, '15:30') }), suggested: true }, { ...block({ stageCode: 'painting', start: at(friday, '18:30'), minutes: 60 }), suggested: true }] })
  assert.equal(split.status, 201, split.data?.message)
  assert.deepEqual(split.data.items.map((item) => [item.stageCode, item.start, item.minutes]), [['turning', at(friday, '15:30'), 60], ['turning', at(monday, '07:30'), 60], ['painting', at(monday, '08:30'), 60]])
  const night = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [block({ start: at(friday, '19:00'), minutes: 120 })] })
  assert.deepEqual([night.status, night.data.items?.map((item) => [item.start, item.minutes])], [201, [[at(friday, '19:00'), 120]]], 'a time set by hand is not limited')
  for (const item of [...split.data.items, ...night.data.items]) assert.equal((await fixture.adminRequest(`/planning/blocks/${item.id}`, 'DELETE')).status, 204)
  await fixture.mutateStore((store) => { store.planningWorkHours = ALL_DAY })

  // Now: a block covering this moment with nobody on the stage is late; once Ana starts, it runs; all pieces make it done.
  const slot = Math.floor(Date.now() / SLOT_MS) * SLOT_MS
  const live = (await fixture.adminRequest('/planning/blocks', 'POST', block({ start: new Date(slot).toISOString(), minutes: 60 }))).data.item
  const status = async () => (await fixture.adminRequest(`/planning?from=${localDay(slot)}`)).data.blocks.find((item) => item.id === live.id)
  assert.equal((await status()).status, 'late')
  const started = await fixture.request(`/operations/orders/${order.code}/start`, 'POST', { employeeId: ana.id, machineId: 'torno' }, operator)
  assert.equal(started.status, 200, started.data?.message)
  assert.equal((await status()).status, 'running')
  assert.equal((await fixture.adminRequest(`/planning?from=${localDay(slot)}`)).data.actual.some((item) => item.resourceId === 'torno' && item.employeeName === 'Ana Teste' && item.active), true, 'the real work is listed')

  // The tablet: Ana (Usinagem) sees the blocks of the Torno; Bruno has no sector and sees nothing.
  const queue = (await fixture.request(`/planning/operator-queue?employeeId=${ana.id}`, 'GET', undefined, operator)).data
  assert.deepEqual(queue.sectors, ['Usinagem'])
  // The Torno (the block running now first) and the labor service of Usinagem (the default Tornearia).
  assert.deepEqual(queue.items.map((item) => [item.resourceName, item.start]), [['Torno 01', new Date(slot).toISOString()], ['Torno 01', at(tomorrow, '06:00')], [service.name, at(tomorrow, '08:00')], [service.name, at(tomorrow, '08:00')], ['Torno 01', at(tomorrow, '10:00')]])
  assert.deepEqual((await fixture.request(`/planning/operator-queue?employeeId=${bruno.id}`, 'GET', undefined, operator)).data, { sectors: [], allowed: null, items: [] })
  assert.equal((await fixture.request('/planning/operator-queue?employeeId=nada', 'GET', undefined, operator)).status, 404)

  const session = { sessionId: started.data.session.id, sessionToken: started.data.sessionToken }
  const stageKey = (await fixture.adminRequest('/operations/orders')).data.items.find((item) => item.code === order.code).operation.stages[0].key
  assert.equal((await fixture.request(`/operations/orders/${order.code}/stages/${stageKey}`, 'POST', { quantity: 10, ...session }, operator)).status, 200)
  const done = await status()
  assert.equal(done.status, 'done')
  // The last pieces were registered inside the block: the rest of it is the time saved.
  assert.ok(Date.parse(done.doneAt) >= slot && Date.parse(done.doneAt) <= Date.now())
  assert.equal(done.earlyMinutes, Math.floor((slot + 3600000 - Date.parse(done.doneAt)) / 60000))
  assert.ok(done.earlyMinutes > 0 && done.delayMinutes === 0)
  assert.equal((await fixture.adminRequest(`/planning/blocks/${live.id}`, 'DELETE')).status, 204)
  assert.equal((await fixture.adminRequest(`/planning/blocks/${live.id}`, 'DELETE')).status, 404)
  assert.ok(dayStart(today) <= Date.now())
})

// 2026-11-28: a block holds its machine as it really goes. A late block holds it from now for what is left of it (its
// minutes less the share of the pieces registered), a block done early frees the rest, a block late for more than 7
// days holds nothing and its stage needs a new plan. The forecast end of an OS chains its stages: a late stage pushes
// the ones after it, without moving the blocks of the plan.
test('planning rules: the suggestions keep to the working hours, Monday to Friday from 07:30 to 17:30', () => {
  const at = (day, time) => Date.parse(`${day}T${time}:00-03:00`), hour = 3600000
  const pieces = (busy, from, minutes, hours) => workPieces(busy, from, minutes, hours).map(({ start, end }) => `${localDay(start)} ${clockTime(start)}-${clockTime(end)}`)
  // 2 hours from Friday 16:30: 1 hour until 17:30, the other on Monday from 07:30 (no Saturday or Sunday).
  assert.deepEqual(pieces([], at('2026-12-04', '16:30'), 120), ['2026-12-04 16:30-17:30', '2026-12-07 07:30-08:30'])
  // Before the hours, it starts at 07:30; after them, or on the weekend, on the next working day; off the grid, at the next slot.
  assert.deepEqual(pieces([], at('2026-12-02', '06:00'), 60), ['2026-12-02 07:30-08:30'])
  assert.deepEqual(pieces([], at('2026-12-02', '17:30'), 60), ['2026-12-03 07:30-08:30'])
  assert.deepEqual(pieces([], at('2026-12-05', '10:00'), 60), ['2026-12-07 07:30-08:30'])
  assert.deepEqual(pieces([], at('2026-12-02', '10:05'), 30), ['2026-12-02 10:15-10:45'])
  // A busy time of the machine in the way: the piece goes after it, never across it; it does not cut a piece in two.
  const busy = [{ start: at('2026-12-02', '09:00'), end: at('2026-12-02', '10:00') }]
  assert.deepEqual(pieces(busy, at('2026-12-02', '08:00'), 120), ['2026-12-02 10:00-12:00'])
  assert.deepEqual(pieces(busy, at('2026-12-02', '08:00'), 60), ['2026-12-02 08:00-09:00'])
  // The lunch (2026-12-19): the time until it is used and the rest goes on after it, also with another OS in the afternoon.
  assert.deepEqual(pieces([], at('2026-12-02', '11:00'), 120), ['2026-12-02 11:00-12:00', '2026-12-02 13:00-14:00'])
  assert.deepEqual(pieces([], at('2026-12-02', '12:15'), 60), ['2026-12-02 13:00-14:00'])
  const afternoon = [{ start: at('2026-12-02', '13:30'), end: at('2026-12-02', '14:30') }]
  assert.deepEqual(pieces(afternoon, at('2026-12-02', '07:30'), 300), ['2026-12-02 07:30-12:00', '2026-12-02 13:00-13:30'])
  assert.deepEqual(pieces(afternoon, at('2026-12-02', '11:00'), 180), ['2026-12-02 11:00-12:00', '2026-12-02 14:30-16:30'])
  // Planejar OS also uses what is free before another OS (2026-12-19): any time when the stage is already on the machine, an
  // hour or more to put it there.
  const gaps = (list, from, minutes) => workPieces(list, at('2026-12-02', from), minutes, WORK_HOURS, true).map(({ start, end }) => `${localDay(start).slice(8)} ${clockTime(start)}-${clockTime(end)}`)
  assert.deepEqual(gaps(afternoon, '11:00', 180), ['02 11:00-12:00', '02 13:00-13:30', '02 14:30-16:00'])
  assert.deepEqual(gaps(busy, '08:00', 120), ['02 08:00-09:00', '02 10:00-11:00'])
  assert.deepEqual(gaps(busy, '08:15', 120), ['02 10:00-12:00'], 'less than an hour to put it on the machine')
  assert.deepEqual(gaps(busy, '08:15', 45), ['02 08:15-09:00'], 'it fits whole')
  assert.deepEqual(gaps([...afternoon, ...busy], '08:00', 600), ['02 08:00-09:00', '02 10:00-12:00', '02 13:00-13:30', '02 14:30-17:30', '03 07:30-11:00'])
  assert.deepEqual(pieces([{ start: at('2026-12-02', '07:30'), end: at('2026-12-03', '17:30') }], at('2026-12-02', '08:00'), 60), ['2026-12-04 07:30-08:30'], 'busy until the end of Thursday')
  // Longer than a day: whole working days in a row (25 hours: Monday to Wednesday, 9 + 9 + 7).
  assert.deepEqual(pieces([], at('2026-12-07', '07:30'), 25 * 60), ['2026-12-07 07:30-12:00', '2026-12-07 13:00-17:30', '2026-12-08 07:30-12:00', '2026-12-08 13:00-17:30', '2026-12-09 07:30-12:00', '2026-12-09 13:00-15:30'])
  // The whole day as working hours: one piece at the first free time, as before.
  assert.deepEqual(pieces(busy, at('2026-12-02', '08:00'), 120, ALL_DAY), ['2026-12-02 10:00-12:00'])
  assert.deepEqual(pieces([], at('2026-12-04', '16:30'), 120, ALL_DAY), ['2026-12-04 16:30-18:30'])
  assert.equal(workPieces([], at('2026-12-04', '16:30'), 120).reduce((sum, item) => sum + item.end - item.start, 0), 2 * hour)
  assert.equal(workHoursText(WORK_HOURS), 'segunda a sexta, das 07:30 às 12:00 e das 13:00 às 17:30')
  assert.equal(workHoursText(ALL_DAY), '')
})

test('planning rules: real occupancy of the blocks, what is left to plan and the forecast end of an OS', () => {
  const now = Date.parse('2026-12-01T12:00:00-03:00'), at = (time, day = '2026-12-01') => new Date(Date.parse(`${day}T${time}:00-03:00`)).toISOString()
  const hour = 3600000
  const order = (counts = {}, status = 'waiting') => ({ code: 'OS-1', quantity: 10, resources: { stages: ['turning', 'milling', 'painting'], stageTimes: { turning: 120, milling: 60, painting: 60 } }, operation: { status, stages: [{ key: 's1', name: 'Tornearia' }, { key: 's2', name: 'Freza' }, { key: 's3', name: 'Pintura' }], stageCounts: counts } })
  const block = (stageCode, start, minutes) => ({ id: `${stageCode}-${start}`, orderCode: 'OS-1', stageCode, resourceType: 'machine', resourceId: 'torno', start, minutes })
  const held = (item, source = order()) => blockOccupancy(item, blockState(item, source, now), now)

  // Planned ahead: its own interval. Late with nobody on it: from its start until now plus what is left.
  assert.deepEqual(held(block('painting', at('14:00'), 60)), { start: Date.parse(at('14:00')), end: Date.parse(at('15:00')) })
  assert.deepEqual(held(block('turning', at('08:00'), 120)), { start: Date.parse(at('08:00')), end: now + 2 * hour })
  assert.deepEqual(held(block('turning', at('08:00'), 120), order({ s1: 5 })), { start: Date.parse(at('08:00')), end: now + hour }, 'half the pieces made: half of the block is left')
  // The hold goes up to the next quarter, where the next block can start: at 12:07, 2 hours left hold it until 14:15.
  const late = block('turning', at('08:00'), 120), minute = 60000
  assert.equal(blockOccupancy(late, blockState(late, order(), now + 7 * minute), now + 7 * minute).end, Date.parse(at('14:15')))
  // The hold moves on with the clock: Planejar OS read it at 12:00 (until 14:00) and suggested 14:00; sent at 12:01 the
  // hold is 14:15, but the slide of the last 2 minutes is forgiven. Over it, the clash tells the hold of now.
  const sentAt = now + minute, lateState = blockState(late, order(), sentAt)
  assert.equal(LATE_GRACE_MS, 2 * minute)
  assert.equal(clashWith(late, lateState, sentAt, Date.parse(at('14:00')), Date.parse(at('15:00'))), null)
  assert.deepEqual(clashWith(late, lateState, sentAt, Date.parse(at('13:45')), Date.parse(at('15:00'))), { start: Date.parse(at('08:00')), end: Date.parse(at('14:15')) })
  assert.deepEqual(clashWith(late, blockState(late, order(), now + 3 * minute), now + 3 * minute, Date.parse(at('14:00')), Date.parse(at('15:00'))), { start: Date.parse(at('08:00')), end: Date.parse(at('14:15')) }, 'read 3 minutes before: it clashes')
  assert.equal(clashWith(block('painting', at('14:00'), 60), blockState(block('painting', at('14:00'), 60), order(), now), now, Date.parse(at('15:00')), Date.parse(at('16:00'))), null, 'a planned block only holds its own time')
  // Why the machine is not free, in plain words: reserved, late with nobody on it, or in use past its time.
  const shown = (item, state, fields = {}) => ({ ...item, ...state, stageName: 'Tornearia', quantityTotal: 10, workers: '', workingSince: null, ...fields })
  const painting = block('painting', at('14:00'), 60)
  assert.equal(holdReason('Torno 01', shown(painting, blockState(painting, order(), now)), held(painting), Date.parse(at('14:30'))), 'A máquina Torno 01 está reservada para a OS-1 (etapa Tornearia) das 14:00 às 15:00.')
  assert.equal(holdReason('Torno 01', shown(late, blockState(late, order(), now)), held(late), Date.parse(at('13:00'))), 'A máquina Torno 01 estava reservada para a OS-1 (etapa Tornearia) a partir de 01/12 às 08:00, mas ninguém começou. Contando o que falta, ela só fica livre às 14:00.')
  const inUse = shown(late, { ...blockState(late, order({ s1: 4 }), now), status: 'late', running: true }, { workers: 'Ana Teste', workingSince: at('07:50', '2026-11-29') })
  assert.equal(holdReason('Torno 01', inUse, { start: Date.parse(at('08:00')), end: Date.parse(at('13:15')) }, Date.parse(at('12:00'))), 'A máquina Torno 01 está em uso pela OS-1 (etapa Tornearia): Ana Teste está trabalhando nela desde 29/11 às 07:50, com 4 de 10 peças prontas. Pelo que falta, ela só fica livre às 13:15.')
  assert.match(holdReason('Torno 01', { ...inUse, workers: 'Ana Teste, Bruno' }, { start: 0, end: Date.parse(at('09:00', '2026-12-02')) }, Date.parse(at('12:00'))), /Ana Teste, Bruno estão trabalhando nela .* só fica livre às 09:00 de 02\/12\.$/)
  // The first free start: a gap where the stage fits whole, otherwise after what holds the machine.
  const hold = (from, to) => ({ start: Date.parse(at(from)), end: Date.parse(at(to)) })
  assert.equal(firstFree([hold('13:00', '14:00'), hold('15:00', '18:20')], Date.parse(at('12:10')), 45), Date.parse(at('12:15')))
  assert.equal(firstFree([hold('13:00', '14:00'), hold('15:00', '18:20')], Date.parse(at('12:30')), 60), Date.parse(at('14:00')))
  assert.equal(firstFree([hold('13:00', '14:00'), hold('15:00', '18:20')], Date.parse(at('13:30')), 120), Date.parse(at('18:30')), 'after the end, on the grid')
  // Late for more than 7 days: it holds nothing and its stage is to plan again.
  const stale = block('turning', at('08:00', '2026-11-23'), 120)
  assert.equal(blockState(stale, order(), now).stale, true)
  assert.equal(held(stale), null)
  assert.equal(blockState(block('turning', at('08:00', '2026-11-25'), 120), order(), now).stale, false, '6 days late still holds the machine')

  // What is left to plan: a late block still counts for what is left of it; a stale one does not.
  const backlog = (blocks, source = order()) => planningBacklog([source], blocks, now).map((row) => [row.stageCode, row.toPlanMinutes, row.replan])
  assert.deepEqual(backlog([block('turning', at('08:00'), 120)]), [['milling', 60, false], ['painting', 60, false]])
  assert.deepEqual(backlog([stale]), [['turning', 120, true], ['milling', 60, false], ['painting', 60, false]])

  // The forecast: turning late (from now, 2 h), milling planned 10:00–11:00 (late too, after the turning: 14:00–15:00),
  // painting planned 14:00–15:00 (after the milling: 15:00–16:00).
  const plan = [block('turning', at('08:00'), 120), block('milling', at('10:00'), 60), block('painting', at('14:00'), 60)]
  assert.deepEqual(orderForecast(order(), plan, now), { planned: 3, total: 3, replan: false, finished: false, end: at('16:00') })
  // Planned ahead and on time, nothing moves.
  const ahead = [block('turning', at('13:00'), 120), block('milling', at('15:00'), 60), block('painting', at('17:00'), 60)]
  assert.equal(orderForecast(order(), ahead, now).end, at('18:00'))
  // Incomplete: a stage without blocks, or with less than its time; a stale stage asks for a new plan.
  assert.deepEqual(orderForecast(order(), plan.slice(0, 2), now), { planned: 2, total: 3, replan: false, finished: false, end: null })
  assert.equal(orderForecast(order(), [block('turning', at('13:00'), 60), ...plan.slice(1)], now).planned, 2)
  assert.deepEqual(orderForecast(order(), [stale, ...plan.slice(1)], now), { planned: 2, total: 3, replan: true, finished: false, end: null })
  // Stages done count as planned; with all of them done there is nothing left to forecast.
  assert.equal(orderForecast(order({ s1: 10 }), plan.slice(1), now).end, at('15:00'), 'the milling (late) runs from now to 13:00; the painting keeps its 14:00–15:00')
  assert.deepEqual(orderForecast(order({ s1: 10, s2: 10, s3: 10 }), [], now), { planned: 3, total: 3, replan: false, finished: true, end: null })
  assert.ok(DAY_MS > 0)
})

test('planning: a late block keeps its machine busy, a block done early frees it, and the forecast of each open OS', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }]; store.planningWorkHours = ALL_DAY })
  const ana = (await fixture.adminRequest('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001' })).data.item
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 10 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning', 'painting'], stageTimes: { turning: 60, painting: 60 } })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offerDraft.deadline } })
  const order = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  const block = (fields) => ({ orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', minutes: 60, ...fields })

  // Two hours of Tornearia planned 3 days ago, nobody on it: late. It still holds the Torno now, for the 2 hours.
  const slot = Math.floor(Date.now() / SLOT_MS) * SLOT_MS, today = localDay(Date.now())
  const live = (await fixture.adminRequest('/planning/blocks', 'POST', block({ start: new Date(slot - 3 * DAY_MS).toISOString(), minutes: 120 }))).data.item
  const paintingAt = slot + 3600000
  const busy = await fixture.adminRequest('/planning/blocks', 'POST', block({ stageCode: 'painting', start: new Date(paintingAt).toISOString() }))
  assert.equal(busy.status, 409)
  assert.match(busy.data.message, new RegExp(`^Horário indisponível para a etapa Pintura da ${order.code} às ${clockTime(paintingAt)}.*\\. A máquina Torno 01 estava reservada para a ${order.code} \\(etapa Tornearia\\) a partir de .*, mas ninguém começou\\. Contando o que falta, ela só fica livre às (\\d\\d:\\d\\d).*\\. Primeiro horário livre da máquina Torno 01 para essa etapa: \\1`))
  // The screens get it too, though it was planned before the period they read: they suggest and check against it.
  // Sent as the suggestion of Planejar OS, the same time goes to when the Torno is free: after what is left of it.
  const placed = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [{ ...block({ stageCode: 'painting', start: new Date(paintingAt).toISOString() }), suggested: true }] })
  assert.equal(placed.status, 201, placed.data?.message)
  const placedAt = Date.parse(placed.data.items[0].start)
  assert.ok(placedAt >= slot + 2 * 3600000 && placedAt % SLOT_MS === 0, 'after the 2 hours left of the late Tornearia, on the grid')
  assert.equal((await fixture.adminRequest(`/planning/blocks/${placed.data.items[0].id}`, 'DELETE')).status, 204)
  let plan = (await fixture.adminRequest(`/planning?from=${today}`)).data
  assert.equal(plan.blocks.some((item) => item.id === live.id), false)
  assert.deepEqual(plan.holding.map((item) => [item.id, item.status, item.workers]), [[live.id, 'late', '']])
  let forecast = (await fixture.adminRequest('/planning/forecasts')).data.items.find((item) => item.orderCode === order.code)
  assert.deepEqual([forecast.planned, forecast.total, forecast.end], [1, 2, null], 'the Pintura is not planned yet')

  // Ana starts the Tornearia: the Torno is in use, and the refusal says who is on it and since when.
  const started = await fixture.request(`/operations/orders/${order.code}/start`, 'POST', { employeeId: ana.id, machineId: 'torno' }, operator)
  assert.equal(started.status, 200, started.data?.message)
  const inUse = await fixture.adminRequest('/planning/blocks', 'POST', block({ stageCode: 'painting', start: new Date(paintingAt).toISOString() }))
  assert.equal(inUse.status, 409)
  assert.match(inUse.data.message, new RegExp(`A máquina Torno 01 está em uso pela ${order.code} \\(etapa Tornearia\\): Ana Teste está trabalhando nela desde .*, com 0 de 10 peças prontas\\. Pelo que falta, ela só fica livre às`))
  plan = (await fixture.adminRequest(`/planning?from=${today}`)).data
  assert.deepEqual(plan.holding.map((item) => [item.id, item.running, item.workers]), [[live.id, true, 'Ana Teste']])
  // "Agora" is the moment the plan was read, where the work in progress stops: it still tells who is on the Torno (2026-12-24).
  const reality = (data, at = data.now) => planningSnapshot(data.resources, [...data.blocks, ...data.holding], data.actual, at, data.now).find((row) => row.resource.id === 'torno').real.map((item) => `${item.employeeName} · ${item.orderCode}`)
  assert.deepEqual(reality(plan), [`Ana Teste · ${order.code}`])
  assert.deepEqual(reality(plan, plan.now + 60000), [], 'nothing real is told of the time to come')

  // She makes the 10 pieces now: the rest of its block is free again.
  const stageKey = (await fixture.adminRequest('/operations/orders')).data.items.find((item) => item.code === order.code).operation.stages[0].key
  assert.equal((await fixture.request(`/operations/orders/${order.code}/stages/${stageKey}`, 'POST', { quantity: 10, sessionId: started.data.session.id, sessionToken: started.data.sessionToken }, operator)).status, 200)
  assert.deepEqual(reality((await fixture.adminRequest(`/planning?from=${today}`)).data), [], 'the work is over: the Torno is stopped now')
  const next = Math.ceil(Date.now() / SLOT_MS) * SLOT_MS
  const painting = await fixture.adminRequest('/planning/blocks', 'POST', block({ stageCode: 'painting', start: new Date(next).toISOString() }))
  assert.equal(painting.status, 201, painting.data?.message)
  forecast = (await fixture.adminRequest('/planning/forecasts')).data.items.find((item) => item.orderCode === order.code)
  assert.deepEqual([forecast.planned, forecast.total, forecast.end], [2, 2, new Date(next + 3600000).toISOString()])
  assert.equal((await fixture.request('/planning/forecasts', 'GET', undefined, operator)).status, 401, 'the forecasts are for the administrative portal')
  assert.ok(live.id)
})

// 2026-12-19: in Planejar OS the stages of the other OS are moved too, and saved with the stages being planned. What went on
// from them comes along, and nothing is saved when one of the times is refused.
test('planning: other OS moved in the same planning, with the preview, and a stage by hand stops for the lunch', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const call = (...args) => fixture.adminRequest(...args)
  let monday = addDays(localDay(Date.now()), 7)
  while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1)
  const at = (time, day = monday) => new Date(`${day}T${time}:00-03:00`).toISOString()
  await fixture.mutateStore((store) => {
    store.machines = ['torno', 'freza'].map((id) => ({ id, name: id === 'torno' ? 'Torno 02' : 'Freza 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }))
    store.planningHolidayAnswers = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [addDays(monday, index), { work: true }]))
  })
  const order = async (stageTimes, stageResources, deadline = addDays(monday, 10)) => {
    const offer = (await call('/offers', 'POST', { ...offerDraft, quantity: 1, deadline })).data.item
    await call(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', strictProcess: true, stages: Object.keys(stageTimes), stageTimes, stageResources })
    await call(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await call(`/offers/${offer.id}/accept`, 'POST')).data.item.code
  }
  const onTorno = { type: 'machine', id: 'torno' }, onFreza = { type: 'machine', id: 'freza' }
  const busy = await order({ turning: 60, milling: 60 }, { turning: onTorno, milling: onFreza }), mine = await order({ turning: 600 }, { turning: onTorno })
  const item = (orderCode, stageCode, resource, start, minutes, extra = {}) => ({ orderCode, stageCode, resourceType: 'machine', resourceId: resource.id, start, minutes, ...extra })
  const saved = async (code, stageCode) => fixture.mutateStore((store) => store.planningBlocks.filter((block) => block.orderCode === code && block.stageCode === stageCode).sort((left, right) => left.start.localeCompare(right.start)).map((block) => [block.start, block.minutes]))
  const batch = (body) => call('/planning/blocks/batch', 'POST', body)
  const [turning] = (await batch({ items: [item(busy, 'turning', onTorno, at('13:30'), 60), item(busy, 'milling', onFreza, at('14:30'), 60)] })).data.items

  // As suggested: until the lunch, half an hour after it, and the rest after the other OS.
  const plan = { items: [item(mine, 'turning', onTorno, at('07:30'), 600, { suggested: true })] }
  const first = await batch(plan)
  assert.deepEqual(first.data.items.map((piece) => [piece.start, piece.minutes]), [[at('07:30'), 270], [at('13:00'), 30], [at('14:30'), 180], [at('07:30', addDays(monday, 1)), 120]])
  await fixture.mutateStore((store) => { store.planningBlocks = store.planningBlocks.filter((block) => block.orderCode !== mine) })

  // The other OS moved to 16:30: the afternoon is free until then. The preview tells what follows, without saving.
  const moved = [{ id: turning.id, start: at('16:30') }], together = { items: [{ ...plan.items[0], minutes: 480 }], moved }
  const preview = await call('/planning-preview', 'POST', together)
  assert.equal(preview.status, 200, preview.data?.message)
  const told = preview.data.moves.map((move) => [move.orderCode, move.stageCode, new Date(move.to[0].start).toISOString()])
  assert.deepEqual(told, [[busy, 'turning', at('16:30')], [busy, 'milling', at('07:30', addDays(monday, 1))]], 'the next stage of the OS moved goes after it')
  assert.deepEqual(await saved(busy, 'turning'), [[at('13:30'), 60]], 'the preview saves nothing')
  const result = await batch(together)
  assert.equal(result.status, 201, result.data?.message)
  assert.deepEqual([await saved(mine, 'turning'), await saved(busy, 'turning')], [[[at('07:30'), 270], [at('13:00'), 210]], [[at('16:30'), 60]]])
  assert.equal((await call(`/planning?from=${monday}`)).data.blocks.find((block) => block.id === turning.id).updatedBy, result.data.items[0].createdBy)

  // Onto a time that is taken by the stage planned by hand: refused, and nothing is saved.
  const clash = await batch({ items: [item(mine, 'turning', onTorno, at('09:00', addDays(monday, 2)), 120)], moved: [{ id: turning.id, start: at('10:00', addDays(monday, 2)) }] })
  assert.equal(clash.status, 409)
  assert.deepEqual(await saved(busy, 'turning'), [[at('16:30'), 60]])
  assert.equal((await batch({ ...plan, moved: [{ id: 'gone', start: at('16:30') }] })).status, 409)
  assert.equal((await batch({ ...plan, moved: [{ id: turning.id, start: 'x' }] })).status, 400)

  // Dragged on the agenda, the morning piece takes the afternoon with it; by hand it stops for the lunch too.
  const [morning] = result.data.items, put = (start, minutes) => call(`/planning/blocks/${morning.id}`, 'PUT', item(mine, 'turning', onTorno, start, minutes))
  assert.equal((await put(at('08:30'), 270)).status, 409, 'it would end at 17:30, over the other OS')
  assert.equal((await put(at('08:30', addDays(monday, 3)), 270)).status, 200)
  assert.deepEqual(await saved(mine, 'turning'), [[at('08:30', addDays(monday, 3)), 210], [at('13:00', addDays(monday, 3)), 270]])
  // Somebody is on the other OS: it no longer moves.
  await fixture.mutateStore((store) => { const target = store.orders.find((entry) => entry.code === busy); target.operation = { status: 'in_progress', stages: [{ key: 'turning', code: 'turning', name: 'Tornearia' }], stageCounts: {}, stageTimeMs: {}, activeSessions: [{ id: 's', employeeName: 'Ana', stageKey: 'turning', startedAt: new Date().toISOString(), stageSince: new Date().toISOString() }] } })
  const running = await batch({ items: [item(mine, 'turning', onTorno, at('07:30', addDays(monday, 7)), 60)], moved: [{ id: turning.id, start: at('15:00') }] })
  assert.equal(running.status, 409)
  assert.match(running.data.message, /já está em andamento e não pode mudar de horário/)
})

// O Planejamento segue o Expediente da Produtividade (2026-12-19): each day with its own hours and lunch, from a day on.
test('the planning keeps to the Expediente of Produtividade, day by day and from the day a change counts', () => {
  const hours = scheduleHours(scheduleVersions({}))
  const pieces = (from, minutes, list = hours) => workPieces([], Date.parse(from), minutes, list).map(({ start, end }) => `${localDay(start).slice(8)} ${clockTime(start)}-${clockTime(end)}`)
  // 2026-12-17 is a Thursday.
  assert.deepEqual(pieces(at('2026-12-17', '13:00'), 480), ['17 13:00-17:30', '18 07:30-11:00'])
  assert.deepEqual(pieces(at('2026-12-18', '13:00'), 300), ['18 13:00-16:30', '21 07:30-09:00'], 'Friday until 16:30')
  assert.equal(workHoursText(hours, '2026-12-18'), 'segunda a quinta, das 07:30 às 12:00 e das 13:00 às 17:30; sexta, das 07:30 às 12:00 e das 13:00 às 16:30')
  assert.equal(workBetween(Date.parse(at('2026-12-14', '00:00')), Date.parse(at('2026-12-21', '00:00')), hours), 44 * 3600000)
  // From the 21st on: Monday without lunch, Wednesday off and Saturday in the morning.
  const day = (start, end) => ({ start, lunchStart: null, lunchEnd: null, end }), week = [null, day('08:00', '14:00'), DEFAULT_WEEK[2], null, DEFAULT_WEEK[4], DEFAULT_WEEK[5], day('07:00', '11:00')]
  const changed = scheduleHours(scheduleVersions({ productivitySchedule: { versions: [{ from: '2026-12-21', week }] } }))
  assert.deepEqual(pieces(at('2026-12-18', '16:00'), 60 * 18, changed), ['18 16:00-16:30', '21 08:00-14:00', '22 07:30-12:00', '22 13:00-17:30', '24 07:30-10:00'], 'the days before the change keep the hours they had')
  assert.deepEqual([isWorkday('2026-12-19', changed), isWorkday('2026-12-23', changed), isWorkday('2026-12-26', changed), isWorkday('2026-12-24', { ...changed, offDays: ['2026-12-24'] })], [false, false, true, false])
  assert.equal(workHoursText(changed, '2026-12-21'), 'segunda, das 08:00 às 14:00; terça, quinta, das 07:30 às 12:00 e das 13:00 às 17:30; sexta, das 07:30 às 12:00 e das 13:00 às 16:30; sábado, das 07:00 às 11:00')
  const byHand = (from) => handPieces(Date.parse(from), 300, changed).map(({ start, end }) => `${clockTime(start)}-${clockTime(end)}`)
  assert.deepEqual([byHand(at('2026-12-21', '10:00')), byHand(at('2026-12-22', '10:00'))], [['10:00-15:00'], ['10:00-12:00', '13:00-16:00']], 'the lunch of the day, if it has one')
})
