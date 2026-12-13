import test from 'node:test'
import assert from 'node:assert/strict'
import { closingSnapshot, reconciledRecords, reconciledTransaction, reconciliationCandidates } from '../server/bankStatements.js'
import { classificationUsage } from '../server/accountPlan.js'
import { bankInUse } from '../server/banks.js'
import { byId, once } from '../server/byId.js'
import { machineDay, machineUsageReport } from '../server/machineUsage.js'
import { machineAvailability } from '../server/machines.js'
import { notificationItems, orderCosts } from '../server/payables.js'
import { daysUntil, payableStatus, todayBahia } from '../server/payableRules.js'
import { planningBacklog } from '../server/planningRules.js'
import { ordersWithOperations, reportRange, workIntervals } from '../server/reportData.js'
import { receivableNotificationItems } from '../server/receivables.js'

// Lentidão de 2026-12-13: Conciliação bancária took 4 s and Contas a pagar almost 1 s, and one answer holds all the others.
// These tests count the work (how many times a list is gone through), which does not depend on the speed of the computer.
const supplier = (n) => ({ id: `S${n}`, name: `Fornecedor ${n}`, document: String(10000000000000 + n) })
const payable = (n, more = {}) => ({ id: `PAG-${n}`, supplierId: `S${n % 5}`, supplierName: `Antigo ${n}`, classificationId: 'c1', classificationName: 'Antiga', description: '', dueDate: '2026-12-10', valueCents: 1000 + n, payment: null, inactive: false, attachments: [], ...more })
// A store whose lists count how many times they are read.
function counted(data) {
  const reads = {}, store = {}
  for (const [name, value] of Object.entries(data)) {
    reads[name] = 0
    Object.defineProperty(store, name, { enumerable: true, configurable: true, get() { reads[name]++; return value }, set(next) { Object.defineProperty(store, name, { value: next, enumerable: true, configurable: true, writable: true }) } })
  }
  return { store, reads }
}

test('the day and the status of an account do not create a date formatter at each call', () => {
  const Original = Intl.DateTimeFormat
  let created = 0
  Intl.DateTimeFormat = class extends Original { constructor(...args) { super(...args); created++ } }
  try {
    for (let i = 0; i < 200; i++) { payableStatus({ dueDate: '2026-12-10' }); daysUntil('2026-12-10'); todayBahia() }
  } finally { Intl.DateTimeFormat = Original }
  assert.equal(created, 0)
  // Still the day of Bahia, not of the server (UTC): the day turns at 03:00Z.
  assert.equal(todayBahia(new Date('2026-12-13T02:59:59Z')), '2026-12-12')
  assert.equal(todayBahia(new Date('2026-12-13T03:00:00Z')), '2026-12-13')
  assert.match(todayBahia(), /^\d{4}-\d{2}-\d{2}$/)
})

test('byId gives what find gives: the first record of each id; once works out a value a single time', () => {
  const rows = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'a', n: 3 }]
  assert.equal(byId(rows).get('a'), rows[0])
  assert.equal(byId([{ id: 7 }], (row) => String(row.id)).get('7').id, 7)
  assert.equal(byId(undefined).size, 0)
  let times = 0
  const value = once(() => { times++; return undefined })
  value(); value()
  assert.equal(times, 1)
})

