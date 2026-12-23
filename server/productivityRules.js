import { holidaysBetween, offDays, validDay } from './holidays.js'
import { workIntervals } from './reportData.js'

// Produtividade (2026-12-15): how the hours of each employee were used, in the manner of the "Tempo de Uso" of the iPhone.
// - produtiva (`productive`): all the time working on an OS (machine or service), counted once even with two OS at the same
//   time, within the work schedule (`within`) and outside it (`outside`: before the start, after the end, on a day off).
//   Until 2026-12-18 only the time within the schedule counted; the user asked for everything the person worked on the day;
// - refeição (`lunch`): the lunch break of the schedule, always, even with a session left running through it. On a day
//   without schedule, whoever worked more than 6 hours without stopping for one hour has the usual lunch hour too;
// - ociosa (`idle`): the rest of the schedule (late start, gaps between OS, pauses, leaving early).
// Aproveitamento = produtivas ÷ (produtivas + ociosas), never above 100% (`expected` is that sum). "Sem registro" (a working
// day without any record: the person was away or worked without the tablet) stays out of it. A session of more than 12
// hours in a row was almost certainly forgotten running: its time outside the schedule is not productive (`uncounted`)
// until somebody corrects it in the OS. Days and hours in Bahia time (UTC−3, no daylight saving). Shared by the API, the
// exports and the screen.
const DAY = 86400000, HOUR = 3600000, MINUTE = 60000, OFFSET = 3 * HOUR
export const OPEN_SESSION_HOURS = 12
const LONG_DAY_HOURS = 6
export const MAX_PERIOD_DAYS = 366
export const ABSENCE_REASONS = ['Falta', 'Férias', 'Atestado', 'Folga']
export const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']

// The schedule given by the user on 2026-12-15: Monday to Thursday 07:30–12:00 and 13:00–17:30, Friday 07:30–12:00 and
// 13:00–16:30. Index 0 is Sunday; null is a day without work.
const workday = (end) => ({ start: '07:30', lunchStart: '12:00', lunchEnd: '13:00', end })
export const DEFAULT_WEEK = [null, workday('17:30'), workday('17:30'), workday('17:30'), workday('17:30'), workday('16:30'), null]

const fail = (message, status = 400) => { throw Object.assign(new RangeError(message), { status }) }
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const minutesOf = (text) => { const [hours, minutes] = text.split(':').map(Number); return hours * 60 + minutes }

// A week as the screen sends it (7 days, Sunday first), checked: each day off (null) or entrada < almoço < volta < saída;
// the lunch is optional (both times or none).
export function validWeek(week) {
  if (!Array.isArray(week) || week.length !== 7) fail('Informe o expediente dos sete dias da semana.')
  const result = week.map((day, index) => {
    if (day == null || day === false) return null
    const name = WEEKDAYS[index]
    const text = (value) => typeof value === 'string' ? value.trim() : ''
    const start = text(day.start), end = text(day.end), lunchStart = text(day.lunchStart), lunchEnd = text(day.lunchEnd)
    if (!TIME.test(start) || !TIME.test(end)) fail(`${name}: informe a entrada e a saída.`)
    if (minutesOf(start) >= minutesOf(end)) fail(`${name}: a saída precisa ser depois da entrada.`)
    if (!lunchStart && !lunchEnd) return { start, lunchStart: null, lunchEnd: null, end }
    if (!TIME.test(lunchStart) || !TIME.test(lunchEnd)) fail(`${name}: informe a saída e a volta do almoço, ou deixe as duas em branco.`)
    if (!(minutesOf(start) < minutesOf(lunchStart) && minutesOf(lunchStart) < minutesOf(lunchEnd) && minutesOf(lunchEnd) < minutesOf(end))) fail(`${name}: o almoço precisa ficar entre a entrada e a saída.`)
    return { start, lunchStart, lunchEnd, end }
  })
  if (result.every((day) => !day)) fail('Marque pelo menos um dia de trabalho.')
  return result
}

