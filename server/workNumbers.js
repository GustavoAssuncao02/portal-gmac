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

// [label, number]. `record` is the offer or the OS; `order` is the OS of an accepted offer, which has the purchase order and
// the nota de entrada. The tablet receives `quoteNumber` already resolved, without the proposal.
export function workNumbers(record, order = null) {
  const text = (key) => String(order?.[key] || record?.[key] || '').trim()
  const label = text('labelNumber')
  const quote = String(record?.quoteNumber ?? '').trim() || quoteNumberOf(order) || quoteNumberOf(record)
  return [
    ['Cotação', quote === label ? '' : quote],
    ['Pedido de compra', text('purchaseOrderNumber')],
    ['Nota de entrada', text('entryInvoiceNumber')],
    ['Etiqueta', label],
  ].filter(([, number]) => number)
}
