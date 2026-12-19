import test from 'node:test'
import assert from 'node:assert/strict'
import { clearFinanceFilter, describeFinanceFilters, emptyFinanceFilters, financeChoices, financeFiltersProblem, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import { ensureReceivedInvoices } from '../server/receivedInvoices.js'
import { invoiceFacts } from '../server/receivedInvoiceXml.js'
import { shortcutOf } from '../src/financeFilters.js'
import { filterReceived, otherDate, receivedPeriods, receivedReads, receivedSearchText } from '../src/receivedInvoiceFilters.js'
import { certificateFile, company, serviceNote, summary, wholeNote } from './receivedInvoiceSamples.js'
import { createWorkflowFixture } from './workflowFixture.js'

// "Filtros" of Notas fiscais recebidas (2026-12-19): the rules of the window and what is kept of each note for them.
const note = (number, more) => ({ id: Number(number), number, kind: 'nfe', cnpj: '11222333000181', accessKey: `chave${number}`, issuerDocument: '99888777000166', issuerName: 'Aços do Nordeste', issuedOn: '2026-12-10', valueCents: 100000, status: 'authorized', complete: true, receivedAt: '2026-12-11T12:00:00.000Z', due: [], competence: '', payments: [], issRetained: false, recipient: '', ...more })
const notes = [
  note('1', { due: ['2026-12-28', '2027-01-28'], payments: ['Boleto bancário'] }),
  // The branch of the same company, with the name written in another way.
  note('2', { issuerDocument: '99888777000247', issuerName: 'ACOS DO NORDESTE FILIAL', valueCents: 25050, due: ['2027-01-10'], payments: ['BOLETO BANCÁRIO', 'PIX'], cnpj: '44555666000199' }),
  note('3', { kind: 'nfse', issuerDocument: '12345678000100', issuerName: 'Consultoria', issuedOn: '2026-12-02', competence: '2026-11-30', issRetained: true }),
  // Received at 23:30 of the 14th in Bahia, already the 15th in UTC.
  note('4', { issuerDocument: '52998224725', issuerName: 'Produtor Rural', issuedOn: '2026-11-20', complete: false, receivedAt: '2026-12-15T02:30:00.000Z' }),
  note('5', { status: 'cancelled', valueCents: 500000 }),
]
const textOf = (row) => receivedSearchText(row, row.kind), all = emptyFinanceFilters('received')
const found = (filters) => filterReceived(notes, { ...all, ...filters }, textOf).map((row) => row.id)

test('the period looks at the date chosen: emissão, competência, vencimento or recebimento', () => {
  assert.deepEqual(found({}), [1, 2, 3, 4, 5])
  assert.deepEqual(found({ start: '2026-12-01', end: '2026-12-05' }), [3])
  assert.deepEqual(found({ dateField: 'competence', start: '2026-11-01', end: '2026-11-30' }), [3, 4], 'without a competence of its own, the issue date')
  assert.deepEqual(found({ dateField: 'due', start: '2027-01-01', end: '2027-01-31' }), [1, 2], 'one of the instalments inside the period is enough')
  assert.deepEqual(found({ dateField: 'due', start: '2026-12-29', end: '2027-01-05' }), [], 'an instalment before and another after are not inside')
  assert.deepEqual(found({ dateField: 'due', end: '2026-12-31' }), [1], 'a note without a due date never shows in a period of due dates')
  assert.deepEqual(found({ dateField: 'created', start: '2026-12-14', end: '2026-12-14' }), [4], 'the day of Bahia')
})

test('value, several companies at once, payment, ISS, situation and search add up', () => {
  assert.deepEqual(found({ valueMin: '250,50', valueMax: '1.000,00' }), [1, 2, 3, 4])
  assert.deepEqual(found({ valueMin: '1.000,01' }), [5])
  assert.deepEqual(found({ people: ['99888777'] }), [1, 2, 5], 'the branches are the same company')
  assert.deepEqual(found({ people: ['99888777', '52998224725'], companies: ['11222333000181'] }), [1, 4, 5])
  assert.deepEqual(found({ methods: ['boleto bancario'] }), [1, 2])
  assert.deepEqual(found({ has: { iss: 'yes' } }), [3])
  assert.deepEqual(found({ has: { dueInformed: 'no' } }), [3, 4, 5])
  assert.deepEqual(found({ status: 'whole' }), [1, 2, 3])
  assert.deepEqual(found({ status: 'brief' }), [4])
  assert.deepEqual(found({ status: 'cancelled' }), [5])
  assert.deepEqual(found({ search: 'nordeste 250,50' }), [2])
  assert.deepEqual(found({ search: 'nordeste', status: 'whole', dateField: 'due', start: '2027-01-20', end: '2027-01-31' }), [1])
})

test('the choices of the lists: each company once, with the name of its latest note', () => {
  const choices = financeChoices(notes, receivedReads, { companies: new Map([['11222333000181', 'EMPRESA DE TESTE LTDA']]) })
  assert.deepEqual(choices.people, [{ value: '99888777', label: 'AÇOS DO NORDESTE' }, { value: '12345678', label: 'CONSULTORIA' }, { value: '52998224725', label: 'PRODUTOR RURAL' }])
  assert.deepEqual(choices.companies, [{ value: '44555666000199', label: '44.555.666/0001-99' }, { value: '11222333000181', label: 'EMPRESA DE TESTE LTDA' }])
  assert.deepEqual(choices.methods.map((item) => item.label), ['Boleto bancário', 'PIX'])
})

test('the filters in use in words, and each one taken back', () => {
  const filters = normalizeFinanceFilters({ dateField: 'due', start: '2027-01-01', end: '2027-01-31', valueMin: '100', people: ['99888777', '12345678'], companies: ['11222333000181'], has: { iss: 'yes', dueInformed: 'yes', lot: 'yes' } }, 'received')
  const chips = describeFinanceFilters(filters, 'received', { choices: financeChoices(notes, receivedReads) })
  assert.deepEqual(chips.map((chip) => chip.text), ['Data de vencimento: 01/01/2027 a 31/01/2027', 'Valor da nota: a partir de R$ 100,00', 'Empresa emitente: AÇOS DO NORDESTE e CONSULTORIA', 'Empresa destinatária: 11.222.333/0001-81', 'Com vencimento informado', 'Com ISS retido'])
  assert.deepEqual(chips.reduce((current, chip) => clearFinanceFilter(current, chip.key, 'received'), filters), all)
  assert.equal(financeFiltersProblem({ ...all, valueMin: '500', valueMax: '100' }, 'received'), 'Valor da nota: o mínimo é maior que o máximo.')
  assert.equal(otherDate(notes[0], filters), 'Vencimento 28/01/2027', 'only the instalment of the period')
  assert.equal(otherDate(notes[0], { dateField: 'due', start: '2026-12-01', end: '' }), 'Vencimento 28/12/2026 e 28/01/2027')
  assert.equal(otherDate(notes[2], { dateField: 'competence', start: '2026-11-01', end: '' }), 'Competência 30/11/2026')
  assert.equal(otherDate(notes[0], { dateField: 'issue', start: '2026-11-01', end: '' }), '')
  assert.equal(otherDate(notes[0], { dateField: 'due', start: '', end: '' }), '')
})

test('the quick periods, of the issue date', () => {
  const periods = receivedPeriods('2026-12-19')
  assert.deepEqual(periods.map(([key, , start, end]) => [key, start, end]), [['90', '2026-09-20', ''], ['month', '2026-12-01', ''], ['last', '2026-11-01', '2026-11-30'], ['all', '', '']])
  assert.deepEqual(receivedPeriods('2027-01-31')[2].slice(2), ['2026-12-01', '2026-12-31'])
  assert.equal(shortcutOf({ dateField: 'issue', start: '2026-11-01', end: '2026-11-30' }, periods, 'issue'), 'last')
  assert.equal(shortcutOf({ dateField: 'due', start: '2026-11-01', end: '2026-11-30' }, periods, 'issue'), '')
})

test('what is kept of each file: due dates in order and once, payment, competence and ISS', () => {
  assert.deepEqual(invoiceFacts(wholeNote({ dueDates: ['2027-02-10', '2027-01-10', '2027-02-10', ''] })), { due: ['2027-01-10', '2027-02-10'], competence: '', payments: ['Boleto bancário'], issRetained: false, recipient: company.name })
  assert.deepEqual(invoiceFacts(serviceNote({ competence: '2026-11-30' })), { due: [], competence: '2026-11-30', payments: [], issRetained: true, recipient: company.name })
  assert.equal(invoiceFacts(serviceNote({ issRetention: 1 })).issRetained, false)
})

test('the facts come with the note, with the whole file after its summary, and for the notes received before', async (t) => {
  const env = { DEMO_ADMIN_CPF: '02427847550', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Rafael Teste' }
  const clock = { at: Date.parse('2026-12-18T13:00:00Z') }, deliver = (documents, lastNsu) => ({ status: '138', documents: documents.map((xml, index) => ({ nsu: index + 1, xml })), lastNsu, topNsu: lastNsu }), nothing = (nsu) => ({ status: '137', documents: [], lastNsu: nsu, topNsu: nsu })
  const f = await createWorkflowFixture({ accountsEnv: env, invoiceClock: () => clock.at, invoiceServices: {
    nfe: async (_, item, nsu) => nsu === 0 ? deliver([summary(), wholeNote({ number: 60, dueDates: [], payment: '17' })], 10) : nsu === 10 ? deliver([wholeNote()], 11) : nothing(nsu),
    nfse: async (_, item, nsu) => nsu ? nothing(nsu) : { ...deliver([serviceNote()], 1), topNsu: 0 }, nfeByKey: async () => nothing(0), awareness: async () => ({ status: '135', message: '' }),
  } })
  t.after(() => f.close())
  const admin = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token, headers = { Authorization: `Bearer ${admin}` }
  await f.request('/received-invoices/certificates', 'POST', { file: certificateFile().toString('base64'), password: 'senha-teste' }, headers)
  await f.receivedInvoicesSweep()
  const list = async () => Object.fromEntries((await f.request('/received-invoices', 'GET', undefined, headers)).data.items.map(({ number, due, payments, competence, issRetained }) => [number, { due, payments, competence, issRetained }]))
  const none = { due: [], payments: [], competence: '', issRetained: false }, service = { ...none, competence: '2026-12-17', issRetained: true }, instant = { ...none, payments: ['PIX'] }
  assert.deepEqual(await list(), { 321: service, 60: instant, 4955: none }, 'a summary has nothing to say yet')
  clock.at += 62 * 60000
  await f.receivedInvoicesSweep()
  const whole = { ...none, due: ['2027-01-18', '2027-02-18'], payments: ['Boleto bancário'] }
  assert.deepEqual(await list(), { 321: service, 60: instant, 4955: whole })

  // A portal that comes from 1.0.50: without the column, and then with it.
  await f.storePool.query('ALTER TABLE received_invoices DROP COLUMN facts')
  await ensureReceivedInvoices(f.storePool)
  assert.deepEqual(await list(), { 321: service, 60: instant, 4955: whole })
  // A file that cannot be read is tried once and stops nothing.
  await f.storePool.query("UPDATE received_invoices SET facts = NULL, xml = IF(number = '321', 'quebrado', xml) WHERE complete = 1")
  await ensureReceivedInvoices(f.storePool)
  assert.deepEqual(await list(), { 321: none, 60: instant, 4955: whole })
  assert.equal((await f.storePool.query('SELECT COUNT(*) AS count FROM received_invoices WHERE complete = 1 AND facts IS NULL'))[0][0].count, 0)
})
