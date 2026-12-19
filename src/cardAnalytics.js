import { classificationParts } from '../server/payableRules.js'
import { invoiceDistance, shiftInvoice } from '../server/cardRules.js'

// What Cartões works out of the purchases it received (server/creditCards.js): the same numbers go to the screen and to Exportar.
const sum = (rows) => rows.reduce((total, row) => total + row.valueCents, 0)

// The months of the chart: up to 12 invoices until the one of the moment (at least 6, so one month alone is not a chart) and
// the next ones that already have installments, up to a year ahead.
const BACK = 11, SHORTEST = 5, AHEAD = 12
export function spendingByInvoice(purchases, current) {
  const months = purchases.map((row) => row.cardInvoice).sort(), first = months[0] || current, last = months.at(-1) || current
  const back = Math.min(BACK, Math.max(SHORTEST, invoiceDistance(first, current))), ahead = Math.min(AHEAD, Math.max(0, invoiceDistance(current, last)))
  return Array.from({ length: back + ahead + 1 }, (_, index) => {
    const month = shiftInvoice(current, index - back), rows = purchases.filter((row) => row.cardInvoice === month)
    return { month, future: month > current, totalCents: sum(rows), paidCents: sum(rows.filter((row) => row.paidOn)), count: rows.length }
  })
}
// The main classifications of the purchases, the division of a purchase included.
export function spendingByClassification(purchases, limit = Infinity) {
  const totals = new Map()
  for (const row of purchases) for (const part of classificationParts(row)) {
    const item = totals.get(part.classificationId) || { id: part.classificationId, name: part.classificationName, totalCents: 0 }
    item.totalCents += part.valueCents; totals.set(part.classificationId, item)
  }
  const list = [...totals.values()].sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name, 'pt-BR')), rest = list.slice(limit)
  return rest.length ? [...list.slice(0, limit), { id: 'others', name: `Outras (${rest.length})`, totalCents: rest.reduce((total, item) => total + item.totalCents, 0), others: true }] : list
}
// The totals on top of the screen, for one card or for all of them. "A pagar" is the first invoice of each card with something open.
export function cardTotals(cards, invoices) {
  const ids = new Set(cards.map((card) => card.id)), open = invoices.filter((invoice) => ids.has(invoice.cardId) && invoice.openCents > 0)
  const next = cards.flatMap((card) => open.filter((invoice) => invoice.cardId === card.id).slice(0, 1)), active = cards.filter((card) => !card.inactive), add = (list, key) => list.reduce((total, item) => total + item[key], 0)
  return { next, nextCents: add(next, 'openCents'), openCents: add(open, 'openCents'), limitCents: add(active, 'limitCents'), usedCents: add(active, 'usedCents'), availableCents: add(active, 'availableCents') }
}
