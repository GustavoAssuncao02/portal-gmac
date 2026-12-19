import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture } from './workflowFixture.js'
import { sicoobOfx } from './ofxSample.js'
import { seedHistoryLots, lotMembers, lotSummary } from '../server/settlementLots.js'

// Lotes (2026-12-18): the settlements made together get one sequential number; lots can also be made by hand, changed and
// matched, whole, with one bank movement.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const payment = (cents, date = '2026-10-01', extra = {}) => ({ date, method: 'pix', interestCents: 0, discountCents: 0, finalCents: cents, note: '', receipts: [], ...extra })
const payable = (id, valueCents, settled = null, extra = {}) => ({ id, supplierId: 's1', supplierName: 'Fornecedor Exemplo', classificationId: 'c1', classificationName: 'Energia', description: '', documentNumber: '', issueDate: '2026-09-20', dueDate: '2026-10-01', valueCents, originalTotalCents: valueCents, kind: 'normal', groupId: null, payment: settled, inactive: false, attachments: [], createdAt: '2026-09-20T12:00:00.000Z', ...extra })
const receivable = (id, valueCents, settled = null, extra = {}) => ({ id, origin: 'manual', kind: 'single', customerName: 'Cliente Exemplo', customerDocument: null, description: '', documentNumber: '', issueDate: '2026-09-20', dueDate: '2026-10-01', valueCents, issCents: 0, receipt: settled, inactive: false, attachments: [], createdAt: '2026-09-20T12:00:00.000Z', ...extra })

async function portal(t, rows = {}) {
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const token = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  await f.mutateStore((store) => {
    store.suppliers = [{ id: 's1', name: 'Fornecedor Exemplo', document: '12345678000190' }]
    Object.assign(store, { payables: [], receivables: [], payableSequence: 50, receivableSequence: 50, ...rows })
  })
  return { f, token, request: (route, method, body) => f.request(route, method, body, { Authorization: `Bearer ${token}` }) }
}

test('every settlement made together gets the next number and a line in the history of each account', async (t) => {
  const { request } = await portal(t, { payables: ['PAG-000001', 'PAG-000002', 'PAG-000003', 'PAG-000004'].map((id) => payable(id, 10000)), receivables: [receivable('REC-000001', 30000), receivable('REC-000002', 5000)] })
  await request('/payables/batch/items', 'POST', { ids: ['PAG-000001', 'PAG-000002'] })
  const batch = await request('/payables/batch/settle', 'POST', { date: '2026-12-10', method: 'pix' })
  assert.deepEqual(batch.data.lot, { id: 'LOT-000001', number: 1, name: '' })
  const bulk = await request('/payables/bulk', 'POST', { action: 'pay', ids: ['PAG-000003'], date: '2026-12-11', method: 'boleto' })
  assert.equal(bulk.data.lot.number, 2, 'a mass settlement of one account is a lot too')
  const received = await request('/receivables/bulk', 'POST', { action: 'receive', ids: ['REC-000001', 'REC-000002'], date: '2026-12-11', method: 'pix' })
  assert.equal(received.data.lot.number, 3)
  assert.equal((await request('/payables/PAG-000004/pay', 'POST', { date: '2026-12-11', method: 'pix' })).data.item.lotId, undefined, 'a single settlement has no lot')

  const one = (await request('/payables/PAG-000001')).data
  assert.deepEqual(one.item.lot, { id: 'LOT-000001', number: 1, name: '' })
  assert.equal(one.history.find((event) => event.type === 'paid').details.lotNumber, 1)
  assert.equal((await request('/receivables/REC-000002')).data.item.lot.number, 3)
  const lots = (await request('/settlement-lots')).data.items
  assert.deepEqual(lots.map((lot) => [lot.number, lot.origin, lot.count, lot.outCents, lot.inCents, lot.balanceCents]), [[3, 'receivables', 2, 0, 35000, 35000], [2, 'payables', 1, 10000, 0, -10000], [1, 'batch', 2, 20000, 0, -20000]])
  const details = (await request('/settlement-lots/LOT-000001')).data
  assert.deepEqual([details.payables.map((item) => item.id), details.receivables, details.history.map((event) => [event.type, event.details.text])], [['PAG-000001', 'PAG-000002'], [], [['lot_created', 'Lote 1 · criado com 2 lançamentos']]])
})

