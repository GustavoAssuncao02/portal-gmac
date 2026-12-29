import { materialUnit, formatQuantity } from './materialUnits.js'
import { quantityLabel, quantityUnitOf, quantityUnits, quantityUnitPdf } from './quantityUnits.js'
import { contractModelFor } from './contractTables.js'
import { documentDigits, maskClientDocument } from './clientDocument.js'
import { offerRequesters, requesterSeparator } from './offerRequesters.js'
import { stageLabel } from './serviceStages.js'
import { MAIN_ITEM, extraItems, isMultiItem, offerItemList, offerLocked, writeItemDescription } from './offerItems.js'
import { quotedChanges, systemOnlyLabels } from './systemOnlyChange.js'
import { followTerm } from './executionTerm.js'
import { upperText } from './workText.js'

// The data of a quote beside the data of the system (2026-12-14, "cotação principal"). An offer may go back to any of its
// quotes, so each one keeps what the system had when it was made (`basis`): the items with their materials and stages, the
// client, the people and the deadline. With it the screens say what is different, and either side may follow the other: the
// system takes the data of the quote (takeQuoteData) or another quote is made with the data of the system.
// A quote from before 1.0.47 has no `basis`: only what its PDF prints is compared, never the materials and the hours.
// Shared with the browser: no server-only module here.

const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
export const minutesText = (minutes) => minutes ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h` : ''}${minutes % 60 ? ` ${minutes % 60}min` : ''}`.trim() : ''
export const materialText = (row) => [`${upperText(row.name)}${row.detail ? ` (${upperText(row.detail)})` : ''}`, formatQuantity(row.quantity, row.unit), Number(row.unitPrice) > 0 ? `${money(row.unitPrice)}/${materialUnit(row.unit)}` : ''].filter(Boolean).join(' · ')

// What makes the price of a quote, in a regular form to compare: the materials (what, how much and at which price), the stages
// with their time and machine or service and the labor still typed by hand. Nothing else counts (2026-12-12): the comparison
// used to take in the stock balance of each material, the list of registered stages, the hourly rate registered today,
// têmpera... so opening an offer and clicking "Fazer proposta" could erase a quote already sent without anybody changing
// anything.
const materialRows = (resources) => (resources?.materials || []).map((row) => ({ key: JSON.stringify([upperText(row.name).trim(), upperText(row.detail).trim(), materialUnit(row.unit), Number(row.quantity) || 0, Number(row.unitPrice) || 0, row.contractRow ?? null]), text: materialText(row) }))
const workRows = (resources, stages = resources?.stages || []) => [
  ...[...stages].sort().map((code) => {
    const minutes = Number(resources?.stageTimes?.[code]) || 0, chosen = resources?.stageResources?.[code]
    return { key: JSON.stringify([code, minutes, chosen ? `${chosen.type}:${chosen.id}` : null]), text: [upperText(stageLabel(code)), minutesText(minutes), upperText(chosen?.name)].filter(Boolean).join(' · ') }
  }),
  ...(resources?.laborEntries || []).filter((row) => !row.stageCode).map((row) => ({ key: JSON.stringify([row.type || null, upperText(row.resource).trim(), Number(row.hours) || 0, Number(row.hourlyRate) || 0]), text: `${upperText(row.resource || row.type)} · ${Number(row.hours || 0).toLocaleString('pt-BR')} h` })),
]
export const quoteInputs = (resources = {}, stages = []) => JSON.stringify([materialRows(resources), workRows(resources, stages)].map((rows) => rows.map((row) => row.key)))

