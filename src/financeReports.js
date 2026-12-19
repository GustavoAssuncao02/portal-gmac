import { classificationShares, cashFlowBuckets } from './cashFlow.js'
import { movementReads, movementTotals } from './treasuryMovements.js'
import { financeFilterNotes, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import { classificationParts, methodName, payableStatus, todayBahia } from '../server/payableRules.js'
import { behaviors, dreLines } from '../server/accountPlanRules.js'
import { lotOrigins, lotTitle } from '../server/settlementLotRules.js'
import { invoiceLabel, invoiceStates } from '../server/cardRules.js'
import { upper } from './displayCase.js'

// Exportar of Tesouraria, Fluxo de caixa, Business Intelligence, Classificações and Grupos de contas (2026-12-18), with the
// options of Contas a Pagar and Contas a Receber: PDF, Excel completo (every column) and Excel resumo (main columns and a
// TOTAL line). Each function receives what the screen filtered, every page of it and in its order, and gives the report that
// server/financeExport.js lays out. `variant`: 'pdf', 'full' or 'summary'.
const reais = (cents) => Math.round(cents || 0) / 100
const brl = (cents) => `${cents < 0 ? '-' : ''}${(Math.abs(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
const day = (value) => /^\d{4}-\d{2}-\d{2}/.test(value || '') ? value.slice(0, 10).split('-').reverse().join('/') : ''
const count = (total, one, many) => `${total} ${total === 1 ? one : many}`
const sum = (rows, pick) => rows.reduce((total, row) => total + (pick(row) || 0), 0)
const notesOf = (pairs) => pairs.filter(([, value]) => value).map(([label, value]) => value === true ? label : `${label}: ${value}`)

const typeLabel = { in: 'Entrada', out: 'Saída' }
// The movements of Tesouraria and of Fluxo de caixa.
function movementSection(variant, rows) {
  const inCents = (row) => row.type === 'in' ? row.cents : 0, outCents = (row) => row.type === 'out' ? row.cents : 0
  const only = (cents) => cents ? reais(cents) : ''
  if (variant === 'summary') return { name: 'Resumo', totalRow: true, columns: ['Data', 'Favorecido / Pagador', 'Descrição', 'Documento', 'Entrada (R$)', 'Saída (R$)'], rows: [...rows.map((row) => [day(row.date), row.name || '', row.description || '', row.documentNumber || '', only(inCents(row)), only(outCents(row))]), ['TOTAL', count(rows.length, 'movimentação', 'movimentações'), '', '', reais(sum(rows, inCents)), reais(sum(rows, outCents))]] }
  if (variant === 'pdf') return { name: 'Movimentações', columns: ['Data', 'ID', 'Tipo', 'Favorecido / Pagador', 'Descrição', 'Classificação', 'Valor (R$)'], rows: rows.map((row) => [day(row.date), row.id, typeLabel[row.type], row.name || '', row.description || '', row.classification || '', reais(row.type === 'in' ? row.cents : -row.cents)]) }
  return { name: 'Movimentações', columns: ['Data', 'ID', 'Tipo', 'Favorecido / Pagador', 'CPF/CNPJ', 'Descrição', 'Classificação', 'Documento', 'OS', 'Origem', 'Forma', 'Banco', 'Lote', 'Entrada (R$)', 'Saída (R$)'], rows: rows.map((row) => [day(row.date), row.id, typeLabel[row.type], row.name || '', row.document || '', row.description || '', row.classification || '', row.documentNumber || '', row.orderCode || '', row.origin || '', methodName(row.method, row.type === 'in'), row.bankName || '', row.lot || '', only(inCents(row)), only(outCents(row))]) }
}
function movementSummary(rows) {
  const totals = movementTotals(rows)
  return [['Movimentações', String(rows.length)], ['Entradas', brl(totals.inCents)], ['Saídas', brl(totals.outCents)], ['Saldo do período', brl(totals.balanceCents)]]
}

// `all`: every movement of the screen, for the names of what was chosen in the filters.
const treasuryNotes = (filters, all) => financeFilterNotes(normalizeFinanceFilters(filters, 'treasury'), 'treasury', { rows: all, reads: movementReads })
export function treasuryReport(variant, { rows, all = rows, filters }) {
  return {
    screen: 'treasury', start: filters.start, end: filters.end, summary: movementSummary(rows), notes: treasuryNotes(filters, all),
    sections: [movementSection(variant, rows)],
  }
}

// Tesouraria › Lotes: the lots listed and, except in the summary, every account of them (also the ones outside the period).
export function lotsReport(variant, { lots, rows, filters }) {
  const total = (pick) => reais(sum(lots, pick)), dates = (lot) => lot.firstDate === lot.lastDate ? day(lot.firstDate) : `${day(lot.firstDate)} a ${day(lot.lastDate)}`
  const list = { name: 'Lotes', columns: ['Lote', 'Nome', 'Data das baixas', 'Origem', 'Lançamentos', 'Entradas (R$)', 'Saídas (R$)', 'Saldo (R$)'], rows: lots.map((lot) => [lot.number, lot.name || '', lot.firstDate ? dates(lot) : '', lotOrigins[lot.origin] || '', lot.count, reais(lot.inCents), reais(lot.outCents), reais(lot.balanceCents)]) }
  if (variant === 'summary') { list.totalRow = true; list.rows.push(['TOTAL', count(lots.length, 'lote', 'lotes'), '', '', sum(lots, (lot) => lot.count), total((lot) => lot.inCents), total((lot) => lot.outCents), total((lot) => lot.balanceCents)]) }
  const items = lots.flatMap((lot) => rows.filter((row) => row.lotId === lot.id).map((row) => [lotTitle(lot), row.id, typeLabel[row.type], row.name || '', row.description || '', day(row.date), reais(row.type === 'in' ? row.cents : -row.cents)]))
  return {
    screen: 'lots', start: filters.start, end: filters.end, summary: [['Lotes', String(lots.length)], ['Lançamentos', String(sum(lots, (lot) => lot.count))], ['Entradas', brl(sum(lots, (lot) => lot.inCents))], ['Saídas', brl(sum(lots, (lot) => lot.outCents))]],
    notes: treasuryNotes(filters, rows),
    sections: variant === 'summary' ? [list] : [list, { name: 'Lançamentos dos lotes', columns: ['Lote', 'ID', 'Tipo', 'Favorecido / Pagador', 'Descrição', 'Data', 'Valor (R$)'], rows: items }],
  }
}

// Cartões: the invoices of the card chosen (or of every card), their purchases and the classifications of the period of the
// screen. The PDF keeps up to 7 columns, so the lists stay tables.
export function cardsReport(variant, { card, cards, invoices, purchases, names, classifications, period }) {
  const cardText = (item) => item ? `${upper(item.name)} · final ${item.last4}` : '', nameOf = (id) => variant === 'pdf' ? upper(names.get(id)?.name) : cardText(names.get(id)), pdf = variant === 'pdf', full = variant === 'full'
  const total = (pick) => sum(invoices, pick), spent = sum(classifications, (row) => row.totalCents), active = cards.filter((item) => !item.inactive)
  // [column, value, shown]: each list says its columns once.
  const listOf = (name, rows, fields) => { const shown = fields.filter(([, , show = true]) => show); return { name, columns: shown.map(([label]) => label), rows: rows.map((row) => shown.map(([, value]) => value(row))) } }
  const list = listOf('Faturas', invoices, [
    ['Fatura', (row) => invoiceLabel(row.month)], ['Cartão', (row) => nameOf(row.cardId), !pdf || !card], ['Fechamento', (row) => day(row.closing)], ['Pagamento', (row) => day(row.dueDate)], ['Compras', (row) => row.count],
    ['Valor (R$)', (row) => reais(row.totalCents)], ['Pago (R$)', (row) => reais(row.paidCents), !pdf], ['Em aberto (R$)', (row) => reais(row.openCents), !pdf], ['Situação', (row) => invoiceStates[row.state]],
  ])
  if (variant === 'summary') { list.totalRow = true; list.rows.push(['TOTAL', count(invoices.length, 'fatura', 'faturas'), '', '', total((row) => row.count), reais(total((row) => row.totalCents)), reais(total((row) => row.paidCents)), reais(total((row) => row.openCents)), '']) }
  const installment = (row) => row.kind === 'installment' ? `${row.installmentNumber} de ${row.installmentCount}` : ''
  const items = listOf('Compras', [...purchases].sort((a, b) => a.cardInvoice.localeCompare(b.cardInvoice) || a.issueDate.localeCompare(b.issueDate) || a.id.localeCompare(b.id)), [
    ['Fatura', (row) => invoiceLabel(row.cardInvoice)], ['Cartão', (row) => nameOf(row.cardId), !pdf || !card], ['ID', (row) => row.id, !pdf || Boolean(card)], ['Emissão', (row) => day(row.issueDate)], ['Fornecedor', (row) => row.supplierName || ''],
    ['Descrição', (row) => [row.description, pdf && installment(row) && `parcela ${installment(row)}`].filter(Boolean).join(' · ')], ['Documento', (row) => row.documentNumber || '', full], ['Classificação', (row) => row.classificationName || ''], ['Parcela', installment, !pdf],
    ['Pago em', (row) => day(row.paidOn), full], ['Lote', (row) => row.lot ? lotTitle(row.lot) : '', full], ['Valor (R$)', (row) => reais(row.valueCents)],
  ])
  const shares = listOf('Classificações', classifications, [['Classificação', (row) => row.name], ['Valor (R$)', (row) => reais(row.totalCents)], ['Participação (%)', (row) => spent ? Math.round(row.totalCents / spent * 10000) / 100 : 0]])
  return {
    screen: 'cards', summary: [['Faturas', String(invoices.length)], ['Total em aberto', brl(total((row) => row.openCents))], ['Limite utilizado', brl(sum(active, (row) => row.usedCents))], ['Limite disponível', brl(sum(active, (row) => row.availableCents))]],
    notes: notesOf([['Cartão', card ? cardText(card) : 'Todos'], ['Classificações', period ? `Fatura ${invoiceLabel(period)}` : 'Todo o período']]),
    sections: variant === 'summary' ? [list] : [list, items, ...(classifications.length ? [shares] : [])],
  }
}

// The columns of the chart and the classifications follow the same movements as the list (the search and the type too).
export function cashFlowReport(variant, { rows, period, filters, bankName = '', payables = [], receivables = [], classifications = [] }) {
  const listed = new Set(rows.map((row) => `${row.type}:${row.id}`))
  const shares = classificationShares(payables.filter((row) => listed.has(`out:${row.id}`)), receivables.filter((row) => listed.has(`in:${row.id}`)), classifications, { start: period.start, end: period.end })
  const shareSection = (name, list) => { const total = sum(list, (row) => row.cents); return { name, columns: ['Código', 'Classificação', 'Valor (R$)', 'Participação (%)'], rows: list.map((row) => [row.code || '', row.name, reais(row.cents), total ? Math.round(row.cents / total * 10000) / 100 : 0]) } }
  const buckets = { name: { day: 'Total do dia', week: 'Por dia', month: 'Por semana' }[period.mode], columns: ['Período', 'Entradas (R$)', 'Saídas (R$)', 'Saldo (R$)'], rows: cashFlowBuckets(rows, period, todayBahia()).map((bucket) => [bucket.title, reais(bucket.inCents), reais(bucket.outCents), reais(bucket.balanceCents)]) }
  const groups = [buckets, ...[shareSection('Custos por classificação', shares.out), shareSection('Receitas por classificação', shares.in)].filter((part) => part.rows.length)]
  return {
    screen: 'cash-flow', start: period.start, end: period.end, summary: movementSummary(rows),
    notes: notesOf([['Visão', { day: 'Diária', week: 'Semanal', month: 'Mensal' }[period.mode]], ['Tipo', { in: 'Entradas', out: 'Saídas' }[filters.type]], ['Banco', filters.bankId && (bankName || 'Banco selecionado')], ['Busca', filters.search?.trim()]]),
    sections: variant === 'summary' ? [movementSection(variant, rows)] : variant === 'pdf' ? [...groups, movementSection(variant, rows)] : [movementSection(variant, rows), ...groups],
  }
}

const statusLabel = { pending: 'Pendente', paid: 'Pago', overdue: 'Vencido' }
const statusOf = (row) => `${statusLabel[payableStatus(row)] || ''}${row.inactive ? ' (D)' : ''}`
const amountOf = (row) => row.payment ? row.payment.finalCents : row.valueCents
const splitText = (row) => classificationParts(row).length > 1 ? classificationParts(row).map((part) => `${part.classificationName} (${brl(part.valueCents)})`).join(' + ') : row.classificationName || ''
// `result`: payableAnalytics of the filter on the screen; `orders`: the rows of "Custo real e margem por OS" shown there.
export function analyticsReport(variant, { result, range, supplierName = '', classificationName = '', bankName = '', paymentMonth = '', orders = [] }) {
  const { selected, metrics } = result, group = (name, label, rows, text = (row) => row.name) => ({ name, columns: [label, 'Contas', 'Valor (R$)'], rows: rows.map((row) => [text(row), row.count, reais(row.value)]) })
  const groups = [group('Gastos por classificação', 'Classificação', result.classifications), group('Gastos por fornecedor', 'Fornecedor', result.suppliers), group('Pagamentos por mês', 'Mês', result.months, (row) => row.name.split('-').reverse().join('/'))].filter((part) => part.rows.length)
  const accounts = variant === 'full'
    ? { name: 'Contas', columns: ['ID', 'Fornecedor', 'Descrição', 'Classificação', 'Documento', 'Emissão', 'Vencimento', 'Status', 'Parcela', 'OS', 'Valor (R$)', 'Pagamento', 'Forma', 'Banco', 'Juros (R$)', 'Desconto (R$)', 'Pago (R$)'], rows: selected.map((row) => [row.id, row.supplierName || '', row.description || '', splitText(row), row.documentNumber || '', day(row.issueDate), day(row.dueDate), statusOf(row), row.groupId ? `${row.installmentNumber} de ${row.installmentCount}` : '', row.orderCode || '', reais(row.valueCents), day(row.payment?.date), methodName(row.payment?.method), row.payment?.bankName || '', row.payment ? reais(row.payment.interestCents) : '', row.payment ? reais(row.payment.discountCents) : '', row.payment ? reais(row.payment.finalCents) : '']) }
    : { name: variant === 'pdf' ? 'Contas' : 'Resumo', columns: ['Vencimento', 'Fornecedor', 'Descrição', 'Classificação', 'Documento', 'Status', 'Valor (R$)'], rows: selected.map((row) => [day(row.dueDate), row.supplierName || '', row.description || '', splitText(row), row.documentNumber || '', statusOf(row), reais(amountOf(row))]) }
  if (variant === 'summary') { accounts.totalRow = true; accounts.rows.push(['TOTAL', count(selected.length, 'conta', 'contas'), '', '', '', '', reais(metrics.total.value)]) }
  const margins = { name: 'Custo real por OS', columns: ['OS', 'Peça / Serviço', 'Cliente', 'Valor da OS (R$)', 'Custo previsto (R$)', 'Custos lançados (R$)', 'Margem real (R$)', 'Margem real (%)', 'Margem prevista (%)'], rows: orders.map((row) => [row.code, row.service || '', row.company || '', ...[row.valueCents, row.estimatedCostCents, row.costCents, row.marginCents].map((cents) => cents == null ? '' : reais(cents)), row.marginPercent == null ? '' : Math.round(row.marginPercent * 100) / 100, row.expectedMarginPercent == null ? '' : Math.round(row.expectedMarginPercent * 100) / 100]) }
  return {
    screen: 'bi', start: range.start, end: range.end,
    summary: [['Total geral', brl(metrics.total.value)], ['Total pago', brl(metrics.paid.value)], ['Total pendente', brl(metrics.pending.value)], ['Total vencido', brl(metrics.overdue.value)], ['Vence em até 3 dias', brl(metrics.soon.value)], ['Juros pagos', brl(metrics.interest.value)], ['Descontos obtidos', brl(metrics.discount.value)], ['Contas', String(selected.length)]],
    notes: notesOf([['Período pelo vencimento da conta', true], ['Fornecedor', supplierName], ['Classificação', classificationName], ['Mês do pagamento', paymentMonth && paymentMonth.split('-').reverse().join('/')], ['Banco da baixa', bankName], ['O custo real por OS não segue o período: traz as OS mostradas na tela', variant === 'full' && orders.length > 0]]),
    sections: variant === 'summary' ? [accounts] : variant === 'pdf' ? [accounts, ...groups] : [accounts, ...groups, ...(orders.length ? [margins] : [])],
  }
}

const uses = (row) => sum(Object.values(row.usage || {}), Number)
const activeText = (row) => row.inactive ? 'Desativada' : 'Ativa'
const lineOf = (row) => dreLines[row.dreLine]?.label || ''
export function classificationsReport(variant, { rows, groups, search = '', groupId = '' }) {
  const names = new Map(groups.map((group) => [group.id, `${group.code} · ${group.name}`])), groupOf = (row) => names.get(row.groupId) || ''
  const section = variant === 'summary'
    ? { name: 'Resumo', totalRow: true, columns: ['Código', 'Classificação', 'Grupo de contas', 'Lançamentos'], rows: [...rows.map((row) => [row.code, row.name, groupOf(row), uses(row)]), ['TOTAL', count(rows.length, 'classificação', 'classificações'), '', sum(rows, uses)]] }
    : variant === 'pdf'
      ? { name: 'Classificações', columns: ['Código', 'Classificação', 'Grupo de contas', 'Linha da DRE', 'Fixo / variável', 'Lançamentos', 'Status'], rows: rows.map((row) => [row.code, row.name, groupOf(row), lineOf(row), behaviors[row.behavior] || '', uses(row), activeText(row)]) }
      : { name: 'Classificações', columns: ['Código', 'Classificação', 'Grupo de contas', 'Linha da DRE', 'Fixo / variável', 'Lançamentos a pagar', 'Lançamentos a receber', 'Ajustes da DRE', 'Status'], rows: rows.map((row) => [row.code, row.name, groupOf(row), lineOf(row), behaviors[row.behavior] || '', row.usage?.payables || 0, row.usage?.receivables || 0, row.usage?.adjustments || 0, activeText(row)]) }
  return { screen: 'classifications', summary: [['Classificações', String(rows.length)], ['Ativas', String(rows.filter((row) => !row.inactive).length)], ['Desativadas', String(rows.filter((row) => row.inactive).length)]], notes: notesOf([['Grupo de contas', names.get(groupId)], ['Busca', search.trim()]]), sections: [section] }
}
// Excel completo also brings the classifications of the groups, in a second sheet.
export function accountGroupsReport(variant, { rows, items }) {
  const status = (row) => row.inactive ? 'Desativado' : 'Ativo', usesOf = (group) => sum(items.filter((item) => item.groupId === group.id), uses)
  const section = variant === 'summary'
    ? { name: 'Resumo', totalRow: true, columns: ['Código', 'Grupo de contas', 'Classificações'], rows: [...rows.map((row) => [row.code, row.name, row.count || 0]), ['TOTAL', count(rows.length, 'grupo', 'grupos'), sum(rows, (row) => row.count)]] }
    : { name: 'Grupos de contas', columns: ['Código', 'Grupo de contas', 'Linha da DRE', 'Classificações', 'Lançamentos', 'Status'], rows: rows.map((row) => [row.code, row.name, lineOf(row), row.count || 0, usesOf(row), status(row)]) }
  const inOrder = rows.flatMap((group) => items.filter((item) => item.groupId === group.id))
  return { screen: 'account-groups', summary: [['Grupos de contas', String(rows.length)], ['Classificações', String(sum(rows, (row) => row.count))]], notes: [], sections: [section, ...(variant === 'full' ? classificationsReport('full', { rows: inOrder, groups: rows }).sections : [])] }
}
