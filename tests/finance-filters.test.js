import test from 'node:test'
import assert from 'node:assert/strict'
import { clearFinanceFilter, describeFinanceFilters, emptyFinanceFilters, financeChoices, financeFilterNotes, financeFiltersProblem, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import { filterPayables, filterReceivables, payableReads, receivableReads } from '../server/payableRules.js'
import { filterLots, filterMovements, movementReads, treasuryMovements } from '../src/treasuryMovements.js'
import { shortcutOf } from '../src/financeFilters.js'

// Filtros avançados of Contas a Pagar, Contas a Receber and Tesouraria (2026-12-18): the rules of the window, the same for the
// list of the screen and for the file exported.
const today = '2026-12-18'
const paid = (date, finalCents, more = {}) => ({ date, finalCents, method: 'pix', bankId: 'sicoob', bankName: 'Sicoob', receipts: [], ...more })
const payable = (id, more) => ({ id, supplierId: '1', supplierName: 'Aço Bahia', classificationId: 'energia', classificationName: 'Energia', description: '', valueCents: 10000, issueDate: '2026-12-01', dueDate: '2026-12-20', createdAt: '2026-12-02T12:00:00.000Z', kind: 'normal', ...more })
const payables = [
  payable('PAG-1', { documentNumber: '4955', orderCode: 'OS-1', attachments: [{ id: 'a' }] }),
  payable('PAG-2', { supplierId: '2', supplierName: 'Posto Avenida', classificationSplit: [{ classificationId: 'combustivel', classificationName: 'Combustível', valueCents: 20000 }, { classificationId: 'energia', classificationName: 'Energia', valueCents: 5050 }], valueCents: 25050, dueDate: '2026-12-10', kind: 'installment', groupId: 'g' }),
  // Registered at 23:30 of the 14th in Bahia, already the 15th in UTC.
  payable('PAG-3', { supplierId: '3', supplierName: 'Telefonia', classificationId: 'telefone', classificationName: 'Telefone', valueCents: 50000, issueDate: '2026-11-20', dueDate: '2027-01-10', createdAt: '2026-12-15T02:30:00.000Z', kind: 'recurring', cardId: 'nubank', card: { name: 'nubank', last4: '1234' } }),
  payable('PAG-4', { valueCents: 30000, payment: paid('2026-12-12', 30500, { receipts: [{ id: 'r' }] }), lotId: 'lote', reconciled: true }),
  payable('PAG-5', { supplierId: '2', supplierName: 'Posto Avenida', payment: paid('2026-12-05', 10000, { bankId: 'itau', bankName: 'Itaú', method: 'boleto' }) }),
  payable('PAG-6', { supplierId: '3', supplierName: 'Telefonia', inactive: true }),
]
const ids = (rows) => rows.map((row) => Number(row.id.split('-')[1]))
const pay = (filters) => ids(filterPayables(payables, { ...emptyFinanceFilters('payables'), ...filters }, today))

test('Contas a Pagar: the type of date says which date the period looks at', () => {
  assert.deepEqual(pay({}), [1, 2, 3], 'nothing chosen: the open accounts, as always')
  assert.deepEqual(pay({ start: '2026-12-01', end: '2026-12-31' }), [1, 2], 'the due date is the usual one')
  assert.deepEqual(pay({ dateField: 'issue', start: '2026-11-01', end: '2026-11-30' }), [3])
  assert.deepEqual(pay({ dateField: 'created', start: '2026-12-14', end: '2026-12-14' }), [3], 'the day of the registration is the one of Bahia')
  assert.deepEqual(pay({ dateField: 'created', end: '2026-12-13' }), [1, 2])
  assert.deepEqual(pay({ dateField: 'settled', start: '2026-12-10' }), [4], 'the date of the payment shows what was paid')
})

test('the value has a minimum and a maximum, both included', () => {
  assert.deepEqual(pay({ valueMin: '250,50' }), [2, 3])
  assert.deepEqual(pay({ valueMin: '100', valueMax: '250,50' }), [1, 2])
  assert.deepEqual(pay({ valueMax: '1.000,00' }), [1, 2, 3])
  assert.equal(financeFiltersProblem(normalizeFinanceFilters({ valueMin: '500', valueMax: '100' }, 'payables'), 'payables'), 'Valor: o mínimo é maior que o máximo.')
  assert.equal(financeFiltersProblem(normalizeFinanceFilters({ valueMin: 'abc' }, 'receivables'), 'receivables'), 'Valor líquido: o mínimo não é um número.')
  assert.equal(financeFiltersProblem(normalizeFinanceFilters({ start: '2026-12-31', end: '2026-12-01' }, 'payables'), 'payables'), 'A data final é antes da inicial.')
})

test('every list accepts more than one choice; the filters add up', () => {
  assert.deepEqual(pay({ people: ['1', '3'] }), [1, 3])
  assert.deepEqual(pay({ classifications: ['combustivel', 'telefone'] }), [2, 3], 'an account divided is under each of its classifications')
  assert.deepEqual(pay({ kinds: ['installment', 'recurring'] }), [2, 3])
  assert.deepEqual(pay({ people: ['1', '3'], kinds: ['recurring', 'normal'], valueMin: '200' }), [3])
  assert.deepEqual(pay({ cards: ['none'] }), [1, 2])
  assert.deepEqual(pay({ cards: ['none', 'nubank'] }), [1, 2, 3])
  // What only a payment has shows the accounts paid, unless another Situação was chosen.
  assert.deepEqual(pay({ banks: ['itau', 'sicoob'] }), [4, 5])
  assert.deepEqual(pay({ methods: ['boleto'] }), [5])
  assert.deepEqual(pay({ banks: ['itau'], status: 'pending' }), [])
})

test('"Com" and "Sem" of the documents and of the settlement', () => {
  assert.deepEqual(pay({ has: { document: 'yes' } }), [1])
  assert.deepEqual(pay({ has: { order: 'no' } }), [2, 3])
  assert.deepEqual(pay({ has: { attachments: 'yes', order: 'yes' } }), [1])
  assert.deepEqual(pay({ has: { receipt: 'no' } }), [5], 'without a receipt: only what was paid can miss it')
  assert.deepEqual(pay({ has: { lot: 'yes' } }), [4])
  assert.deepEqual(pay({ has: { reconciled: 'no' } }), [5])
})

test('the filters of other screens and of older versions keep working', () => {
  const old = (filters) => ids(filterPayables(payables, filters, today))
  assert.deepEqual(old({ supplierId: 1 }), [1])
  assert.deepEqual(old({ classificationId: 'energia', status: 'all' }), [1, 2, 4, 5, 6])
  assert.deepEqual(old({ bankId: 'sicoob' }), [4])
  assert.deepEqual(old({ cardId: 'none', kind: 'normal' }), [1])
  assert.deepEqual(normalizeFinanceFilters({ supplierId: '7', bankId: 'b', cardId: 'none', status: 'overdue', start: '2026-12-01', has: { lot: 'talvez', outra: 'yes' }, dateField: 'nenhuma' }, 'payables'),
    { ...emptyFinanceFilters('payables'), people: ['7'], banks: ['b'], cards: ['none'], status: 'overdue', start: '2026-12-01' })
  assert.deepEqual(normalizeFinanceFilters({ direct: true, bankId: 'b', start: '2026-12-01', end: '2026-12-31' }, 'treasury'), { ...emptyFinanceFilters('treasury'), origins: ['treasury'], banks: ['b'], start: '2026-12-01', end: '2026-12-31' })
  for (const broken of [null, 'x', [], { people: 'x', has: 3 }]) assert.deepEqual(normalizeFinanceFilters(broken, 'payables'), emptyFinanceFilters('payables'))
})

const receivable = (id, more) => ({ id, clientId: '1', customerName: 'Nestlé', classificationId: 'servico', classificationName: 'Serviços', description: '', valueCents: 100000, issCents: 5000, issueDate: '2026-12-01', dueDate: '2026-12-20', createdAt: '2026-12-02T12:00:00.000Z', kind: 'single', ...more })
const receivables = [
  receivable('REC-1', { orderCode: 'OS-1' }), receivable('REC-2', { clientId: '2', customerName: 'Belgo', issCents: 0, kind: 'recurring' }),
  receivable('REC-3', { clientId: null, customerName: 'Sucata Bahia', issCents: 0, valueCents: 45000 }),
  receivable('REC-4', { clientId: '2', customerName: 'Belgo', receipt: paid('2026-12-15', 95000, { issCents: 5000, method: 'card' }) }),
]
test('Contas a Receber: clients, the net value and the ISS', () => {
  const found = (filters) => ids(filterReceivables(receivables, { ...emptyFinanceFilters('receivables'), ...filters }, today))
  assert.deepEqual(found({ people: ['1', '2'] }), [1, 2])
  assert.deepEqual(found({ people: ['nome:sucata bahia'] }), [3], 'a payer without registration is chosen by the name')
  assert.deepEqual(found({ valueMin: '950', valueMax: '950' }), [1], 'the value is the one of the list, without the ISS')
  assert.deepEqual(found({ has: { iss: 'yes' } }), [1])
  assert.deepEqual(found({ dateField: 'settled', start: '2026-12-15', end: '2026-12-15' }), [4])
  assert.deepEqual(found({ search: '950,00', status: 'all' }), [1, 4], 'the search finds the net value, also in the file exported')
  assert.deepEqual(financeChoices(receivables, receivableReads).people.map((choice) => choice.label), ['Belgo', 'Nestlé', 'Sucata Bahia'])
  assert.deepEqual(financeChoices(receivables, receivableReads).methods, [{ value: 'card', label: 'Cartão' }])
})

test('Tesouraria: the same filters over what moved', () => {
  const entry = receivable('REC-9', { treasury: true, customerName: 'Aço Bahia', clientId: null, receipt: paid('2026-12-16', 2000), classificationId: 'sucata', classificationName: 'Sucata' })
  const rows = treasuryMovements(payables, [...receivables, entry]), found = (filters) => filterMovements(rows, { ...emptyFinanceFilters('treasury'), ...filters }).map((row) => row.id)
  assert.deepEqual(found({}), ['PAG-4', 'PAG-5', 'REC-4', 'REC-9'])
  assert.deepEqual(found({ start: '2026-12-12', end: '2026-12-15' }), ['PAG-4', 'REC-4'], 'the usual date is the one of the movement')
  assert.deepEqual(found({ dateField: 'due', start: '2026-12-20' }).length, 4)
  assert.deepEqual(found({ people: ['aco bahia'] }), ['PAG-4', 'REC-9'], 'a supplier that is also a client is one name')
  assert.deepEqual(found({ banks: ['itau'], methods: ['boleto', 'pix'] }), ['PAG-5'])
  assert.deepEqual(found({ valueMin: '305', valueMax: '305' }), ['PAG-4'], 'the value is what moved, with the interest')
  assert.deepEqual(found({ origins: ['treasury', 'receivables'] }), ['REC-4', 'REC-9'])
  assert.deepEqual(found({ classifications: ['sucata', 'energia'] }), ['PAG-4', 'PAG-5', 'REC-9'])
  assert.deepEqual(financeChoices(rows, movementReads).origins.map((choice) => choice.label), ['Tesouraria', 'Contas a Pagar', 'Contas a Receber'])
  assert.deepEqual(financeChoices(rows, movementReads).kinds, [{ value: 'single', label: 'Parcela única' }])
  // A lot still empty shows only when the period is the only filter.
  const lots = [{ id: 'lote', count: 1, createdAt: '2026-12-12T12:00:00.000Z' }, { id: 'vazio', count: 0, createdAt: '2026-12-13T12:00:00.000Z' }], listed = (filters) => filterLots(lots, [{ lotId: 'lote' }], { ...emptyFinanceFilters('treasury'), ...filters }).map((lot) => lot.id)
  assert.deepEqual(listed({ start: '2026-12-01', end: '2026-12-31', type: 'lots' }), ['lote', 'vazio'])
  assert.deepEqual(listed({ people: ['aco bahia'] }), ['lote'])
  assert.deepEqual(listed({ has: { order: 'yes' } }), ['lote'])
})

test('each filter in use is a chip with its "×" and a line of the file exported', () => {
  const filters = normalizeFinanceFilters({ dateField: 'issue', start: '2026-12-01', end: '2026-12-31', valueMin: '100', valueMax: '5000', people: ['1', '2', '3'], classifications: ['energia'], cards: ['none'], has: { attachments: 'no', reconciled: 'yes' } }, 'payables')
  const choices = financeChoices(payables, payableReads)
  const chips = describeFinanceFilters(filters, 'payables', { choices })
  assert.deepEqual(chips.map((chip) => chip.text), ['Data de emissão: 01/12/2026 a 31/12/2026', 'Valor: R$ 100,00 a R$ 5.000,00', 'Fornecedor: Aço Bahia, Posto Avenida e mais 1', 'Classificação: Energia', 'Cartão de crédito: Sem cartão', 'Sem anexos', 'Conciliadas com o extrato'])
  const without = chips.reduce((current, chip) => clearFinanceFilter(current, chip.key, 'payables'), filters)
  assert.deepEqual(without, emptyFinanceFilters('payables'), 'taking each one back leaves nothing')
  assert.deepEqual(financeFilterNotes({ ...filters, search: ' energia ' }, 'payables', { rows: payables, reads: payableReads }), ['Situação: Pagas', 'Busca: energia', 'Data de emissão: 01/12/2026 a 31/12/2026', 'Valor: R$ 100,00 a R$ 5.000,00', 'Fornecedor: Aço Bahia, Posto Avenida e Telefonia', 'Classificação: Energia', 'Cartão de crédito: Sem cartão', 'Sem anexos', 'Conciliadas com o extrato'])
  // The period of the usual date is already in the heading of the file.
  assert.deepEqual(financeFilterNotes({ start: '2026-12-01', end: '2026-12-31', status: 'overdue' }, 'payables', { reads: payableReads }), ['Situação: Vencidas'])
  for (const type of ['', 'lots']) assert.deepEqual(financeFilterNotes(normalizeFinanceFilters({ type, start: '2026-12-01' }, 'treasury'), 'treasury', { reads: movementReads }), [])
  assert.deepEqual(financeFilterNotes(normalizeFinanceFilters({ type: 'out', methods: ['pix'], start: '2026-12-01', dateField: 'due' }, 'treasury'), 'treasury', { rows: treasuryMovements(payables), reads: movementReads }), ['Tipo: Saídas', 'Data de vencimento: a partir de 01/12/2026', 'Forma: Pix'])
  assert.equal(describeFinanceFilters({ people: ['99'] }, 'payables')[0].text, 'Fornecedor: Não encontrado')
})

test('a quick filter pressed is not repeated among the chips', () => {
  const shortcuts = [['today', 'Hoje', today, today], ['all', 'Todo o período', '', '']]
  assert.equal(shortcutOf({ dateField: 'due', start: today, end: today }, shortcuts, 'due'), 'today')
  assert.equal(shortcutOf({ dateField: 'issue', start: today, end: today }, shortcuts, 'due'), '', 'the same days of another date are another filter')
  assert.equal(shortcutOf({ dateField: 'due', start: '', end: '' }, shortcuts, 'due'), '')
})