// The schedule has versions: a change counts from its day on, and the days before keep the schedule they had.
export function scheduleVersions(store) {
  const saved = Array.isArray(store?.productivitySchedule?.versions) ? store.productivitySchedule.versions : []
  return [{ from: null, week: DEFAULT_WEEK }, ...saved.filter((item) => validDay(item?.from) && Array.isArray(item.week)).sort((left, right) => left.from.localeCompare(right.from))]
}
export const weekOn = (versions, date) => versions.filter((item) => item.from === null || item.from <= date).at(-1).week
export function saveSchedule(store, { from, week }, actor = {}, now = Date.now()) {
  if (!validDay(from)) fail('Informe a partir de que dia o expediente vale.')
  const checked = validWeek(week)
  const versions = (Array.isArray(store.productivitySchedule?.versions) ? store.productivitySchedule.versions : []).filter((item) => item.from !== from)
  versions.push({ from, week: checked, by: actor.name || null, at: new Date(now).toISOString() })
  store.productivitySchedule = { versions: versions.sort((left, right) => left.from.localeCompare(right.from)) }
  return store.productivitySchedule
}
// "Seg a qui 07:30–12:00 e 13:00–17:30 · Sex 07:30–12:00 e 13:00–16:30": the days with the same hours together.
const shortDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const hoursText = (day) => day.lunchStart ? `${day.start}–${day.lunchStart} e ${day.lunchEnd}–${day.end}` : `${day.start}–${day.end}`
export function weekText(week) {
  const groups = []
  week.forEach((day, index) => {
    if (!day) return
    const text = hoursText(day), last = groups.at(-1)
    if (last && last.text === text && last.to === index - 1) last.to = index
    else groups.push({ from: index, to: index, text })
  })
  return groups.map((group) => `${shortDays[group.from]}${group.to > group.from ? `${group.to - group.from > 1 ? ' a ' : ' e '}${shortDays[group.to].toLowerCase()}` : ''} ${group.text}`).join(' · ') || 'Sem dias de trabalho'
}

// ——— days and intervals ———
export const dayStart = (date) => Date.parse(`${date}T03:00:00Z`)
export const localDay = (time) => new Date(time - OFFSET).toISOString().slice(0, 10)
export const addDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)
export const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay()
export function datesBetween(start, end) {
  const dates = []
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date)
  return dates
}
const at = (date, time) => dayStart(date) + minutesOf(time) * MINUTE
export const total = (list) => list.reduce((sum, item) => sum + item.end - item.start, 0)
export const clip = (list, from, to) => list.map((item) => ({ ...item, start: Math.max(item.start, from), end: Math.min(item.end, to) })).filter((item) => item.end > item.start)
export function merge(list) {
  const merged = []
  for (const { start, end } of [...list].filter((item) => item.end > item.start).sort((left, right) => left.start - right.start)) {
    const last = merged.at(-1)
    if (last && start <= last.end) last.end = Math.max(last.end, end)
    else merged.push({ start, end })
  }
  return merged
}
// Both lists merged (sorted, without overlaps).
export function intersect(left, right) {
  const result = []
  let i = 0, j = 0
  while (i < left.length && j < right.length) {
    const start = Math.max(left[i].start, right[j].start), end = Math.min(left[i].end, right[j].end)
    if (end > start) result.push({ start, end })
    if (left[i].end < right[j].end) i++
    else j++
  }
  return result
}
export function subtract(list, cut) {
  const result = []
  for (const item of list) {
    let cursor = item.start
    for (const piece of cut) {
      if (piece.end <= cursor || piece.start >= item.end) continue
      if (piece.start > cursor) result.push({ start: cursor, end: piece.start })
      cursor = Math.max(cursor, piece.end)
    }
    if (cursor < item.end) result.push({ start: cursor, end: item.end })
  }
  return result
}

// The schedule of one day: the work blocks (morning and afternoon) and the lunch; a day off or a holiday nobody works has
// none, only the hour the lunch usually is (`rest`: the one of that weekday, or of the first day of the week with lunch).
export function dayPlan(date, week, holiday = null) {
  const usual = [week[weekdayOf(date)], ...week].find((day) => day?.lunchStart)
  const rest = usual ? [{ start: at(date, usual.lunchStart), end: at(date, usual.lunchEnd) }] : []
  const start = dayStart(date), base = { date, start, end: start + DAY, work: [], lunch: [], rest, first: null, last: null, holiday: holiday?.name || null }
  const rule = holiday && !holiday.work ? null : week[weekdayOf(date)]
  if (!rule) return base
  const lunch = rule.lunchStart ? [{ start: at(date, rule.lunchStart), end: at(date, rule.lunchEnd) }] : []
  const work = lunch.length ? [{ start: at(date, rule.start), end: lunch[0].start }, { start: lunch[0].end, end: at(date, rule.end) }] : [{ start: at(date, rule.start), end: at(date, rule.end) }]
  return { ...base, work, lunch, first: work[0].start, last: work.at(-1).end }
}
// The plans of the days, with the holidays of Planejamento › Feriados: a holiday answered "não vai trabalhar", or not
// answered at all, has no schedule (work on it is outside the schedule).
export function dayPlans(store, start, end) {
  const versions = scheduleVersions(store)
  const holidays = new Map(holidaysBetween(store || {}, start, end, [0, 1, 2, 3, 4, 5, 6]).map((item) => [item.date, item]))
  const off = new Set(offDays([...holidays.values()]))
  return datesBetween(start, end).map((date) => dayPlan(date, weekOn(versions, date), holidays.has(date) ? { name: holidays.get(date).name, work: !off.has(date) } : null))
}

