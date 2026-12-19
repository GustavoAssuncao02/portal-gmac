import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSavedState } from './savedListState.js'
import { AlertTriangle, ArrowLeft, CalendarClock, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FileText, Gauge, History, ListChecks, Lock, Package, Plus, Trash2, Truck, Wrench, X } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { backdropClose } from './dialogBackdrop.js'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { DAY_MS, SLOT_MS, WORK_HOURS, addDays, blockEnd, blockOccupancy, blockStart, canBePassed, clashWith, clockTime, dayStart, firstFree, holdReason, localDay, operatorQueue, placeEmergency, planningSnapshot, resourceKey, workHoursText, workPieces } from '../server/planningRules.js'
import { offDays } from '../server/holidays.js'
import { HolidayQuestions, HolidaysModal, MovesModal, movedText, touchedDays } from './PlanningAdjustments.jsx'
import { PassingQueue, PassingSummary, passAfter, passBefore, queueOf } from './PlanningPassing.jsx'
import { SortableRows, SortHeader } from './RegistryList.jsx'
import './adminTools.css'
import './planning.css'
import FactoryMap from './FactoryMap.jsx'
import { upper } from './displayCase.js'
import { CalendarGrid } from './CalendarGrid.jsx'
import { calendarWeekdays, dayTitle, monthDays, monthTitle, shiftDay, shiftMonth, shortMonth, sundayOf } from './calendarDays.js'
import { amountsText, byDeliveryDay, deliveryTotals, kindsText, openDeliveries } from './deliveryCalendar.js'
import { quantityLabel } from '../server/quantityUnits.js'

const HOUR_WIDTH = 88
const PX_PER_MINUTE = HOUR_WIDTH / 60
const statusLabels = { planned: 'Planejado', running: 'Em execução', done: 'Concluído', late: 'Atrasado' }
const weekDays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const duration = (minutes) => { const value = Math.max(0, Math.round(minutes)); const hours = Math.floor(value / 60), rest = value % 60; return hours ? `${hours}h${rest ? String(rest).padStart(2, '0') : ''}` : `${rest}min` }
const percent = (value) => `${Math.round(value * 100)}%`
const weekStart = (date) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7))
const longDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const shortDate = (date) => date.split('-').reverse().slice(0, 2).join('/')
const monthLabel = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const slots = Array.from({ length: 96 }, (_, index) => `${String(Math.floor(index / 4)).padStart(2, '0')}:${String(index % 4 * 15).padStart(2, '0')}`)
// Minutes of a block (or a real interval) inside one day.
const overlap = (start, end, from) => Math.max(0, Math.min(end, from + DAY_MS) - Math.max(start, from)) / 60000
const placedAt = (block, start) => ({ ...block, start, end: new Date(Date.parse(start) + block.minutes * 60000).toISOString() })

function rangeOf(view, date) {
  if (view === 'day') return [date, date]
  if (view === 'week') return [weekStart(date), addDays(weekStart(date), 6)]
  // The month (and Entregas) from Sunday, like the other calendars of the portal (2026-11-24).
  const start = sundayOf(`${date.slice(0, 8)}01`)
  return [start, addDays(start, 41)]
}

// The planning of the machines: a calendar (day, week, month) of blocks — one stage of one OS on one machine or labor
// service — read again every 10 seconds, with the real work drawn over it.
// `renderOrder(code, back)` draws the whole OS (the same view of the Ordem de serviço screen) inside the block window.
// `orders` (the OS of the portal) fill Entregas: the open OS on their delivery day.
export default function PlanningScreen({ Sidebar, WorkspaceTabs, navigationProps, renderOrder, orders = [], ordersLoading = false }) {
  const [view, setView] = useSavedState('planning', 'view', 'day')
  // Empty = today, by the clock of the server: the screen follows it and turns the day by itself at midnight.
  const [chosenDate, setChosenDate] = useSavedState('planning', 'day', '')
  const [serverDay, setServerDay] = useState(() => localDay(Date.now()))
  const date = chosenDate || serverDay
  const setDate = (day) => setChosenDate(day === serverDay ? '' : day)
  const [sector, setSector] = useSavedState('planning', 'sector', '')
  const [machine, setMachine] = useSavedState('planning', 'machine', '')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [selectedAt, setSelectedAt] = useState(null)
  const [editing, setEditing] = useState(null)
  // What Planejar OS saved at another time than it showed (the agenda changed while it was open).
  const [notice, setNotice] = useState('')
  useEffect(() => { if (editing) setNotice('') }, [editing])
  const [preview, setPreview] = useState('')
  const [fit, setFit] = useState(null)
  const [kind, setKind] = useSavedState('planning', 'kind', '')
  const [orderOpen, setOrderOpen] = useState(null)
  // Feriados ('holidays') or Ajustes automáticos ('moves').
  const [tool, setTool] = useState(null)
  const [from, to] = rangeOf(view, date)
  const request = useRef(0)
  // Blocks dragged on the agenda that the server has not confirmed yet: they stay where they were dropped, even when a
  // reading of the plan that started before the move arrives later.
  const moving = useRef(new Map())
  const withMoves = (result) => result && moving.current.size ? { ...result, blocks: result.blocks.map((block) => moving.current.has(block.id) ? placedAt(block, moving.current.get(block.id)) : block) } : result

  async function refresh() {
    const id = ++request.current
    try {
      const result = await payableRequest(`/planning?from=${from}&to=${to}`)
      if (id !== request.current) return
      setData(withMoves(result)); setServerDay(localDay(result.now)); setError('')
    } catch (caught) { if (id === request.current) setError(caught.message) }
  }
  // The block goes to its new place at once and the server confirms behind; if it refuses, the block goes back and the
  // reason shows. A clash with another block of the machine already on the screen is refused here, without moving.
  async function moveBlock(block, start) {
    const end = start + block.minutes * 60000
    const clash = block.resourceType === 'machine' && heldClash([...data.blocks, ...(data.holding || [])].filter((item) => item.id !== block.id && resourceKey(item.resourceType, item.resourceId) === resourceKey(block.resourceType, block.resourceId)), data.now, start, end)
    if (clash) return setError(`Horário indisponível para a ${block.orderCode} (etapa ${block.stageName}) às ${clockTime(start)}. ${holdReason(block.resourceName, clash.block, clash, start)}`)
    const target = new Date(start).toISOString()
    moving.current.set(block.id, target)
    setData(withMoves); setError('')
    try {
      await payableRequest(`/planning/blocks/${block.id}`, 'PUT', { orderCode: block.orderCode, stageCode: block.stageCode, resourceType: block.resourceType, resourceId: block.resourceId, start: target, minutes: block.minutes, quantity: block.quantity })
    } catch (caught) {
      // A newer drag of the same block takes over: only the latest move puts it back.
      if (moving.current.get(block.id) !== target) return
      moving.current.delete(block.id)
      setData((current) => current && { ...current, blocks: current.blocks.map((item) => item.id === block.id ? placedAt(item, block.start) : item) })
      return setError(caught.message)
    }
    if (moving.current.get(block.id) === target) moving.current.delete(block.id)
    refresh()
  }
  useEffect(() => {
    setData((current) => current && current.from === from && current.to === to ? current : null)
    refresh()
    return pollWhileVisible(refresh, 10000)
  }, [from, to])
  useEffect(() => { setSelectedAt(null); setFit(null) }, [date, view])

  const today = localDay(data?.now ?? Date.now())
  const now = data?.now ?? Date.now()
  const resources = useMemo(() => (data?.resources || []).filter((item) => (!sector || item.sectors.includes(sector)) && (!machine || resourceKey(item.type, item.id) === machine)), [data, sector, machine])
  const machines = resources.filter((item) => item.type === 'machine')
  const keys = new Set(resources.map((item) => resourceKey(item.type, item.id)))
  const blocks = (data?.blocks || []).filter((block) => keys.has(resourceKey(block.resourceType, block.resourceId)))
  // An OS is listed whole when any of its stages belongs to the sector (by the group of the stage or the sector of its machine).
  const inSector = new Set((data?.backlog || []).filter((row) => !sector || row.group === sector || (data?.resources || []).some((item) => row.suggested && item.type === row.suggested.type && item.id === String(row.suggested.id) && item.sectors.includes(sector))).map((row) => row.orderCode))
  const backlog = (data?.backlog || []).filter((row) => inSector.has(row.orderCode))
  const allSectors = data?.sectors || []
  const monthly = view === 'month' || view === 'deliveries'
  const move = (days) => setDate(monthly ? addDays(`${date.slice(0, 8)}01`, days > 0 ? 32 : -1).slice(0, 8) + '01' : addDays(date, days * (view === 'week' ? 7 : 1)))
  const openDay = (day) => { setDate(day); setView('day') }

  return <div className="dashboard-shell admin-tools-shell planning-shell"><Sidebar {...navigationProps} /><main className="admin-tools-main planning-main"><WorkspaceTabs {...navigationProps} />
    <header className="planning-heading">
      <div><h1>Planejamento</h1><p>Organize os serviços por máquina e acompanhe a execução ao longo do dia.</p></div>
      <div className="planning-heading-actions">
        <button className="admin-tool-button" type="button" disabled={!data} onClick={() => setTool('moves')}><History size={17} aria-hidden="true" />Ajustes automáticos</button>
        <button className="admin-tool-button" type="button" disabled={!data} onClick={() => setTool('holidays')}><CalendarDays size={17} aria-hidden="true" />Feriados</button>
        <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={!data} onClick={() => setEditing({ plan: {} })}><Plus size={17} aria-hidden="true" />Planejar OS</button></div>
    </header>
    <FactoryMap onOpenOrder={renderOrder ? setOrderOpen : null} />
    <div className="planning-toolbar">
      <div className="planning-views" role="group" aria-label="Período">{[['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês'], ['deliveries', 'Entregas']].map(([value, label]) => <button key={value} type="button" className={value === 'deliveries' ? 'planning-view-deliveries' : undefined} aria-pressed={view === value} onClick={() => setView(value)}>{value === 'deliveries' && <Truck size={16} aria-hidden="true" />}{label}</button>)}</div>
      <div className="planning-date"><button type="button" aria-label="Anterior" title="Anterior" onClick={() => move(-1)}><ChevronLeft size={18} /></button><input type="date" aria-label="Data" value={date} onChange={(event) => event.target.value && setDate(event.target.value)} /><button type="button" aria-label="Próximo" title="Próximo" onClick={() => move(1)}><ChevronRight size={18} /></button><button type="button" className="planning-today" onClick={() => setChosenDate('')}>Hoje</button></div>
      <strong className="planning-period">{view === 'day' ? longDate(date) : view === 'week' ? `Semana de ${shortDate(from)} a ${shortDate(to)}` : monthLabel(date)}</strong>
      {view === 'deliveries' ? <div className="planning-filters"><select aria-label="Tipo" value={kind} onChange={(event) => setKind(event.target.value)}><option value="">Serviços e produtos</option><option value="service">Só serviços</option><option value="product">Só produtos</option></select></div> : <div className="planning-filters">
        <select aria-label="Setor" value={sector} onChange={(event) => { setSector(event.target.value); setMachine('') }}><option value="">Todos os setores</option>{allSectors.map((name) => <option key={name} value={name}>{name}</option>)}</select>
        <select aria-label="Máquina" value={machine} onChange={(event) => setMachine(event.target.value)}><option value="">Todas as máquinas</option>{(data?.resources || []).filter((item) => item.type === 'machine' && (!sector || item.sectors.includes(sector))).map((item) => <option key={item.id} value={resourceKey(item.type, item.id)}>{upper(item.name)}</option>)}</select>
      </div>}
    </div>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {notice && <p className="admin-tool-success" role="status">{notice}</p>}
    {!data ? <p className="planning-loading">Carregando planejamento...</p> : <>
      {view === 'deliveries' ? <Deliveries orders={orders} loading={ordersLoading} kind={kind} month={date.slice(0, 7)} today={today} now={now} onMonth={(month) => setDate(`${month}-01`)} onOpen={renderOrder ? setOrderOpen : null} /> : <Indicators view={view} from={from} to={to} date={date} machines={machines} blocks={blocks} now={now} />}
      {view === 'day' && <DayAgenda date={date} today={today} now={now} resources={resources} blocks={blocks} holding={(data.holding || []).filter((block) => keys.has(resourceKey(block.resourceType, block.resourceId)))} actual={data.actual} selectedAt={selectedAt} onSelect={setSelectedAt} onPlan={(fields) => setEditing({ plan: fields })} onEdit={(block) => setEditing({ block })} onMove={moveBlock} />}
      {view === 'week' && <WeekTable from={from} machines={machines} blocks={blocks} today={today} onOpen={openDay} />}
      {view === 'month' && <MonthCalendar from={from} month={date.slice(0, 7)} sectors={sector ? [sector] : allSectors} resources={data.resources} blocks={blocks} today={today} onOpen={openDay} />}
      <div className="planning-lower">
        <Backlog rows={backlog} resources={data.resources} fit={fit} onClearFit={() => setFit(null)} onPlan={(item) => setEditing({ plan: { item, resourceKey: fit?.resourceKey, start: fit?.start } })} />
        <div className="planning-side">
          {view === 'day' && <Snapshot date={date} today={today} now={now} selectedAt={selectedAt} onSelect={setSelectedAt} onNow={() => { setChosenDate(''); setSelectedAt(null) }} resources={resources} blocks={[...blocks, ...(data.holding || []).filter((block) => keys.has(resourceKey(block.resourceType, block.resourceId)))]} actual={data.actual} onFit={setFit} />}
          <OperatorPreview sectors={allSectors} sector={preview || sector || allSectors[0] || ''} onSector={setPreview} resources={data.resources} blocks={data.blocks} now={now} />
        </div>
      </div>
    </>}
    {editing && data && (editing.block
      ? <BlockModal data={data} block={editing.block} renderOrder={renderOrder} onClose={() => { setEditing(null); refresh() }} onSaved={() => { setEditing(null); refresh() }} />
      : <OrderPlanModal data={data} initial={editing.plan} date={date} onClose={() => setEditing(null)} onSaved={(moved) => { setEditing(null); setFit(null); setNotice(moved || ''); refresh() }} />)}
    {tool === 'holidays' && data && <HolidaysModal items={data.holidays || []} today={today} onChanged={(holidays) => { setData((current) => current && { ...current, holidays }); refresh() }} onClose={() => setTool(null)} />}
    {tool === 'moves' && <MovesModal onClose={() => setTool(null)} />}
    {orderOpen && <OrderWindow code={orderOpen} renderOrder={renderOrder} backLabel={null} onBack={() => setOrderOpen(null)} onClose={() => setOrderOpen(null)} />}
  </main></div>
}

