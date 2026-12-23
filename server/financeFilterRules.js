import { brDay, daysText, between, filterNumber, listText, lowerFirst, moneyText, rangeProblem } from './filterValues.js'

// Filtros avançados of Contas a Pagar, Contas a Receber and Tesouraria (2026-12-18): one window for the three screens, like the
// one of the Operação screens. The same rules filter the list, count the quick filters and choose the rows of "Exportar".
// What is read of each row comes from its side (`reads`): payableReads and receivableReads in server/payableRules.js and
// movementReads in src/treasuryMovements.js. Every list accepts more than one choice; an empty one filters nothing.
// Notas fiscais recebidas has the same window (2026-12-19), with receivedReads in src/receivedInvoiceFilters.js.
// Who posted and who changed each account (2026-12-23, server/recordAuthors.js). The notes received have neither: they come from
// the SEFAZ by themselves and nobody changes them.
export const authorLists = [['authors', 'Lançado por'], ['editors', 'Alterado por']]
const lists = {
  payables: [['people', 'Fornecedor'], ['classifications', 'Classificação', 'Todas'], ['kinds', 'Tipo da conta'], ['banks', 'Banco da baixa'], ['methods', 'Forma de pagamento', 'Todas'], ['cards', 'Cartão de crédito'], ...authorLists],
  receivables: [['people', 'Cliente'], ['classifications', 'Classificação', 'Todas'], ['kinds', 'Tipo do recebimento'], ['banks', 'Banco do recebimento'], ['methods', 'Forma de recebimento', 'Todas'], ...authorLists],
  treasury: [['people', 'Favorecido / Pagador'], ['classifications', 'Classificação', 'Todas'], ['kinds', 'Tipo da conta'], ['banks', 'Banco'], ['methods', 'Forma', 'Todas'], ['cards', 'Cartão de crédito'], ['origins', 'Origem', 'Todas'], ...authorLists],
  received: [['people', 'Empresa emitente', 'Todas'], ['companies', 'Empresa destinatária', 'Todas'], ['methods', 'Forma de pagamento', 'Todas']],
}
const dates = (settled) => ({ due: 'Data de vencimento', issue: 'Data de emissão', created: 'Data de cadastro no sistema', settled })
export const financeFilterScreens = {
  payables: {
    dates: dates('Data do pagamento'), dateField: 'due', lists: lists.payables, valueLabel: 'Valor',
    flags: ['document', 'order', 'attachments', 'partial', 'receipt', 'lot', 'reconciled'],
    state: { key: 'status', label: 'Situação', options: [['', 'Pendentes e vencidas'], ['pending', 'Pendentes'], ['overdue', 'Vencidas'], ['paid', 'Pagas'], ['inactive', 'Desativadas'], ['all', 'Todas']] },
  },
  receivables: {
    dates: dates('Data do recebimento'), dateField: 'due', lists: lists.receivables, valueLabel: 'Valor líquido',
    flags: ['document', 'order', 'iss', 'attachments', 'partial', 'receipt', 'lot', 'reconciled'],
    state: { key: 'status', label: 'Situação', options: [['', 'Pendentes e vencidas'], ['pending', 'Pendentes'], ['overdue', 'Vencidas'], ['received', 'Recebidas'], ['all', 'Todas']] },
  },
  treasury: {
    dates: { settled: 'Data da movimentação', due: 'Data de vencimento', issue: 'Data de emissão', created: 'Data de cadastro no sistema' }, dateField: 'settled', lists: lists.treasury, valueLabel: 'Valor',
    flags: ['document', 'order', 'attachments', 'partial', 'receipt', 'lot', 'reconciled'],
    state: { key: 'type', label: 'Tipo', options: [['', 'Todas'], ['in', 'Entradas'], ['out', 'Saídas'], ['lots', 'Lotes']] },
  },
  received: {
    dates: { issue: 'Data de emissão', competence: 'Data de competência', due: 'Data de vencimento', created: 'Data de recebimento no portal' }, dateField: 'issue', lists: lists.received, valueLabel: 'Valor da nota',
    dateNotes: { competence: 'A competência consta nas NFS-e; nas NF-e é considerada a data de emissão.', due: 'O vencimento consta apenas nas NF-e com arquivo completo e parcelas informadas.' },
    titles: { lists: 'Empresas e pagamento', flags: 'Vencimento e impostos' }, flags: ['dueInformed', 'iss'],
    state: { key: 'status', label: 'Situação', options: [['', 'Todas'], ['whole', 'Com arquivo'], ['brief', 'Só o resumo'], ['cancelled', 'Canceladas']] },
  },
}
export const flagLabels = { document: 'Número do documento', order: 'OS vinculada', iss: 'ISS retido', attachments: 'Anexos', partial: 'Baixa parcial', receipt: 'Comprovante da baixa', lot: 'Baixa em lote', reconciled: 'Conciliada com o extrato', dueInformed: 'Vencimento informado' }
// The choices are "Com"/"Sem"; these read better with "Sim"/"Não" and have their own words when in use.
export const flagWords = { lot: ['Em lote', 'Fora de lote'], reconciled: ['Conciliadas com o extrato', 'Não conciliadas com o extrato'], iss: ['Com ISS retido', 'Sem ISS retido'], order: ['Com OS vinculada', 'Sem OS vinculada'] }
export const yesNoFlags = new Set(['lot', 'reconciled', 'partial', 'dueInformed'])
// They exist only in what was already paid or received.
const settledFlags = ['receipt', 'lot', 'reconciled']

