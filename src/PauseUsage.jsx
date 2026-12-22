import { useEffect, useMemo, useState } from 'react'
import { activityDateRange } from '../server/employeeActivity.js'
import { EmployeeActivities } from './EmployeeActivityModal.jsx'
import { payableRequest } from './payablesApi.js'
import RegistryHistoryModal from './RegistryHistoryModal.jsx'
import { RecordsTable } from './RegistryWorkModal.jsx'
import { upper } from './displayCase.js'
import './employeeActivity.css'

// Cadastros › Razões de pausas and Funcionários, the "i" (2026-12-22): the history of the registration and, in tabs, every
// pause recorded with the reason or by the employee (server/pauseUsage.js), from the latest; the titles sort it as the
// other tabs of Cadastros. A line opens the OS (Ver OS).
const periods = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['7days', 'Últimos 7 dias'], ['30days', 'Últimos 30 dias'], ['all', 'Desde sempre'], ['date', 'Data específica']]
const bahiaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const moment = (at) => at ? new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

// How long the work stood still: from the pause to the return of the same person to the OS.
export function pauseDuration(ms) {
  if (ms == null) return ''
  const minutes = Math.round(ms / 60000)
  if (minutes < 1) return 'menos de 1 min'
  const hours = Math.floor(minutes / 60), rest = minutes % 60
  if (hours >= 24) return `${plural(Math.floor(hours / 24), 'dia', 'dias')}${hours % 24 ? ` ${hours % 24} h` : ''}`
  return hours ? `${hours} h${rest ? ` ${String(rest).padStart(2, '0')} min` : ''}` : `${rest} min`
}

const column = {
  at: { key: 'at', label: 'Data e hora', value: (row) => row.at, numeric: true, cell: (row) => moment(row.at) },
  employee: { key: 'employeeName', label: 'Funcionário', value: (row) => row.employeeName },
  reason: { key: 'reason', label: 'Razão da pausa', value: (row) => row.reason },
  order: { key: 'orderCode', label: 'OS', value: (row) => row.orderCode, numeric: true, cell: (row) => <strong className="registry-work-code">{row.orderCode}</strong> },
  title: { key: 'title', label: 'Título', value: (row) => row.title, cell: (row) => upper(row.title), wide: true },
  stage: { key: 'stage', label: 'Etapa', value: (row) => row.stage },
  resource: { key: 'resource', label: 'Máquina / serviço', value: (row) => row.resource },
  resumed: { key: 'resumedAt', label: 'Retomada', value: (row) => row.resumedAt, numeric: true, cell: (row) => moment(row.resumedAt) },
  stopped: { key: 'pausedMs', label: 'Tempo parado', value: (row) => row.pausedMs, numeric: true, cell: (row) => pauseDuration(row.pausedMs) },
}
const reasonColumns = [column.at, column.employee, column.order, column.title, column.stage, column.resource, column.resumed, column.stopped]
const employeeColumns = [column.at, column.reason, column.order, column.title, column.stage, column.resource, column.resumed, column.stopped]

function usePauseUsage(url) {
  const [state, setState] = useState({ rows: null, names: [], error: '' }), [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setState((current) => ({ ...current, error: '' }))
    payableRequest(url).then((result) => { if (active) setState({ rows: result.items.map((row) => ({ ...row, key: row.id })), names: result.names || [], error: '' }) })
      .catch((caught) => { if (active) setState((current) => ({ ...current, error: caught.message })) })
    return () => { active = false }
  }, [url, retry])
  return { ...state, retry: () => setRetry((value) => value + 1) }
}

// `who`: 'reason' (the people who used it) or 'employee' (the reasons used).
function PausesPanel({ usage, columns, label, empty, who, onSelectOrder }) {
  const [period, setPeriod] = useState('all'), [date, setDate] = useState(bahiaToday)
  const rows = useMemo(() => {
    if (!usage.rows || period === 'date' && !date) return []
    let range = null
    try { range = activityDateRange(period, date) } catch { return [] }
    return range ? usage.rows.filter((row) => { const at = Date.parse(row.at); return at >= range.start && at < range.end }) : usage.rows
  }, [usage.rows, period, date])
  if (usage.error && !usage.rows) return <div className="employee-activity-error"><p role="alert">{usage.error}</p><button type="button" onClick={usage.retry}>Tentar novamente</button></div>
  if (!usage.rows) return <p role="status">Carregando as pausas...</p>
  const distinct = new Set(rows.map((row) => who === 'reason' ? String(row.employeeId ?? row.employeeName) : row.reason)).size
  const stopped = rows.reduce((sum, row) => sum + (row.pausedMs || 0), 0)
  const summary = [plural(rows.length, 'pausa', 'pausas'), rows.length > 0 && (who === 'reason' ? plural(distinct, 'funcionário', 'funcionários') : plural(distinct, 'razão', 'razões')), stopped > 0 && `Tempo parado até a retomada: ${pauseDuration(stopped)}`].filter(Boolean).join(' · ')
  const former = usage.names.slice(1)
  return <>
    <div className="employee-activity-filters registry-pause-filters">
      <label>Período<select aria-label="Período" value={period} onChange={(event) => setPeriod(event.target.value)}>{periods.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      {period === 'date' && <label>Data específica<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>}
      <span role="status">{summary}</span>
    </div>
    {former.length > 0 && <p className="payable-hint registry-pause-former">Inclui as pausas registradas com {former.length === 1 ? 'o nome anterior' : 'os nomes anteriores'}: {former.map((name) => `“${name}”`).join(', ')}.</p>}
    <RecordsTable rows={rows} columns={columns} label={label} empty={period === 'date' && !date ? 'Selecione uma data.' : usage.rows.length ? 'Nenhuma pausa registrada neste período.' : empty} onOpen={onSelectOrder && ((row) => onSelectOrder(row.orderCode))} openLabel={(row) => `Abrir a ${row.orderCode}`} />
  </>
}

export function PauseReasonInfoModal({ record, onSelectOrder, onClose }) {
  const usage = usePauseUsage(`/pause-reasons/${encodeURIComponent(record.id)}/usage`)
  return <RegistryHistoryModal registry="pauseReasons" record={record} title={`Razão de pausa · ${record.name}`} onClose={onClose} tabs={[
    { key: 'usage', label: 'Uso', count: usage.rows?.length ?? null, render: () => <PausesPanel usage={usage} columns={reasonColumns} who="reason" label={`Pausas com ${record.name}`} empty="Nenhuma pausa registrada com esta razão." onSelectOrder={onSelectOrder} /> },
  ]} />
}

// The activities keep the period of before, starting from today; the pauses start from the whole history.
export function EmployeeInfoModal({ record, onSelectOrder, onClose }) {
  const usage = usePauseUsage(`/employees/${encodeURIComponent(record.id)}/pauses`)
  return <RegistryHistoryModal registry="employees" record={record} title={`Funcionário · ${record.name}`} onClose={onClose} tabs={[
    { key: 'activities', label: 'Atividades', render: () => <EmployeeActivities employee={record} /> },
    { key: 'pauses', label: 'Pausas', count: usage.rows?.length ?? null, render: () => <PausesPanel usage={usage} columns={employeeColumns} who="employee" label={`Pausas de ${record.name}`} empty="Nenhuma pausa registrada por este funcionário." onSelectOrder={onSelectOrder} /> },
  ]} />
}