function Indicators({ view, from, to, date, machines, blocks, now }) {
  const days = view === 'day' ? [date] : Array.from({ length: Math.round((dayStart(to) - dayStart(from)) / DAY_MS) + 1 }, (_, index) => addDays(from, index))
  const machineKeys = new Set(machines.map((item) => resourceKey(item.type, item.id)))
  const planned = days.reduce((sum, day) => sum + blocks.filter((block) => machineKeys.has(resourceKey(block.resourceType, block.resourceId))).reduce((total, block) => total + overlap(blockStart(block), blockEnd(block), dayStart(day)), 0), 0)
  const capacity = machines.length * days.length * 1440
  const inRange = blocks.filter((block) => blockStart(block) < dayStart(addDays(to, 1)) && blockEnd(block) > dayStart(view === 'day' ? date : from))
  const late = inRange.filter((block) => block.status === 'late')
  return <section className="planning-indicators" aria-label="Indicadores do período">
    <article><Gauge size={22} aria-hidden="true" /><div><span>Ocupação planejada das máquinas</span><strong>{capacity ? percent(planned / capacity) : '—'}</strong><small>{duration(planned)} de {duration(capacity)} · 24 h por dia</small></div></article>
    <article><ListChecks size={22} aria-hidden="true" /><div><span>Blocos planejados</span><strong>{inRange.length}</strong><small>{new Set(inRange.map((block) => block.orderCode)).size} OS</small></div></article>
    <article className="planning-indicator--done"><CheckCircle2 size={22} aria-hidden="true" /><div><span>Concluídos</span><strong>{inRange.filter((block) => block.status === 'done').length} de {inRange.length}</strong><small>{inRange.filter((block) => block.status === 'running').length} em execução agora</small></div></article>
    <article className={late.length ? 'planning-indicator--late' : ''}><AlertTriangle size={22} aria-hidden="true" /><div><span>Atenção</span><strong>{late.length ? `${late.length} ${late.length === 1 ? 'atrasado' : 'atrasados'}` : 'Nada atrasado'}</strong><small>{late.length ? late.slice(0, 2).map((block) => `${block.orderCode} · ${block.stageName}`).join(' · ') : now ? 'Tudo dentro do plano' : ''}</small></div></article>
  </section>
}

