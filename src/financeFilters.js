import { todayBahia, shiftMonth } from '../server/payableRules.js'

// Shared by Contas a Pagar and Contas a Receber: settled rows count what was actually paid or received;
// an open receivable counts its net value, after the ISS the customer will withhold.
export const amountOf = (row) => row.payment ? row.payment.finalCents : row.receipt ? row.receipt.finalCents : row.valueCents - (row.issCents || 0)
export const sumOf = (rows) => rows.reduce((total, row) => total + amountOf(row), 0)
export function dueShortcuts(today = todayBahia()) {
  const first = `${today.slice(0, 7)}-01`, last = new Date(Date.parse(shiftMonth(first, 1)) - 86400000).toISOString().slice(0, 10)
  const week = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10)
  return [['today', 'Vence hoje', today, today], ['week', 'Próximos 7 dias', today, week], ['month', 'Este mês', first, last]]
}
// The quick filter of the due date that the filters have now, if any: the chips of "Filtros" do not repeat it.
export const shortcutOf = (filters, shortcuts, dateField) => filters.dateField === dateField && (filters.start || filters.end) ? shortcuts.find(([, , start, end]) => filters.start === start && filters.end === end)?.[0] || '' : ''