export const financeListKeys = ['people', 'companies', 'classifications', 'kinds', 'banks', 'methods', 'cards', 'origins', 'authors', 'editors']
// Before the window each filter was a single choice with these names; some screens (Baixa em Lote, Fluxo de caixa, BI) and the
// cards of Início still use them.
const single = { people: ['supplierId', 'clientId'], classifications: ['classificationId'], kinds: ['kind'], banks: ['bankId'], cards: ['cardId'] }
export function chosenIn(filters, key) {
  const own = filters?.[key]
  if (Array.isArray(own) && own.length) return [...new Set(own.map(String))]
  if (key === 'origins' && filters?.direct === true) return ['treasury']
  return (single[key] || []).map((name) => filters?.[name]).filter((value) => value !== undefined && value !== null && value !== '').map(String)
}

export function emptyFinanceFilters(screen) {
  const config = financeFilterScreens[screen]
  return { search: '', [config.state.key]: '', dateField: config.dateField, start: '', end: '', valueMin: '', valueMax: '', ...Object.fromEntries(config.lists.map(([key]) => [key, []])), has: {} }
}
// What was saved by an older version, or comes from another screen, always becomes the filters of today.
export function normalizeFinanceFilters(saved, screen) {
  const config = financeFilterScreens[screen], source = saved && typeof saved === 'object' ? saved : {}, result = emptyFinanceFilters(screen)
  const text = (value) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  for (const key of ['search', 'start', 'end', 'valueMin', 'valueMax']) result[key] = text(source[key])
  if (config.state.options.some(([value]) => value === source[config.state.key])) result[config.state.key] = source[config.state.key]
  if (Object.hasOwn(config.dates, source.dateField || '')) result.dateField = source.dateField
  for (const [key] of config.lists) result[key] = chosenIn(source, key)
  result.has = Object.fromEntries(Object.entries(source.has && typeof source.has === 'object' ? source.has : {}).filter(([key, value]) => config.flags.includes(key) && ['yes', 'no'].includes(value)))
  return result
}

// A filter that only what was paid or received has (bank, way, date of the payment...): without a Situação chosen, the list shows
// those instead of the open accounts.
export const asksSettled = (filters = {}) => chosenIn(filters, 'banks').length > 0 || chosenIn(filters, 'methods').length > 0 || filters.dateField === 'settled' && Boolean(filters.start || filters.end) || settledFlags.some((key) => ['yes', 'no'].includes(filters.has?.[key]))

// The test of the window for the rows of one side; what is typed is read only once. The search and the Situação stay with the lists.
export function financeMatcher(filters = {}, reads) {
  const dateOf = reads.dates[filters.dateField] || reads.dates[reads.dateField], { start, end } = filters
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  const chosen = financeListKeys.filter((key) => reads.lists[key]).map((key) => [reads.lists[key], new Set(chosenIn(filters, key))]).filter(([, values]) => values.size)
  const flags = Object.entries(filters.has || {}).filter(([key, value]) => reads.flags[key] && ['yes', 'no'].includes(value)).map(([key, value]) => [reads.flags[key], value === 'yes'])
  return (row) => {
    // A note in instalments has several due dates: one of them inside the period is enough.
    if ((start || end) && ![dateOf(row)].flat().some((day) => day && (!start || day >= start) && (!end || day <= end))) return false
    if (low != null && reads.cents(row) < Math.round(low * 100) || high != null && reads.cents(row) > Math.round(high * 100)) return false
    return chosen.every(([read, values]) => read(row).some(([value]) => values.has(String(value)))) && flags.every(([read, wanted]) => read(row) === wanted)
  }
}