// The day of every machine on a 24-hour ruler. A click on the ruler picks a moment (15-minute steps); a click on an
// empty part of a row plans there; a block is moved by dragging it sideways (it stays where it is dropped while the
// server confirms), or opened by a click.
function DayAgenda({ date, today, now, resources, blocks, holding = [], actual, selectedAt, onSelect, onPlan, onEdit, onMove }) {
  const scroller = useRef(null)
  const [drag, setDrag] = useState(null)
  const from = dayStart(date)
  useEffect(() => { if (scroller.current && date === today) scroller.current.scrollLeft = Math.max(0, (now - from) / 60000 * PX_PER_MINUTE - 240) }, [date])
  const minuteAt = (event, element) => Math.min(1425, Math.max(0, Math.round((event.clientX - element.getBoundingClientRect().left) / PX_PER_MINUTE / 15) * 15))
  const machines = resources.filter((item) => item.type === 'machine')
  const groups = [...new Set(machines.map((item) => item.sectors[0] || 'Sem setor'))].map((name) => [name, machines.filter((item) => (item.sectors[0] || 'Sem setor') === name)])
  const services = resources.filter((item) => item.type === 'labor-service' && blocks.some((block) => block.resourceType === item.type && String(block.resourceId) === item.id))
  if (services.length) groups.push(['Serviços (hora homem)', services])
  const width = 24 * HOUR_WIDTH
  function pointerDown(event, block) {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id: block.id, x: event.clientX, shift: 0, moved: false })
  }
  const pointerMove = (event) => setDrag((current) => current && { ...current, shift: Math.round((event.clientX - current.x) / PX_PER_MINUTE / 15) * 15, moved: current.moved || Math.abs(event.clientX - current.x) > 4 })
  function pointerUp(event, block) {
    event.stopPropagation()
    const current = drag
    setDrag(null)
    if (!current?.moved) return onEdit(block)
    if (current.shift) onMove(block, blockStart(block) + current.shift * 60000)
  }
  const nowLeft = date === today ? (now - from) / 60000 * PX_PER_MINUTE : null
  const selectedLeft = selectedAt != null && selectedAt >= from && selectedAt < from + DAY_MS ? (selectedAt - from) / 60000 * PX_PER_MINUTE : null
  return <section className="planning-agenda" aria-labelledby="planning-agenda-title">
    <header><h2 id="planning-agenda-title">Agenda por máquina</h2><p>Planejado × realizado · arraste um bloco para mudar o horário, ou clique num espaço vazio para planejar uma OS nesta máquina.</p>
      <ul className="planning-legend"><li><i className="planning-dot planning-dot--done" />Concluído</li><li><i className="planning-dot planning-dot--running" />Em execução</li><li><i className="planning-dot planning-dot--planned" />Planejado</li><li><i className="planning-dot planning-dot--late" />Atrasado</li><li><i className="planning-dot planning-dot--overrun" />Tempo em atraso</li><li><i className="planning-dot planning-dot--early" />Concluído antes do previsto</li><li><i className="planning-dot planning-dot--actual" />Realizado</li><li><i className="planning-dot planning-dot--past" />Passa do prazo</li></ul></header>
    <div className="planning-scroll" ref={scroller}>
      <div className="planning-grid" style={{ '--timeline-width': `${width}px`, '--hour-width': `${HOUR_WIDTH}px` }}>
        <div className="planning-corner">Máquina / setor</div>
        <div className="planning-ruler" role="slider" tabIndex={0} aria-label="Horário do dia" aria-valuemin={0} aria-valuemax={1425} aria-valuenow={selectedLeft != null ? Math.round(selectedLeft / PX_PER_MINUTE) : 0} aria-valuetext={selectedAt != null ? clockTime(selectedAt) : 'Nenhum horário escolhido'}
          onClick={(event) => onSelect(from + minuteAt(event, event.currentTarget) * 60000)}
          onKeyDown={(event) => { const step = { ArrowRight: 15, ArrowLeft: -15 }[event.key]; if (!step) return; event.preventDefault(); onSelect(Math.min(from + 1425 * 60000, Math.max(from, (selectedAt ?? Math.floor(now / SLOT_MS) * SLOT_MS) + step * 60000))) }}>
          {Array.from({ length: 24 }, (_, hour) => <span key={hour} style={{ left: hour * HOUR_WIDTH }}>{String(hour).padStart(2, '0')}:00</span>)}
          {nowLeft != null && <b className="planning-now-label" style={{ left: nowLeft }}>Agora · {clockTime(now)}</b>}
          {selectedLeft != null && <b className="planning-selected-label" style={{ left: selectedLeft }}>{clockTime(selectedAt)}</b>}
        </div>
        {groups.map(([group, items]) => [<div key={`group-${group}`} className="planning-group"><span>{group}</span></div>, ...items.map((resource) => {
          const own = blocks.filter((block) => block.resourceType === resource.type && String(block.resourceId) === resource.id && overlap(blockStart(block), blockEnd(block), from) > 0)
          const planned = own.reduce((sum, block) => sum + overlap(blockStart(block), blockEnd(block), from), 0)
          const real = actual.filter((item) => item.resourceType === resource.type && item.resourceId === resource.id)
          // From now on, the machine is still held by a late stage (in use, or nobody started it) until it should be free:
          // a band says so, also for a stage planned before this day (2026-11-28). A click opens that stage.
          const held = [...own, ...holding.filter((block) => block.resourceType === resource.type && String(block.resourceId) === resource.id)].flatMap((block) => {
            const hold = blockOccupancy(block, block, now)
            const left = Math.max(now, from, blockEnd(block)), right = hold ? Math.min(hold.end, from + DAY_MS) : 0
            return hold && right > left ? [{ block, left, right, until: hold.end }] : []
          })
          return [<div key={`label-${resource.type}-${resource.id}`} className={`planning-label${resource.maintenance ? ' planning-label--maintenance' : ''}`}>
              <strong>{upper(resource.name)}</strong><span>{resource.sectors.map((name) => <em key={name}>{name}</em>)}</span>
              <small>{resource.maintenance ? <><Wrench size={12} aria-hidden="true" /> Em manutenção</> : `${duration(planned)} planejadas · ${percent(planned / 1440)}`}</small></div>,
            <div key={`track-${resource.type}-${resource.id}`} className={`planning-track${resource.maintenance ? ' planning-track--maintenance' : ''}`} aria-label={`Agenda de ${resource.name}`}
              onClick={(event) => onPlan({ resourceKey: resourceKey(resource.type, resource.id), start: from + minuteAt(event, event.currentTarget) * 60000 })}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); const item = JSON.parse(event.dataTransfer.getData('text/plain') || 'null'); if (item) onPlan({ item, resourceKey: resourceKey(resource.type, resource.id), start: from + minuteAt(event, event.currentTarget) * 60000 }) }}>
              {real.map((item) => { const covered = own.some((block) => block.orderCode === item.orderCode && blockStart(block) < item.end && blockEnd(block) > item.start); return <i key={`${item.orderCode}-${item.start}`} className={`planning-actual${covered ? '' : ' planning-actual--outside'}`} style={{ left: (Math.max(item.start, from) - from) / 60000 * PX_PER_MINUTE, width: Math.max(2, overlap(item.start, item.end, from) * PX_PER_MINUTE) }} title={`${covered ? 'Realizado' : 'Fora do planejamento'}: ${item.employeeName} · ${item.orderCode} · ${clockTime(item.start)}–${item.active ? 'agora' : clockTime(item.end)}`} /> })}
              {held.map(({ block, left, right, until }) => <span key={`${block.id}-held`} className="planning-held" style={{ left: (left - from) / 60000 * PX_PER_MINUTE, width: (right - left) / 60000 * PX_PER_MINUTE }}
                title={`${block.orderCode} · ${block.stageName}: ${block.running ? `em uso${block.workers ? ` por ${block.workers}` : ''}` : 'atrasada, ninguém começou'}. A máquina só fica livre às ${clockTime(until)}.`}
                onClick={(event) => { event.stopPropagation(); onEdit(block) }}><b>{block.running ? 'Em uso' : 'Atrasada'} · {block.orderCode} · livre às {clockTime(until)}</b></span>)}
              {own.map((block) => {
                const start = Math.max(blockStart(block), from), shift = drag?.id === block.id ? drag.shift : 0
                // Past the planned end, a late block grows a red tail up to now; a stage done before the end marks the
                // unused part of the block. Both show their time on hover, of the mark or of the block.
                const end = blockEnd(block), dayEnd = from + DAY_MS
                const overrun = block.status === 'late' && drag?.id !== block.id ? [Math.max(end, from), Math.min(now, dayEnd)] : null
                const early = block.earlyMinutes > 0 && drag?.id !== block.id ? [Math.max(Date.parse(block.doneAt), start), Math.min(end, dayEnd)] : null
                return [<button key={block.id} type="button" className={`planning-block planning-block--${block.status}${block.pastDeadline ? ' planning-block--past' : ''}${drag?.id === block.id ? ' planning-block--dragging' : ''}`} style={{ left: (start - from) / 60000 * PX_PER_MINUTE + shift * PX_PER_MINUTE, width: Math.max(18, overlap(blockStart(block), blockEnd(block), from) * PX_PER_MINUTE - 2) }}
                  title={`${block.orderCode} · ${upper(block.service)} · ${upper(block.stageName)}\n${clockTime(blockStart(block))}–${clockTime(blockEnd(block))} (${duration(block.minutes)}) · ${statusLabels[block.status]}${block.delayMinutes ? ` · ${duration(block.delayMinutes)} de atraso` : ''}${block.earlyMinutes ? ` · ${duration(block.earlyMinutes)} antes do previsto` : ''}${block.pastDeadline ? `\nPassa do prazo de entrega (${shortDate(block.deliveryDay)})` : ''}${block.plan ? `\n${movedText(block)}` : ''}${block.locked ? '\nCadeado: o sistema não move este bloco' : ''}`}
                  onPointerDown={(event) => pointerDown(event, block)} onPointerMove={drag?.id === block.id ? pointerMove : undefined} onPointerUp={(event) => pointerUp(event, block)} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEdit(block) } }}>
                  <strong>{block.locked && <Lock className="planning-lock" size={11} aria-label="Cadeado" />}{block.orderCode} · {upper(block.stageName)}</strong><span>{shift ? `→ ${clockTime(blockStart(block) + shift * 60000)}` : `${clockTime(blockStart(block))}–${clockTime(blockEnd(block))}`}{block.urgency === 'emergency' ? ' · Emergência' : ''}{block.pastDeadline && <b className="planning-past"> · passa do prazo</b>}{block.status === 'late' && block.delayMinutes > 0 && <b> · {duration(block.delayMinutes)} de atraso</b>}{block.status === 'running' && ` · ${block.progress}%`}</span>
                  {block.status === 'running' && <i className="planning-progress" style={{ width: `${block.progress}%` }} aria-hidden="true" />}
                </button>,
                overrun && overrun[1] > overrun[0] && <span key={`${block.id}-overrun`} className="planning-overrun" style={{ left: (overrun[0] - from) / 60000 * PX_PER_MINUTE - 2, width: (overrun[1] - overrun[0]) / 60000 * PX_PER_MINUTE + 2 }}
                  onClick={(event) => { event.stopPropagation(); onEdit(block) }} aria-hidden="true">
                  <b className="planning-flag">{duration(block.delayMinutes)} de atraso · previsto até {clockTime(end)}</b></span>,
                early && early[1] > early[0] && <span key={`${block.id}-early`} className="planning-early" style={{ left: (early[0] - from) / 60000 * PX_PER_MINUTE, width: Math.max(4, (early[1] - early[0]) / 60000 * PX_PER_MINUTE - 2) }} aria-hidden="true">
                  <b className="planning-flag">Concluído {duration(block.earlyMinutes)} antes do previsto · às {clockTime(Date.parse(block.doneAt))}</b></span>]
              })}
            </div>]
        })])}
        {nowLeft != null && <i className="planning-now" style={{ left: `calc(var(--label-width) + ${nowLeft}px)` }} aria-hidden="true" />}
        {selectedLeft != null && <i className="planning-selected" style={{ left: `calc(var(--label-width) + ${selectedLeft}px)` }} aria-hidden="true" />}
        {!groups.length && <p className="planning-empty">Nenhuma máquina neste filtro.</p>}
      </div>
    </div>
  </section>
}

function WeekTable({ from, machines, blocks, today, onOpen }) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(from, index))
  return <section className="planning-agenda planning-week" aria-labelledby="planning-week-title">
    <header><h2 id="planning-week-title">Semana por máquina</h2><p>Horas planejadas e ocupação de cada máquina (24 h por dia). Clique num dia para ver o cronograma.</p></header>
    <div className="planning-table-scroll"><table><thead><tr><th>Máquina</th>{days.map((day, index) => <th key={day} className={day === today ? 'planning-today-column' : ''}><button type="button" onClick={() => onOpen(day)}>{weekDays[index]} {shortDate(day)}</button></th>)}</tr></thead>
      <tbody>{machines.map((item) => <tr key={item.id}><th scope="row">{upper(item.name)}{item.maintenance && <small> · em manutenção</small>}</th>{days.map((day) => {
        const own = blocks.filter((block) => block.resourceType === 'machine' && String(block.resourceId) === item.id)
        const minutes = own.reduce((sum, block) => sum + overlap(blockStart(block), blockEnd(block), dayStart(day)), 0)
        const late = own.some((block) => block.status === 'late' && overlap(blockStart(block), blockEnd(block), dayStart(day)) > 0)
        return <td key={day}><button type="button" className="planning-cell" onClick={() => onOpen(day)} aria-label={`${item.name}, ${shortDate(day)}: ${duration(minutes)} planejadas`}><span className="planning-bar"><i style={{ width: percent(minutes / 1440) }} /></span><small>{minutes ? `${duration(minutes)} · ${percent(minutes / 1440)}` : 'Livre'}{late ? ' · atraso' : ''}</small></button></td>
      })}</tr>)}</tbody></table></div>
  </section>
}

// The month as a calendar: each day sums up the occupation of each sector; a click opens the day.
function MonthCalendar({ from, month, sectors, resources, blocks, today, onOpen }) {
  const days = Array.from({ length: 42 }, (_, index) => addDays(from, index))
  return <section className="planning-agenda planning-month" aria-labelledby="planning-month-title">
    <header><h2 id="planning-month-title">Calendário do mês</h2><p>Ocupação planejada de cada setor por dia. Clique num dia para ver o cronograma.</p></header>
    <div className="planning-calendar">{calendarWeekdays.map((name) => <span key={name} className="planning-weekday">{name}</span>)}
      {days.map((day) => {
        const inDay = blocks.filter((block) => overlap(blockStart(block), blockEnd(block), dayStart(day)) > 0)
        return <button key={day} type="button" className={`planning-day${day.slice(0, 7) !== month ? ' planning-day--other' : ''}${day === today ? ' planning-day--today' : ''}`} onClick={() => onOpen(day)} aria-label={`Abrir ${shortDate(day)}`}>
          <strong>{Number(day.slice(8))}</strong>
          {sectors.slice(0, 3).map((name) => {
            const machines = resources.filter((item) => item.type === 'machine' && item.sectors.includes(name))
            const keys = new Set(machines.map((item) => resourceKey(item.type, item.id)))
            const minutes = inDay.filter((block) => keys.has(resourceKey(block.resourceType, block.resourceId))).reduce((sum, block) => sum + overlap(blockStart(block), blockEnd(block), dayStart(day)), 0)
            const share = machines.length ? minutes / (machines.length * 1440) : 0
            return <span key={name} className="planning-day-sector"><em>{name}</em><span className="planning-bar"><i style={{ width: percent(share) }} /></span><small>{percent(share)}</small></span>
          })}
          <small className="planning-day-count">{inDay.length ? `${new Set(inDay.map((block) => block.orderCode)).size} OS · ${inDay.length} blocos` : 'Sem planejamento'}{inDay.some((block) => block.status === 'late') && <b> · atraso</b>}</small>
        </button>
      })}</div>
  </section>
}