// ——— the sessions ———
// How a session ended, for the idle time that came after it ("De onde veio o tempo ocioso").
export const NO_REASON = 'Sem motivo'
export function endingReason(session) {
  if (!session) return NO_REASON
  if (session.endedBy === 'paused') return session.reason || NO_REASON
  return { stage_completed: 'Etapa concluída', completed: 'OS concluída', session_ended: 'OS concluída', admin_interrupted: 'Interrompido pelo escritório' }[session.endedBy] || NO_REASON
}
export const endingLabels = { paused: 'Pausa', stage_completed: 'Etapa concluída', completed: 'OS concluída', session_ended: 'OS concluída', admin_interrupted: 'Interrompido pelo escritório', machine_changed: 'Troca de máquina', labor_service_changed: 'Troca de serviço', resource_changed: 'Troca de máquina ou serviço' }

// Every period of work of the OS (reportData.js workIntervals), with what the day needs: the piece, who entered it by hand
// in the office (Lançar operação), the pieces registered in it. An open session runs until now.
export function workSessions(orders, now = Date.now()) {
  const manual = new Map(), pieces = new Map(), services = new Map()
  for (const order of orders || []) {
    services.set(order.code, order.service || '')
    for (const event of order.operationEvents || []) {
      if (!event?.sessionId) continue
      if (['started', 'resumed'].includes(event.type) && event.manual) manual.set(event.sessionId, event.manual.adminName || 'Administrador')
      if (event.type === 'stage_progress') {
        if (!pieces.has(event.sessionId)) pieces.set(event.sessionId, [])
        pieces.get(event.sessionId).push({ at: Date.parse(event.at), quantity: Math.max(0, Number(event.quantity) || 0) })
      }
    }
  }
  return workIntervals(orders || [], now).filter((item) => item.employeeId != null || item.employeeName).map((item) => ({
    ...item,
    person: String(item.employeeId ?? `nome:${item.employeeName}`),
    service: services.get(item.orderCode) || '',
    resource: item.machineName || item.laborServiceName || '',
    resourceKey: item.machineId != null ? `machine:${item.machineId}` : item.laborServiceId != null ? `service:${item.laborServiceId}` : `name:${item.machineName || item.laborServiceName || ''}`,
    resourceKind: item.machineId != null ? 'machine' : 'service',
    manualBy: manual.get(item.sessionId) || null,
    pieces: (pieces.get(item.sessionId) || []).filter((entry) => entry.at > item.start && entry.at <= item.end).reduce((sum, entry) => sum + entry.quantity, 0),
  }))
}
// More than 12 hours in a row: forgotten running (its time outside the schedule does not count). Work that only goes past
// midnight may be real, so it counts, but is shown to be checked as well.
const leftRunning = (session) => session.end - session.start > OPEN_SESSION_HOURS * HOUR
export const maybeLeftOpen = (session) => leftRunning(session) || localDay(session.start) !== localDay(session.end - 1)

// The lunch of a day without schedule: the usual hour, for whoever worked more than 6 hours without stopping for one hour.
function restOf(plan, worked) {
  const stopped = worked.some((item, index) => index > 0 && item.start - worked[index - 1].end >= HOUR)
  return total(worked) > LONG_DAY_HOURS * HOUR && !stopped ? intersect(worked, plan.rest) : []
}

