import { todayBahia } from '../server/payableRules.js'
import { activeInvoices, isPartialInvoice } from '../server/partialBilling.js'
import { inApprovedBlock } from '../server/labelQuoteRules.js'

// "Aguardando NF-e" (2026-11-27): an OS whose operators finished every piece stays in Serviços em andamento until the
// receivable is scheduled (the green button). It no longer follows the production, so it goes to its own block at the
// end of the panel, the one waiting longest first, with how long it has been waiting: yellow from 5 days, red from 10.
export const INVOICE_WAIT_WARN_DAYS = 5
export const INVOICE_WAIT_LATE_DAYS = 10

export const awaitingInvoice = (order) => order?.operation?.status === 'completed'
// "Etiqueta aprovada" (2026-12-29, server/labelQuoteRules.js): of those, the etiquetas whose quote was saved, in their own block.
export const approvedLabel = (order) => awaitingInvoice(order) && inApprovedBlock(order)
const completedMs = (order) => { const at = Date.parse(order?.operation?.completedAt); return Number.isFinite(at) ? at : null }

// Whole days (Bahia) since the day the production was completed: "hoje", "há 1 dia", "há 12 dias".
export function invoiceWait(order, today = todayBahia()) {
  const at = completedMs(order)
  if (at == null) return null
  const days = Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${todayBahia(new Date(at))}T12:00:00Z`)) / 86400000))
  return { days, label: days === 0 ? 'hoje' : days === 1 ? 'há 1 dia' : `há ${days} dias`, tone: days >= INVOICE_WAIT_LATE_DAYS ? 'late' : days >= INVOICE_WAIT_WARN_DAYS ? 'warn' : 'ok' }
}

// The one waiting longest first; an OS without the moment of completion goes last.
export const byLongestWait = (orders) => [...orders].sort((left, right) => (completedMs(left) ?? Infinity) - (completedMs(right) ?? Infinity) || String(left.code).localeCompare(String(right.code), 'pt-BR', { numeric: true }))

// "Faturado" (2026-12-04): below "Não faturado", the OS concluded in the last 30 days, again on purpose (they are also in
// Serviços concluídos), so the billing of each job is seen on one screen. Faturada em: the day the first NF-e was attached;
// an OS concluded without NF-e (marked "Sem NF-e") counts from that day, an older one from its conclusion. An OS billed in
// parts (server/partialBilling.js) counts from its last note, the one that finished the billing.
export const INVOICED_DAYS = 30
export const concludedOrder = (order) => order?.operation?.status === 'completed' && Boolean(order.operation.completionAcknowledgedAt)
export function invoicedAt(order) {
  const attached = activeInvoices(order).map((file) => Date.parse(file.uploadedAt)).filter(Number.isFinite)
  if (attached.length) return activeInvoices(order).some((file) => isPartialInvoice(file, order)) ? Math.max(...attached) : Math.min(...attached)
  return [order?.invoiceSkipped?.at, order?.operation?.completionAcknowledgedAt].map((value) => Date.parse(value)).find(Number.isFinite) ?? null
}
// The days count in Bahia: today and the 30 days before it. The last one invoiced first.
export function recentlyInvoiced(orders, now = Date.now()) {
  const since = new Date(Date.parse(`${todayBahia(new Date(now))}T12:00:00Z`) - INVOICED_DAYS * 86400000).toISOString().slice(0, 10)
  return orders.filter((order) => { const at = concludedOrder(order) ? invoicedAt(order) : null; return at != null && todayBahia(new Date(at)) >= since })
    .sort((left, right) => invoicedAt(right) - invoicedAt(left) || String(right.code).localeCompare(String(left.code), 'pt-BR', { numeric: true }))
}