// Entregas (2026-11-24): the open OS on the day each one has to be delivered, month by month, to see how much the month
// (and the next ones) will have to deliver. A click on an OS opens it; on a day (or "+N mais"), the list of that day below
// the calendar, with the state of each OS (the colors of Serviços em andamento).
// 2026-11-28: each OS once, on its delivery day, in the color of its situation (red only for a late OS), with when it
// should be ready if everything goes as planned (/planning/forecasts); the late ones also above the calendar, any month.
const operationLabels = { waiting: 'Aguardando', running: 'Em execução', paused: 'Pausado', stage_done: 'Etapa concluída', finalizing: 'Finalizando' }
const calendarTones = [['late', 'Atrasada (o prazo já passou)'], ['at-deadline', 'Vai atrasar (a previsão passa do prazo)'], ['on-time', 'No prazo (a previsão termina antes da entrega)'], ['unknown', 'Sem previsão (falta planejar)']]
const UPCOMING_MONTHS = 6
// The forecast of an OS: when it should be ready (late: after the delivery deadline), or why there is none.
function forecastOf(forecast, row) {
  if (!forecast) return null
  if (forecast.end) {
    // An OS already late is not "vai atrasar": it is late (its delivery day says so).
    const end = Date.parse(forecast.end), overdue = row.due.key === 'late', late = !overdue && Number.isFinite(row.deliveryAt) && end > row.deliveryAt
    return { tone: overdue ? 'late' : late ? 'forecast-late' : 'forecast', end, late, text: `Previsão de término: ${fullDate(localDay(end))} às ${clockTime(end)}${late ? ' · vai atrasar' : ''}` }
  }
  if (forecast.finished) return { tone: 'forecast', text: 'Etapas concluídas' }
  if (!forecast.total) return { tone: 'none', text: 'Sem etapas para planejar' }
  if (forecast.replan) return { tone: 'replan', text: `Precisa replanejar · ${forecast.planned} de ${forecast.total} etapas planejadas` }
  return { tone: 'none', text: forecast.planned ? `Planejamento incompleto (${forecast.planned} de ${forecast.total})` : `Ainda não planejada (0 de ${forecast.total} etapas)` }
}
// The situation of an OS on the calendar: red when the deadline passed ("atrasada 24 dias"), orange when the forecast ends
// after it ("vai atrasar · pronta 05/12"), green when it ends within it ("pronta 28/11"), gray without a forecast.
const lateFor = (row) => row.due.remaining.replace(/ de atraso$/, '')
function situationOf(row) {
  const forecast = row.forecast, ready = forecast?.end ? `pronta ${shortDate(localDay(forecast.end))}` : forecast?.tone === 'forecast' ? 'pronta' : ''
  if (row.due.key === 'late') return { tone: 'late', label: `atrasada ${lateFor(row)}`, ready }
  if (forecast?.late) return { tone: 'at-deadline', label: `vai atrasar · ${ready}`, ready }
  if (ready) return { tone: 'on-time', label: ready, ready }
  return { tone: 'unknown', label: 'sem previsão', ready }
}
// The whole story of an OS, on hover.
const situationTitle = (row) => `${row.code} · ${upper(row.service)} · ${upper(row.company)} · ${quantityLabel(row.quantity, row.unit)} · ${row.day ? `Entrega ${fullDate(row.day)}` : 'Sem prazo de entrega'}${row.due.key === 'late' ? ` · atrasada, ${row.due.remaining}` : ''} · ${row.forecast?.text || 'Sem previsão de término'}`
function Deliveries({ orders, loading, kind, month, today, now, onMonth, onOpen }) {
  const [selected, setSelected] = useState(null)
  const [forecasts, setForecasts] = useState(null)
  useEffect(() => { setSelected((current) => current && current.length === 10 && current.slice(0, 7) !== month ? null : current) }, [month])
  useEffect(() => {
    let active = true
    const read = () => payableRequest('/planning/forecasts').then((result) => { if (active) setForecasts(new Map(result.items.map((item) => [item.orderCode, item]))) }).catch(() => {})
    read()
    const stop = pollWhileVisible(read, 30000)
    return () => { active = false; stop() }
  }, [])
  const rows = useMemo(() => openDeliveries(orders, now).filter((row) => !kind || row.kind === kind).map((row) => { const item = { ...row, forecast: forecastOf(forecasts?.get(row.code), row) }; return { ...item, situation: situationOf(item) } }), [orders, now, kind, forecasts])
  const days = useMemo(() => byDeliveryDay(rows), [rows])
  const dated = rows.filter((row) => row.day)
  const inMonth = dated.filter((row) => row.day.slice(0, 7) === month)
  const late = rows.filter((row) => row.due.key === 'late')
  const week = dated.filter((row) => row.day >= today && row.day <= shiftDay(today, 6))
  const undated = rows.filter((row) => !row.day)
  const totals = deliveryTotals(inMonth)
  const upcoming = Array.from({ length: UPCOMING_MONTHS }, (_, index) => shiftMonth(month, index + 1))
  const later = dated.filter((row) => row.day.slice(0, 7) > upcoming.at(-1))
  const list = selected === 'late' ? late : selected === 'undated' ? undated : selected ? days.get(selected) || [] : null
  const title = selected === 'late' ? `Atrasadas (${late.length})` : selected === 'undated' ? `Sem prazo de entrega (${undated.length})` : selected ? `Entregas de ${dayTitle(selected)}` : 'Escolha um dia'
  const shortcuts = [['late', `Ver atrasadas (${late.length})`, late.length], ['undated', `Ver sem prazo (${undated.length})`, undated.length]].filter(([key, , count]) => count && key !== selected)
  return <>
    <section className="planning-indicators" aria-label="Indicadores das entregas">
      <article><Truck size={22} aria-hidden="true" /><div><span>Entregas em {monthTitle(month)}</span><strong>{totals.count} OS</strong><small>{totals.count ? kindsText(totals) : 'Nenhuma entrega no mês'}</small></div></article>
      <article><Package size={22} aria-hidden="true" /><div><span>Quantidade a entregar no mês</span><strong>{totals.count ? amountsText(totals.amounts) : '—'}</strong><small>{totals.count ? `em ${totals.count} OS` : 'Nada a entregar'}</small></div></article>
      <article className={late.length ? 'planning-indicator--late' : ''}><AlertTriangle size={22} aria-hidden="true" /><div><span>Atrasadas</span><strong>{late.length ? `${late.length} OS` : 'Nada atrasado'}</strong><small>{late.length ? late.slice(0, 2).map((row) => row.code).join(' · ') : 'Todas dentro do prazo'}</small></div></article>
      <article><CalendarClock size={22} aria-hidden="true" /><div><span>Próximos 7 dias</span><strong>{week.length} OS</strong><small>{week.length ? amountsText(deliveryTotals(week).amounts) : 'Nenhuma entrega'}</small></div></article>
    </section>
    <section className="planning-agenda planning-deliveries" aria-labelledby="planning-deliveries-title">
      <header><h2 id="planning-deliveries-title">Calendário de entregas</h2><p>Cada OS em aberto aparece no dia da entrega (o prazo da proposta aceita ou, sem ele, o prazo pedido pelo cliente), na cor da situação dela, com o dia em que o planejamento prevê que fique pronta. Clique numa OS para abrir, ou num dia para ver a lista.</p></header>
      {loading && !orders.length ? <p className="planning-loading">Carregando OS...</p> : <div className="planning-deliveries-body">
        {/* The late OS, in any month: how late each one is and when it should be ready (or that it still has to be planned). */}
        {late.length > 0 && <div className="planning-late-strip" role="group" aria-label={`OS atrasadas (${late.length})`}>
          <span className="planning-late-strip-title"><AlertTriangle size={16} aria-hidden="true" />Atrasadas ({late.length})</span>
          {late.map((row) => <button key={row.code} type="button" className="calendar-chip calendar-chip--late" title={situationTitle(row)} onClick={() => onOpen ? onOpen(row.code) : setSelected('late')}><b>{row.code}</b><span>{lateFor(row)} · {row.situation.ready || 'sem previsão'}</span></button>)}
          {selected !== 'late' && <button type="button" className="planning-link" onClick={() => setSelected('late')}>Ver lista</button>}
        </div>}
        <CalendarGrid days={monthDays(month)} month={month} today={today} selected={selected?.length === 10 ? selected : null} words={['entrega', 'entregas']} label={`Entregas de ${monthTitle(month)}`} onSelectDay={setSelected}
          entriesFor={(day) => (days.get(day) || []).map((row) => ({ key: row.code, time: row.code, label: row.situation.label, title: situationTitle(row), tone: row.situation.tone, onOpen: onOpen ? () => onOpen(row.code) : () => setSelected(day) }))}
          summaryFor={(day) => days.has(day) ? amountsText(deliveryTotals(days.get(day)).amounts, { short: true }) : ''} />
        <ul className="planning-delivery-legend" aria-label="Legenda">{calendarTones.map(([key, label]) => <li key={key}><i className={`calendar-dot calendar-dot--${key}`} aria-hidden="true" />{label}</li>)}</ul>
        <div className="planning-delivery-panel" aria-live="polite">
          <header><h3>{title}</h3>{shortcuts.map(([key, label]) => <button key={key} type="button" className="planning-link" onClick={() => setSelected(key)}>{label}</button>)}</header>
          {list == null ? <p className="planning-muted">Clique num dia do calendário para ver as OS que vencem nele.</p>
            : list.length ? <ul className="planning-delivery-list">{list.map((row) => <li key={row.code}>
              <i className={`calendar-dot calendar-dot--${row.situation.tone}`} aria-hidden="true" />
              <div><strong>{row.code} · {upper(row.service)}{row.urgent && <span className="planning-emergency">Emergência</span>}</strong><small>{upper(row.company)} · {row.kind === 'product' ? 'Produto' : 'Serviço'} · {quantityLabel(row.quantity, row.unit)} · Prontas: {row.done} de {row.quantity} · {operationLabels[row.status] || 'Aguardando'}</small>{row.forecast && <span className={`planning-forecast planning-forecast--${row.forecast.tone}`}>{row.forecast.text}</span>}</div>
              <div className="planning-delivery-when"><span className={`planning-due planning-due--${row.due.key}`}>{row.due.label}</span><small>{row.day ? `Entrega ${fullDate(row.day)}${row.due.key === 'unknown' ? '' : ` · ${row.due.remaining}`}` : 'Sem prazo de entrega'}</small></div>
              {onOpen && <button className="admin-tool-button" type="button" onClick={() => onOpen(row.code)}><FileText size={16} aria-hidden="true" />Ver OS</button>}
            </li>)}</ul> : <p className="planning-muted">Nenhuma entrega neste dia.</p>}
        </div>
        <div className="planning-months" role="group" aria-label="Próximos meses"><span>Próximos meses</span>
          {upcoming.map((value) => { const sum = deliveryTotals(dated.filter((row) => row.day.slice(0, 7) === value)); return <button key={value} type="button" onClick={() => onMonth(value)}><strong>{shortMonth(value)}</strong><small>{sum.count ? `${sum.count} OS · ${amountsText(sum.amounts, { short: true })}` : 'Nenhuma entrega'}</small></button> })}
          {later.length > 0 && <button type="button" onClick={() => onMonth(later[0].day.slice(0, 7))}><strong>Depois</strong><small>{later.length} OS</small></button>}
        </div>
      </div>}
    </section>
  </>
}

