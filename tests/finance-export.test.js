import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorkflowFixture } from './workflowFixture.js'
import { accountGroupsReport, analyticsReport, cardsReport, cashFlowReport, classificationsReport, treasuryReport } from '../src/financeReports.js'
import { FINANCE_LIST_TYPE, MAX_FINANCE_ROWS, financeReport } from '../server/financeExport.js'
import { cashFlowPeriod } from '../src/cashFlow.js'
import { treasuryMovements } from '../src/treasuryMovements.js'
import { payableAnalytics } from '../src/payableAnalytics.js'

// Exportar of Tesouraria, Fluxo de caixa, Business Intelligence, Classificações and Grupos de contas (2026-12-18).
const settled = (date, finalCents, more = {}) => ({ date, finalCents, method: 'pix', bankId: 'b1', bankName: 'Sicoob', interestCents: 0, discountCents: 0, ...more })
const payables = [
  { id: 'PAG-1', supplierId: 's1', supplierName: 'Aço Bahia', supplierDocument: '12345678000190', description: 'Chapa', documentNumber: '4955', classificationId: 'c1', classificationName: 'Matéria-prima', valueCents: 100000, dueDate: '2026-12-02', issueDate: '2026-11-20', payment: settled('2026-12-02', 101000, { interestCents: 1000 }) },
  { id: 'PAG-2', supplierId: 's2', supplierName: 'Energia SA', description: 'Conta de luz', classificationId: 'c2', classificationName: 'Energia', valueCents: 50000, dueDate: '2026-12-10', payment: settled('2026-12-09', 50000), treasury: true },
  { id: 'PAG-3', supplierId: 's1', supplierName: 'Aço Bahia', description: 'Tubo', classificationId: 'c1', classificationName: 'Matéria-prima', valueCents: 30000, dueDate: '2099-12-20', payment: null },
]
const receivables = [{ id: 'REC-1', customerName: 'Nestlé', description: 'Eixo', documentNumber: '77', orderCode: 'OS-2026-0001', classificationId: 'r1', classificationName: 'Serviços', valueCents: 200000, dueDate: '2026-12-03', receipt: settled('2026-12-03', 200000) }]
const rows = treasuryMovements(payables, receivables)
const section = (report, name) => report.sections.find((part) => part.name === name)

test('Tesouraria: every movement of the filter, with entries and exits apart and the filter written down', () => {
  const full = treasuryReport('full', { rows, filters: { start: '2026-12-01', end: '2026-12-31', type: '', bankId: 'b1', search: ' aço ', direct: true } })
  assert.equal(full.sections[0].rows.length, 3)
  const line = Object.fromEntries(full.sections[0].columns.map((label, index) => [label, full.sections[0].rows[0][index]]))
  assert.deepEqual(line, { Data: '02/12/2026', ID: 'PAG-1', Tipo: 'Saída', 'Favorecido / Pagador': 'Aço Bahia', 'CPF/CNPJ': '12345678000190', Descrição: 'Chapa', Classificação: 'Matéria-prima', Documento: '4955', OS: '', Origem: 'Contas a Pagar', Forma: 'Pix', Banco: 'Sicoob', Lote: '', 'Entrada (R$)': '', 'Saída (R$)': 1010 })
  assert.deepEqual(full.notes, ['Busca: aço', 'Banco: Sicoob', 'Somente movimentações lançadas na Tesouraria'])
  const summary = treasuryReport('summary', { rows, filters: {} }).sections[0]
  assert.deepEqual(summary.rows.at(-1), ['TOTAL', '3 movimentações', '', '', 2000, 1510])
  assert.ok(summary.totalRow)
  assert.deepEqual(full.summary.map(([label]) => label), ['Movimentações', 'Entradas', 'Saídas', 'Saldo do período'])
  assert.match(full.summary[3][1].replace(/\s/g, ' '), /^R\$ 490,00$/)
  assert.deepEqual(treasuryReport('pdf', { rows, filters: {} }).sections[0].rows.map((row) => row.at(-1)), [-1010, -500, 2000], 'in one column, what left is negative')
})

