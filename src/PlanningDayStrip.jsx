import { useRef, useState } from 'react'
import { AlertTriangle, MoveHorizontal, Undo2, X } from 'lucide-react'
import { DAY_MS, SLOT_MS, blockEnd, blockOccupancy, blockStart, canBeMoved, clockTime, dayStart, handPieces, localDay, resourceKey } from '../server/planningRules.js'
import { upper } from './displayCase.js'
import { itemUnderTitle, workTitle } from '../server/offerItems.js'

// The bar of a machine in Planejar OS, and what is moved on it: the stage being planned and, since 2026-12-19, the stages of
// the other OS too.
const shortDate = (date) => date.split('-').reverse().slice(0, 2).join('/')
const duration = (minutes) => { const value = Math.max(0, Math.round(minutes)), hours = Math.floor(value / 60), rest = value % 60; return hours ? `${hours}h${rest ? String(rest).padStart(2, '0') : ''}` : `${rest}min` }
const slots = Array.from({ length: 96 }, (_, index) => `${String(Math.floor(index / 4)).padStart(2, '0')}:${String(index % 4 * 15).padStart(2, '0')}`)

// What holds a machine or service in the plan of /planning, as it really goes (blockOccupancy, 2026-11-28): a late block
// until now plus what is left of it, a block done early only until it was done; a block late for more than 7 days, nothing.
export const heldOn = (plan, key, now) => plan.filter((block) => resourceKey(block.resourceType, block.resourceId) === key).flatMap((block) => { const held = blockOccupancy(block, block, now); return held ? [{ block, ...held }] : [] })

// The pieces of a stage in words, the ones of the same day together: "Das 07:30 às 12:00 e das 13:00 às 13:30 de 21/12". A
// long one tells only where it starts and ends.
const dayOf = (time) => shortDate(localDay(time))
const oneDay = (piece) => localDay(piece.start) === localDay(piece.end - 1)
export function PiecesText({ pieces, minutes }) {
  const first = pieces[0], last = pieces.at(-1), days = [...new Set(pieces.map((piece) => localDay(piece.start)))]
  if (pieces.length === 1 || days.length > 3 || !pieces.every(oneDay)) return <>Das <strong>{clockTime(first.start)}</strong> de {dayOf(first.start)} às <strong>{clockTime(last.end)}</strong> de {dayOf(last.end)} · {duration(minutes)}{pieces.length > 1 && (days.length > 1 ? ' · dividida no horário de trabalho' : ' · com a pausa do almoço')}</>
  return <>{pieces.map((piece, index) => { const next = pieces[index + 1], same = next && localDay(next.start) === localDay(piece.start), after = index && localDay(pieces[index - 1].start) === localDay(piece.start); return <span key={piece.start}>{index ? after ? ' e d' : ', d' : 'D'}as <strong>{clockTime(piece.start)}</strong> às <strong>{clockTime(piece.end)}</strong>{!same && ` de ${dayOf(piece.start)}`}</span> })} · {duration(minutes)} · {days.length > 1 ? 'dividida no horário de trabalho' : 'com a pausa do almoço'}</>
}
// The same in a few characters: "13:30–14:30", with the day when it is not `day`.
export function shortPieces(pieces, day) {
  const of = (time) => localDay(time) === day ? '' : ` de ${dayOf(time)}`, days = new Set(pieces.map((piece) => localDay(piece.start)))
  if (days.size > 1) return `${clockTime(pieces[0].start)} de ${dayOf(pieces[0].start)} até ${clockTime(pieces.at(-1).end)} de ${dayOf(pieces.at(-1).end)}`
  return `${pieces.map((piece) => `${clockTime(piece.start)}–${clockTime(piece.end)}`).join(' e ')}${of(pieces[0].start)}`
}