export function financeFiltersProblem(filters, screen) {
  if (filters.start && filters.end && filters.start > filters.end) return 'A data final é antes da inicial.'
  return rangeProblem(financeFilterScreens[screen].valueLabel, filters.valueMin, filters.valueMax)
}

// The choices of each list of the window: only what the rows have, in alphabetical order ("Sem cartão" first). `known` gives
// the name of today by value, or of one without any row left: { people: new Map([['7', 'Posto Avenida']]) }.
export function financeChoices(rows, reads, known = {}) {
  return Object.fromEntries(Object.entries(reads.lists).map(([key, read]) => {
    const found = new Map()
    for (const row of rows) for (const [value, label] of read(row)) if (value !== undefined && value !== null && value !== '' && !found.has(String(value))) found.set(String(value), label || '')
    const order = reads.order?.[key]
    return [key, [...found].map(([value, label]) => ({ value, label: known[key]?.get(value) || label || value })).sort((left, right) => order ? order.indexOf(left.value) - order.indexOf(right.value) : (right.value === 'none') - (left.value === 'none') || left.label.localeCompare(right.label, 'pt-BR'))]
  }))
}

// The filters in use, each one a chip with its own "×" and a line in the file exported. The Situação (Tipo in Tesouraria) is not
// here: the quick filters of the screen already show it. `most`: how many names before "e mais N".
export function describeFinanceFilters(filters, screen, { choices = {}, known = {}, most = 2 } = {}) {
  const config = financeFilterScreens[screen], result = []
  if (filters.start || filters.end) result.push({ key: 'date', text: `${config.dates[filters.dateField] || config.dates[config.dateField]}: ${filters.start && filters.start === filters.end ? brDay(filters.start) : daysText(filters.start, filters.end)}` })
  const low = filterNumber(filters.valueMin), high = filterNumber(filters.valueMax)
  if (low != null || high != null) result.push({ key: 'value', text: `${config.valueLabel}: ${between(low, high, moneyText)}` })
  for (const [key, label] of config.lists) {
    const values = chosenIn(filters, key)
    if (!values.length) continue
    const names = new Map((choices[key] || []).map((choice) => [choice.value, choice.name || choice.label]))
    result.push({ key, text: key === 'origins' && values.length === 1 && values[0] === 'treasury' ? 'Somente movimentações lançadas na Tesouraria' : `${label}: ${listText(values.map((value) => names.get(value) || known[key]?.get(value) || 'Não encontrado'), most)}` })
  }
  for (const key of config.flags) {
    const wanted = filters.has?.[key]
    if (!['yes', 'no'].includes(wanted)) continue
    const [yes, no] = flagWords[key] || [`Com ${lowerFirst(flagLabels[key])}`, `Sem ${lowerFirst(flagLabels[key])}`]
    result.push({ key: `has:${key}`, text: wanted === 'yes' ? yes : no })
  }
  return result
}

// What a file exported says of the filters: the Situação, the search and one line for each filter. The period already is in the
// heading of the file; it gets a line when it is not of the usual date. `rows`: every row of the screen, for the names.
export function financeFilterNotes(filters, screen, { rows = [], reads, known = {} }) {
  const { state, dateField } = financeFilterScreens[screen], chosen = filters[state.key] || '', labelOf = (value) => (state.options.find(([key]) => key === value) || state.options[0])[1]
  // Tesouraria has no Situação: its Tipo is said only when it leaves something out.
  const situation = state.key === 'type' ? ['in', 'out'].includes(chosen) && labelOf(chosen) : labelOf(chosen || !asksSettled(filters) ? chosen : screen === 'payables' ? 'paid' : 'received')
  const used = describeFinanceFilters(filters, screen, { choices: financeChoices(rows, reads, known), known, most: 12 }).filter((item) => item.key !== 'date' || (filters.dateField || dateField) !== dateField)
  return [...(situation ? [`${state.label}: ${situation}`] : []), ...(filters.search?.trim() ? [`Busca: ${filters.search.trim()}`] : []), ...used.map((item) => item.text)]
}

// Takes one filter back (the "×" of its chip).
export function clearFinanceFilter(filters, key, screen) {
  if (key === 'date') return { ...filters, dateField: financeFilterScreens[screen].dateField, start: '', end: '' }
  if (key === 'value') return { ...filters, valueMin: '', valueMax: '' }
  if (key.startsWith('has:')) { const has = { ...filters.has }; delete has[key.slice(4)]; return { ...filters, has } }
  return { ...filters, [key]: [] }
}
