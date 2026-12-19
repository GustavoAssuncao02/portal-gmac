import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Clock3, Palmtree, TriangleAlert } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import ExportMenu from './ExportMenu.jsx'
import { downloadBlob, fileError, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useSavedState } from './savedListState.js'
import { upper } from './displayCase.js'
import { backdropClose } from './dialogBackdrop.js'
import { lockPageScroll } from './scrollLock.js'
import { ABSENCE_REASONS, DEFAULT_WEEK, MAX_VACATION_DAYS, WEEKDAYS, addDays, calendarDays, hasWork, weekdayOf } from '../server/productivityRules.js'
import './productivity.css'

// Gestão Operacional › Produtividade (2026-12-15): how each employee used the hours of the day, within and outside the work
// schedule, in the manner of the "Tempo de Uso" of the iPhone. Opens on this week (Sunday to Saturday); Dia, Mês and Período from the buttons above.
// The rules are in server/productivityRules.js; only the administrators see it.
const SCREEN = 'productivity'
const zone = 'America/Bahia'
const HOUR = 3600000
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

// ——— texts ———
function hours(ms) {
  const minutes = Math.round(Math.max(0, ms || 0) / 60000)
  return minutes < 60 ? `${minutes}min` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}min`
}
const percent = (rate) => rate == null ? '—' : `${Math.round(rate * 100)}%`
const clock = (value) => new Date(value).toLocaleTimeString('pt-BR', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: zone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const plural = (count, one, many) => `${count.toLocaleString('pt-BR')} ${count === 1 ? one : many}`
const shortWeekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const monthNames = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const dm = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`
const dateBr = (date) => date.split('-').reverse().join('/')
const dayText = (date) => `${shortWeekdays[weekdayOf(date)]}, ${dm(date)}`
const dayNumber = (date) => Number(date.slice(8, 10))
const monthOf = (date) => monthNames[Number(date.slice(5, 7)) - 1]
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1)
function spanText(start, end) {
  if (start === end) return `${dayNumber(start)} de ${monthOf(start)} de ${start.slice(0, 4)}`
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${dayNumber(start)} de ${monthOf(start)} de ${start.slice(0, 4)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
  if (start.slice(5, 7) !== end.slice(5, 7)) return `${dayNumber(start)} de ${monthOf(start)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
  return `${dayNumber(start)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
}

// ——— the period ———
const MODES = [['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês'], ['range', 'Período']]
const shiftMonth = (date, by) => { const [year, month] = date.split('-').map(Number); return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 10) }
const daysIn = ({ start, end }) => Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1
function rangeOf(mode, anchor, custom) {
  if (mode === 'day') return { start: anchor, end: anchor }
  if (mode === 'week') { const start = addDays(anchor, -weekdayOf(anchor)); return { start, end: addDays(start, 6) } }
  if (mode === 'month') { const start = `${anchor.slice(0, 7)}-01`; return { start, end: addDays(shiftMonth(start, 1), -1) } }
  return custom
}
function periodTitle(mode, range, today) {
  if (mode === 'day') {
    const name = WEEKDAYS[weekdayOf(range.start)]
    return range.start === today ? `Hoje, ${name.toLowerCase()} ${dm(range.start)}` : range.start === addDays(today, -1) ? `Ontem, ${name.toLowerCase()} ${dm(range.start)}` : `${name}, ${range.start.split('-').reverse().join('/')}`
  }
  if (mode === 'month') return capitalize(`${monthOf(range.start)} de ${range.start.slice(0, 4)}`)
  return `${mode === 'week' && range.start <= today && today <= range.end ? 'Esta semana · ' : ''}${spanText(range.start, range.end)}`
}
const previousName = { day: 'Dia anterior', week: 'Semana anterior' }

// ——— charts ———
// The productive hours in two parts, within and outside the schedule: "Horas produtivas" is always their sum.
const PARTS = [['within', 'Produtivas no expediente'], ['outside', 'Produtivas fora do expediente'], ['idle', 'Ociosas'], ['lunch', 'Refeição']]
const sumOf = (item) => item.productive + item.idle + item.lunch
function niceTop(ms) {
  const value = ms / HOUR
  if (value <= 0) return HOUR
  const magnitude = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].find((factor) => value <= factor * magnitude + 1e-9) * magnitude * HOUR
}
const axis = (ms) => `${(ms / HOUR).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h`
// With work on both sides of the schedule, also the sum of the two.
const partLines = (item) => [item.within > 0 && item.outside > 0 && `Horas produtivas: ${hours(item.productive)}`, ...PARTS.filter(([key]) => item[key] > 0).map(([key, label]) => `${label}: ${hours(item[key])}`)]

// One tooltip per chart, over the pointer (or the focused mark), kept inside the chart box.
function useTip() {
  const [tip, setTip] = useState(null)
  const show = (event, lines) => {
    const box = event.currentTarget.closest('.prod-chart').getBoundingClientRect()
    const mark = event.currentTarget.getBoundingClientRect()
    const x = event.clientX || mark.left + mark.width / 2, y = event.clientY || mark.top
    setTip({ x: Math.min(Math.max(x - box.left, 120), box.width - 120), y: y - box.top, lines })
  }
  return [tip, show, () => setTip(null)]
}
const Tip = ({ tip }) => tip && <div className="prod-tip" role="status" style={{ left: tip.x, top: tip.y }}>{tip.lines.filter(Boolean).map((line, index) => index ? <span key={index}>{line}</span> : <strong key={index}>{line}</strong>)}</div>
const tipHandlers = (show, hide, lines) => ({ onPointerMove: (event) => show(event, lines), onPointerLeave: hide, onFocus: (event) => show(event, lines), onBlur: hide })

function Stack({ item, scale }) {
  const total = sumOf(item)
  if (!total) return null
  return <span className="prod-stack" style={{ height: `${total / scale * 100}%` }}>{PARTS.map(([key]) => item[key] > 0 && <i key={key} className={`prod-part--${key}`} style={{ height: `${item[key] / total * 100}%` }} />)}</span>
}