test('a lot is made by hand, receives accounts of both sides and moves them only after the confirmation', async (t) => {
  const { request } = await portal(t, { payables: [payable('PAG-000001', 10000, payment(10000)), payable('PAG-000002', 20000, payment(20000)), payable('PAG-000003', 5000)], receivables: [receivable('REC-000001', 30000, payment(30000, '2026-10-03'))] })
  const item = (id) => ({ kind: id.startsWith('PAG') ? 'payable' : 'receivable', id })
  assert.match((await request('/settlement-lots', 'POST', { items: [] })).data.message, /Selecione/)
  assert.match((await request('/settlement-lots', 'POST', { items: [item('PAG-000003')] })).data.message, /PAG-000003 está em aberto/)
  const first = await request('/settlement-lots', 'POST', { name: '  Viagem   Petrolina ', items: [item('PAG-000001')] })
  assert.equal(first.status, 201)
  assert.deepEqual([first.data.item.number, first.data.item.name, first.data.item.count], [1, 'Viagem Petrolina', 1])
  const second = (await request('/settlement-lots', 'POST', { items: [item('PAG-000002'), item('REC-000001')] })).data
  assert.deepEqual([second.item.number, second.item.outCents, second.item.inCents, second.item.balanceCents, second.item.firstDate, second.item.lastDate], [2, 20000, 30000, 10000, '2026-10-01', '2026-10-03'])

  const refused = await request('/settlement-lots/LOT-000001/items', 'POST', { items: [item('REC-000001')] })
  assert.equal(refused.status, 409)
  assert.equal(refused.data.code, 'LOT_MOVE')
  assert.deepEqual(refused.data.moves.map((move) => [move.id, move.lot.number]), [['REC-000001', 2]])
  assert.equal((await request('/settlement-lots/LOT-000001/items', 'POST', { items: [item('REC-000001')], move: true })).data.item.count, 2)
  const history = (await request('/receivables/REC-000001')).data.history
  assert.equal(history[0].details.text, 'Do Lote 2 para o Lote 1 · Viagem Petrolina')
  assert.equal(history[0].userName, 'Gustavo')

  assert.equal((await request('/settlement-lots/LOT-000001/remove', 'POST', { items: [item('PAG-000002')] })).status, 409, 'it is in the other lot')
  assert.equal((await request('/settlement-lots/LOT-000001/remove', 'POST', { items: [item('PAG-000001')] })).data.item.count, 1)
  assert.equal((await request('/payables/PAG-000001')).data.item.lot, undefined)
  assert.equal((await request('/settlement-lots/LOT-000001', 'PUT', { name: 'Feira' })).data.item.name, 'Feira')

  // The number of a deleted lot is not used again and the accounts stay settled.
  assert.deepEqual((await request('/settlement-lots/LOT-000002', 'DELETE')).data, { ok: true, number: 2, count: 1 })
  const free = (await request('/payables/PAG-000002')).data
  assert.ok(free.item.payment)
  assert.equal(free.item.lot, undefined)
  assert.equal(free.history[0].details.text, 'Lote 2 · o lote foi excluído')
  assert.equal((await request('/settlement-lots', 'POST', { items: [item('PAG-000002')] })).data.item.number, 3)
  const movements = (await request('/settlement-lots/movements')).data.items
  assert.deepEqual(movements.map((row) => [row.id, row.type, row.lot?.number ?? null]), [['REC-000001', 'in', 1], ['PAG-000002', 'out', 3], ['PAG-000001', 'out', null]])
})

