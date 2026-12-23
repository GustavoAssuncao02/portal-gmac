import { maintenancePeriods } from './machineUsage.js'
import { workTitle } from './offerItems.js'
import { orderStages } from './planningRules.js'
import { WEEKDAYS, addDays, clip, datesBetween, dayPlans, dayStart, endingLabels, endingReason, intersect, localDay, merge, scheduleVersions, subtract, total, weekOn, weekText, weekdayOf, workSessions } from './productivityRules.js'

// Painel de análise (2026-12-23) of one machine (Máquinas) or one labor service (Serviços): how much it was used in a
// month or week, by whom, on which OS, when it usually stands still, and the same for one day. The rules, for both:
// - used (`used`): all the time with somebody working. On a machine two sessions at once are one period of use (as in the
//   BI of the screen); a service may have several people at once, so its hours are the sum of the hours of each person;
// - occupied: at least one person, counted once. The occupancy, the idle time and the curve come from it;
// - the idle time only exists within the work schedule (Produtividade › Expediente), without the lunch, the holidays and,
//   on a machine, the maintenance. What was used during the lunch and outside the schedule is shown apart;
// - occupancy = occupied within the schedule ÷ (that + idle).
// The days before the first record of the portal are not idle time: they are left out (`recordsFrom`).
// Days and hours in Bahia time. Shared by the screens (GET), the PDF and the Excel (resourceAnalysisPdf.js).
const DAY = 86400000, HOUR = 3600000, HALF = HOUR / 2, SLOTS = 48
export const RECENT_DAYS = 90
export const MIN_PATTERN_DAYS = 5
export const resourceKinds = {
  machine: { field: 'machineId', list: 'machines', planned: 'machine', missing: 'Máquina não encontrada.' },
  service: { field: 'laborServiceId', list: 'laborServices', planned: 'labor-service', missing: 'Serviço não encontrado.' },
}
const UNKNOWN = 'Operador não identificado'
const iso = (time) => new Date(time).toISOString()
const share = (part, whole) => whole > 0 ? part / whole : null
const sum = (rows, key) => rows.reduce((value, row) => value + (row[key] || 0), 0)
const byName = (left, right) => String(left.name).localeCompare(String(right.name), 'pt-BR')

// What each person (service) or the machine did, without counting the same minute twice.
const loadsOf = (kind, sessions) => {
  if (kind === 'machine') return [merge(sessions)]
  const people = new Map()
  for (const session of sessions) people.set(session.person, [...(people.get(session.person) || []), session])
  return [...people.values()].map(merge)
}

// One row per day, from the plans of the days, up to `until`. `maintenance`: periods of the machine (none on a service).
function dayRows(kind, sessions, maintenance, plans, until) {
  return plans.filter((plan) => plan.start < until).map((plan) => {
    const own = clip(sessions, plan.start, Math.min(plan.end, until))
    const occupied = merge(own), schedule = clip(plan.work, plan.start, until), lunch = clip(plan.lunch, plan.start, until)
    const stopped = subtract(intersect(schedule, maintenance), occupied)
    const idle = subtract(subtract(schedule, occupied), stopped)
    const loads = loadsOf(kind, own), planned = merge([...plan.work, ...plan.lunch])
    const part = (pick) => loads.reduce((value, load) => value + total(pick(load)), 0)
    return {
      plan, own, occupied, schedule, lunch, idle, stopped,
      date: plan.date, holiday: plan.holiday, scheduled: plan.work.length > 0,
      used: part((load) => load), within: part((load) => intersect(load, plan.work)), lunchUsed: part((load) => intersect(load, plan.lunch)), outside: part((load) => subtract(load, planned)),
      occupiedMs: total(intersect(occupied, plan.work)), idleMs: total(idle), maintenanceMs: total(stopped), scheduleMs: total(schedule),
    }
  })
}
function totalsOf(rows) {
  const occupied = sum(rows, 'occupiedMs'), idle = sum(rows, 'idleMs')
  const usedDays = rows.filter((row) => row.used > 0).length
  const workingDays = rows.filter((row) => row.scheduleMs > 0).length
  return {
    used: sum(rows, 'used'), within: sum(rows, 'within'), lunch: sum(rows, 'lunchUsed'), outside: sum(rows, 'outside'),
    occupied, idle, maintenance: sum(rows, 'maintenanceMs'), schedule: sum(rows, 'scheduleMs'), occupancy: share(occupied, occupied + idle),
    usedDays, workingDays, unusedDays: rows.filter((row) => row.scheduleMs > 0 && !row.used).length, averageMs: usedDays ? sum(rows, 'used') / usedDays : 0,
  }
}

