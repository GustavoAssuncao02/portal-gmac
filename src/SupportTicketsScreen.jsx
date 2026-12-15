import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSavedState } from './savedListState.js'
import { Bell, BellRing, Check, CircleCheck, CircleDot, Clock3, Copy, Download, Eye, FilterX, Hourglass, Inbox, Info, Lock, Mail, MessageCircle, Paperclip, RotateCcw, Search, Send } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import { PayableModal, FilePicker, FilePreview, previewable } from './PayableModal.jsx'
import { payableRequest, uploadFiles, downloadFile } from './payablesApi.js'
import { SortableRows, SortHeader } from './RegistryList.jsx'
import { latestOnly, pollWhileVisible } from './polling.js'
import { COMMENT_MAX, DESCRIPTION_MAX, TITLE_MAX, bahiaDate, daysLabel, ticketDays, bahiaMonth, monthRange, moduleLabel, moduleTitle, statusLabel, submoduleLabel, submodulesOf, ticketModules, ticketUrgencies, urgencyLabel } from '../server/ticketRules.js'
import './payables.css'
import './supportTickets.css'

// Images and PDFs open inside the portal (the eye); a file sent without its type is recognized by the extension.
const typesByExtension = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }
const withType = (file) => file.contentType && file.contentType !== 'application/octet-stream' ? file : { ...file, contentType: typesByExtension[file.name.split('.').pop().toLowerCase()] || file.contentType }

const dateOf = (at) => new Date(at).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })
const timeOf = (at) => new Date(at).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' })
const dateTime = (at) => `${dateOf(at)} às ${timeOf(at)}`
const plain = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const percent = (value) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const ticketCount = (count) => `${count} ${count === 1 ? 'ticket' : 'tickets'}`
const urgencyRank = { low: 1, medium: 2, high: 3 }
const urgencyHints = {
  low: 'Baixo: há como contornar o problema e o trabalho continua.',
  medium: 'Médio: atrapalha uma tarefa importante, mas não para a empresa.',
  high: 'Alto: impede o trabalho ou afeta dinheiro, produção ou clientes.',
}
const monthShort = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace('.', '').replace(' de ', '/')
const monthLong = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shiftMonth = (month, count) => { const [year, number] = month.split('-').map(Number), total = year * 12 + number - 1 + count; return `${Math.floor(total / 12)}-${String(total % 12 + 1).padStart(2, '0')}` }
const noFilters = { search: '', status: 'all', urgency: '', module: '', submodule: '', author: '', from: '', to: '', mine: false, following: false }
const filesWord = (count) => `${count} ${count === 1 ? 'anexo' : 'anexos'}`
const lockedNote = 'Os anexos abrem só para quem abriu o ticket e para os administradores.'

// The dot has the color of the urgency in the charts; the word carries the meaning.
export function UrgencyBadge({ value }) {
  return <span className={`ticket-urgency ticket-urgency--${value}`}><i className="ticket-urgency-dot" aria-hidden="true" />{urgencyLabel(value)}</span>
}
export function StatusBadge({ value }) {
  const Icon = value === 'closed' ? CircleCheck : CircleDot
  // The label in its own element: closing a ticket swaps the icon, and a page translated or changed by an extension of
  // the browser no longer has the bare text React expects next to it ("insertBefore" error).
  return <span className={`ticket-status ticket-status--${value}`}><Icon size={14} aria-hidden="true" /><span>{statusLabel(value)}</span></span>
}

