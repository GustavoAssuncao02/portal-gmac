import { randomUUID } from 'node:crypto'
import { mutateStore, readStore } from './offers.js'
import { ensureLists } from './store.js'
import { accountList } from './payableRules.js'
import { lotTitle } from './settlementLotRules.js'

// Lotes (2026-12-18). Every settlement made together (Baixa em Lote, baixa em massa, recebimento em massa, pagamento de
// fatura) gets a lot with the next number, and a lot can also be made by hand. The lot itself has only its number, its name
// and where it came from: which accounts are in it is written on each account (`lotId`), so an account is in one lot at a
// time and what the lot shows always follows the accounts. Numbers are never used again, even when the lot is deleted.
// Changes asked by the user are in settlementLotRoutes.js.
export const settlementOf = (kind, row) => (kind === 'payable' ? row.payment : row.receipt) || null
export const accountsOf = (store, kind) => (kind === 'payable' ? store.payables : store.receivables) || []
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const day = (value) => String(value || '').slice(0, 10).split('-').reverse().join('/')
const count = (total) => `${total} ${total === 1 ? 'lançamento' : 'lançamentos'}`

export function accountEvent(store, actor, kind, type, accountId, details) {
  const list = kind === 'payable' ? 'payableEvents' : 'receivableEvents'
  ensureLists(store, [list])
  store[list].push({ id: randomUUID(), at: new Date().toISOString(), type, accountId, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', details })
}
const mark = (lot) => ({ lotId: lot.id, lotNumber: lot.number })

// A lot with the next number. `text` goes to the history of the lot; `extra`: the card and the invoice it paid.
export function createLot(store, actor, { name = '', origin = 'manual', kind = 'payable', at = new Date().toISOString(), text = '', extra = {} } = {}) {
  ensureLists(store, ['settlementLots'])
  store.settlementLotSequence = (store.settlementLotSequence || 0) + 1
  const number = store.settlementLotSequence
  const lot = { id: `LOT-${String(number).padStart(6, '0')}`, number, name: clean(name, 80), origin, ...extra, createdAt: at, createdBy: actor?.id ?? null, createdByName: actor?.name || 'Sistema' }
  store.settlementLots.push(lot)
  accountEvent(store, actor, kind, 'lot_created', null, { ...mark(lot), text: [lotTitle(lot), text].filter(Boolean).join(' · ') })
  return lot
}

// The accounts settled together enter their lot in the same write: `settle(row, lotMark)` records the settlement of each one,
// and its line of the history carries the number of the lot.
export function settleInLot(store, actor, kind, rows, options, settle) {
  const lot = createLot(store, actor, { kind, ...options, text: `criado com ${count(rows.length)}` })
  for (const [index, row] of rows.entries()) { row.lotId = lot.id; settle(row, index, mark(lot)) }
  return lot
}

// The account leaves its lot (removed by the user, reversed or deleted); nothing happens when it has none.
export function leaveLot(store, actor, kind, row, text = '') {
  if (!row.lotId) return null
  const lot = (store.settlementLots || []).find((item) => item.id === row.lotId)
  delete row.lotId
  if (lot) accountEvent(store, actor, kind, 'lot_removed', row.id, { ...mark(lot), text: [lotTitle(lot), text].filter(Boolean).join(' · ') })
  return lot || null
}
export function enterLot(store, actor, kind, row, lot) {
  if (row.lotId === lot.id) return false
  const before = row.lotId ? (store.settlementLots || []).find((item) => item.id === row.lotId) : null
  row.lotId = lot.id
  accountEvent(store, actor, kind, before ? 'lot_moved' : 'lot_added', row.id, { ...mark(lot), ...(before ? { fromLotId: before.id, text: `Do ${lotTitle(before)} para o ${lotTitle(lot)}` } : { text: lotTitle(lot) }) })
  return true
}

// The accounts of every lot: Map of lot id → [{ kind, row }], the payments first and each kind by its date.
export function lotMembers(store) {
  const members = new Map()
  for (const kind of ['payable', 'receivable']) for (const row of accountsOf(store, kind)) {
    if (!row.lotId || !settlementOf(kind, row)) continue
    if (!members.has(row.lotId)) members.set(row.lotId, [])
    members.get(row.lotId).push({ kind, row })
  }
  for (const list of members.values()) list.sort((a, b) => a.kind.localeCompare(b.kind) || settlementOf(a.kind, a.row).date.localeCompare(settlementOf(b.kind, b.row).date) || a.row.id.localeCompare(b.row.id))
  return members
}
const amountOf = ({ kind, row }) => settlementOf(kind, row).finalCents
// Totals of a lot: what left, what entered and the balance (entries − exits), which is what a bank movement can match.
export function lotSummary(lot, members = []) {
  const sum = (kind) => members.filter((item) => item.kind === kind).reduce((total, item) => total + amountOf(item), 0)
  const outCents = sum('payable'), inCents = sum('receivable'), dates = members.map((item) => settlementOf(item.kind, item.row).date).sort()
  return { ...lot, count: members.length, payableCount: members.filter((item) => item.kind === 'payable').length, receivableCount: members.filter((item) => item.kind === 'receivable').length, outCents, inCents, balanceCents: inCents - outCents, firstDate: dates[0] || null, lastDate: dates.at(-1) || null, banks: [...new Set(members.map((item) => settlementOf(item.kind, item.row).bankName).filter(Boolean))] }
}

// The lots as records of the Conciliação bancária: one bank movement matches the balance of the whole lot. `names`: what can
// be compared with the name the bank wrote.
export function lotRecords(store) {
  const members = lotMembers(store), suppliers = new Map((store.suppliers || []).map((item) => [String(item.id), item]))
  return (store.settlementLots || []).filter((lot) => members.has(lot.id)).map((lot) => {
    const items = members.get(lot.id), summary = lotSummary(lot, items), only = (values) => { const unique = [...new Set(values)]; return unique.length === 1 ? unique[0] : null }
    const people = [...new Set(items.map(({ kind, row }) => kind === 'payable' ? row.supplierName : row.customerName))]
    const dates = [...new Set(items.map(({ kind, row }) => settlementOf(kind, row).date))].map((date) => ({ date, kind: 'baixa' }))
    return { kind: 'lot', id: lot.id, name: lotTitle(lot), names: [lot.name, ...(people.length === 1 ? people : [])].filter(Boolean), document: only(items.map(({ kind, row }) => (kind === 'payable' ? suppliers.get(String(row.supplierId))?.document : row.customerDocument) || null)), valueCents: Math.abs(summary.balanceCents), direction: summary.balanceCents < 0 ? 'out' : summary.balanceCents > 0 ? 'in' : 'zero', date: summary.lastDate, dateKind: 'baixa', dates, description: `${count(items.length)}: ${accountList(items.map(({ row }) => row.id))}`, settled: true, settledBy: null, bankId: only(items.map(({ kind, row }) => settlementOf(kind, row).bankId || null)), items: items.map(({ kind, row }) => ({ kind, id: row.id })) }
  })
}

// Lots of the settlements made together before the lots existed (Baixa em Lote, baixa em massa and recebimento em massa),
// numbered by date. The accounts settled in the same action are found in their history: same person, same kind of action, same
// payment data and moments a few seconds apart. Only a settlement still in force counts: a reversed one is left out.
const SAME_ACTION_MS = 5000
export function seedHistoryLots(store) {
  const actions = []
  for (const [kind, events, type] of [['payable', store.payableEvents, 'paid'], ['receivable', store.receivableEvents, 'received']]) {
    const rows = new Map(accountsOf(store, kind).map((row) => [row.id, row])), last = new Map()
    for (const event of events || []) {
      if (event.type === type) last.set(event.accountId, event)
      if (event.type === 'reversed') last.delete(event.accountId)
    }
    for (const [id, event] of last) {
      const row = rows.get(id), details = event.details || {}
      if (!details.bulk || !row || !settlementOf(kind, row) || row.lotId) continue
      actions.push({ kind, row, event, key: JSON.stringify([kind, String(event.userId ?? ''), Boolean(details.batch), details.date, details.method, details.bankId ?? null, details.note ?? '']) })
    }
  }
  actions.sort((a, b) => a.event.at.localeCompare(b.event.at))
  const groups = [], open = new Map()
  for (const action of actions) {
    const time = Date.parse(action.event.at), current = open.get(action.key)
    if (current && time - current.time <= SAME_ACTION_MS) { current.items.push(action); current.time = time; continue }
    const group = { time, items: [action] }
    open.set(action.key, group); groups.push(group)
  }
  const system = { id: null, name: 'Sistema' }
  for (const { items } of groups) {
    const [{ kind, event }] = items, author = { id: event.userId, name: event.userName }
    const lot = createLot(store, author, { kind, at: event.at, origin: kind === 'receivable' ? 'receivables' : event.details.batch ? 'batch' : 'payables', text: `criado a partir da baixa de ${day(event.details.date)}, com ${count(items.length)}` })
    for (const item of items) { item.row.lotId = lot.id; accountEvent(store, system, kind, 'lot_added', item.row.id, { ...mark(lot), text: `${lotTitle(lot)} · baixa em lote feita em ${day(event.details.date)}` }) }
  }
  return groups.length
}
// Runs once, at the start of the server, before any new number.
export async function ensureSettlementLots() {
  if ((await readStore()).migrations?.settlementLots) return
  await mutateStore((store) => {
    if (store.migrations?.settlementLots) return
    const created = seedHistoryLots(store)
    store.migrations = { ...store.migrations, settlementLots: new Date().toISOString() }
    if (created) console.log(`Lotes criados a partir das baixas em lote anteriores: ${created}`)
  })
}