// ——— the usual use along the day ———
const hourText = (slot) => `${Math.floor(slot / 2)}h${slot % 2 ? '30' : ''}`
const percentText = (value) => `${Math.round((value || 0) * 100)}%`
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const onWeekdays = ['aos domingos', 'às segundas-feiras', 'às terças-feiras', 'às quartas-feiras', 'às quintas-feiras', 'às sextas-feiras', 'aos sábados']

function emptySlots() { return Array.from({ length: SLOTS }, (_, slot) => ({ slot, available: 0, used: 0, days: 0, usedDays: 0, lunch: 0, lunchUsed: 0 })) }
const cellOf = (slots) => { const available = sum(slots, 'available'); return { available, used: sum(slots, 'used'), occupancy: share(sum(slots, 'used'), available) } }

// The curve (each half hour of the schedule), the map (weekday × hour) and the sentences, from a list of days.
function patternOf(kind, rows) {
  const slots = emptySlots(), weekdays = Array.from({ length: 7 }, emptySlots), blocks = []
  for (const row of rows) {
    if (!row.scheduleMs) continue
    const weekday = weekdayOf(row.date), available = subtract(row.schedule, row.stopped), used = intersect(row.occupied, row.plan.work)
    for (let slot = 0; slot < SLOTS; slot++) {
      const window = [{ start: row.plan.start + slot * HALF, end: row.plan.start + (slot + 1) * HALF }]
      const free = total(intersect(available, window)), busy = total(intersect(used, window)), lunch = total(intersect(row.lunch, window)), lunchUsed = total(intersect(intersect(row.occupied, row.lunch), window))
      for (const target of [slots[slot], weekdays[weekday][slot]]) {
        target.available += free; target.used += busy; target.lunch += lunch; target.lunchUsed += lunchUsed
        if (free) target.days += 1
        if (busy) target.usedDays += 1
      }
    }
    // Each half of the day that was available: was it used at all? A day without lunch has no halves.
    for (const block of row.plan.lunch.length ? row.plan.work : []) {
      const free = total(intersect(available, [block]))
      if (free < total([block]) * 0.9) continue
      blocks.push({ weekday, name: block.start < row.plan.lunch[0].start ? 'morning' : 'afternoon', used: total(intersect(used, [block])) })
    }
  }
  const shown = slots.filter((slot) => slot.available || slot.lunch)
  const from = shown.length ? shown[0].slot : 0, to = shown.length ? shown.at(-1).slot : -1
  const curve = slots.slice(from, to + 1).map((slot) => ({ ...slot, start: hourText(slot.slot), end: hourText(slot.slot + 1), kind: slot.available ? 'work' : slot.lunch ? 'lunch' : 'off', occupancy: share(slot.used, slot.available) }))
  const hours = []
  for (let hour = Math.floor(from / 2); shown.length && hour <= Math.floor(to / 2); hour++) hours.push(hour)
  const map = [1, 2, 3, 4, 5, 6, 0].filter((weekday) => weekdays[weekday].some((slot) => slot.available)).map((weekday) => ({
    weekday, name: WEEKDAYS[weekday], days: Math.max(...weekdays[weekday].map((slot) => slot.days)),
    cells: hours.map((hour) => { const pair = weekdays[weekday].slice(hour * 2, hour * 2 + 2), cell = cellOf(pair); return { hour, ...cell, usedDays: Math.max(...pair.map((slot) => slot.usedDays)), kind: cell.available ? 'work' : sum(pair, 'lunch') ? 'lunch' : 'off' } }),
    ...cellOf(weekdays[weekday]),
  }))
  const totals = totalsOf(rows)
  return {
    start: rows[0]?.date ?? null, end: rows.at(-1)?.date ?? null, workingDays: totals.workingDays, usedDays: totals.usedDays, occupancy: totals.occupancy,
    curve, hours, map, insights: insightsOf(kind, curve, map, blocks, totals),
  }
}

