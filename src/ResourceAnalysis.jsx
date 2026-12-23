import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronLeft, ChevronRight, MoreHorizontal, Wrench, X } from 'lucide-react'
import { addDays, weekdayOf } from '../server/productivityRules.js'
import ExportMenu from './ExportMenu.jsx'
import { RecordsTable } from './RegistryWorkModal.jsx'
import { resourcePaths } from './ResourceUses.jsx'
import { HOUR, axis, clock, dateBr, dayNumber, dayText, dm, hours, moment, niceTop, percent, periodTitle, plural, rangeOf, shiftMonth, shortWeekdays, todayIso } from './periodText.js'
import { downloadBlob, fileError, fileNameOf, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useSavedState } from './savedListState.js'
import { upper } from './displayCase.js'
import './payables.css'
import './resourceAnalysis.css'

// Painel de análise (2026-12-23) of one machine (Máquinas) or one labor service (Serviços), opened by its name in the list:
// the use of a month or a week, one day in detail, who uses it, when it usually stands still, the ranking, the OS, planned
// against used. The numbers come ready from server/resourceAnalysis.js. The "i" of the list (ResourceInfoModal.jsx) shows
// a summary of the same numbers.
const money = (value) => (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// How each screen speaks of what it shows.
export const resourceWords = {
  machine: { one: 'máquina', many: 'máquinas', back: 'Voltar para Máquinas', stopped: 'Parada no expediente', usual: 'Costuma ficar parada', ranking: 'Máquinas mais utilizadas', reasons: 'Paradas por motivo', missing: 'Nenhuma parada no expediente.', idleValue: 'Parada', off: 'Parada' },
  service: { one: 'serviço', many: 'serviços', back: 'Voltar para Serviços', stopped: 'Sem uso no expediente', usual: 'Costuma ficar sem uso', ranking: 'Serviços mais utilizados', reasons: 'Tempo sem uso por motivo', missing: 'Nenhum tempo sem uso no expediente.', idleValue: 'Sem uso', off: 'Sem uso' },
}

// ——— which one is open, kept while the browser is open: Ver OS comes back to the same panel, period and day ———
export function useResourceAnalysis(screen) {
  const [view, setView] = useSavedState(screen, 'analysis', { id: null, mode: 'month', anchor: null, day: null, base: null })
  const list = useRef(0)
  return {
    view, change: (fields) => setView((current) => ({ ...current, ...fields })),
    // Always from the current month. The list comes back where it was.
    open: (id) => { if (view.id == null) list.current = window.scrollY; setView({ id: String(id), mode: 'month', anchor: null, day: null, base: null }); window.scrollTo(0, 0) },
    close: () => { setView((current) => ({ ...current, id: null })); requestAnimationFrame(() => window.scrollTo(0, list.current)) },
  }
}

// Reads now, when something changes and every minute; the numbers already on the screen stay until the new ones arrive.
export function useAnalysis(route) {
  const [state, setState] = useState({ route: null, data: null, error: '' }), [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!route) return undefined
    let active = true
    const read = latestOnly(() => payableRequest(route))
    const refresh = () => read((data) => { if (active) setState({ route, data, error: '' }) }).catch((caught) => { if (active) setState((current) => ({ ...current, error: caught.message })) })
    refresh()
    const stop = pollWhileVisible(refresh, 60000)
    return () => { active = false; stop() }
  }, [route, retry])
  return { data: state.data, stale: state.route !== route, error: state.error, retry: () => setRetry((value) => value + 1) }
}

// ——— the marks of the charts ———
function useTip() {
  const [tip, setTip] = useState(null)
  const show = (event, lines) => {
    const box = event.currentTarget.closest('.ra-chart').getBoundingClientRect(), mark = event.currentTarget.getBoundingClientRect()
    const x = event.clientX || mark.left + mark.width / 2, y = event.clientY || mark.top, half = Math.min(120, box.width / 2)
    setTip({ x: Math.min(Math.max(x - box.left, half), box.width - half), y: y - box.top, lines })
  }
  const hide = () => setTip(null)
  return [tip, (lines) => ({ onPointerMove: (event) => show(event, lines), onPointerDown: (event) => show(event, lines), onPointerLeave: hide, onFocus: (event) => show(event, lines), onBlur: hide })]
}
const Tip = ({ tip }) => tip && <div className="ra-tip" role="status" style={{ left: tip.x, top: tip.y }}>{tip.lines.filter(Boolean).map((line, index) => index ? <span key={index}>{line}</span> : <strong key={index}>{line}</strong>)}</div>
const Swatch = ({ kind }) => <i className={`ra-swatch ra-part--${kind}`} aria-hidden="true" />

const partsOf = (kind) => [['within', 'Em uso no expediente'], ['outside', 'Em uso fora do expediente e no almoço'], ['maintenance', 'Em manutenção'], ['idle', resourceWords[kind].stopped]]
const dayParts = (day) => ({ within: day.within, outside: day.outside + day.lunch, maintenance: day.maintenance, idle: day.idle })

