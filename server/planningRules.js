import { stageKnown, stageCodeOf, stageLabel, stageGroupLabel } from './serviceStages.js'
import { activeSessions, stageElapsedMs } from './operationSessions.js'
import { resourceAllowed } from './operatorResources.js'

// Planning of the machines and labor services. The factory runs 24 hours a day in Bahia time (UTC-3, no daylight
// saving); a block is one stage of one OS on one machine or service, from a start (on the 15-minute grid) for some minutes.
// These rules are shared by the server and the screen, so both read the plan the same way.
export const DAY_MS = 86400000
export const SLOT_MS = 15 * 60000
export const dayStart = (date) => Date.parse(`${date}T00:00:00-03:00`)
export const localDay = (ms) => new Date(Number(ms) - 3 * 3600000).toISOString().slice(0, 10)
export const addDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
export const clockTime = (ms) => new Date(Number(ms) - 3 * 3600000).toISOString().slice(11, 16)
export const blockStart = (block) => Date.parse(block.start)
export const blockEnd = (block) => blockStart(block) + Number(block.minutes) * 60000
export const resourceKey = (type, id) => `${type}:${id}`
const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
const sameName = (left, right) => ignoringAccents.compare(String(left), String(right)) === 0

// The stages of an OS in the order of the offer: the code, the name the production shows, the key of the stage in the
// production (pieces done there), the planned time for the whole OS and the machine or service planned for it.
export function orderStages(order) {
  const codes = order?.resources?.stages ?? order?.proposal?.stages ?? []
  return codes.map((code) => {
    const name = stageKnown(code) ? stageLabel(code) : code
    const stage = order.operation?.stages?.find((item) => item.name === name || stageCodeOf(item) === code)
    return { code, name, key: stage?.key ?? null, done: Number(order.operation?.stageCounts?.[stage?.key] || 0), plannedMinutes: Number(order.resources?.stageTimes?.[code]) || 0, resource: order.resources?.stageResources?.[code] || null, group: stageGroupLabel(code) }
  })
}

// When a stage was finished: the registration that took its pieces to the total of the OS or, without one (counts
// changed by hand), the completion of the OS. Null when neither is known.
function stageDoneAt(order, stage, quantity) {
  const times = (order?.operationEvents || []).filter((event) => event.type === 'stage_progress' && stage?.key && event.stageKey === stage.key && quantity && Number(event.stageTotal) >= quantity).map((event) => Date.parse(event.at)).filter(Number.isFinite)
  const time = times.length ? Math.min(...times) : Date.parse(order?.operation?.completedAt)
  return Number.isFinite(time) ? time : null
}

// Planned, running (someone works on the stage inside the block), done (the stage or the OS is finished) or late
// (the block started and nobody works on it, or it ended and the stage goes on). `delayMinutes` counts from the start
// when nothing began and from the end when the work runs over; `earlyMinutes` is how long before the planned end a
// done stage was finished.
// `goesOn` (goingOn, below): the stage goes on in a later block, so a piece that ended with work done in the stage is not late.
export function blockState(block, order, now, goesOn = false) {
  const start = blockStart(block), end = blockEnd(block)
  const stage = orderStages(order).find((item) => item.code === block.stageCode)
  const quantity = Number(order?.quantity) || 0
  const done = order?.operation?.status === 'completed' || Boolean(stage && quantity && stage.done >= quantity)
  const running = Boolean(stage?.key) && activeSessions(order?.operation).some((session) => session.stageKey === stage.key)
  const worked = goesOn && now >= end && (running || stage?.done > 0 || Boolean(stage?.key) && stageElapsedMs(order.operation, stage.key, now) > 0)
  const status = done ? 'done' : now < start ? 'planned' : worked ? 'running' : running ? (now > end ? 'late' : 'running') : 'late'
  const doneAt = done ? stageDoneAt(order, stage, quantity) : null
  return { status, running, ...(worked && !done ? { goesOn: true } : {}), progress: quantity ? Math.min(100, Math.round(100 * (stage?.done || 0) / quantity)) : 0, stageDone: stage?.done || 0, delayMinutes: status === 'late' ? Math.floor((now - (running ? end : start)) / 60000) : 0,
    doneAt: doneAt == null ? null : new Date(doneAt).toISOString(), earlyMinutes: doneAt != null && doneAt < end ? Math.floor((end - doneAt) / 60000) : 0, stageName: stage?.name || block.stageCode,
    // Late for more than 7 days after its end, with nobody on it: it no longer holds the machine ("precisa replanejar").
    stale: status === 'late' && !running && now - end > STALE_MS }
}