// The OS waiting for a plan, each one with its stages in order: the machine or service defined for the stage and the time
// still to plan. "Planejar" opens all of them together. The emergency ones are always on top, also when a title orders the
// list (2026-12-19).
const emergenciesFirst = (orders) => [...orders.filter((order) => order.urgency === 'emergency'), ...orders.filter((order) => order.urgency !== 'emergency')]
function Backlog({ rows, resources, fit, onClearFit, onPlan }) {
  const nameOf = (stage) => stage.suggested ? upper(resources.find((item) => item.type === stage.suggested.type && item.id === String(stage.suggested.id))?.name || stage.suggested.name) : 'Sem máquina definida'
  const fits = (order) => !fit || order.stages.some((stage) => stageKeyOf(stage) === fit.resourceKey && stage.toPlanMinutes != null && stage.toPlanMinutes <= fit.minutes)
  const orders = groupBacklog(rows).filter(fits)
  return <section className="planning-backlog" aria-labelledby="planning-backlog-title">
    <header><h2 id="planning-backlog-title">Serviços para planejar</h2><p>{fit ? <>OS com etapa em <strong>{fit.name}</strong> que cabe no horário livre de {duration(fit.minutes)} a partir das {clockTime(fit.start)}. <button type="button" className="planning-link" onClick={onClearFit}>Mostrar todas</button></> : 'Cada OS com as suas etapas e a máquina de cada uma. Use Planejar, ou arraste a OS para uma máquina na agenda.'}</p></header>
    <div className="planning-table-scroll"><SortableRows rows={orders} columns={[{ key: "OS", label: "OS", value: (order) => order.orderCode }, { key: "Etapas a planejar", label: "Etapas a planejar", value: (order) => order.stages.length, numeric: true }, { key: "Prazo", label: "Prazo", value: (order) => order.deadline, numeric: true }, { key: "Ação", label: "Ação" }]}>{(sorted) => <table><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /><th><span className="sr-only">Ação</span></th></tr></thead>
      <tbody>{emergenciesFirst(sorted.rows).map((order) => <tr key={order.orderCode} className={order.urgency === 'emergency' ? 'planning-backlog-emergency' : undefined} draggable onDragStart={(event) => { event.dataTransfer.setData('text/plain', JSON.stringify({ orderCode: order.orderCode })); event.dataTransfer.effectAllowed = 'copy' }}>
        <td><strong>{order.orderCode}</strong><small>{upper(order.service)} · {order.company}</small></td>
        <td><ol className="planning-backlog-stages">{order.stages.map((stage) => <li key={stage.stageCode}><b>{stage.position}</b><span><strong>{upper(stage.stageName)}</strong> · {nameOf(stage)}{stage.replan && <span className="planning-replan">Precisa replanejar</span>}<small>{stage.toPlanMinutes == null ? <span className="planning-warning">Sem tempo previsto</span> : `${duration(stage.toPlanMinutes)} a planejar`} · {stage.done} de {stage.quantity} peças</small></span></li>)}</ol></td>
        <td>{order.deadline ? fullDate(order.deadline) : '—'}{order.urgency === 'emergency' && <span className="planning-emergency">Emergência</span>}</td>
        <td><button className="admin-tool-button" type="button" onClick={() => onPlan({ orderCode: order.orderCode })}>Planejar</button></td>
      </tr>)}
      {!orders.length && <tr><td colSpan={4} className="planning-empty">{fit ? 'Nenhuma etapa desta máquina cabe nesse intervalo.' : 'Tudo planejado: nenhuma OS aguardando.'}</td></tr>}</tbody></table>}</SortableRows></div>
  </section>
}

// A group of the snapshot shows up to four machines; the others scroll inside the list. Cards have different heights
// (wrapped names, the "Real" line), so the limit is measured on the fourth card.
const SNAPSHOT_VISIBLE = 4
function SnapshotList({ children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const list = ref.current, last = list.children[SNAPSHOT_VISIBLE - 1]
    list.style.maxHeight = list.children.length > SNAPSHOT_VISIBLE ? `${last.offsetTop + last.offsetHeight}px` : ''
  })
  return <ul ref={ref}>{children}</ul>
}

// One moment of the day (the one clicked on the ruler, or now): which machines are planned busy, idle (and until when)
// or unavailable; up to now, also what really happened.
function Snapshot({ date, today, now, selectedAt, onSelect, onNow, resources, blocks, actual, onFit }) {
  const from = dayStart(date)
  const at = selectedAt ?? (date === today ? now : null)
  const machines = resources.filter((item) => item.type === 'machine')
  const rows = at == null ? [] : planningSnapshot(machines, blocks, actual, at, now)
  const past = at != null && at <= now
  const groups = [['busy', 'Ocupadas'], ['idle', 'Ociosas'], ['unavailable', 'Em manutenção']]
  return <section className="planning-snapshot" aria-labelledby="planning-snapshot-title">
    <header><h2 id="planning-snapshot-title">{at == null ? 'Escolha um horário' : selectedAt == null ? `Agora · ${clockTime(at)}` : `${past ? 'Às' : 'Previsão às'} ${clockTime(at)}`}</h2>
      <label className="sr-only" htmlFor="planning-snapshot-time">Horário</label>
      <select id="planning-snapshot-time" value={selectedAt != null ? clockTime(Math.floor(selectedAt / SLOT_MS) * SLOT_MS) : date === today ? 'now' : ''} onChange={(event) => event.target.value === 'now' ? onNow() : onSelect(Date.parse(`${date}T${event.target.value}:00-03:00`))}>{/* Agora is always there: from another day it goes back to today. */}{date !== today && selectedAt == null && <option value="" hidden>--:--</option>}<option value="now">Agora</option>{slots.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></header>
    {at == null ? <p className="planning-muted">Clique na régua de horas da agenda, ou escolha o horário acima, para ver quais máquinas estarão ocupadas e quais estarão livres.</p>
      : groups.map(([state, title]) => { const list = rows.filter((row) => row.state === state); return list.length > 0 && <div key={state} className={`planning-snapshot-group planning-snapshot-group--${state}`}><h3>{title} ({list.length} de {rows.length})</h3><SnapshotList>{list.map((row) => <li key={row.resource.id}>
        <strong>{upper(row.resource.name)}</strong>
        {state === 'busy' && <span>{row.block.orderCode} · {row.block.stageName} · {row.block.status === 'late' ? row.block.running ? 'em uso, livre às' : 'atrasada, livre às' : 'até'} {clockTime(row.until)}</span>}
        {state === 'idle' && <span>Livre {row.freeFrom ? `das ${clockTime(Math.max(row.freeFrom, from))}` : 'desde 00:00'} {row.freeUntil && row.freeUntil < from + DAY_MS ? `às ${clockTime(row.freeUntil)}` : 'até o fim do dia'}{' '}<button type="button" className="planning-link" onClick={() => { const start = Math.max(Math.ceil(Math.max(at, now) / SLOT_MS) * SLOT_MS, row.freeFrom || 0), end = Math.min(row.freeUntil || from + DAY_MS, from + DAY_MS); onFit({ resourceKey: resourceKey(row.resource.type, row.resource.id), name: row.resource.name, start, minutes: Math.max(0, (end - start) / 60000) }) }}>ver o que cabe</button></span>}
        {state === 'unavailable' && <span>{row.resource.maintenance.reason}</span>}
        {past && <small className={row.real.length ? 'planning-real' : 'planning-real planning-real--none'}>{row.real.length ? `Real: ${row.real.map((item) => `${item.employeeName} · ${item.orderCode}`).join(', ')}` : 'Real: parada'}</small>}
      </li>)}</SnapshotList></div> })}
  </section>
}

function OperatorPreview({ sectors, sector, onSector, resources, blocks, now }) {
  const queue = sector ? operatorQueue(blocks, resources, [sector], now, 4) : []
  return <section className="planning-operator" aria-labelledby="planning-operator-title">
    <header><h2 id="planning-operator-title">Visão do operador <span>Prévia</span></h2><select aria-label="Setor da prévia" value={sector} onChange={(event) => onSector(event.target.value)}>{sectors.map((name) => <option key={name} value={name}>{name}</option>)}</select></header>
    {queue.length ? <ol>{queue.map((block, index) => <li key={block.id} className={block.now ? 'planning-operator-now' : ''}><b>{block.now ? 'Agora' : block.status === 'late' ? 'Atrasado' : index === 0 || queue[index - 1].now ? 'A seguir' : 'Depois'}</b><div><strong>{block.orderCode} · {upper(block.stageName)}</strong><small>{upper(block.resourceName)} · {clockTime(blockStart(block))}–{clockTime(blockEnd(block))}</small></div></li>)}</ol>
      : <p className="planning-muted">Nada planejado para {sector || 'este setor'} no período aberto.</p>}
    <p className="planning-muted">É a fila que o operador do setor vê no tablet, na ordem do plano.</p>
  </section>
}

const fullDate = (date) => date.split('-').reverse().join('/')
const roundUp = (ms) => Math.ceil(ms / SLOT_MS) * SLOT_MS
const stageKeyOf = (stage) => stage?.suggested ? resourceKey(stage.suggested.type, stage.suggested.id) : ''
// The stages still to plan, by OS, in the order of the OS.
function groupBacklog(rows) {
  const orders = new Map()
  for (const row of rows) {
    if (!orders.has(row.orderCode)) orders.set(row.orderCode, { orderCode: row.orderCode, service: row.service, company: row.company, deadline: row.deadline, urgency: row.urgency, stages: [] })
    orders.get(row.orderCode).stages.push(row)
  }
  return [...orders.values()].map((order) => ({ ...order, stages: order.stages.sort((left, right) => (left.position || 0) - (right.position || 0)) }))
}
// What holds a machine or service in the plan of /planning, as it really goes (blockOccupancy, 2026-11-28): a late block
// until now plus what is left of it, a block done early only until it was done; a block late for more than 7 days, nothing.
const heldOn = (plan, key, now) => plan.filter((block) => resourceKey(block.resourceType, block.resourceId) === key).flatMap((block) => { const held = blockOccupancy(block, block, now); return held ? [{ block, ...held }] : [] })
// The times a machine is busy. Labor services are people: never busy.
const busyOf = (plan, key, now) => key.startsWith('machine:') ? heldOn(plan, key, now) : []
// The first of `blocks` (of /planning, with their state) that the time `start`–`end` clashes with, checked as the server
// does (clashWith: the last 2 minutes of the slide of a late block forgiven), with what it holds now.
const heldClash = (blocks, now, start, end) => blocks.reduce((found, block) => { if (found) return found; const held = clashWith(block, block, now, start, end); return held ? { block, ...held } : null }, null)

// The chosen day of the machine on a 24-hour bar: what already holds it (a late block drawn up to where it should end
// now, a block done early only until it was done), the other stages of this OS on it and this stage (red when it
// clashes). The bar of this stage is dragged sideways, or moved with the arrow keys (Shift: one hour), in 15-minute
// steps within the day; `onMove` gets the new start (2026-11-28). `moves`: the stages of other OS that change time when the
// emergency OS passes in front (PassingQueue), drawn where they go.
function DayStrip({ day, resourceKeyValue, name, agenda, now, planned, current, clash, moves = [], onMove }) {
  const strip = useRef(null)
  const [drag, setDrag] = useState(null)
  const from = dayStart(day), to = from + DAY_MS
  const place = (start, end) => ({ left: `${(Math.max(start, from) - from) / DAY_MS * 100}%`, width: `${Math.max(0.5, (Math.min(end, to) - Math.max(start, from)) / DAY_MS * 100)}%` })
  const held = heldOn(agenda, resourceKeyValue, now)
  const movedTo = moves.filter((move) => move.resourceKey === resourceKeyValue).map((move) => ({ move, blocks: held.filter(({ block }) => blockStart(block) > now && block.orderCode === move.orderCode && block.stageCode === move.stageCode).map(({ block }) => block) })).filter(({ blocks }) => blocks.length)
  const busy = [...held.filter(({ block }) => !movedTo.some(({ blocks }) => blocks.includes(block))),
    ...movedTo.flatMap(({ move, blocks: [block] }) => move.to.filter((piece) => piece.start > now).map((piece, index) => ({ ...piece, moved: true, block: { ...block, id: `${block.id}-${index}`, start: new Date(piece.start).toISOString(), minutes: (piece.end - piece.start) / 60000 } })))]
    .filter((item) => item.start < to && item.end > from).sort((left, right) => left.start - right.start)
  // The stages of this OS on the machine, piece by piece (a suggestion goes on the next working day when it does not fit).
  const mine = planned.flatMap((item) => item.key === resourceKeyValue && item.minutes ? item.pieces.map((piece, index) => ({ item, piece, index })) : []).filter(({ piece }) => piece.start < to && piece.end > from)
  const busyText = busy.map((item) => `${clockTime(Math.max(item.start, from))}–${item.end >= to ? '24:00' : clockTime(item.end)} (${item.block.orderCode}${item.end > blockEnd(item.block) ? item.block.running ? `, em uso${item.block.workers ? ` por ${item.block.workers}` : ''}` : ', em atraso' : ''})`).join(', ')
  const within = (start) => Math.min(Math.max(start, from), to - SLOT_MS)
  function down(event) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDrag({ x: event.clientX, shift: 0 })
  }
  const moveTo = (event) => setDrag((value) => value && { ...value, shift: Math.round((event.clientX - value.x) / (strip.current?.getBoundingClientRect().width || 1) * 1440 / 15) * 15 })
  function up() {
    const shift = drag?.shift || 0
    setDrag(null)
    if (shift) onMove(within(current.start + shift * 60000))
  }
  function key(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    onMove(within(current.start + step * (event.shiftKey ? 60 : 15) * 60000))
  }
  return <div className="planning-strip-wrap">
    <div ref={strip} className="planning-strip" role="group" aria-label={`${name} em ${shortDate(day)}: ${busy.length ? `ocupada ${busyText}` : 'livre o dia todo'}`}>
      {busy.map((item) => <i key={item.block.id} className={`planning-strip-busy${item.end > blockEnd(item.block) ? ' planning-strip-busy--late' : ''}${item.moved ? ' planning-strip-busy--moved' : ''}`} style={place(item.start, item.end)} title={`${item.block.orderCode} · ${item.block.stageName} · ${clockTime(item.start)}–${clockTime(item.end)}${item.end > blockEnd(item.block) ? ' (em atraso)' : ''}`} />)}
      {mine.map(({ item, piece, index }) => {
        const className = `planning-strip-new${item === current ? clash ? ' planning-strip-new--clash' : '' : ' planning-strip-new--other'}`
        if (item !== current || !onMove || index > 0) return <i key={`${item.stage.stageCode}-${index}`} className={className} style={place(piece.start, piece.end)} title={`${item.stage.stageName} · ${clockTime(piece.start)}–${clockTime(piece.end)}`} />
        // Dragged, the stage becomes one block from where it is dropped (a time set by hand is not divided).
        const start = drag ? within(item.start + drag.shift * 60000) : item.start
        return <button key={item.stage.stageCode} type="button" className={`${className} planning-strip-drag${drag ? ' planning-strip-drag--moving' : ''}`} style={place(start, drag ? start + item.minutes * 60000 : piece.end)}
          aria-label={`Horário da etapa ${item.stage.stageName}: das ${clockTime(item.start)} às ${clockTime(item.end)}. Arraste para os lados ou use as setas para mudar.`} title={drag ? `${clockTime(start)}–${clockTime(start + item.minutes * 60000)}` : 'Arraste para mudar o horário'}
          onPointerDown={down} onPointerMove={drag ? moveTo : undefined} onPointerUp={drag ? up : undefined} onPointerCancel={() => setDrag(null)} onKeyDown={key} />
      })}
    </div>
    {/* A line under the bar with a tick going up at every hour (taller every 3 and 6 hours), then the hours. */}
    <div className="planning-strip-ruler" aria-hidden="true">{Array.from({ length: 25 }, (_, hour) => <i key={hour} className={`planning-strip-tick${hour % 6 === 0 ? ' planning-strip-tick--major' : hour % 3 === 0 ? ' planning-strip-tick--mid' : ''}`} style={{ left: `calc(${hour / 24 * 100}% - ${hour === 24 ? 1 : 0}px)` }} />)}</div>
    <div className="planning-strip-axis" aria-hidden="true">{Array.from({ length: 9 }, (_, index) => index * 3).map((hour) => <span key={hour} className={hour % 6 ? 'planning-strip-hour--minor' : ''} style={{ left: `${hour / 24 * 100}%` }}>{String(hour).padStart(2, '0')}h</span>)}</div>
    <small>{name} em {shortDate(day)}: {busy.length ? `ocupada ${busyText}` : 'livre o dia todo'}</small>
  </div>
}