// Stacked columns per day (or week, or hour of the day), with the average line of the productive hours.
function Columns({ items, labelOf, noteOf, tipOf, onPick, average, ariaLabel, dense, hourly }) {
  const [tip, show, hide] = useTip()
  const top = niceTop(Math.max(0, average || 0, ...items.map(sumOf)))
  const grid = { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }
  return <div className={`prod-chart${dense ? ' prod-chart--dense' : ''}${hourly ? ' prod-chart--hourly' : ''}`} role="group" aria-label={ariaLabel}>
    <div className="prod-plot">
      {[1, 0.5, 0].map((share) => <div key={share} className="prod-gridline" style={{ bottom: `${share * 100}%` }}><span>{axis(top * share)}</span></div>)}
      {average > 0 && <div className="prod-average" style={{ bottom: `${average / top * 100}%` }}><span>méd.</span></div>}
      <div className="prod-columns" style={grid}>
        {items.map((item, index) => {
          const lines = tipOf(item)
          return <button key={index} type="button" className={`prod-column${item.muted ? ' prod-column--muted' : ''}`} disabled={!onPick || item.muted} onClick={() => onPick?.(item)} aria-label={lines.filter(Boolean).join('. ')} {...tipHandlers(show, hide, lines)}><Stack item={item} scale={top} /></button>
        })}
      </div>
    </div>
    <div className="prod-axis" style={grid}>{items.map((item, index) => { const note = noteOf?.(item); return <span key={index} className={item.muted ? 'prod-axis--muted' : ''}>{labelOf(item)}{note && <small className={`prod-axis-note prod-axis-note--${note.tone || 'absent'}`} title={note.text}><span className="prod-note-long">{note.text}</span><span className="prod-note-short">{note.short}</span></small>}</span> })}</div>
    <Tip tip={tip} />
  </div>
}

function Legend({ totals, extra, vacation }) {
  return <ul className="prod-legend">
    {PARTS.map(([key, label]) => <li key={key}><i className={`prod-swatch prod-part--${key}`} aria-hidden="true" /><span>{label}</span><strong>{hours(totals[key])}</strong></li>)}
    {extra}
    {vacation}
  </ul>
}

// A horizontal bar split into the four parts, relative to `scale`.
function Bar({ item, scale }) {
  return <span className="prod-bar">{PARTS.map(([key]) => item[key] > 0 && <i key={key} className={`prod-part--${key}`} style={{ width: `${item[key] / scale * 100}%` }} />)}</span>
}

// ——— the day of one person: a strip of the day and the record, in order ———
const DAY_KINDS = { work: 'within', idle: 'idle', lunch: 'lunch' }
const STRIP_TEXTS = { within: 'Produtiva', outside: 'Produtiva, fora do expediente', uncounted: 'Não contada: o registro pode ter ficado aberto', lunch: 'Refeição', idle: 'Ociosa' }
function cutBy(piece, windows) {
  const inside = [], outside = []
  let cursor = piece.start
  for (const window of windows) {
    if (window.end <= cursor || window.start >= piece.end) continue
    if (window.start > cursor) outside.push({ start: cursor, end: window.start })
    inside.push({ start: Math.max(cursor, window.start), end: Math.min(piece.end, window.end) })
    cursor = Math.min(piece.end, window.end)
  }
  if (cursor < piece.end) outside.push({ start: cursor, end: piece.end })
  return { inside, outside }
}
function DayStrip({ day, log, until }) {
  const [tip, show, hide] = useTip()
  const time = (value) => value ? Date.parse(value) : Date.parse(until)
  const work = (day.schedule?.work || []).map((item) => ({ start: Date.parse(item.start), end: Date.parse(item.end) }))
  const lunch = log.filter((entry) => entry.kind === 'lunch').map((entry) => ({ start: Date.parse(entry.start), end: Date.parse(entry.end) }))
  const segments = []
  for (const entry of log) {
    const piece = { start: Date.parse(entry.start), end: time(entry.end) }
    if (entry.kind !== 'work') { segments.push({ ...piece, kind: DAY_KINDS[entry.kind], entry }); continue }
    const { inside, outside } = cutBy(piece, work)
    inside.forEach((part) => segments.push({ ...part, kind: 'within', entry }))
    // Work during the lunch stays lunch (the amber of the lunch entry); the rest is productive outside the schedule, unless
    // the session was forgotten running.
    outside.forEach((part) => cutBy(part, lunch).outside.forEach((rest) => segments.push({ ...rest, kind: entry.uncountedMs > 0 ? 'uncounted' : 'outside', entry })))
  }
  const edges = [...work, ...segments]
  if (!edges.length) return null
  const from = Math.floor((Math.min(...edges.map((item) => item.start)) - HOUR / 2) / HOUR) * HOUR
  const to = Math.ceil((Math.max(...edges.map((item) => item.end)) + HOUR / 2) / HOUR) * HOUR
  const span = to - from, at = (value) => `${(value - from) / span * 100}%`
  const ticks = Array.from({ length: Math.round(span / HOUR) + 1 }, (_, index) => from + index * HOUR)
  const every = ticks.length > 14 ? 2 : 1
  return <div className="prod-chart prod-strip" role="group" aria-label="Linha do tempo do dia">
    <div className="prod-strip-track">
      {work.map((item) => <span key={`w${item.start}`} className="prod-strip-schedule" style={{ left: at(item.start), width: `${(item.end - item.start) / span * 100}%` }} />)}
      {segments.filter((item) => item.end > item.start).map((item, index) => {
        const lines = [`${clock(item.start)}–${clock(item.end)} · ${hours(item.end - item.start)}`, STRIP_TEXTS[item.kind], item.entry.orderCode && `${item.entry.orderCode} · ${upper(item.entry.service)}`, item.entry.resource, item.kind === 'idle' && `Motivo: ${item.entry.reason}`]
        return <button key={index} type="button" className={`prod-strip-part prod-part--${item.kind}`} style={{ left: at(item.start), width: `max(2px, ${(item.end - item.start) / span * 100}%)` }} aria-label={lines.filter(Boolean).join('. ')} {...tipHandlers(show, hide, lines)} />
      })}
    </div>
    <div className="prod-strip-axis">{ticks.map((tick, index) => index % every === 0 && <span key={tick} style={{ left: at(tick) }}>{clock(tick).slice(0, 2)}h</span>)}</div>
    <Tip tip={tip} />
  </div>
}

