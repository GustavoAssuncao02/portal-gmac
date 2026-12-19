import { AlertTriangle, ArrowLeft, ArrowRight, Lock, Siren } from 'lucide-react'
import { blockEnd, blockOccupancy, blockStart, canBePassed, clockTime, localDay } from '../server/planningRules.js'
import { upper } from './displayCase.js'

// Planejar OS of an emergency OS (2026-12-19): which OS each stage passes in front of on its machine, and the arrows that
// change its place in the queue (right: after the next one; left: in front of the one before it).
const shortDay = (time) => localDay(time).split('-').reverse().slice(0, 2).join('/')
const interval = (piece) => `${clockTime(piece.start)}–${clockTime(piece.end)}`
// The pieces of a stage in words: the day only when it is not `day` (the one of the stage being planned).
function piecesText(pieces, day) {
  const of = (time) => localDay(time) === day ? '' : ` de ${shortDay(time)}`
  const first = pieces[0], last = pieces.at(-1)
  return pieces.length === 1 ? `${interval(first)}${of(first.start)}` : `${clockTime(first.start)}${of(first.start)} até ${clockTime(last.end)} de ${shortDay(last.end)}`
}
// The blocks of a machine stage by stage, in the order of the agenda.
function stagesOf(blocks) {
  const stages = new Map()
  for (const block of [...blocks].sort((left, right) => blockStart(left) - blockStart(right))) {
    const key = `${block.orderCode}|${block.stageCode}`
    stages.set(key, [...stages.get(key) || [], block])
  }
  return [...stages].map(([key, list]) => ({ key, ids: list.map((block) => block.id), blocks: list, orderCode: list[0].orderCode, stageCode: list[0].stageCode, stageName: list[0].stageName, company: list[0].company, pieces: list.map((block) => ({ start: blockStart(block), end: blockEnd(block) })) }))
}
// The queue of a machine around a stage of the emergency OS: `passed`, the stages it passes in front of; `stays`, the ones it
// could pass and goes after; `front`, what is on the machine until it starts (the last two). `blocks`: the ones of the
// machine (of /planning); `pieces`: the stage; `from`: when it could start.
export function queueOf({ blocks, pieces, orderCode, from, now }) {
  const free = blocks.filter((block) => canBePassed(block, orderCode, now)), start = pieces[0].start
  const passed = free.filter((block) => pieces.some((piece) => blockStart(block) < piece.end && piece.start < blockEnd(block)))
  const stays = free.filter((block) => !passed.includes(block) && blockEnd(block) > from && blockStart(block) < start)
  const front = blocks.flatMap((block) => { const held = blockOccupancy(block, block, now); return held && !passed.includes(block) && held.end > now && held.start < start && block.status !== 'done' ? [{ block, until: held.end }] : [] })
    .sort((left, right) => left.until - right.until).slice(-2)
  return { passed: stagesOf(passed), stays: stagesOf(stays), front }
}
// The choice of a row after an arrow. The stages it already went after stay in front of it.
export function passAfter(row, queue) {
  const ids = [...queue.stays.flatMap((stage) => stage.ids), ...queue.passed[0].ids]
  return { touched: false, behind: [...new Set([...row.behind || [], ...ids])], ahead: (row.ahead || []).filter((id) => !ids.includes(id)) }
}
export function passBefore(row, queue) {
  const last = queue.stays.at(-1).ids, kept = queue.stays.slice(0, -1).flatMap((stage) => stage.ids)
  return { touched: false, after: undefined, behind: [...new Set([...(row.behind || []).filter((id) => !last.includes(id)), ...kept])], ahead: [...new Set([...row.ahead || [], ...last])] }
}
const codesOf = (stages) => [...new Set(stages.map((stage) => stage.orderCode))]
const listText = (items) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`

export function PassingQueue({ queue, stage, pieces, effects, loading, machineName, onAfter, onBefore }) {
  const { passed, stays, front } = queue, day = localDay(pieces[0].start), codes = codesOf(passed)
  const next = passed[0], previous = stays.at(-1)
  if (!passed.length && !stays.length) return <p className="planning-queue-none">Nenhuma OS muda de horário na máquina {upper(machineName)}.</p>
  const lateOf = (code) => effects?.late.some((item) => item.orderCode === code)
  return <section className="planning-queue" aria-label={`Fila da máquina ${machineName} na etapa ${stage.stageName}`}>
    <p className="planning-queue-title" role="status">{codes.length ? <><strong>Passa na frente de {codes.length === 1 ? '1 OS' : `${codes.length} OS`}</strong> na máquina {upper(machineName)}</> : <><strong>Não passa na frente de nenhuma OS</strong> na máquina {upper(machineName)}</>}</p>
    <ol>
      {front.map(({ block, until }) => <li key={block.id} className="planning-queue-card">
        <b>{block.running ? 'Em uso' : block.status === 'late' ? 'Em atraso' : 'Continua na frente'}</b><strong>{block.orderCode}</strong><span>{upper(block.stageName)}</span>
        <small>{block.running || block.status === 'late' ? `até ${clockTime(until)}${localDay(until) === day ? '' : ` de ${shortDay(until)}`}` : piecesText([{ start: blockStart(block), end: until }], day)}{block.locked && <em><Lock size={11} aria-hidden="true" /> Cadeado</em>}{block.urgency === 'emergency' && <em>Emergência</em>}</small></li>)}
      <li className="planning-queue-card planning-queue-current" aria-current="true">
        <button type="button" disabled={!previous} onClick={onBefore} aria-label={previous ? `Passar na frente da ${previous.orderCode}` : 'Passar na frente'} title={previous ? `Passar na frente da ${previous.orderCode}` : undefined}><ArrowLeft size={18} aria-hidden="true" /></button>
        <div><b>Esta etapa</b><strong>{upper(stage.stageName)}</strong><small>{piecesText(pieces, day)}</small></div>
        <button type="button" disabled={!next} onClick={onAfter} aria-label={next ? `Deixar depois da ${next.orderCode}` : 'Deixar depois'} title={next ? `Deixar depois da ${next.orderCode}` : undefined}><ArrowRight size={18} aria-hidden="true" /></button>
      </li>
      {passed.map((item) => {
        const move = effects?.moves.find((entry) => entry.orderCode === item.orderCode && entry.stageCode === item.stageCode && entry.resourceKey === `machine:${item.blocks[0].resourceId}`)
        return <li key={item.key} className="planning-queue-card planning-queue-passed">
          <b>Vai para depois</b><strong>{item.orderCode}</strong><span>{upper(item.stageName)}</span>
          <small><s>{piecesText(move?.from.length ? move.from : item.pieces, day)}</s>{move ? <strong>{piecesText(move.to, day)}</strong> : loading && <span>Calculando...</span>}</small>
          {lateOf(item.orderCode) && <em className="planning-queue-late"><AlertTriangle size={12} aria-hidden="true" /> Passa do prazo</em>}
        </li>
      })}
    </ol>
    <p className="planning-queue-hint">{next && <span><ArrowRight size={13} aria-hidden="true" /> deixa esta etapa depois da {next.orderCode}</span>}{previous && <span><ArrowLeft size={13} aria-hidden="true" /> passa na frente da {previous.orderCode}</span>}</p>
  </section>
}

// The whole OS at the top of the window: the OS it passes, what else changes time because of it and what goes past its
// delivery day.
export function PassingSummary({ queues, effects, loading, failed }) {
  const passed = queues.flatMap((queue) => queue.passed), codes = codesOf(passed)
  const direct = new Set(passed.map((item) => `${item.orderCode}|${item.stageCode}|machine:${item.blocks[0].resourceId}`))
  const others = (effects?.moves || []).filter((move) => !direct.has(`${move.orderCode}|${move.stageCode}|${move.resourceKey}`))
  const day = localDay(Date.now())
  return <section className="planning-passing" aria-label="OS emergencial">
    <Siren size={20} aria-hidden="true" />
    <div>
      <p role="status">{codes.length ? <><strong>OS emergencial: passa na frente de {codes.length === 1 ? '1 OS' : `${codes.length} OS`}.</strong> {listText(codes)} {codes.length === 1 ? 'vai' : 'vão'} para depois dela. As setas em cada etapa mudam a ordem.</> : <><strong>OS emergencial.</strong> Nesta ordem, nenhuma outra OS muda de horário.</>}</p>
      {loading && !effects && codes.length > 0 && <p className="planning-passing-note">Calculando os novos horários das outras OS...</p>}
      {failed && <p className="planning-warning"><AlertTriangle size={14} aria-hidden="true" /> Não foi possível calcular os novos horários das outras OS.</p>}
      {others.length > 0 && <><p className="planning-passing-note">Com isso, também {others.length === 1 ? 'muda' : 'mudam'} de horário:</p><ul>{others.map((move) => <li key={`${move.orderCode}|${move.stageCode}|${move.resourceKey}`}><strong>{move.orderCode}</strong> · {upper(move.stageName)} · {upper(move.resourceName)}: {move.from.length > 0 && <s>{piecesText(move.from, day)}</s>} <b>{piecesText(move.to, day)}</b></li>)}</ul></>}
      {effects?.late.length > 0 && <p className="planning-warning planning-warning--clash"><AlertTriangle size={14} aria-hidden="true" /> <span><strong>Passa do prazo de entrega:</strong> {effects.late.map((item) => `${item.orderCode} (prazo ${item.deadline.split('-').reverse().slice(0, 2).join('/')}, termina em ${shortDay(item.end)} às ${clockTime(item.end)})`).join(', ')}.</span></p>}
    </div>
  </section>
}