test('a reversed or deleted account leaves its lot by itself', async (t) => {
  const { request } = await portal(t, { payables: [payable('PAG-000001', 10000), payable('PAG-000002', 20000), payable('PAG-000003', 700, payment(700), { treasury: true })] })
  await request('/payables/bulk', 'POST', { action: 'pay', ids: ['PAG-000001', 'PAG-000002'], date: '2026-12-11', method: 'pix' })
  await request('/settlement-lots/LOT-000001/items', 'POST', { items: [{ kind: 'payable', id: 'PAG-000003' }] })
  assert.equal((await request('/payables/PAG-000001/reverse', 'POST', { reason: 'Pagamento devolvido' })).status, 200)
  const reversed = (await request('/payables/PAG-000001')).data
  assert.equal(reversed.item.payment, null)
  assert.equal(reversed.item.lot, undefined)
  assert.ok(reversed.history.some((event) => event.type === 'lot_removed' && event.details.text === 'Lote 1 · a baixa foi estornada'))
  assert.equal((await request('/payables/PAG-000003', 'DELETE')).status, 200)
  assert.deepEqual((await request('/settlement-lots/LOT-000001')).data.payables.map((item) => item.id), ['PAG-000002'])
})

test('the settlements made together in the past become lots numbered by date', () => {
  const event = (type, accountId, at, details = {}, userId = 1) => ({ id: `${type}${accountId}${at}`, at, type, accountId, userId, userName: 'Ana', details: { date: at.slice(0, 10), method: 'pix', note: '', ...details } })
  const store = {
    payables: [payable('PAG-1', 100, payment(100)), payable('PAG-2', 200, payment(200)), payable('PAG-3', 300, payment(300)), payable('PAG-4', 400), payable('PAG-5', 500, payment(500)), payable('PAG-6', 600, payment(600))],
    receivables: [receivable('REC-1', 900, payment(900))],
    payableEvents: [
      event('paid', 'PAG-5', '2026-11-20T10:00:00.000Z', { bulk: true, batch: true }),
      event('paid', 'PAG-1', '2026-11-10T10:00:00.000Z', { bulk: true, batch: true }), event('paid', 'PAG-2', '2026-11-10T10:00:00.004Z', { bulk: true, batch: true }),
      // Another mass settlement a minute later; PAG-4 was reversed and PAG-6 was settled alone afterwards.
      event('paid', 'PAG-3', '2026-11-10T10:01:00.000Z', { bulk: true }), event('paid', 'PAG-4', '2026-11-10T10:01:00.001Z', { bulk: true }),
      event('reversed', 'PAG-4', '2026-11-11T10:00:00.000Z'),
      event('paid', 'PAG-6', '2026-11-10T10:01:00.002Z', { bulk: true }), event('reversed', 'PAG-6', '2026-11-12T10:00:00.000Z'), event('paid', 'PAG-6', '2026-11-13T10:00:00.000Z'),
    ],
    receivableEvents: [event('received', 'REC-1', '2026-11-15T10:00:00.000Z', { bulk: true })],
  }
  assert.equal(seedHistoryLots(store), 4)
  const members = lotMembers(store)
  assert.deepEqual(store.settlementLots.map((lot) => [lot.number, lot.origin, lot.createdAt.slice(0, 10), lot.createdByName, members.get(lot.id).map(({ row }) => row.id), lotSummary(lot, members.get(lot.id)).balanceCents]), [
    [1, 'batch', '2026-11-10', 'Ana', ['PAG-1', 'PAG-2'], -300], [2, 'payables', '2026-11-10', 'Ana', ['PAG-3'], -300], [3, 'receivables', '2026-11-15', 'Ana', ['REC-1'], 900], [4, 'batch', '2026-11-20', 'Ana', ['PAG-5'], -500],
  ])
  assert.equal(store.payables.find((row) => row.id === 'PAG-6').lotId, undefined)
  assert.equal(seedHistoryLots(store), 0, 'the accounts already in a lot are not read again')
})