// The runs of half hours that pass `test`, the lunch in the middle does not break them; at least one hour of schedule.
function runsOf(curve, test) {
  const work = curve.filter((slot) => slot.kind === 'work'), runs = []
  let run = []
  const close = () => { if (run.length >= 2) runs.push(run); run = [] }
  work.forEach((slot, index) => {
    const previous = work[index - 1]
    // Only the lunch may be between two half hours of the same run.
    if (previous && run.length && slot.slot !== previous.slot + 1 && curve.some((item) => item.slot > previous.slot && item.slot < slot.slot && item.kind === 'off')) close()
    if (test(slot)) run.push(slot)
    else close()
  })
  close()
  return runs.map((list) => ({ from: list[0].slot, to: list.at(-1).slot + 1, slots: list.length, ...cellOf(list), work }))
}
const periodText = (run) => {
  const covers = (slots) => slots.length > 0 && slots.every((slot) => slot.slot >= run.from && slot.slot < run.to)
  const lunch = run.work.findIndex((slot, index) => index > 0 && slot.slot > run.work[index - 1].slot + 1)
  const range = `das ${hourText(run.from)} às ${hourText(run.to)}`
  if (lunch < 0) return range
  if (run.from >= run.work[lunch].slot && covers(run.work.slice(lunch))) return `à tarde, ${range}`
  if (run.to <= run.work[lunch - 1].slot + 1 && covers(run.work.slice(0, lunch))) return `de manhã, ${range}`
  return range
}