// The chosen day of the machine on a 24-hour bar: what already holds it (a late block drawn up to where it should end
// now, a block done early only until it was done), the other stages of this OS on it and this stage (red when it
// clashes). The bar of this stage is dragged sideways, or moved with the arrow keys (Shift: one hour), in 15-minute
// steps within the day; `onMove` gets the new start (2026-11-28). The stages of the other OS are dragged the same way
// (`onMoveOther(block, start)`, 2026-12-19), each one with the pieces that go on from it (`otherRun(block)`: its blocks, its
// start and its pieces at another start); a click chooses one (`onSelect`), to set its day and time below. `agenda`: the
// plan with what was already moved here. `moves`: the stages that change time because of that or of the emergency OS that
// passes in front (PassingQueue), drawn where they go.
export function DayStrip({ day, resourceKeyValue, name, agenda, now, hours, planned, current, clash, moves = [], selected, onMove, onMoveOther, otherRun, onSelect }) {
  const strip = useRef(null)
  const [drag, setDrag] = useState(null)
  const from = dayStart(day), to = from + DAY_MS
  // One over the other, the shorter is on top: both can be seen and dragged.
  const place = (start, end) => { const width = Math.max(0.5, (Math.min(end, to) - Math.max(start, from)) / DAY_MS * 100); return { left: `${(Math.max(start, from) - from) / DAY_MS * 100}%`, width: `${width}%`, zIndex: 1 + Math.round(100 - width) } }
  const inDay = (item) => item.start < to && item.end > from
  const held = heldOn(agenda, resourceKeyValue, now)
  const movedTo = moves.filter((move) => move.resourceKey === resourceKeyValue).map((move) => ({ move, blocks: held.filter(({ block }) => blockStart(block) > now && block.orderCode === move.orderCode && block.stageCode === move.stageCode).map(({ block }) => block) })).filter(({ blocks }) => blocks.length)
  // `grip`: what a drag on the piece moves. A stage somebody is on, or done, stays.
  const gripOf = (block, start = null) => canBeMoved(block) ? { id: block.origin || block.id, block, start: Math.max(from, start ?? otherRun(block).start) } : null
  const busy = [...held.filter(({ block }) => !movedTo.some(({ blocks }) => blocks.includes(block))).map((item) => ({ ...item, moved: Boolean(item.block.origin), grip: gripOf(item.block) })),
    ...movedTo.flatMap(({ move, blocks: [block] }) => move.to.filter((piece) => piece.start > now).map((piece, index) => ({ ...piece, moved: true, grip: gripOf(block, move.to[0].start), block: { ...block, id: `${block.id}-${index}`, start: new Date(piece.start).toISOString(), minutes: (piece.end - piece.start) / 60000 } })))]
    .filter(inDay).sort((left, right) => left.start - right.start)
  // The stages of this OS on the machine, piece by piece (a suggestion goes on after the lunch, or on the next working day).
  const within = (start) => Math.min(Math.max(start, from), to - SLOT_MS)
  const target = drag && within(drag.start + drag.shift * 60000)
  const mine = planned.flatMap((item) => item.key === resourceKeyValue && item.minutes ? (drag?.own && item === current ? handPieces(target, item.minutes, hours) : item.pieces).map((piece, index) => ({ item, piece, index })) : []).filter(({ piece }) => inDay(piece))
  const dragged = drag && !drag.own ? otherRun(drag.block) : null
  const busyText = busy.map((item) => `${clockTime(Math.max(item.start, from))}–${item.end >= to ? '24:00' : clockTime(item.end)} (${item.block.orderCode}${item.end > blockEnd(item.block) ? item.block.running ? `, em uso${item.block.workers ? ` por ${item.block.workers}` : ''}` : ', em atraso' : ''})`).join(', ')
  // The bar keeps the pointer: the pieces under it change while it moves (a stage crosses the lunch, or leaves it).
  function down(event, grip) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.focus?.({ preventScroll: true })
    strip.current?.setPointerCapture?.(event.pointerId)
    setDrag({ ...grip, x: event.clientX, shift: 0, far: false })
  }
  const moveTo = (event) => setDrag((value) => value && { ...value, far: value.far || Math.abs(event.clientX - value.x) > 4, shift: Math.round((event.clientX - value.x) / (strip.current?.getBoundingClientRect().width || 1) * 1440 / 15) * 15 })
  function up() {
    const done = drag
    setDrag(null)
    if (!done) return
    if (done.own) { if (done.shift) onMove(target) } else if (!done.far) onSelect(done.block)
    else if (done.shift) { onMoveOther(done.block, target); onSelect(done.block, true) }
  }
  function key(event, start, move) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    move(within(start + step * (event.shiftKey ? 60 : 15) * 60000))
  }
  return <div className="planning-strip-wrap">
    <div ref={strip} className={`planning-strip${drag ? ' planning-strip--dragging' : ''}`} role="group" aria-label={`${name} em ${shortDate(day)}: ${busy.length ? `ocupada ${busyText}` : 'livre o dia todo'}`} onPointerMove={drag ? moveTo : undefined} onPointerUp={drag ? up : undefined} onPointerCancel={() => setDrag(null)}>
      {busy.map((item) => {
        if (dragged && item.grip?.id === drag.id || dragged?.ids.has(item.block.id)) return null
        const late = item.end > blockEnd(item.block), chosen = item.grip && item.grip.id === selected
        const className = `planning-strip-busy${late ? ' planning-strip-busy--late' : ''}${item.moved ? ' planning-strip-busy--moved' : ''}${chosen ? ' planning-strip-busy--chosen' : ''}`
        const about = `${item.block.orderCode} · ${item.block.stageName} · ${clockTime(item.start)}–${clockTime(item.end)}${late ? ' (em atraso)' : ''}`
        if (!item.grip) return <i key={item.block.id} className={className} style={place(item.start, item.end)} title={`${about}${item.block.running ? '. Em andamento: não pode ser movida' : ''}`} />
        return <button key={item.block.id} type="button" className={`${className} planning-strip-move`} style={place(item.start, item.end)} aria-pressed={Boolean(chosen)}
          aria-label={`${item.block.orderCode}, etapa ${item.block.stageName}, das ${clockTime(item.start)} às ${clockTime(item.end)}. Arraste para os lados ou use as setas para mudar o horário.`} title={`${about}${item.block.locked ? ' (cadeado)' : ''}\nArraste para mudar o horário`}
          onPointerDown={(event) => down(event, item.grip)} onClick={(event) => { if (event.detail === 0) onSelect(item.grip.block) }} onKeyDown={(event) => key(event, item.grip.start, (start) => { onMoveOther(item.grip.block, start); onSelect(item.grip.block, true) })} />
      })}
      {dragged && dragged.piecesAt(target).filter(inDay).map((piece, index) => <i key={`drag-${index}`} className="planning-strip-busy planning-strip-busy--moved planning-strip-drag--moving" style={place(piece.start, piece.end)} title={`${clockTime(piece.start)}–${clockTime(piece.end)}`} />)}
      {mine.map(({ item, piece, index }) => {
        const own = item === current, className = `planning-strip-new${own ? clash ? ' planning-strip-new--clash' : '' : ' planning-strip-new--other'}${own && drag?.own ? ' planning-strip-drag--moving' : ''}`
        const grab = own && onMove ? { own: true, start: item.start } : null
        if (!grab || index > 0) return <i key={`${item.stage.stageCode}-${index}`} className={`${className}${grab ? ' planning-strip-more' : ''}`} style={place(piece.start, piece.end)} title={`${item.stage.stageName} · ${clockTime(piece.start)}–${clockTime(piece.end)}`} onPointerDown={grab ? (event) => down(event, grab) : undefined} />
        return <button key={item.stage.stageCode} type="button" className={`${className} planning-strip-drag`} style={place(piece.start, piece.end)}
          aria-label={`Horário da etapa ${item.stage.stageName}: das ${clockTime(item.start)} às ${clockTime(item.end)}. Arraste para os lados ou use as setas para mudar.`} title={drag ? `${clockTime(piece.start)}–${clockTime(piece.end)}` : 'Arraste para mudar o horário'}
          onPointerDown={(event) => down(event, grab)} onKeyDown={(event) => key(event, item.start, onMove)} />
      })}
    </div>
    {/* A line under the bar with a tick going up at every hour (taller every 3 and 6 hours), then the hours. */}
    <div className="planning-strip-ruler" aria-hidden="true">{Array.from({ length: 25 }, (_, hour) => <i key={hour} className={`planning-strip-tick${hour % 6 === 0 ? ' planning-strip-tick--major' : hour % 3 === 0 ? ' planning-strip-tick--mid' : ''}`} style={{ left: `calc(${hour / 24 * 100}% - ${hour === 24 ? 1 : 0}px)` }} />)}</div>
    <div className="planning-strip-axis" aria-hidden="true">{Array.from({ length: 9 }, (_, index) => index * 3).map((hour) => <span key={hour} className={hour % 6 ? 'planning-strip-hour--minor' : ''} style={{ left: `${hour / 24 * 100}%` }}>{String(hour).padStart(2, '0')}h</span>)}</div>
    <small>{drag ? `${drag.own ? upper(current.stage.stageName) : drag.block.orderCode}: ${shortPieces(drag.own ? handPieces(target, current.minutes, hours) : dragged.piecesAt(target), day)}` : `${name} em ${shortDate(day)}: ${busy.length ? `ocupada ${busyText}` : 'livre o dia todo'}`}</small>
  </div>
}

