import { osValueOf } from '../server/proposalMath.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { isDay } from '../server/executionTerm.js'
import { baseStageCode, serviceChoices, stageCatalog, stageCodeOf, stageGroupOrder, stageLabel } from '../server/serviceStages.js'
import { combinedResources, isMultiItem, offerItemList } from '../server/offerItems.js'
import { offerRequesterNames } from '../server/offerRequesters.js'
import { pendingOrderMaterials } from '../server/pendingMaterials.js'
import { activeInvoices } from '../server/partialBilling.js'
import { currentServiceLocation, serviceLocations } from '../server/serviceLocation.js'
import { orderAuthor, personNames } from '../server/recordAuthors.js'
import { between, daysText, brDay, filled, filterNumber, fold, listText, lowerFirst, moneyText as money, rangeProblem } from '../server/filterValues.js'

export { filterNumber }

// Filtros avançados (2026-12-15) of Ofertas e serviços, Serviços em andamento and Serviços concluídos: a window with what the
// tabs and the search cannot say (a range of dates, values, margin and quantity; the stages; whether a number or a note is
// there; client, people, model of the proposal). They add to the tab and to the search. Each offer or OS is first read
// into its facts (workFacts), always the same way on the three screens; the filters only compare them.

const day = (value) => /^\d{4}-\d{2}-\d{2}/.test(String(value || '')) ? String(value).slice(0, 10) : value ? requestDay(value) : ''
const days = (...values) => [...new Set(values.flat().map(day).filter(Boolean))]
const finite = (value) => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null
const unique = (values) => [...new Map(values.filter(filled).map((value) => [fold(value), String(value).trim()])).values()]

export const dateLabels = {
  requested: 'Data da solicitação', inserted: 'Inserção no sistema', quote: 'Criação da cotação', order: 'Criação da OS',
  deadline: 'Prazo solicitado', proposalDeadline: 'Prazo para enviar a proposta', delivery: 'Prazo de entrega acordado', completed: 'Conclusão da OS',
}
export const hasLabels = {
  quote: 'Número da cotação', emailed: 'Proposta enviada por e-mail', label: 'Número da etiqueta', order: 'OS gerada', purchaseOrder: 'Pedido de compra', entryInvoice: 'Nota de entrada',
  invoice: 'Nota fiscal (NF-e)', returnNote: 'Nota de retorno', attachments: 'Anexos', administrative: 'Anexos administrativos',
  emergency: 'Emergencial', pendingMaterial: 'Material pendente', multiItem: 'Vários itens',
}
// What "Com" and "Sem" say on the chips: "Com nota de entrada", "Sem OS gerada" reads badly, so some have their own words.
const hasWords = { order: ['Com OS', 'Sem OS'], emailed: ['Proposta enviada por e-mail', 'Proposta não enviada por e-mail'], emergency: ['Emergencial', 'Não emergencial'], pendingMaterial: ['Com material pendente', 'Sem material pendente'], multiItem: ['Com vários itens', 'Com um item'] }
export const listLabels = { client: 'Cliente', requester: 'Solicitante', buyer: 'Comprador', origin: 'Origem', model: 'Modelo da proposta', option: 'Opção da proposta', kind: 'Tipo', location: 'Tipo de serviço', machine: 'Máquina ou serviço previsto' }
// Who did each thing (2026-12-23, server/recordAuthors.js): lists that accept more than one person. The names of the proposal are
// of every one the offer had, not only of the current one.
export const peopleLabels = { authors: 'Lançado por', editors: 'Alterado por', quoters: 'Proposta gerada por', senders: 'Enviado por' }
const peopleKeys = Object.keys(peopleLabels)
const modelLabels = { 'model-a': 'Modelo A', 'model-b': 'Modelo B', nestle: 'Nestlé', etiqueta: 'Etiqueta' }