function insightsOf(kind, curve, map, blocks, totals) {
  const machine = kind === 'machine', stopped = machine ? 'parada' : 'sem uso', mean = totals.occupancy || 0
  if (!totals.workingDays) return [{ kind: 'info', text: 'Sem dias de expediente no período.', detail: '' }]
  if (!totals.usedDays) return [{ kind: 'idle', text: `Sem nenhum uso em ${plural(totals.workingDays, 'dia', 'dias')} de expediente.`, detail: '' }]
  if (totals.workingDays < MIN_PATTERN_DAYS) return [{ kind: 'info', text: 'Ainda não há dias suficientes para identificar um padrão.', detail: `São necessários pelo menos ${MIN_PATTERN_DAYS} dias de expediente.` }]
  const list = []
  const unused = totals.unusedDays ? `Sem uso em ${totals.unusedDays} de ${totals.workingDays} dias de expediente.` : ''
  // Hardly used: every hour of the day would be "usually idle".
  if (mean < 0.1) return [{ kind: 'idle', text: `Uso ocasional: ${percentText(mean)} do expediente em uso.`, detail: unused }]

  const idleRuns = runsOf(curve, (slot) => slot.occupancy < mean * 0.6).sort((left, right) => (mean - right.occupancy) * right.slots - (mean - left.occupancy) * left.slots).slice(0, 2).sort((left, right) => left.from - right.from)
  for (const run of idleRuns) list.push({ kind: 'idle', from: run.from, to: run.to, text: `Costuma ficar ${stopped} ${periodText(run)}.`, detail: `Em uso em ${percentText(run.occupancy)} desse horário; a média do expediente é ${percentText(mean)}.` })

  // Halves of the day without any use: in general or, when it is not general, on the weekdays that stand out.
  const names = { morning: ['a manhã inteira', 'manhãs'], afternoon: ['a tarde inteira', 'tardes'] }
  const general = {}
  for (const name of ['morning', 'afternoon']) {
    const own = blocks.filter((block) => block.name === name), none = own.filter((block) => !block.used).length
    general[name] = share(none, own.length) || 0
    if (own.length >= MIN_PATTERN_DAYS && general[name] >= 0.5) list.push({ kind: 'idle', text: `Ficou ${stopped} ${names[name][0]} em ${none} de ${plural(own.length, 'dia', 'dias')}.`, detail: '' })
  }
  const weekly = []
  for (const row of map) for (const name of ['morning', 'afternoon']) {
    if (general[name] >= 0.5) continue
    const own = blocks.filter((block) => block.name === name && block.weekday === row.weekday), none = own.filter((block) => !block.used).length, rate = share(none, own.length) || 0
    if (own.length >= 3 && rate >= 0.6 && rate >= general[name] + 0.2) weekly.push({ rate, none, own: own.length, text: `Ficou ${stopped} em ${none} das ${own.length} ${names[name][1]} de ${row.name.toLowerCase()}.` })
  }
  weekly.sort((left, right) => right.rate - left.rate || right.none - left.none)
  for (const row of weekly.slice(0, 2)) list.push({ kind: 'idle', text: row.text, detail: '' })

  const best = runsOf(curve, (slot) => slot.occupancy > mean * 1.2).sort((left, right) => (right.occupancy - mean) * right.slots - (left.occupancy - mean) * left.slots)[0]
  if (best) list.push({ kind: 'busy', from: best.from, to: best.to, text: `Maior uso ${periodText(best)}.`, detail: `Em uso em ${percentText(best.occupancy)} desse horário.` })
  const days = map.filter((row) => row.days >= 2 && row.occupancy != null).sort((left, right) => right.occupancy - left.occupancy)
  if (days.length > 1 && days[0].occupancy > mean * 1.2 && days.at(-1).occupancy < mean * 0.8) list.push({ kind: 'busy', text: `${machine ? 'Mais usada' : 'Mais usado'} ${onWeekdays[days[0].weekday]} (${percentText(days[0].occupancy)}) e menos ${onWeekdays[days.at(-1).weekday]} (${percentText(days.at(-1).occupancy)}).`, detail: '' })
  if (unused) list.push({ kind: 'info', text: unused, detail: '' })
  if (!idleRuns.length && !list.some((item) => item.kind === 'idle')) list.unshift({ kind: 'info', text: 'Sem um horário de ociosidade que se repita.', detail: `O uso se distribui pelo expediente; a média é ${percentText(mean)}.` })
  return list
}

// ——— the period before ———
export function previousPeriod(start, end) {
  const next = addDays(end, 1)
  if (start.endsWith('-01') && next.endsWith('-01') && start.slice(0, 7) === end.slice(0, 7)) {
    const last = addDays(start, -1)
    return { start: `${last.slice(0, 7)}-01`, end: last }
  }
  const days = datesBetween(start, end).length
  return { start: addDays(start, -days), end: addDays(start, -1) }
}

// Everything the calculations share: the sessions of the whole portal, the first day with a record.
function contextOf({ kind, store, orders, now }) {
  // `finish`: the real end, kept when the session is cut at the end of a day or of the period.
  const sessions = workSessions(orders, now).map((session) => ({ ...session, finish: session.end })), field = resourceKinds[kind].field
  const first = sessions.length ? localDay(Math.min(...sessions.map((session) => session.start))) : null
  const byResource = new Map()
  for (const session of sessions) {
    if (session[field] == null) continue
    const id = String(session[field])
    if (!byResource.has(id)) byResource.set(id, [])
    byResource.get(id).push(session)
  }
  return { kind, store, orders, now, first, byResource, registry: store[resourceKinds[kind].list] || [], orderOf: new Map((orders || []).map((order) => [order.code, order])) }
}
const maintenanceOf = (context, resource) => context.kind === 'machine' ? merge(maintenancePeriods(resource, context.now)) : []
const plansBetween = (context, start, end) => {
  const from = context.first && context.first > start ? context.first : start
  return from > end || !context.first ? [] : dayPlans(context.store, from, end)
}
const rowsOf = (context, resource, plans, until) => dayRows(context.kind, context.byResource.get(String(resource.id)) || [], maintenanceOf(context, resource), plans, until)
const titleOf = (context, code) => { const order = context.orderOf.get(code); return order ? workTitle(order) : '' }
const endingText = (session) => session.active ? 'Em uso agora' : session.finish > session.end ? 'Continuou no dia seguinte' : session.endedBy === 'paused' ? `Pausa: ${session.reason || 'sem motivo'}` : endingLabels[session.endedBy] || 'Encerrado'