function endingText(entry) {
  if (entry.ending === 'Em andamento') return 'Trabalhando agora'
  if (entry.ending === 'Pausa') return `Pausa: ${entry.reason || 'sem motivo'}`
  return entry.ending
}
function DayLog({ log, onSelectOrder }) {
  if (!log.length) return <p className="prod-empty">Nenhum registro neste dia.</p>
  return <ol className="prod-log">{log.map((entry, index) => {
    const end = entry.end ? clock(entry.end) : 'agora'
    if (entry.kind !== 'work') return <li key={index} className={`prod-log-item prod-log-item--${entry.kind}`}>
      <span className="prod-log-time">{clock(entry.start)}–{end}</span><i className={`prod-swatch prod-part--${DAY_KINDS[entry.kind]}`} aria-hidden="true" />
      <span className="prod-log-text"><strong>{entry.kind === 'lunch' ? 'Refeição' : 'Ocioso'}</strong>{entry.kind === 'idle' && <small>Motivo: {entry.reason}</small>}</span>
      <span className="prod-log-duration">{hours(entry.durationMs)}</span>
    </li>
    const details = [entry.stage && `Etapa ${entry.stage}`, entry.resource, entry.pieces > 0 && plural(entry.pieces, 'peça', 'peças'), endingText(entry), entry.manualBy && `lançado no escritório por ${entry.manualBy}`, entry.startedBefore && 'começou no dia anterior', entry.endsAfter && 'continuou no dia seguinte', entry.outsideMs > 0 && `${hours(entry.outsideMs)} fora do expediente`, entry.uncountedMs > 0 && `${hours(entry.uncountedMs)} fora do expediente não contadas`].filter(Boolean)
    return <li key={index} className={`prod-log-item prod-log-item--work${entry.openLong ? ' prod-log-item--warning' : ''}`}>
      <span className="prod-log-time">{clock(entry.start)}–{end}</span><i className={`prod-swatch prod-part--${entry.outsideMs > entry.durationMs / 2 ? 'outside' : entry.uncountedMs > entry.durationMs / 2 ? 'uncounted' : 'within'}`} aria-hidden="true" />
      <span className="prod-log-text"><strong><button type="button" className="prod-link" onClick={() => onSelectOrder?.(entry.orderCode)}>{entry.orderCode}</button>{entry.service && ` · ${upper(entry.service)}`}</strong><small>{details.join(' · ')}</small>{entry.openLong && <small className="prod-log-warning"><TriangleAlert size={13} aria-hidden="true" />Pode ter ficado aberta: confira o horário na OS.</small>}</span>
      <span className="prod-log-duration">{hours(entry.durationMs)}</span>
    </li>
  })}</ol>
}

