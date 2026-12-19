import { TriangleAlert } from 'lucide-react'
import PieceTrack, { workingStageKeys } from './PieceTrack.jsx'
import { stageGroupLabel } from '../server/serviceStages.js'
import { serviceDeadline } from './serviceDeadline.js'
import { currentPieceProgress, isEmergency } from './serviceProgress.js'
import { pendingOrderMaterials } from '../server/pendingMaterials.js'
import { operationElapsed } from '../server/operationSessions.js'
import { formatQuantity } from '../server/materialUnits.js'
import { upper } from './displayCase.js'
import { missingPurchaseInfo } from './purchaseOrders.js'
import WorkNumbers from './WorkNumbers.jsx'
import PlannedTime from './PlannedTime.jsx'
import { shortName, stageWorkers } from './stageWork.js'
import { activeInvoices, billedInParts, billedPieces, isPartialInvoice, onlyCancelledInvoices } from '../server/partialBilling.js'
import './partialBilling.css'
import { hasOwnTitle, workTitle } from '../server/offerItems.js'

export const panelDuration = (milliseconds) => {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000)
  return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60].map((value) => String(value).padStart(2, '0')).join(':')
}
export const collaboratorNames = (order) => (order.collaborators || []).map((person) => person.name).join(', ')
// A finished OS is measured against its deadline at the moment it was completed.
export function panelDeadline(order, now) {
  const completedAt = Date.parse(order.operation.completedAt)
  return serviceDeadline(order, order.operation.status === 'completed' && Number.isFinite(completedAt) ? completedAt : now)
}

// One OS of the services panel. The actions are optional: without them (the operator's tablet before the code) the row
// only follows the work, with no button to open the OS.
// Every stage has every piece of the OS (the rule of the completion on the server, server/operations.js allStagesDone).
export const allStagesDone = (operation, quantity) => operation.stages.length > 0 && operation.stages.every((stage) => Number(operation.stageCounts?.[stage.key] || 0) === Number(quantity))

