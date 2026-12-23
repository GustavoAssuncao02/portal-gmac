import { foldSearch, searchWords } from './workSearch.js'
import { upper } from './displayCase.js'
import { between, daysText, filterNumber, listText, moneyText, rangeProblem } from '../server/filterValues.js'
import { personChoices } from '../server/recordAuthors.js'
import { authorLists } from '../server/financeFilterRules.js'
import { WRITTEN_OFF, assetNumber, situationLabel, situationOf, warrantyState, writeOffLabel } from '../server/fixedAssetRules.js'

// Patrimônio: the search, the situations and the "Filtros avançados" of the list (src/FixedAssetsScreen.jsx).
// What was written off leaves the list: it only shows in its own situation.
export const assetTabs = [['active', 'Ativos'], ['in_use', 'Em uso'], ['stored', 'Guardados'], ['maintenance', 'Em manutenção'], [WRITTEN_OFF, 'Baixados']]
export const inTab = (asset, tab) => tab === 'active' ? !asset.writeOff : situationOf(asset) === tab

// The lists of the window: [field of the filter, label, all, field of the asset].
export const assetLists = [['categories', 'Categoria', 'Todas', 'category'], ['places', 'Setor ou local', 'Todos', 'place'], ['people', 'Responsável', 'Todos', 'responsible'], ['suppliers', 'Fornecedor', 'Todos', 'supplier']]
// Who registered and who changed each asset (server/recordAuthors.js): [key, label, all].
export const assetAuthorLists = authorLists.map(([key, label]) => [key, label, 'Todos'])
const authorsOf = { authors: (asset) => personChoices(asset.postedBy), editors: (asset) => personChoices(asset.changedBy) }
export const warrantyFilters = [['', 'Todas'], ['valid', 'Na garantia'], ['expired', 'Vencida'], ['none', 'Não informada']]
export const assetFlags = [['photo', 'Foto', (asset) => asset.photoId], ['responsible', 'Responsável', (asset) => asset.responsible], ['place', 'Setor ou local', (asset) => asset.place], ['value', 'Valor', (asset) => asset.valueCents != null], ['invoice', 'Nota fiscal', (asset) => asset.invoiceNumber], ['files', 'Anexos', (asset) => asset.files.length]]
export const emptyAssetFilters = () => ({ categories: [], places: [], people: [], suppliers: [], authors: [], editors: [], start: '', end: '', valueMin: '', valueMax: '', warranty: '', has: {} })

// What was kept from another visit, or nothing.
export function normalizeAssetFilters(saved) {
  const base = emptyAssetFilters()
  if (!saved || typeof saved !== 'object') return base
  for (const [key] of [...assetLists, ...assetAuthorLists]) if (Array.isArray(saved[key])) base[key] = saved[key].filter((item) => typeof item === 'string')
  for (const key of ['start', 'end', 'valueMin', 'valueMax']) if (typeof saved[key] === 'string') base[key] = saved[key]
  if (warrantyFilters.some(([key]) => key === saved.warranty)) base.warranty = saved.warranty
  for (const [key] of assetFlags) if (['yes', 'no'].includes(saved.has?.[key])) base.has[key] = saved.has[key]
  return base
}
// Two ways of writing the same name (capitals, accents) are the same choice.
const valueOf = (asset, field) => field === 'category' ? asset.category : foldSearch(asset[field])
export function assetChoices(items, categories) {
  const choices = { categories: categories.map((item) => ({ value: item.key, label: item.label })) }
  for (const [key, , , field] of assetLists.slice(1)) {
    const found = new Map()
    for (const asset of items) if (asset[field] && !found.has(valueOf(asset, field))) found.set(valueOf(asset, field), upper(asset[field]))
    choices[key] = [...found].map(([value, label]) => ({ value, label })).sort((left, right) => left.label.localeCompare(right.label, 'pt-BR'))
  }
  for (const [key] of assetAuthorLists) choices[key] = [...new Map(items.flatMap(authorsOf[key]))].map(([value, label]) => ({ value, label })).sort((left, right) => left.label.localeCompare(right.label, 'pt-BR'))
  return choices
}
export function assetFiltersProblem(filters) {
  if (filters.start && filters.end && filters.start > filters.end) return 'Data da compra: o início é depois do fim.'
  return rangeProblem('Valor', filters.valueMin, filters.valueMax)
}
export function matchesAsset(asset, filters, today) {
  if (assetLists.some(([key, , , field]) => filters[key].length && !filters[key].includes(valueOf(asset, field)))) return false
  if (assetAuthorLists.some(([key]) => filters[key].length && !authorsOf[key](asset).some(([name]) => filters[key].includes(name)))) return false
  if (filters.start && !(asset.purchaseDate >= filters.start) || filters.end && !(asset.purchaseDate && asset.purchaseDate <= filters.end)) return false
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  if ((low != null || high != null) && (asset.valueCents == null || low != null && asset.valueCents < Math.round(low * 100) || high != null && asset.valueCents > Math.round(high * 100))) return false
  if (filters.warranty && (warrantyState(asset, today) || 'none') !== filters.warranty) return false
  return assetFlags.every(([key, , has]) => !filters.has[key] || Boolean(has(asset)) === (filters.has[key] === 'yes'))
}
// The filters in use, in words: the chips of the list and the notes of the exported file.
export function describeAssetFilters(filters, choices) {
  const chips = []
  for (const [key, label] of [...assetLists, ...assetAuthorLists]) if (filters[key].length) chips.push({ key, text: `${label}: ${listText(filters[key].map((value) => choices[key]?.find((item) => item.value === value)?.label || 'Não encontrado'), 3)}` })
  if (filters.start || filters.end) chips.push({ key: 'dates', text: `Compra: ${daysText(filters.start, filters.end)}` })
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  if (low != null || high != null) chips.push({ key: 'values', text: `Valor: ${between(low, high, moneyText)}` })
  if (filters.warranty) chips.push({ key: 'warranty', text: `Garantia: ${warrantyFilters.find(([key]) => key === filters.warranty)[1].toLocaleLowerCase('pt-BR')}` })
  for (const [key, label] of assetFlags) if (filters.has[key]) chips.push({ key: `has-${key}`, text: `${filters.has[key] === 'yes' ? 'Com' : 'Sem'} ${label.toLocaleLowerCase('pt-BR')}` })
  return chips
}
export function clearAssetFilter(filters, key) {
  const empty = emptyAssetFilters()
  if (key === 'dates') return { ...filters, start: '', end: '' }
  if (key === 'values') return { ...filters, valueMin: '', valueMax: '' }
  if (key.startsWith('has-')) { const has = { ...filters.has }; delete has[key.slice(4)]; return { ...filters, has } }
  return { ...filters, [key]: empty[key] }
}

// Every word typed, in any order; "45" also finds PAT-0045.
export function searchAssets(items, categories, query) {
  const words = searchWords(query)
  if (!words.length) return items
  const names = new Map(categories.map((item) => [item.key, item.label])), number = /^\d{1,6}$/.test(query.trim()) && Number(query) > 0 ? assetNumber(Number(query)) : ''
  return items.filter((asset) => {
    if (number && asset.number === number) return true
    const text = foldSearch([asset.number, asset.name, names.get(asset.category), asset.brand, asset.model, asset.serialNumber, asset.place, asset.responsible, asset.supplier, asset.invoiceNumber, asset.notes, situationLabel(situationOf(asset)), asset.writeOff && `${writeOffLabel(asset.writeOff.reason)} ${asset.writeOff.note}`].filter(Boolean).join('\n'))
    return words.every((word) => text.includes(word))
  })
}