// ---------- What the system had when a quote was made.
const copy = (value) => value == null ? value : JSON.parse(JSON.stringify(value))
export function quoteBasis(offer) {
  return {
    items: offerItemList(offer).map(({ id, service, quantity, quantityUnit, description, resources }) => ({ id, service: service || '', quantity: Number(quantity) || 1, quantityUnit: quantityUnitOf(quantityUnit), description: description || '', resources: copy(resources) || { materials: [], laborEntries: [] } })),
    title: offer.title || '', company: offer.company || '', cnpj: offer.cnpj || '', contract: offer.contract ?? null, labelNumber: String(offer.labelNumber ?? ''), requester: offer.requester || '', requesters: offerRequesters(offer), buyer: offer.buyer || '', buyerId: offer.buyerId ?? null, deadline: String(offer.deadline || ''),
  }
}
// The valid quote of an offer from before 1.0.47 gets its `basis` before the first change: until then what makes its price is
// what the system has, as any other change made another quote. What was corrected only in the system goes back to what it was.
export function rememberBasis(offer) {
  const quote = offer?.proposal
  if (!quote?.document || quote.basis || quote.chosenAt || offer.labelQuote || offerLocked(offer)) return
  const basis = quoteBasis(offer)
  for (const { field, itemId, was } of quote.systemOnly || []) {
    if (field === 'service') { const item = basis.items.find((row) => row.id === itemId); if (item) item.service = was } else basis[field] = was
    if (field === 'requester') basis.requesters = String(was || '').split(requesterSeparator).filter((name) => name.trim()).map((name) => ({ name: name.trim(), id: null }))
    if (field === 'buyer') basis.buyerId = null
  }
  quote.basis = basis
}

// ---------- What is different.
// Each row: { field, itemId, label, quoted, now } (`at` and `byName` for a correction made only in the system).
const PRICE_FIELDS = ['quantity', 'materials', 'work', 'items']
export const changesPrice = (rows) => (rows || []).some((row) => PRICE_FIELDS.includes(row.field))
// The rows only one of the sides has; repeated rows count one by one.
function only(rows, other) {
  const rest = other.map((row) => row.key)
  return rows.filter((row) => { const index = rest.indexOf(row.key); if (index >= 0) rest.splice(index, 1); return index < 0 })
}
function listRow(before, after, [one, many]) {
  const quoted = only(before, after), now = only(after, before), none = (other) => other.length > 1 ? many : one
  return quoted.length || now.length ? { quoted: quoted.map((row) => row.text).join('; ') || none(now), now: now.map((row) => row.text).join('; ') || none(quoted) } : null
}
const itemText = (item) => `${upperText(item.service)} · ${item.quantityPending ? 'a definir' : quantityLabel(item.quantity, item.quantityUnit)}`
const unitOf = (text) => quantityUnits.map(([key]) => key).find((key) => quantityUnitPdf(key).toLowerCase() === String(text ?? '').trim().toLowerCase())
// The quantity of a PDF: the one of the sheets or of a letter with a single line, counted in pieces, pairs or sets.
function documentQuantity(document) {
  const [line, ...others] = document?.items || [document || {}]
  const unit = unitOf(document?.items ? line.unit : document?.quantityUnit || 'Un'), quantity = Number(line.quantity)
  return others.length || !unit || !Number.isInteger(quantity) || quantity < 1 ? null : { quantity, quantityUnit: unit }
}