// The form: urgency, the module of the problem (a strip of options), title, description and the evidence files.
function NewTicketForm({ onCreated }) {
  const id = useId()
  const empty = { urgency: '', module: '', submodule: '', title: '', description: '' }
  const [draft, setDraft] = useState(empty), [files, setFiles] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [created, setCreated] = useState('')
  const screens = submodulesOf(draft.module)
  async function submit(event) {
    event.preventDefault()
    if (!draft.urgency) return setError('Escolha o grau de urgência.')
    if (!draft.module) return setError('Escolha o módulo do sistema onde está o problema.')
    if (screens.length && !draft.submodule) return setError(`Escolha o sub-módulo de ${moduleLabel(draft.module)} onde está o problema.`)
    setBusy(true); setError(''); setCreated('')
    try {
      const fileIds = await uploadFiles('/support-tickets', files)
      const { item } = await payableRequest('/support-tickets', 'POST', { ...draft, fileIds })
      setDraft(empty); setFiles([]); setCreated(item.id)
      await onCreated(item)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <section className="ticket-form" aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`}>Abrir novo ticket</h2>
    <p className="ticket-guidance" role="note"><Info size={18} aria-hidden="true" /><span><strong>Como relatar o problema:</strong> conte o que você estava fazendo, o que esperava que acontecesse e o que aconteceu de fato (a mensagem de erro, a tela e o número da OS, oferta ou conta envolvida). Anexe prints ou vídeos da tela como evidência.</span></p>
    <form onSubmit={submit}><fieldset className="ticket-form-fields" disabled={busy}>
      <fieldset className="ticket-choice"><legend>Grau de urgência</legend>
        <div className="ticket-urgency-options">{ticketUrgencies.map(([key, label]) => <label key={key} className={`ticket-option ticket-urgency-option ticket-urgency--${key}`}><input type="radio" name={`${id}-urgency`} value={key} required checked={draft.urgency === key} onChange={() => setDraft({ ...draft, urgency: key })} /><i className="ticket-urgency-dot" aria-hidden="true" /><span>{label}</span></label>)}</div>
        <small className="payable-hint">{urgencyHints[draft.urgency] || 'Escolha o quanto o problema atrapalha o trabalho.'}</small>
      </fieldset>
      <fieldset className="ticket-choice"><legend>Módulo do sistema</legend>
        <div className="ticket-module-options">{ticketModules.map(([key, label]) => <label key={key} className="ticket-option ticket-module-option"><input type="radio" name={`${id}-module`} value={key} required checked={draft.module === key} onChange={() => setDraft({ ...draft, module: key, submodule: '' })} /><span>{label}</span></label>)}</div>
      </fieldset>
      {screens.length > 0 && <fieldset className="ticket-choice ticket-submodule"><legend>Sub-módulo de {moduleLabel(draft.module)}</legend><div className="ticket-submodule-body">
        <div className="ticket-module-options">{screens.map(([key, label]) => <label key={key} className="ticket-option ticket-module-option"><input type="radio" name={`${id}-submodule`} value={key} required checked={draft.submodule === key} onChange={() => setDraft({ ...draft, submodule: key })} /><span>{label}</span></label>)}</div>
        <small className="payable-hint">Escolha a tela de {moduleLabel(draft.module)} onde o problema aparece.</small>
      </div></fieldset>}
      <label className="ticket-field">Título<input aria-label="Título" required maxLength={TITLE_MAX} placeholder="Ex.: erro ao salvar a baixa de uma conta a pagar" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <label className="ticket-field">Descrição do problema<textarea aria-label="Descrição do problema" required rows={5} maxLength={DESCRIPTION_MAX} placeholder="O que você fazia, o que esperava e o que aconteceu." value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /><small className="ticket-counter">{draft.description.length}/{DESCRIPTION_MAX}</small></label>
      <div className="ticket-files"><FilePicker title="Anexos (evidências do problema)" files={files} setFiles={setFiles} disabled={busy} /><small className="payable-hint"><Lock size={12} aria-hidden="true" /> Os anexos abrem só para você e para os administradores.</small></div>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
      {created && <p className="ticket-created" role="status"><CircleCheck size={16} aria-hidden="true" />Ticket {created} aberto. Os desenvolvedores foram avisados.</p>}
      <div className="ticket-form-actions"><button className="admin-tool-button admin-tool-button--primary" type="submit"><Send size={16} aria-hidden="true" />{busy ? 'Enviando...' : 'Abrir ticket'}</button></div>
    </fieldset></form>
  </section>
}

const RADIUS = 84, CENTER = 90
function slicePath(start, end) {
  const point = (angle) => [CENTER + RADIUS * Math.sin(angle), CENTER - RADIUS * Math.cos(angle)]
  const [x1, y1] = point(start), [x2, y2] = point(end)
  return `M${CENTER},${CENTER} L${x1.toFixed(2)},${y1.toFixed(2)} A${RADIUS},${RADIUS} 0 ${end - start > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`
}

// A pie with its legend: every slice keeps its color whatever the filters, and the legend gives the counts and shares.
// Response times of the tickets on screen (with the filters). The first answer is the first developer comment or the
// closing, whichever came first (a reply of whoever opened it does not count); the solution is the closing.
const firstAnswerAt = (ticket) => {
  const times = [...(ticket.comments || []).filter((comment) => comment.byDeveloper !== false).map((comment) => comment.at), ...(ticket.history || []).filter((entry) => entry.type === 'closed').map((entry) => entry.at)].map(Date.parse).filter(Number.isFinite)
  return times.length ? Math.min(...times) : null
}
function durationLabel(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'dia' : 'dias'}${hours % 24 ? ` ${hours % 24} h` : ''}`
}
const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
const ticketsWord = (count, what) => `${count} ${count === 1 ? `ticket ${what}` : `tickets ${what}s`}`
function TicketStats({ tickets }) {
  const answered = tickets.map((ticket) => { const at = firstAnswerAt(ticket); return at == null ? null : at - Date.parse(ticket.createdAt) }).filter((value) => value != null && Number.isFinite(value))
  const solved = tickets.filter((ticket) => ticket.status === 'closed' && ticket.closedAt).map((ticket) => Date.parse(ticket.closedAt) - Date.parse(ticket.createdAt)).filter(Number.isFinite)
  const waiting = tickets.filter((ticket) => ticket.status === 'open' && firstAnswerAt(ticket) == null)
  const oldest = waiting.length ? Math.min(...waiting.map((ticket) => Date.parse(ticket.createdAt))) : null
  const open = tickets.filter((ticket) => ticket.status === 'open'), urgent = open.filter((ticket) => ticket.urgency === 'high').length
  const cards = [
    { key: 'open', icon: Inbox, label: 'Em aberto', value: String(open.length), note: open.length ? (urgent ? `${urgent} com urgência Alta.` : 'Nenhum com urgência Alta.') : 'Nenhum ticket aberto.', alert: urgent > 0 },
    { key: 'answer', icon: Clock3, label: 'Tempo médio da 1ª resposta', value: answered.length ? durationLabel(average(answered)) : '—', note: answered.length ? `em ${ticketsWord(answered.length, 'respondido')}` : 'Nenhum ticket respondido ainda.' },
    { key: 'solution', icon: CircleCheck, label: 'Tempo médio de solução', value: solved.length ? durationLabel(average(solved)) : '—', note: solved.length ? `em ${ticketsWord(solved.length, 'fechado')}` : 'Nenhum ticket fechado ainda.' },
    { key: 'waiting', icon: Hourglass, label: 'Sem resposta', value: String(waiting.length), note: waiting.length ? `O mais antigo espera há ${durationLabel(Date.now() - oldest)}.` : 'Todos os tickets abertos já foram respondidos.', alert: waiting.length > 0 },
  ]
  return <div className="ticket-stats" role="group" aria-label="Tempos de atendimento">{cards.map(({ key, icon: Icon, label, value, note, alert }) => <div key={key} className={`ticket-stat${alert ? ' ticket-stat--alert' : ''}`}>
    <span className="ticket-stat-icon" aria-hidden="true"><Icon size={19} /></span>
    <span className="ticket-stat-label">{label}</span>
    <strong>{value}</strong>
    <small>{note}</small>
  </div>)}</div>
}

function TicketPie({ title, description, rows }) {
  const [active, setActive] = useState(null)
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  let angle = 0
  const slices = rows.filter((row) => row.count > 0).map((row) => { const start = angle; angle += row.count / total * Math.PI * 2; return { ...row, start, end: angle, share: row.count / total * 100 } })
  const point = slices.find((slice) => slice.key === active)
  return <section className="ticket-chart">
    <h3>{title}</h3><p className="payable-muted">{description}</p>
    {!total ? <p className="payable-muted ticket-chart-empty">Nenhum ticket com estes filtros.</p> : <div className="ticket-pie-layout">
      <div className="ticket-pie-plot">
        <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={`${title}: ${slices.map((slice) => `${slice.label}, ${ticketCount(slice.count)} (${percent(slice.share)})`).join('; ')}`} onPointerLeave={() => setActive(null)}>
          {slices.length === 1 ? <circle className="ticket-pie-slice" cx={CENTER} cy={CENTER} r={RADIUS} style={{ fill: slices[0].color }} onPointerEnter={() => setActive(slices[0].key)} />
            : slices.map((slice) => <path key={slice.key} className={`ticket-pie-slice${active && active !== slice.key ? ' ticket-pie-slice--dim' : ''}`} d={slicePath(slice.start, slice.end)} style={{ fill: slice.color }} onPointerEnter={() => setActive(slice.key)} />)}
        </svg>
        {point && <div className="ticket-chart-tooltip" role="status"><strong>{point.label}</strong><span>{ticketCount(point.count)} · {percent(point.share)}</span>{point.detail && <small>{point.detail}</small>}</div>}
      </div>
      <ul className="ticket-chart-legend">{slices.map((slice) => <li key={slice.key} className={active === slice.key ? 'ticket-chart-legend--active' : ''} onPointerEnter={() => setActive(slice.key)} onPointerLeave={() => setActive(null)}>
        <i style={{ background: slice.color }} aria-hidden="true" /><span>{slice.label}{slice.detail && <small>{slice.detail}</small>}</span><b>{slice.count}</b><small>{percent(slice.share)}</small>
      </li>)}</ul>
    </div>}
  </section>
}

function integerTicks(max) {
  if (max <= 0) return [0, 1]
  const raw = max / 4, magnitude = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= raw))
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step)
}
function barPath(x, y, width, height) {
  const r = Math.min(4, width / 2, height)
  return `M${x},${y + height} V${y + r} Q${x},${y} ${x + r},${y} H${x + width - r} Q${x + width},${y} ${x + width},${y + r} V${y + height} Z`
}

