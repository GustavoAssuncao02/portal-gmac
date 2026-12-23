import { foldSearch, searchWords } from './workSearch.js'
import { upper } from './displayCase.js'
import { between, brDay, daysText, filterNumber, listText, moneyText, rangeProblem } from '../server/filterValues.js'
import { classificationParts, payableKindLabels, payableReads } from '../server/payableRules.js'
import { authorLists } from '../server/financeFilterRules.js'

// Cartões › Fatura: the list "Compras" of one invoice, with its columns, its search and its "Filtros" (src/CardModals.jsx).
export const installmentText = (row) => row.kind === 'installment' ? `${row.installmentNumber} de ${row.installmentCount}` : row.kind === 'recurring' ? payableKindLabels.recurring : ''
export const purchaseColumns = [
  { key: 'id', label: 'Conta', value: (row) => row.id }, { key: 'issue', label: 'Emissão', value: (row) => row.issueDate }, { key: 'supplier', label: 'Fornecedor', value: (row) => row.supplierName },
  { key: 'description', label: 'Descrição', value: (row) => row.description }, { key: 'classification', label: 'Classificação', value: (row) => row.classificationName },
  { key: 'installment', label: 'Parcela', value: installmentText }, { key: 'value', label: 'Valor', value: (row) => row.valueCents },
]

// The lists of the window: [field of the filter, label, all].
export const purchaseLists = [['suppliers', 'Fornecedor', 'Todos'], ['classifications', 'Classificação', 'Todas'], ['kinds', 'Tipo da conta', 'Todos']]
// Who posted and who changed each purchase, as in Contas a Pagar.
export const purchaseAuthors = authorLists.map(([key, label]) => [key, label, 'Todos'])
const everyList = [...purchaseLists, ...purchaseAuthors]
export const purchaseSituations = [['', 'Todas'], ['open', 'Em aberto'], ['paid', 'Pagas']]
export const emptyPurchaseFilters = () => ({ suppliers: [], classifications: [], kinds: [], authors: [], editors: [], start: '', end: '', valueMin: '', valueMax: '', situation: '' })

// Two ways of writing the same supplier (capitals, accents) are the same choice; a divided purchase has all its classifications.
const valuesOf = { suppliers: (row) => [[foldSearch(row.supplierName), upper(row.supplierName)]], classifications: (row) => classificationParts(row).map((part) => [part.classificationId, part.classificationName]), kinds: (row) => [[row.kind, payableKindLabels[row.kind]]], authors: payableReads.lists.authors, editors: payableReads.lists.editors }
export function purchaseChoices(rows) {
  return Object.fromEntries(everyList.map(([key]) => [key, [...new Map(rows.flatMap(valuesOf[key]))].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))]))
}
export function purchaseFiltersProblem(filters) {
  if (filters.start && filters.end && filters.start > filters.end) return 'Emissão: o início é depois do fim.'
  return rangeProblem('Valor', filters.valueMin, filters.valueMax)
}
export function matchesPurchase(row, filters) {
  if (everyList.some(([key]) => filters[key].length && !valuesOf[key](row).some(([value]) => filters[key].includes(value)))) return false
  if (filters.start && row.issueDate < filters.start || filters.end && row.issueDate > filters.end) return false
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  if (low != null && row.valueCents < Math.round(low * 100) || high != null && row.valueCents > Math.round(high * 100)) return false
  return !filters.situation || Boolean(row.paidOn) === (filters.situation === 'paid')
}
// The filters in use, in words: the chips above the table.
export function describePurchaseFilters(filters, choices) {
  const chips = everyList.filter(([key]) => filters[key].length).map(([key, label]) => ({ key, text: `${label}: ${listText(filters[key].map((value) => choices[key].find((item) => item.value === value)?.label || 'Não encontrado'), 3)}` }))
  if (filters.start || filters.end) chips.push({ key: 'dates', text: `Emissão: ${daysText(filters.start, filters.end)}` })
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  if (low != null || high != null) chips.push({ key: 'values', text: `Valor: ${between(low, high, moneyText)}` })
  if (filters.situation) chips.push({ key: 'situation', text: `Situação: ${filters.situation === 'paid' ? 'pagas' : 'em aberto'}` })
  return chips
}
export function clearPurchaseFilter(filters, key) {
  const empty = emptyPurchaseFilters()
  if (key === 'dates') return { ...filters, start: '', end: '' }
  if (key === 'values') return { ...filters, valueMin: '', valueMax: '' }
  return { ...filters, [key]: empty[key] }
}

// Every word typed, in any order. "1 de 6" (or "1/6") is an installment, not three loose words; a date has its own two bars.
const INSTALLMENT = /(?<![\d/])(\d{1,3})\s*(?:de|\/)\s*(\d{1,3})(?![\d/])/i
export function searchPurchases(rows, query) {
  const part = query.match(INSTALLMENT), words = searchWords(part ? query.replace(part[0], ' ').replace(/\bparcelas?\b/i, ' ') : query)
  if (!part && !words.length) return rows
  return rows.filter((row) => {
    if (part && !(row.kind === 'installment' && Number(part[1]) === row.installmentNumber && Number(part[2]) === row.installmentCount)) return false
    const text = foldSearch([row.id, row.supplierName, row.description, row.documentNumber, ...valuesOf.classifications(row).map(([, name]) => name), payableKindLabels[row.kind], installmentText(row), brDay(row.issueDate), moneyText(row.valueCents / 100)].filter(Boolean).join('\n'))
    return words.every((word) => text.includes(word))
  })
}