test('Conciliação: the accounts are put together once, however many movements are linked, with the same links as before', () => {
  const payables = Array.from({ length: 60 }, (_, n) => payable(n, { payment: n % 2 ? { date: '2026-12-05', finalCents: 5000 + n, bankId: null } : null }))
  const receivables = Array.from({ length: 20 }, (_, n) => ({ id: `REC-${n}`, customerName: `Cliente ${n}`, customerDocument: '', dueDate: '2026-12-08', valueCents: 900 + n, issCents: n, receipt: null, inactive: n === 3 }))
  const movement = (n, kind, recordId) => ({ id: `T${n}`, bankAccountId: 'A', bankDate: '2026-12-05', position: n, amountCents: kind === 'payable' ? -10 : 10, direction: kind === 'payable' ? 'out' : 'in', operationType: 'pix-sent', reconciliation: { kind, recordId } })
  const bankTransactions = [...payables.map((row, n) => movement(n, 'payable', row.id)), ...receivables.map((row, n) => movement(100 + n, 'receivable', row.id)), movement(999, 'payable', 'PAG-que-saiu')]
  const { store, reads } = counted({ payables, receivables, bankTransactions, suppliers: [0, 1, 2, 3, 4].map(supplier), bankSettings: {}, bankAccounts: [] })
  const { items } = closingSnapshot(store, 'A', '2026-12')
  assert.equal(items.length, 81)
  assert.ok(reads.payables <= 2 && reads.receivables <= 2 && reads.suppliers <= 2, JSON.stringify(reads))
  const named = new Map(items.map((item) => [item.reconciliation.recordId, item.reconciliation.recordName]))
  assert.equal(named.get('PAG-7'), 'Antigo 7')
  assert.equal(named.get('REC-5'), 'Cliente 5')
  assert.equal(named.get('REC-3'), null, 'a deactivated account is not shown')
  assert.equal(named.get('PAG-que-saiu'), null)
  // A list asks "is it reconciled?" of every account at once.
  const ids = reconciledRecords(store, 'receivable')
  for (const row of [...receivables, { id: 'REC-99' }]) assert.equal(ids.has(row.id), Boolean(reconciledTransaction(store, 'receivable', row.id)))
})

test('Conciliação: the candidates are the same with the accounts already at hand ("Conciliar tudo")', () => {
  const store = { payables: [payable(1, { valueCents: 500, dueDate: '2026-12-04' }), payable(2, { valueCents: 500, dueDate: '2026-12-05' }), payable(3, { valueCents: 700 })], receivables: [], suppliers: [1, 2, 3].map(supplier), bankTransactions: [], bankSettings: {}, bankAccounts: [] }
  const transaction = { id: 'T1', direction: 'out', amountCents: -500, bankDate: '2026-12-05', counterpartyDocument: supplier(1).document, counterpartyName: 'OUTRO' }
  const alone = reconciliationCandidates(store, transaction)
  assert.deepEqual(alone.candidates.map((row) => [row.id, row.level]), [['PAG-1', 2], ['PAG-2', 4]])
  const { store: spied, reads } = counted(store)
  const records = alone.candidates.map((row) => ({ ...row, dates: [{ date: store.payables.find((item) => item.id === row.id).dueDate, kind: 'vencimento' }] }))
  reconciliationCandidates(spied, transaction, undefined, records)
  assert.equal(reads.payables, 0)
})

test('the bell looks up the accounts, suppliers and movements once, and shows the same notices', () => {
  const today = todayBahia()
  const payables = Array.from({ length: 50 }, (_, n) => payable(n, { dueDate: today, payment: n % 10 === 0 ? { date: today } : null }))
  const receivables = Array.from({ length: 50 }, (_, n) => ({ id: `REC-${n}`, customerName: 'X', classificationId: 'c1', dueDate: today, valueCents: 10, receipt: null, inactive: n % 10 === 0 }))
  const notice = (row, n) => ({ id: `N${row.id}`, accountId: row.id, dueDate: n === 1 ? '2020-01-01' : today, days: 0, at: new Date().toISOString(), readBy: n === 2 ? [{ userId: 1, at: 'lido' }] : [] })
  const { store, reads } = counted({ payables, receivables, suppliers: [0, 1, 2, 3, 4].map(supplier), classifications: [{ id: 'c1', name: 'Nova' }], payableNotifications: [...payables.map(notice), { id: 'Nx', accountId: 'PAG-sumiu', dueDate: today, days: 0 }], receivableNotifications: receivables.map(notice), bankTransactions: [{ id: 'T', reconciliation: { kind: 'receivable', recordId: 'REC-4' } }] })
  const items = notificationItems(store, 1), received = receivableNotificationItems(store, 1)
  assert.ok(Object.values(reads).every((count) => count <= 3), JSON.stringify(reads))
  assert.equal(items.length, 44, '45 open, less the one whose due date moved')
  assert.deepEqual([items.at(-1).accountId, items.at(-1).readAt, items.at(-1).account.supplierName, items.at(-1).account.classificationName, items.at(-1).account.status], ['PAG-2', 'lido', 'Fornecedor 2', 'Nova', 'pending'])
  assert.equal(received.length, 44)
  assert.deepEqual(received.filter((item) => item.account.reconciled).map((item) => item.accountId), ['REC-4'])
})