// Tickets opened per month, from the first ticket (or the start of the period filter) to this month (or its end).
function TicketMonthly({ tickets, from, to }) {
  const box = useRef(null)
  const [width, setWidth] = useState(520), [active, setActive] = useState(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const rows = useMemo(() => {
    const opened = tickets.map((ticket) => bahiaMonth(ticket.createdAt))
    const current = bahiaMonth(new Date().toISOString())
    let first = from ? from.slice(0, 7) : opened.length ? opened.reduce((left, right) => left < right ? left : right) : current
    let last = to ? to.slice(0, 7) : current
    if (last < first) last = first
    if (!from && monthRange(first, last).length < 6) first = shiftMonth(last, -5)
    return monthRange(first, last).slice(-24).map((month) => ({ month, count: opened.filter((item) => item === month).length }))
  }, [tickets, from, to])
  const max = Math.max(0, ...rows.map((row) => row.count)), ticks = integerTicks(max), top = ticks.at(-1)
  const height = 220, left = 34, right = 8, upper = 12, lower = 28, plotWidth = width - left - right, plotHeight = height - upper - lower
  const band = plotWidth / rows.length, barWidth = Math.max(6, Math.min(40, band * 0.6))
  const y = (value) => upper + plotHeight - value / top * plotHeight
  const every = rows.length > 12 ? 2 : 1
  const point = rows.find((row) => row.month === active), pointIndex = rows.indexOf(point)
  return <section className="ticket-chart ticket-chart--wide">
    <h3>Tickets abertos por mês</h3><p className="payable-muted">Quantidade de tickets abertos em cada mês, com os filtros aplicados.</p>
    <div className="ticket-month-plot" ref={box}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`Tickets abertos por mês: ${rows.map((row) => `${monthLong(row.month)}, ${row.count}`).join('; ')}`} onPointerLeave={() => setActive(null)}>
        {ticks.map((tick) => <g key={tick}><line className="ticket-month-grid" x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} /><text className="ticket-month-axis" x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{tick}</text></g>)}
        {rows.map((row, index) => { const x = left + band * index + (band - barWidth) / 2; return <g key={row.month}>
          {row.count > 0 && <path className={`ticket-month-bar${active && active !== row.month ? ' ticket-month-bar--dim' : ''}`} d={barPath(x, y(row.count), barWidth, y(0) - y(row.count))} />}
          {index % every === (rows.length - 1) % every && <text className="ticket-month-axis" x={left + band * index + band / 2} y={height - 8} textAnchor="middle">{monthShort(row.month)}</text>}
          <rect className="ticket-month-hit" x={left + band * index} y={upper} width={band} height={plotHeight} onPointerEnter={() => setActive(row.month)} />
        </g> })}
        <line className="ticket-month-baseline" x1={left} x2={width - right} y1={y(0)} y2={y(0)} />
      </svg>
      {point && <div className="ticket-chart-tooltip ticket-month-tooltip" role="status" style={{ left: `${Math.min(Math.max(left + band * pointIndex + band / 2, 80), width - 80)}px`, top: `${Math.max(y(point.count) - 8, 0)}px` }}><strong>{monthLong(point.month)}</strong><span>{ticketCount(point.count)}</span></div>}
    </div>
    <table className="sr-only"><caption>Tickets abertos por mês</caption><thead><tr><th>Mês</th><th>Tickets</th></tr></thead><tbody>{rows.map((row) => <tr key={row.month}><td>{monthLong(row.month)}</td><td>{row.count}</td></tr>)}</tbody></table>
  </section>
}