// `byDocument`: a quote without `basis` is compared by its PDF (an old one, or one of them chosen again as the main one).
export function quoteDifferences(offer, quote = offer?.proposal, byDocument = Boolean(quote?.chosenAt)) {
  if (!quote?.document) return []
  const { basis } = quote, rows = quotedChanges(offer, quote, byDocument), list = offerItemList(offer)
  const several = isMultiItem(offer) || basis?.items.length > 1
  const nameOf = (label, index) => several ? `${label} do item ${index + 1}` : label
  for (const [index, item] of list.entries()) {
    const old = basis ? basis.items.find((row) => row.id === item.id) : byDocument && !several ? documentQuantity(quote.document) : null
    if (basis && !old) { rows.push({ field: 'items', itemId: item.id, label: `Item ${index + 1}`, quoted: 'Não está nesta cotação', now: itemText(item) }); continue }
    if (!old) continue
    if (item.quantityPending || Number(old.quantity) !== Number(item.quantity) || quantityUnitOf(old.quantityUnit) !== quantityUnitOf(item.quantityUnit)) rows.push({ field: 'quantity', itemId: item.id, label: nameOf('Quantidade', index), quoted: quantityLabel(old.quantity, old.quantityUnit), now: item.quantityPending ? 'A definir' : quantityLabel(item.quantity, item.quantityUnit), was: { quantity: old.quantity, quantityUnit: quantityUnitOf(old.quantityUnit) } })
    if (!basis) continue
    const materials = listRow(materialRows(old.resources), materialRows(item.resources), ['Sem este material', 'Sem estes materiais'])
    if (materials) rows.push({ field: 'materials', itemId: item.id, label: nameOf('Materiais', index), ...materials })
    const work = listRow(workRows(old.resources), workRows(item.resources), ['Sem esta etapa', 'Sem estas etapas'])
    if (work) rows.push({ field: 'work', itemId: item.id, label: nameOf('Etapas e horas', index), ...work })
  }
  if (!basis) return rows
  for (const [index, old] of basis.items.entries()) if (!list.some((item) => item.id === old.id)) rows.push({ field: 'items', itemId: old.id, label: `Item ${index + 1} da cotação`, quoted: itemText(old), now: 'Não está na oferta' })
  if (basis.labelNumber.trim() !== String(offer.labelNumber ?? '').trim()) rows.push({ field: 'labelNumber', itemId: MAIN_ITEM, label: 'Número da etiqueta', quoted: basis.labelNumber.trim(), now: String(offer.labelNumber ?? '').trim() })
  // Another price sheet (a client with a contract, or no longer one): the client goes together, even where the PDF does not
  // print it.
  if ((basis.contract ?? null) !== (offer.contract ?? null)) for (const field of ['company', 'cnpj']) {
    const same = field === 'cnpj' ? documentDigits(basis.cnpj) === documentDigits(offer.cnpj) : upperText(basis.company).trim() === upperText(offer.company).trim()
    if (!same && !rows.some((row) => row.field === field)) rows.push({ field, itemId: MAIN_ITEM, label: systemOnlyLabels[field], quoted: field === 'cnpj' ? maskClientDocument(basis.cnpj) : upperText(basis.company), now: field === 'cnpj' ? maskClientDocument(offer.cnpj) : upperText(offer.company), was: basis[field] })
  }
  return rows
}

// With the OS, the quantity, the materials, the stages and the deadline are changed in Editar OS, which sees who is working,
// the stock and the reason of a new deadline: here only the title and the people follow the quote.
const ORDER_FIELDS = ['title', 'service', 'requester', 'buyer']
export const inOrder = (offer, row) => offerLocked(offer) && !ORDER_FIELDS.includes(row.field)
// The main quote beside the system. Accepted, the OS follows its own path: only a quote chosen by hand goes on being compared
// in everything; any other, only in what had been corrected apart from it.
export function mainDifferences(offer) {
  const quote = offer?.proposal
  if (!quote?.document) return []
  return offerLocked(offer) && !quote.chosenAt ? quotedChanges(offer, { ...quote, basis: null }, false) : quoteDifferences(offer)
}
// For the screens: without what the quote was made with (`was`); `inOrder`, the ones that only Editar OS changes.
export const shownDifferences = (offer, rows) => rows.map(({ was: _was, ...row }) => ({ ...row, ...(inOrder(offer, row) ? { inOrder: true } : {}) }))

