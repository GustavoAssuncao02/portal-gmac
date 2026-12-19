import { randomUUID } from 'node:crypto'
import { SLOT_MS, WORK_HOURS, addWork, blockEnd, blockStart, blockState, localDay, goingOn, orderStages, resourceKey, withoutLunch, workBetween, workPieces } from './planningRules.js'
import { activeSessions, stageElapsedMs } from './operationSessions.js'

// O planejamento que se ajusta sozinho (2026-12-03). A stage done early pulls what comes after it and a late one pushes it:
// the next stages of the same OS and the other OS of the same machine, within the working hours (what does not fit in the
// day goes on the next working day). Every block keeps the time a person gave it (its baseline: `plan.pieces` once the
// adjustment moved it, else where it is) and each run starts again from there, so the plan never drifts and comes back by
// itself when a delay gets smaller. What already started never moves, nothing goes before now, a stage never goes before the
// previous one of its OS (`strictProcess`), the order of the agenda decides who goes first, and a block with the padlock
// (`locked`) stays. An emergency OS passes in front of the blocks that name it (`passedBy`, 2026-12-19): its stages are
// placed first and those blocks go after them. A block set on purpose out of the hours is never pulled, only pushed when something hits it.
const MINUTE = 60000
export const GAP_LIMIT = 60 * MINUTE // a block that starts up to this (working time) after the one before it on the machine waits for it
const ceilSlot = (time) => Math.ceil(time / SLOT_MS) * SLOT_MS
const overlaps = (left, right) => left.start < right.end && right.start < left.end

// Planned and done work of a stage, by its blocks: what is still to do, and how much of it the blocks ahead already cover.
// The lunch of a session left running through it is not work.
const lunchOf = (from, to, hours) => workBetween(from, to, withoutLunch(hours)) - workBetween(from, to, hours)
function stageRest(order, stage, blocks, now, hours) {
  const quantity = Number(order.quantity) || 0
  const covered = blocks.reduce((sum, block) => sum + Number(block.minutes) * MINUTE, 0)
  const planned = stage.plannedMinutes * MINUTE
  const base = planned ? Math.min(covered, planned) : covered, whole = !planned || covered >= planned - MINUTE
  const lunch = activeSessions(order.operation).filter((session) => session.stageKey === stage.key).reduce((sum, session) => { const since = Date.parse(session.stageSince || session.startedAt); return sum + (since < now ? lunchOf(since, now, hours) : 0) }, 0)
  const worked = stage.key ? Math.max(0, stageElapsedMs(order.operation, stage.key, now) - lunch) : 0
  const byPieces = (planned || covered) * (quantity ? Math.min(1, stage.done / quantity) : 0)
  // Pieces are often registered at the end: until the time runs out, the time worked counts as done.
  const done = worked < base ? Math.max(byPieces, worked) : whole ? byPieces : base
  const rest = Math.max(whole ? SLOT_MS : 0, base - done)
  const ahead = blocks.reduce((sum, block) => sum + Math.max(0, blockEnd(block) - Math.max(now, blockStart(block))), 0)
  return Math.max(0, rest - ahead)
}

const samePieces = (left, right) => left.length === right.length && left.every((item, index) => item.start === right[index].start && item.end === right[index].end)
// The part of a list of pieces from `skip` to `skip + total` of its time.
function cutPieces(pieces, skip, total) {
  const result = []
  let at = 0
  for (const piece of pieces) {
    const length = piece.end - piece.start, from = Math.max(skip, at), until = Math.min(skip + total, at + length)
    if (until > from) result.push({ start: piece.start + from - at, end: piece.start + until - at })
    at += length
  }
  return result
}
const piecesOf = (blocks) => blocks.map((block) => ({ start: blockStart(block), end: blockEnd(block) }))