// The stage of another OS chosen on the bar: its day and start, and the way back to where it was. `from`: its pieces before.
export function OtherStage({ block, start, pieces, from, moved, onMove, onUndo, onClose }) {
  const day = localDay(start), set = (date, time) => onMove(Date.parse(`${date}T${time}:00-03:00`)), what = `${block.orderCode}, etapa ${block.stageName}`
  return <div className="planning-other" role="group" aria-label={`Horário da ${what}`}>
    <p><MoveHorizontal size={15} aria-hidden="true" /><span><strong>{upper(workTitle(block))}</strong><em>{[block.orderCode, upper(block.stageName), upper(itemUnderTitle(block))].filter(Boolean).join(' · ')}</em><small>{moved && <><s>{shortPieces(from, day)}</s> </>}<b>{shortPieces(pieces, day)}</b>{localDay(pieces[0].start) === day && ` · ${dayOf(start)}`}</small></span></p>
    <label>Dia<input type="date" aria-label={`Dia da ${what}`} value={day} onChange={(event) => event.target.value && set(event.target.value, clockTime(start))} /></label>
    <label>Início<select aria-label={`Início da ${what}`} value={clockTime(start)} onChange={(event) => set(day, event.target.value)}>{slots.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></label>
    {moved && <button type="button" className="admin-tool-button" onClick={onUndo}><Undo2 size={15} aria-hidden="true" />Desfazer</button>}
    <button type="button" className="payable-icon" aria-label="Fechar o horário da outra OS" title="Fechar" onClick={onClose}><X size={16} aria-hidden="true" /></button>
  </div>
}

// The other OS that change time with this planning: the ones moved by hand and what follows them (the server works it out
// without saving), and what goes past its delivery day.
export function OtherChanges({ runs, others, late, loading, failed, resourceName, onUndo }) {
  const day = localDay(Date.now())
  return <section className="planning-changes" aria-label="Outras OS com mudança de horário">
    <p><strong>Outras OS com mudança de horário</strong></p>
    <ul>
      {runs.map(({ id, run, pieces }) => <li key={id}><span><strong>{run[0].orderCode}</strong> · {upper(run[0].stageName)} · {upper(resourceName(run[0]))}: <s>{shortPieces(run.map((block) => ({ start: blockStart(block), end: blockEnd(block) })), day)}</s> <b>{shortPieces(pieces, day)}</b></span><button type="button" className="planning-link" aria-label={`Desfazer a mudança da ${run[0].orderCode}, etapa ${run[0].stageName}`} onClick={() => onUndo(id)}>Desfazer</button></li>)}
      {others.map((move) => <li key={`${move.orderCode}|${move.stageCode}|${move.resourceKey}`}><span><strong>{move.orderCode}</strong> · {upper(move.stageName)} · {upper(move.resourceName)}: {move.from.length > 0 && <s>{shortPieces(move.from, day)}</s>} <b>{shortPieces(move.to, day)}</b> <em>ajuste automático</em></span></li>)}
    </ul>
    {loading && <p className="planning-muted">Calculando o efeito nas demais OS...</p>}
    {failed && <p className="planning-warning"><AlertTriangle size={14} aria-hidden="true" /> Não foi possível calcular o efeito nas demais OS.</p>}
    {late.length > 0 && <p className="planning-warning planning-warning--clash"><AlertTriangle size={14} aria-hidden="true" /> <span><strong>Passa do prazo de entrega:</strong> {late.map((item) => `${item.orderCode} (prazo ${shortDate(item.deadline)}, termina em ${dayOf(item.end)} às ${clockTime(item.end)})`).join(', ')}.</span></p>}
  </section>
}