// What each screen offers. The value is the proposal's on Ofertas and the OS's on the services.
const servicesDates = ['requested', 'inserted', 'quote', 'order', 'deadline', 'delivery']
const servicesHas = ['quote', 'emailed', 'label', 'purchaseOrder', 'entryInvoice', 'invoice', 'returnNote', 'attachments', 'administrative', 'emergency']
const lists = ['client', 'requester', 'buyer', 'origin', 'model', 'option', 'kind', 'location', 'machine']
export const workFilterScreens = {
  offers: { dates: ['requested', 'inserted', 'quote', 'proposalDeadline', 'deadline', 'order'], has: ['quote', 'emailed', 'label', 'order', 'purchaseOrder', 'entryInvoice', 'invoice', 'returnNote', 'attachments', 'multiItem'], lists, people: peopleKeys, valueLabel: 'Valor da proposta' },
  services: { dates: servicesDates, has: [...servicesHas, 'pendingMaterial'], lists, people: ['authors', 'editors'], valueLabel: 'Valor da OS' },
  completed: { dates: [...servicesDates, 'completed'], has: servicesHas, lists, people: ['authors', 'editors'], valueLabel: 'Valor da OS' },
}

export const emptyWorkFilters = Object.freeze({
  dateField: 'requested', from: '', to: '', valueMin: '', valueMax: '', marginMin: '', marginMax: '', quantityMin: '', quantityMax: '',
  stages: [], stagesMode: 'all', has: {}, client: '', requester: '', buyer: '', origin: '', model: '', option: '', kind: '', location: '', machine: '',
  authors: [], editors: [], quoters: [], senders: [],
})
// A saved state of an older version, or broken, never breaks the screen.
export function normalizeWorkFilters(saved, screen = 'offers') {
  const source = saved && typeof saved === 'object' ? saved : {}
  const config = workFilterScreens[screen] || workFilterScreens.offers
  const text = (value) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const result = { ...emptyWorkFilters }
  for (const key of Object.keys(emptyWorkFilters)) if (!['stages', 'has', 'stagesMode', 'dateField', ...peopleKeys].includes(key)) result[key] = text(source[key])
  result.dateField = config.dates.includes(source.dateField) ? source.dateField : config.dates[0]
  result.stagesMode = source.stagesMode === 'any' ? 'any' : 'all'
  result.stages = Array.isArray(source.stages) ? [...new Set(source.stages.map(String))] : []
  for (const key of peopleKeys) result[key] = config.people.includes(key) && Array.isArray(source[key]) ? personNames(source[key]) : []
  result.has = Object.fromEntries(Object.entries(source.has && typeof source.has === 'object' ? source.has : {}).filter(([key, value]) => config.has.includes(key) && ['yes', 'no'].includes(value)))
  return result
}

const quoteNumbersOf = (record) => [record?.proposal?.document?.quoteNumber, record?.proposal?.document?.number, ...(record?.labelQuote?.versions || []).map((version) => version?.number)].filter(filled)
const stagesOf = (resources, proposal, operation) => [...new Set([
  // The stages of the production keep their name ("stage-1" is only their place): the name gives the code back.
  ...(resources?.stages || []), ...(proposal?.stages || []), ...(operation?.stages || []).map((stage) => stageCodeOf(stage)),
].filter(Boolean).map(baseStageCode))]
const machinesOf = (resources) => unique([...(resources?.laborEntries || []).map((entry) => entry?.resource), ...Object.values(resources?.stageResources || {}).map((resource) => resource?.name)]).map((name) => name.toLocaleUpperCase('pt-BR'))
const modelOf = (record) => record?.labelQuote ? 'etiqueta' : record?.proposal?.document?.model ?? record?.proposal?.layout ?? ''
const kindOf = (resources, proposal) => (resources?.kind || proposal?.kind) === 'product' ? 'Produto' : resources || proposal ? 'Serviço' : ''
// An offer whose Tipo was not chosen yet has none.
const offerKindOf = (offer) => offer.proposal || serviceChoices(offer.resources).kind ? kindOf(offer.resources, offer.proposal) : ''
// "Proposta enviada por e-mail" (2026-12-16): any e-mail sent by the portal from the proposal screen (server/proposalEmails.js),
// the same that the history of the offer shows as "Proposta enviada por e-mail". An OS takes it from its offer.
const emailedOf = (offer) => (offer?.proposalEmails || []).length > 0
// "Tipo de serviço" (Interno/Externo, 2026-12-21): the OS says where it is now (Ver OS can switch it); an offer, or an item of
// it, that has no OS yet says what was chosen in its details, and nothing while it was not chosen.
const locationName = (code) => serviceLocations.find(([key]) => key === code)?.[1] || ''
// The value of an offer (its proposal) or of an OS; also the column Valor of the "i" of Cadastros (src/registryWork.js).
export const workValue = (record) => record?.labelQuote?.pending || !record?.proposal ? null : osValueOf(record.proposal)
const valueOf = workValue

