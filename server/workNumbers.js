import { offerItemText } from './offerItems.js'
import { activeInvoices, isPartialInvoice } from './partialBilling.js'
import { purchaseOrderNumbers } from './purchaseOrderNumbers.js'

// The numbers that identify a job, shown below the code of the offer or OS (2026-12-03): one line each and only the ones that
// exist. They are the same on the office panels, on the factory TV and on the tablet.

// Nº da cotação: the number of the proposal document (the quote of the letter models A/B, the number of the Nestlé form, the
// label of the Etiqueta sheet). Proposals from before the documents have none; an etiqueta OS gets it with its quote.
export function quoteNumberOf(record) {
  if (!record || record.labelQuote?.pending) return ''
  const document = record.proposal?.document
  const number = !document ? '' : document.model === 'nestle' ? document.number : document.model === 'etiqueta' ? document.labelNumber : document.quoteNumber
  return String(number ?? '').trim()
}

// The notes of the billing (2026-12-04): the number of each NFS-e and NF-e attached to the OS and of each nota de retorno.
// Only the office panels ask for them (`invoices`), never the factory TV nor the tablet of the operators.
// A note of a billing in parts (server/partialBilling.js) says how many pieces it billed while the OS is still being billed:
// "4990 (5 peças)"; with the last note attached, only the numbers ("4990, 5012").
const piecesOf = (file) => String(file.number ?? '').trim() && Number(file.pieces) > 0 ? `${String(file.number).trim()} (${file.pieces} ${Number(file.pieces) === 1 ? 'peça' : 'peças'})` : file.number
export function invoiceNumbers(order) {
  const joined = (numbers) => [...new Set(numbers.map((number) => String(number ?? '').trim()).filter(Boolean))].join(', ')
  const invoices = activeInvoices(order)
  const withPieces = invoices.some((file) => !isPartialInvoice(file, order)) ? (file) => file.number : piecesOf
  return [
    ['NFS-e', joined(invoices.filter((file) => file.label === 'NFS-e').map(withPieces))],
    ['NF-e', joined(invoices.filter((file) => file.label !== 'NFS-e').map(withPieces))],
    ['Nota de retorno', joined((order?.returnNotes || []).map((note) => note.number))],
  ].filter(([, number]) => number)
}

// [label, number]. `record` is the offer or the OS; `order` is the OS of an accepted offer, which has the purchase order and
// the nota de entrada. The tablet receives `quoteNumber` already resolved, without the proposal.
export function workNumbers(record, order = null, { invoices = false } = {}) {
  const text = (key) => String(order?.[key] || record?.[key] || '').trim()
  const label = text('labelNumber')
  const quote = String(record?.quoteNumber ?? '').trim() || quoteNumberOf(order) || quoteNumberOf(record)
  return [
    // The OS of one item of an offer with several (server/offerItems.js): "OF-2026-0002 · item 1 de 3".
    ['Oferta', offerItemText(record)],
    ['Cotação', quote === label ? '' : quote],
    // More than one (server/purchaseOrderNumbers.js): "Pedidos de compra: 4500, 4501".
    [purchaseOrderNumbers(text('purchaseOrderNumber')).length > 1 ? 'Pedidos de compra' : 'Pedido de compra', text('purchaseOrderNumber')],
    ['Nota de entrada', text('entryInvoiceNumber')],
    ['Etiqueta', label],
  ].filter(([, number]) => number).concat(invoices ? invoiceNumbers(order || record) : [])
}
