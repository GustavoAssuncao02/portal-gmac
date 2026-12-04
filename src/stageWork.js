import { activeSessions, stageElapsedMs } from '../server/operationSessions.js'
import { stageCodeOf } from '../server/serviceStages.js'

const unfinishedStage = (operation, quantity) => (operation?.stages || []).find((stage) => Number(operation.stageCounts?.[stage.key] || 0) < Number(quantity))

// First and last name: the whole name does not fit over a stage (it stays in the hint).
export function shortName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  return words.length > 2 ? `${words[0]} ${words.at(-1)}` : words.join(' ')
}

// Who is on each stage now: the stage each one chose. A session from before that choice counts on the first unfinished one.
export function stageWorkers(operation, quantity) {
  const workers = new Map()
  for (const session of activeSessions(operation)) {
    const key = session.stageKey || unfinishedStage(operation, quantity)?.key
    if (!key || !session.employeeName) continue
    const names = workers.get(key) || []
    if (!names.includes(session.employeeName)) workers.set(key, [...names, session.employeeName])
  }
  return workers
}

// Planned and worked time of every stage (the time of each person added up, as in the operator's screen), and the stage of
// the moment: the one someone is working on, else the next one to do.
export function stageTimes(order, now = Date.now()) {
  const operation = order.operation, planned = order.resources?.stageTimes || {}
  const workers = stageWorkers(operation, order.quantity)
  const rows = (operation?.stages || []).map((stage) => ({ key: stage.key, name: stage.name, plannedMs: (Number(planned[stageCodeOf(stage)]) || 0) * 60000, workedMs: stageElapsedMs(operation, stage.key, now) }))
  const current = rows.find((row) => workers.has(row.key)) || rows.find((row) => row.key === unfinishedStage(operation, order.quantity)?.key) || null
  return { rows, current, plannedMs: rows.reduce((sum, row) => sum + row.plannedMs, 0), workedMs: rows.reduce((sum, row) => sum + row.workedMs, 0) }
}