// ---------- The system takes the data of the quote, only where they are different (`rows`).
// What the purchase request of a material already has goes on with it.
const requestFields = ['requestedAt', 'requestedBy', 'requestedByName', 'requestedQuantity', 'requestRejection', 'requestReceipt', 'requestReceipts']
const planFields = ['stages', 'stageTimes', 'stageTimesPerPiece', 'stageResources', 'stageLayout', 'laborEntries', 'entryMode']
function quotedResources(resources, old, refresh) {
  const now = new Map((resources?.materials || []).map((row) => [row.id, row]))
  const materials = (copy(old.materials) || []).map((row) => ({ ...row, ...Object.fromEntries(requestFields.filter((key) => now.get(row.id)?.[key] !== undefined).map((key) => [key, now.get(row.id)[key]])) }))
  const next = { ...resources, materials: refresh ? refresh(materials) : materials }
  for (const key of planFields) { if (old[key] === undefined) delete next[key]; else next[key] = copy(old[key]) }
  return next
}
// `people`: registers the names of a PDF in the client ({ requesters(names), buyer(name) }). `resize(item, quantity)`: an item
// counted per piece follows its quantity. `refresh(materials)`: the stock of each material, as it is now.
export function takeQuoteData(offer, quote, rows, { people, resize, refresh } = {}) {
  const { basis } = quote
  const fixed = []
  if (rows.some((row) => row.field === 'items')) {
    // The first item had been removed and the second one took its place: the Descrição do item and the files go back with each of them.
    const main = basis.items.find((old) => old.id === MAIN_ITEM), promoted = basis.items.find((old) => old.id !== MAIN_ITEM && old.service === offer.service && !extraItems(offer).some((entry) => entry.id === old.id))
    if (promoted && main && main.service !== offer.service) {
      writeItemDescription(offer, offer, main.description)
      for (const file of offer.attachments || []) if (file.itemId === MAIN_ITEM) file.itemId = promoted.id
    }
    const extras = basis.items.filter((old) => old.id !== MAIN_ITEM).map((old) => {
      const item = extraItems(offer).find((entry) => entry.id === old.id)
      if (item) return item
      const { description, ...rest } = copy(old)
      fixed.push(old.id)
      return { ...rest, description, resources: quotedResources({}, old.resources, refresh), orderCode: null }
    })
    if (extras.length) offer.extraItems = extras
    else delete offer.extraItems
  }
  for (const id of new Set(rows.filter((row) => PRICE_FIELDS.includes(row.field) && row.field !== 'items').map((row) => row.itemId))) {
    const target = id === MAIN_ITEM ? offer : extraItems(offer).find((entry) => entry.id === id)
    if (!target || fixed.includes(id)) continue
    const old = basis?.items.find((row) => row.id === id), { was } = rows.find((row) => row.field === 'quantity' && row.itemId === id) || {}
    if (was && !old && Number(target.quantity) !== was.quantity) resize?.(target, was.quantity)
    if (was) { Object.assign(target, was); delete target.quantityPending }
    if (old) target.resources = quotedResources(target.resources, old.resources, refresh)
  }
  for (const { field, itemId, was } of rows) {
    if (field === 'service') { const target = itemId === MAIN_ITEM ? offer : extraItems(offer).find((entry) => entry.id === itemId); if (target) target.service = upperText(was).replace(/\s+/g, ' ').trim() }
    else if (field === 'title') { const title = upperText(was).replace(/\s+/g, ' ').trim(); if (title) offer.title = title; else delete offer.title }
    else if (field === 'company') offer.company = String(was).trim()
    else if (field === 'cnpj') offer.cnpj = maskClientDocument(was)
    else if (field === 'labelNumber') offer.labelNumber = basis.labelNumber
    else if (field === 'requester') Object.assign(offer, basis ? { requester: basis.requester, requesterId: basis.requesters[0]?.id ?? null, requesters: copy(basis.requesters) } : people.requesters(String(was).split(requesterSeparator).map((name) => name.trim()).filter(Boolean)))
    else if (field === 'buyer') { const buyer = basis ? { name: basis.buyer, id: basis.buyerId } : people.buyer(was); Object.assign(offer, { buyer: buyer.name, buyerId: buyer.id }) }
    else if (field === 'deadline') {
      // The options saved with the old term follow it, as in a correction made by hand.
      followTerm(offer.proposalDraft?.options, String(offer.deadline || ''), was)
      offer.deadline = was
    }
  }
  // An offer from before the sheets has no `contract` and goes on without it.
  if (offer.contract !== undefined && rows.some((row) => ['cnpj', 'labelNumber'].includes(row.field))) offer.contract = contractModelFor(offer)
  return offer
}

// The quote has other items: they are exchanged before the acceptance, which asks item by item, not in it.
export const changesItems = (rows) => (rows || []).some((row) => row.field === 'items')