// ——— one person, one day ———
const EMPTY = { expected: 0, productive: 0, within: 0, outside: 0, idle: 0, lunch: 0, uncounted: 0 }
// Whoever worked in the period, also only outside the schedule (or with a record to be checked): the ranking.
export const hasWork = (row) => Boolean(row.presentDays || row.outside || row.uncounted)
// `sessions`: the person's sessions (any day). `detail`: also the hours of the day and the gaps (for the day view).
export function personDay(plan, sessions, now = Date.now(), { detail = false } = {}) {
  const own = sessions.filter((item) => item.start < plan.end && item.end > plan.start)
  const merged = merge(clip(own, plan.start, plan.end))
  const scheduled = plan.work.length > 0
  const until = Math.min(now, plan.end)
  const result = { date: plan.date, status: 'off', ...EMPTY, scheduledMs: total(plan.work), first: null, last: null, working: false, gaps: [], resources: [], until }
  if (plan.start >= now) return { ...result, status: 'future' }
  // Outside the schedule only what was not forgotten running counts.
  const counted = merge(clip(own.filter((item) => !leftRunning(item)), plan.start, plan.end))
  const lunch = scheduled ? plan.lunch : restOf(plan, counted)
  const schedule = merge([...plan.work, ...lunch])
  const inWork = intersect(merged, plan.work), outsideParts = subtract(counted, schedule)
  result.outside = total(outsideParts)
  result.uncounted = total(subtract(merged, merge([...schedule, ...counted])))
  // Present: some record started on the day, or reached its schedule (a forgotten session from the day before does too).
  const present = own.some((item) => item.start >= plan.start && item.start < plan.end) || (scheduled && own.some((item) => item.start < plan.last && item.end > plan.first))
  if (own.length) {
    result.first = Math.min(...own.map((item) => Math.max(item.start, plan.start)))
    result.last = Math.max(...own.map((item) => Math.min(item.end, plan.end)))
    result.working = own.some((item) => item.active && item.end >= until)
  }
  if (!scheduled) result.status = merged.length ? 'extra' : 'off'
  else if (present) result.status = 'present'
  else result.status = now < plan.first ? 'future' : 'absent'
  if (result.status === 'present') {
    result.within = total(inWork)
    const gaps = subtract(clip(plan.work, plan.start, until), merged)
    result.idle = total(gaps)
    // Each gap comes from how the last session before it ended that day; none before it: "Sem motivo".
    const ended = own.filter((item) => !item.active).sort((left, right) => left.end - right.end)
    result.gaps = gaps.map((gap) => ({ ...gap, reason: endingReason(ended.filter((item) => item.end <= gap.start && item.end >= plan.start).at(-1)) }))
  }
  // The lunch already begun (today, only up to now); a day without record has none.
  const lunchParts = result.status === 'present' || result.status === 'extra' ? clip(lunch, plan.start, until) : []
  result.lunch = total(lunchParts)
  result.productive = result.within + result.outside
  result.expected = result.productive + result.idle
  // The time on each machine or service (the same "produtiva" of the day).
  const byResource = new Map()
  for (const session of own) {
    const { within, outside } = partsOf(session, plan, schedule)
    const ms = total(within) + (leftRunning(session) ? 0 : total(outside))
    if (!ms) continue
    const entry = byResource.get(session.resourceKey) || { key: session.resourceKey, name: session.resource, kind: session.resourceKind, ms: 0 }
    entry.ms += ms
    byResource.set(session.resourceKey, entry)
  }
  result.resources = [...byResource.values()]
  if (detail) {
    result.hours = Array.from({ length: 24 }, (_, hour) => {
      const window = [{ start: plan.start + hour * HOUR, end: plan.start + (hour + 1) * HOUR }]
      const within = total(intersect(inWork, window)), outside = total(intersect(outsideParts, window)), idle = total(intersect(result.gaps, window))
      return { hour, ...EMPTY, expected: within + outside + idle, productive: within + outside, within, outside, idle, lunch: total(intersect(lunchParts, window)) }
    })
    Object.assign(result, { sessions: own.sort((left, right) => left.start - right.start), schedule, lunchParts })
  }
  return result
}
// One session on one day: what is within the work blocks and what is outside the schedule (the lunch is neither).
function partsOf(session, plan, schedule) {
  const own = clip([session], plan.start, plan.end)
  return { within: intersect(own, plan.work), outside: subtract(own, schedule) }
}