function sessionRow(context, session) {
  return {
    start: iso(session.start), end: session.active ? null : iso(session.end), durationMs: session.end - session.start, active: Boolean(session.active), employeeName: session.employeeName || UNKNOWN,
    orderCode: session.orderCode, title: titleOf(context, session.orderCode), stageName: session.stageName || '', ending: endingText(session), pieces: session.pieces || 0, manualBy: session.manualBy || null,
  }
}
// The sessions cut to a window. One that crosses its start (work past midnight) has its pieces counted where it began.
const within = (sessions, from, to) => sessions.filter((session) => session.start < to && session.end > from).map((session) => ({ ...session, start: Math.max(session.start, from), end: Math.min(session.end, to), active: session.active && session.end <= to, pieces: session.start < from ? 0 : session.pieces }))

function peopleOf(sessions) {
  const people = new Map()
  for (const session of sessions) {
    if (!people.has(session.person)) people.set(session.person, { id: session.employeeId ?? null, name: session.employeeName || UNKNOWN, list: [], orders: new Set(), days: new Set(), pieces: 0, last: 0 })
    const person = people.get(session.person)
    person.list.push(session); person.orders.add(session.orderCode); person.pieces += session.pieces || 0; person.last = Math.max(person.last, session.end)
    for (let day = localDay(session.start); day <= localDay(session.end - 1); day = addDays(day, 1)) person.days.add(day)
  }
  const rows = [...people.values()].map(({ list, orders, days, last, ...person }) => ({ ...person, ms: total(merge(list)), orders: orders.size, days: days.size, sessions: list.length, lastAt: iso(last) }))
  const all = sum(rows, 'ms')
  return rows.map((row) => ({ ...row, share: share(row.ms, all) || 0 })).sort((left, right) => right.ms - left.ms || byName(left, right))
}

function ordersOf(context, sessions) {
  const orders = new Map()
  for (const session of sessions) {
    if (!orders.has(session.orderCode)) orders.set(session.orderCode, [])
    orders.get(session.orderCode).push(session)
  }
  return [...orders].map(([code, list]) => {
    const order = context.orderOf.get(code)
    return {
      code, title: titleOf(context, code), company: order?.company || '', finished: order?.operation?.status === 'completed',
      stages: [...new Set(list.map((session) => session.stageName).filter(Boolean))], people: [...new Set(list.map((session) => session.employeeName || UNKNOWN))],
      ms: loadsOf(context.kind, list).reduce((value, load) => value + total(load), 0), pieces: sum(list, 'pieces'), lastAt: iso(Math.max(...list.map((session) => session.end))), active: list.some((session) => session.active),
    }
  }).sort((left, right) => right.ms - left.ms || left.code.localeCompare(right.code))
}