test('Cartões: the invoices, the purchases and the classifications of the card chosen or of every card', () => {
  const card = { id: 'k1', name: 'Nubank Gustavo', last4: '1234', usedCents: 45000, availableCents: 55000 }, other = { id: 'k2', name: 'Visa', last4: '9876', usedCents: 0, availableCents: 10000, inactive: true }
  const invoice = (cardId, month, openCents, paidCents) => ({ cardId, month, closing: `${month}-05`, dueDate: `${month}-12`, count: 1, totalCents: openCents + paidCents, openCents, paidCents, state: openCents ? 'open' : 'paid' })
  const purchase = (cardId, cardInvoice, more = {}) => ({ id: 'PAG-9', cardId, cardInvoice, issueDate: '2026-12-01', supplierName: 'POSTO', description: 'Furadeira', classificationName: 'Ferramentas', kind: 'normal', valueCents: 45000, ...more })
  const invoices = [invoice('k1', '2026-12', 0, 30000), invoice('k1', '2027-01', 45000, 0)], names = new Map([[card.id, card], [other.id, other]])
  const purchases = [purchase('k1', '2027-01', { kind: 'installment', installmentNumber: 1, installmentCount: 3 }), purchase('k1', '2026-12', { id: 'PAG-8', valueCents: 30000, paidOn: '2026-12-12', lot: { id: 'l1', number: 4, name: 'Fatura Nubank 12/2026' } })]
  const given = { cards: [card, other], invoices, purchases, names, classifications: [{ id: 'c1', name: 'Ferramentas', totalCents: 75000 }], period: '2027-01' }
  const full = cardsReport('full', { ...given, card: null })
  assert.deepEqual(full.sections.map((part) => part.name), ['Faturas', 'Compras', 'Classificações'])
  assert.deepEqual(section(full, 'Faturas').rows[0], ['12/2026', 'NUBANK GUSTAVO · final 1234', '05/12/2026', '12/12/2026', 1, 300, 300, 0, 'Paga'])
  assert.deepEqual(section(full, 'Compras').rows.map((row) => [row[0], row[2], row[8], row[9], row[10], row[11]]), [['12/2026', 'PAG-8', '', '12/12/2026', 'Lote 4 · Fatura Nubank 12/2026', 300], ['01/2027', 'PAG-9', '1 de 3', '', '', 450]])
  assert.deepEqual(full.notes, ['Cartão: Todos', 'Classificações: Fatura 01/2027'])
  assert.match(full.summary.find(([label]) => label === 'Limite disponível')[1].replace(/\s/g, ' '), /^R\$ 550,00$/, 'a deactivated card has no limit to use')
  const summary = cardsReport('summary', { ...given, card }).sections[0]
  assert.deepEqual([summary.totalRow, summary.rows.at(-1)], [true, ['TOTAL', '2 faturas', '', '', 2, 750, 300, 450, '']])
  for (const chosen of [card, null]) { const pdf = cardsReport('pdf', { ...given, card: chosen }); assert.ok(pdf.sections.every((part) => part.columns.length <= 7 && part.rows.every((row) => row.length === part.columns.length)), 'the lists of the PDF are tables'); assert.ok(section(pdf, 'Compras').rows[1].includes('Furadeira · parcela 1 de 3')) }
})

