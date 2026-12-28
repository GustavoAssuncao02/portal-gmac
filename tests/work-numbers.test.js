import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceNumbers, quoteNumberOf, workNumbers } from '../server/workNumbers.js'
import { displayOrder } from '../src/servicePanels.js'
import { EDGE_STOP_MS, nextScroll, scrollSpeed } from '../src/useAutoScroll.js'
import { shortName, stageTimes, stageWorkers } from '../src/stageWork.js'
import { clientMatches } from '../src/clientMatches.js'

// The panels of 2026-12-03: numbers below the OF/OS code, the order and the rolling of the Modo de exibição, who is on each
// stage, the planned time and the client picker.
test('the numbers below the code: only the ones that exist, in a fixed order', () => {
  assert.equal(quoteNumberOf(null), '')
  assert.equal(quoteNumberOf({ proposal: { document: { model: 'model-a', quoteNumber: ' 13600 ' } } }), '13600')
  assert.equal(quoteNumberOf({ proposal: { document: { model: 'nestle', number: '2022952', quoteNumber: 'x' } } }), '2022952')
  assert.equal(quoteNumberOf({ proposal: { document: { model: 'etiqueta', labelNumber: '881' } } }), '881')
  assert.equal(quoteNumberOf({ labelQuote: { pending: true }, proposal: { document: { model: 'etiqueta', labelNumber: '881' } } }), '', 'an etiqueta waiting for its quote has none yet')
  const offer = { proposal: { document: { model: 'model-a', quoteNumber: '13600' } } }
  assert.deepEqual(workNumbers(offer), [['Cotação', '13600']])
  assert.deepEqual(workNumbers(offer, { purchaseOrderNumber: '4500', entryInvoiceNumber: '77' }), [['Cotação', '13600'], ['Pedido de compra', '4500'], ['Nota de entrada', '77']])
  assert.deepEqual(workNumbers(offer, { purchaseOrderNumber: '4500, 4501' }), [['Cotação', '13600'], ['Pedidos de compra', '4500, 4501']], 'an OS with more than one purchase order')
  assert.deepEqual(workNumbers({ labelNumber: '881', proposal: { document: { model: 'etiqueta', labelNumber: '881' } } }), [['Etiqueta', '881']], 'the label is not shown twice')
  assert.deepEqual(workNumbers({ quoteNumber: '13600', purchaseOrderNumber: '' }), [['Cotação', '13600']], 'the tablet receives the number already resolved')
  assert.deepEqual(workNumbers({}), [])
})

// 2026-12-04: the notes of the billing, only when the office panel asks (never the factory TV nor the tablet).
test('the numbers of the NFS-e, NF-e and nota de retorno come after the others, only when asked', () => {
  const order = {
    labelNumber: '881', purchaseOrderNumber: '4500',
    invoices: [{ label: 'NFS-e', number: '451' }, { label: 'NF-e', number: '915' }, { label: 'NFS-e', number: '452' }, { label: 'NF-e', number: '', name: 'nota.pdf' }, { label: 'NFS-e', number: '451' }],
    returnNotes: [{ number: ' 3301 ' }, { number: '3302' }],
  }
  assert.deepEqual(invoiceNumbers(order), [['NFS-e', '451, 452'], ['NF-e', '915'], ['Nota de retorno', '3301, 3302']])
  assert.deepEqual(workNumbers(order), [['Pedido de compra', '4500'], ['Etiqueta', '881']], 'not asked: as before')
  assert.deepEqual(workNumbers(order, null, { invoices: true }), [['Pedido de compra', '4500'], ['Etiqueta', '881'], ['NFS-e', '451, 452'], ['NF-e', '915'], ['Nota de retorno', '3301, 3302']])
  assert.deepEqual(workNumbers({}, null, { invoices: true }), [])
  // A cancelled note (2026-12-18) is not shown.
  assert.deepEqual(invoiceNumbers({ invoices: [{ label: 'NFS-e', number: '451', cancelledAt: '2026-12-18T12:00:00Z' }, { label: 'NFS-e', number: '452' }] }), [['NFS-e', '452']])
})