// The blocks of a plan whose stage goes on in a later one of the same machine (2026-12-19): a stage stops for the lunch and at
// the end of the day, and the piece before the stop is over, not late.
export function goingOn(blocks) {
  const keyOf = (block) => `${block.orderCode}|${block.stageCode}|${resourceKey(block.resourceType, block.resourceId)}`, last = new Map()
  for (const block of blocks) last.set(keyOf(block), Math.max(last.get(keyOf(block)) ?? -Infinity, blockStart(block)))
  return new Set(blocks.filter((block) => last.get(keyOf(block)) >= blockEnd(block)).map((block) => block.id))
}

// A late block (not done) holds its machine for up to 7 days after its planned end; an older one, nobody working on it,
// no longer does and its stage needs a new plan (2026-11-28).
export const STALE_MS = 7 * DAY_MS
// What is left of a late block: its minutes less the share of the pieces already registered in the stage (at least 15).
const lateRest = (block, state) => Math.max(SLOT_MS, Math.round(Number(block.minutes) * 60000 * (1 - (Number(state.progress) || 0) / 100)))

// The time a block really holds its machine (2026-11-28), `state` being blockState (the blocks of /planning carry it):
// a planned or running block, its own interval; a done one, until the stage was finished (an early finish frees the
// rest); a late one, from its start until now plus what is left of it, up to the next quarter (where the next block
// can start); a stale one, nothing. Null when it holds nothing.
export function blockOccupancy(block, state, now) {
  const start = blockStart(block), end = blockEnd(block)
  if (state.status === 'done') {
    const doneAt = Date.parse(state.doneAt)
    const until = Math.min(end, Number.isFinite(doneAt) ? doneAt : now)
    return until > start ? { start, end: until } : null
  }
  if (state.status !== 'late') return { start, end }
  return state.stale ? null : { start, end: Math.max(end, Math.ceil((now + lateRest(block, state)) / SLOT_MS) * SLOT_MS) }
}

// The hold of a late block moves on with the clock, and a screen suggests a time from what it read a moment before: a
// new block is checked against the hold of LATE_GRACE_MS ago, so a time just suggested is still accepted (2026-11-28).
export const LATE_GRACE_MS = 2 * 60000
// Where the plan puts a block, before the automatic adjustment moved it: its first planned piece (`plan.pieces`).
export const plannedStart = (block) => block.plan?.pieces?.length ? Math.min(...block.plan.pieces.map((piece) => Date.parse(piece.start))) : blockStart(block)
// A block the automatic adjustment brought earlier (into a place freed by a stage moved or done early) gives that place back
// (2026-12-04): a stage a person puts there is no clash when it ends by the block's planned start; the block then goes after
// it, at most back to its planned place.
const givesWay = (block, state, now, end) => Boolean(block.plan?.earlyAt) && !block.locked && state?.status !== 'done' && blockStart(block) > now && blockStart(block) < plannedStart(block) && end <= plannedStart(block)
// Whether `start`–`end` clashes with what `block` holds now. Returns the hold of now (for the message), or null.
export function clashWith(block, state, now, start, end) {
  if (givesWay(block, state, now, end)) return null
  const held = blockOccupancy(block, state, now - LATE_GRACE_MS)
  if (!held || !(held.start < end && start < held.end)) return null
  return blockOccupancy(block, state, now) || held
}