test('Fluxo de caixa: the columns and the classifications follow the movements of the list', () => {
  const period = cashFlowPeriod('month', '2026-12-10')
  const report = (variant, list, filters = {}) => cashFlowReport(variant, { rows: list, period, filters, payables, receivables, classifications: [{ id: 'c1', code: '1.01', name: 'Matéria-prima' }, { id: 'c2', code: '2.01', name: 'Energia' }, { id: 'r1', code: '7.01', name: 'Serviços' }] })
  const full = report('full', rows)
  assert.deepEqual(full.sections.map((part) => part.name), ['Movimentações', 'Por semana', 'Custos por classificação', 'Receitas por classificação'])
  assert.deepEqual(section(full, 'Custos por classificação').rows, [['1.01', 'Matéria-prima', 1010, 66.89], ['2.01', 'Energia', 500, 33.11]])
  assert.equal(section(full, 'Por semana').rows.reduce((total, row) => total + row[3], 0), 490)
  const exits = report('pdf', rows.filter((row) => row.id === 'PAG-2'), { type: 'out' })
  assert.deepEqual(exits.sections.map((part) => part.name), ['Por semana', 'Custos por classificação', 'Movimentações'])
  assert.deepEqual(section(exits, 'Custos por classificação').rows, [['2.01', 'Energia', 500, 100]])
  assert.deepEqual(exits.notes, ['Visão: Mensal', 'Tipo: Saídas'])
  assert.deepEqual(report('summary', rows).sections.map((part) => part.name), ['Resumo'])
})

test('Business Intelligence: the accounts of the filter, the groups of the charts and the cost of the OS on the screen', () => {
  const range = { start: '2026-12-01', end: '2099-12-31' }, result = payableAnalytics(payables, { ...range, supplierId: '', classificationId: '' }, '2026-12-18')
  const orders = [{ code: 'OS-2026-0001', service: 'Eixo', company: 'Nestlé', valueCents: 200000, estimatedCostCents: 100000, costCents: 120000, marginCents: 80000, marginPercent: 66.666, expectedMarginPercent: 100 }, { code: 'OS-2026-0002', valueCents: null, costCents: 0, marginPercent: null }]
  const full = analyticsReport('full', { result, range, orders, supplierName: 'Aço Bahia' })
  assert.deepEqual(full.sections.map((part) => part.name), ['Contas', 'Gastos por classificação', 'Gastos por fornecedor', 'Pagamentos por mês', 'Custo real por OS'])
  assert.deepEqual(section(full, 'Contas').rows.map((row) => [row[0], row[7], row.at(-1)]), [['PAG-1', 'Pago', 1010], ['PAG-2', 'Pago', 500], ['PAG-3', 'Pendente', '']])
  assert.deepEqual(section(full, 'Gastos por fornecedor').rows, [['Aço Bahia', 2, 1310], ['Energia SA', 1, 500]])
  assert.deepEqual(section(full, 'Pagamentos por mês').rows, [['12/2026', 2, 1510]])
  assert.deepEqual(section(full, 'Custo real por OS').rows[0].slice(3), [2000, 1000, 1200, 800, 66.67, 100])
  assert.deepEqual(section(full, 'Custo real por OS').rows[1].slice(3), ['', '', 0, '', '', ''])
  assert.ok(full.notes.includes('Fornecedor: Aço Bahia'))
  const summary = analyticsReport('summary', { result, range, orders })
  assert.deepEqual(summary.sections.map((part) => part.name), ['Resumo'])
  assert.equal(summary.sections[0].rows.at(-1).at(-1), 1810)
  assert.equal(summary.sections[0].rows.slice(0, -1).reduce((total, row) => total + row.at(-1), 0), 1810)
})

test('Classificações and Grupos de contas: the rows of the screen, with their use', () => {
  const groups = [{ id: 'g1', code: '1', name: 'Custos', dreLine: 'operating', count: 2 }, { id: 'g7', code: '7', name: 'Receitas', dreLine: 'gross_revenue', count: 0, inactive: true }]
  const items = [{ id: 'c1', code: '1.01', name: 'Matéria-prima', groupId: 'g1', dreLine: 'operating', behavior: 'variable', usage: { payables: 4, receivables: 0, adjustments: 1 } }, { id: 'c2', code: '1.02', name: 'Frete', groupId: 'g1', dreLine: 'operating', behavior: 'fixed', inactive: true, usage: { payables: 0, receivables: 0, adjustments: 0 } }]
  const full = classificationsReport('full', { rows: items, groups, search: 'mat', groupId: 'g1' })
  assert.deepEqual(full.sections[0].rows[0].filter((_value, index) => index !== 3), ['1.01', 'Matéria-prima', '1 · Custos', 'Variável', 4, 0, 1, 'Ativa'])
  assert.deepEqual(full.notes, ['Grupo de contas: 1 · Custos', 'Busca: mat'])
  assert.deepEqual(classificationsReport('summary', { rows: items, groups }).sections[0].rows.at(-1), ['TOTAL', '2 classificações', '', 5])
  const plan = accountGroupsReport('full', { rows: groups, items })
  assert.deepEqual(plan.sections.map((part) => [part.name, part.rows.length]), [['Grupos de contas', 2], ['Classificações', 2]])
  assert.deepEqual(plan.sections[0].rows.map((row) => row.slice(3)), [[2, 5, 'Ativo'], [0, 0, 'Desativado']])
  assert.deepEqual(accountGroupsReport('summary', { rows: groups, items }).sections[0].rows.at(-1), ['TOTAL', '2 grupos', 2])
})