// ——— the reason of a day without record ———
function ReasonSelect({ date, person, value, onSave, label }) {
  const [saving, setSaving] = useState(false)
  const change = async (event) => { setSaving(true); try { await onSave(date, person, event.target.value) } finally { setSaving(false) } }
  return <select className="prod-reason" value={value || ''} disabled={saving} aria-label={label} onChange={change}>
    <option value="">Motivo não informado</option>
    {ABSENCE_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
  </select>
}

// ——— lists ———
function Ranking({ rows, single, sort, onSort, onPick, hidden }) {
  const [open, setOpen] = useState(false)
  const sorted = [...rows].sort((left, right) => sort === 'rate' ? (right.rate ?? -1) - (left.rate ?? -1) || right.productive - left.productive : right.productive - left.productive || (right.rate ?? -1) - (left.rate ?? -1))
  const scale = Math.max(1, ...rows.map(sumOf))
  const detail = (row) => single
    ? [row.first && `${clock(row.first)}–${row.working ? 'agora' : clock(row.last)}`, row.status === 'extra' && 'dia sem expediente'].filter(Boolean).join(' · ')
    : [row.sectors?.join(', '), row.top?.[0] && `mais em ${row.top[0].name}`, row.absentDays > 0 && `${plural(row.absentDays, 'dia', 'dias')} sem registro`, row.vacationDays > 0 && `${plural(row.vacationDays, 'dia', 'dias')} de férias`].filter(Boolean).join(' · ')
  return <section className="prod-card prod-ranking">
    <header className="prod-card-heading">
      <div><h2>{single ? 'Ranking do dia' : 'Ranking'}</h2><p>Horas trabalhadas dentro e fora do expediente. Clique em um nome para ver só essa pessoa.</p></div>
      <div className="prod-sort"><span aria-hidden="true">Ordenar por</span><div className="prod-toggle" role="group" aria-label="Ordenar o ranking por">{[['productive', 'Horas produtivas'], ['rate', 'Aproveitamento']].map(([key, label]) => <button key={key} type="button" aria-pressed={sort === key} onClick={() => onSort(key)}>{label}</button>)}</div></div>
    </header>
    {sorted.length ? <ol className="prod-ranking-list">{sorted.map((row, index) => <li key={row.id}>
      <button type="button" className="prod-ranking-row" onClick={() => onPick(row.id)} title={`Ver ${upper(row.name)}`}>
        <span className="prod-ranking-position">{index + 1}</span>
        <span className="prod-ranking-name"><span className="prod-ranking-title"><strong>{upper(row.name)}</strong>{row.working && <b className="prod-badge prod-badge--live">Trabalhando agora</b>}{row.openSessions > 0 && <b className="prod-badge prod-badge--warning">Pode ter ficado aberta</b>}{row.inactive && <b className="prod-badge">Inativo</b>}{row.removed && <b className="prod-badge">Removido</b>}</span><small>{detail(row) || '\u00a0'}</small></span>
        <Bar item={row} scale={scale} />
        <span className="prod-ranking-value"><strong>{hours(row.productive)}</strong><small>{percent(row.rate)} de aproveitamento</small></span>
      </button>
    </li>)}</ol> : <p className="prod-empty">Ninguém trabalhou {single ? 'neste dia' : 'neste período'}.</p>}
    {hidden.length > 0 && <div className="prod-hidden">
      <button type="button" className="prod-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}Sem nenhum registro no período ({hidden.length})</button>
      {open && <ul>{hidden.map((row) => <li key={row.id}><button type="button" className="prod-link" onClick={() => onPick(row.id)}>{upper(row.name)}</button><small>{[row.absentDays > 0 && `${plural(row.absentDays, 'dia', 'dias')} de expediente sem registro`, row.vacationDays > 0 && `${plural(row.vacationDays, 'dia', 'dias')} de férias`].filter(Boolean).join(' · ') || 'Sem dias de expediente no período'}</small></li>)}</ul>}
    </div>}
  </section>
}

function TopList({ title, note, rows, nameOf, detailOf, kind, empty }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 8)
  const max = Math.max(1, ...rows.map((row) => row.ms))
  return <section className="prod-card">
    <header className="prod-card-heading"><div><h2>{title}</h2><p>{note}</p></div></header>
    {rows.length ? <ul className="prod-top">{shown.map((row, index) => <li key={index}>
      <span className="prod-top-name"><strong>{nameOf(row)}</strong><small>{detailOf(row)}</small></span>
      <span className="prod-top-value">{hours(row.ms)}</span>
      <span className="prod-top-track"><i className={`prod-part--${kind}`} style={{ width: `${row.ms / max * 100}%` }} /></span>
    </li>)}</ul> : <p className="prod-empty">{empty}</p>}
    {rows.length > 8 && <button type="button" className="prod-more" onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Mostrar todos (${rows.length})`}</button>}
  </section>
}

function Absences({ report, single, onSave, onPickDay }) {
  const days = report.absences
  return <section className="prod-card" id="prod-absences">
    <header className="prod-card-heading"><div><h2>{single ? 'Sem registro neste dia' : 'Sem registro por dia'}</h2><p>Quem não teve nenhum registro de trabalho em um dia de expediente. Esses dias ficam fora do aproveitamento.{single ? ' Marque o motivo quando souber.' : ' Clique no dia para marcar o motivo.'}</p></div></header>
    {!days.length ? <p className="prod-empty">Todos tiveram registro {single ? 'neste dia' : 'nos dias de expediente'}.</p>
      : single ? <ul className="prod-absent-list">{days[0].people.map((person) => <li key={person.id}><strong>{upper(person.name)}</strong><ReasonSelect date={days[0].date} person={person.id} value={person.reason} onSave={onSave} label={`Motivo de ${upper(person.name)}`} /></li>)}</ul>
      : <ul className="prod-absent-days">{days.map((day) => <li key={day.date}>
        <button type="button" className="prod-absent-day" onClick={() => onPickDay(day.date)}><strong>{dayText(day.date)}</strong><small>{plural(day.people.length, 'pessoa', 'pessoas')}</small></button>
        <span className="prod-absent-names">{day.people.map((person) => <span key={person.id} className={`prod-chip${person.reason ? ' prod-chip--reason' : ''}`}>{upper(person.name)}{person.reason && <b>{person.reason}</b>}</span>)}</span>
      </li>)}</ul>}
  </section>
}

const statusText = (day) => ({
  present: day.first ? `${clock(day.first)}–${day.working ? 'agora' : clock(day.last)}` : 'Trabalhou',
  absent: `Sem registro${day.reason ? ` · ${day.reason}` : ''}`,
  vacation: 'De férias',
  off: 'Sem expediente',
  extra: 'Fora do expediente',
  future: day.vacation ? 'Férias' : '—',
}[day.status])
function PersonDays({ days, onPickDay }) {
  const scale = Math.max(1, ...days.map(sumOf))
  return <section className="prod-card">
    <header className="prod-card-heading"><div><h2>Dias</h2><p>Clique em um dia para ver o registro completo.</p></div></header>
    <ol className="prod-days">{days.map((day) => <li key={day.date}>
      <button type="button" className={`prod-day-row prod-day-row--${day.status}${day.vacation ? ' prod-day-row--away' : ''}`} disabled={day.status === 'future'} onClick={() => onPickDay(day.date)}>
        <strong className="prod-day-date">{dayText(day.date)}</strong>
        <span className="prod-day-status">{statusText(day)}</span>
        <Bar item={day} scale={scale} />
        <span className="prod-day-value"><strong>{day.status === 'present' || day.status === 'extra' || day.productive > 0 ? hours(day.productive) : ''}</strong><small>{day.status === 'present' ? percent(day.expected ? day.productive / day.expected : null) : ''}</small></span>
      </button>
    </li>)}</ol>
  </section>
}

// ——— Expediente: the work schedule, from a day on ———
const blankDay = { start: '07:30', lunchStart: '12:00', lunchEnd: '13:00', end: '17:30' }
function ScheduleModal({ schedule, onClose, onSaved }) {
  const dialog = useRef(null)
  const [from, setFrom] = useState(todayIso)
  const [week, setWeek] = useState(() => (schedule?.latest || DEFAULT_WEEK).map((day) => day ? { work: true, ...day, lunchStart: day.lunchStart || '', lunchEnd: day.lunchEnd || '' } : { work: false, ...blankDay }))
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current, previousFocus = document.activeElement
    element.showModal()
    const unlock = lockPageScroll()
    return () => { element.close(); unlock(); previousFocus?.focus?.({ preventScroll: true }) }
  }, [])
  const close = () => { if (!saving) onClose() }
  const change = (index, field, value) => setWeek((current) => current.map((day, position) => position === index ? { ...day, [field]: value } : day))
  async function save(event) {
    event.preventDefault()
    setSaving(true); setError('')
    try {
      await payableRequest('/productivity/schedule', 'PUT', { from, week: week.map(({ work, ...day }) => work ? day : null) })
      onSaved()
    } catch (caught) { setError(caught.message); setSaving(false) }
  }
  return <dialog ref={dialog} className="prod-modal" aria-labelledby="prod-schedule-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <form onSubmit={save}>
      <header className="prod-modal-heading"><div><h2 id="prod-schedule-title">Expediente</h2><p>As horas de trabalho e o almoço de cada dia da semana. O almoço conta sempre como refeição, nunca como tempo ocioso. O trabalho fora desses horários também conta como hora produtiva. As sugestões do Planejamento seguem este expediente.</p></div><button type="button" className="prod-modal-close" onClick={close} aria-label="Fechar" title="Fechar">×</button></header>
      <div className="prod-modal-body">
        <table className="prod-schedule">
          <thead><tr><th>Dia</th><th>Trabalha</th><th>Entrada</th><th>Saída para o almoço</th><th>Volta do almoço</th><th>Saída</th></tr></thead>
          <tbody>{week.map((day, index) => <tr key={index} className={day.work ? '' : 'prod-schedule-off'}>
            <th scope="row">{WEEKDAYS[index]}</th>
            <td><input type="checkbox" checked={day.work} aria-label={`${WEEKDAYS[index]}: trabalha`} onChange={(event) => change(index, 'work', event.target.checked)} /></td>
            {['start', 'lunchStart', 'lunchEnd', 'end'].map((field) => <td key={field}><input type="time" value={day[field] || ''} disabled={!day.work} required={day.work && (field === 'start' || field === 'end')} aria-label={`${WEEKDAYS[index]}: ${{ start: 'entrada', lunchStart: 'saída para o almoço', lunchEnd: 'volta do almoço', end: 'saída' }[field]}`} onChange={(event) => change(index, field, event.target.value)} /></td>)}
          </tr>)}</tbody>
        </table>
        <label className="prod-from">Vale a partir de<input type="date" value={from} required onChange={(event) => setFrom(event.target.value)} /></label>
        <p className="prod-hint">Os dias antes desta data continuam contados com o expediente que valia neles. Feriados seguem o que foi respondido em Planejamento › Feriados.</p>
        {schedule?.versions?.length > 0 && <div className="prod-versions"><strong>Mudanças anteriores</strong><ul>{[...schedule.versions].reverse().map((version) => <li key={version.from}>Desde {version.from.split('-').reverse().join('/')}{version.by && ` · alterado por ${version.by}`}</li>)}</ul></div>}
        {error && <p className="prod-error" role="alert">{error}</p>}
      </div>
      <footer className="prod-modal-actions"><button type="button" className="admin-tool-button" onClick={close} disabled={saving}>Cancelar</button><button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={saving}>{saving ? 'Salvando...' : 'Salvar expediente'}</button></footer>
    </form>
  </dialog>
}

// ——— Férias: "Informar férias" at the bottom of the screen ———
// The periods that touch what is on screen (the team, or the person chosen). A working day of vacation without record is
// "De férias", never "Sem registro"; past dates are welcome (vacations already taken).
function Vacations({ report, person, today, onAdd, onEdit, onRemove }) {
  const list = report.vacations || []
  return <section className="prod-card" id="prod-vacations">
    <header className="prod-card-heading">
      <div><h2>Férias</h2><p>Os dias de expediente de quem está de férias não aparecem em “Sem registro” e ficam fora do aproveitamento. É possível informar datas passadas ou futuras.</p></div>
      <button type="button" className="admin-tool-button" onClick={onAdd}><Palmtree size={16} aria-hidden="true" />Informar férias</button>
    </header>
    {list.length ? <ul className="prod-vacations">{list.map((item) => <li key={item.id}>
      <span className="prod-vacation-name">
        <span className="prod-ranking-title"><strong>{upper(item.name)}</strong>{item.start <= today && today <= item.end && <b className="prod-badge prod-badge--vacation">De férias agora</b>}</span>
        <small>{`${dateBr(item.start)} a ${dateBr(item.end)} · ${plural(item.days, 'dia', 'dias')}`}{item.note && ` · ${item.note}`}</small>
      </span>
      <span className="prod-vacation-by">{item.by ? `Informado por ${item.by}` : ''}</span>
      <span className="prod-vacation-actions">
        <button type="button" className="prod-link" onClick={() => onEdit(item)} aria-label={`Editar férias de ${upper(item.name)}`}>Editar</button>
        <button type="button" className="prod-link prod-link--danger" onClick={() => onRemove(item)} aria-label={`Remover férias de ${upper(item.name)}`}>Remover</button>
      </span>
    </li>)}</ul> : <p className="prod-empty">{person ? 'Sem férias neste período.' : 'Ninguém de férias neste período.'}</p>}
  </section>
}

// A window of the screen: opens as a modal, closes with Esc, the X or a click outside, and keeps the page still meanwhile.
function useModal(onClose, busy) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current, previousFocus = document.activeElement
    element.showModal()
    const unlock = lockPageScroll()
    return () => { element.close(); unlock(); previousFocus?.focus?.({ preventScroll: true }) }
  }, [])
  const close = () => { if (!busy) onClose() }
  return { ref: dialog, close, props: { onCancel: (event) => { event.preventDefault(); close() }, ...backdropClose(close) } }
}

function VacationModal({ vacation, people, personId, today, onClose, onSaved }) {
  const [form, setForm] = useState(() => vacation
    ? { employeeId: vacation.employeeId, start: vacation.start, end: vacation.end, note: vacation.note || '' }
    : { employeeId: personId && people.some((item) => String(item.id) === String(personId)) ? String(personId) : '', start: today, end: addDays(today, 29), note: '' })
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const modal = useModal(onClose, saving)
  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const days = form.start && form.end && form.start <= form.end ? calendarDays(form.start, form.end) : 0
  async function save(event) {
    event.preventDefault()
    setSaving(true); setError('')
    try {
      await payableRequest(vacation ? `/productivity/vacations/${encodeURIComponent(vacation.id)}` : '/productivity/vacations', vacation ? 'PUT' : 'POST', form)
      onSaved()
    } catch (caught) { setError(caught.message); setSaving(false) }
  }
  return <dialog ref={modal.ref} className="prod-modal prod-modal--small" aria-labelledby="prod-vacation-title" {...modal.props}>
    <form onSubmit={save}>
      <header className="prod-modal-heading"><div><h2 id="prod-vacation-title">{vacation ? 'Editar férias' : 'Informar férias'}</h2><p>Os dias de expediente sem registro nesse período aparecem como “De férias”, e não em “Sem registro”.</p></div><button type="button" className="prod-modal-close" onClick={modal.close} aria-label="Fechar" title="Fechar">×</button></header>
      <div className="prod-modal-body prod-vacation-form">
        <label className="prod-field prod-field--wide">Colaborador<select value={form.employeeId} required onChange={set('employeeId')}>
          <option value="">Escolha o colaborador</option>
          {people.map((item) => <option key={item.id} value={item.id}>{upper(item.name)}</option>)}
        </select></label>
        <label className="prod-field">Primeiro dia<input type="date" value={form.start} required onChange={set('start')} /></label>
        <label className="prod-field">Último dia<input type="date" value={form.end} min={form.start || undefined} required onChange={set('end')} /></label>
        <p className="prod-hint prod-field--wide" aria-live="polite">{days ? `${plural(days, 'dia corrido', 'dias corridos')}${days > MAX_VACATION_DAYS ? ` · no máximo ${MAX_VACATION_DAYS}` : ''}.` : form.start && form.end ? 'O último dia não pode ser antes do primeiro.' : ' '} Pode ser um período que já passou (lançamento retroativo) ou que ainda vai começar.</p>
        <label className="prod-field prod-field--wide"><span>Observação <small>(opcional)</small></span><input type="text" value={form.note} maxLength={200} placeholder="Ex.: férias coletivas, 1º período" onChange={set('note')} /></label>
        {error && <p className="prod-error prod-field--wide" role="alert">{error}</p>}
      </div>
      <footer className="prod-modal-actions"><button type="button" className="admin-tool-button" onClick={modal.close} disabled={saving}>Cancelar</button><button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={saving}>{saving ? 'Salvando...' : vacation ? 'Salvar férias' : 'Informar férias'}</button></footer>
    </form>
  </dialog>
}

function RemoveVacationModal({ vacation, onClose, onRemoved }) {
  const [removing, setRemoving] = useState(false), [error, setError] = useState('')
  const modal = useModal(onClose, removing)
  async function remove() {
    setRemoving(true); setError('')
    try {
      await payableRequest(`/productivity/vacations/${encodeURIComponent(vacation.id)}`, 'DELETE')
      onRemoved()
    } catch (caught) { setError(caught.message); setRemoving(false) }
  }
  return <dialog ref={modal.ref} className="prod-modal prod-modal--small" aria-labelledby="prod-remove-vacation-title" {...modal.props}>
    <div className="prod-modal-content">
      <header className="prod-modal-heading"><div><h2 id="prod-remove-vacation-title">Remover férias?</h2></div><button type="button" className="prod-modal-close" onClick={modal.close} aria-label="Fechar" title="Fechar">×</button></header>
      <div className="prod-modal-body">
        <p className="prod-confirm-text">As férias de <strong>{upper(vacation.name)}</strong> de {dateBr(vacation.start)} a {dateBr(vacation.end)} serão removidas. Os dias de expediente sem registro desse período voltam a aparecer em “Sem registro”.</p>
        {error && <p className="prod-error" role="alert">{error}</p>}
      </div>
      <footer className="prod-modal-actions"><button type="button" className="admin-tool-button" onClick={modal.close} disabled={removing}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--danger" onClick={remove} disabled={removing}>{removing ? 'Removendo...' : 'Remover férias'}</button></footer>
    </div>
  </dialog>
}

// ——— the screen ———
export default function ProductivityScreen({ Sidebar, WorkspaceTabs, navigationProps, onSelectOrder }) {
  const today = todayIso()
  const [mode, setMode] = useSavedState(SCREEN, 'mode', 'week')
  const [anchor, setAnchor] = useSavedState(SCREEN, 'anchor', today)
  const [custom, setCustom] = useSavedState(SCREEN, 'custom', { start: `${today.slice(0, 7)}-01`, end: today })
  const [employee, setEmployee] = useSavedState(SCREEN, 'employee', '')
  const [sector, setSector] = useSavedState(SCREEN, 'sector', '')
  const [sort, setSort] = useSavedState(SCREEN, 'sort', 'productive')
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false), [exporting, setExporting] = useState('')
  // `vacationForm`: null (closed), 'new' or the vacation being edited; `removing`: the vacation to confirm the removal of.
  const [vacationForm, setVacationForm] = useState(null), [removing, setRemoving] = useState(null)
  const range = rangeOf(mode, anchor, custom)
  const rangeError = mode === 'range' && (!range.start || !range.end ? 'Informe as duas datas.' : range.start > range.end ? 'A data de início não pode ser depois da data final.' : daysIn(range) > 366 ? 'Escolha um período de até 366 dias.' : '')
  const query = new URLSearchParams({ start: range.start || '', end: range.end || '', ...(employee ? { employee } : {}), ...(sector ? { sector } : {}) }).toString()
  const current = useRef(query)
  current.current = query
  const [read] = useState(() => latestOnly(async () => { const asked = current.current; return { asked, result: await payableRequest(`/productivity?${asked}`) } }))
  const load = () => read(({ asked, result }) => { if (asked === current.current) { setData({ ...result, query: asked }); setError('') } }).catch((caught) => setError(caught.message))
  const live = !rangeError && range.start <= today && today <= range.end
  useEffect(() => {
    if (rangeError) return undefined
    load()
    return live ? pollWhileVisible(load, 60000, ['data']) : undefined
  }, [query, live])

  const report = data?.query === query ? data : null
  const loading = !rangeError && !report && !error
  // While another period loads, the one on screen stays (dimmed); another person or sector waits for its own numbers.
  const who = (text) => { const params = new URLSearchParams(text); return `${params.get('employee') || ''}|${params.get('sector') || ''}` }
  const shown = report || (data && who(data.query) === who(query) ? data : null)
  // What is drawn follows the numbers on screen (a week stays a week, dimmed, while the day it was clicked loads).
  const single = shown ? shown.start === shown.end : range.start === range.end
  const person = employee && shown ? shown.people.find((row) => String(row.id) === String(employee)) : null

  function choose(nextMode) {
    if (nextMode === mode) return
    if (nextMode === 'range') setCustom({ start: range.start, end: range.end })
    else if (mode === 'range') setAnchor(rangeError || (range.start <= today && today <= range.end) ? today : range.start)
    setMode(nextMode)
  }
  function step(by) {
    if (mode === 'range') { const length = daysIn(range); setCustom({ start: addDays(range.start, length * by), end: addDays(range.end, length * by) }); return }
    setAnchor(mode === 'day' ? addDays(anchor, by) : mode === 'week' ? addDays(anchor, 7 * by) : shiftMonth(anchor, by))
  }
  const nextStart = rangeError ? null : mode === 'range' ? addDays(range.end, 1) : rangeOf(mode, mode === 'day' ? addDays(anchor, 1) : mode === 'week' ? addDays(anchor, 7) : shiftMonth(anchor, 1), custom).start
  const openDay = (date) => { setMode('day'); setAnchor(date) }
  const openWeek = (date) => { setMode('week'); setAnchor(date) }
  const pick = (id) => { setEmployee(String(id)); window.scrollTo?.({ top: 0 }) }

  async function saveReason(date, employeeId, reason) {
    try {
      await payableRequest('/productivity/absences', 'PUT', { date, employeeId, reason })
      await load()
    } catch (caught) { setNotice(caught.message) }
  }
  async function exportFile(kind) {
    const excel = kind === 'excel'
    setExporting(excel ? 'Gerando Excel...' : 'Gerando PDF...'); setNotice('')
    try {
      const response = await fetch('/api/productivity/export', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ start: range.start, end: range.end, employee: employee || null, sector: sector || null, kind }) })
      if (!response.ok) throw await fileError(response, 'gerar')
      const who = person ? ` ${upper(person.name)}` : ''
      downloadBlob(await response.blob(), `Produtividade${who} ${range.start} a ${range.end}${kind === 'simple' ? ' (simplificado)' : ''}.${excel ? 'xlsx' : 'pdf'}`)
    } catch (caught) { setNotice(caught.message) } finally { setExporting('') }
  }
  const exportOptions = [{ key: 'full', label: 'PDF completo', detail: 'Com gráficos', format: 'pdf' }, { key: 'simple', label: 'PDF simplificado', detail: 'Só tabelas', format: 'pdf' }, { key: 'excel', label: 'Excel', detail: 'Tabelas com as horas para somar', format: 'excel' }]

  const actions = <div className="prod-actions">
    <button type="button" className="admin-tool-button" onClick={() => setScheduleOpen(true)} disabled={!shown}><Clock3 size={16} aria-hidden="true" />Expediente</button>
    <ExportMenu busy={exporting} disabled={!report || Boolean(exporting)} options={exportOptions} onExport={exportFile} />
  </div>

  return <AdminWorkspace title="Produtividade" actions={actions} Sidebar={Sidebar} WorkspaceTabs={WorkspaceTabs} navigationProps={navigationProps}>
    <div className="prod-screen">
      <div className="prod-toolbar">
        <div className="prod-modes" role="group" aria-label="Ver por">{MODES.map(([key, label]) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => choose(key)}>{label}</button>)}</div>
        <div className="prod-period">
          <button type="button" className="prod-step" onClick={() => step(-1)} disabled={Boolean(rangeError)} aria-label="Período anterior" title="Período anterior"><ChevronLeft size={18} aria-hidden="true" /></button>
          {mode === 'range'
            ? <span className="prod-range"><label>De<input type="date" value={custom.start} max={today} onChange={(event) => setCustom({ ...custom, start: event.target.value })} /></label><label>Até<input type="date" value={custom.end} onChange={(event) => setCustom({ ...custom, end: event.target.value })} /></label></span>
            : <strong className="prod-period-title">{periodTitle(mode, range, today)}</strong>}
          <button type="button" className="prod-step" onClick={() => step(1)} disabled={!nextStart || nextStart > today} aria-label="Próximo período" title="Próximo período"><ChevronRight size={18} aria-hidden="true" /></button>
          {mode !== 'range' && <button type="button" className="prod-today" onClick={() => setAnchor(today)} disabled={range.start <= today && today <= range.end}>Hoje</button>}
        </div>
        <div className="prod-filters">
          <label>Colaborador<select value={employee} onChange={(event) => setEmployee(event.target.value)}><option value="">Equipe toda</option>{(shown?.employees || []).map((item) => <option key={item.id} value={item.id}>{upper(item.name)}{item.inactive ? ' (inativo)' : item.removed ? ' (removido)' : ''}</option>)}{employee && shown && !shown.employees.some((item) => String(item.id) === String(employee)) && <option value={employee}>Colaborador escolhido</option>}</select></label>
          <label>Setor<select value={sector} onChange={(event) => setSector(event.target.value)}><option value="">Todos os setores</option>{(shown?.sectors || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        </div>
      </div>

      {rangeError && <p className="prod-error" role="alert">{rangeError}</p>}
      {error && <div className="prod-error" role="alert"><p>{error}</p><button type="button" className="admin-tool-button" onClick={load}>Tentar novamente</button></div>}
      {notice && <p className="prod-error" role="alert">{notice}</p>}
      {loading && !shown && <p className="prod-empty prod-loading">Carregando a produtividade...</p>}

      {shown && <div className={`prod-content${report ? '' : ' prod-content--stale'}`} aria-busy={!report}>
        {shown.openSessions.length > 0 && <section className="prod-alert" role="alert">
          <TriangleAlert size={22} aria-hidden="true" />
          <div><strong>{shown.openSessions.length === 1 ? 'Uma sessão pode ter ficado aberta' : `${shown.openSessions.length} sessões podem ter ficado abertas`}</strong>
            <p>Passou de 12 horas seguidas ou da meia-noite. Abra a OS e confira o horário. Com mais de 12 horas seguidas, o tempo fora do expediente só entra nas horas produtivas depois da correção.</p>
            <ul>{shown.openSessions.map((item, index) => <li key={index}><b>{upper(item.name)}</b><button type="button" className="prod-link" onClick={() => onSelectOrder?.(item.orderCode)}>{item.orderCode}</button><span>{[item.resource, `${moment(item.start)} → ${item.end ? moment(item.end) : 'ainda aberta'}`, hours(item.durationMs)].filter(Boolean).join(' · ')}</span></li>)}</ul>
          </div>
        </section>}

        {employee && <div className="prod-person">
          <button type="button" className="admin-tool-button" onClick={() => setEmployee('')}><ArrowLeft size={16} aria-hidden="true" />Equipe toda</button>
          {person ? <div><h2>{upper(person.name)}</h2><p>{[person.sectors?.join(', '), person.inactive && 'Inativo', person.removed && 'Removido do cadastro'].filter(Boolean).join(' · ') || 'Colaborador'}</p></div> : <p className="prod-empty">Este colaborador não aparece com o setor escolhido.</p>}
          {person?.working && <b className="prod-badge prod-badge--live">Trabalhando agora</b>}
        </div>}

        {(!employee || person) && <Overview report={shown} person={person} mode={mode} single={single} today={today} onPickDay={openDay} onPickWeek={openWeek} />}

        {!employee && <>
          <Ranking key={`${mode}|${range.start}`} rows={single ? (shown.day?.people || []).filter((row) => row.status === 'present' || row.status === 'extra').map((row) => ({ ...row, ...shown.people.find((other) => other.id === row.id), ...row })) : shown.people.filter(hasWork)} hidden={single ? [] : shown.people.filter((row) => !hasWork(row))} single={single} sort={sort} onSort={setSort} onPick={pick} />
          <Absences report={shown} single={single} onSave={saveReason} onPickDay={openDay} />
        </>}

        {person && single && <PersonDay report={shown} person={person} onSave={saveReason} onSelectOrder={onSelectOrder} />}
        {person && !single && <PersonDays days={shown.days || []} onPickDay={openDay} />}

        {(!employee || person) && <div className="prod-pair">
          <TopList title="Máquinas e serviços mais usados" note="Tempo produtivo em cada máquina ou serviço." rows={shown.resources} nameOf={(row) => row.name || 'Sem nome'} detailOf={(row) => [row.kind === 'machine' ? 'Máquina' : 'Serviço', !employee && plural(row.people, 'pessoa', 'pessoas')].filter(Boolean).join(' · ')} kind="within" empty="Nenhum uso neste período." />
          <TopList title="De onde veio o tempo ocioso" note="O motivo da pausa (ou como terminou o trabalho) antes de cada intervalo parado no expediente." rows={shown.idleReasons.map((row) => ({ ...row, name: row.reason }))} nameOf={(row) => row.reason} detailOf={(row) => row.reason === 'Sem motivo' ? 'Nenhuma pausa registrada antes' : ''} kind="idle" empty="Nenhum tempo ocioso neste período." />
        </div>}

        {(!employee || person) && <Vacations report={shown} person={person} today={today} onAdd={() => setVacationForm('new')} onEdit={setVacationForm} onRemove={setRemoving} />}
      </div>}
    </div>
    {scheduleOpen && shown && <ScheduleModal schedule={shown.schedule} onClose={() => setScheduleOpen(false)} onSaved={() => { setScheduleOpen(false); load() }} />}
    {vacationForm && shown && <VacationModal vacation={vacationForm === 'new' ? null : vacationForm} people={(shown.employees || []).filter((item) => !item.removed && !item.inactive)} personId={employee} today={today} onClose={() => setVacationForm(null)} onSaved={() => { setVacationForm(null); load() }} />}
    {removing && <RemoveVacationModal vacation={removing} onClose={() => setRemoving(null)} onRemoved={() => { setRemoving(null); load() }} />}
  </AdminWorkspace>
}

// The card on top, in the manner of the iPhone: the productive hours, the aproveitamento, the chart and the totals.
function Overview({ report, person, mode, single, today, onPickDay, onPickWeek }) {
  const totals = person || report.totals
  const rate = person ? person.rate : report.totals.rate
  const previous = report.previous
  const absentDays = person ? person.absentDays : report.totals.absentDays
  const vacationDays = (person ? person.vacationDays : report.totals.vacationDays) || 0
  // The average of the days of schedule (a Saturday worked is not one of them) or, in a long period, of the weeks.
  const weeks = report.buckets.length > 0 && report.buckets[0].start !== report.buckets[0].end
  const workBuckets = report.buckets.filter((bucket) => bucket.expected > 0 && bucket.status !== 'off')
  const average = !single && workBuckets.length ? workBuckets.reduce((sum, bucket) => sum + bucket.productive, 0) / workBuckets.length : 0
  const dayOf = new Map((report.days || []).map((day) => [day.date, day]))
  let chart
  if (single) {
    const hoursOfDay = report.day.hours
    const used = hoursOfDay.filter((hour) => sumOf(hour) > 0).map((hour) => hour.hour)
    const from = Math.min(6, ...used), to = Math.max(18, ...used)
    chart = <Columns hourly items={hoursOfDay.slice(from, to + 1)} ariaLabel="Horas do dia" labelOf={(hour) => `${String(hour.hour).padStart(2, '0')}h`} tipOf={(hour) => [`${String(hour.hour).padStart(2, '0')}h–${String(hour.hour + 1).padStart(2, '0')}h`, ...partLines(hour)]} />
  } else {
    const items = report.buckets.map((bucket) => ({ ...bucket, muted: bucket.status === 'future' }))
    chart = <Columns items={items} average={average} dense={items.length > 16} ariaLabel={weeks ? 'Horas por semana' : 'Horas por dia'} onPick={(bucket) => weeks ? onPickWeek(bucket.start) : onPickDay(bucket.start)}
      labelOf={(bucket) => weeks ? dm(bucket.start) : mode === 'week' || items.length <= 10 ? <><b>{shortWeekdays[weekdayOf(bucket.start)]}</b>{dm(bucket.start)}</> : <><b>{shortWeekdays[weekdayOf(bucket.start)].charAt(0)}</b>{dayNumber(bucket.start)}</>}
      noteOf={(bucket) => {
        // Vacation also on the days still ahead (informed in advance).
        const away = person && !weeks ? dayOf.get(bucket.start) : null
        if (away?.vacation && (away.status === 'vacation' || away.status === 'future')) return { text: 'Férias', short: 'Fér', tone: 'vacation' }
        if (bucket.status === 'future') return null
        // `short`: what fits under a day on a phone.
        if (person && !weeks) { const day = dayOf.get(bucket.start); if (day?.status === 'absent') return { text: day.reason || 's/ reg.', short: day.reason ? day.reason.slice(0, 3) : 's/r' } }
        else if (bucket.absent) return { text: `${bucket.absent} s/ reg.`, short: String(bucket.absent) }
        if (bucket.holiday) return { text: 'Feriado', short: 'Fer.', tone: 'holiday' }
        return null
      }}
      tipOf={(bucket) => {
        const day = person && !weeks ? dayOf.get(bucket.start) : null
        const title = weeks ? `Semana de ${bucket.label}` : dayText(bucket.start)
        if (bucket.status === 'future') return [title, 'Ainda não chegou', day?.vacation && 'Férias informadas']
        return [title, bucket.holiday && `Feriado: ${bucket.holiday}`, ...partLines(bucket), bucket.expected > 0 && `Aproveitamento: ${percent(bucket.rate)}`, day?.status === 'absent' ? `Sem registro${day.reason ? ` (${day.reason})` : ''}` : day?.status === 'vacation' ? 'De férias' : !person && bucket.absent ? `${plural(bucket.absent, 'pessoa', 'pessoas')} sem registro` : '', !person && bucket.vacation > 0 && `${plural(bucket.vacation, 'pessoa', 'pessoas')} de férias`, bucket.status === 'off' && !sumOf(bucket) && 'Sem expediente', weeks ? 'Clique para ver a semana' : 'Clique para ver o dia']
      }} />
  }
  const previousLabel = previousName[mode] || `Período anterior (${dm(previous?.start || report.start)} a ${dm(previous?.end || report.end)})`
  const change = previous?.rate != null && rate != null ? Math.round(rate * 100) - Math.round(previous.rate * 100) : null
  const personDay = person && single ? report.days?.[0] : null
  return <section className="prod-card prod-overview">
    <div className="prod-overview-numbers">
      <div className="prod-figure"><span>Horas produtivas</span><strong>{hours(totals.productive)}</strong>{average > 0 && <small>média de {hours(average)} por {weeks ? 'semana' : 'dia de expediente'}</small>}</div>
      <div className="prod-figure prod-figure--rate"><span>Aproveitamento</span><strong>{percent(rate)}</strong>
        {change != null && <small className={`prod-change prod-change--${change > 0 ? 'up' : change < 0 ? 'down' : 'same'}`}>{change > 0 ? <ArrowUp size={14} aria-hidden="true" /> : change < 0 ? <ArrowDown size={14} aria-hidden="true" /> : null}{previousLabel}: {percent(previous.rate)}</small>}
      </div>
    </div>
    {personDay && personDay.status !== 'present' && personDay.status !== 'extra'
      ? <p className="prod-day-note">{personDay.status === 'absent' ? `Sem registro neste dia${personDay.reason ? ` · ${personDay.reason}` : ''}.` : personDay.status === 'vacation' ? 'De férias neste dia.' : personDay.status === 'future' ? `Este dia ainda não chegou${personDay.vacation ? ' · férias informadas' : ''}.` : report.day?.holiday ? `Feriado: ${report.day.holiday}.` : 'Dia sem expediente.'}</p>
      : chart}
    <Legend totals={totals} extra={absentDays > 0 && <li className="prod-legend-absent">{person
      ? <><i className="prod-swatch prod-swatch--absent" aria-hidden="true" /><span>Sem registro</span><strong>{plural(absentDays, 'dia', 'dias')}</strong></>
      : <button type="button" onClick={() => document.getElementById('prod-absences')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} title="Ver quem ficou sem registro"><i className="prod-swatch prod-swatch--absent" aria-hidden="true" /><span>Sem registro</span><strong>{plural(absentDays, 'dia', 'dias')}</strong></button>}</li>}
      vacation={vacationDays > 0 && <li className="prod-legend-absent prod-legend-vacation"><button type="button" onClick={() => document.getElementById('prod-vacations')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} title="Ver as férias"><i className="prod-swatch prod-swatch--vacation" aria-hidden="true" /><span>Férias</span><strong>{plural(vacationDays, 'dia', 'dias')}</strong></button></li>} />
    <p className="prod-footnote">{report.end >= today && report.start <= today ? `Atualizado hoje às ${clock(report.generatedAt)}` : `Atualizado em ${moment(report.generatedAt)}`} · Expediente: {report.schedule.text}{single && report.day?.holiday ? ` · Feriado: ${report.day.holiday}` : ''}</p>
  </section>
}

// One person, one day: the strip of the day and the record in order; the reason when there is no record.
function PersonDay({ report, person, onSave, onSelectOrder }) {
  const day = report.days?.[0]
  if (!day) return null
  if (day.status === 'absent') return <section className="prod-card"><header className="prod-card-heading"><div><h2>Sem registro neste dia</h2><p>Nenhum registro de trabalho em um dia de expediente. Marque o motivo quando souber.</p></div></header><div className="prod-absent-one"><strong>{upper(person.name)}</strong><ReasonSelect date={day.date} person={person.id} value={day.reason} onSave={onSave} label="Motivo" /></div></section>
  if (day.status !== 'present' && day.status !== 'extra') return null
  const log = report.day?.log || []
  return <section className="prod-card">
    <header className="prod-card-heading"><div><h2>Registro do dia</h2><p>{[day.first && `Primeiro registro ${clock(day.first)}`, day.last && (day.working ? 'trabalhando agora' : `último ${clock(day.last)}`)].filter(Boolean).join(' · ')}</p></div></header>
    <DayStrip day={report.day} log={log} until={report.until} />
    <DayLog log={log} onSelectOrder={onSelectOrder} />
  </section>
}