// The facts of an offer: its OS give the numbers and notes that only an OS has (any of them).
export function offerFacts(offer, orders = []) {
  const linked = orders.filter((order) => order.offerId === offer.id || (offer.orderCode && order.code === offer.orderCode))
  const resources = isMultiItem(offer) ? combinedResources(offer) : offer.resources || {}
  const items = offerItemList(offer).filter((item) => !item.quantityPending)
  const proposal = offer.proposal
  const anyOrder = (test) => linked.some(test)
  const hasOrder = (item) => linked.some((order) => order.code === item.orderCode || order.offerItem?.id === item.id) || (!isMultiItem(offer) && linked.length > 0)
  const withoutOrder = offerItemList(offer).filter((item) => !hasOrder(item))
  const locations = unique([...withoutOrder.map((item) => locationName(serviceChoices(item.resources).serviceLocation)), ...linked.map((order) => locationName(currentServiceLocation(order)))])
  return {
    dates: {
      requested: days(offer.requestedAt), inserted: days(offer.createdAt), quote: days(proposal?.generatedAt), proposalDeadline: days(offer.proposalDeadline),
      // A Prazo de execução in days has no date until the acceptance; an offer of the site has the date the client asked for.
      deadline: days(isDay(offer.deadline) ? offer.deadline : '', offer.desiredDate), order: days(linked.map((order) => order.createdAt)),
    },
    value: valueOf(offer), margin: proposal ? finite(proposal.margin) : null,
    quantity: items.length ? items.reduce((total, item) => total + (Number(item.quantity) || 0), 0) : null,
    stages: stagesOf(resources, proposal), machines: machinesOf(resources),
    has: {
      quote: quoteNumbersOf(offer).length > 0 || anyOrder((order) => quoteNumbersOf(order).length > 0), emailed: emailedOf(offer), label: filled(offer.labelNumber), order: linked.length > 0,
      purchaseOrder: anyOrder((order) => filled(order.purchaseOrderNumber)), entryInvoice: anyOrder((order) => filled(order.entryInvoiceNumber)),
      invoice: anyOrder((order) => activeInvoices(order).length > 0), returnNote: anyOrder((order) => (order.returnNotes || []).length > 0),
      attachments: (offer.attachments || []).length > 0, multiItem: isMultiItem(offer),
    },
    client: offer.company || '', requesters: offerRequesterNames(offer), buyer: offer.buyer || '', origin: offer.origin || 'Inserida manualmente',
    model: modelOf(offer), option: proposal?.key || '', kind: offerKindOf(offer), locations,
    people: {
      authors: personNames(offer.origin === 'Site' ? 'Site' : offer.createdByName), editors: offer.changedBy || [],
      quoters: personNames([proposal?.generatedBy, ...(offer.quoteHistory || []).map((quote) => quote.generatedByName)]), senders: personNames((offer.proposalEmails || []).map((email) => email.sentByName)),
    },
  }
}