const dayMonth = (time) => localDay(time).split('-').reverse().slice(0, 2).join('/')
// Why a machine is not free for a new stage, in plain words, the same on the screens and from the server (2026-11-28):
// another stage has it reserved at that time; or it was reserved, nobody started and the stage is late; or somebody is
// working on it right now. `block` is a block of /planning (with its state, `quantityTotal`, `workers` and
// `workingSince`), `held` what it holds now and `at` the start of the new stage.
export function holdReason(machine, block, held, at) {
  const on = (time) => localDay(time) !== localDay(at) ? ` de ${dayMonth(time)}` : ''
  const what = `${block.orderCode} (etapa ${block.stageName})`
  const free = `só fica livre às ${clockTime(held.end)}${on(held.end)}`
  if (block.status === 'late' && block.running) {
    const since = Date.parse(block.workingSince), many = String(block.workers || '').includes(', ')
    const who = block.workers ? `${block.workers} ${many ? 'estão' : 'está'} trabalhando nela` : 'há pessoas trabalhando nela'
    return `A máquina ${machine} está em uso pela ${what}: ${who}${Number.isFinite(since) ? ` desde ${dayMonth(since)} às ${clockTime(since)}` : ''}${block.quantityTotal ? `, com ${block.stageDone || 0} de ${block.quantityTotal} peças prontas` : ''}. Pelo que falta, ela ${free}.`
  }
  if (block.status === 'late') return `A máquina ${machine} estava reservada para a ${what} a partir de ${dayMonth(blockStart(block))} às ${clockTime(blockStart(block))}, mas ninguém começou. Contando o que falta, ela ${free}.`
  return `A máquina ${machine} está reservada para a ${what} das ${clockTime(held.start)} às ${clockTime(held.end)}${on(held.start)}.`
}

