import express from 'express'
import { randomUUID } from 'node:crypto'
import { readStore, mutateStore } from './offers.js'
import { ordersWithOperations, workIntervals } from './reportData.js'
import { requireAdminOrOperator } from './access.js'
import { employeeRecords, isOperator } from './employeeAccess.js'
import { sectorRows } from './registries.js'
import { machineSectors } from './machines.js'
import { sortedByName } from './byName.js'
import { activeSessions } from './operationSessions.js'
import { addNotification } from './notificationEvents.js'
import { dayLabel, holidaysBetween, offDays, validDay } from './holidays.js'
import { GAP_LIMIT, adjustPlan } from './planningAdjust.js'
import { workTitle } from './offerItems.js'
import { scheduleVersions } from './productivityRules.js'
import { ALL_DAY, DAY_MS, SLOT_MS, STALE_MS, addDays, blockEnd, blockOccupancy, blockStart, blockState, canBeMoved, canBePassed, clashWith, clockTime, dayStart, firstFree, goingOn, handPieces, holdReason, isWorkday, localDay, movedRuns, operatorQueue, orderDeadline, orderForecast, orderStages, pastDeadline, planningBacklog, placeEmergency, placeRun, plannedStart, resourceKey, runPieces, scheduleHours, stageRun, workBetween, workPieces } from './planningRules.js'

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(dayStart(value)) && localDay(dayStart(value)) === value

// Machines and labor services as the plan sees them: what can receive a block, with its sectors.
function planningResources(store) {
  return [
    ...sortedByName(store.machines).map((item) => ({ type: 'machine', id: String(item.id), name: item.name, sectors: machineSectors(item), maintenance: item.maintenance || null })),
    ...sortedByName(store.laborServices).map((item) => ({ type: 'labor-service', id: String(item.id), name: item.name, sectors: machineSectors(item), maintenance: null })),
  ]
}

// Each block with what the screens show: the OS, the stage, the resource and how it is going now. `plan`: the whole plan, when
// `blocks` is a part of it (a stage that goes on in a later block, goingOn).
function decorate(blocks, orders, resources, now, plan = blocks) {
  const orderOf = new Map(orders.map((order) => [order.code, order])), later = goingOn(plan)
  return blocks.flatMap((block) => {
    const order = orderOf.get(block.orderCode)
    if (!order) return []
    const resource = resources.find((item) => item.type === block.resourceType && item.id === String(block.resourceId))
    // The machine or service defined in the OS for the stage: the block stays on it. `position`: the order of the stage
    // in the OS (Planejar OS starts a stage after the blocks of the stages before it).
    const stages = orderStages(order), index = stages.findIndex((item) => item.code === block.stageCode)
    const stageResource = stages[index]?.resource || null
    // Who is working on the stage right now and since when (a block in use past its time tells it).
    const working = stages[index]?.key ? activeSessions(order.operation).filter((session) => session.stageKey === stages[index].key) : []
    const workers = [...new Set(working.map((session) => session.employeeName).filter(Boolean))].join(', ')
    const workingSince = working.map((session) => session.startedAt).filter(Boolean).sort()[0] || null
    const state = blockState(block, order, now, later.has(block.id))
    return [{ ...block, end: new Date(blockEnd(block)).toISOString(), ...state, pastDeadline: state.status !== 'done' && pastDeadline(order, blockEnd(block)), deliveryDay: orderDeadline(order), stageResource, position: index + 1, workers, workingSince, title: order.title || '', service: order.service, company: order.company, deadline: order.deadline, urgency: order.resources?.urgency === 'emergency' ? 'emergency' : 'normal', quantityTotal: Number(order.quantity) || 0, resourceName: resource?.name || 'Fora do cadastro' }]
  })
}

