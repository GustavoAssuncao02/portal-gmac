import { useEffect, useState } from 'react'
import { ClipboardList, FileText } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { elapsedLabel, sessionStart, stationSource } from './factoryMapData.js'
import { panelDeadline } from './ServicePanelRow.jsx'
import { isEmergency } from './serviceProgress.js'
import { activeEmployeeNames, operationElapsed } from '../server/operationSessions.js'
import { hasOwnTitle, workTitle } from '../server/offerItems.js'
import { readyPieces } from '../server/partialBilling.js'
import { quantityLabel } from '../server/quantityUnits.js'
import { upper } from './displayCase.js'

// Posto do mapa da Área de trabalho: o resumo da OS de quem está nele e as últimas atividades. Sem valores em dinheiro, pois
// o mapa pode ficar aberto em uma tela da fábrica.
const moment = (value) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : ''
const day = (value) => /^\d{4}-\d{2}-\d{2}/.test(value || '') ? value.slice(0, 10).split('-').reverse().join('/') : value || ''
const period = (ms) => { const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60); return minutes < 1 ? 'menos de 1 min' : `${hours ? `${hours} h ` : ''}${hours ? String(minutes % 60).padStart(2, '0') : minutes} min` }

function OrderSummary({ session, resource }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const { order } = session, due = panelDeadline(order, now)
  const facts = [
    ['Funcionário', upper(session.employeeName) || 'Não identificado'], ['Neste trabalho há', elapsedLabel(now - sessionStart(session))],
    ['Máquina ou serviço', upper(resource)], ['Etapa atual', upper(session.workStageName || session.stageName) || 'Não informada'],
    ['Cliente', upper(order.company)], ...(hasOwnTitle(order) ? [['Peça/Serviço', upper(order.service)]] : []),
    ['Peças prontas', `${readyPieces(order, order.operation)} de ${quantityLabel(order.quantity, order.quantityUnit)}`],
    ['Prazo', order.deadline ? <>{day(order.deadline)} <span className={`planning-due planning-due--${due.key}`}>{due.label}</span></> : 'Não informado'],
    ['Tempo total da OS', elapsedLabel(operationElapsed(order.operation, now))], ['Trabalhando na OS agora', upper(activeEmployeeNames(order.operation))],
  ]
  return <section className="station-order" aria-label={`Resumo da ${order.code}`}>
    <h3>{order.code}{isEmergency(order) && <span className="planning-emergency">Emergência</span>}</h3>
    <p className="station-order-title">{upper(workTitle(order))}</p>
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>
}

function Activities({ source }) {
  const [items, setItems] = useState(null), [error, setError] = useState('')
  const query = new URLSearchParams(source).toString()
  useEffect(() => {
    let active = true
    setItems(null); setError('')
    const load = () => payableRequest(`/operations/station-activities?${query}`).then((result) => { if (active) { setItems(result.items || []); setError('') } }).catch((caught) => { if (active) setError(caught.message) })
    load()
    const stop = pollWhileVisible(load, 30000)
    return () => { active = false; stop() }
  }, [query])
  if (error && !items) return <p className="admin-tool-error" role="alert">{error}</p>
  if (!items) return <p>Carregando atividades...</p>
  if (!items.length) return <p className="station-empty">Nenhuma atividade registrada.</p>
  const general = Boolean(source.area)
  return <div className="station-activities"><table>
    <thead><tr><th>Início</th><th>Fim</th><th>Duração</th><th>Funcionário</th><th>OS</th><th>Etapa</th><th>Peças</th></tr></thead>
    <tbody>{items.map((item) => <tr key={item.id}>
      <td data-label="Início">{moment(item.startedAt)}</td>
      <td data-label="Fim">{item.endedAt ? <>{moment(item.endedAt)}<small>{item.ending}</small></> : <span className="station-now">Em andamento</span>}</td>
      <td data-label="Duração">{period(item.durationMs)}</td>
      <td data-label="Funcionário">{upper(item.employeeName) || 'NÃO IDENTIFICADO'}</td>
      <td data-label="OS"><strong>{item.orderCode}</strong><small>{upper(item.title)}</small></td>
      <td data-label="Etapa">{upper(item.stageName) || '—'}{general && item.resource && <small>{upper(item.resource)}</small>}</td>
      <td data-label="Peças">{item.pieces || '—'}</td>
    </tr>)}</tbody>
  </table></div>
}

// `selected`: o posto clicado e a sessão que estava nele. Nos postos preenchidos por ordem de chegada, a pessoa pode mudar de
// lugar com a janela aberta: a janela segue a pessoa, nunca passa para a OS de outra.
export default function StationModal({ stations, selected, idleText, onOpenOrder, onClose }) {
  const holder = selected.sessionId && stations.find((station) => station.work.some((session) => session.id === selected.sessionId))
  // Quem estava fora da planta some da lista ao terminar: a janela continua com o posto que abriu.
  const found = holder || stations.find((item) => item.key === selected.key), [opened] = useState(found), station = found || opened
  // Posto parado quando a janela abriu: se alguém começar nele, o resumo aparece.
  const session = selected.sessionId ? holder?.work.find((item) => item.id === selected.sessionId) : station.work[0]
  const [source] = useState(() => stationSource(station))
  return <PayableModal title={upper(station.area === 'external' ? 'Serviços externos' : station.machineName)} wide className="station-modal" onClose={onClose} footer={<>
    {session && onOpenOrder && <button type="button" className="admin-tool-button" onClick={() => onOpenOrder(session.orderCode)}><FileText size={16} aria-hidden="true" />Ver OS completa</button>}
    <button type="button" className="admin-tool-button" onClick={onClose}>Fechar</button></>}>
    {session ? <OrderSummary session={session} resource={station.machineName} /> : <p className="station-idle">{selected.sessionId ? 'O trabalho que estava em andamento foi encerrado.' : idleText(station)}{!selected.sessionId && station.maintenance?.reason ? `: ${station.maintenance.reason}` : ''}</p>}
    <section><h3><ClipboardList size={17} aria-hidden="true" />Últimas atividades</h3>{source ? <Activities source={source} /> : <p className="station-empty">As atividades aparecem depois que a máquina for cadastrada.</p>}</section>
  </PayableModal>
}