// The working hours of the factory, for the suggestions of Planejar OS (2026-11-28). Since 2026-12-19 they are the ones of
// Produtividade › Expediente (scheduleHours): each day of the week with its own hours and lunch, from a day on; a stage goes
// until the lunch and on from its end. A time set by hand is not limited by them, it only stops for the lunch (handPieces).
// The same hours every day may be written in short, as here: `start`/`end` and the lunch in minutes of the day, `days` 0 =
// Sunday. Kept in the store (planningWorkHours) they replace the Expediente; the tests use the whole day.
export const WORK_HOURS = { start: 7 * 60 + 30, end: 17 * 60 + 30, lunchStart: 12 * 60, lunchEnd: 13 * 60, days: [1, 2, 3, 4, 5] }
export const ALL_DAY = { start: 0, end: 24 * 60, days: [0, 1, 2, 3, 4, 5, 6] }
const minutesOf = (text) => { const [hours, minutes] = text.split(':').map(Number); return hours * 60 + minutes }
// The versions of the Expediente (productivityRules.js scheduleVersions, the first one without a date): `week` from Sunday,
// null on a day without work.
export const scheduleHours = (versions) => ({ versions: versions.map(({ from, week }) => ({ from, week: week.map((day) => day && { start: minutesOf(day.start), end: minutesOf(day.end), ...(day.lunchStart ? { lunchStart: minutesOf(day.lunchStart), lunchEnd: minutesOf(day.lunchEnd) } : {}) }) })) })
const weekHours = (day, hours) => hours.versions.findLast((item) => !item.from || item.from <= day)?.week || []
// The hours of one day, null when the factory does not work on it.
function dayHours(day, hours) {
  if (hours.offDays?.includes(day)) return null
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  return hours.versions ? weekHours(day, hours)[weekday] || null : hours.days.includes(weekday) ? hours : null
}
export const isWorkday = (day, hours) => dayHours(day, hours) !== null
const hasLunch = (hours) => hours?.lunchStart > hours?.start && hours.lunchEnd > hours.lunchStart && hours.end > hours.lunchEnd
// The same hours without the lunch: what is planned across it is not "out of the working hours".
export const withoutLunch = (hours) => { if (hours?.versions) return { ...hours, versions: hours.versions.map((item) => ({ ...item, week: item.week.map((day) => day && { start: day.start, end: day.end }) })) }; if (!hasLunch(hours)) return hours; const { lunchStart: _start, lunchEnd: _end, ...rest } = hours; return rest }
const allDay = (hours) => !hours || (!hours.versions && !hasLunch(hours) && hours.start <= 0 && hours.end >= 24 * 60 && ALL_DAY.days.every((day) => hours.days?.includes(day)))
const noBreaks = (hours) => allDay(hours) && !hours?.offDays?.length
const hhmm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const dayNames = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
// The working hours in words, as they are on `day`: "segunda a quinta, das 07:30 às 12:00 e das 13:00 às 17:30; sexta, das 07:30
// às 12:00 e das 13:00 às 16:30" (empty when it is the whole day, every day). The days with the same hours go together.
export function workHoursText(hours = WORK_HOURS, day = localDay(Date.now())) {
  if (allDay(hours)) return ''
  const week = hours.versions ? weekHours(day, hours) : dayNames.map((_, index) => hours.days.includes(index) ? hours : null), groups = new Map()
  week.forEach((rule, index) => {
    if (!rule) return
    const text = `das ${hhmm(rule.start)} às ${hasLunch(rule) ? `${hhmm(rule.lunchStart)} e das ${hhmm(rule.lunchEnd)} às ` : ''}${hhmm(rule.end)}`
    groups.set(text, [...groups.get(text) || [], index])
  })
  return [...groups].map(([text, days]) => {
    const run = days.every((item, index) => index === 0 || item === days[index - 1] + 1)
    return `${run && days.length > 1 ? `${dayNames[days[0]]} a ${dayNames[days.at(-1)]}` : days.map((item) => dayNames[item]).join(', ')}, ${text}`
  }).join('; ')
}
// The working time around `time`, up to the lunch or the end of the day, or the next one once it is over (null without any
// working day).
function workWindow(time, hours) {
  let day = localDay(time)
  for (let guard = 0; guard < 14; guard += 1) {
    const rule = dayHours(day, hours)
    if (rule) {
      const spans = hasLunch(rule) ? [[rule.start, rule.lunchStart], [rule.lunchEnd, rule.end]] : [[rule.start, rule.end]]
      const base = dayStart(day), span = spans.find(([start, end]) => start < end && time < base + end * 60000)
      if (span) return { start: base + span[0] * 60000, end: base + span[1] * 60000 }
    }
    day = addDays(day, 1)
  }
  return null
}
// Working time between two moments (negative backwards) and the moment after some working time (2026-12-03): the holidays
// not worked (`hours.offDays`) are out, as the nights and the weekends.
export function workBetween(from, to, hours = WORK_HOURS) {
  if (to < from) return -workBetween(to, from, hours)
  if (noBreaks(hours)) return to - from
  let total = 0, at = from
  for (let guard = 0; guard < 3000; guard += 1) {
    const window = workWindow(at, hours)
    if (!window || window.start >= to) return total
    total += Math.max(0, Math.min(to, window.end) - Math.max(at, window.start))
    at = window.end
  }
  return total
}
export function addWork(from, duration, hours = WORK_HOURS) {
  if (noBreaks(hours)) return from + duration
  let left = duration, at = from
  for (let guard = 0; guard < 3000; guard += 1) {
    const window = workWindow(at, hours)
    if (!window) return at + left
    const start = Math.max(at, window.start)
    if (left <= window.end - start) return start + left
    left -= window.end - start
    at = window.end
  }
  return at + left
}
// Where Planejar OS suggests a stage of `minutes` from `from` on (2026-11-28): within the working hours, at the first
// free time of the machine (`busy`), each piece running until the stage is done, the lunch starts or the working day ends,
// with no other block in the way; what is left goes on after the lunch, or on the next working day from the start of the
// hours. The pieces, in order. With the whole day as working hours it is one piece at the first free time.
// `useGaps` (Planejar OS, 2026-12-19): the time free before another OS is used too, and the stage goes on after it. To put
// the stage on the machine for that, there must be an hour free (GAP_USE); one already on it goes on until the other OS.
export const GAP_USE = 60 * 60000
export function workPieces(busy, from, minutes, hours = WORK_HOURS, useGaps = false) {
  if (noBreaks(hours)) { const start = firstFree(busy, from, minutes); return [{ start, end: start + minutes * 60000 }] }
  const pieces = []
  let left = minutes * 60000, at = Math.ceil(from / SLOT_MS) * SLOT_MS
  for (let guard = 0; left > 0 && guard < 6000; guard += 1) {
    const window = workWindow(at, hours)
    if (!window) break
    at = Math.max(at, window.start)
    const length = Math.min(left, window.end - at)
    const clash = busy.filter((item) => item.start < at + length && at < item.end).sort((left, right) => left.start - right.start)[0]
    if (clash) {
      const room = Math.floor((clash.start - at) / SLOT_MS) * SLOT_MS, last = pieces.at(-1)
      if (useGaps && room > 0 && (room >= GAP_USE || last && workBetween(last.end, at, hours) === 0)) { pieces.push({ start: at, end: at + room }); left -= room }
      at = Math.ceil(clash.end / SLOT_MS) * SLOT_MS
      continue
    }
    pieces.push({ start: at, end: at + length })
    left -= length
    at += length
  }
  if (left > 0) { const start = firstFree(busy, at, left / 60000); pieces.push({ start, end: start + left }) }
  return pieces
}