// The working hours the suggestions keep to: the Expediente of Produtividade (2026-12-19), or the setting kept in the store.
const workHoursOf = (store) => store.planningWorkHours?.days ? store.planningWorkHours : scheduleHours(scheduleVersions(store))
// The holidays from today on (a year) and the working hours without them. `unanswered`: a holiday nobody
// answered yet is not worked (the automatic adjustment, with nobody there to ask); Planejar OS asks before it saves.
const holidaysOf = (store, now) => { const hours = workHoursOf(store); return holidaysBetween(store, localDay(now), addDays(localDay(now), 365), ALL_DAY.days).filter((item) => isWorkday(item.date, hours)) }
const hoursWithHolidays = (store, now, { unanswered }) => { const list = holidaysOf(store, now); return { ...workHoursOf(store), offDays: offDays(list, { unanswered }), refusedDays: offDays(list, { unanswered: false }) } }
// What the automatic adjustment did, for Planejamento › Ajustes automáticos: the last ones, the same stage moved again for
// the same reason within 12 hours in one line.
const MOVES_KEPT = 400
function recordMoves(store, changes, at) {
  store.planningMoves ||= []
  for (const change of changes) {
    const same = store.planningMoves.findLast((item) => item.orderCode === change.orderCode && item.stageCode === change.stageCode && item.resourceId === change.resourceId && item.toEnd === change.fromEnd && item.cause?.kind === change.cause?.kind && at - Date.parse(item.at) < 12 * 3600000)
    if (same) Object.assign(same, { to: change.to, toEnd: change.toEnd, at: new Date(at).toISOString(), cause: change.cause })
    else store.planningMoves.push({ id: randomUUID(), at: new Date(at).toISOString(), ...change })
  }
  store.planningMoves = store.planningMoves.sort((left, right) => left.at.localeCompare(right.at)).slice(-MOVES_KEPT)
}
// A person placed a block: where it is now is what they want, for it and for the pieces it was divided into (also what it
// kept of the stages before it, noteDragged).
function forgetAutomaticMove(blocks, block) {
  const job = block.plan?.job
  for (const item of blocks) if (item === block || job && item.plan?.job === job) { delete item.plan; delete item.after; delete item.afterMachine; delete item.passedBy }
}
// An emergency OS no longer planned on a machine (its blocks were removed or went to another one) passes nothing there.
function forgetPassing(blocks, orderCode, machineId) {
  const onMachine = blocks.filter((item) => item.resourceType === 'machine' && String(item.resourceId) === String(machineId))
  if (onMachine.some((item) => item.orderCode === orderCode)) return
  for (const item of onMachine) if (item.passedBy?.includes(orderCode)) {
    item.passedBy = item.passedBy.filter((code) => code !== orderCode)
    if (!item.passedBy.length) delete item.passedBy
  }
}
// Where a block was planned to end (plannedStart, planningRules.js, for the start): its planned place, not where the
// automatic adjustment had moved it.
const plannedEnd = (item) => item.plan?.pieces?.length ? Math.max(...item.plan.pieces.map((piece) => Date.parse(piece.start) + piece.minutes * 60000)) : blockEnd(item)
// A person moves a stage (2026-12-04): each stage after it in the OS (order of the stages) notes where this one ended until
// then, once, so the automatic adjustment (planningAdjust.js) brings them along when it now ends earlier and lets them go
// back when it returns.
function noteDragged(blocks, block, order) {
  noteMachineNext(blocks, block, order)
  if (!order || order.resources?.strictProcess === false) return
  const stages = orderStages(order), index = stages.findIndex((stage) => stage.code === block.stageCode)
  if (index < 0) return
  const end = Math.max(...blocks.filter((item) => item.orderCode === block.orderCode && item.stageCode === block.stageCode).map(plannedEnd))
  if (!Number.isFinite(end)) return
  const later = new Set(stages.slice(index + 1).map((stage) => stage.code)), note = { end: new Date(end).toISOString(), at: new Date().toISOString() }
  for (const item of blocks) if (item.orderCode === block.orderCode && later.has(item.stageCode) && !item.after?.[block.stageCode]) item.after = { ...item.after, [block.stageCode]: note }
}
// The same for the machine ("todas precisam vir junto", 2026-12-04): the block right after the moved stage on its machine
// (any OS, up to one hour later) notes the place the stage had there, so it comes along when that place is free earlier,
// and the next ones of the machine and of its OS follow it. It is chosen by its planned place, so a stage moved again from
// where it was put does not take the note of a block that was never right after it.
function noteMachineNext(blocks, block, order) {
  if (block.resourceType !== 'machine') return
  const onMachine = (item) => item.resourceType === 'machine' && String(item.resourceId) === String(block.resourceId)
  const own = blocks.filter((item) => onMachine(item) && item.orderCode === block.orderCode && item.stageCode === block.stageCode)
  const start = Math.min(...own.map(plannedStart)), end = Math.max(...own.map(plannedEnd))
  if (!Number.isFinite(start) || !Number.isFinite(end)) return
  const next = blocks.filter((item) => onMachine(item) && !own.includes(item) && plannedStart(item) >= end && workBetween(end, plannedStart(item)) <= GAP_LIMIT)
    .sort((left, right) => plannedStart(left) - plannedStart(right))[0]
  if (!next) return
  const stageName = orderStages(order).find((stage) => stage.code === block.stageCode)?.name || block.stageCode
  const note = { orderCode: block.orderCode, stageCode: block.stageCode, stageName, start: new Date(start).toISOString(), end: new Date(end).toISOString(), at: new Date().toISOString() }
  const job = next.plan?.job
  for (const item of blocks) if (item === next || job && item.plan?.job === job) item.afterMachine = note
}

const MAX_STAGE_MINUTES = 5000 * 60