// Previsto × realizado of each OS worked on in the period: the time planned for this machine or service in the stages of
// the OS, against all the time it worked on that OS (also before the period).
function plannedOf(context, resource, orders) {
  const all = context.byResource.get(String(resource.id)) || [], type = resourceKinds[context.kind].planned
  return orders.map(({ code, title, finished }) => {
    const stages = orderStages(context.orderOf.get(code)).filter((stage) => stage.resource?.type === type && String(stage.resource.id) === String(resource.id) && stage.plannedMinutes > 0)
    const planned = stages.reduce((value, stage) => value + stage.plannedMinutes * 60000, 0)
    const real = loadsOf(context.kind, all.filter((session) => session.orderCode === code)).reduce((value, load) => value + total(load), 0)
    return { code, title, finished, stages: stages.map((stage) => stage.name), planned, real, difference: planned ? real - planned : null, rate: share(real, planned) }
  }).sort((left, right) => Boolean(right.planned) - Boolean(left.planned) || right.planned - left.planned || left.code.localeCompare(right.code))
}

const NO_USE_DAY = 'Dia sem uso', BEFORE_FIRST = 'Antes do primeiro uso do dia'
const changeReasons = { machine_changed: 'Troca de máquina', labor_service_changed: 'Troca de serviço', resource_changed: 'Troca de máquina ou serviço' }
const stopReason = (session) => changeReasons[session.endedBy] || endingReason(session)
// Why it stood still: each idle gap comes from how the last session before it ended that day. `count`: how many times it
// stopped for that reason (or how many days without any use, or that started late).
function stopsOf(rows) {
  const reasons = new Map()
  const entry = (reason, kind) => { if (!reasons.has(reason)) reasons.set(reason, { reason, kind, count: 0, ms: 0 }); return reasons.get(reason) }
  for (const row of rows) {
    const ended = row.own.filter((session) => !session.active && session.finish === session.end).sort((left, right) => left.end - right.end)
    for (const session of ended) entry(stopReason(session), session.endedBy === 'paused' ? 'pause' : 'end').count += 1
    let late = false
    for (const gap of row.idle) {
      const last = ended.filter((session) => session.end <= gap.start).at(-1)
      if (last) entry(stopReason(last), 'end').ms += gap.end - gap.start
      else {
        const none = !row.occupied.length, item = entry(none ? NO_USE_DAY : BEFORE_FIRST, none ? 'none' : 'late')
        item.ms += gap.end - gap.start
        if (!late) item.count += 1
        late = true
      }
    }
  }
  return [...reasons.values()].sort((left, right) => right.ms - left.ms || right.count - left.count || left.reason.localeCompare(right.reason, 'pt-BR'))
}

// The five most used and, below, the place of this one when it is further down (`gap`: there are others in between).
function rankingOf(context, resource, plans, until, from) {
  const ids = new Map(context.registry.map((item) => [String(item.id), item]))
  // Removed from the registry, but used in the period: still has its place.
  for (const [id, sessions] of context.byResource) if (!ids.has(id) && sessions.some((session) => session.start < until && session.end > from)) ids.set(id, { id, name: (context.kind === 'machine' ? sessions.at(-1).machineName : sessions.at(-1).laborServiceName) || 'Removido do cadastro', removed: true })
  const rows = [...ids.values()].map((item) => { const totals = totalsOf(rowsOf(context, item, plans, until)); return { id: String(item.id), name: item.name, removed: Boolean(item.removed), ms: totals.used, occupancy: totals.occupancy } })
    .sort((left, right) => right.ms - left.ms || byName(left, right))
  const used = rows.filter((row) => row.ms > 0).map((row, index) => ({ ...row, position: index + 1, self: row.id === String(resource.id) }))
  const own = used.find((row) => row.self) || null
  return { total: rows.length, used: used.length, top: used.slice(0, 5), own, below: own && own.position > 5 ? own : null, gap: Boolean(own && own.position > 6) }
}