// A stage put by hand at `start`: in one go, also out of the working hours, stopping only for the lunch of a working day when
// it starts before it (2026-12-19). Put inside the lunch, it is on purpose: it does not stop.
export function handPieces(start, minutes, hours = WORK_HOURS) {
  const end = start + minutes * 60000, day = localDay(start), rule = dayHours(day, hours)
  if (!hasLunch(rule)) return [{ start, end }]
  const lunch = dayStart(day) + rule.lunchStart * 60000, back = dayStart(day) + rule.lunchEnd * 60000
  return start < lunch && end > lunch ? [{ start, end: lunch }, { start: back, end: end + back - lunch }] : [{ start, end }]
}
// A block and the pieces of its stage that go on from it on the same machine (after the lunch, on the next working day): a
// person who moves it moves them too. Pieces with another quantity were planned apart: they are not the same run.
export function stageRun(blocks, block, hours = WORK_HOURS) {
  const run = [block], sameJob = (item) => Boolean(block.plan?.job) && item.plan?.job === block.plan.job
  const next = blocks.filter((item) => item !== block && item.id !== block.id && (sameJob(item) || (item.quantity ?? null) === (block.quantity ?? null)) && item.orderCode === block.orderCode && item.stageCode === block.stageCode && item.resourceType === block.resourceType && String(item.resourceId) === String(block.resourceId) && blockStart(item) >= blockStart(block))
    .sort((left, right) => blockStart(left) - blockStart(right))
  for (const item of next) {
    const last = run.at(-1), gap = blockStart(item) - blockEnd(last)
    if (!sameJob(item) && (gap < 0 || workBetween(blockEnd(last), blockStart(item), hours) >= 1000)) break
    run.push(item)
  }
  return run
}
// Where a run goes when a person puts it at `start`. One already divided by the end of the day goes on keeping to the
// working hours; any other is a time set by hand.
export function runPieces(run, start, hours = WORK_HOURS) {
  const minutes = run.reduce((sum, block) => sum + Number(block.minutes), 0)
  const divided = localDay(blockStart(run[0])) !== localDay(blockStart(run.at(-1))), window = divided && workWindow(start, withoutLunch(hours))
  return window && window.start <= start ? workPieces([], start, minutes, hours) : handPieces(start, minutes, hours)
}
// The first start on the 15-minute grid, from `wanted` on, when no piece (`piecesAt(start)`) is over what is in `busy`.
export function freeFor(busy, wanted, piecesAt) {
  let start = Math.ceil(wanted / SLOT_MS) * SLOT_MS
  for (let guard = 0; guard < 2000; guard += 1) {
    const pieces = piecesAt(start), clash = busy.find((item) => pieces.some((piece) => item.start < piece.end && piece.start < item.end))
    if (!clash) return start
    start = Math.max(start + SLOT_MS, Math.ceil(clash.end / SLOT_MS) * SLOT_MS)
  }
  return start
}
// What a person may move in Planejar OS besides the OS being planned (2026-12-19): the stages nobody is on and not done.
export const canBeMoved = (block) => block.status !== 'done' && !block.running
// The runs of the blocks a person moved, `moves` being [{ id, start }], with their new pieces: a piece moved apart from the
// ones before it leaves their run. A block no longer in the plan is left out.
export function movedRuns(blocks, moves, hours = WORK_HOURS) {
  const wanted = moves.flatMap((move) => { const block = blocks.find((item) => item.id === move.id); return block ? [{ block, start: Number(move.start) }] : [] })
    .sort((left, right) => blockStart(right.block) - blockStart(left.block))
  const taken = new Set()
  return wanted.filter(({ block }) => !taken.has(block.id)).map(({ block, start }) => {
    const run = stageRun(blocks.filter((item) => !taken.has(item.id)), block, hours)
    for (const item of run) taken.add(item.id)
    return { id: block.id, run, start, pieces: runPieces(run, start, hours) }
  }).reverse()
}
// The blocks of a run at its new pieces: the same blocks while there are, `create` gives the id of one more. They lose what the
// automatic adjustment kept: where they are now is what the person wants.
export function placeRun(run, pieces, create) {
  const { plan: _plan, after: _after, afterMachine: _afterMachine, passedBy: _passedBy, ...first } = run[0]
  return pieces.map((piece, index) => ({ ...first, id: run[index]?.id ?? create(index), start: new Date(piece.start).toISOString(), minutes: Math.round((piece.end - piece.start) / 60000) }))
}