// The days of the period; a click opens the day below.
function Days({ report, selected, onPick }) {
  const [tip, handlers] = useTip()
  const parts = partsOf(report.kind), rows = report.days.map((day) => ({ day, ...dayParts(day) })), sum = (row) => parts.reduce((total, [key]) => total + row[key], 0)
  const top = niceTop(Math.max(HOUR, ...rows.map(sum))), grid = { gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }
  const totals = rows.reduce((all, row) => { for (const [key] of parts) all[key] = (all[key] || 0) + row[key]; return all }, {})
  const status = (day) => day.holiday ? `Feriado: ${day.holiday}` : day.status === 'none' ? 'Antes do primeiro registro do sistema' : day.status === 'future' ? 'Ainda não chegou' : day.status === 'off' && !day.used ? 'Sem expediente' : ''
  return <>
    <div className={`ra-chart${rows.length > 10 ? ' ra-chart--dense' : ''}`} role="group" aria-label="Uso por dia">
      <div className="ra-plot">
        {[1, 0.5, 0].map((share) => <div key={share} className="ra-gridline" style={{ bottom: `${share * 100}%` }}><span>{axis(top * share)}</span></div>)}
        <div className="ra-columns" style={grid}>{rows.map((row) => {
          const { day } = row, lines = [dayText(day.date), status(day), ...parts.filter(([key]) => row[key] > 0).map(([key, label]) => `${label}: ${hours(row[key])}`), day.people.length > 0 && `Quem utilizou: ${day.people.map(upper).join(', ')}`, day.pieces > 0 && plural(day.pieces, 'peça', 'peças')]
          return <button key={day.date} type="button" className="ra-column" aria-pressed={selected === day.date} disabled={['future', 'none'].includes(day.status)} onClick={() => onPick(day.date)} aria-label={lines.filter(Boolean).join('. ')} {...handlers(lines)}>
            {sum(row) > 0 && <span className="ra-stack" style={{ height: `${sum(row) / top * 100}%` }}>{parts.map(([key]) => row[key] > 0 && <i key={key} className={`ra-part--${key}`} style={{ height: `${row[key] / sum(row) * 100}%` }} />)}</span>}
          </button>
        })}</div>
      </div>
      <div className="ra-axis" style={grid}>{rows.map(({ day }) => <span key={day.date} className={`${day.status === 'work' ? '' : 'ra-axis--muted'}${day.date === selected ? ' ra-axis--selected' : ''}`}><small>{shortWeekdays[weekdayOf(day.date)]}</small>{rows.length > 10 ? dayNumber(day.date) : dm(day.date)}</span>)}</div>
      <Tip tip={tip} />
    </div>
    <ul className="ra-legend">{parts.filter(([key]) => !['maintenance', 'outside'].includes(key) || totals[key] > 0).map(([key, label]) => <li key={key}><Swatch kind={key} />{label}<strong>{hours(totals[key])}</strong></li>)}</ul>
  </>
}

