import { useEffect, useState } from 'react'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { SortableRows, SortHeader } from './RegistryList.jsx'
import './employeeActivity.css'
import './machineHistory.css'
import { upper } from './displayCase.js'

// Every use of a machine or of a labor service, with the period: the tab Uso of the "i" of Máquinas and Serviços
// (2026-12-23, ResourceInfoModal.jsx), which before was a window of its own.
export const resourcePaths = { machine: '/machines', service: '/labor-services' }

const periods = [['all', 'Desde sempre'], ['today', 'Hoje'], ['yesterday', 'Ontem'], ['7days', 'Últimos 7 dias'], ['30days', 'Últimos 30 dias'], ['date', 'Data específica']]
export const endings = { paused: 'Trabalho pausado', stage_completed: 'Etapa concluída', completed: 'OS concluída', machine_changed: 'Troca de máquina', labor_service_changed: 'Troca de serviço', resource_changed: 'Troca para serviço de hora homem', session_ended: 'OS concluída', admin_interrupted: 'Interrupção administrativa' }
const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })
const duration = (ms) => {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')
}

export function ResourceUses({ kind, resource, onSelectOrder }) {
  const [period, setPeriod] = useState('all')
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()))
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true, pending = false
    setItems(null)
    setError('')
    if (period === 'date' && !date) { setItems([]); return undefined }
    const query = new URLSearchParams({ period, ...(period === 'date' ? { date } : {}) })
    async function refresh() {
      if (pending || !active) return
      pending = true
      try {
        const data = await payableRequest(`${resourcePaths[kind]}/${encodeURIComponent(resource.id)}/history?${query}`)
        if (active) { setItems(data.items); setError('') }
      } catch (failure) { if (active) { setError(failure.message); setItems((current) => current || []) } }
      finally { pending = false }
    }
    refresh()
    const stopPolling = pollWhileVisible(refresh, 10000)
    return () => { active = false; stopPolling() }
  }, [kind, resource.id, period, date, retry])

  return <div className="employee-activity-panel resource-uses">
    <div className="employee-activity-filters"><label>Período<select aria-label="Período" value={period} onChange={(event) => setPeriod(event.target.value)}>{periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{period === 'date' && <label>Data específica<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>}<span role="status">{items === null ? 'Carregando...' : `${items.length} ${items.length === 1 ? 'utilização' : 'utilizações'}`}</span></div>
    {error && <div className="employee-activity-error"><p role="alert">{error}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>Tentar novamente</button></div>}
    <div className="employee-activity-content" aria-busy={items === null}><div className="employee-activity-table-scroll"><SortableRows rows={items || []} columns={[{ key: "Operador", label: "Operador", value: (item) => item.employeeName }, { key: "OS / Serviço", label: "OS / Serviço", value: (item) => item.orderCode }, { key: "Início", label: "Início", value: (item) => item.startedAt, numeric: true }, { key: "Encerramento", label: "Encerramento", value: (item) => item.endedAt, numeric: true }, { key: "Tempo no período", label: "Tempo no período", value: (item) => item.durationMs, numeric: true }, { key: "Situação", label: "Situação", value: (item) => item.active ? 'Em andamento' : item.endedBy }]}>{(sorted) => <table><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /><SortHeader column={sorted.columns[3]} list={sorted} /><SortHeader column={sorted.columns[4]} list={sorted} /><SortHeader column={sorted.columns[5]} list={sorted} /></tr></thead><tbody>
      {items === null ? <tr><td colSpan={6} className="employee-activity-empty">Carregando histórico...</td></tr> : items.length ? sorted.rows.map((item) => <tr key={item.id}>
        <td data-label="Operador"><strong>{item.employeeName}</strong></td><td data-label="OS / Serviço">{onSelectOrder ? <button type="button" className="resource-uses-order" title={`Abrir a ${item.orderCode}`} onClick={() => onSelectOrder(item.orderCode)}>{item.orderCode}</button> : <strong>{item.orderCode}</strong>}<span>{upper(item.service)}</span></td><td data-label="Início">{moment(item.startedAt)}</td><td data-label="Encerramento">{item.endedAt ? moment(item.endedAt) : 'Em andamento'}</td><td data-label="Tempo no período" className="machine-history-duration">{duration(item.durationMs)}</td><td data-label="Situação"><span className={`machine-history-status ${item.active ? 'machine-history-status--active' : ''}`}>{item.active ? 'Em uso' : endings[item.endedBy] || 'Utilização encerrada'}</span>{item.reason && <small>{item.reason}</small>}</td>
      </tr>) : <tr><td colSpan={6} className="employee-activity-empty">{period === 'date' && !date ? 'Selecione uma data.' : 'Nenhuma utilização registrada neste período.'}</td></tr>}
    </tbody></table>}</SortableRows></div></div>
  </div>
}