// The facts of an OS; what only the offer has (who asked, the buyer, when it was inserted) comes from its offer.
export function orderFacts(order, offers = []) {
  const offer = offers.find((item) => item.id === order.offerId) || null
  const proposal = order.proposal
  const delivery = /^\d{4}-\d{2}-\d{2}/.test(String(proposal?.deadline || '')) ? proposal.deadline : order.deadline
  return {
    dates: {
      requested: days(order.requestedAt || offer?.requestedAt), inserted: days(offer?.createdAt || order.registeredAt || order.createdAt), quote: days(proposal?.generatedAt),
      order: days(order.createdAt), deadline: days(order.deadline), delivery: days(delivery), completed: days(order.operation?.completedAt),
    },
    value: valueOf(order), margin: proposal ? finite(proposal.margin) : null, quantity: finite(order.quantity),
    stages: stagesOf(order.resources, proposal, order.operation), machines: machinesOf(order.resources),
    has: {
      quote: quoteNumbersOf(order).length > 0, emailed: emailedOf(offer), label: filled(order.labelNumber), purchaseOrder: filled(order.purchaseOrderNumber), entryInvoice: filled(order.entryInvoiceNumber),
      invoice: activeInvoices(order).length > 0, returnNote: (order.returnNotes || []).length > 0, attachments: (order.attachments || []).length > 0,
      administrative: (order.purchaseOrders || []).length > 0, emergency: order.resources?.urgency === 'emergency', pendingMaterial: pendingOrderMaterials(order).length > 0,
    },
    client: order.company || '', requesters: offer ? offerRequesterNames(offer) : [], buyer: offer?.buyer || '', origin: offer?.origin || (offer ? 'Inserida manualmente' : ''),
    model: modelOf(order), option: proposal?.key || '', kind: kindOf(order.resources, proposal), locations: [locationName(currentServiceLocation(order))],
    people: { authors: personNames(orderAuthor(order)), editors: order.changedBy || [], quoters: [], senders: [] },
  }
}

const ranges = [['value', 'valueMin', 'valueMax'], ['margin', 'marginMin', 'marginMax'], ['quantity', 'quantityMin', 'quantityMax']]
const rangeNames = { value: 'Valor', margin: 'Margem de lucro', quantity: 'Quantidade' }

// What is wrong with the filters typed (the window does not apply them): '' when nothing.
export function workFiltersProblem(filters) {
  if (filters.from && filters.to && filters.from > filters.to) return 'A data final é antes da inicial.'
  for (const [fact, min, max] of ranges) {
    const problem = rangeProblem(rangeNames[fact], filters[min], filters[max])
    if (problem) return problem
  }
  return ''
}

export function matchesWorkFilters(facts, filters) {
  if (!facts || !filters) return true
  if (filters.from || filters.to) {
    const list = facts.dates[filters.dateField] || []
    if (!list.some((value) => (!filters.from || value >= filters.from) && (!filters.to || value <= filters.to))) return false
  }
  for (const [fact, min, max] of ranges) {
    const low = filterNumber(filters[min]), high = filterNumber(filters[max])
    if (low == null && high == null) continue
    // A tiny tolerance: a margin of 9,999…% shown as 10% is inside "até 10%".
    if (facts[fact] == null || (low != null && facts[fact] < low - 1e-6) || (high != null && facts[fact] > high + 1e-6)) return false
  }
  if (filters.stages?.length) {
    const own = new Set(facts.stages)
    if (!(filters.stagesMode === 'any' ? filters.stages.some((code) => own.has(code)) : filters.stages.every((code) => own.has(code)))) return false
  }
  for (const [key, wanted] of Object.entries(filters.has || {})) if (wanted === 'yes' ? !facts.has[key] : wanted === 'no' ? facts.has[key] : false) return false
  const same = (left, right) => fold(left) === fold(right)
  if (filters.client && !same(facts.client, filters.client)) return false
  if (filters.requester && !facts.requesters.some((name) => same(name, filters.requester))) return false
  if (filters.buyer && !same(facts.buyer, filters.buyer)) return false
  if (filters.origin && !same(facts.origin, filters.origin)) return false
  if (filters.model && facts.model !== filters.model) return false
  if (filters.option && facts.option !== filters.option) return false
  if (filters.kind && facts.kind !== filters.kind) return false
  if (filters.location && !(facts.locations || []).includes(filters.location)) return false
  if (filters.machine && !facts.machines.some((name) => same(name, filters.machine))) return false
  for (const key of peopleKeys) if (filters[key]?.length && !filters[key].some((name) => facts.people[key].includes(name))) return false
  return true
}