// The first start on the 15-minute grid, from `from` on, when nothing in `busy` ({ start, end }) overlaps `minutes`: a
// gap before a busy time is used when the stage fits in it whole; otherwise it goes after it. Planejar OS suggests with
// it and the server tells it when it refuses a time.
export function firstFree(busy, from, minutes) {
  let start = Math.ceil(from / SLOT_MS) * SLOT_MS
  for (let guard = 0; guard < 500; guard += 1) {
    const clash = busy.find((item) => item.start < start + minutes * 60000 && start < item.end)
    if (!clash) return start
    start = Math.ceil(clash.end / SLOT_MS) * SLOT_MS
  }
  return start
}

// An emergency OS passes in front (2026-12-19). What it may pass on a machine: the stages of the OS that are not an
// emergency, not started, with nobody on them and without the padlock. `block` is a block of /planning.
export const canBePassed = (block, orderCode, now) => block.resourceType === 'machine' && block.orderCode !== orderCode && block.urgency !== 'emergency' && !block.locked && block.status === 'planned' && !block.running && blockStart(block) > now

// Where a stage of `minutes` of an emergency OS goes on its machine, from `from` (when it can start) on: the first time
// the machine is free of what it cannot pass. What starts before `from` is already being made by then, so the stage waits
// for it (`ahead`: passed all the same); `behind`: the blocks it stays after, by choice. `passes`: the only blocks it may
// pass (null: any it can). `blocks` are the ones of the machine (of /planning) and `others` the other stages of the OS
// being planned on it. Returns the pieces, the blocks it passes (they go after it, planningAdjust.js) and the ones it
// could pass and stays after, both in order.
// Out of the working hours it is only suggested where the machine already has work: in the place of it or right after it.
export function placeEmergency({ blocks, others = [], orderCode, from: wanted, minutes, hours = WORK_HOURS, now, behind = [], ahead = [], passes = null }) {
  const from = Math.ceil(wanted / SLOT_MS) * SLOT_MS
  const held = blocks.flatMap((block) => { const time = blockOccupancy(block, block, now); return time ? [{ block, ...time }] : [] }).sort((left, right) => left.start - right.start)
  const free = held.filter(({ block, end }) => end > from && canBePassed(block, orderCode, now) && (!passes || passes.includes(block.id)))
  const stays = free.filter(({ block, start }) => behind.includes(block.id) || start < from && !ahead.includes(block.id))
  const passable = free.filter((item) => !stays.includes(item)), fixed = held.filter((item) => !passable.includes(item)), busy = [...fixed, ...others]
  const first = Math.ceil(Math.max(from, ...stays.filter(({ block }) => behind.includes(block.id)).map((item) => item.end)) / SLOT_MS) * SLOT_MS
  const inHours = workPieces(busy, first, minutes, hours)
  const pieces = outOfHours({ busy, fixed, passable, first, before: inHours[0].start, minutes, hours, now }) || inHours
  return { pieces, passed: passable.filter((item) => pieces.some((piece) => item.start < piece.end && piece.start < item.end)).map(({ block }) => block), stays: stays.map(({ block }) => block) }
}
function outOfHours({ busy, fixed, passable, first, before, minutes, hours, now }) {
  if (noBreaks(hours)) return null
  const total = minutes * 60000, openHours = withoutLunch(hours), closed = (time) => workBetween(time, time + 60000, openHours) === 0
  const places = [
    ...passable.map((item) => ({ at: Math.max(first, item.start), end: item.end })).filter(({ at, end }) => at < end && closed(at)).map(({ at }) => at),
    // A late stage says nothing about the hours the factory is keeping, unless somebody is on it out of them now.
    ...fixed.filter(({ block, end }) => end >= first && (block.status !== 'late' || block.running && closed(now)) && closed(end - 60000)).map(({ end }) => Math.ceil(end / SLOT_MS) * SLOT_MS),
  ].sort((left, right) => left - right)
  for (const at of places) {
    if (at >= before) return null
    // In one piece until the lunch or the end of the working hours of the day (or of the day, out of them); the rest in the
    // hours.
    const window = workWindow(at, hours), until = window && localDay(window.start) === localDay(at) ? window.end : dayStart(addDays(localDay(at), 1))
    const end = Math.min(at + total, until)
    if (busy.some((item) => item.start < end && at < item.end)) continue
    return [{ start: at, end }, ...(at + total > end ? workPieces(busy, end, (at + total - end) / 60000, hours) : [])]
  }
  return null
}

