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
export function invoiceNumbers(order) {
  const joined = (numbers) => [...new Set(numbers.map((number) => String(number ?? '').trim()).filter(Boolean))].join(', ')
  const invoices = order?.invoices || []
  return [
    ['NFS-e', joined(invoices.filter((file) => file.label === 'NFS-e').map((file) => file.number))],
    ['NF-e', joined(invoices.filter((file) => file.label !== 'NFS-e').map((file) => file.number))],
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
    ['Cotação', quote === label ? '' : quote],
    ['Pedido de compra', text('purchaseOrderNumber')],
    ['Nota de entrada', text('entryInvoiceNumber')],
    ['Etiqueta', label],
  ].filter(([, number]) => number).concat(invoices ? invoiceNumbers(order || record) : [])
}
