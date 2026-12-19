import { accountReads, matchesSearch, payableReads, shiftMonth, todayBahia } from '../server/payableRules.js'
import { lotTitle } from '../server/settlementLotRules.js'
import { financeMatcher, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import { fold } from '../server/filterValues.js'

const DAY = 86400000
const day = (time) => new Date(time).toISOString().slice(0, 10)

// Cash book: every amount actually paid or received, posted in Tesouraria or settled in Contas a Pagar / Receber.
export function treasuryMovements(payables = [], receivables = []) {
  const movement = (row, type, settlement, name, document, origin) => ({ id: row.id, type, date: settlement.date, name, document: document || null, description: row.description || '', classification: row.classificationName || '', documentNumber: row.documentNumber || '', orderCode: row.orderCode || null, method: settlement.method, bankId: settlement.bankId || null, bankName: settlement.bankName || '', cents: settlement.finalCents, direct: Boolean(row.treasury), origin: row.treasury ? 'Tesouraria' : origin, lotId: row.lot?.id || null, lot: lotTitle(row.lot),
    // Only for "Filtros avançados": the account behind the movement.
    account: row })
  return [
    ...payables.filter((row) => row.payment).map((row) => movement(row, 'out', row.payment, row.supplierName, row.supplierDocument, 'Contas a Pagar')),
    ...receivables.filter((row) => row.receipt).map((row) => movement(row, 'in', row.receipt, row.customerName, row.customerDocument, 'Contas a Receber')),
  ]
}

// What "Filtros avançados" reads of a movement: the same of its account (server/payableRules.js), with the value that moved, the
// day it moved and where it was posted. A company that is a client and a supplier is one single name here.
const kinds = { single: 'Parcela única', installment: 'Parcelada', recurring: 'Recorrente' }
const kindOf = (row) => row.kind === 'recurring' ? 'recurring' : row.groupId || row.kind === 'installment' ? 'installment' : 'single'
const settlementOf = (row) => row.payment || row.receipt
const common = accountReads(settlementOf, { person: (row) => { const name = row.supplierName || row.customerName || ''; return [fold(name), name] }, cents: (row) => settlementOf(row).finalCents, kinds, kindOf })
const ofAccount = (reads) => Object.fromEntries(Object.entries(reads).map(([key, read]) => [key, (movement) => read(movement.account)]))
export const movementReads = {
  dateField: 'settled', cents: (movement) => movement.cents, dates: ofAccount(common.dates), flags: ofAccount(common.flags),
  order: { ...common.order, origins: ['treasury', 'payables', 'receivables'] },
  lists: {
    ...ofAccount(common.lists),
    methods: ({ account, type }) => common.lists.methods(account).map(([key, label]) => [key, key === 'card' && type === 'in' ? 'Cartão' : label]),
    cards: ({ account, type }) => type === 'out' ? payableReads.lists.cards(account) : [['none', 'Sem cartão']],
    origins: (movement) => [movement.direct ? ['treasury', 'Tesouraria'] : movement.type === 'out' ? ['payables', 'Contas a Pagar'] : ['receivables', 'Contas a Receber']],
  },
}

export function filterMovements(rows, filters = {}) {
  const matches = financeMatcher(filters, movementReads)
  return rows.filter((row) => matches(row)
    && matchesSearch({ id: row.id, supplierName: row.name, supplierDocument: row.document, description: `${row.description} ${row.classification} ${row.origin} ${row.lot || ''}`, documentNumber: row.documentNumber, orderCode: row.orderCode, valueCents: row.cents }, filters.search))
}

// The lots behind the movements the filter found; one without any account is listed by the day it was created, when the period is
// the only filter.
export function filterLots(lots, movements, filters = {}) {
  const found = new Set(movements.map((row) => row.lotId).filter(Boolean)), { dateField, start, end, type, ...others } = normalizeFinanceFilters(filters, 'treasury')
  const open = (dateField === 'settled' || !start && !end) && !Object.values(others).some((value) => typeof value === 'string' ? value.trim() : Object.keys(value).length)
  return lots.filter((lot) => { const created = todayBahia(new Date(lot.createdAt)); return found.has(lot.id) || !lot.count && open && (!start || created >= start) && (!end || created <= end) })
}

export function movementTotals(rows) {
  const entries = rows.filter((row) => row.type === 'in'), exits = rows.filter((row) => row.type === 'out')
  const sum = (list) => list.reduce((total, row) => total + row.cents, 0)
  return { inCents: sum(entries), inCount: entries.length, outCents: sum(exits), outCount: exits.length, balanceCents: sum(entries) - sum(exits) }
}

export function periodShortcuts(today = todayBahia()) {
  const first = `${today.slice(0, 7)}-01`, previous = shiftMonth(first, -1)
  const lastDay = (start) => day(Date.parse(shiftMonth(start, 1)) - DAY)
  return [['today', 'Hoje', today, today], ['week', 'Últimos 7 dias', day(Date.parse(today) - 6 * DAY), today], ['month', 'Este mês', first, lastDay(first)], ['previous', 'Mês passado', previous, lastDay(previous)], ['all', 'Todo o período', '', '']]
}