test('the uses of a classification and of a bank are counted as before', () => {
  const split = [{ classificationId: 'c1', valueCents: 1 }, { classificationId: 'c2', valueCents: 1 }, { classificationId: 'c1', valueCents: 1 }]
  const store = { payables: [payable(1), payable(2, { classificationSplit: split, payment: { bankId: 'b1' } }), payable(3, { classificationId: 'c3' })], receivables: [{ classificationId: 'c1', receipt: { bankId: 'b1' } }, { classificationId: 'c9' }], dreAdjustments: [{ classificationId: 'c2' }] }
  assert.deepEqual(['c1', 'c2', 'c3', 'c0'].map((id) => classificationUsage(store, id)), [{ payables: 2, receivables: 1, adjustments: 0 }, { payables: 1, receivables: 0, adjustments: 1 }, { payables: 1, receivables: 0, adjustments: 0 }, { payables: 0, receivables: 0, adjustments: 0 }])
  assert.deepEqual(['b1', 'b2'].map((id) => bankInUse(store, id)), [2, 0])
  assert.deepEqual(classificationUsage({}, 'c1'), { payables: 0, receivables: 0, adjustments: 0 })
  assert.equal(bankInUse({}, 'b1'), 0)
  // The costs of an OS still bring its accounts with the names of today.
  const costs = orderCosts({ payables: [payable(1, { orderCode: 'OS-1' })], suppliers: [supplier(1)], classifications: [{ id: 'c1', name: 'Nova' }] }, { code: 'OS-1', proposal: {} })
  assert.deepEqual(costs.payables.map((row) => [row.supplierName, row.classificationName, row.materialPurchase]), [['Fornecedor 1', 'Nova', false]])
})

test('machines and planning do not read the edits of the OS, and say the same without them', async () => {
  const at = (hour) => `2026-12-10T${String(hour).padStart(2, '0')}:00:00.000Z`
  const work = { sessionId: 's1', employeeId: 1, employeeName: 'ANA', machineId: 'm1', machineName: 'Torno', laborServiceId: null, laborServiceName: null }
  const events = [{ id: '1', type: 'started', at: at(12), ...work }, { id: '2', type: 'order_edited', at: at(13), sessionId: null, employeeId: null, employeeName: 'Escritório', machineId: null, laborServiceId: null, changes: { before: 'x'.repeat(5000) }, details: 'Campos' }, { id: '3', type: 'stage_progress', at: at(14), ...work, quantity: 1, stageKey: 'k', stageTotal: 1 }, { id: '4', type: 'paused', at: at(15), ...work, reason: 'Almoço' }]
  const asked = []
  const pool = { async execute(sql) {
    asked.push(sql)
    if (!sql.includes('order_operation_events')) return [[{ order_code: 'OS-1', data: { status: 'paused', stages: [{ key: 'k', name: 'Pintura' }], stageCounts: { k: 1 }, activeSessions: [] } }]]
    return [events.filter((event) => !sql.includes("<> 'order_edited'") || event.type !== 'order_edited').map((data) => ({ order_code: 'OS-1', data }))]
  } }
  const orders = [{ code: 'OS-1', quantity: 2, service: 'Eixo', deadline: '2026-12-20', resources: { stages: ['painting'], stageTimes: { painting: 60 } } }]
  const whole = await ordersWithOperations(orders, pool), lean = await ordersWithOperations(orders, pool, { workOnly: true })
  assert.deepEqual(whole[0].operationEvents.map((event) => event.id), ['1', '2', '3', '4'], 'whoever needs the edits still gets them')
  assert.deepEqual(lean[0].operationEvents.map((event) => event.id), ['1', '3', '4'])
  assert.equal(asked.filter((sql) => sql.includes('order_edited')).length, 1)
  const now = Date.parse(at(20)), machines = [{ id: 'm1', name: 'Torno' }], range = reportRange('2026-12-10', '2026-12-10')
  for (const read of [(list) => workIntervals(list, now), (list) => machineAvailability(machines, list, now), (list) => machineUsageReport(machines, list, range, now), (list) => machineDay(machines[0], list, '2026-12-10', now), (list) => planningBacklog(list, [], now)]) assert.deepEqual(read(lean), read(whole))
})