// `hours`: the working hours with `offDays` (days not worked) and `refusedDays` (the ones somebody answered "não vai
// trabalhar": a block on them leaves). Returns the new list of blocks and what moved.
export function adjustPlan({ blocks, orders, now, hours = WORK_HOURS }) {
  const orderOf = new Map(orders.map((order) => [order.code, order]))
  const refused = new Set(hours.refusedDays || [])
  // What is planned across the lunch is in the hours all the same.
  const openHours = withoutLunch(hours), inHours = (piece) => workBetween(piece.start, piece.end, openHours) >= piece.end - piece.start - 1000
  const later = goingOn(blocks)
  const live = blocks.filter((block) => orderOf.has(block.orderCode)).map((block) => ({ block, order: orderOf.get(block.orderCode), state: blockState(block, orderOf.get(block.orderCode), now, later.has(block.id)) }))
    .filter((item) => !item.state.stale)
    .sort((left, right) => blockStart(left.block) - blockStart(right.block) || String(left.block.id).localeCompare(String(right.block.id)))
  const stageInfo = new Map()
  const stageOf = (order, code) => {
    const key = `${order.code}|${code}`
    if (!stageInfo.has(key)) {
      const stages = orderStages(order), index = stages.findIndex((item) => item.code === code)
      stageInfo.set(key, { stage: stages[index] || null, index })
    }
    return stageInfo.get(key)
  }

  // Pieces of one stage that follow each other (a stage split by the end of the day) are one item; what started, and what is
  // done, stays block by block. The items go in the order of the agenda a person planned.
  const items = []
  for (const entry of live) {
    const { block, order, state } = entry
    const started = blockStart(block) <= now, { stage, index } = stageOf(order, block.stageCode)
    const running = Boolean(stage?.key) && activeSessions(order.operation).some((session) => session.stageKey === stage.key)
    const kind = state.status === 'done' ? 'done' : started ? 'started' : block.locked || running ? 'fixed' : 'move'
    const group = [order.code, block.stageCode, resourceKey(block.resourceType, block.resourceId), block.quantity ?? ''].join('|')
    // A piece the adjustment split off belongs to its own job, even with another item of the same stage in between.
    const last = kind === 'move' && items.findLast((item) => item.kind === 'move' && item.group === group && (block.plan ? block.plan.part && item.blocks[0].plan?.job === block.plan.job : !item.blocks[0].plan))
    const follows = last && (Boolean(block.plan) || blockStart(block) >= last.pieces.at(-1).end && workBetween(last.pieces.at(-1).end, blockStart(block), hours) < 1000)
    if (follows) {
      last.blocks.push(block)
      last.pieces.push(...piecesOf([block]))
      continue
    }
    items.push({ kind, group, order, stage, index, state, blocks: [block], pieces: piecesOf([block]), machine: block.resourceType === 'machine' ? String(block.resourceId) : null, strict: order.resources?.strictProcess !== false })
  }
  // A stage the adjustment split may be in several items (the first piece started and the rest not): each one answers for
  // its own part of the time a person gave it.
  const jobTime = new Map()
  for (const item of [...items].sort((left, right) => left.pieces[0].start - right.pieces[0].start)) {
    const job = item.blocks[0].plan?.job
    item.total = item.pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0)
    item.skip = job ? jobTime.get(job) || 0 : 0
    if (job) jobTime.set(job, item.skip + item.total)
  }
  for (const item of items) {
    const plan = item.blocks[0].plan
    // The rest of a split stage whose first piece has already started (`part`): it goes right after that piece.
    item.part = item.kind === 'move' && Boolean(plan?.part)
    item.whole = plan?.pieces?.length ? plan.pieces.map((piece) => ({ start: Date.parse(piece.start), end: Date.parse(piece.start) + piece.minutes * MINUTE })) : item.pieces
    item.baseline = cutPieces(item.whole, item.skip, item.total)
    // A piece removed or changed by hand: where the stage is now is what the person wants.
    if (item.baseline.reduce((sum, piece) => sum + piece.end - piece.start, 0) < item.total - 1000 || item.kind === 'move' && !item.part && item.whole.reduce((sum, piece) => sum + piece.end - piece.start, 0) > item.total + 1000) item.whole = item.baseline = item.pieces
    item.from = item.baseline[0].start
    item.until = item.baseline.at(-1).end
    item.setAt = Math.max(...item.blocks.map((block) => Date.parse(block.placedAt || block.updatedAt || block.createdAt) || 0))
    item.stageEnd = item.machineEnd = item.pieces.at(-1).end
    // Pulled before and already started: what comes after it keeps following.
    item.earlyAt = ['started', 'fixed'].includes(item.kind) && plan?.earlyAt && item.stageEnd < item.until ? plan.earlyAt : null
    item.cause = item.earlyAt ? plan.cause : null
  }
  items.sort((left, right) => left.from - right.from || left.pieces[0].start - right.pieces[0].start || String(left.blocks[0].id).localeCompare(String(right.blocks[0].id)))
  const self = (item) => ({ orderCode: item.order.code, stageCode: item.blocks[0].stageCode, stageName: item.state.stageName })
  // A person dragged a stage (2026-12-04): each stage after it in the OS keeps where that one ended until then
  // (`block.after[stageCode]`, written by planning.js). When it now ends earlier, they come along by the same time, keeping
  // the distance, as when a stage ends early; dragged back, they go back. It counts on the last part of the stage.
  const stageLast = new Map()
  for (const item of items) { const key = `${item.order.code}|${item.index}`; if (!stageLast.has(key) || item.until > stageLast.get(key).until) stageLast.set(key, item) }
  const draggedRef = (item, other) => {
    if (other.index < 0 || other.index >= item.index || stageLast.get(`${other.order.code}|${other.index}`) !== other) return null
    const note = item.blocks[0].after?.[other.blocks[0].stageCode], until = Date.parse(note?.end), at = Date.parse(note?.at)
    return Number.isFinite(until) && Number.isFinite(at) ? { until, at } : null
  }

  // The stages before of the same OS (and the earlier items of the same stage, by the baseline). With the order of the
  // stages (`strict`) a stage before is always before, even when a person put it later in the agenda (2026-12-04: the
  // next stage follows a stage dragged past it).
  const before = (item) => items.filter((other) => other !== item && other.order === item.order && other.index >= 0 && item.index >= 0
    && (other.index === item.index
      ? other.from < item.from || other.from === item.from && other.group === item.group && other.pieces[0].start < item.pieces[0].start
      : item.strict && other.index < item.index))
  const machineBefore = (item) => item.machine == null ? null : items.filter((other) => other !== item && other.machine === item.machine && other.from < item.from).reduce((found, other) => !found || other.until > found.until ? other : found, null)

  // 1. What already happened or is happening. A done stage ended when it was done; a started one goes on until what is left
  // of it, one after the other on the machine: first who is working now, then who is late.
  for (const item of items) if (item.kind === 'done') {
    const doneAt = Date.parse(item.state.doneAt)
    if (!Number.isFinite(doneAt)) continue
    item.stageEnd = doneAt
    item.machineEnd = Math.max(doneAt, item.pieces[0].start)
    if (doneAt < item.until) { item.earlyAt = doneAt; item.cause = { kind: 'early', ...self(item) } }
  }
  const machineFree = new Map()
  const startedItems = items.filter((item) => item.kind === 'started').sort((left, right) => Number(right.state.running) - Number(left.state.running) || left.from - right.from)
  for (const item of startedItems) {
    const block = item.blocks[0], own = live.filter((entry) => entry.order === item.order && entry.block.stageCode === block.stageCode).map((entry) => entry.block)
    const lastStarted = own.filter((other) => blockStart(other) <= now).sort((left, right) => blockStart(left) - blockStart(right)).at(-1)
    const extra = lastStarted === block && item.stage ? stageRest(item.order, item.stage, own, now, hours) : 0
    if (!extra) { if (blockEnd(block) > now) item.hold = { start: blockStart(block), end: blockEnd(block) }; continue }
    let from = Math.max(now, blockEnd(block))
    if (!item.state.running) {
      // Nobody on it: it starts after what the machine is doing and after the stages before it.
      for (const other of before(item)) if (other.kind === 'started' && other.stageEnd > from && other.index < item.index) from = other.stageEnd
      const busy = item.machine == null ? 0 : machineFree.get(item.machine) || 0
      if (busy > from) from = busy
    }
    // Somebody working out of the hours goes on until it is done.
    const overtime = item.state.running && workBetween(now, now + MINUTE, openHours) < MINUTE
    const end = ceilSlot(overtime ? from + extra : addWork(from, extra, hours))
    item.hold = { start: blockStart(block), end }
    item.stageEnd = item.machineEnd = end
    if (item.machine != null) machineFree.set(item.machine, Math.max(machineFree.get(item.machine) || 0, end))
    if (end > item.until) item.cause = { kind: 'late', ...self(item) }
  }

  // 2. The future, in the order of the agenda.
  const busyOn = new Map()
  const hold = (item, interval) => { if (item.machine == null) return; if (!busyOn.has(item.machine)) busyOn.set(item.machine, []); busyOn.get(item.machine).push({ ...interval, item }) }
  for (const item of items) {
    if (item.kind === 'started' && item.hold) hold(item, item.hold)
    if (item.kind === 'fixed') for (const piece of item.pieces) hold(item, piece)
  }
  const changes = [], skipped = new Set(), earliest = ceilSlot(now)
  // The agenda order, but a stage waits for the stages before it in its OS: they are placed first, so it goes after
  // where they really end.
  const sequence = [], waiting = new Set(items), byOrder = new Map()
  for (const item of items) byOrder.set(item.order, [...byOrder.get(item.order) || [], item])
  // Passed by an emergency OS (planning.js): it waits for every stage of that OS to be placed, and what comes after it on the
  // machine waits with it, so the order of the agenda goes on behind the emergency.
  const passedItems = items.filter((item) => item.kind === 'move' && item.blocks[0].passedBy?.some((code) => orderOf.has(code)))
  const passing = (item) => item.blocks[0].passedBy.some((code) => code !== item.order.code && byOrder.get(orderOf.get(code))?.some((other) => waiting.has(other)))
  const ready = (item) => (!item.strict || item.index < 0 || !byOrder.get(item.order).some((other) => other !== item && waiting.has(other) && other.index >= 0 && other.index < item.index))
    && !passedItems.some((other) => waiting.has(other) && (other === item || item.kind === 'move' && other.machine === item.machine && other.from < item.from && !other.blocks[0].passedBy.includes(item.order.code)) && passing(other))
  while (waiting.size) {
    const next = [...waiting].find(ready) || waiting.values().next().value
    waiting.delete(next)
    sequence.push(next)
  }
  for (const item of sequence) {
    // A done block that never used the machine (done before its time): it frees its place, and what came after it follows.
    if (item.kind === 'done' && item.machine != null && item.earlyAt != null && item.stageEnd < item.pieces[0].start) {
      const previous = machineBefore(item)
      if (previous?.earlyAt != null && workBetween(previous.until, item.from, hours) <= GAP_LIMIT) item.machineEnd = Math.min(item.machineEnd, addWork(previous.machineEnd, Math.max(0, workBetween(previous.until, item.from, hours)), hours))
      continue
    }
    if (item.kind !== 'move') continue
    const outside = !item.baseline.every(inHours)
    let bound = -Infinity, boundCause = null, target = Infinity, pulledAt = null, pulledCause = null
    // `ref`: where a stage before it ended before a person dragged it (draggedRef).
    const consider = (other, end, limit, ref = null) => {
      const slack = workBetween(other.until, item.from, hours)
      const until = ref ? ref.until : other.until, when = ref ? ref.at : other.earlyAt, gap = ref ? workBetween(until, item.from, hours) : slack
      if (end < until && when != null && when >= item.setAt && !outside && gap <= limit) {
        const at = addWork(end, Math.max(0, gap), hours)
        if (at < target) { target = at; pulledAt = when; pulledCause = other.cause || { kind: ref ? 'order-early' : 'early', ...self(other) } }
      }
      return slack
    }
    for (const other of before(item)) {
      // A stage before it in the OS: it never starts before that one ends. One placed after it does not pull it.
      const stageBefore = other.index < item.index
      const slack = stageBefore && other.from >= item.from ? -1 : consider(other, other.stageEnd, Infinity)
      const ref = stageBefore && other.from < item.from ? draggedRef(item, other) : null
      if (ref) consider(other, other.stageEnd, Infinity, ref)
      const late = other.stageEnd > other.until ? workBetween(other.until, other.stageEnd, hours) : 0
      const at = slack >= 0 || stageBefore ? other.stageEnd : late > 0 ? addWork(item.from, late, hours) : -Infinity
      if (at > bound) { bound = at; boundCause = other }
    }
    const previous = machineBefore(item)
    if (previous) consider(previous, previous.machineEnd, GAP_LIMIT)
    // A person moved the stage that was right before it on the machine (planning.js notes that place on this block,
    // `afterMachine`, 2026-12-04): this one comes along, right after what is before it on the machine now, keeping the gap
    // it had. When that stage left this part of the machine (another time or another machine), it takes the place left.
    const left = item.machine != null && item.blocks[0].afterMachine
    if (left) {
      const start = Date.parse(left.start), end = Date.parse(left.end), when = Date.parse(left.at)
      const gap = Number.isFinite(end) && end <= item.from ? workBetween(end, item.from, hours) : Infinity
      if (Number.isFinite(start) && Number.isFinite(when) && when >= item.setAt && !outside && gap <= GAP_LIMIT) {
        const ahead = items.filter((other) => other !== item && other.machine === item.machine && other.from < item.from)
        const stayed = ahead.some((other) => other.order.code === left.orderCode && other.blocks[0].stageCode === left.stageCode)
        const aheadEnd = Math.max(-Infinity, ...ahead.map((other) => other.machineEnd))
        const after = Number.isFinite(aheadEnd) ? addWork(aheadEnd, gap, hours) : -Infinity
        const at = stayed ? after : Math.max(start, after)
        if (at < target) { target = at; pulledAt = when; pulledCause = { kind: 'machine-moved', orderCode: left.orderCode, stageCode: left.stageCode, stageName: left.stageName } }
      }
    }
    const wanted = target < item.from ? Math.max(target, bound) : Math.max(item.from, bound)
    const from = Math.max(earliest, ceilSlot(Math.min(wanted, Number.MAX_SAFE_INTEGER)))
    const busy = busyOn.get(item.machine) || []
    const clash = item.baseline.map((piece) => busy.find((other) => overlaps(other, piece))).find(Boolean)
    const leaves = item.baseline.some((piece) => refused.has(localDay(piece.start)))
    let pieces
    if (from === item.from && !clash && !leaves) pieces = item.baseline
    else {
      // Out of the hours on purpose and pushed within its own day: in one piece, right after what hit it.
      const sameDay = outside && !leaves && localDay(from) === localDay(item.from)
      pieces = workPieces(busy, from, Math.round(item.total / MINUTE), sameDay ? { start: 0, end: 24 * 60, days: [0, 1, 2, 3, 4, 5, 6] } : hours)
      for (const date of hours.offDays || []) if (!refused.has(date) && date >= localDay(from) && date <= localDay(pieces.at(-1).end)) skipped.add(date)
    }
    for (const piece of pieces) hold(item, piece)
    item.stageEnd = item.machineEnd = pieces.at(-1).end
    if (item.stageEnd < item.until && pulledCause) { item.earlyAt = pulledAt; item.cause = pulledCause }
    else if (item.part && item.stageEnd < item.until) { item.earlyAt = item.blocks[0].plan.earlyAt || null; item.cause = item.blocks[0].plan.cause || null }
    else if (pieces[0].start > item.from || item.stageEnd > item.until) {
      // The reason: the stage before it in the OS when the stage waits for it past what is on the machine, else the machine.
      const byBound = bound > item.from && (!clash || bound >= clash.end)
      const by = byBound ? boundCause : clash?.item || (bound > item.from ? boundCause : null)
      // Pushed by the stage before it, which is not late: a person put that one later.
      const followed = byBound && boundCause.stageEnd <= boundCause.until
      // The emergency that stands between the time of the block and where it goes now.
      const passer = item.blocks[0].passedBy && busy.find((other) => item.blocks[0].passedBy.includes(other.item.order.code) && other.start < pieces.at(-1).end && item.from < other.end)
      item.cause = leaves ? { kind: 'holiday', date: localDay(item.baseline.find((piece) => refused.has(localDay(piece.start))).start) } : passer ? { kind: 'emergency', ...self(passer.item) } : by ? by.cause || { kind: followed ? 'order' : 'late', ...self(by) } : item.blocks[0].plan?.cause || { kind: 'late', ...self(item) }
    }
    if (samePieces(pieces, item.pieces)) continue
    changes.push({ item, pieces, cause: samePieces(pieces, item.baseline) ? { kind: 'back' } : item.cause || { kind: 'back' } })
  }

  // 3. The blocks with the changes: the first piece keeps the baseline; a piece more is a new block, one less is removed.
  const replaced = new Map(), extra = []
  for (const { item, pieces } of changes) {
    const home = !item.part && samePieces(pieces, item.baseline)
    const plan = { job: item.blocks[0].plan?.job || randomUUID(), at: new Date(now).toISOString(), cause: item.cause, earlyAt: item.earlyAt, pieces: item.whole.map((piece) => ({ start: new Date(piece.start).toISOString(), minutes: Math.round((piece.end - piece.start) / MINUTE) })) }
    pieces.forEach((piece, index) => {
      const source = item.blocks[index] || { ...item.blocks[0], id: randomUUID() }
      const { plan: _plan, ...fields } = source
      const next = { ...fields, start: new Date(piece.start).toISOString(), minutes: Math.round((piece.end - piece.start) / MINUTE), ...(home ? {} : { plan: index || item.part ? { ...plan, part: true } : plan }) }
      if (item.blocks[index]) replaced.set(source.id, next)
      else extra.push(next)
    })
    for (const gone of item.blocks.slice(pieces.length)) replaced.set(gone.id, null)
  }
  const next = changes.length ? [...blocks.map((block) => replaced.has(block.id) ? replaced.get(block.id) : block).filter(Boolean), ...extra] : blocks
  return {
    blocks: next,
    skipped: [...skipped].sort(),
    changes: changes.map(({ item, pieces, cause }) => ({ orderCode: item.order.code, stageCode: item.blocks[0].stageCode, stageName: item.state.stageName, resourceType: item.blocks[0].resourceType, resourceId: String(item.blocks[0].resourceId), from: new Date(item.pieces[0].start).toISOString(), fromEnd: new Date(item.pieces.at(-1).end).toISOString(), to: new Date(pieces[0].start).toISOString(), toEnd: new Date(pieces.at(-1).end).toISOString(), cause })),
  }
}
