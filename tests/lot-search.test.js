// Contas a Pagar e a Receber (2026-12-21): the Lote column and the search. "Lote 9" finds the accounts of lot 9 only, not
// those of lot 90; the other words also look in the lot's number and name.
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchesReceivable, matchesSearch } from '../server/payableRules.js'

const nine = { id: 'LOT-000009', number: 9, name: 'Impostos de julho' }, ninety = { id: 'LOT-000090', number: 90, name: '' }

test('"Lote 9" finds the payables of lot 9 only, and the lot name is searchable', () => {
  const rows = [
    { id: 'PAG-000001', supplierName: 'Ministério da Fazenda', description: 'RELPSN', valueCents: 1000, lot: nine },
    { id: 'PAG-000002', supplierName: 'Ministério da Fazenda', description: 'PERTSN', valueCents: 2000, lot: ninety },
    { id: 'PAG-000003', supplierName: 'Fornecedor', description: 'Compra do lote 9 de parafusos', valueCents: 3000 },
  ]
  const found = (search) => rows.filter((row) => matchesSearch(row, search)).map((row) => row.id)
  assert.deepEqual(found('Lote 9'), ['PAG-000001', 'PAG-000003'], 'an account without a lot is still found by its own text')
  assert.deepEqual(found('lote 90'), ['PAG-000002'])
  assert.deepEqual(found('LOTE9'), ['PAG-000001'])
  assert.deepEqual(found('impostos de julho'), ['PAG-000001'])
  assert.deepEqual(found('lote'), ['PAG-000001', 'PAG-000002', 'PAG-000003'])
  assert.deepEqual(found('PAG-000002'), ['PAG-000002'])
})

test('"Lote 9" finds the receivables of lot 9 only', () => {
  const rows = [
    { id: 'REC-000001', customerName: 'Cliente', description: 'Usinagem', valueCents: 1000, lot: nine },
    { id: 'REC-000002', customerName: 'Cliente', description: 'Usinagem', valueCents: 1000, lot: ninety },
    { id: 'REC-000003', customerName: 'Cliente', description: 'Usinagem', valueCents: 1000 },
  ]
  const found = (search) => rows.filter((row) => matchesReceivable(row, search)).map((row) => row.id)
  assert.deepEqual(found('Lote 9'), ['REC-000001'])
  assert.deepEqual(found('lote 90'), ['REC-000002'])
  assert.deepEqual(found('usinagem'), ['REC-000001', 'REC-000002', 'REC-000003'])
})