// Each module keeps its color while the filters change: the colors follow how many tickets each module has in all, and
// past eight modules the smaller ones are grouped in "Demais módulos".
function moduleSlots(items) {
  const counts = new Map(), order = ticketModules.map(([key]) => key)
  for (const ticket of items) counts.set(ticket.module, (counts.get(ticket.module) || 0) + 1)
  const ranked = [...counts.keys()].sort((left, right) => counts.get(right) - counts.get(left) || order.indexOf(left) - order.indexOf(right))
  return new Map((ranked.length <= 8 ? ranked : ranked.slice(0, 7)).map((key, index) => [key, index + 1]))
}
function moduleRows(tickets, slots) {
  const counts = new Map()
  for (const ticket of tickets) counts.set(ticket.module, (counts.get(ticket.module) || 0) + 1)
  const own = [...slots].filter(([key]) => counts.has(key)).sort((left, right) => left[1] - right[1]).map(([key, slot]) => ({ key, label: moduleLabel(key), count: counts.get(key), color: `var(--ticket-slot-${slot})` }))
  const rest = [...counts.keys()].filter((key) => !slots.has(key))
  return rest.length ? [...own, { key: 'rest', label: 'Demais módulos', detail: rest.map(moduleLabel).join(', '), count: rest.reduce((sum, key) => sum + counts.get(key), 0), color: 'var(--ticket-other)' }] : own
}

const initialsOf = (name) => { const words = String(name || '').trim().split(/\s+/); return [words[0], words.length > 1 ? words.at(-1) : ''].map((word) => word?.[0] || '').join('').toUpperCase() }
function relativeTime(at, now) {
  const minutes = Math.floor((now - Date.parse(at)) / 60000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'há 1 dia' : `há ${days} dias`
}
const emailNote = (email, who, label = 'E-mail') => email?.sentAt ? `${label} enviado para ${who} em ${dateTime(email.sentAt)}.` : email?.failedAt || email?.skippedAt ? `${label} não enviado: ${email.reason}` : `Enviando ${label.toLowerCase()} para ${who}...`
// How the e-mails sent one by one (to whoever opened the ticket, to whoever follows it) went: shown to the developers.
function peopleEmailNote(list) {
  const sent = list.filter((entry) => entry.sentAt).map((entry) => entry.userName)
  const missed = list.filter((entry) => !entry.sentAt && (entry.failedAt || entry.skippedAt)).map((entry) => `${entry.userName} (${entry.reason})`)
  const waiting = list.filter((entry) => !entry.sentAt && !entry.failedAt && !entry.skippedAt).map((entry) => entry.userName)
  return ['Avisos por e-mail:', sent.length ? `e-mail enviado para ${sent.join(', ')}.` : '', missed.length ? `não enviado para ${missed.join(', ')}.` : '', waiting.length ? `enviando para ${waiting.join(', ')}...` : ''].filter(Boolean).join(' ')
}
const threadActions = { opened: 'abriu o ticket', closed: 'fechou o ticket', reopened: 'reabriu o ticket', reply: 'respondeu' }
const threadIcons = { opened: CircleDot, closed: CircleCheck, reopened: RotateCcw }

// The bell of a ticket: marked, its holder is told of what happens in the ticket (messages, closing and reopening, in the
// bell of the portal and by e-mail), like whoever opened it, who is always told and has no bell to mark.
function FollowButton({ ticket, compact = false, onChanged, onError }) {
  const [busy, setBusy] = useState(false)
  if (ticket.own) return compact ? <span className="ticket-follow ticket-follow--compact ticket-follow--own" title="Você abriu este ticket e já recebe os avisos dele"><BellRing size={16} aria-label="Você abriu este ticket e já recebe os avisos dele" /></span> : null
  async function toggle(event) {
    event.stopPropagation()
    setBusy(true)
    try { const { item } = await payableRequest(`/support-tickets/${ticket.id}/follow`, 'POST', { following: !ticket.following }); await onChanged(item) } catch (caught) { onError?.(caught.message) } finally { setBusy(false) }
  }
  const Icon = ticket.following ? BellRing : Bell, label = ticket.following ? 'Acompanhando' : 'Acompanhar'
  const hint = ticket.following ? 'Você recebe os avisos deste ticket. Clique para deixar de acompanhar.' : 'Acompanhar: receber os avisos do que acontecer neste ticket.'
  // The label in its own element: the icon changes on each click (see StatusBadge).
  return <button type="button" className={`ticket-follow${compact ? ' ticket-follow--compact' : ' admin-tool-button'}${ticket.following ? ' ticket-follow--on' : ''}`} aria-pressed={Boolean(ticket.following)} aria-label={compact ? `${label} o ticket ${ticket.id}` : undefined} title={hint} disabled={busy} onClick={toggle}><Icon size={16} aria-hidden="true" />{!compact && <span>{busy ? 'Salvando...' : label}</span>}</button>
}

// Files of the ticket: the eye opens images and PDFs inside the portal; a file sent in the conversation says by whom.
function TicketFileList({ ticket, files, onPreview, onError, className = '' }) {
  return <ul className={`ticket-detail-files ${className}`}>{files.map((file) => <li key={file.id}><Paperclip size={14} aria-hidden="true" /><span>{file.name}{file.sentBy && <small>Enviado na conversa por {file.sentBy} em {dateTime(file.sentAt)}</small>}</span>{previewable(withType(file)) && <button type="button" className="payable-icon" title="Visualizar" aria-label={`Visualizar ${file.name}`} onClick={() => onPreview(withType(file))}><Eye size={15} /></button>}<button type="button" className="payable-icon" title="Baixar" aria-label={`Baixar ${file.name}`} onClick={() => downloadFile(`/api/support-tickets/${ticket.id}/files/${file.id}`, file.name).catch((caught) => onError(caught.message))}><Download size={15} /></button></li>)}</ul>
}

// The conversation of a ticket, oldest first and going down like a thread: its opening, the messages (with the files
// sent in them) and each time it was closed (with the answer) or reopened.
function TicketThread({ ticket, viewer, onPreview, onError }) {
  const now = Date.now()
  const entries = [
    { key: 'opened', kind: 'opened', at: ticket.createdAt, userName: ticket.createdByName },
    // A comment is a developer's (all the old ones are); whoever opened the ticket answers with a reply, and anybody else
    // comments in the same way (2026-11-23).
    ...(ticket.comments || []).map((comment) => ({ ...comment, key: comment.id, kind: comment.byDeveloper === false ? 'reply' : 'comment', byAuthor: String(comment.userId) === String(ticket.createdBy) })),
    ...(ticket.history || []).filter((entry) => entry.type !== 'opened').map((entry, index) => ({ key: `history-${index}`, kind: entry.type, at: entry.at, userName: entry.userName, text: entry.note, personEmails: entry.emails })),
  ].sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  return <ol className="ticket-thread">{entries.map((entry) => {
    const Icon = threadIcons[entry.kind], message = entry.kind === 'comment' || entry.kind === 'reply'
    const action = message && !entry.text && entry.attachmentCount ? `enviou ${filesWord(entry.attachmentCount)}` : entry.kind === 'reply' && !entry.byAuthor ? 'comentou' : threadActions[entry.kind]
    return <li key={entry.key} className={`ticket-thread-item ticket-thread-item--${entry.kind}${entry.kind === 'reply' ? ' ticket-thread-item--comment' : ''}`}>
      <span className="ticket-thread-avatar" aria-hidden="true">{Icon ? <Icon size={16} /> : initialsOf(entry.userName)}</span>
      <div className="ticket-thread-body">
        <header><strong>{entry.userName}</strong>{entry.kind === 'comment' && <span className="ticket-dev-badge">Desenvolvedor</span>}{action && <span>{action}</span>}<time dateTime={entry.at} title={dateTime(entry.at)}>· {relativeTime(entry.at, now)}</time></header>
        {entry.kind === 'closed' && entry.text && <small className="ticket-thread-label">Resposta do desenvolvedor</small>}
        {entry.text && <p className="ticket-detail-text">{entry.text}</p>}
        {message && entry.attachments?.length > 0 && <TicketFileList ticket={ticket} files={entry.attachments} onPreview={onPreview} onError={onError} className="ticket-thread-files" />}
        {message && entry.attachmentsLocked && <p className="ticket-locked ticket-thread-files"><Lock size={14} aria-hidden="true" /><span>{filesWord(entry.attachmentCount)}. {lockedNote}</span></p>}
        {viewer.developer && message && <small className="ticket-thread-email"><Mail size={12} aria-hidden="true" /><span>{entry.kind === 'reply' ? emailNote(entry.email, 'os desenvolvedores') : emailNote(entry.email, ticket.createdByName)}</span></small>}
        {viewer.developer && entry.personEmails?.length > 0 && <small className="ticket-thread-email"><BellRing size={12} aria-hidden="true" /><span>{peopleEmailNote(entry.personEmails)}</span></small>}
      </div>
    </li>
  })}</ol>
}

// Ticket › Exportar (developers): the ticket in a light file to hand over (a .json, or a .zip with its attachments), and
// "Copiar JSON" for a ticket without attachments, to paste it straight into a message.
function TicketExport({ ticket, hasFiles, onError }) {
  const [state, setState] = useState('')
  async function run(kind) {
    setState(kind); onError('')
    try {
      if (kind === 'download') await downloadFile(`/api/support-tickets/${ticket.id}/export`, `${ticket.id}.${hasFiles ? 'zip' : 'json'}`)
      else {
        const text = JSON.stringify(await payableRequest(`/support-tickets/${ticket.id}/export?format=json`), null, 2)
        await copyText(text)
        setState('copied'); window.setTimeout(() => setState((current) => current === 'copied' ? '' : current), 2500)
        return
      }
    } catch (caught) { onError(caught.message || 'Não foi possível exportar o ticket.') }
    setState('')
  }
  return <div className="ticket-export">
    {!hasFiles && <button type="button" className="admin-tool-button ticket-export-button" disabled={Boolean(state && state !== 'copied')} onClick={() => run('copy')}>{state === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{state === 'copied' ? 'Copiado' : 'Copiar JSON'}</button>}
    <button type="button" className="admin-tool-button ticket-export-button" disabled={Boolean(state && state !== 'copied')} title={hasFiles ? 'Baixa um .zip com o ticket (JSON) e os anexos' : 'Baixa o ticket em JSON'} onClick={() => run('download')}><Download size={15} aria-hidden="true" />{state === 'download' ? 'Exportando...' : hasFiles ? 'Exportar (.zip)' : 'Exportar (.json)'}</button>
  </div>
}
// The clipboard of the browser (HTTPS or localhost); elsewhere a hidden text field copied the old way.
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text)
  const field = document.createElement('textarea')
  field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0'
  document.body.appendChild(field); field.select()
  const done = document.execCommand('copy'); field.remove()
  if (!done) throw new Error('Não foi possível copiar. Use Exportar.')
}

