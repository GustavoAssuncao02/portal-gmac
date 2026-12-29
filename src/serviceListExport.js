import { exportListFile } from './offerListExport.js'
import { upper } from './displayCase.js'
import { currentPieceProgress, isEmergency } from './serviceProgress.js'
import { collaboratorNames, panelDeadline, panelDuration } from './ServicePanelRow.jsx'
import { missingPurchaseInfo } from './purchaseOrders.js'
import { operationElapsed } from '../server/operationSessions.js'
import { invoiceNumbers, workNumbers } from '../server/workNumbers.js'
import { osValueOf } from '../server/proposalMath.js'
import { stageGroupLabel } from '../server/serviceStages.js'
import { pendingOrderMaterials } from '../server/pendingMaterials.js'
import { activeInvoices, billedInParts, billedPieces, billingDeferred, billingDeferredText, isPartialInvoice, onlyCancelledInvoices } from '../server/partialBilling.js'
import { labelApprovedText, labelQuotePendingText } from '../server/labelQuoteRules.js'
import { quantityLabel } from '../server/quantityUnits.js'
import { offerRequesterNames } from '../server/offerRequesters.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { hasOwnTitle } from '../server/offerItems.js'

// Serviços em andamento and Serviços concluídos › Exportar (2026-12-15): the OS on the screen, in its order, in PDF completo,
// PDF simplificado or PNG, with the texts of the panel (stage, pieces, active time, deadline, status). The server lays them
// out (server/serviceListExport.js); the PNG is drawn here, as on Ofertas (src/offerListExport.js).
const SERVICE_LIST_TYPE = 'application/vnd.gmac.service-list+json'
const statusLabels = { waiting: 'Aguardando', running: 'Em execução', paused: 'Pausado', stage_done: 'Etapa concluída', finalizing: 'Finalizando', completed: 'Concluído' }
const brDay = (value) => { const day = /^\d{4}-\d{2}-\d{2}/.test(String(value || '')) ? String(value).slice(0, 10) : value ? requestDay(value) : ''; return day ? day.split('-').reverse().join('/') : '' }
const moment = (value) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : ''
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const numbersText = (pairs) => pairs.map(([label, number]) => `${label}: ${number}`).join(' · ')

// One OS as the panel shows it. `block`: '' (the list), 'invoice' (Não faturado), 'approved' (Etiqueta aprovada) or 'invoiced' (Faturado); `offer`: its offer.
export function serviceExportRow(order, { now = Date.now(), completed = false, block = '', city = '', offer = null } = {}) {
  const operation = order.operation || { stages: [] }
  const done = operation.status === 'completed'
  const due = panelDeadline({ ...order, operation }, now)
  const progress = currentPieceProgress(operation, order.quantity)
  const current = progress.stages.find((stage) => !stage.filled)
  const withoutInvoice = Boolean(order.invoiceSkipped) && !activeInvoices(order).length
  const cancelledInvoice = !withoutInvoice && onlyCancelledInvoices(order)
  const billedMark = billedInParts(order) && !activeInvoices(order).some((file) => !isPartialInvoice(file, order)) ? `Faturada ${billedPieces(order)} de ${order.quantity}` : ''
  const deferred = billingDeferred({ ...order, operation })
  const proposal = order.proposal
  const margin = Number(proposal?.margin)
  return {
    code: order.code, service: upper(hasOwnTitle(order) ? `${order.title} (${order.service})` : order.service), company: upper(order.company), city: upper(city), document: order.cnpj || '',
    quantity: upper(quantityLabel(order.quantity, order.quantityUnit, { short: true })),
    pieces: `${progress.completedPieces} de ${order.quantity}`,
    stage: current ? [stageGroupLabel(current), upper(current.name)].filter(Boolean).join(' · ') : operation.stages?.length ? 'Etapas concluídas' : 'Não definida',
    stages: progress.stages.map((stage, index) => `${index + 1}. ${upper(stage.name)} · ${stage.count}/${order.quantity}`).join('\n'),
    active: panelDuration(operationElapsed(operation, now)), planned: proposal?.totalTime ? `Previsto: ${proposal.totalTime}` : '',
    remaining: done ? '' : due.remaining, delivery: brDay(/^\d{4}-\d{2}-\d{2}/.test(String(proposal?.deadline || '')) ? proposal.deadline : order.deadline),
    completion: moment(operation.completedAt) || moment(operation.completionAcknowledgedAt), deadlineState: due.label,
    status: block === 'invoice' ? 'Não faturado' : block === 'approved' ? labelApprovedText : block === 'invoiced' ? (withoutInvoice ? 'Sem NF-e' : cancelledInvoice ? 'NF-e cancelada' : 'Faturado') : completed || done ? 'Concluído' : due.label,
    statusNote: completed || block || done ? '' : statusLabels[operation.status] || '',
    flags: [deferred && [billingDeferredText, deferred.note].filter(Boolean).join(': '), completed && withoutInvoice && 'Sem NF-e', (completed || ['invoice', 'approved'].includes(block)) && cancelledInvoice && 'NF-e cancelada', isEmergency(order) && 'Emergencial', pendingOrderMaterials(order).length > 0 && !completed && 'Material pendente', ...(!completed && !block ? missingPurchaseInfo(order).map((item) => `Sem ${item}`) : []), billedMark].filter(Boolean).join(' · '),
    collaborators: upper(collaboratorNames(order)), requesters: offer ? offerRequesterNames(offer).map(upper).join(', ') : '', buyer: upper(offer?.buyer || ''),
    offer: offer?.code || '', numbers: numbersText(workNumbers(order)), invoices: numbersText(invoiceNumbers(order).filter(([label]) => label !== 'Nota de retorno')),
    returnNotes: (order.returnNotes || []).map((note) => note.number).filter(Boolean).join(', '),
    administrative: order.purchaseOrders?.length ? `Possui (${order.purchaseOrders.length})` : 'Não possui',
    value: order.labelQuote?.pending ? labelQuotePendingText : proposal ? money(osValueOf(proposal)) : '',
    margin: proposal && Number.isFinite(margin) ? `${margin.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '',
    requested: brDay(order.requestedAt), created: brDay(order.createdAt), description: upper(order.description || ''),
  }
}

// `kind`: full, simple or png; `sections`: [{ name, rows }] (rows from serviceExportRow).
export const exportServiceList = (kind, { completed, sections, filters }) => exportListFile({ route: '/api/service-list/export', type: SERVICE_LIST_TYPE, name: completed ? 'Serviços concluídos' : 'Serviços em andamento', kind, body: { completed, sections, filters } })
