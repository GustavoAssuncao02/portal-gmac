// Shared by the API and the browser: an OS may have several employees working at the same time.
// Older records stored a single `activeSession`; they are read as a list with one item.

// Recorded by the system when an edit of the OS in the portal takes out, or fills with every piece, the stage an employee
// is working on (server/orderEditing.js); nobody chooses it.
export const EDIT_PAUSE_REASON = 'OS alterada pelo escritório'

export function activeSessions(operation) {
  if (Array.isArray(operation?.activeSessions)) return operation.activeSessions
  return operation?.activeSession ? [operation.activeSession] : []
}

// Start of the current uninterrupted period with at least one employee working.
export function activeSince(operation) {
  const sessions = activeSessions(operation)
  if (!sessions.length) return null
  if (operation.activeSince) return operation.activeSince
  const starts = sessions.map((session) => Date.parse(session.startedAt)).filter(Number.isFinite)
  return starts.length ? new Date(Math.min(...starts)).toISOString() : null
}

// Project time counts the periods with someone working once, even with several employees together.
export function operationElapsed(operation, now = Date.now()) {
  const since = Date.parse(activeSince(operation))
  return Number(operation?.accumulatedMs || 0) + (Number.isFinite(since) ? Math.max(0, now - since) : 0)
}

export function activeEmployeeNames(operation) {
  return [...new Set(activeSessions(operation).map((session) => session.employeeName).filter(Boolean))].join(', ')
}

export function sessionResourceName(session) {
  return session?.machineName || session?.laborServiceName || ''
}

// Time in each stage is the time of the people working on it, added up: every session is on one stage at a time.
export function closeStageSegment(state, session, at) {
  if (!session.stageKey) return 0
  const duration = Math.max(0, Date.parse(at) - Date.parse(session.stageSince || session.startedAt))
  state.stageTimeMs ||= {}
  state.stageTimeMs[session.stageKey] = Number(state.stageTimeMs[session.stageKey] || 0) + duration
  session.stageSince = at
  return duration
}

// Removes one employee from the OS; project time stops only when nobody else is working.
export function endSession(state, session, at) {
  closeStageSegment(state, session, at)
  state.activeSessions = state.activeSessions.filter((item) => item.id !== session.id)
  if (state.activeSessions.length) return
  state.accumulatedMs = Number(state.accumulatedMs || 0) + Math.max(0, Date.parse(at) - Date.parse(state.activeSince || session.startedAt))
  state.activeSince = null
}

// Time already spent on a stage, people added up (two people for one hour are two hours).
export function stageElapsedMs(operation, stageKey, now = Date.now()) {
  const open = activeSessions(operation).filter((session) => session.stageKey === stageKey).reduce((sum, session) => sum + Math.max(0, now - Date.parse(session.stageSince || session.startedAt)), 0)
  return Number(operation?.stageTimeMs?.[stageKey] || 0) + open
}