// ——— the report ———
const isOperator = (employee) => employee?.type === 'operator' || employee?.type === 'both'
const isActive = (employee) => employee?.active !== false && Number(employee?.active) !== 0
const rate = (productive, expected) => expected > 0 ? productive / expected : null
const sum = (rows, key) => rows.reduce((value, row) => value + (row[key] || 0), 0)
const shortDate = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`
const iso = (time) => new Date(time).toISOString()

// The people of the screen: active operators (and "os dois"), plus anyone with work in the period (an inactive employee, or
// one removed from the registry, with the name the sessions recorded), filtered by sector.
function peopleOf(employees, sessions, range, sectorId) {
  const registry = new Map((employees || []).map((employee) => [String(employee.id), employee]))
  const people = new Map()
  for (const employee of employees || []) if (isOperator(employee) && isActive(employee)) people.set(String(employee.id), employee)
  for (const session of sessions) {
    if (session.start >= range.end || session.end <= range.start || people.has(session.person)) continue
    people.set(session.person, registry.get(session.person) || { id: session.person, name: session.employeeName || 'Funcionário removido', removed: true, sectorIds: [] })
  }
  const list = [...people.entries()].map(([key, employee]) => ({ key, employee }))
  return (sectorId ? list.filter(({ employee }) => (employee.sectorIds || []).map(String).includes(String(sectorId))) : list)
    .sort((left, right) => String(left.employee.name).localeCompare(String(right.employee.name), 'pt-BR'))
}

const absenceKey = (date, person) => `${date}|${person}`
export function absenceMarks(store) {
  return new Map((Array.isArray(store?.productivityAbsences) ? store.productivityAbsences : []).map((item) => [item.key, item]))
}
// Marks the reason of a day without record (Falta, Férias, Atestado, Folga); an empty reason takes the mark away.
export function markAbsence(store, { date, employeeId, reason }, actor = {}, now = Date.now()) {
  if (!validDay(date)) fail('Informe o dia.')
  if (employeeId == null || String(employeeId).trim() === '' || String(employeeId).length > 80) fail('Informe o colaborador.')
  const text = String(reason ?? '').trim()
  if (text && !ABSENCE_REASONS.includes(text)) fail('Escolha falta, férias, atestado ou folga.')
  const key = absenceKey(date, String(employeeId))
  const list = (Array.isArray(store.productivityAbsences) ? store.productivityAbsences : []).filter((item) => item.key !== key)
  if (text) list.push({ key, date, employeeId: String(employeeId), reason: text, by: actor.name || null, at: new Date(now).toISOString() })
  store.productivityAbsences = list
  return text ? list.at(-1) : null
}

// ——— Férias (2026-12-15, "Informar férias" at the bottom of the screen) ———
// One period (first and last day, both included) of one person, in the past or ahead. A working day inside it without any
// record is "De férias", not "Sem registro" (and stays out of the aproveitamento, as before); a day with a record still
// counts as usual. The same person cannot have two periods that cross. The days are counted as calendar days, as in the CLT.
export const MAX_VACATION_DAYS = 366
export const vacationList = (store) => Array.isArray(store?.productivityVacations) ? store.productivityVacations : []
export const calendarDays = (start, end) => Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1
const dateBr = (date) => date.split('-').reverse().join('/')
// `update`: an edit of the period `id` (it must still exist); without it, a new period with that id.
export function saveVacation(store, { id, employeeId, employeeName, start, end, note }, { actor = {}, now = Date.now(), update = false } = {}) {
  if (!id || String(id).length > 80) fail('Férias não encontradas.', 404)
  const list = vacationList(store)
  const existing = list.find((item) => item.id === String(id))
  if (update && !existing) fail('Estas férias foram removidas por outra pessoa. Atualize a tela.', 404)
  if (!update && existing) fail('Estas férias já foram lançadas.', 409)
  if (employeeId == null || String(employeeId).trim() === '' || String(employeeId).length > 80) fail('Escolha o colaborador.')
  if (!validDay(start) || !validDay(end)) fail('Informe o primeiro e o último dia das férias.')
  if (start > end) fail('O último dia das férias não pode ser antes do primeiro.')
  if (calendarDays(start, end) > MAX_VACATION_DAYS) fail(`Informe férias de até ${MAX_VACATION_DAYS} dias.`)
  const text = String(note ?? '').trim()
  if (text.length > 200) fail('A observação pode ter até 200 caracteres.')
  const person = String(employeeId)
  const clash = list.find((item) => item.id !== String(id) && item.employeeId === person && item.start <= end && start <= item.end)
  if (clash) fail(`${employeeName || 'Este colaborador'} já tem férias de ${dateBr(clash.start)} a ${dateBr(clash.end)}. Edite esse período em vez de lançar outro.`, 409)
  const saved = {
    id: String(id), employeeId: person, employeeName: String(employeeName || existing?.employeeName || ''), start, end, note: text,
    by: existing ? existing.by : actor.name || null, at: existing ? existing.at : new Date(now).toISOString(),
    ...(existing ? { changedBy: actor.name || null, changedAt: new Date(now).toISOString() } : {}),
  }
  store.productivityVacations = existing ? list.map((item) => item.id === saved.id ? saved : item) : [...list, saved]
  return saved
}
export function removeVacation(store, id) {
  const list = vacationList(store)
  const found = list.find((item) => item.id === String(id))
  if (!found) fail('Estas férias já foram removidas.', 404)
  store.productivityVacations = list.filter((item) => item.id !== found.id)
  return found
}

// Days in buckets for the chart: one bar per day up to 31 days, one per week (Sunday to Saturday) above that.
function bucketsOf(plans) {
  if (plans.length <= 31) return plans.map((plan) => ({ key: plan.date, start: plan.date, end: plan.date, dates: [plan.date], holiday: plan.holiday }))
  const buckets = []
  for (const plan of plans) {
    const last = buckets.at(-1)
    if (last && weekdayOf(plan.date) !== 0) { last.end = plan.date; last.dates.push(plan.date) }
    else buckets.push({ key: plan.date, start: plan.date, end: plan.date, dates: [plan.date], holiday: null })
  }
  return buckets
}

function addUp(target, day) {
  for (const key of Object.keys(EMPTY)) target[key] = (target[key] || 0) + (day[key] || 0)
  return target
}

// The whole report of a period (`start`/`end`, days) for the team or one person (`employeeId`), optionally one sector.
// `previous`: also the totals of the period of the same length right before, for the comparison. `keepDays`: the days of
// each person also in the team report (the PDF completo draws one chart per person).
export function productivityReport({ store, orders, employees, sessions: given, start, end, now = Date.now(), employeeId = null, sectorId = null, previous = true, keepDays = false }) {
  const range = { start: dayStart(start), end: dayStart(end) + DAY }
  const sessions = given || workSessions(orders, now)
  const plans = dayPlans(store, start, end)
  const marks = absenceMarks(store)
  const away = new Map()
  for (const item of vacationList(store)) if (item.start <= end && start <= item.end) away.set(item.employeeId, [...(away.get(item.employeeId) || []), item])
  const onVacation = (person, date) => (away.get(person) || []).some((item) => item.start <= date && date <= item.end)
  const sectors = new Map((store?.sectors || []).map((sector) => [String(sector.id), sector.name]))
  const everyone = peopleOf(employees, sessions, range, sectorId)
  const people = employeeId == null ? everyone : everyone.filter(({ key }) => key === String(employeeId))
  const byPerson = new Map(people.map(({ key }) => [key, []]))
  for (const session of sessions) byPerson.get(session.person)?.push(session)
  const single = start === end
  const days = new Map(plans.map((plan) => [plan.date, { ...EMPTY, present: 0, absent: [], extra: 0, vacation: 0 }]))
  const resources = new Map(), reasons = new Map()
  const rows = people.map(({ key, employee }) => {
    const own = byPerson.get(key)
    const row = { id: key, name: employee.name, removed: Boolean(employee.removed), inactive: !employee.removed && !isActive(employee), sectors: (employee.sectorIds || []).map((id) => sectors.get(String(id))).filter(Boolean), ...EMPTY, presentDays: 0, absentDays: 0, vacationDays: 0, workDays: 0, resources: new Map(), working: false, days: [] }
    for (const plan of plans) {
      const day = personDay(plan, own, now, { detail: single })
      // Someone no longer on the team (inactive, removed) is never "sem registro": only the days worked count.
      if (day.status === 'absent' && (employee.removed || !isActive(employee))) day.status = 'off'
      // On vacation: a working day without record is "De férias" (`vacation` also marks the days still ahead).
      const vacation = plan.work.length > 0 && onVacation(key, plan.date)
      if (day.status === 'absent' && vacation) day.status = 'vacation'
      const bucket = days.get(plan.date)
      if (day.status === 'present' || day.status === 'absent') row.workDays += 1
      addUp(row, day); addUp(bucket, day)
      if (day.status === 'present') { row.presentDays += 1; bucket.present += 1 }
      if (day.status === 'extra') bucket.extra += 1
      if (day.status === 'vacation') { row.vacationDays += 1; bucket.vacation += 1 }
      if (day.status === 'absent') {
        row.absentDays += 1
        bucket.absent.push({ id: key, name: employee.name, reason: marks.get(absenceKey(plan.date, key))?.reason || null, scheduledMs: day.scheduledMs })
      }
      if (day.working) row.working = true
      for (const gap of day.gaps) reasons.set(gap.reason, (reasons.get(gap.reason) || 0) + gap.end - gap.start)
      for (const resource of day.resources) {
        const mine = row.resources.get(resource.key) || { ...resource, ms: 0 }
        mine.ms += resource.ms
        row.resources.set(resource.key, mine)
        const all = resources.get(resource.key) || { ...resource, ms: 0, people: new Set() }
        all.ms += resource.ms
        all.people.add(key)
        resources.set(resource.key, all)
      }
      row.days.push({ date: plan.date, status: day.status, ...addUp({}, day), first: day.first == null ? null : iso(day.first), last: day.last == null ? null : iso(day.last), working: day.working, reason: day.status === 'absent' ? marks.get(absenceKey(plan.date, key))?.reason || null : null, ...(vacation ? { vacation: true } : {}), ...(single ? { detail: day } : {}) })
    }
    row.rate = rate(row.productive, row.expected)
    row.top = [...row.resources.values()].sort((left, right) => right.ms - left.ms).slice(0, 3).map(({ name, kind, ms }) => ({ name, kind, ms }))
    row.openSessions = own.filter((session) => session.start < range.end && session.end > range.start && maybeLeftOpen(session)).length
    delete row.resources
    return row
  })

  const totals = { ...EMPTY }
  for (const row of rows) addUp(totals, row)
  totals.rate = rate(totals.productive, totals.expected)
  totals.absentDays = sum(rows, 'absentDays')
  totals.presentDays = sum(rows, 'presentDays')
  totals.vacationDays = sum(rows, 'vacationDays')
  totals.people = rows.filter(hasWork).length

  const planOf = new Map(plans.map((plan) => [plan.date, plan]))
  const buckets = bucketsOf(plans).map((bucket) => {
    const parts = bucket.dates.map((date) => days.get(date)), plan = planOf.get(bucket.start)
    const status = bucket.dates.length > 1 ? 'week' : plan.start >= now ? 'future' : plan.work.length ? 'work' : 'off'
    const result = { key: bucket.key, start: bucket.start, end: bucket.end, label: bucket.dates.length > 1 ? `${shortDate(bucket.start)} a ${shortDate(bucket.end)}` : shortDate(bucket.start), status, holiday: bucket.holiday, ...EMPTY, present: 0, absent: 0, extra: 0, vacation: 0 }
    for (const part of parts) { addUp(result, part); result.present += part.present; result.absent += part.absent.length; result.extra += part.extra; result.vacation += part.vacation }
    result.rate = rate(result.productive, result.expected)
    return result
  })

  // Who had no record, day by day (the team view and the exports say who was away on each day).
  const absences = plans.map((plan) => ({ date: plan.date, holiday: plan.holiday, people: days.get(plan.date).absent })).filter((day) => day.people.length)
  const openSessions = sessions.filter((session) => byPerson.has(session.person) && session.start < range.end && session.end > range.start && maybeLeftOpen(session))
    .sort((left, right) => left.start - right.start)
    .map((session) => ({ person: session.person, name: people.find(({ key }) => key === session.person)?.employee.name || session.employeeName, orderCode: session.orderCode, service: session.service, resource: session.resource, start: iso(session.start), end: session.active ? null : iso(session.end), durationMs: session.end - session.start, active: Boolean(session.active), endedBy: session.endedBy || null }))

  const report = {
    start, end, generatedAt: iso(now), until: iso(Math.min(now, range.end)),
    // `week`: the schedule of the last day of the period; `latest`: the newest one (the form of Expediente starts from it).
    schedule: { text: weekText(weekOn(scheduleVersions(store), end)), week: weekOn(scheduleVersions(store), end), latest: scheduleVersions(store).at(-1).week, versions: scheduleVersions(store).slice(1).map(({ from, by, at: savedAt }) => ({ from, by: by || null, at: savedAt || null })) },
    totals, buckets,
    people: rows.map(({ days: list, ...row }) => employeeId == null && !keepDays ? row : { ...row, days: list.map(({ detail, ...day }) => day) }),
    resources: [...resources.values()].sort((left, right) => right.ms - left.ms).map(({ people: who, ...item }) => ({ ...item, people: who.size })),
    idleReasons: [...reasons].map(([reason, ms]) => ({ reason, ms })).sort((left, right) => right.ms - left.ms),
    absences, openSessions,
    // The vacations that touch the period, of the people on screen (the filters of person and sector apply).
    vacations: people.flatMap(({ key, employee }) => (away.get(key) || []).map((item) => ({
      id: item.id, employeeId: key, name: employee.name || item.employeeName, start: item.start, end: item.end, note: item.note || '', by: item.by || null, at: item.at || null,
      days: calendarDays(item.start, item.end), workDays: plans.filter((plan) => plan.work.length > 0 && item.start <= plan.date && plan.date <= item.end).length,
    }))).sort((left, right) => left.start.localeCompare(right.start) || String(left.name).localeCompare(String(right.name), 'pt-BR')),
  }
  if (single) {
    const plan = plans[0]
    report.day = { date: plan.date, holiday: plan.holiday, schedule: plan.work.length ? { work: plan.work.map((item) => ({ start: iso(item.start), end: iso(item.end) })), lunch: plan.lunch.map((item) => ({ start: iso(item.start), end: iso(item.end) })) } : null, hours: Array.from({ length: 24 }, (_, hour) => ({ hour, ...EMPTY })) }
    for (const row of rows) for (const hour of row.days[0].detail.hours) addUp(report.day.hours[hour.hour], hour)
    report.day.people = rows.map((row) => { const { detail, ...day } = row.days[0]; return { id: row.id, name: row.name, ...day, rate: rate(day.productive, day.expected) } })
    if (employeeId != null && rows[0]) report.day.log = dayLog(rows[0].days[0].detail, plan)
  }
  if (employeeId != null) report.days = report.people[0]?.days || []
  if (previous) {
    const length = Math.round((range.end - range.start) / DAY)
    const before = productivityReport({ store, orders, employees, sessions, start: addDays(start, -length), end: addDays(start, -1), now, employeeId, sectorId, previous: false })
    report.previous = { start: before.start, end: before.end, productive: before.totals.productive, expected: before.totals.expected, rate: before.totals.rate }
  }
  return report
}

// The record of one person's day, in order: each period of work (OS, stage, machine or service, pieces, who entered it by
// hand), each idle gap of the schedule with where it came from, and the lunch.
export function dayLog(day, plan) {
  if (!day) return []
  const outsideOf = (session) => total(partsOf(session, plan, day.schedule).outside)
  const entries = (day.sessions || []).map((session) => ({
    kind: 'work', start: iso(Math.max(session.start, plan.start)), end: session.active ? null : iso(Math.min(session.end, plan.end)), startedBefore: session.start < plan.start, endsAfter: session.end > plan.end,
    durationMs: Math.min(session.end, plan.end) - Math.max(session.start, plan.start), orderCode: session.orderCode, service: session.service, stage: session.stageName || '', resource: session.resource, resourceKind: session.resourceKind,
    pieces: session.pieces, manualBy: session.manualBy, ending: session.active ? 'Em andamento' : endingLabels[session.endedBy] || 'Encerrada', reason: session.endedBy === 'paused' ? session.reason || '' : '',
    outsideMs: leftRunning(session) ? 0 : outsideOf(session), uncountedMs: leftRunning(session) ? outsideOf(session) : 0, openLong: maybeLeftOpen(session),
  }))
  for (const gap of day.gaps) entries.push({ kind: 'idle', start: iso(gap.start), end: iso(gap.end), durationMs: gap.end - gap.start, reason: gap.reason })
  for (const lunch of day.lunchParts) entries.push({ kind: 'lunch', start: iso(lunch.start), end: iso(lunch.end), durationMs: lunch.end - lunch.start })
  return entries.sort((left, right) => Date.parse(left.start) - Date.parse(right.start) || (left.kind === 'work' ? -1 : 1))
}