function TicketDetail({ ticket, viewer, onClose, onChanged }) {
  const [note, setNote] = useState(''), [files, setFiles] = useState([]), [busy, setBusy] = useState(''), [error, setError] = useState(''), [preview, setPreview] = useState(null)
  const closing = ticket.status === 'open'
  // A message (comment or reply) may carry new files; closing and reopening keep the files chosen for the next message.
  async function send(kind) {
    setBusy(kind); setError('')
    try {
      const message = kind === 'comment' || kind === 'reply'
      const fileIds = message ? await uploadFiles('/support-tickets', files) : []
      const { item } = message ? await payableRequest(`/support-tickets/${ticket.id}/comments`, 'POST', { text: note, fileIds }) : await payableRequest(`/support-tickets/${ticket.id}/status`, 'POST', { status: closing ? 'closed' : 'open', note })
      setNote(''); if (message) setFiles([])
      await onChanged(item)
    } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  const days = ticketDays(ticket)
  const conversationFiles = (ticket.comments || []).flatMap((comment) => (comment.attachments || []).map((file) => ({ ...file, sentBy: comment.userName, sentAt: comment.at })))
  const allFiles = [...ticket.attachments, ...conversationFiles]
  const followers = (ticket.followers || []).filter((entry) => String(entry.userId) !== String(viewer.id)).map((entry) => entry.userName)
  const filePicker = <div className="ticket-files ticket-message-files"><FilePicker title="Anexos (opcional)" files={files} setFiles={setFiles} disabled={Boolean(busy)} /><small className="payable-hint"><Lock size={12} aria-hidden="true" /> {lockedNote}</small></div>
  const canSend = Boolean(note.trim()) || files.length > 0
  return <PayableModal title={`${ticket.id} · ${ticket.title}`} wide busy={Boolean(busy)} onClose={onClose} className="ticket-detail-modal" actions={viewer.developer ? <TicketExport ticket={ticket} hasFiles={allFiles.length > 0} onError={setError} /> : null} footer={<button className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={onClose}>Fechar janela</button>}>
    <div className="ticket-follow-bar">
      {ticket.own ? <p className="ticket-follow-own"><BellRing size={16} aria-hidden="true" /><span>Você abriu este ticket e recebe os avisos do que acontecer nele.</span></p>
        : <><FollowButton ticket={ticket} onChanged={onChanged} onError={setError} /><small className="payable-hint">{ticket.following ? 'Você recebe no sino e por e-mail as novidades deste ticket: mensagens, fechamento e reabertura.' : 'Marque o sininho para receber no sino e por e-mail as novidades deste ticket: mensagens, fechamento e reabertura.'}</small></>}
      {followers.length > 0 && <small className="ticket-followers"><Bell size={12} aria-hidden="true" /><span>{ticket.following ? 'Também acompanham' : 'Acompanham'}: {followers.join(', ')}</span></small>}
    </div>
    <dl className="ticket-detail-meta">
      <div><dt>Status</dt><dd><StatusBadge value={ticket.status} /></dd></div>
      <div><dt>Urgência</dt><dd><UrgencyBadge value={ticket.urgency} /></dd></div>
      <div><dt>Módulo</dt><dd>{moduleTitle(ticket.module, ticket.submodule)}</dd></div>
      <div><dt>Aberto por</dt><dd>{ticket.createdByName}</dd></div>
      <div><dt>Aberto em</dt><dd>{dateTime(ticket.createdAt)}</dd></div>
      <div><dt>{closing ? 'Aberto há' : 'Ficou aberto'}</dt><dd><span className={`ticket-age${closing ? '' : ' ticket-age--closed'}`}><Clock3 size={14} aria-hidden="true" />{daysLabel(days)}</span></dd></div>
    </dl>
    <section className="ticket-detail-block"><h3>Descrição do problema</h3><p className="ticket-detail-text">{ticket.description}</p></section>
    <section className="ticket-detail-block"><h3>Anexos</h3>
      {allFiles.length > 0 && <TicketFileList ticket={ticket} files={allFiles} onPreview={setPreview} onError={setError} />}
      {ticket.lockedCount > 0 && <p className="ticket-locked"><Lock size={15} aria-hidden="true" /><span>{filesWord(ticket.lockedCount)}{allFiles.length ? ' restritos' : ''}. {lockedNote}</span></p>}
      {!allFiles.length && !ticket.lockedCount && <p className="payable-muted">Sem anexos.</p>}
    </section>
    <section className="ticket-detail-block"><h3>Acompanhamento</h3><TicketThread ticket={ticket} viewer={viewer} onPreview={setPreview} onError={setError} /></section>
    {viewer.developer ? <section className="ticket-detail-block ticket-developer"><h3>Responder como desenvolvedor</h3>
      <label className="ticket-field">Mensagem<textarea aria-label="Mensagem do desenvolvedor" rows={3} maxLength={COMMENT_MAX} disabled={Boolean(busy)} placeholder={closing ? 'Ex.: a correção entra na próxima atualização.' : 'Comentário ou motivo da reabertura (opcional).'} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      {filePicker}
      <small className="payable-hint">{ticket.own ? 'O comentário fica no ticket para todos verem.' : `Comentar avisa ${ticket.createdByName} no sistema e por e-mail.`}{followers.length || ticket.following ? ' Quem acompanha o ticket também é avisado.' : ''} {closing ? 'Para fechar, escreva como o problema foi resolvido.' : 'Comentar não reabre o ticket; para reabrir, a mensagem é opcional.'}</small>
      <div className="ticket-form-actions">
        <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={Boolean(busy) || !canSend} onClick={() => send('comment')}><MessageCircle size={16} aria-hidden="true" /><span>{busy === 'comment' ? 'Enviando...' : 'Comentar'}</span></button>
        <button className="admin-tool-button" type="button" disabled={Boolean(busy) || (closing && !note.trim())} onClick={() => send('status')}>{closing ? <CircleCheck size={16} aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}<span>{busy === 'status' ? 'Salvando...' : closing ? 'Fechar ticket' : 'Reabrir ticket'}</span></button>
      </div>
      <p className="payable-muted ticket-email-status"><Send size={13} aria-hidden="true" />{emailNote(ticket.email, 'os desenvolvedores', 'E-mail de abertura')}</p>
    </section> : <section className="ticket-detail-block ticket-developer ticket-reply"><h3>{ticket.own ? 'Responder' : 'Comentar'}</h3>
      {/* Whoever opened the ticket replies; anybody else comments (2026-11-23), also on a closed ticket. */}
      <label className="ticket-field">{ticket.own ? 'Sua resposta' : 'Seu comentário'}<textarea aria-label={ticket.own ? 'Sua resposta' : 'Seu comentário'} rows={3} maxLength={COMMENT_MAX} disabled={Boolean(busy)} placeholder={!ticket.own ? 'Ex.: o mesmo ocorre comigo, na tela de...' : closing ? 'Ex.: o problema foi resolvido, obrigado.' : 'Ex.: o problema voltou a acontecer.'} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      {filePicker}
      <small className="payable-hint">{ticket.own
        ? closing ? 'Os desenvolvedores recebem um aviso no sistema e por e-mail. Quem fecha o ticket são eles, quando o problema estiver resolvido.' : 'Este ticket está fechado, mas você ainda pode responder e enviar anexos. Os desenvolvedores recebem um aviso no sistema e por e-mail e, se for preciso, reabrem o ticket.'
        : `Os desenvolvedores e ${ticket.createdByName}, que abriu o ticket, recebem um aviso no sistema e por e-mail.${closing ? '' : ' O ticket está fechado; se for preciso, os desenvolvedores o reabrem.'}${ticket.following ? '' : ' Para receber as respostas, marque o sininho no alto.'}`}</small>
      <div className="ticket-form-actions"><button className="admin-tool-button admin-tool-button--primary" type="button" disabled={Boolean(busy) || !canSend} onClick={() => send('reply')}>{ticket.own ? <Send size={16} aria-hidden="true" /> : <MessageCircle size={16} aria-hidden="true" />}<span>{busy === 'reply' ? 'Enviando...' : ticket.own ? 'Responder' : 'Comentar'}</span></button></div>
    </section>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {preview && <FilePreview url={`/api/support-tickets/${ticket.id}/files/${preview.id}`} file={preview} onClose={() => setPreview(null)} />}
  </PayableModal>
}

const columns = [
  { key: 'id', label: 'Ticket', value: (row) => row.id },
  { key: 'title', label: 'Título', value: (row) => row.title },
  { key: 'module', label: 'Módulo', value: (row) => moduleTitle(row.module, row.submodule) },
  { key: 'urgency', label: 'Urgência', value: (row) => urgencyRank[row.urgency], numeric: true },
  { key: 'status', label: 'Status', value: (row) => statusLabel(row.status) },
  { key: 'createdAt', label: 'Aberto em', value: (row) => Date.parse(row.createdAt), numeric: true },
  { key: 'age', label: 'Tempo aberto', value: (row) => ticketDays(row), numeric: true },
  { key: 'author', label: 'Aberto por', value: (row) => row.createdByName },
  { key: 'files', label: 'Anexos', value: (row) => row.attachmentCount, numeric: true },
  { key: 'follow', label: 'Avisos', value: (row) => row.own ? 2 : row.following ? 1 : 0, numeric: true },
]

// Tickets de suporte: anyone of the portal opens a ticket for the developers; every ticket is listed below the form, with
// filters and charts that follow them. Only the developers close and reopen tickets.
export default function SupportTicketsScreen(props) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [filters, setFilters] = useSavedState('tickets', 'filters', noFilters), [openId, setOpenId] = useState(null)
  const reader = useMemo(() => latestOnly(() => payableRequest('/support-tickets')), [])
  const load = () => reader((result) => { setData(result); setError('') })
  // A ticket changed here (the bell) shows at once; the reload that follows brings the rest.
  const apply = async (item) => {
    if (item) setData((current) => current && { ...current, items: current.items.map((ticket) => ticket.id === item.id ? item : ticket) })
    await load().catch(() => {})
  }
  useEffect(() => {
    // Opened from a notification: the ticket comes up.
    const wanted = sessionStorage.getItem('gmac-ticket-open')
    if (wanted) { setOpenId(wanted); sessionStorage.removeItem('gmac-ticket-open') }
    load().catch((caught) => setError(caught.message))
    const open = (event) => { sessionStorage.removeItem('gmac-ticket-open'); setOpenId(event.detail); load().catch(() => {}) }
    window.addEventListener('gmac-ticket-open', open)
    const stop = pollWhileVisible(() => load().catch(() => {}), 30000, ['data'])
    return () => { window.removeEventListener('gmac-ticket-open', open); stop() }
  }, [])
  const items = data?.items || [], viewer = data?.viewer || {}
  const set = (field, value) => setFilters((current) => ({ ...current, [field]: value }))
  const term = plain(filters.search.trim())
  const matches = (ticket, skipStatus = false) => (skipStatus || filters.status === 'all' || ticket.status === filters.status)
    && (!filters.urgency || ticket.urgency === filters.urgency) && (!filters.module || ticket.module === filters.module) && (!filters.submodule || ticket.submodule === filters.submodule)
    && (!filters.author || String(ticket.createdBy) === filters.author) && (!filters.mine || ticket.own) && (!filters.following || ticket.following)
    && (!filters.from || bahiaDate(ticket.createdAt) >= filters.from) && (!filters.to || bahiaDate(ticket.createdAt) <= filters.to)
    && (!term || plain(`${ticket.id} ${ticket.title} ${ticket.description} ${ticket.createdByName} ${moduleTitle(ticket.module, ticket.submodule)}`).includes(term))
  const visible = items.filter((ticket) => matches(ticket))
  const statusCounts = { all: 0, open: 0, closed: 0 }
  for (const ticket of items) if (matches(ticket, true)) { statusCounts.all += 1; statusCounts[ticket.status] += 1 }
  const authors = [...new Map(items.map((ticket) => [String(ticket.createdBy), ticket.createdByName])).entries()].sort((left, right) => left[1].localeCompare(right[1], 'pt-BR'))
  const filtering = JSON.stringify(filters) !== JSON.stringify(noFilters)
  const slots = useMemo(() => moduleSlots(items), [items])
  const urgencyRows = ticketUrgencies.map(([key, label]) => ({ key, label, count: visible.filter((ticket) => ticket.urgency === key).length, color: `var(--ticket-urgency-${key})` }))
  const detail = openId && items.find((ticket) => ticket.id === openId)
  return <AdminWorkspace {...props} title="Tickets de suporte">
    <div className="ticket-screen">
      <NewTicketForm onCreated={async (item) => { await load().catch(() => {}); setFilters(noFilters); return item }} />
      <section className="ticket-list" aria-labelledby="ticket-list-heading">
        <div className="ticket-list-heading"><h2 id="ticket-list-heading">Tickets</h2>{data && <span className="payable-muted">{visible.length === items.length ? ticketCount(items.length) : `${visible.length} de ${ticketCount(items.length)}`}</span>}</div>
        {error && <p className="admin-tool-error" role="alert">{error}<button className="admin-tool-button" type="button" onClick={() => load().catch((caught) => setError(caught.message))}>Tentar novamente</button></p>}
        {!data ? !error && <p>Carregando...</p> : <>
          <div className="payable-status-filters ticket-status-filters" role="group" aria-label="Filtrar por status">{[['all', 'Todos'], ['open', 'Abertos'], ['closed', 'Fechados']].map(([key, label]) => <button key={key} className="admin-tool-button" type="button" aria-pressed={filters.status === key} onClick={() => set('status', key)}>{label}<span>{statusCounts[key]}</span></button>)}</div>
          <div className="ticket-filters">
            <label className="payable-search ticket-search"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Buscar tickets" placeholder="Número, título, descrição ou quem abriu" value={filters.search} onChange={(event) => set('search', event.target.value)} /></label>
            <label>Urgência<select aria-label="Filtrar por urgência" value={filters.urgency} onChange={(event) => set('urgency', event.target.value)}><option value="">Todas</option>{ticketUrgencies.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label>Módulo<select aria-label="Filtrar por módulo" value={filters.module} onChange={(event) => setFilters((current) => ({ ...current, module: event.target.value, submodule: '' }))}><option value="">Todos</option>{ticketModules.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            {submodulesOf(filters.module).length > 0 && <label>Sub-módulo<select aria-label="Filtrar por sub-módulo" value={filters.submodule} onChange={(event) => set('submodule', event.target.value)}><option value="">Todos</option>{submodulesOf(filters.module).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
            <label>Aberto por<select aria-label="Filtrar por quem abriu" value={filters.author} onChange={(event) => set('author', event.target.value)}><option value="">Todos</option>{authors.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
            <label>De<input type="date" aria-label="Aberto a partir de" max={filters.to || undefined} value={filters.from} onChange={(event) => set('from', event.target.value)} /></label>
            <label>Até<input type="date" aria-label="Aberto até" min={filters.from || undefined} value={filters.to} onChange={(event) => set('to', event.target.value)} /></label>
            <label className="ticket-mine"><input type="checkbox" checked={filters.mine} onChange={(event) => set('mine', event.target.checked)} />Meus tickets</label>
            <label className="ticket-mine"><input type="checkbox" checked={filters.following} onChange={(event) => set('following', event.target.checked)} />Acompanhando</label>
            <button className="admin-tool-button" type="button" disabled={!filtering} onClick={() => setFilters(noFilters)}><FilterX size={16} aria-hidden="true" />Limpar filtros</button>
          </div>
          <div className="ticket-charts">
            <TicketStats tickets={visible} />
            <TicketPie title="Módulos com mais problemas" description="Tickets por módulo do sistema, com os filtros aplicados." rows={moduleRows(visible, slots)} />
            <TicketPie title="Tickets por urgência" description="Quantos tickets de cada grau de urgência, com os filtros aplicados." rows={urgencyRows} />
            <TicketMonthly tickets={visible} from={filters.from} to={filters.to} />
          </div>
          <SortableRows rows={visible} columns={columns}>{(sorted) => <div className="ticket-table-scroll"><table className="ticket-table">
            <thead><tr>{sorted.columns.map((column) => <SortHeader key={column.key} column={column} list={sorted} />)}</tr></thead>
            <tbody>{sorted.rows.map((ticket) => <tr key={ticket.id} onClick={() => setOpenId(ticket.id)}>
              <td data-label="Ticket"><button className="ticket-open-button" type="button" onClick={(event) => { event.stopPropagation(); setOpenId(ticket.id) }}>{ticket.id}</button></td>
              <td data-label="Título" className="ticket-title-cell">{ticket.title}{ticket.comments?.length > 0 && <small className="ticket-comment-count" title={`${ticket.comments.length} ${ticket.comments.length === 1 ? 'mensagem' : 'mensagens'} na conversa`}><MessageCircle size={12} aria-hidden="true" />{ticket.comments.length}</small>}</td>
              <td data-label="Módulo"><span className="ticket-module-cell">{moduleLabel(ticket.module)}{ticket.submodule && <small>{submoduleLabel(ticket.module, ticket.submodule)}</small>}</span></td>
              <td data-label="Urgência"><UrgencyBadge value={ticket.urgency} /></td>
              <td data-label="Status"><StatusBadge value={ticket.status} /></td>
              <td data-label="Aberto em"><span className="ticket-when">{dateOf(ticket.createdAt)}<small>{timeOf(ticket.createdAt)}</small></span></td>
              <td data-label="Tempo aberto"><span className={`ticket-age${ticket.status === 'closed' ? ' ticket-age--closed' : ''}`}><Clock3 size={13} aria-hidden="true" />{daysLabel(ticketDays(ticket))}{ticket.status === 'closed' && <small>até fechar</small>}</span></td>
              <td data-label="Aberto por">{ticket.createdByName}</td>
              <td data-label="Anexos">{ticket.attachmentCount ? <span className="ticket-file-count" title={ticket.attachmentsLocked ? 'Os anexos abrem só para quem abriu o ticket e para os administradores' : undefined}>{ticket.attachmentsLocked ? <Lock size={13} aria-label="Restrito" /> : <Paperclip size={13} aria-hidden="true" />}{ticket.attachmentCount}</span> : <span className="payable-muted">—</span>}</td>
              <td data-label="Avisos"><FollowButton ticket={ticket} compact onChanged={apply} onError={setError} /></td>
            </tr>)}
            {!sorted.rows.length && <tr><td colSpan={columns.length} className="payable-empty">{items.length ? 'Nenhum ticket encontrado com estes filtros.' : 'Nenhum ticket aberto ainda.'}</td></tr>}
            </tbody></table></div>}</SortableRows>
        </>}
      </section>
      {detail && <TicketDetail key={detail.id} ticket={detail} viewer={viewer} onClose={() => setOpenId(null)} onChanged={apply} />}
    </div>
  </AdminWorkspace>
}