export function resourceAnalysis({ kind, id, store, orders, start, end, now = Date.now() }) {
  const context = contextOf({ kind, store, orders, now })
  const resource = context.registry.find((item) => String(item.id) === String(id))
  if (!resource) return null
  const from = dayStart(start), until = Math.max(from, Math.min(dayStart(end) + DAY, now))
  const all = context.byResource.get(String(resource.id)) || []
  const plans = plansBetween(context, start, end), rows = rowsOf(context, resource, plans, until), totals = totalsOf(rows)
  const sessions = within(all, from, until), people = peopleOf(sessions), worked = ordersOf(context, sessions), planned = plannedOf(context, resource, worked)
  const rate = Math.max(0, Number(resource.hourlyRate) || 0)

  // The period before, up to the same moment when this one is still running (1 to 23 December × 1 to 23 November).
  const before = previousPeriod(start, end), running = until < dayStart(end) + DAY
  const beforeUntil = Math.min(dayStart(before.end) + DAY, running ? dayStart(before.start) + (until - from) : Infinity)
  const beforePlans = plansBetween(context, before.start, before.end), beforeRows = rowsOf(context, resource, beforePlans, beforeUntil)
  const previous = beforeRows.length ? { start: before.start, end: localDay(beforeUntil - 1), partial: running, recordsFrom: context.first > before.start ? context.first : null, ...totalsOf(beforeRows) } : null

  // The usual use: of the period itself and of the last 90 days up to its end (or to today).
  const recentEnd = localDay(Math.max(from, until - 1)), recentStart = addDays(recentEnd, 1 - RECENT_DAYS)
  const recentRows = rowsOf(context, resource, plansBetween(context, recentStart, recentEnd), until)
  const versions = scheduleVersions(store), last = all.length ? all.reduce((latest, session) => session.end > latest.end ? session : latest) : null
  const byDate = new Map(rows.map((row) => [row.date, row]))
  const maintenance = kind === 'machine' ? maintenancePeriods(resource, now).filter((period) => period.start < until && period.end > from).map((period) => ({ start: iso(period.start), end: period.active ? null : iso(period.end), active: period.active, reason: period.reason, startedBy: period.startedBy, endedBy: period.endedBy, ms: period.end - period.start, lost: rows.reduce((value, row) => value + total(intersect(row.stopped, [period])), 0) })).sort((left, right) => right.start.localeCompare(left.start)) : []
  return {
    kind, start, end, until: iso(until), running, generatedAt: iso(now),
    resource: { id: resource.id, name: resource.name, type: resource.type || '', sector: resource.sector || '', hourlyRate: rate, maintenance: kind === 'machine' && resource.maintenance ? { since: resource.maintenance.since, reason: resource.maintenance.reason || '' } : null },
    inUse: all.filter((session) => session.active).map((session) => ({ employeeName: session.employeeName || UNKNOWN, orderCode: session.orderCode, since: iso(session.start) })),
    lastUse: last ? { at: iso(last.end), active: Boolean(last.active), employeeName: last.employeeName || UNKNOWN, orderCode: last.orderCode } : null,
    schedule: weekText(weekOn(versions, end)), recordsFrom: context.first && context.first > start ? context.first : null,
    totals: { ...totals, sessions: sessions.length, people: people.length, orders: worked.length, pieces: sum(sessions, 'pieces') },
    value: { rate, used: totals.used / HOUR * rate, idle: totals.idle / HOUR * rate },
    previous,
    ranking: rankingOf(context, resource, plans, until, from),
    days: datesBetween(start, end).map((date) => {
      const row = byDate.get(date)
      if (!row) return { date, status: dayStart(date) >= until ? 'future' : 'none', used: 0, within: 0, lunch: 0, outside: 0, idle: 0, maintenance: 0, occupancy: null, people: [], pieces: 0, holiday: null }
      const own = within(all, row.plan.start, Math.min(row.plan.end, until))
      return { date, status: row.scheduled ? 'work' : 'off', holiday: row.holiday, used: row.used, within: row.within, lunch: row.lunchUsed, outside: row.outside, idle: row.idleMs, maintenance: row.maintenanceMs, occupancy: share(row.occupiedMs, row.occupiedMs + row.idleMs), people: peopleOf(own).map((person) => person.name), pieces: sum(own, 'pieces') }
    }),
    patterns: { period: patternOf(kind, rows), recent: patternOf(kind, recentRows) },
    people, orders: worked,
    planned: { rows: planned, planned: sum(planned, 'planned'), real: sum(planned.filter((row) => row.planned), 'real'), unplanned: planned.filter((row) => !row.planned).length },
    stops: stopsOf(rows), maintenance,
    sessions: sessions.map((session) => sessionRow(context, session)).sort((left, right) => right.start.localeCompare(left.start)),
  }
}

