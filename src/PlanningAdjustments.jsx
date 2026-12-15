import { useEffect, useState } from 'react'
import { CalendarDays, Plus, Trash2 } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { upper } from './displayCase.js'
import { addDays, causeText, clockTime, localDay } from '../server/planningRules.js'

// O planejamento que se ajusta sozinho (2026-12-03): the holidays of the factory, what the plan moved by itself and the
// question a plan asks when it uses a holiday nobody answered.
const dayMonth = (date) => date.split('-').reverse().slice(0, 2).join('/')
const moment = (value) => { const time = typeof value === 'number' ? value : Date.parse(value); return `${dayMonth(localDay(time))} ${clockTime(time)}` }
const weekday = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long' })

// The days some pieces of the plan use.
export function touchedDays(pieces) {
  const days = new Set()
  for (const piece of pieces) for (let day = localDay(piece.start), last = localDay(piece.end - 1); day <= last; day = addDays(day, 1)) days.add(day)
  return days
}
// "Movido automaticamente de 02/12 14:00 para 03/12 07:30, porque a etapa Freza da OS-2026-0001 atrasou."
export function movedText(block) {
  const from = block.plan?.part ? null : block.plan?.pieces?.[0]?.start
  return `Movido automaticamente${from ? ` de ${moment(from)} para ${moment(block.start)}` : ''}${block.plan?.cause ? `, porque ${causeText(block.plan.cause)}` : ''}.`
}

async function answer(date, work, { setBusy, setError, onAnswered }) {
  setBusy(date); setError('')
  try { onAnswered((await payableRequest(`/planning/holidays/${date}`, 'PUT', { work })).items) } catch (caught) { setError(caught.message) } finally { setBusy('') }
}

// Inside Planejar OS and the block window: one question per holiday without an answer that the plan uses; a day answered
// "não vai trabalhar" only warns.
export function HolidayQuestions({ holidays, days, locked = false, onAnswered }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  const used = holidays.filter((item) => days.has(item.date) && item.work !== true)
  return <>{used.map((item) => item.work == null
    ? <div key={item.date} className="planning-holiday" role="group" aria-label={`Feriado de ${dayMonth(item.date)}`}><CalendarDays size={16} aria-hidden="true" /><p><strong>{dayMonth(item.date)} é feriado ({item.name}).</strong> A fábrica vai trabalhar nesse dia?</p>
      <span><button className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={() => answer(item.date, true, { setBusy, setError, onAnswered })}>Sim</button><button className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={() => answer(item.date, false, { setBusy, setError, onAnswered })}>Não, pular o dia</button></span></div>
    : <p key={item.date} className="planning-warning" role="status"><CalendarDays size={14} aria-hidden="true" /> {dayMonth(item.date)} é feriado ({item.name}) e a fábrica não vai trabalhar. {locked ? 'Com o cadeado, o bloco fica nesse dia.' : 'O sistema leva o bloco para o próximo dia de trabalho.'} Para mudar, use o botão Feriados.</p>)}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}</>
}

// The next holidays on working days, with the answer of each one; the company adds its own.
export function HolidaysModal({ items: initial, today, onChanged, onClose }) {
  const [items, setItems] = useState(initial), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const [date, setDate] = useState(''), [name, setName] = useState('')
  const changed = (list) => { setItems(list); onChanged(list) }
  async function add(event) {
    event.preventDefault()
    setBusy('new'); setError('')
    try { changed((await payableRequest('/planning/holidays', 'POST', { date, name })).items); setDate(''); setName('') } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  async function remove(item) {
    if (!window.confirm(`Tirar ${dayMonth(item.date)} (${item.name}) da lista de feriados?`)) return
    setBusy(item.date); setError('')
    try { changed((await payableRequest(`/planning/holidays/${item.date}`, 'DELETE')).items) } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  return <PayableModal title="Feriados" className="planning-modal planning-modal--holidays" busy={Boolean(busy)} onClose={onClose} footer={<button className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={onClose}>Fechar</button>}>
    <p className="planning-muted">A resposta vale para a fábrica inteira e pode ser trocada. Sem resposta, o ajuste automático pula o dia e avisa no sininho.</p>
    <ul className="planning-holiday-list">{items.map((item) => <li key={item.date}>
      <div><strong>{dayMonth(item.date)}/{item.date.slice(0, 4)} · {item.name}</strong><small>{weekday(item.date)}{item.work == null ? ' · sem resposta' : item.by ? ` · respondido por ${upper(item.by)}` : ''}</small></div>
      <div className="planning-holiday-choice" role="group" aria-label={`${item.name}: a fábrica vai trabalhar?`}>{[[true, 'Vai trabalhar'], [false, 'Não vai']].map(([value, label]) => <button key={label} type="button" aria-pressed={item.work === value} disabled={Boolean(busy)} onClick={() => answer(item.date, item.work === value ? null : value, { setBusy, setError, onAnswered: changed })}>{label}</button>)}</div>
      {item.national ? <span className="planning-holiday-space" /> : <button type="button" className="payable-icon" aria-label={`Tirar ${item.name} da lista`} title="Tirar da lista" disabled={Boolean(busy)} onClick={() => remove(item)}><Trash2 size={16} /></button>}
    </li>)}</ul>
    <form className="planning-form planning-holiday-new" onSubmit={add}><fieldset disabled={Boolean(busy)}><div className="planning-form-row"><label>Dia<input type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} required /></label><label>Nome do feriado<input value={name} maxLength={60} placeholder="Ex.: Feriado municipal" onChange={(event) => setName(event.target.value)} required /></label><button className="admin-tool-button" type="submit"><Plus size={16} aria-hidden="true" />Incluir</button></div></fieldset></form>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// What the plan moved by itself, the newest first.
export function MovesModal({ onClose }) {
  const [items, setItems] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const read = () => payableRequest('/planning/moves').then((result) => { if (active) { setItems(result.items); setError('') } }).catch((caught) => { if (active) setError(caught.message) })
    read()
    const stop = pollWhileVisible(read, 30000)
    return () => { active = false; stop() }
  }, [])
  return <PayableModal title="Ajustes automáticos" className="planning-modal planning-modal--moves" onClose={onClose} footer={<button className="admin-tool-button" type="button" onClick={onClose}>Fechar</button>}>
    <p className="planning-muted">O que o sistema moveu automaticamente no planejamento, do mais novo para o mais antigo. Para um bloco não ser movido, abra o bloco e marque o cadeado.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {items == null ? !error && <p className="planning-muted">Carregando...</p> : items.length ? <ul className="planning-move-list">{items.map((item) => <li key={item.id}>
      <div><strong>{item.orderCode} · {upper(item.stageName)}</strong><small>{upper(item.resourceName)}</small></div>
      <div><span>{moment(item.from)} → <strong>{moment(item.to)}</strong></span><small>{item.cause?.kind === 'back' ? 'Voltou ao horário definido no plano.' : `Porque ${causeText(item.cause)}.`}</small></div>
      <time dateTime={item.at}>{moment(item.at)}</time>
    </li>)}</ul> : <p className="planning-muted">Nenhum ajuste até agora.</p>}
  </PayableModal>
}