// `invoiceNumbers`: the notes of the billing below the code (office panels only, not the factory TV nor the tablet).
export default function ServicePanelRow({ order, now, completedView = false, highlighted = false, invoiceNumbers = false, city = '', onSelectOrder, onMaterialAlert, onCompletedStatus, onCompleteOperator }) {
  const operation = order.operation
  const due = operation.status === 'completed' ? { key: 'completed', label: 'Concluído', remaining: '—' } : panelDeadline(order, now)
  const pieceProgress = currentPieceProgress(operation, order.quantity)
  const completedPieces = pieceProgress.completedPieces
  const current = pieceProgress.stages.find((stage) => !stage.filled)
  const completionAt = [operation.completedAt, operation.completionAcknowledgedAt, order.createdAt].find((value) => Number.isFinite(Date.parse(value)))
  const workers = completedView ? new Map() : stageWorkers(operation, order.quantity)
  const pendingMaterials = pendingOrderMaterials(order)
  const hasPendingMaterial = !completedView && pendingMaterials.length > 0
  const materialTitle = pendingMaterials.map((material) => `${material.name}: ${formatQuantity(material.quantity, material.unit)} pendentes`).join('; ')
  // Accepted with pending information (purchase order, nota de entrada): a quiet reminder for the office, only on the
  // admin panel, never on the tablet.
  const missingInfo = onSelectOrder && !completedView ? missingPurchaseInfo(order) : []
  // Billed in parts (server/partialBilling.js) and still without the last note: "Faturada 5 de 10" (office panels only).
  const billedMark = invoiceNumbers && billedInParts(order) && !activeInvoices(order).some((file) => !isPartialInvoice(file, order)) ? `Faturada ${billedPieces(order)} de ${order.quantity}` : ''
  return <tr className={[hasPendingMaterial ? 'admin-os-row--material-pending' : '', highlighted ? 'admin-os-row--reopened' : '', isEmergency(order) ? 'admin-os-row--emergency' : ''].filter(Boolean).join(' ') || undefined}><td><strong>{upper(workTitle(order))}</strong>{hasOwnTitle(order) && <small className="os-title-item">{upper(order.service)}</small>}<small>{order.code}{isEmergency(order) && <> · <span className="os-emergency-label">Emergencial</span></>}</small><WorkNumbers record={order} invoices={invoiceNumbers} />{hasPendingMaterial && (onMaterialAlert ? <button type="button" className="admin-os-material-alert" title={materialTitle} onClick={() => onMaterialAlert(order.code)}><TriangleAlert size={16} aria-hidden="true" />Material pendente</button> : <span className="admin-os-material-alert" title={materialTitle}><TriangleAlert size={16} aria-hidden="true" />Material pendente</span>)}{missingInfo.length > 0 && <span className="admin-os-po-missing" title={`Falta informar ${missingInfo.join(' e ')}: informe em Ver OS.`}>{missingInfo.map((item) => <span key={item}>Sem {item}</span>)}</span>}{billedMark && <span className="admin-os-billed-parts" title="Faturamento em partes: peças já faturadas antes da conclusão.">{billedMark}</span>}</td><td data-label="Cliente">{order.company}{city && <small className="client-city">{upper(city)}</small>}</td>{completedView && <td data-label="Colaboradores">{collaboratorNames(order) || '—'}</td>}<td data-label="Etapa atual">{current ? stageGroupLabel(current) || 'Não definida' : operation.stages.length ? 'Etapas concluídas' : 'Não definida'}</td><td data-label="Peças concluídas">{completedPieces}/{order.quantity}</td>
    {!completedView && <td data-label="Progresso">{operation.stages.length ? <div className={`admin-os-stage-track admin-os-stage-track--${due.key}${operation.stages.length > 8 ? ' admin-os-stage-track--many' : ''}`} style={{ '--stage-count': operation.stages.length, '--stage-columns': pieceProgress.stages.map((stage, index) => `${String(index + 1).length + stage.name.length + 3}fr`).join(' ') }} role="group" aria-label={`Progresso da peça ${pieceProgress.pieceNumber} de ${order.quantity}. Progresso total: ${operation.progress}%. ${due.label}`}>
      {pieceProgress.stages.map((stage, index) => <span className={`admin-os-stage admin-os-stage--pieces${workers.has(stage.key) ? ' admin-os-stage--worked' : ''}`} key={stage.key}>
        {/* Who is on the stage now, above it. */}
        {workers.has(stage.key) && <span className="admin-os-stage-workers">{workers.get(stage.key).map((name) => <span key={name} title={upper(name)}>{upper(shortName(name))}</span>)}</span>}
        <span className="admin-os-stage-label">{index + 1}. {upper(stage.name)}</span>
        <span className="admin-os-stage-block"><PieceTrack count={stage.count} quantity={order.quantity} working={workingStageKeys(operation, order.quantity).has(stage.key)} label={stage.name} /></span>
      </span>)}
    </div> : <span className="admin-os-stage-empty">Etapas não definidas</span>}</td>}
    <td data-label="Tempo ativo">{completedView ? panelDuration(operationElapsed(operation, now)) : <PlannedTime order={order} now={now}>{panelDuration(operationElapsed(operation, now))}</PlannedTime>}</td><td data-label={completedView ? 'Conclusão' : 'Tempo restante'} className={`admin-os-remaining admin-os-remaining--${due.key}`}>{completedView ? completionAt ? new Date(completionAt).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : '—' : due.remaining}</td><td data-label="Status">{completedView ? <span className="admin-os-status-cell"><span className="admin-os-status admin-os-status--completed">Concluído</span>{order.invoiceSkipped && !activeInvoices(order).length ? <span className="admin-os-no-invoice" title="Concluída sem NF-e: nenhuma conta a receber foi gerada. A NF-e pode ser importada em Ver OS.">Sem NF-e</span> : onlyCancelledInvoices(order) && <span className="admin-os-no-invoice" title="A NF-e desta OS foi cancelada. A nova nota pode ser importada em Ver OS.">NF-e cancelada</span>}</span> : operation.status === 'completed' ? onCompletedStatus ? <button className="admin-os-status admin-os-status--completed" type="button" aria-label="Não faturado" title="Anexar a NF-e e concluir a OS" aria-haspopup="dialog" onClick={() => onCompletedStatus(order.code)}>Não faturado</button> : <span className="admin-os-status admin-os-status--completed">Concluído</span> : <span className={`admin-os-status admin-os-status--deadline-${due.key}`}>{due.label}</span>}</td>{completedView && <td data-label="Anexos administrativos">{order.purchaseOrders?.length ? <span className="admin-os-po admin-os-po--yes">Possui ({order.purchaseOrders.length})</span> : <span className="admin-os-po admin-os-po--no">Não possui</span>}</td>}{onSelectOrder && <td><button type="button" onClick={() => onSelectOrder(order.code)}>Ver OS</button>{onCompleteOperator && !completedView && operation.status !== 'completed' && allStagesDone(operation, order.quantity) && <button type="button" className="admin-os-complete-operator" aria-haspopup="dialog" onClick={() => onCompleteOperator(order.code)}>Concluir atividades do Operador</button>}</td>}</tr>
}