// ——— one day ———
function DayView({ kind, id, date, onMove, onClose, onSelectOrder }) {
  const { data: day, stale, error, retry } = useAnalysis(`${resourcePaths[kind]}/${encodeURIComponent(id)}/analysis/day?date=${date}`)
  const [tip, handlers] = useTip(), box = useRef(null), today = todayIso(), words = resourceWords[kind]
  // The day opens below the chart: brought into view when it is off the screen.
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [date, Boolean(day)])
  const time = (value) => Date.parse(value)
  let timeline = null
  if (day && !['none', 'future'].includes(day.status)) {
    const from = time(day.window.start), span = Math.max(HOUR, time(day.window.end) - from), place = (part) => ({ left: `${(time(part.start) - from) / span * 100}%`, width: `${(time(part.end || day.until) - time(part.start)) / span * 100}%` })
    const ticks = Array.from({ length: Math.round(span / HOUR) + 1 }, (_, index) => index), every = ticks.length > 13 ? 2 : 1
    const mark = (part, className, lines, key) => <span key={key} className={`ra-lane-part ${className}`} style={place(part)} tabIndex={0} role="img" aria-label={lines.filter(Boolean).join('. ')} {...handlers(lines)} />
    const reach = (part) => `${clock(part.start)} às ${part.end ? clock(part.end) : 'agora'} · ${hours(part.ms ?? part.durationMs)}`
    timeline = <div className="ra-chart ra-timeline" role="group" aria-label="Linha do tempo do dia">
      <div className="ra-lane ra-lane--stops"><span className="ra-lane-name">{kind === 'machine' ? 'Paradas' : 'Sem uso'}</span><div className="ra-lane-track"><Shades day={day} place={place} />{day.idle.map((part) => mark(part, 'ra-part--idle', [words.stopped, reach(part), `Motivo: ${part.reason}`], part.start))}{day.maintenance.map((part) => mark(part, 'ra-part--maintenance', ['Em manutenção', reach(part), part.reason], `m${part.start}`))}</div></div>
      {day.people.map((person) => <div className="ra-lane" key={person.name}><span className="ra-lane-name" title={upper(person.name)}>{upper(person.name)}</span><div className="ra-lane-track"><Shades day={day} place={place} />{person.parts.map((part) => mark(part, 'ra-part--within', [upper(person.name), reach(part), `${part.orderCode} · ${upper(part.title)}`, part.stageName], part.start))}</div></div>)}
      <div className="ra-lane ra-lane--axis"><span /><div className="ra-lane-ticks">{ticks.map((tick) => tick % every === 0 && <span key={tick} style={{ left: `${tick * HOUR / span * 100}%` }}>{new Date(from + tick * HOUR - 3 * HOUR).getUTCHours()}h</span>)}</div></div>
      <Tip tip={tip} />
    </div>
  }
  const totals = day?.totals
  return <section className={`ra-card ra-day${stale && day ? ' ra-stale' : ''}`} ref={box} aria-label={`Uso no dia ${dateBr(date)}`}>
    <header className="ra-card-heading"><div><h2>{periodTitle('day', { start: date, end: date }, today)}</h2>{day?.holiday && <p>Feriado: {day.holiday}</p>}</div>
      <div className="ra-day-actions"><button type="button" className="ra-step" aria-label="Dia anterior" title="Dia anterior" onClick={() => onMove(addDays(date, -1))}><ChevronLeft size={18} /></button><button type="button" className="ra-step" aria-label="Próximo dia" title="Próximo dia" disabled={date >= today} onClick={() => onMove(addDays(date, 1))}><ChevronRight size={18} /></button><button type="button" className="ra-step" aria-label="Fechar o dia" title="Fechar o dia" onClick={onClose}><X size={18} /></button></div>
    </header>
    {error && <Failure error={error} retry={retry} />}
    {!day ? !error && <p role="status">Carregando o dia...</p> : day.status === 'none' ? <p className="ra-empty">Dia anterior ao primeiro registro do sistema.</p> : <>
      <dl className="ra-facts">
        <div><dt>Horas de uso</dt><dd>{hours(totals.used)}</dd></div>
        <div><dt>Período de uso</dt><dd>{totals.first ? `${clock(totals.first)} às ${totals.active ? 'agora' : clock(totals.last)}` : '—'}</dd></div>
        <div><dt>Ocupação do expediente</dt><dd>{percent(totals.occupancy)}</dd></div>
        <div><dt>{words.stopped}</dt><dd>{hours(totals.idle)}</dd></div>
        <div><dt>Fora do expediente</dt><dd>{hours(totals.outside + totals.lunch)}</dd></div>
        <div><dt>OS atendidas</dt><dd>{totals.orders}</dd></div>
        <div><dt>Peças</dt><dd>{totals.pieces.toLocaleString('pt-BR')}</dd></div>
      </dl>
      {timeline}
      {day.sessions.length > 0 && <div className="ra-table-scroll"><table className="ra-table" aria-label="Registros do dia"><thead><tr><th>Colaborador</th><th>Início</th><th>Fim</th><th>Duração</th><th>OS</th><th>Etapa</th><th>Encerramento</th></tr></thead>
        <tbody>{day.sessions.map((row, index) => <tr key={index}><td data-label="Colaborador"><strong>{upper(row.employeeName)}</strong>{row.manualBy && <small>Lançado por {upper(row.manualBy)}</small>}</td><td data-label="Início">{clock(row.start)}</td><td data-label="Fim">{row.end ? clock(row.end) : 'agora'}</td><td data-label="Duração">{hours(row.durationMs)}</td><td data-label="OS"><button type="button" className="ra-link" title={`Abrir a ${row.orderCode}`} onClick={() => onSelectOrder?.(row.orderCode)}>{row.orderCode}</button><small>{upper(row.title)}</small></td><td data-label="Etapa">{row.stageName || '—'}{row.pieces > 0 && <small>{plural(row.pieces, 'peça', 'peças')}</small>}</td><td data-label="Encerramento">{row.ending}</td></tr>)}</tbody></table></div>}
      {!day.sessions.length && <p className="ra-empty">Nenhuma utilização registrada neste dia.</p>}
      {day.idle.length > 0 && <div className="ra-stops"><h3>{words.stopped}</h3><ul>{day.idle.map((part) => <li key={part.start}><span>{clock(part.start)} às {clock(part.end)}</span><strong>{hours(part.ms)}</strong><span>{part.reason}</span></li>)}</ul></div>}
    </>}
  </section>
}
// The lunch and the hours outside the schedule, behind the marks of the day.
function Shades({ day, place }) {
  const edges = day.work.length ? [{ start: day.window.start, end: day.work[0].start }, ...day.lunch, { start: day.work.at(-1).end, end: day.window.end }] : [day.window]
  return edges.filter((part) => Date.parse(part.end) > Date.parse(part.start)).map((part) => <span key={part.start} className="ra-lane-shade" style={place(part)} />)
}