// `adjustOnChange`: the automatic adjustment runs right after a person changes the plan (the portal); the tests run it by
// hand, at the time of each test.
export default function createPlanningRouter(requireAdmin, pool, { adjustOnChange = false } = {}) {
  const router = express.Router()
  // A person placed, moved or removed a block: the stages after it follow at once, not only at the next minute. A failure
  // here never undoes the change: the minute check tries again.
  const adjustAfterChange = async () => {
    if (!adjustOnChange) return
    try {
      await sweeping?.catch(() => {})
      await sweep()
    } catch (error) { console.error('Falha ao ajustar o planejamento:', error.message) }
  }
  const handle = (task) => async (request, response, next) => {
    try { await task(request, response) } catch (error) { error.status ? response.status(error.status).json({ message: error.message }) : next(error) }
  }
  const load = async () => {
    const store = await readStore()
    return { store, orders: await ordersWithOperations(store.orders || [], pool, { workOnly: true }), resources: planningResources(store) }
  }

  // The plan of a period (a day, a week or a month, up to 62 days), the real work in it and what is left to plan.
  router.get('/planning', requireAdmin, handle(async (request, response) => {
    const from = request.query.from ?? localDay(Date.now()), to = request.query.to ?? from
    if (!isDate(from) || !isDate(to) || to < from || dayStart(to) - dayStart(from) > 62 * DAY_MS) fail(400, 'Informe um período válido de até 62 dias.')
    const start = dayStart(from), end = dayStart(addDays(to, 1)), now = Date.now()
    const { store, orders, resources } = await load()
    const blocks = store.planningBlocks || []
    const inPeriod = (block) => blockStart(block) < end && blockEnd(block) > start
    const actual = workIntervals(orders, now).filter((item) => item.start < end && item.end > start && (item.machineId != null || item.laborServiceId != null))
      .map((item) => ({ resourceType: item.machineId != null ? 'machine' : 'labor-service', resourceId: String(item.machineId ?? item.laborServiceId), orderCode: item.orderCode, employeeName: item.employeeName || 'Operador não identificado', start: item.start, end: item.end, active: item.active }))
    response.set('Cache-Control', 'no-store').json({
      now, from, to,
      workHours: workHoursOf(store),
      resources,
      sectors: (await sectorRows()).map((sector) => sector.name),
      blocks: decorate(blocks.filter(inPeriod), orders, resources, now, blocks),
      // Blocks planned before the period that still hold their machine in it (late, or in use past their time): the
      // screens suggest and check the times against them too, as the server does (2026-11-28).
      holding: decorate(blocks.filter((block) => block.resourceType === 'machine' && blockStart(block) < start && !inPeriod(block)), orders, resources, now, blocks)
        .filter((block) => { const held = blockOccupancy(block, block, now); return held && held.end > start && held.start < end }),
      holidays: holidaysOf(store, now),
      actual,
      backlog: planningBacklog(orders, blocks, now),
    })
  }))

  // A block is valid for an open OS, one of its stages and a registered resource; a machine takes one block at a time.
  // A stage with its machine or service defined in the OS is planned on it: it is where the operator will work.
  function blockFrom(body, { orders, resources }) {
    const order = orders.find((item) => item.code === body?.orderCode)
    if (!order) fail(404, 'OS não encontrada.')
    if (order.operation?.status === 'completed') fail(409, 'Esta OS já foi concluída.')
    const stage = orderStages(order).find((item) => item.code === body?.stageCode)
    if (!stage) fail(400, 'Selecione uma etapa desta OS.')
    const resource = resources.find((item) => item.type === body?.resourceType && item.id === String(body?.resourceId ?? ''))
    if (!resource) fail(400, 'Selecione uma máquina ou um serviço cadastrado.')
    const planned = stage.resource && resources.find((item) => item.type === stage.resource.type && item.id === String(stage.resource.id))
    if (planned && planned !== resource) fail(400, `A etapa ${stage.name} da ${order.code} é feita em ${planned.name}. Para trocar, edite a OS.`)
    const start = Date.parse(body?.start)
    if (!Number.isFinite(start) || start % SLOT_MS) fail(400, 'O início deve estar na grade de 15 em 15 minutos.')
    // No limit of days (2026-12-04: a long stage goes on through as many working days as it needs); only a time that can
    // only be a typing mistake is refused.
    const minutes = Number(body?.minutes)
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_STAGE_MINUTES) fail(400, 'Informe a duração da etapa (até 5.000 horas).')
    const quantity = body?.quantity == null || body.quantity === '' ? null : Number(body.quantity)
    if (quantity != null && (!Number.isInteger(quantity) || quantity < 1 || quantity > Number(order.quantity))) fail(400, `As peças do bloco vão de 1 a ${order.quantity}.`)
    return { block: { orderCode: order.code, stageCode: body.stageCode, resourceType: resource.type, resourceId: resource.id, start: new Date(start).toISOString(), minutes, quantity }, resource }
  }
  // A machine is held by its blocks as they really go (blockOccupancy, 2026-11-28): a late block until now plus what is
  // left of it, a block done early only until it was done, a block late for more than 7 days not at all; the blocks of an
  // OS no longer in the portal do not hold it (the screens do not show them). The slide of a late block of the last 2
  // minutes is forgiven (clashWith): the time Planejar OS has just suggested is accepted. The refusal tells the stage, why
  // the machine is not free (holdReason) and the first time it is (firstFree).
  // What holds a machine now, block by block, as it really goes (blockOccupancy): to find its first free time.
  const holdsOn = (blocks, resourceId, orderOf, now, exceptId = null) => {
    const later = goingOn(blocks)
    return blocks.filter((other) => other.id !== exceptId && other.resourceType === 'machine' && String(other.resourceId) === String(resourceId) && orderOf.has(other.orderCode))
      .map((other) => blockOccupancy(other, blockState(other, orderOf.get(other.orderCode), now, later.has(other.id)), now)).filter(Boolean)
  }
  const assertFree = (blocks, block, resource, id, { orders, resources }, now = Date.now()) => {
    if (block.resourceType !== 'machine') return
    const orderOf = new Map(orders.map((order) => [order.code, order])), later = goingOn(blocks)
    for (const item of blocks) {
      if (item.id === id || item.resourceType !== 'machine' || String(item.resourceId) !== String(block.resourceId) || !orderOf.has(item.orderCode)) continue
      const busy = clashWith(item, blockState(item, orderOf.get(item.orderCode), now, later.has(item.id)), now, blockStart(block), blockEnd(block))
      if (!busy) continue
      const at = blockStart(block), stage = orderStages(orderOf.get(block.orderCode)).find((entry) => entry.code === block.stageCode)
      const [shown] = decorate([item], orders, resources, now, blocks)
      const free = firstFree(holdsOn(blocks, block.resourceId, orderOf, now, id), at, block.minutes)
      const when = (time) => `${clockTime(time)}${localDay(time) !== localDay(now) ? ` de ${localDay(time).split('-').reverse().slice(0, 2).join('/')}` : ''}`
      fail(409, `Horário indisponível para a etapa ${stage?.name || block.stageCode} da ${block.orderCode} às ${when(at)}. ${holdReason(resource.name, shown, busy, at)} Primeiro horário livre da máquina ${resource.name} para essa etapa: ${when(free)}.`)
    }
  }

  router.post('/planning/blocks', requireAdmin, handle(async (request, response) => {
    const loaded = await load()
    const { block, resource } = blockFrom(request.body, loaded)
    const at = new Date().toISOString(), by = request.adminName || 'Administrador'
    const item = await mutateStore((store) => {
      store.planningBlocks ||= []
      assertFree(store.planningBlocks, block, resource, null, loaded)
      const created = { id: randomUUID(), ...block, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by }
      store.planningBlocks.push(created)
      return created
    })
    await adjustAfterChange()
    response.status(201).json({ item })
  }))
  // Puts the stages of Planejar OS in `blocks` (the plan, or a copy of it for the preview) and returns the new ones.
  // A stage of an emergency OS may pass in front of the blocks it names (`passing`, the ones the screen showed, 2026-12-19),
  // while they can still be passed: they are marked (`passedBy`) and the automatic adjustment puts them after it. Any other
  // block is respected, so nothing the person did not see changes place.
  function placeStages(blocks, items, prepared, { orders, resources }, { now, hours, stamp }) {
    const orderOf = new Map(orders.map((order) => [order.code, order]))
    let previousEnd = 0
    return prepared.flatMap(({ block, resource }, index) => {
      const onMachine = block.resourceType === 'machine', suggested = items[index]?.suggested === true, from = Math.max(blockStart(block), previousEnd)
      const emergency = onMachine && orderOf.get(block.orderCode)?.resources?.urgency === 'emergency'
      const machine = emergency ? decorate(blocks.filter((item) => item.resourceType === 'machine' && String(item.resourceId) === String(block.resourceId)), orders, resources, now, blocks) : []
      const named = Array.isArray(items[index]?.passing) ? items[index].passing : []
      const passes = machine.filter((item) => named.includes(item.id) && canBePassed(item, block.orderCode, now))
      const pieces = !suggested ? handPieces(blockStart(block), block.minutes, hours)
        : emergency ? placeEmergency({ blocks: machine, orderCode: block.orderCode, from, minutes: block.minutes, hours, now, ahead: named, passes: passes.map((item) => item.id) }).pieces
          : workPieces(onMachine ? holdsOn(blocks, block.resourceId, orderOf, now) : [], from, block.minutes, hours, true)
      const passed = passes.filter((item) => pieces.some((piece) => blockStart(item) < piece.end && piece.start < blockEnd(item)))
      for (const item of blocks) {
        if (!passed.some((other) => other.orderCode === item.orderCode && other.stageCode === item.stageCode) || item.resourceType !== 'machine' || String(item.resourceId) !== String(block.resourceId) || blockStart(item) <= now) continue
        item.passedBy = [...new Set([...(item.passedBy || []), block.orderCode])]
      }
      return pieces.map((piece) => {
        const part = { ...block, start: new Date(piece.start).toISOString(), minutes: Math.round((piece.end - piece.start) / 60000) }
        assertFree(blocks.filter((item) => !passed.some((other) => other.id === item.id)), part, resource, null, { orders, resources }, now)
        const item = { id: randomUUID(), ...part, ...stamp }
        blocks.push(item)
        previousEnd = blockEnd(item)
        return item
      })
    })
  }
  // The stages of other OS the person moved in Planejar OS (2026-12-19), each one with the pieces that go on from it: they
  // leave the plan together and each one is put at its new time, checked against the rest. As with a block dragged on the
  // agenda, what comes after them in their OS and on their machine follows (noteDragged).
  const movesOf = (request) => {
    const moves = request.body?.moved ?? []
    if (!Array.isArray(moves) || moves.length > 30 || moves.some((move) => typeof move?.id !== 'string' || !Number.isFinite(Date.parse(move.start)) || Date.parse(move.start) % SLOT_MS)) fail(400, 'Confira os horários das outras OS.')
    return moves.map((move) => ({ id: move.id, start: Date.parse(move.start) }))
  }
  function moveStages(blocks, moves, loaded, { now, hours, stamp }) {
    if (!moves.length) return
    const { orders, resources } = loaded, orderOf = new Map(orders.map((order) => [order.code, order])), later = goingOn(blocks)
    if (moves.some((move) => !blocks.some((block) => block.id === move.id))) fail(409, 'O planejamento mudou enquanto a janela estava aberta. Feche a janela e abra novamente para mover a outra OS.')
    const runs = movedRuns(blocks, moves, hours)
    for (const { run } of runs) {
      const [block] = run, order = orderOf.get(block.orderCode)
      const state = order && blockState(block, order, now, later.has(block.id))
      if (!order || !canBeMoved(state)) fail(409, `A etapa ${state?.stageName || block.stageCode} da ${block.orderCode} já ${state?.status === 'done' ? 'foi concluída' : 'está em andamento'} e não pode mudar de horário.`)
      noteDragged(blocks, block, order)
    }
    const gone = new Set(runs.flatMap(({ run }) => run.map((block) => block.id)))
    blocks.splice(0, blocks.length, ...blocks.filter((block) => !gone.has(block.id)))
    for (const { run, pieces } of runs) {
      const resource = resources.find((item) => item.type === run[0].resourceType && item.id === String(run[0].resourceId)) || { name: 'Fora do cadastro' }
      for (const item of placeRun(run, pieces, () => randomUUID())) {
        assertFree(blocks, item, resource, null, loaded, now)
        const { placedAt: _placedAt, ...placed } = item
        blocks.push({ ...placed, ...stamp })
      }
      if (run[0].resourceType === 'machine') forgetPassing(blocks, run[0].orderCode, run[0].resourceId)
    }
  }
  const stagesOf = (request) => {
    const items = request.body?.items
    if (!Array.isArray(items) || !items.length || items.length > 30) fail(400, 'Escolha as etapas para planejar.')
    return items
  }
  // What Planejar OS would change in the other OS (2026-12-19), without saving: the plan adjusted with the new stages
  // against the plan adjusted without them. `moves`: each stage that changes time, with the stage of the new OS that
  // causes it; `late`: the OS that go past their delivery day because of it.
  // A route of its own: asking changes nothing, so it tells no other screen (liveUpdates.js) and is no activity
  // (developerActivities.js).
  router.post('/planning-preview', requireAdmin, handle(async (request, response) => {
    const items = stagesOf(request), moved = movesOf(request), loaded = await load(), { store, orders, resources } = loaded
    const prepared = items.map((body) => blockFrom(body, loaded)), now = Date.now()
    const blocks = (store.planningBlocks || []).map((block) => ({ ...block })), planned = blocks.map((block) => ({ ...block }))
    const settings = { now, hours: hoursWithHolidays(store, now, { unanswered: false }), stamp: {} }
    moveStages(blocks, moved, loaded, { ...settings, stamp: { updatedAt: new Date(now).toISOString() } })
    placeStages(blocks, items, prepared, loaded, settings)
    const adjusted = (list) => adjustPlan({ blocks: list, orders, now, hours: hoursWithHolidays(store, now, { unanswered: true }) }).blocks
    const planning = new Set(prepared.map(({ block }) => block.orderCode)), orderOf = new Map(orders.map((order) => [order.code, order]))
    const byStage = (list) => {
      const stages = new Map()
      for (const block of [...list].sort((left, right) => blockStart(left) - blockStart(right))) {
        if (planning.has(block.orderCode) || !orderOf.has(block.orderCode)) continue
        const key = [block.orderCode, block.stageCode, resourceKey(block.resourceType, block.resourceId)].join('|')
        stages.set(key, [...stages.get(key) || [], block])
      }
      return stages
    }
    const before = byStage(adjusted(planned)), after = byStage(adjusted(blocks)), pieces = (list) => list.map((block) => ({ start: blockStart(block), end: blockEnd(block) }))
    const endOf = (stages, code) => Math.max(0, ...[...stages.values()].flat().filter((block) => block.orderCode === code && blockState(block, orderOf.get(code), now).status !== 'done').map(blockEnd))
    const moves = [...after].filter(([key, list]) => JSON.stringify(pieces(list)) !== JSON.stringify(pieces(before.get(key) || []))).map(([key, list]) => {
      const [first] = list, order = orderOf.get(first.orderCode), moved = list.find((block) => block.plan?.cause?.kind === 'emergency' && planning.has(block.plan.cause.orderCode))
      return { orderCode: order.code, service: order.service, company: order.company, stageCode: first.stageCode, stageName: orderStages(order).find((stage) => stage.code === first.stageCode)?.name || first.stageCode,
        resourceKey: key.split('|')[2], resourceName: resources.find((item) => resourceKey(item.type, item.id) === key.split('|')[2])?.name || 'Fora do cadastro', from: pieces(before.get(key) || []), to: pieces(list), causedBy: moved?.plan.cause.stageCode || null }
    }).sort((left, right) => left.to[0].start - right.to[0].start)
    const late = [...new Set(moves.map((move) => move.orderCode))].filter((code) => pastDeadline(orderOf.get(code), endOf(after, code)) && !pastDeadline(orderOf.get(code), endOf(before, code))).map((code) => ({ orderCode: code, deadline: orderDeadline(orderOf.get(code)), end: endOf(after, code) }))
    response.set('Cache-Control', 'no-store').json({ moves, late })
  }))
  // Several stages of an OS at once (Planejar OS): all are saved or none, each one also checked against the others.
  // A stage at the time Planejar OS suggested (`suggested`, not changed by hand) goes to the first free time of its
  // machine from there, and after the stage before it: accepting the suggestion always works, even when the agenda
  // changed after the screen read it (2026-11-28). It keeps to the working hours: what does not fit by the end of the
  // day is another block on the next working day (workPieces). A time set by hand is checked as it is (it only stops for the
  // lunch), and refused with the reason. `moved`: the stages of other OS moved in the same window, saved together.
  router.post('/planning/blocks/batch', requireAdmin, handle(async (request, response) => {
    const items = stagesOf(request), moved = movesOf(request), loaded = await load()
    const prepared = items.map((body) => blockFrom(body, loaded))
    const at = new Date().toISOString(), by = request.adminName || 'Administrador'
    const created = await mutateStore((store) => {
      store.planningBlocks ||= []
      const now = Date.now(), hours = hoursWithHolidays(store, now, { unanswered: false })
      moveStages(store.planningBlocks, moved, loaded, { now, hours, stamp: { updatedAt: at, updatedBy: by } })
      return placeStages(store.planningBlocks, items, prepared, loaded, { now, hours, stamp: { createdAt: at, createdBy: by, updatedAt: at, updatedBy: by } })
    })
    await adjustAfterChange()
    response.status(201).json({ items: created })
  }))
  router.put('/planning/blocks/:id', requireAdmin, handle(async (request, response) => {
    const loaded = await load()
    const { block, resource } = blockFrom(request.body, loaded)
    const item = await mutateStore((store) => {
      const current = (store.planningBlocks || []).find((entry) => entry.id === request.params.id)
      if (!current) fail(404, 'Bloco do planejamento não encontrado.')
      // The stage stops for the lunch, and what went on from this block (after the lunch, on the next working day) comes along
      // when it changes time or place, or when it now reaches them (2026-12-19).
      const moving = current.start !== block.start || current.resourceType !== block.resourceType || String(current.resourceId) !== String(block.resourceId)
      const hours = hoursWithHolidays(store, Date.now(), { unanswered: false }), rest = stageRun(store.planningBlocks, current, hours).slice(1)
      const alone = moving || current.minutes !== block.minutes ? handPieces(blockStart(block), block.minutes, hours) : [{ start: blockStart(block), end: blockEnd(block) }]
      const along = rest.length && (moving || alone.at(-1).end > blockStart(rest[0])) ? rest : []
      const pieces = along.length ? runPieces([{ ...current, minutes: block.minutes }, ...along], blockStart(block), hours) : alone
      const gone = new Set(along.map((item) => item.id)), others = along.length ? store.planningBlocks.filter((item) => !gone.has(item.id)) : store.planningBlocks
      const placed = pieces.map((piece) => ({ ...block, start: new Date(piece.start).toISOString(), minutes: Math.round((piece.end - piece.start) / 60000) }))
      for (const piece of placed) assertFree(others, piece, resource, current.id, loaded)
      // The padlock ("não mover"): the automatic adjustment leaves the block where it is. A change that keeps the time and
      // the padlock is not a new place: what the system moved goes on following the plan.
      const locked = typeof request.body?.locked === 'boolean' ? request.body.locked : Boolean(current.locked)
      const samePlace = ['start', 'minutes', 'resourceType'].every((key) => current[key] === block[key]) && String(current.resourceId) === String(block.resourceId) && locked === Boolean(current.locked)
      const placedAt = samePlace ? current.placedAt || current.updatedAt || current.createdAt : null
      if (!samePlace) {
        noteDragged(store.planningBlocks, current, loaded.orders.find((order) => order.code === current.orderCode))
        forgetAutomaticMove(store.planningBlocks, current)
      }
      const { locked: _locked, placedAt: _placedAt, ...kept } = current
      for (const key of Object.keys(current)) delete current[key]
      Object.assign(current, kept, placed[0], locked ? { locked: true } : {}, placedAt ? { placedAt } : {}, { updatedAt: new Date().toISOString(), updatedBy: request.adminName || 'Administrador' })
      const extra = placed.slice(1).map((piece, index) => ({ ...current, ...piece, id: along[index]?.id || randomUUID() }))
      if (along.length || extra.length) store.planningBlocks = [...others, ...extra]
      if (kept.resourceType === 'machine') forgetPassing(store.planningBlocks, kept.orderCode, kept.resourceId)
      return current
    })
    await adjustAfterChange()
    response.json({ item })
  }))
  router.delete('/planning/blocks/:id', requireAdmin, handle(async (request, response) => {
    const removed = await mutateStore((store) => {
      const before = (store.planningBlocks || []).length
      const gone = (store.planningBlocks || []).find((entry) => entry.id === request.params.id)
      if (gone) forgetAutomaticMove(store.planningBlocks, gone)
      store.planningBlocks = (store.planningBlocks || []).filter((entry) => entry.id !== request.params.id)
      if (gone?.resourceType === 'machine') forgetPassing(store.planningBlocks, gone.orderCode, gone.resourceId)
      return store.planningBlocks.length < before
    })
    if (!removed) fail(404, 'Bloco do planejamento não encontrado.')
    await adjustAfterChange()
    response.status(204).end()
  }))

  // Feriados (2026-12-03): the answer "vai trabalhar?" of a day (null takes it back), and the holidays the company registers
  // (state, city, its own). The plan is adjusted right after.
  router.put('/planning/holidays/:date', requireAdmin, handle(async (request, response) => {
    const date = request.params.date, work = request.body?.work, now = Date.now()
    if (work !== true && work !== false && work !== null) fail(400, 'Responda se a fábrica vai trabalhar nesse dia.')
    const items = await mutateStore((store) => {
      if (!holidaysOf(store, now).some((item) => item.date === date)) fail(404, 'Feriado não encontrado.')
      store.planningHolidayAnswers ||= {}
      if (work === null) delete store.planningHolidayAnswers[date]
      else store.planningHolidayAnswers[date] = { work, at: new Date(now).toISOString(), by: request.adminName || 'Administrador' }
      return holidaysOf(store, now)
    })
    await sweep(now)
    response.json({ items })
  }))
  router.post('/planning/holidays', requireAdmin, handle(async (request, response) => {
    const date = request.body?.date, name = String(request.body?.name || '').trim().slice(0, 60), now = Date.now()
    if (!validDay(date) || date < localDay(now) || date > addDays(localDay(now), 365)) fail(400, 'Informe um dia a partir de hoje, até um ano à frente.')
    if (!name) fail(400, 'Informe o nome do feriado.')
    const items = await mutateStore((store) => {
      if (!isWorkday(date, workHoursOf(store))) fail(400, 'Esse dia já não é dia de trabalho da fábrica.')
      if (holidaysOf(store, now).some((item) => item.date === date)) fail(409, `O dia ${dayLabel(date)} já está na lista de feriados.`)
      store.planningHolidays = [...store.planningHolidays || [], { date, name, createdBy: request.adminName || 'Administrador' }]
      return holidaysOf(store, now)
    })
    response.status(201).json({ items })
  }))
  router.delete('/planning/holidays/:date', requireAdmin, handle(async (request, response) => {
    const now = Date.now()
    const items = await mutateStore((store) => {
      if (!(store.planningHolidays || []).some((item) => item.date === request.params.date)) fail(404, 'Só os feriados cadastrados pela empresa podem ser retirados.')
      store.planningHolidays = store.planningHolidays.filter((item) => item.date !== request.params.date)
      delete store.planningHolidayAnswers?.[request.params.date]
      return holidaysOf(store, now)
    })
    await sweep(now)
    response.json({ items })
  }))
  // Ajustes automáticos: what the plan moved by itself, the newest first.
  router.get('/planning/moves', requireAdmin, handle(async (_request, response) => {
    const store = await readStore(), resources = planningResources(store)
    response.set('Cache-Control', 'no-store').json({ items: [...store.planningMoves || []].reverse().slice(0, 150).map((item) => ({ ...item, resourceName: resources.find((entry) => entry.type === item.resourceType && entry.id === String(item.resourceId))?.name || 'Fora do cadastro' })) })
  }))

  // The plan adjusts itself (planningAdjust.js), checked every minute: what ended early pulls what comes after it, what is
  // late pushes it. An OS that goes past its delivery day warns in the bell, once; a holiday skipped without an answer too.
  let sweeping = null
  async function adjust(now) {
    const snapshot = await readStore()
    if (!(snapshot.planningBlocks || []).some((block) => blockEnd(block) > now)) return []
    const recent = new Set(snapshot.planningBlocks.filter((block) => blockEnd(block) > now - STALE_MS - DAY_MS).map((block) => block.orderCode))
    const orders = await ordersWithOperations((snapshot.orders || []).filter((order) => recent.has(order.code)), pool, { workOnly: true })
    const run = (store) => adjustPlan({ blocks: store.planningBlocks || [], orders, now, hours: hoursWithHolidays(store, now, { unanswered: true }) })
    const orderOf = new Map(orders.map((order) => [order.code, order]))
    // When the plan of each OS that was moved ends, and whether that is past its delivery day.
    const lateOrders = (blocks, codes) => [...codes].flatMap((code) => {
      const order = orderOf.get(code), end = Math.max(0, ...blocks.filter((block) => block.orderCode === code && blockState(block, order, now).status !== 'done').map(blockEnd))
      return [{ order, end, late: pastDeadline(order, end) }]
    })
    const first = run(snapshot)
    const known = snapshot.planningLate || {}
    if (!first.changes.length && !Object.keys(known).length) return []
    if (!first.changes.length && !lateOrders(first.blocks, Object.keys(known).filter((code) => orderOf.has(code))).some((item) => !item.late || known[item.order.code] !== orderDeadline(item.order)) && Object.keys(known).every((code) => orderOf.has(code))) return []
    return mutateStore((store) => {
      const result = run(store)
      store.planningBlocks = result.blocks
      recordMoves(store, result.changes, now)
      store.planningLate ||= {}
      for (const code of Object.keys(store.planningLate)) if (!orderOf.has(code)) delete store.planningLate[code]
      for (const { order, end, late } of lateOrders(result.blocks, new Set([...result.changes.map((item) => item.orderCode), ...Object.keys(store.planningLate)]))) {
        const deadline = orderDeadline(order)
        if (!late) { delete store.planningLate[order.code]; continue }
        if (store.planningLate[order.code] === deadline) continue
        store.planningLate[order.code] = deadline
        if (result.changes.some((item) => item.orderCode === order.code)) addNotification(store, { type: 'planning-deadline', at: new Date(now).toISOString(), orderCode: order.code, title: 'OS vai passar do prazo', description: `${order.code} · ${workTitle(order)}: com o ajuste automático, o planejamento termina em ${dayLabel(localDay(end))} às ${clockTime(end)}. O prazo é ${dayLabel(deadline)}.` })
      }
      const names = new Map(holidaysOf(store, now).map((item) => [item.date, item.name]))
      for (const date of result.changes.length ? result.skipped : []) addNotification(store, { id: `planning-holiday:${date}`, type: 'planning-holiday', at: new Date(now).toISOString(), title: `Feriado em ${dayLabel(date)}: a fábrica vai trabalhar?`, description: `${names.get(date) || 'Feriado'}. Ninguém respondeu ainda, então o ajuste automático pulou esse dia. Responda em Planejamento, no botão Feriados.` })
      return result.changes
    })
  }
  const sweep = (now = Date.now()) => sweeping ||= adjust(now).finally(() => { sweeping = null })
  router.sweep = sweep

  // Planejamento > Entregas (2026-11-28): when each open OS should be ready if everything goes as planned (orderForecast),
  // or how much of it is planned.
  router.get('/planning/forecasts', requireAdmin, handle(async (request, response) => {
    const { store, orders } = await load()
    const now = Date.now(), blocks = store.planningBlocks || []
    response.set('Cache-Control', 'no-store').json({ now, items: orders.filter((order) => order.operation?.status !== 'completed').map((order) => ({ orderCode: order.code, ...orderForecast(order, blocks, now) })) })
  }))

  // The tablet: what is planned for the sectors of the identified employee, in the order of the plan.
  router.get('/planning/operator-queue', requireAdminOrOperator, handle(async (request, response) => {
    const employee = (await employeeRecords(pool)).find((item) => String(item.id) === String(request.query.employeeId ?? ''))
    if (!employee || !employee.active) fail(404, 'Funcionário não encontrado.')
    const names = (await sectorRows()).filter((sector) => employee.sectorIds.includes(sector.id)).map((sector) => sector.name)
    // Some machines unmarked in the registration: the queue follows the marked ones (of the sectors, or all without a sector).
    const allowed = isOperator(employee) ? employee.allowedResources : null
    const { store, orders, resources } = await load()
    const now = Date.now()
    const blocks = decorate((store.planningBlocks || []).filter((block) => blockEnd(block) > now - DAY_MS && blockStart(block) < now + 2 * DAY_MS), orders, resources, now)
    response.set('Cache-Control', 'no-store').json({ sectors: names, allowed, items: names.length || allowed ? operatorQueue(blocks, resources, names, now, 6, allowed) : [] })
  }))
  return router
}