test('the server only lays out: known screens, plain cells and a limit of rows', () => {
  const body = { screen: 'treasury', format: 'xlsx', variant: 'full', sections: [{ name: 'Movimentações', columns: ['ID', 'Valor (R$)'], rows: [['PAG-1', 10.5], [{ formula: '1+1' }, Infinity], null] }] }
  assert.deepEqual(financeReport(body).report.sections[0].rows, [['PAG-1', 10.5], ['', ''], ['', '']])
  assert.equal(financeReport({ ...body, variant: 'summary' }).file, 'gmac-tesouraria-resumo.xlsx')
  assert.equal(financeReport({ ...body, format: 'pdf', variant: 'summary' }).file, 'gmac-tesouraria.pdf')
  for (const [change, message] of [[{ screen: 'constructor' }, /Tela inválida/], [{ format: 'exe' }, /Formato inválido/], [{ sections: [] }, /Lista inválida/], [{ sections: [{ columns: ['ID'], rows: Array(MAX_FINANCE_ROWS + 1).fill(['1']) }] }, /diminua o período/]]) assert.throws(() => financeReport({ ...body, ...change }), message)
})

test('500 movements reach the spreadsheet and the PDF, and only an administrator exports', async () => {
  const fixture = await createWorkflowFixture()
  try {
    const many = Array.from({ length: 500 }, (_, index) => ({ ...rows[0], id: `PAG-${index + 1}`, cents: 100 }))
    const send = (format, variant, headers = fixture.admin) => fetch(`${fixture.url}/api/finance-export`, { method: 'POST', headers: { ...headers, 'Content-Type': FINANCE_LIST_TYPE }, body: JSON.stringify({ ...treasuryReport(format === 'pdf' ? 'pdf' : variant, { rows: many, filters: { start: '2026-12-01', end: '2026-12-31' } }), format, variant }) })
    assert.equal((await send('xlsx', 'full', {})).status, 401)
    const read = async (response) => { assert.equal(response.status, 200); const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await response.arrayBuffer()); return workbook }
    const full = await send('xlsx', 'full')
    assert.match(full.headers.get('content-disposition'), /gmac-tesouraria\.xlsx/)
    const sheet = (await read(full)).worksheets[0]
    assert.equal(sheet.rowCount, 501)
    assert.deepEqual([sheet.getCell('B501').value, sheet.getCell('O501').value, sheet.getCell('O501').numFmt], ['PAG-500', 1, '"R$" #,##0.00'])
    const summary = (await read(await send('xlsx', 'summary'))).worksheets[0]
    assert.deepEqual([summary.rowCount, summary.getCell('A502').value, summary.getCell('F502').value], [502, 'TOTAL', 500])
    const pdf = await send('pdf'), document = await getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }).promise
    assert.equal(pdf.headers.get('content-type'), 'application/pdf')
    let text = ''
    for (let page = 1; page <= document.numPages; page++) text += (await (await document.getPage(page)).getTextContent()).items.map((item) => item.str).join(' ')
    assert.ok(text.includes('PAG-1 ') && text.includes('PAG-500'), 'from the first to the last one')
    assert.match(text, /01\/12\/2026 a 31\/12\/2026/)
  } finally { await fixture.close() }
})