// When the work of a block should happen from now on: a late one runs from now for what is left of it.
function workInterval(block, state, now) {
  if (state.status === 'done' || state.stale) return null
  return state.status === 'late' ? { start: now, end: now + lateRest(block, state) } : { start: blockStart(block), end: blockEnd(block) }
}

// The planned time of a stage for the pieces still to make (null without a planned time).
const stageRemaining = (stage, quantity) => stage.plannedMinutes ? Math.ceil(stage.plannedMinutes * (quantity ? (quantity - stage.done) / quantity : 1)) : null
// The blocks of a stage and how much of its time they hold: the blocks that have not ended, whole, and the late ones
// for what is left of them. A stale block holds nothing and asks for a new plan.
function stagePlan(order, stage, blocks, now) {
  const later = goingOn(blocks), own = blocks.filter((block) => block.stageCode === stage.code).map((block) => ({ block, state: blockState(block, order, now, later.has(block.id)) }))
  const scheduled = own.reduce((sum, { block, state }) => sum + (blockEnd(block) > now ? Number(block.minutes) : state.status === 'late' && !state.stale || state.goesOn ? lateRest(block, state) / 60000 : 0), 0)
  return { own, scheduled, replan: own.some(({ state }) => state.stale) }
}

// What is left to plan, stage by stage: the planned time of the stage for the pieces still to make, minus the blocks
// that hold it (stagePlan: a late block still counts for what is left of it, up to 7 days). Emergencies first, then the
// nearest deadline; the stages of an OS keep their order. `replan`: a block of the stage is stale.
export function planningBacklog(orders, blocks, now) {
  const rows = []
  for (const order of orders) {
    // A new OS has no production record until someone works on it: it is waiting, and fully to plan.
    if (order.operation?.status === 'completed') continue
    const quantity = Number(order.quantity) || 0
    const mine = blocks.filter((block) => block.orderCode === order.code)
    for (const [index, stage] of orderStages(order).entries()) {
      if (quantity && stage.done >= quantity) continue
      const remaining = stageRemaining(stage, quantity)
      const { scheduled, replan } = stagePlan(order, stage, mine, now)
      const toPlan = remaining == null ? null : Math.max(0, Math.round(remaining - scheduled))
      if (toPlan === 0) continue
      rows.push({ orderCode: order.code, title: order.title || '', service: order.service, company: order.company, deadline: order.deadline, urgency: order.resources?.urgency === 'emergency' ? 'emergency' : 'normal', position: index + 1, stageCode: stage.code, stageName: stage.name, group: stage.group, suggested: stage.resource, plannedMinutes: stage.plannedMinutes, remainingMinutes: remaining, scheduledMinutes: Math.round(scheduled), toPlanMinutes: toPlan, done: stage.done, quantity, replan })
    }
  }
  const rank = (row) => row.urgency === 'emergency' ? 0 : 1
  return rows.sort((left, right) => rank(left) - rank(right) || String(left.deadline || '9999').localeCompare(String(right.deadline || '9999')) || left.orderCode.localeCompare(right.orderCode))
}

// When an OS should be ready if everything goes as planned (Planejamento > Entregas, 2026-11-28). Only when every stage
// is done or planned (its time covered by blocks; a stage without a planned time, by any block). The stages go in the
// order of the OS and one starts no earlier than the previous ends, so a late stage pushes the ones after it, while the
// blocks of the plan stay where they are. `end` is null while the plan is incomplete or when every stage is done.
export function orderForecast(order, blocks, now) {
  const quantity = Number(order.quantity) || 0
  const stages = orderStages(order), mine = blocks.filter((block) => block.orderCode === order.code)
  let planned = 0, done = 0, replan = false, cursor = null
  for (const stage of stages) {
    if (quantity && stage.done >= quantity) { planned += 1; done += 1; continue }
    const { own, scheduled, replan: stale } = stagePlan(order, stage, mine, now)
    replan ||= stale
    const work = own.map(({ block, state }) => workInterval(block, state, now)).filter(Boolean)
    const remaining = stageRemaining(stage, quantity)
    if (!work.length || (remaining != null && Math.round(remaining - scheduled) > 0)) continue
    planned += 1
    const first = Math.min(...work.map((item) => item.start)), last = Math.max(...work.map((item) => item.end))
    cursor = Math.max(cursor ?? last, last + Math.max(0, (cursor ?? first) - first))
  }
  const complete = stages.length > 0 && planned === stages.length
  return { planned, total: stages.length, replan, finished: stages.length > 0 && done === stages.length, end: complete && cursor != null ? new Date(cursor).toISOString() : null }
}