// ——— the curve of the day and the map of the week ———
function Curve({ pattern, kind }) {
  const [tip, handlers] = useTip()
  const { curve, occupancy, insights } = pattern, count = curve.length, words = resourceWords[kind]
  const top = [0.25, 0.5, 0.75, 1].find((value) => value >= Math.max(0.05, ...curve.map((slot) => slot.occupancy || 0))) || 1
  const x = (index) => index / count * 100, y = (value) => 100 - (value || 0) / top * 100
  // One line per block of work: it stops at the lunch.
  const blocks = []
  curve.forEach((slot, index) => {
    if (slot.kind !== 'work') return
    const last = blocks.at(-1)
    if (last && last.at(-1).index === index - 1) last.push({ index, value: slot.occupancy })
    else blocks.push([{ index, value: slot.occupancy }])
  })
  const line = (block) => [`M${x(block[0].index)},${y(block[0].value)}`, ...block.map((point) => `L${x(point.index + 0.5)},${y(point.value)}`), `L${x(block.at(-1).index + 1)},${y(block.at(-1).value)}`].join(' ')
  const area = (block) => `${line(block)} L${x(block.at(-1).index + 1)},100 L${x(block[0].index)},100 Z`
  const span = (from, to) => ({ left: `${x(from)}%`, width: `${x(to - from)}%` })
  const first = curve[0].slot, lunch = curve.findIndex((slot) => slot.kind === 'lunch'), lunchSlots = curve.filter((slot) => slot.kind === 'lunch').length
  const idle = insights.filter((item) => item.kind === 'idle' && item.from != null)
  return <><div className="ra-chart" role="img" aria-label={`Curva de uso ao longo do dia. ${insights.map((item) => item.text).join(' ')}`}>
    <div className="ra-plot ra-plot--curve">
      {idle.map((item) => <span key={item.from} className="ra-idle-band" style={span(item.from - first, item.to - first)} />)}
      {lunch >= 0 && <span className="ra-lunch-band" style={span(lunch, lunch + lunchSlots)}><small>Almoço</small></span>}
      {[1, 0.5, 0].map((share) => <div key={share} className="ra-gridline" style={{ bottom: `${share * 100}%` }}><span>{percent(top * share)}</span></div>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{blocks.map((block) => <g key={block[0].index}><path className="ra-curve-area" d={area(block)} /><path className="ra-curve-line" d={line(block)} vectorEffect="non-scaling-stroke" /></g>)}</svg>
      {occupancy != null && <div className="ra-average" style={{ bottom: `${Math.min(100, occupancy / top * 100)}%` }}><span>média {percent(occupancy)}</span></div>}
      <div className="ra-curve-hits" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>{curve.map((slot) => <span key={slot.slot} {...handlers(slot.kind === 'lunch' ? [`${slot.start} às ${slot.end}`, 'Almoço', slot.lunchUsed > 0 && `Em uso em ${percent(slot.lunchUsed / slot.lunch)} do tempo`] : [`${slot.start} às ${slot.end}`, `Em uso em ${percent(slot.occupancy)} do tempo`, `Com uso em ${slot.usedDays} de ${plural(slot.days, 'dia', 'dias')}`])}>{slot.kind === 'work' && <i style={{ bottom: `${100 - y(slot.occupancy)}%` }} />}</span>)}</div>
    </div>
    <div className="ra-curve-axis">{curve.map((slot, index) => slot.slot % 2 === 0 && <span key={slot.slot} style={{ left: `${x(index)}%` }}>{slot.start}</span>)}</div>
    <Tip tip={tip} />
  </div>
  <ul className="ra-legend"><li><Swatch kind="within" />Parte do tempo em uso</li>{idle.length > 0 && <li><i className="ra-swatch ra-swatch--idle-band" aria-hidden="true" />{words.usual}</li>}<li><i className="ra-swatch ra-swatch--average" aria-hidden="true" />Média do expediente</li></ul></>
}

const levelOf = (occupancy) => occupancy ? Math.min(5, Math.max(1, Math.ceil(occupancy * 5))) : 0
const levelLabels = ['Sem uso', 'até 20%', '21% a 40%', '41% a 60%', '61% a 80%', 'acima de 80%']
function WeekMap({ pattern }) {
  const [tip, handlers] = useTip()
  return <div className="ra-chart ra-map-box"><table className="ra-map" aria-label="Tempo em uso por dia da semana e horário">
    <thead><tr><th><span className="ra-hidden">Dia</span></th>{pattern.hours.map((hour) => <th key={hour} scope="col">{hour}h</th>)}<th scope="col">Dia</th></tr></thead>
    <tbody>{pattern.map.map((row) => <tr key={row.weekday}><th scope="row"><span className="ra-map-long">{row.name}</span><span className="ra-map-short" aria-hidden="true">{shortWeekdays[row.weekday]}</span></th>
      {row.cells.map((cell) => cell.kind === 'work'
        ? <td key={cell.hour}><span className="ra-cell" data-level={levelOf(cell.occupancy)} {...handlers([`${row.name}, ${cell.hour}h às ${cell.hour + 1}h`, `Em uso em ${percent(cell.occupancy)} do tempo`, `Com uso em ${cell.usedDays} de ${plural(row.days, 'dia', 'dias')}`])}>{percent(cell.occupancy)}</span></td>
        : <td key={cell.hour}><span className={`ra-cell ra-cell--${cell.kind}`} title={cell.kind === 'lunch' ? 'Almoço' : 'Fora do expediente'} /></td>)}
      <td><strong>{percent(row.occupancy)}</strong></td></tr>)}</tbody>
  </table>
  <ul className="ra-legend ra-legend--levels">{levelLabels.map((label, level) => <li key={level}><i className="ra-swatch ra-cell" data-level={level} aria-hidden="true" />{label}</li>)}</ul>
  <Tip tip={tip} /></div>
}

export function Insights({ items, limit = Infinity }) {
  return <ul className="ra-insights">{items.slice(0, limit).map((item, index) => <li key={index} className={`ra-insight ra-insight--${item.kind}`}><strong>{item.text}</strong>{item.detail && <span>{item.detail}</span>}</li>)}</ul>
}

// ——— the lists ———
// Name, value and a bar relative to the largest.
function BarRow({ position, name, value, detail, share, self, onOpen, openLabel }) {
  return <li className={`ra-bar-row${self ? ' ra-bar-row--self' : ''}`}>
    <span className="ra-bar-text">{position && <b>{position}</b>}{onOpen ? <button type="button" className="ra-link" title={openLabel} onClick={onOpen}>{name}</button> : <strong>{name}</strong>}</span>
    <span className="ra-bar-value"><strong>{value}</strong>{detail && <small>{detail}</small>}</span>
    <span className="ra-bar-track"><i className={self || self == null ? 'ra-part--within' : 'ra-bar-other'} style={{ width: `${Math.min(100, (share || 0) * 100)}%` }} /></span>
  </li>
}
export function Ranking({ report, onOpen }) {
  const { ranking, resource, kind } = report, words = resourceWords[kind], max = ranking.top[0]?.ms || 1
  const row = (item) => <BarRow key={item.id} position={`${item.position}º`} name={upper(item.name)} value={hours(item.ms)} detail={`${percent(item.occupancy)} do expediente`} share={item.ms / max} self={item.self} onOpen={onOpen && !item.self && !item.removed ? () => onOpen(item.id) : undefined} openLabel={`Abrir a análise de ${upper(item.name)}`} />
  const between = ranking.below ? ranking.below.position - 6 : 0
  return <ol className="ra-bars" aria-label={words.ranking}>
    {ranking.top.map(row)}
    {ranking.gap && <li className="ra-bar-gap" title={`${plural(between, `${words.one} entre o 5º e o ${ranking.below.position}º lugar`, `${words.many} entre o 5º e o ${ranking.below.position}º lugar`)}`}><MoreHorizontal size={20} aria-hidden="true" /><span className="ra-hidden">{plural(between, words.one, words.many)} entre o 5º e o {ranking.below.position}º lugar</span></li>}
    {ranking.below && row(ranking.below)}
    {!ranking.own && <li className="ra-bar-row ra-bar-row--self"><span className="ra-bar-text"><b>—</b><strong>{upper(resource.name)}</strong></span><span className="ra-bar-value"><small>Sem uso no período</small></span></li>}
  </ol>
}
export function People({ people, limit = 8 }) {
  const [all, setAll] = useState(false), shown = all ? people : people.slice(0, limit)
  if (!people.length) return <p className="ra-empty">Nenhuma utilização registrada no período.</p>
  return <><ol className="ra-bars">{shown.map((person, index) => <BarRow key={person.id ?? person.name} position={`${index + 1}º`} name={upper(person.name)} value={hours(person.ms)} detail={[percent(person.share), plural(person.days, 'dia', 'dias'), person.pieces > 0 && plural(person.pieces, 'peça', 'peças')].filter(Boolean).join(' · ')} share={person.ms / people[0].ms} />)}</ol>
    {people.length > limit && <button type="button" className="ra-more" onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Mostrar todos (${people.length})`}</button>}</>
}

const codeCell = (row) => <strong className="registry-work-code">{row.code}</strong>
const orderColumns = [
  { key: 'code', label: 'OS', value: (row) => row.code, numeric: true, cell: codeCell },
  { key: 'title', label: 'Título', value: (row) => row.title, cell: (row) => upper(row.title), wide: true },
  { key: 'stages', label: 'Etapas', value: (row) => row.stages.join(', ') },
  { key: 'people', label: 'Colaboradores', value: (row) => row.people.join(', '), cell: (row) => upper(row.people.join(', ')) },
  { key: 'ms', label: 'Horas de uso', value: (row) => row.ms, numeric: true, cell: (row) => hours(row.ms) },
  { key: 'pieces', label: 'Peças', value: (row) => row.pieces, numeric: true, cell: (row) => row.pieces ? row.pieces.toLocaleString('pt-BR') : '' },
  { key: 'lastAt', label: 'Último uso', value: (row) => row.lastAt, numeric: true, cell: (row) => row.active ? 'Em uso agora' : moment(row.lastAt) },
]
const plannedColumns = [
  { key: 'code', label: 'OS', value: (row) => row.code, numeric: true, cell: codeCell },
  { key: 'title', label: 'Título', value: (row) => row.title, cell: (row) => upper(row.title), wide: true },
  { key: 'planned', label: 'Previsto', value: (row) => row.planned || null, numeric: true, cell: (row) => row.planned ? hours(row.planned) : 'Sem previsão' },
  { key: 'real', label: 'Realizado', value: (row) => row.real, numeric: true, cell: (row) => hours(row.real) },
  { key: 'difference', label: 'Diferença', value: (row) => row.difference, numeric: true, cell: (row) => row.difference == null ? '' : <Difference ms={row.difference} rate={row.rate} /> },
  { key: 'finished', label: 'Situação', value: (row) => row.finished ? 'Concluída' : 'Em produção' },
]
const Difference = ({ ms, rate }) => Math.abs(ms) < 60000 ? 'Igual ao previsto' : <span className={`ra-difference ra-difference--${ms > 0 ? 'over' : 'under'}`}>{hours(Math.abs(ms))} {ms > 0 ? 'a mais' : 'a menos'}<small>{percent(rate)} do previsto</small></span>

export const Failure = ({ error, retry }) => <div className="ra-error"><p role="alert">{error}</p><button type="button" onClick={retry}>Tentar novamente</button></div>
export function Tile({ label, value, children }) { return <div className="ra-tile"><span>{label}</span><strong>{value}</strong>{children}</div> }
function Change({ now, before, text }) {
  if (!before) return <small>Sem uso no período anterior</small>
  const change = Math.round((now - before) / before * 100), Icon = change > 0 ? ArrowUp : ArrowDown
  return <small>{change ? <><Icon size={12} aria-hidden="true" />{Math.abs(change)}% {change > 0 ? 'a mais' : 'a menos'}</> : 'Igual'} que {text}</small>
}
export function CurrentUse({ report }) {
  if (report.inUse.length) return <p className="ra-now ra-now--use"><i aria-hidden="true" />Em uso agora por {report.inUse.map((item) => `${upper(item.employeeName)} (${item.orderCode})`).join(', ')}</p>
  if (report.resource.maintenance) return <p className="ra-now ra-now--maintenance"><Wrench size={14} aria-hidden="true" />Em manutenção desde {moment(report.resource.maintenance.since)}{report.resource.maintenance.reason && ` · ${report.resource.maintenance.reason}`}</p>
  return <p className="ra-now">{report.lastUse ? `Último uso em ${moment(report.lastUse.at)} por ${upper(report.lastUse.employeeName)} (${report.lastUse.orderCode})` : 'Nenhum uso registrado'}</p>
}

const MODES = [['month', 'Mês'], ['week', 'Semana']]
export default function ResourceAnalysis({ kind, view, onChange, onOpen, onBack, onSelectOrder }) {
  const words = resourceWords[kind], today = todayIso(), id = view.id
  const mode = view.mode === 'week' ? 'week' : 'month', anchor = view.anchor || today, range = rangeOf(mode, anchor)
  const base = `${resourcePaths[kind]}/${encodeURIComponent(id)}/analysis`
  const { data: report, stale, error, retry } = useAnalysis(`${base}?start=${range.start}&end=${range.end}`)
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState('')
  const current = range.start <= today && today <= range.end
  const move = (by) => onChange({ anchor: mode === 'week' ? addDays(range.start, 7 * by) : shiftMonth(range.start, by), day: null })
  // From the month to a week: the one of the day chosen, of today or the first of the month.
  const changeMode = (next) => onChange({ mode: next, anchor: view.day || (current ? null : range.start) })
  const pickDay = (day) => onChange({ day, ...(day < range.start || day > range.end ? { anchor: day } : {}) })
  async function download(format) {
    setExporting(true); setExportError('')
    try {
      const response = await fetch(`/api${base}/export`, { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...range, kind: format, base: patternBase }) })
      if (!response.ok) throw await fileError(response, 'exportar')
      downloadBlob(await response.blob(), fileNameOf(response) || `Análise.${format === 'excel' ? 'xlsx' : 'pdf'}`)
    } catch (caught) { setExportError(caught.message) } finally { setExporting(false) }
  }
  // A week has too few days for a pattern: it starts from the last 90 days; a month, from the month itself when it can.
  const patternBase = view.base || (report && report.patterns.period.workingDays >= 10 ? 'period' : 'recent')
  const back = <button type="button" className="ra-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{words.back}</button>
  if (!report) return <div className="resource-analysis">{back}{error ? <Failure error={error} retry={retry} /> : <p role="status">Carregando a análise...</p>}</div>

  const { totals, previous, resource, value, ranking } = report, pattern = report.patterns[patternBase]
  const beforeText = previous ? mode === 'week' ? previous.partial ? 'o mesmo período da semana anterior' : 'a semana anterior' : previous.partial ? `${dm(previous.start)} a ${dm(previous.end)}` : periodTitle('month', previous).toLowerCase() : ''
  const patternText = pattern.start ? `${dateBr(pattern.start)} a ${dateBr(pattern.end)} · ${plural(pattern.workingDays, 'dia', 'dias')} de expediente` : 'Sem registros no período'
  return <div className="resource-analysis">
    {back}
    <header className="ra-heading"><div><h1>{upper(resource.name)}</h1><p>{[resource.type, resource.sector, resource.hourlyRate > 0 && `${money(resource.hourlyRate)} por hora`].filter(Boolean).join(' · ')}</p><CurrentUse report={report} /></div>
      <ExportMenu options={[{ key: 'pdf', label: 'PDF', detail: 'Gráficos e tabelas', format: 'pdf' }, { key: 'excel', label: 'Excel', detail: 'Tabelas com horas e valores', format: 'excel' }]} onExport={download} disabled={exporting || stale} busy={exporting ? 'Exportando...' : ''} /></header>
    <div className="ra-toolbar"><div className="ra-modes" role="group" aria-label="Período da análise">{MODES.map(([key, label]) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => changeMode(key)}>{label}</button>)}</div>
      <div className="ra-period"><button type="button" className="ra-step" aria-label={mode === 'week' ? 'Semana anterior' : 'Mês anterior'} title={mode === 'week' ? 'Semana anterior' : 'Mês anterior'} onClick={() => move(-1)}><ChevronLeft size={18} /></button><strong>{periodTitle(mode, range, today)}</strong><button type="button" className="ra-step" aria-label={mode === 'week' ? 'Próxima semana' : 'Próximo mês'} title={mode === 'week' ? 'Próxima semana' : 'Próximo mês'} disabled={current || range.start > today} onClick={() => move(1)}><ChevronRight size={18} /></button>{!current && <button type="button" className="ra-step ra-step--text" onClick={() => onChange({ anchor: null, day: null })}>{mode === 'week' ? 'Esta semana' : 'Mês atual'}</button>}</div></div>
    {(error || exportError) && <Failure error={error || exportError} retry={error ? retry : () => setExportError('')} />}
    <div className={`ra-content${stale ? ' ra-stale' : ''}`} aria-busy={stale}>
      <div className="ra-tiles">
        <Tile label="Horas de uso" value={hours(totals.used)}>{previous ? <Change now={totals.used} before={previous.used} text={`${beforeText} (${hours(previous.used)})`} /> : <small>Sem registros do período anterior</small>}</Tile>
        <Tile label="Ocupação do expediente" value={percent(totals.occupancy)}><small>{previous && previous.occupancy != null ? `${percent(previous.occupancy)} no período anterior` : `${plural(totals.workingDays, 'dia', 'dias')} de expediente`}</small></Tile>
        <Tile label={words.stopped} value={hours(totals.idle)}><small>{totals.unusedDays ? `${plural(totals.unusedDays, 'dia', 'dias')} sem nenhum uso` : totals.workingDays ? 'Com uso em todos os dias' : 'Sem expediente no período'}</small></Tile>
        <Tile label="Fora do expediente" value={hours(totals.outside + totals.lunch)}><small>{totals.lunch > 0 ? `${hours(totals.lunch)} durante o almoço` : 'Inclui o uso durante o almoço'}</small></Tile>
        <Tile label="Posição no ranking" value={ranking.own ? `${ranking.own.position}º` : '—'}><small>{ranking.own ? `de ${plural(ranking.total, words.one, words.many)}` : 'Sem uso no período'}</small></Tile>
        <Tile label="Valor das horas de uso" value={value.rate ? money(value.used) : '—'}><small>{value.rate ? `${words.idleValue}: ${money(value.idle)}` : 'Sem valor/hora no cadastro'}</small></Tile>
      </div>
      <section className="ra-card"><header className="ra-card-heading"><div><h2>Uso por dia</h2><p>{[`${plural(totals.usedDays, 'dia', 'dias')} com uso`, plural(totals.orders, 'OS', 'OS'), plural(totals.people, 'colaborador', 'colaboradores'), totals.pieces > 0 && plural(totals.pieces, 'peça', 'peças'), totals.usedDays > 0 && `média de ${hours(totals.averageMs)} por dia de uso`].filter(Boolean).join(' · ')}</p></div></header>
        <Days report={report} selected={view.day} onPick={(day) => pickDay(day === view.day ? null : day)} />
        <p className="ra-note">Selecione um dia para ver os detalhes. Expediente: {report.schedule}.{report.recordsFrom && ` O sistema tem registros a partir de ${dateBr(report.recordsFrom)}.`}</p></section>
      {view.day && <DayView kind={kind} id={id} date={view.day} onMove={pickDay} onClose={() => onChange({ day: null })} onSelectOrder={onSelectOrder} />}
      <section className="ra-card"><header className="ra-card-heading"><div><h2>Curva de uso</h2><p>{patternText}</p></div><div className="ra-modes ra-modes--small" role="group" aria-label="Dias da curva de uso">{[['period', mode === 'week' ? 'Semana' : 'Mês'], ['recent', 'Últimos 90 dias']].map(([key, label]) => <button key={key} type="button" aria-pressed={patternBase === key} onClick={() => onChange({ base: key })}>{label}</button>)}</div></header>
        <Insights items={pattern.insights} />
        {pattern.usedDays > 0 && <><Curve pattern={pattern} kind={kind} /><h3 className="ra-subtitle">Uso por dia da semana e horário</h3><WeekMap pattern={pattern} /></>}</section>
      <div className="ra-pair">
        <section className="ra-card"><header className="ra-card-heading"><h2>{words.ranking}</h2></header><Ranking report={report} onOpen={onOpen} /></section>
        <section className="ra-card"><header className="ra-card-heading"><h2>Quem mais utiliza</h2></header><People people={report.people} /></section>
      </div>
      <section className="ra-card ra-records"><header className="ra-card-heading"><div><h2>OS atendidas</h2><p>{plural(report.orders.length, 'OS', 'OS')} no período</p></div></header>
        <RecordsTable rows={report.orders.map((row) => ({ ...row, key: row.code }))} columns={orderColumns} label="OS atendidas" empty="Nenhuma OS no período." onOpen={onSelectOrder && ((row) => onSelectOrder(row.code))} openLabel={(row) => `Abrir a ${row.code}`} /></section>
      <section className="ra-card ra-records"><header className="ra-card-heading"><div><h2>Previsto e realizado</h2><p>{report.planned.planned ? `Previsto: ${hours(report.planned.planned)} · Realizado: ${hours(report.planned.real)}${report.planned.unplanned ? ` · ${report.planned.unplanned} OS sem previsão` : ''}.` : `Nenhuma OS do período tem tempo previsto para ${kind === 'machine' ? 'esta máquina' : 'este serviço'}.`} O realizado considera todo o tempo da OS, inclusive antes do período.</p></div></header>
        <RecordsTable rows={report.planned.rows.map((row) => ({ ...row, key: row.code }))} columns={plannedColumns} label="Previsto e realizado" empty="Nenhuma OS no período." onOpen={onSelectOrder && ((row) => onSelectOrder(row.code))} openLabel={(row) => `Abrir a ${row.code}`} /></section>
      <div className={kind === 'machine' ? 'ra-pair' : 'ra-single'}>
        <section className="ra-card"><header className="ra-card-heading"><div><h2>{words.reasons}</h2><p>Tempo no expediente até o próximo uso, pelo motivo do último encerramento</p></div></header>
          {report.stops.length ? <ol className="ra-bars">{report.stops.map((stop) => <BarRow key={stop.reason} name={stop.reason} value={hours(stop.ms)} detail={stop.kind === 'none' || stop.kind === 'late' ? plural(stop.count, 'dia', 'dias') : plural(stop.count, 'vez', 'vezes')} share={stop.ms / Math.max(1, report.stops[0].ms)} self={false} />)}</ol> : <p className="ra-empty">{words.missing}</p>}</section>
        {kind === 'machine' && <section className="ra-card"><header className="ra-card-heading"><div><h2>Manutenções</h2><p>{report.maintenance.length ? `${plural(report.maintenance.length, 'período', 'períodos')} · ${hours(totals.maintenance)} do expediente` : 'Períodos em manutenção'}</p></div></header>
          {report.maintenance.length ? <ul className="ra-maintenance">{report.maintenance.map((row) => <li key={row.start}><strong>{row.reason || 'Sem motivo informado'}</strong><span>{moment(row.start)} até {row.end ? moment(row.end) : 'agora'} · {hours(row.lost)} do expediente</span>{(row.startedBy || row.endedBy) && <small>{[row.startedBy && `Iniciada por ${upper(row.startedBy)}`, row.endedBy && `encerrada por ${upper(row.endedBy)}`].filter(Boolean).join(', ')}</small>}</li>)}</ul> : <p className="ra-empty">Nenhuma manutenção no período.</p>}</section>}
      </div>
    </div>
  </div>
}