test('display mode: in production, emergencies, paused and not started, the nearest delivery first inside each', () => {
  const row = (code, status, deadline, extra = {}) => ({ code, deadline, operation: { status }, ...extra })
  const rows = [
    row('P-late', 'pending', '2026-12-30'), row('P-soon', 'pending', '2026-12-05'), row('PAUSED', 'paused', '2026-12-01'),
    row('RUN-2', 'running', '2026-12-20'), row('RUN-1', 'finalizing', '2026-12-10'), row('NO-DATE', 'pending', ''),
  ]
  assert.deepEqual(displayOrder(rows).map((item) => item.code), ['RUN-1', 'RUN-2', 'PAUSED', 'P-soon', 'P-late', 'NO-DATE'])
  assert.equal(rows[0].code, 'P-late', 'the list received is not changed')
})

test('display mode rolls one OS every 4 seconds and goes back at the ends', () => {
  assert.equal(scrollSpeed(1000, 10), 0.025)
  assert.deepEqual([scrollSpeed(0, 10), scrollSpeed(1000, 0)], [0, 0])
  assert.deepEqual(nextScroll({ position: 10, direction: 1, max: 100, speed: 0.025, elapsed: 4000 }), { position: 100, direction: -1, edge: true })
  assert.deepEqual(nextScroll({ position: 10, direction: 1, max: 1000, speed: 0.025, elapsed: 4000 }), { position: 110, direction: 1, edge: false })
  assert.deepEqual(nextScroll({ position: 50, direction: -1, max: 1000, speed: 0.025, elapsed: 4000 }), { position: 0, direction: 1, edge: true })
  assert.equal(EDGE_STOP_MS, 5000)
})

test('the operator above each stage and the planned time of the OS', () => {
  assert.equal(shortName('Ana  Maria de Souza'), 'Ana Souza')
  assert.equal(shortName('Ana Souza'), 'Ana Souza')
  assert.equal(shortName(''), '')
  const since = '2026-12-03T12:00:00.000Z', now = Date.parse('2026-12-03T12:10:00.000Z')
  const order = {
    quantity: 2,
    resources: { stageTimes: { turning: 60, milling: 30 } },
    operation: {
      status: 'running', stages: [{ key: 's1', name: 'Torneamento' }, { key: 's2', name: 'Fresamento' }], stageCounts: { s1: 2, s2: 0 }, stageTimeMs: { s1: 3600000 },
      activeSessions: [{ employeeId: 1, employeeName: 'Ana Souza', stageKey: 's2', stageSince: since, startedAt: since }, { employeeId: 2, employeeName: 'Rui Lima', startedAt: since }],
    },
  }
  const workers = stageWorkers(order.operation, order.quantity)
  assert.deepEqual([...workers], [['s2', ['Ana Souza', 'Rui Lima']]], 'a session without a chosen stage counts on the first unfinished one')
  const times = stageTimes(order, now)
  assert.equal(times.current.key, 's2')
  assert.deepEqual(times.rows.map((row) => row.workedMs), [3600000, 600000])
  assert.equal(times.workedMs, 4200000)
})

test('the client picker finds by name, city, note and CNPJ', () => {
  const clients = [
    { name: 'Nestlé', document: '11222333000181', city: 'FEIRA DE SANTANA / BA', notes: 'Matriz' },
    { name: 'Nestlé', document: '11222333000262', city: 'ITABUNA / BA', notes: 'Filial do sul' },
    { name: 'Belgo', document: '44555666000172' },
  ]
  const found = (text) => clientMatches(clients, text).map((client) => client.document)
  assert.deepEqual(found(''), clients.map((client) => client.document))
  assert.deepEqual(found('nestle'), ['11222333000181', '11222333000262'], 'without the accent')
  assert.deepEqual(found('itabuna'), ['11222333000262'])
  assert.deepEqual(found('filial'), ['11222333000262'])
  assert.deepEqual(found('44.555.666'), ['44555666000172'])
})