// One day: who used it, when, for how long, and what was left idle.
export function resourceDay({ kind, id, store, orders, date, now = Date.now() }) {
  const context = contextOf({ kind, store, orders, now })
  const resource = context.registry.find((item) => String(item.id) === String(id))
  if (!resource) return null
  const [plan] = dayPlans(store, date, date), until = Math.max(plan.start, Math.min(plan.end, now))
  const all = context.byResource.get(String(resource.id)) || []
  // Before the first record of the portal nothing is known of the day.
  const known = Boolean(context.first) && date >= context.first
  const [row] = known ? rowsOf(context, resource, [plan], until) : []
  const sessions = within(all, plan.start, until).sort((left, right) => left.start - right.start)
  const totals = row ? totalsOf([row]) : totalsOf([])
  const reasons = (gap) => { const last = sessions.filter((session) => !session.active && session.finish <= gap.start).sort((left, right) => left.end - right.end).at(-1); return last ? stopReason(last) : sessions.length ? BEFORE_FIRST : NO_USE_DAY }
  const lanes = new Map()
  for (const session of sessions) {
    if (!lanes.has(session.person)) lanes.set(session.person, { name: session.employeeName || UNKNOWN, list: [] })
    lanes.get(session.person).list.push(session)
  }
  const bounds = (list) => list.map((part) => ({ start: iso(part.start), end: iso(part.end), ms: part.end - part.start }))
  const marks = [plan.first, plan.last, ...sessions.flatMap((session) => [session.start, session.end])].filter((value) => value != null)
  const hourOf = (time, round) => plan.start + round((time - plan.start) / HOUR) * HOUR
  const usual = [plan.start + 7 * HOUR, plan.start + 18 * HOUR]
  return {
    kind, date, weekday: WEEKDAYS[weekdayOf(date)], holiday: plan.holiday, status: !known && plan.start < now ? 'none' : plan.start >= now ? 'future' : plan.work.length ? 'work' : 'off', until: iso(until), running: until < plan.end,
    resource: { id: resource.id, name: resource.name },
    window: { start: iso(marks.length ? hourOf(Math.min(...marks), Math.floor) : usual[0]), end: iso(marks.length ? Math.min(plan.end, hourOf(Math.max(...marks), Math.ceil)) : usual[1]) },
    work: bounds(plan.work), lunch: bounds(plan.lunch),
    totals: { ...totals, sessions: sessions.length, pieces: sum(sessions, 'pieces'), orders: new Set(sessions.map((session) => session.orderCode)).size, first: sessions.length ? iso(sessions[0].start) : null, last: sessions.length ? iso(Math.max(...sessions.map((session) => session.end))) : null, active: sessions.some((session) => session.active) },
    people: [...lanes.values()].map((lane) => ({ name: lane.name, ms: total(merge(lane.list)), parts: lane.list.map((session) => sessionRow(context, session)) })).sort((left, right) => right.ms - left.ms || byName(left, right)),
    idle: (row?.idle || []).map((gap) => ({ start: iso(gap.start), end: iso(gap.end), ms: gap.end - gap.start, reason: reasons(gap) })),
    maintenance: kind === 'machine' ? maintenancePeriods(resource, now).filter((period) => period.start < until && period.end > plan.start).map((period) => ({ start: iso(Math.max(period.start, plan.start)), end: iso(Math.min(period.end, until)), ms: Math.min(period.end, until) - Math.max(period.start, plan.start), reason: period.reason })) : [],
    sessions: sessions.map((session) => sessionRow(context, session)),
  }
}
