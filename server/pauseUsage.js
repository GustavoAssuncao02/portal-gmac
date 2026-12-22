import { workTitle } from './offerItems.js'

// Cadastros › Razões de pausas and Funcionários, the "i" (2026-12-22): every pause recorded, who made it and when, in which
// OS, stage and machine or service, and when the same person went back to work on that OS. The events are the ones of the
// operation of the OS (order_operation_events, or order.operationEvents without MySQL), each with its `orderCode`.
export const pauseEventTypes = ['paused', 'started', 'resumed', 'stage_changed']
const resumeTypes = new Set(['started', 'resumed'])

const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
export const sameReason = (left, right) => ignoringAccents.compare(String(left ?? ''), String(right ?? '')) === 0

// The names a pause reason had: renaming it keeps the old name in the pauses recorded before (store.registryEvents). A
// former name now used by another reason belongs to that one.
export function reasonNames(store, reason) {
  const former = (store.registryEvents || []).filter((event) => event.registry === 'pauseReasons' && event.recordId === String(reason.id))
    .flatMap((event) => (event.changes || []).filter((change) => change.field === 'name').flatMap((change) => [change.before, change.after]))
  const others = (store.pauseReasons || []).filter((row) => row.id !== reason.id).map((row) => row.name)
  const names = []
  for (const name of [reason.name, ...former]) if (name && !names.some((known) => sameReason(known, name)) && (!names.length || !others.some((other) => sameReason(other, name)))) names.push(name)
  return names
}

// `events`: the events of the kinds above of the OS that have the pauses wanted; `wanted(event)` chooses the pauses.
// The stage is the one the session was on (its start or its last change of stage); the return is the next start or
// resume of the same person on the same OS. Newest first.
export function pauseRows(events, orders, wanted) {
  const time = (event) => Date.parse(event.at)
  const sorted = events.filter((event) => Number.isFinite(time(event))).sort((left, right) => time(left) - time(right))
  const orderOf = new Map((orders || []).map((order) => [order.code, order]))
  const stageOf = new Map(), waiting = new Map(), rows = []
  for (const event of sorted) {
    const key = `${event.orderCode}|${event.employeeId}`
    if (resumeTypes.has(event.type)) {
      for (const row of waiting.get(key) || []) Object.assign(row, { resumedAt: event.at, pausedMs: Math.max(0, time(event) - time(row)) })
      waiting.delete(key)
    }
    if (event.type !== 'paused' && event.sessionId && event.workStageName) stageOf.set(event.sessionId, event.workStageName)
    if (event.type !== 'paused' || !wanted(event)) continue
    const order = orderOf.get(event.orderCode)
    const row = {
      id: event.id, at: event.at, reason: event.reason || '', employeeId: event.employeeId ?? null, employeeName: event.employeeName || '',
      orderCode: event.orderCode || '', title: order ? workTitle(order) : '', company: order?.company || '', stage: stageOf.get(event.sessionId) || '',
      resource: event.machineName || event.laborServiceName || '', workedMs: event.durationMs ?? null, resumedAt: null, pausedMs: null,
    }
    rows.push(row)
    waiting.set(key, [...(waiting.get(key) || []), row])
  }
  return rows.reverse()
}

const parse = (data) => typeof data === 'string' ? JSON.parse(data) : data

// Reads only the OS that have a pause wanted: first the pauses, then the starts, resumes and stage changes of those OS.
export async function pauseUsage(pool, store, wanted) {
  let events
  if (pool) {
    const [paused] = await pool.query("SELECT order_code AS orderCode, data FROM order_operation_events WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.type')) = 'paused'")
    const codes = [...new Set(paused.map((row) => ({ ...parse(row.data), orderCode: row.orderCode })).filter(wanted).map((event) => event.orderCode))]
    if (!codes.length) return []
    const [rows] = await pool.query("SELECT order_code AS orderCode, data FROM order_operation_events WHERE order_code IN (?) AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.type')) IN (?)", [codes, pauseEventTypes])
    events = rows.map((row) => ({ ...parse(row.data), orderCode: row.orderCode }))
  } else events = (store.orders || []).flatMap((order) => (order.operationEvents || []).filter((event) => pauseEventTypes.includes(event.type)).map((event) => ({ ...event, orderCode: order.code })))
  return pauseRows(events, store.orders, wanted)
}
