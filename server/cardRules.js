// Cartões (2026-12-18): the rules of the credit cards, shared by the server and the screens.
//
// An invoice is known by the month it is paid ("2026-12"). The card closes on a day and is paid on another: a card that
// closes on the 5th and is paid on the 12th closes and is paid in the same month; one that closes on the 28th and is paid on
// the 5th closes in the month before. A purchase made from the closing day on (the day itself included) goes to the next
// invoice. The closing of one invoice can be corrected (`closings`), because the bank sometimes moves it.
export const CARD_NAME_MAX = 60
export const INVOICE_METHODS = ['boleto', 'pix', 'transfer']
const pad = (value) => String(value).padStart(2, '0')
export const isInvoiceMonth = (value) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(value ?? ''))
export function shiftInvoice(month, count) {
  const [year, number] = month.split('-').map(Number), total = year * 12 + number - 1 + count
  return `${Math.floor(total / 12)}-${pad(total % 12 + 1)}`
}
export const invoiceDistance = (from, to) => { const value = (month) => { const [year, number] = month.split('-').map(Number); return year * 12 + number }; return value(to) - value(from) }
// The 31st of a month that has 30 days is its last day.
const dayIn = (month, day) => { const [year, number] = month.split('-').map(Number); return `${month}-${pad(Math.min(day, new Date(Date.UTC(year, number, 0)).getUTCDate()))}` }
export const invoiceDueDate = (card, month) => dayIn(month, card.paymentDay)
export const regularClosing = (card, month) => dayIn(card.paymentDay > card.closingDay ? month : shiftInvoice(month, -1), card.closingDay)
export const invoiceClosing = (card, month) => card.closings?.[month] || regularClosing(card, month)
// The invoice of a purchase made on a date, and the one receiving purchases today.
export function invoiceFor(card, date) {
  let month = date.slice(0, 7)
  while (date >= invoiceClosing(card, month)) month = shiftInvoice(month, 1)
  return month
}

export const invoiceLabel = (month) => month ? month.split('-').reverse().join('/') : ''
export const cardLabel = (card) => card ? `${card.name} · final ${card.last4}` : ''
export const expiryLabel = (card) => `${pad(card.expiryMonth)}/${card.expiryYear}`
// A card is valid until the last day of the month printed on it.
export const cardExpired = (card, today) => today.slice(0, 7) > `${card.expiryYear}-${pad(card.expiryMonth)}`

const openPurchase = (row) => !row.payment && !row.inactive
// What each purchase takes from the limit: an installment purchase takes every installment until each one is paid; a recurring
// account (a subscription) only counts up to the invoice of the moment, because the next months were not charged yet.
export const usesLimit = (card, row, today) => openPurchase(row) && (row.kind !== 'recurring' || row.cardInvoice <= invoiceFor(card, today))
export const usedLimit = (card, rows, today) => rows.reduce((total, row) => total + (row.cardId === card.id && usesLimit(card, row, today) ? row.valueCents : 0), 0)

export const invoiceStates = { paid: 'Paga', overdue: 'Vencida', closed: 'Fechada', open: 'Aberta', future: 'Futura' }
// Everything the screen shows of the invoices of a card, the one receiving purchases included even while it is empty.
export function cardInvoices(card, rows, today) {
  const current = invoiceFor(card, today), months = new Map([[current, []]])
  for (const row of rows) {
    if (row.cardId !== card.id || !row.cardInvoice) continue
    if (!months.has(row.cardInvoice)) months.set(row.cardInvoice, [])
    months.get(row.cardInvoice).push(row)
  }
  const sum = (list, pick = (row) => row.valueCents) => list.reduce((total, row) => total + pick(row), 0)
  return [...months].sort(([left], [right]) => left.localeCompare(right)).map(([month, list]) => {
    const paid = list.filter((row) => row.payment), open = list.filter((row) => !row.payment)
    const closing = invoiceClosing(card, month), dueDate = invoiceDueDate(card, month)
    const state = !open.length && paid.length ? 'paid' : open.length && dueDate < today ? 'overdue' : closing <= today ? 'closed' : month > current ? 'future' : 'open'
    return { cardId: card.id, month, closing, closingAdjusted: Boolean(card.closings?.[month]), dueDate, state, current: month === current, count: list.length, openCount: open.length, totalCents: sum(list), openCents: sum(open), paidCents: sum(paid) }
  })
}