// The plan at one moment, resource by resource: busy (a block covers it), idle (with the free interval around it) or
// unavailable (maintenance). Up to now it also tells what really happened (who worked there at that moment). The work in
// progress has no end: its interval stops at the reading of the plan, which is the very moment of "Agora" (2026-12-24).
// A block of /planning (it carries its state) holds its machine as it really goes (blockOccupancy, 2026-11-28): a late
// stage until the machine should be free, one done early only until it was done. `until`: when the busy machine is free.
export function planningSnapshot(resources, blocks, actual, at, now) {
  const span = (item) => item.status ? blockOccupancy(item, item, now) : { start: blockStart(item), end: blockEnd(item) }
  return resources.map((resource) => {
    const own = blocks.filter((block) => block.resourceType === resource.type && String(block.resourceId) === String(resource.id))
      .flatMap((item) => { const held = span(item); return held ? [{ item, ...held }] : [] }).sort((left, right) => left.start - right.start)
    const current = own.find((entry) => entry.start <= at && at < entry.end) || null
    const previous = Math.max(0, ...own.filter((entry) => entry.end <= at).map((entry) => entry.end)) || null, next = own.find((entry) => entry.start > at)
    const real = at <= now ? actual.filter((item) => item.resourceType === resource.type && String(item.resourceId) === String(resource.id) && item.start <= at && (item.active || at < item.end)) : []
    return { resource, state: resource.maintenance ? 'unavailable' : current ? 'busy' : 'idle', block: current?.item || null, until: current?.end ?? null, freeFrom: current ? null : previous, freeUntil: current ? null : next ? next.start : null, real }
  })
}

// The queue an operator sees on the tablet: blocks of the machines and services of their sectors that are not done,
// in the order of the plan (late ones included, up to a day back).
export function operatorQueue(blocks, resources, sectorNames, now, limit = 6, allowed = null) {
  const inSector = (resource) => allowed && !sectorNames.length || (resource.sectors || []).some((sector) => sectorNames.some((name) => sameName(name, sector)))
  const mine = new Set(resources.filter((resource) => inSector(resource) && resourceAllowed(allowed, resource.type, resource.id)).map((resource) => resourceKey(resource.type, resource.id)))
  return blocks.filter((block) => mine.has(resourceKey(block.resourceType, block.resourceId)) && block.status !== 'done' && blockEnd(block) > now - DAY_MS && (blockEnd(block) > now || block.status === 'late'))
    .sort((left, right) => blockStart(left) - blockStart(right)).slice(0, limit)
    .map((block) => ({ ...block, now: blockStart(block) <= now && now < blockEnd(block) }))
}

// Why a block moved, in plain words.
export function causeText(cause) {
  if (cause?.kind === 'early') return `a etapa ${cause.stageName} da ${cause.orderCode} terminou antes do previsto`
  if (cause?.kind === 'late') return `a etapa ${cause.stageName} da ${cause.orderCode} atrasou`
  if (cause?.kind === 'order') return `a etapa ${cause.stageName} da ${cause.orderCode}, que vem antes, passou para mais tarde`
  if (cause?.kind === 'order-early') return `a etapa ${cause.stageName} da ${cause.orderCode}, que vem antes, passou para mais cedo`
  if (cause?.kind === 'emergency') return `a ${cause.orderCode}, emergencial, passou na frente (etapa ${cause.stageName})`
  if (cause?.kind === 'machine-moved') return `a etapa ${cause.stageName} da ${cause.orderCode} mudou de lugar e a máquina ficou livre mais cedo`
  if (cause?.kind === 'holiday') return `a fábrica não vai trabalhar em ${cause.date.slice(8, 10)}/${cause.date.slice(5, 7)}`
  return 'não precisa mais sair do horário definido'
}
// The delivery day of the OS and whether its plan goes past it.
export const orderDeadline = (order) => order?.proposal?.deadline || order?.deadline || null
export const pastDeadline = (order, end) => { const deadline = orderDeadline(order); return /^\d{4}-\d{2}-\d{2}$/.test(deadline || '') && Number(end) > dayStart(addDays(deadline, 1)) }