// The choices of the lists in the window: only what the records on the screen have.
export function workFilterOptions(factsList) {
  const sorted = (values) => unique(values).sort((left, right) => left.localeCompare(right, 'pt-BR'))
  const codes = new Set(factsList.flatMap((facts) => facts.stages))
  const groupOf = (code) => stageCatalog.find((row) => row.code === code)?.group || ''
  const groups = [...new Set([...stageGroupOrder, ...[...codes].map(groupOf)])]
  return {
    client: sorted(factsList.map((facts) => facts.client.toLocaleUpperCase('pt-BR'))),
    requester: sorted(factsList.flatMap((facts) => facts.requesters.map((name) => name.toLocaleUpperCase('pt-BR')))),
    buyer: sorted(factsList.map((facts) => facts.buyer.toLocaleUpperCase('pt-BR'))),
    origin: sorted(factsList.map((facts) => facts.origin.toLocaleUpperCase('pt-BR'))),
    model: Object.keys(modelLabels).filter((key) => factsList.some((facts) => facts.model === key)).map((key) => [key, modelLabels[key]]),
    option: ['A', 'B', 'C', 'D'].filter((key) => factsList.some((facts) => facts.option === key)).map((key) => [key, `Opção ${key}`]),
    kind: ['Serviço', 'Produto'].filter((key) => factsList.some((facts) => facts.kind === key)),
    location: serviceLocations.map(([, name]) => name).filter((name) => factsList.some((facts) => (facts.locations || []).includes(name))),
    machine: sorted(factsList.flatMap((facts) => facts.machines)),
    ...Object.fromEntries(peopleKeys.map((key) => [key, sorted(factsList.flatMap((facts) => facts.people[key])).map((name) => ({ value: name, label: name }))])),
    stages: groups.map((group) => [group, [...codes].filter((code) => groupOf(code) === group).map((code) => [code, stageLabel(code)]).sort((left, right) => left[1].localeCompare(right[1], 'pt-BR'))]).filter(([, list]) => list.length),
  }
}

const plain = (value) => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })

// The filters in use, each one a chip with its own "×" (`key` is what clearWorkFilter takes back) and a line of the export.
export function describeWorkFilters(filters, screen = 'offers') {
  const config = workFilterScreens[screen] || workFilterScreens.offers
  const result = []
  if (filters.from || filters.to) result.push({ key: 'date', text: `${dateLabels[filters.dateField]}: ${filters.from && filters.from === filters.to ? brDay(filters.from) : daysText(filters.from, filters.to)}` })
  const shows = { value: [config.valueLabel, money], margin: ['Margem de lucro', (value) => `${plain(value)}%`], quantity: ['Quantidade', plain] }
  for (const [fact, min, max] of ranges) {
    const low = filterNumber(filters[min]), high = filterNumber(filters[max])
    if (low != null || high != null) result.push({ key: fact, text: `${shows[fact][0]}: ${between(low, high, shows[fact][1])}` })
  }
  if (filters.stages?.length) result.push({ key: 'stages', text: `${filters.stages.length > 1 ? (filters.stagesMode === 'any' ? 'Uma das etapas' : 'Etapas') : 'Etapa'}: ${listText(filters.stages.map(stageLabel))}` })
  for (const key of config.has) {
    const wanted = filters.has?.[key]
    if (!wanted) continue
    const [yes, no] = hasWords[key] || [`Com ${lowerFirst(hasLabels[key])}`, `Sem ${lowerFirst(hasLabels[key])}`]
    result.push({ key: `has:${key}`, text: wanted === 'yes' ? yes : no })
  }
  for (const key of config.lists) {
    if (!filters[key]) continue
    const shown = key === 'model' ? modelLabels[filters[key]] || filters[key] : key === 'option' ? `Opção ${filters[key]}` : filters[key]
    result.push({ key, text: `${listLabels[key]}: ${shown}` })
  }
  for (const key of config.people) if (filters[key]?.length) result.push({ key, text: `${peopleLabels[key]}: ${listText(filters[key], 3)}` })
  return result
}

// Takes one filter back (the "×" of its chip).
export function clearWorkFilter(filters, key) {
  if (key === 'date') return { ...filters, from: '', to: '' }
  if (['value', 'margin', 'quantity'].includes(key)) return { ...filters, [`${key}Min`]: '', [`${key}Max`]: '' }
  if (key === 'stages' || peopleKeys.includes(key)) return { ...filters, [key]: [] }
  if (key.startsWith('has:')) { const has = { ...filters.has }; delete has[key.slice(4)]; return { ...filters, has } }
  return { ...filters, [key]: '' }
}
export const workFiltersInUse = (filters, screen) => describeWorkFilters(filters, screen).length