// Plans the stages of one OS at once. Each stage keeps the machine or service defined in the OS; the administrator chooses
// the day and the start of each one. A stage not changed by hand starts when the previous one ends, on the first moment
// its machine is free. Opened from a machine row of the agenda, it brings only the stages of that machine checked.
// An emergency OS (2026-12-19) passes in front of the stages of the other OS on each machine (placeEmergency,
// planningRules.js): the window shows which ones and, stage by stage, the arrows change its place in the queue.
function OrderPlanModal({ data, initial, date, onClose, onSaved }) {
  const orders = useMemo(() => groupBacklog(data.backlog), [data.backlog])
  const focus = initial.resourceKey && initial.start != null ? { resourceKey: initial.resourceKey, start: initial.start } : null
  const choices = focus && !initial.item ? orders.filter((order) => order.stages.some((stage) => stageKeyOf(stage) === focus.resourceKey)) : orders
  const [orderCode, setOrderCode] = useState(initial.item?.orderCode ?? choices[0]?.orderCode ?? '')
  const order = orders.find((item) => item.orderCode === orderCode)
  // The clock of the server, running while the modal is open: a late block holds its machine until now plus what is left
  // of it, so its hold moves on with the time, and the suggestions follow it (2026-11-28).
  const skew = useRef(data.now - Date.now())
  const [now, setNow] = useState(data.now)
  const today = localDay(now)
  const [agenda, setAgenda] = useState(null)
  // The holidays answered "não vai trabalhar" are skipped; one nobody answered is asked when the plan uses it.
  const [workHours, setWorkHours] = useState(data.workHours || WORK_HOURS)
  const [holidays, setHolidays] = useState(data.holidays || [])
  const refusedDays = offDays(holidays, { unanswered: false }).join()
  const hours = useMemo(() => refusedDays ? { ...workHours, offDays: refusedDays.split(',') } : workHours, [workHours, refusedDays])
  const [rows, setRows] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The plan of the next weeks, to find the free time of each machine and the clashes, from 8 days back: a late block
  // still holds its machine for up to 7 days after its end. It is read again while the modal is open (a block that
  // was not started becomes late, another one is planned or done).
  useEffect(() => {
    let active = true
    const from = addDays(date < today ? date : today, -8)
    const read = () => payableRequest(`/planning?from=${from}&to=${addDays(from, 61)}`).then((result) => { if (!active) return; skew.current = result.now - Date.now(); setNow(result.now); setWorkHours((current) => JSON.stringify(current) === JSON.stringify(result.workHours || WORK_HOURS) ? current : result.workHours || WORK_HOURS); setHolidays(result.holidays || []); setAgenda([...result.blocks, ...(result.holding || [])]) }).catch(() => { if (active) setAgenda((current) => current || [...data.blocks, ...(data.holding || [])]) })
    read()
    const stop = pollWhileVisible(read, 30000)
    const clock = window.setInterval(() => setNow(Date.now() + skew.current), 10000)
    return () => { active = false; stop(); window.clearInterval(clock) }
  }, [])
  const emergency = order?.urgency === 'emergency'
  const onMachine = (plan, key) => (plan || []).filter((block) => resourceKey(block.resourceType, block.resourceId) === key)
  const resourceName = (key) => data.resources.find((item) => resourceKey(item.type, item.id) === key)?.name || ''
  const keyOf = (stage, row) => stageKeyOf(stage) || row?.resource || ''
  const startOf = (row) => Date.parse(`${row.day}T${row.time}:00-03:00`)
  const minutesOf = (row) => Math.max(0, Math.floor(Number(row.hours) || 0)) * 60 + Math.max(0, Math.floor(Number(row.minutes) || 0))
  // The stages of this OS before `stage` that are already in the plan, as they really go (a late one until it should end
  // now): the last of them and when it ends. A stage starts after them.
  const plannedBefore = (plan, stage) => (plan || []).filter((block) => block.orderCode === order.orderCode && block.position && block.position < stage.position).reduce((last, block) => { const held = blockOccupancy(block, block, now); return held && held.end > (last?.end || 0) ? { name: block.stageName, end: held.end } : last }, null)
  // Each stage not changed by hand gets the first time its machine is free, counting what holds it now and the other
  // stages of this OS on it: from the end of the stage before, or from the time picked on the agenda. A busy time is
  // never suggested, nor a time out of the working hours: what does not fit by the end of the day goes on the next
  // working day (`pieces`, 2026-11-28).
  function schedule(current, plan = agenda) {
    if (!order || !plan) return current
    let cursor = Math.max(roundUp(now), dayStart(date)), focused = false
    const next = { ...current }
    const placed = order.stages.filter((stage) => current[stage.stageCode]?.checked && current[stage.stageCode].touched).map((stage) => {
      const row = current[stage.stageCode]
      return { code: stage.stageCode, key: keyOf(stage, row), start: startOf(row), end: startOf(row) + (minutesOf(row) || 60) * 60000 }
    })
    for (const stage of order.stages) {
      const row = current[stage.stageCode]
      if (!row?.checked) continue
      cursor = Math.max(cursor, plannedBefore(plan, stage)?.end || 0)
      const key = keyOf(stage, row), minutes = minutesOf(row) || 60
      let start
      if (row.touched) start = startOf(row)
      else {
        const picked = Boolean(focus && !focused && key === focus.resourceKey)
        if (picked) focused = true
        const others = key.startsWith('machine:') ? placed.filter((item) => item.key === key && item.code !== stage.stageCode) : []
        const from = row.after != null ? Math.max(cursor, row.after) : picked ? focus.start : cursor
        const pieces = emergency && key.startsWith('machine:')
          ? placeEmergency({ blocks: onMachine(plan, key), others, orderCode, from, minutes, hours, now, behind: row.behind, ahead: row.ahead }).pieces
          : workPieces([...busyOf(plan, key, now), ...others], from, minutes, hours)
        start = pieces[0].start
        placed.push(...pieces.map((piece) => ({ code: stage.stageCode, key, ...piece })))
        next[stage.stageCode] = { ...row, day: localDay(start), time: clockTime(start), pieces }
        cursor = pieces.at(-1).end
        continue
      }
      cursor = start + minutes * 60000
    }
    return next
  }
  // The stages of an OS are filled once; afterwards, as the agenda and the clock go on, the ones not changed by hand
  // move to the first free time again.
  const filledFor = useRef('')
  useEffect(() => {
    if (!order || !agenda) return
    if (filledFor.current === orderCode) return setRows((current) => schedule(current))
    filledFor.current = orderCode
    const onFocus = focus && order.stages.some((stage) => stageKeyOf(stage) === focus.resourceKey)
    setRows(schedule(Object.fromEntries(order.stages.map((stage) => {
      const minutes = stage.toPlanMinutes || 60
      return [stage.stageCode, { checked: !onFocus || stageKeyOf(stage) === focus.resourceKey, hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60), day: date, time: '00:00', touched: false, resource: stageKeyOf(stage) ? '' : focus?.resourceKey || '' }]
    }))))
  }, [orderCode, agenda, now, hours])
  const change = (code, fields, touch = false) => setRows((current) => schedule({ ...current, [code]: { ...current[code], ...fields, ...(touch ? { touched: true } : {}) } }))
  // `after`: the stage was sent to the first free time from a time chosen by hand ("Usar o primeiro horário livre").
  const rechain = () => setRows((current) => schedule(Object.fromEntries(Object.entries(current).map(([code, row]) => [code, { ...row, touched: false, after: undefined }]))))
  // A suggested stage keeps its pieces (in the working hours); one set by hand is a single block from its start.
  const planned = order ? order.stages.filter((stage) => rows[stage.stageCode]?.checked).map((stage) => {
    const row = rows[stage.stageCode], start = startOf(row), minutes = minutesOf(row)
    const suggested = !row.touched && row.pieces?.length && row.pieces[0].start === start && row.pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0) === minutes * 60000
    const pieces = suggested ? row.pieces : [{ start, end: start + minutes * 60000 }]
    return { stage, row, key: keyOf(stage, row), start, end: pieces.at(-1).end, minutes, pieces }
  }) : []
  const crosses = (left, right) => left.pieces.some((one) => right.pieces.some((other) => one.start < other.end && other.start < one.end))
  function clashOf(item) {
    if (!item.key.startsWith('machine:') || !item.minutes) return ''
    const blocks = onMachine(agenda, item.key).filter((block) => !emergency || !canBePassed(block, orderCode, now))
    for (const piece of item.pieces) {
      const held = heldClash(blocks, now, piece.start, piece.end)
      if (held) return holdReason(resourceName(item.key), held.block, held, piece.start)
    }
    const other = planned.find((entry) => entry !== item && entry.key === item.key && entry.minutes && crosses(entry, item))
    return other ? `A máquina ${resourceName(item.key)} já está com a etapa ${other.stage.stageName} desta OS nesse horário.` : ''
  }
  // The stage that has to end before this one starts: the previous stages here and the ones already in the plan.
  function previousOf(item) {
    const here = planned.filter((entry) => entry.stage.position < item.stage.position && entry.minutes).reduce((last, entry) => entry.end > (last?.end || 0) ? { name: entry.stage.stageName, end: entry.end } : last, null)
    const before = plannedBefore(agenda, item.stage)
    return [here, before].filter(Boolean).sort((left, right) => right.end - left.end)[0] || null
  }
  // The bar of a stage dropped (or moved with the arrow keys) at `wanted`: on a time its machine is busy, it goes to the
  // next free one. It becomes a hand-set time; the following stages not changed by hand come after it again.
  const freeStart = (stage, wanted) => {
    const row = rows[stage.stageCode], key = keyOf(stage, row), minutes = minutesOf(row) || 60
    const others = key.startsWith('machine:') ? planned.filter((entry) => entry.stage !== stage && entry.key === key && entry.minutes && entry.row.touched) : []
    return firstFree([...busyOf((agenda || []).filter((block) => !emergency || !canBePassed(block, orderCode, now)), key, now), ...others], wanted, minutes)
  }
  function moveStage(stage, wanted) {
    if (!rows[stage.stageCode] || !agenda) return
    const start = freeStart(stage, wanted)
    change(stage.stageCode, { day: localDay(start), time: clockTime(start) }, true)
  }
  // The queue of each stage of an emergency OS on its machine, and what the other OS would go through (the server plans it
  // without saving): asked again when the stages change place or the agenda changes.
  const queues = new Map(emergency && agenda ? planned.filter((item) => item.minutes && item.key.startsWith('machine:')).map((item) => [item.stage.stageCode, queueOf({ blocks: onMachine(agenda, item.key), pieces: item.pieces, orderCode, from: Math.max(now, previousOf(item)?.end || 0), now })]) : [])
  const passingOf = (item) => (queues.get(item.stage.stageCode)?.passed || []).flatMap((stage) => stage.ids)
  const itemsToPlan = () => planned.map((item) => { const [type, ...id] = item.key.split(':'), passing = passingOf(item); return { orderCode: order.orderCode, stageCode: item.stage.stageCode, resourceType: type, resourceId: id.join(':'), start: new Date(item.start).toISOString(), minutes: item.minutes, suggested: !item.row.touched, ...(passing.length ? { passing } : {}) } })
  const passedCodes = [...new Set([...queues.values()].flatMap((queue) => queue.passed.map((stage) => stage.orderCode)))]
  const question = passedCodes.length && planned.every((item) => item.key && item.minutes) && !planned.some(clashOf) ? JSON.stringify(itemsToPlan()) : ''
  const [answer, setAnswer] = useState(null)
  useEffect(() => {
    if (!question) return undefined
    let active = true
    const timer = window.setTimeout(() => payableRequest('/planning-preview', 'POST', { items: JSON.parse(question) }).then((result) => { if (active) setAnswer({ question, ...result }) }).catch(() => { if (active) setAnswer({ question, failed: true }) }), 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [question, agenda])
  const effects = question && answer?.question === question && !answer.failed ? answer : null
  const when = (time, day) => `${clockTime(time)}${localDay(time) !== localDay(day) ? ` de ${shortDate(localDay(time))}` : ''}`
  // The first free time for a stage from `after` on, as the system suggests it (in the working hours).
  const suggestionOf = (stage, after) => schedule({ ...rows, [stage.stageCode]: { ...rows[stage.stageCode], touched: false, after } })[stage.stageCode]
  const workText = workHoursText(hours)
  const days = touchedDays(planned.filter((item) => item.minutes).flatMap((item) => item.pieces))
  const asked = holidays.filter((item) => item.work == null && days.has(item.date))
  async function submit(event) {
    event.preventDefault()
    if (!planned.length) return setError('Marque pelo menos uma etapa para planejar.')
    const missing = planned.find((item) => !item.key)
    if (missing) return setError(`Escolha a máquina ou o serviço da etapa ${missing.stage.stageName}.`)
    const empty = planned.find((item) => !item.minutes)
    if (empty) return setError(`Informe a duração da etapa ${empty.stage.stageName}.`)
    if (asked.length) return setError(`Responda se a fábrica vai trabalhar em ${shortDate(asked[0].date)} (${asked[0].name}).`)
    setBusy(true); setError('')
    try {
      // The times not changed by hand go as suggestions: the server puts each one at the first free time from there.
      const result = await payableRequest('/planning/blocks/batch', 'POST', { items: itemsToPlan() })
      // A stage saved at other times than the window showed (the agenda changed while it was open) is told.
      const moved = planned.map((item) => ({ item, saved: (result.items || []).filter((saved) => saved.stageCode === item.stage.stageCode).map((saved) => Date.parse(saved.start)) }))
        .filter(({ item, saved }) => saved.length && saved.join() !== item.pieces.map((piece) => piece.start).join())
      onSaved(moved.length ? `${order.orderCode} planejada. A agenda mudou enquanto a janela estava aberta, então o sistema pôs no primeiro horário livre: ${moved.map(({ item, saved }) => `${item.stage.stageName} às ${when(saved[0], now)}`).join(', ')}.` : '')
    } catch (caught) { setError(caught.message); setBusy(false) }
  }
  const machines = data.resources.filter((item) => item.type === 'machine'), services = data.resources.filter((item) => item.type === 'labor-service')
  return <PayableModal title="Planejar OS" className="planning-modal planning-modal--order" busy={busy} onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="submit" form="planning-order-form" disabled={busy || !order || !agenda}><CalendarClock size={16} aria-hidden="true" />{busy ? 'Salvando...' : `${planned.length > 1 ? `Planejar ${planned.length} etapas` : 'Planejar etapa'}${passedCodes.length ? ` na frente de ${passedCodes.length} OS` : ''}`}</button></>}>
    <form id="planning-order-form" className="planning-form" onSubmit={submit}><fieldset disabled={busy}>
      {!choices.length ? <p className="planning-muted">{focus ? `Nenhuma OS tem etapa aguardando em ${resourceName(focus.resourceKey) || 'este recurso'}.` : 'Nenhuma OS aguardando planejamento.'}</p> : <>
        <label>OS<select value={orderCode} onChange={(event) => setOrderCode(event.target.value)}>{choices.map((item) => <option key={item.orderCode} value={item.orderCode}>{item.orderCode} · {upper(item.service)} · {item.company}</option>)}</select></label>
        {order && <p className="planning-order-facts">{order.stages.length} {order.stages.length === 1 ? 'etapa' : 'etapas'} a planejar · prazo {order.deadline ? fullDate(order.deadline) : 'não informado'}{order.urgency === 'emergency' && <span className="planning-emergency">Emergência</span>}</p>}
        {!agenda ? <p className="planning-muted">Carregando a agenda das máquinas...</p> : order && <>
          {emergency && <PassingSummary queues={[...queues.values()]} effects={effects} loading={Boolean(question) && answer?.question !== question} failed={Boolean(question) && answer?.question === question && answer.failed} />}
          <p className="planning-muted">{emergency ? 'Cada etapa entra na frente dos outros serviços da máquina, logo depois do que já está em uso ou não pode ser movido (cadeado e outras emergências), e a seguinte começa quando a anterior termina. O dia e o horário também podem ser escolhidos, ou a barra azul arrastada.' : 'Cada etapa já vem com a máquina ou o serviço da OS: escolha o dia e o horário, ou arraste a barra azul. A etapa seguinte começa quando a anterior termina, na primeira hora livre da máquina (contando os serviços em atraso), até você mudar o horário dela.'}{workText && <> As sugestões ficam no horário de trabalho ({workText}): o que não cabe até o fim do dia continua no próximo dia de trabalho. {emergency ? 'Fora dele, uma etapa só é sugerida na máquina que já tem serviço nesse horário.' : 'À mão, você pode escolher qualquer horário.'}</>}{planned.some((item) => item.row.touched) && <> <button type="button" className="planning-link" onClick={rechain}>Encadear novamente</button></>}</p>
          <HolidayQuestions holidays={holidays} days={days} onAnswered={setHolidays} />
          <ol className="planning-stage-rows">{order.stages.map((stage) => {
            const row = rows[stage.stageCode]
            if (!row) return null
            const item = planned.find((entry) => entry.stage === stage)
            const key = keyOf(stage, row), name = resourceName(key) || stage.suggested?.name || ''
            const resource = data.resources.find((entry) => resourceKey(entry.type, entry.id) === key)
            const clash = item ? clashOf(item) : ''
            const previous = item?.minutes > 0 ? previousOf(item) : null
            return <li key={stage.stageCode} className={`planning-stage-row${row.checked ? '' : ' planning-stage-row--off'}`}>
              <label className="planning-stage-check"><input type="checkbox" checked={row.checked} onChange={(event) => change(stage.stageCode, { checked: event.target.checked })} aria-label={`Planejar a etapa ${stage.stageName}`} /><b>{stage.position}</b><span><strong>{upper(stage.stageName)}</strong><small>{stageKeyOf(stage) ? name : 'Sem máquina definida na OS'} · {stage.toPlanMinutes == null ? 'sem tempo previsto na OS' : `falta planejar ${duration(stage.toPlanMinutes)}`} · {stage.done} de {stage.quantity} peças{stage.replan && <> · <span className="planning-replan">Precisa replanejar</span></>}</small></span></label>
              {row.checked && <>
                <div className="planning-stage-fields">
                  {!stageKeyOf(stage) && <label>Máquina ou serviço<select aria-label={`Máquina ou serviço da etapa ${stage.stageName}`} value={row.resource} onChange={(event) => change(stage.stageCode, { resource: event.target.value })}><option value="">Escolher</option><optgroup label="Máquinas">{machines.map((entry) => <option key={entry.id} value={resourceKey(entry.type, entry.id)}>{entry.name}</option>)}</optgroup>{services.length > 0 && <optgroup label="Serviços (hora homem)">{services.map((entry) => <option key={entry.id} value={resourceKey(entry.type, entry.id)}>{entry.name}</option>)}</optgroup>}</select></label>}
                  <label>Dia<input type="date" aria-label={`Dia da etapa ${stage.stageName}`} value={row.day} onChange={(event) => event.target.value && change(stage.stageCode, { day: event.target.value }, true)} required /></label>
                  <label>Início<select aria-label={`Início da etapa ${stage.stageName}`} value={row.time} onChange={(event) => change(stage.stageCode, { time: event.target.value }, true)}>{slots.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></label>
                  <label>Horas<input type="number" min="0" step="1" inputMode="numeric" aria-label={`Horas da etapa ${stage.stageName}`} value={row.hours} onChange={(event) => change(stage.stageCode, { hours: event.target.value })} /></label>
                  <label>Minutos<input type="number" min="0" max="59" step="1" inputMode="numeric" aria-label={`Minutos da etapa ${stage.stageName}`} value={row.minutes} onChange={(event) => change(stage.stageCode, { minutes: event.target.value })} /></label>
                </div>
                {key && <DayStrip day={row.day} resourceKeyValue={key} name={name} agenda={agenda} now={now} planned={planned} current={item} clash={Boolean(clash)} moves={effects?.moves} onMove={(start) => moveStage(stage, start)} />}
                {item?.minutes > 0 && (item.pieces.length > 1
                  ? <p className="planning-form-summary">{item.pieces.map((piece, index) => <span key={piece.start}>{index ? ', d' : 'D'}as <strong>{clockTime(piece.start)}</strong> às <strong>{clockTime(piece.end)}</strong> de {shortDate(localDay(piece.start))}</span>)} · {duration(item.minutes)} · dividida no horário de trabalho</p>
                  : <p className="planning-form-summary">Das <strong>{clockTime(item.start)}</strong> de {shortDate(localDay(item.start))} às <strong>{clockTime(item.end)}</strong> de {shortDate(localDay(item.end))} · {duration(item.minutes)}</p>)}
                {queues.has(stage.stageCode) && !clash && <PassingQueue queue={queues.get(stage.stageCode)} stage={stage} pieces={item.pieces} effects={effects} loading={Boolean(question)} machineName={name}
                  onAfter={() => change(stage.stageCode, passAfter(row, queues.get(stage.stageCode)))} onBefore={() => change(stage.stageCode, passBefore(row, queues.get(stage.stageCode)))} />}
                {clash && <p className="planning-warning planning-warning--clash" role="status"><AlertTriangle size={14} aria-hidden="true" /> <span><strong>Horário indisponível.</strong> {clash} <button type="button" className="planning-link" onClick={() => change(stage.stageCode, { touched: false, after: item.start })}>Usar o primeiro horário livre ({(({ day: freeDay, time }) => `${time}${freeDay !== localDay(item.start) ? ` de ${shortDate(freeDay)}` : ''}`)(suggestionOf(stage, item.start))})</button></span></p>}
                {previous && item.start < previous.end && <p className="planning-warning" role="status"><AlertTriangle size={14} aria-hidden="true" /> Começa antes de terminar a etapa {upper(previous.name)} ({clockTime(previous.end)} de {shortDate(localDay(previous.end))}).</p>}
                {resource?.maintenance && <p className="planning-warning" role="status"><Wrench size={14} aria-hidden="true" /> {resource.name} está em manutenção: {resource.maintenance.reason}</p>}
                {order.deadline && item?.minutes > 0 && localDay(item.end) > order.deadline && <p className="planning-warning" role="status"><AlertTriangle size={14} aria-hidden="true" /> Termina depois do prazo da OS ({fullDate(order.deadline)}).</p>}
              </>}
            </li>
          })}</ol>
        </>}
      </>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

// The whole OS opened from a block (Ver OS), in a large window of its own: the form rules of the block window
// (.payable-modal label, input…) would restyle the OS and the windows it opens, such as the history and Editar OS.
function OrderWindow({ code, renderOrder, onBack, onClose, backLabel = 'Voltar ao bloco' }) {
  const ref = useRef(null)
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close() }, [])
  return <dialog ref={ref} className="planning-os-modal" aria-labelledby="planning-os-title" onCancel={(event) => { event.preventDefault(); onClose() }} {...backdropClose(onClose)}>
    <header><h2 id="planning-os-title">{`Ordem de serviço ${code}`}</h2><button type="button" className="payable-icon" aria-label="Fechar janela" title="Fechar janela" onClick={onClose}><X size={20} /></button></header>
    <div className="planning-os-body">{renderOrder(code, onBack)}</div>
    <footer>{backLabel && <button className="admin-tool-button planning-back" type="button" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</button>}<button className="admin-tool-button" type="button" onClick={onClose}>Fechar</button></footer>
  </dialog>
}

// One block of the plan: its day, start, duration and pieces. The machine or service is the one defined in the OS for the
// stage; only a stage without it (an older OS) lets the block choose.
// Ver OS grows the same window and shows the whole OS; Voltar ao bloco returns with what was typed in the block kept.
function BlockModal({ data, block, renderOrder, onClose, onSaved }) {
  const [viewing, setViewing] = useState(false)
  const fixed = block.stageResource && data.resources.find((item) => item.type === block.stageResource.type && item.id === String(block.stageResource.id))
  const [resource, setResource] = useState(fixed ? resourceKey(fixed.type, fixed.id) : resourceKey(block.resourceType, block.resourceId))
  const [day, setDay] = useState(localDay(blockStart(block)))
  const [time, setTime] = useState(clockTime(blockStart(block)))
  const [hours, setHours] = useState(String(Math.floor(block.minutes / 60)))
  const [minutes, setMinutes] = useState(String(block.minutes % 60))
  const [quantity, setQuantity] = useState(block.quantity ? String(block.quantity) : '')
  const [locked, setLocked] = useState(Boolean(block.locked))
  const [holidays, setHolidays] = useState(data.holidays || [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const total = Math.max(0, Math.floor(Number(hours) || 0)) * 60 + Math.max(0, Math.floor(Number(minutes) || 0))
  const start = Date.parse(`${day}T${time}:00-03:00`), end = start + total * 60000
  const chosen = data.resources.find((item) => resourceKey(item.type, item.id) === resource)
  const days = touchedDays(total && block.status !== 'done' ? [{ start, end }] : [])
  const asked = holidays.filter((item) => item.work == null && days.has(item.date))
  const movedHere = block.plan && start === blockStart(block) && total === block.minutes
  async function submit(event) {
    event.preventDefault()
    if (!total) return setError('Informe a duração.')
    if (asked.length) return setError(`Responda se a fábrica vai trabalhar em ${shortDate(asked[0].date)} (${asked[0].name}).`)
    const [type, ...id] = resource.split(':')
    setBusy(true); setError('')
    try {
      await payableRequest(`/planning/blocks/${block.id}`, 'PUT', { orderCode: block.orderCode, stageCode: block.stageCode, resourceType: type, resourceId: id.join(':'), start: new Date(start).toISOString(), minutes: total, quantity: quantity ? Number(quantity) : null, locked })
      onSaved()
    } catch (caught) { setError(caught.message); setBusy(false) }
  }
  async function remove() {
    if (!window.confirm(`Tirar ${block.orderCode} · ${block.stageName} do planejamento?`)) return
    setBusy(true)
    try { await payableRequest(`/planning/blocks/${block.id}`, 'DELETE'); onSaved() } catch (caught) { setError(caught.message); setBusy(false) }
  }
  const machines = data.resources.filter((item) => item.type === 'machine'), services = data.resources.filter((item) => item.type === 'labor-service')
  if (viewing) return <OrderWindow code={block.orderCode} renderOrder={renderOrder} onBack={() => setViewing(false)} onClose={onClose} />
  return <PayableModal title="Bloco do planejamento" className="planning-modal" busy={busy} onClose={onClose} footer={<>
    <button className="admin-tool-button planning-remove" type="button" disabled={busy} onClick={remove}><Trash2 size={16} aria-hidden="true" />Tirar do plano</button>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="submit" form="planning-form" disabled={busy}><CalendarClock size={16} aria-hidden="true" />{busy ? 'Salvando...' : 'Salvar bloco'}</button></>}>
    <form id="planning-form" className="planning-form" onSubmit={submit}><fieldset disabled={busy}>
      <div className="planning-order-line"><p className="planning-order-facts"><strong>{block.orderCode} · {upper(block.stageName)}</strong> · {upper(block.service)}</p>{renderOrder && <button className="admin-tool-button planning-view-order" type="button" onClick={() => setViewing(true)}><FileText size={16} aria-hidden="true" />Ver OS</button>}</div>
      {fixed ? <p className="planning-order-facts">Máquina ou serviço: <strong>{fixed.name}</strong> (definido na OS)</p> : <label>Máquina ou serviço<select value={resource} onChange={(event) => setResource(event.target.value)}>
        <optgroup label="Máquinas">{machines.map((item) => <option key={item.id} value={resourceKey(item.type, item.id)}>{upper(item.name)}{item.maintenance ? ' (em manutenção)' : ''}</option>)}</optgroup>
        {services.length > 0 && <optgroup label="Serviços (hora homem)">{services.map((item) => <option key={item.id} value={resourceKey(item.type, item.id)}>{upper(item.name)}</option>)}</optgroup>}
      </select></label>}
      <div className="planning-form-row"><label>Dia<input type="date" value={day} onChange={(event) => event.target.value && setDay(event.target.value)} required /></label><label>Início<select value={time} onChange={(event) => setTime(event.target.value)}>{slots.map((slot) => <option key={slot} value={slot}>{slot}</option>)}</select></label></div>
      <div className="planning-form-row"><label>Duração (horas)<input type="number" min="0" step="1" inputMode="numeric" value={hours} onChange={(event) => setHours(event.target.value)} /></label><label>Minutos<input type="number" min="0" max="59" step="1" inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.target.value)} /></label><label>Peças (opcional)<input type="number" min="1" step="1" inputMode="numeric" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label></div>
      <p className="planning-form-summary">{total ? <>Termina às <strong>{clockTime(end)}</strong>{localDay(end) !== day ? ` de ${shortDate(localDay(end))}` : ''} · {duration(total)}</> : 'Informe a duração.'}</p>
      {movedHere && <p className="planning-moved"><History size={14} aria-hidden="true" /><span>{movedText(block)}</span></p>}
      <label className="planning-lock-field"><input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} /><Lock size={14} aria-hidden="true" /><span>Não mover automaticamente (cadeado)</span></label>
      <HolidayQuestions holidays={holidays} days={days} locked={locked} onAnswered={setHolidays} />
      {chosen?.maintenance && <p className="planning-warning" role="status"><Wrench size={14} aria-hidden="true" /> {chosen.name} está em manutenção: {chosen.maintenance.reason}</p>}
      {block.deadline && total > 0 && localDay(end) > block.deadline && <p className="planning-warning" role="status"><AlertTriangle size={14} aria-hidden="true" /> Termina depois do prazo da OS ({fullDate(block.deadline)}).</p>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}