test('one bank movement is reconciled with a whole lot and locks its accounts', async (t) => {
  // S3 of the statement: R$ 200,00 out by PIX in 01/10; the lot has R$ 250,00 out and R$ 50,00 in.
  const { f, token, request } = await portal(t, { payables: [payable('PAG-000001', 15000, payment(15000)), payable('PAG-000002', 10000, payment(10000)), payable('PAG-000003', 100, payment(100))], receivables: [receivable('REC-000001', 5000, payment(5000))] })
  await fetch(`${f.url}/api/bank-statements/import?name=sicoob.ofx`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: sicoobOfx() })
  const items = [{ kind: 'payable', id: 'PAG-000001' }, { kind: 'payable', id: 'PAG-000002' }, { kind: 'receivable', id: 'REC-000001' }]
  const movement = async () => (await request('/bank-statements')).data.transactions.find((row) => row.fitId === 'S3')
  const target = await movement()
  assert.equal(target.amountCents, -20000)
  assert.deepEqual((await request(`/bank-statements/transactions/${target.id}/candidates`)).data.candidates, [])
  await request('/settlement-lots', 'POST', { items })
  const [candidate] = (await request(`/bank-statements/transactions/${target.id}/candidates`)).data.candidates
  assert.deepEqual([candidate.kind, candidate.id, candidate.name, candidate.valueCents, candidate.description], ['lot', 'LOT-000001', 'Lote 1', 20000, '3 lançamentos: PAG-000001, PAG-000002 e REC-000001'])
  const linked = await request(`/bank-statements/transactions/${target.id}/reconcile`, 'POST', { kind: 'lot', recordId: 'LOT-000001' })
  assert.equal(linked.status, 200)
  assert.equal((await movement()).reconciliation.record.name, 'Lote 1')

  assert.match((await request('/payables/PAG-000001/reverse', 'POST', { reason: 'Pagamento devolvido' })).data.message, /Desfaça a conciliação/)
  assert.equal((await request('/receivables')).data.items[0].reconciled, true)
  assert.match((await request('/settlement-lots/LOT-000001/items', 'POST', { items: [{ kind: 'payable', id: 'PAG-000003' }] })).data.message, /conciliado com a movimentação bancária de 01\/10\/2026/)
  assert.equal((await request('/settlement-lots/LOT-000001/remove', 'POST', { items: [items[0]] })).status, 409)
  assert.equal((await request('/settlement-lots/LOT-000001', 'DELETE')).status, 409)
  assert.equal((await request('/settlement-lots', 'POST', { items: [items[0]], move: true })).status, 409, 'an account does not leave a reconciled lot for another')
  assert.equal((await request('/settlement-lots/LOT-000001')).data.item.reconciliation.bankDate, '2026-10-01')

  // Undone, the lot and its accounts are free again and nothing was reversed.
  assert.equal((await request(`/bank-statements/transactions/${target.id}/reconcile`, 'DELETE')).data.reversed, null)
  assert.ok((await request('/payables/PAG-000001')).data.item.payment)
  // "Conciliar tudo" finds the lot by itself too.
  const all = await request('/bank-statements/reconcile-all', 'POST', {})
  assert.deepEqual(all.data.items.map((row) => [row.fitId, row.reconciliation.kind, row.reconciliation.recordId]), [['S3', 'lot', 'LOT-000001']])
  await request(`/bank-statements/transactions/${target.id}/reconcile`, 'DELETE')
  // With one of its accounts tied alone, the lot is not offered.
  await f.mutateStore((store) => { store.bankTransactions.find((row) => row.fitId === 'S5').reconciliation = { kind: 'payable', recordId: 'PAG-000001' } })
  assert.deepEqual((await request(`/bank-statements/transactions/${target.id}/candidates`)).data.candidates, [])
  assert.match((await request(`/bank-statements/transactions/${target.id}/reconcile`, 'POST', { kind: 'lot', recordId: 'LOT-000001' })).data.message, /conciliados separadamente \(PAG-000001\)/)
})
