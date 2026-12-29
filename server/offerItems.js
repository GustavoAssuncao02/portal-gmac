import { hoursText, osValueOf, proposalCosts, proposalPricing, round2 } from './proposalMath.js'
import { quantityLabel, quantityUnitOf, quantityUnits, validQuantityUnit, quantityUnitMessage } from './quantityUnits.js'
import { sameWorkText, sentenceLines, sentenceText, upperText } from './workText.js'
import { contractModelFor } from './contractTables.js'

// Vários itens numa cotação (2026-12-05, caso 1 da proposta "Uma oferta, várias OS e faturamento em partes"). A oferta de
// sempre é o item 1: peça/serviço, quantidade, medida, recursos (materiais, etapas, tempos) e a OS dele
// (`orderCode`) continuam nos campos da própria oferta, então uma oferta de um item só (todas as de antes) fica igual. Os
// outros itens ficam em `extraItems`, cada um com os mesmos campos e a sua OS. Cliente, solicitantes, comprador, datas,
// prazos e a proposta são da oferta inteira. No aceite, cada item aprovado vira uma OS própria; o que ficou de fora
// fica "Não aprovado" e pode ser aceito depois.
// Anexos (2026-12-29): cada arquivo é da oferta inteira ou de um item (`itemId`); a OS leva os da oferta e os do seu item.
// Descrições (2026-12-14): `description` da oferta vale para ela inteira ("Descrição da oferta"; na OS, "Descrição da OS") e
// cada item pode ter a sua ("Descrição do item", opcional): `itemDescription` na oferta, para o item 1, e `description` no
// item, para os outros. Nestlé e Etiqueta continuam com um item por oferta. Compartilhado pelo
// servidor e pelas telas.
export const MAIN_ITEM = 'main'
export const MAX_OFFER_ITEMS = 30
export const itemFieldKeys = ['service', 'quantity', 'quantityUnit', 'itemDescription', 'resources']

// Nestlé and etiqueta keep one item per offer (decision 1 of the proposal of 2026-12-04): their sheet and their number are
// of one piece. '' when the offer may have several items.
export function singleItemReason({ cnpj, labelNumber, labelWithoutNumber, contract } = {}) {
  if (String(labelNumber ?? '').trim() || labelWithoutNumber === true) return 'Oferta de etiqueta tem um item só: cadastre os outros itens em outra oferta.'
  if (contractModelFor({ cnpj, labelNumber, labelWithoutNumber }) || contract) return 'Ofertas com a planilha do cliente (Nestlé) têm um item só: cadastre os outros itens em outra oferta.'
  return ''
}
// "Sem quantidade definida" (TCK-0005) item by item: the first item keeps it on the offer (`quantityPending`), the others on
// their entry. The quantities are asked together before the proposal options.
export const pendingQuantityItems = (offer) => offerItemList(offer).filter((item) => item.quantityPending)
export const hasPendingQuantity = (offer) => pendingQuantityItems(offer).length > 0

// Título da oferta (2026-12-16): the name of the whole request ("PINTURA NA BELGO"), with its items below it ("PINTURA NA
// SALA", "PINTURA NO QUARTO"). It is the most important text and not always the first item, so it is typed apart, in capitals
// like the peça/serviço. The OS keeps the title of its offer. Offers and OS from before it have none: their first item (the
// peça/serviço) goes on being the title, as it always was.
export const hasOwnTitle = (record) => Boolean(String(record?.title ?? '').trim())
export const workTitle = (record) => hasOwnTitle(record) ? String(record.title).trim() : String(record?.service ?? '')
// Below the title where only one item counts, an OS or a stage of the agenda (2026-12-19): its peça/serviço, when it says
// something the title does not.
export const itemUnderTitle = (record) => hasOwnTitle(record) && upperText(record.service).trim() !== upperText(record.title).trim() ? String(record.service ?? '').trim() : ''
// The items below the title, in one line: only for a record with a title of its own (the others show the first item as title).
export const titleItemsText = (offer) => hasOwnTitle(offer) ? offerItemList(offer).map((item) => upperText(item.service).trim()).filter(Boolean).join(' · ') : ''

export const extraItems = (offer) => Array.isArray(offer?.extraItems) ? offer.extraItems : []
export const isMultiItem = (offer) => extraItems(offer).length > 0
export const itemCount = (offer) => 1 + extraItems(offer).length

// The whole quantity of the items, each measure on its own (2026-12-14): 3 un + 2 un + 1 cj = "5 peças e 1 conjunto". A pair
// or a set is not turned into pieces, and an item still without its quantity is counted apart ("1 item a definir").
export function quantityTotalText(items) {
  const parts = quantityUnits.flatMap(([unit]) => {
    const total = items.filter((item) => !item.quantityPending && quantityUnitOf(item.quantityUnit) === unit).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
    return !total ? [] : [unit === 'un' ? `${total} ${total === 1 ? 'peça' : 'peças'}` : quantityLabel(total, unit)]
  })
  const pending = items.filter((item) => item.quantityPending).length
  if (pending) parts.push(`${pending} ${pending === 1 ? 'item' : 'itens'} a definir`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : parts[0] || ''
}

// Every item of the offer in its order; the first one is the offer itself. `description` is the item's own here.
export function offerItemList(offer) {
  if (!offer) return []
  const main = { id: MAIN_ITEM, service: offer.service, quantity: offer.quantity, quantityUnit: offer.quantityUnit, ...(offer.quantityPending ? { quantityPending: true } : {}), description: offer.itemDescription || '', resources: offer.resources, orderCode: offer.orderCode || null }
  return [main, ...extraItems(offer)]
}

export const itemIdOf = (id) => (id == null || id === '' || id === MAIN_ITEM ? MAIN_ITEM : String(id))
export function findOfferItem(offer, id) {
  const wanted = itemIdOf(id)
  const index = offerItemList(offer).findIndex((item) => item.id === wanted)
  return index < 0 ? null : { item: offerItemList(offer)[index], index }
}

// The offer as one of its items: what the screens and the routes of a single-item offer already read (service,
// quantity, resources, orderCode), with the item's values. The id stays the offer's and `description` the one of the whole
// offer; the item's own is `itemDescription`.
export function itemView(offer, id) {
  const found = findOfferItem(offer, id) || findOfferItem(offer, MAIN_ITEM)
  if (!found) return offer
  const { item, index } = found
  const { quantityPending: _pending, ...rest } = offer
  return { ...rest, ...(item.quantityPending ? { quantityPending: true } : {}), service: item.service, quantity: item.quantity, quantityUnit: item.quantityUnit, itemDescription: item.description || '', resources: item.resources, orderCode: item.orderCode || null, itemId: item.id, itemIndex: index, itemCount: itemCount(offer) }
}

// Saves the item fields (service, quantity, quantityUnit, itemDescription, resources, orderCode) on the item: the first one
// on the offer itself, the others in extraItems.
export function writeOfferItem(offer, id, { itemDescription, ...fields }) {
  const wanted = itemIdOf(id)
  const item = wanted === MAIN_ITEM ? offer : extraItems(offer).find((entry) => entry.id === wanted)
  if (!item) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
  Object.assign(item, fields)
  if (itemDescription !== undefined) writeItemDescription(offer, item, itemDescription)
  return item
}
// `item`: the offer itself for the first one. Left empty, an offer stays without the field, as the ones from before it.
export function writeItemDescription(offer, item, text) {
  if (item !== offer) item.description = text || ''
  else if (text) offer.itemDescription = text
  else delete offer.itemDescription
}

// The item a file of the offer belongs to; null, the whole offer: every file from before 2026-12-29, and one whose item is no
// longer on the offer (another quote with other items became the main one).
export const attachmentItemId = (offer, file) => file?.itemId && findOfferItem(offer, file.itemId) ? file.itemId : null
export const ownAttachments = (offer, id) => (offer?.attachments || []).filter((file) => attachmentItemId(offer, file) === id)
// What the OS of an item takes: its own files and the ones of the whole offer.
export const itemAttachments = (offer, id) => (offer?.attachments || []).filter((file) => [null, itemIdOf(id)].includes(attachmentItemId(offer, file)))

// An accepted offer is closed for editing, also when its first item was not approved (it has no OS of its own).
export const offerLocked = (offer) => Boolean(offer?.orderCode) || offer?.status === 'accepted' || extraItems(offer).some((item) => item.orderCode)
export const itemOrderCodes = (offer) => offerItemList(offer).map((item) => item.orderCode).filter(Boolean)
// "Não aprovado": the offer was accepted and this item did not become an OS (it can still be accepted later).
export const itemNotApproved = (offer, item) => offer?.status === 'accepted' && !item?.orderCode
export const pendingOfferItems = (offer) => offerItemList(offer).filter((item) => !item.orderCode)

// ---------- What the client reads in the proposal (2026-12-11, OF-2026-0139): only the title of the offer, its peça/serviço;
// with several items, the title of each one. The descrição is internal ("escopo em anexo", notes for the office and the
// factory) and never goes to a proposal by itself: what the client should read besides the title is typed in the form.
// With a Título da oferta, the Objeto is the title and the items go in the Escopo, one per line.
export const proposalTitle = (offer) => hasOwnTitle(offer) ? sentenceText(offer.title) : offerItemList(offer).map((item) => sentenceText(item.service)).filter(Boolean).join(', ')
// The Escopo the form opens with, one line per item.
export const titleScope = (offer) => isMultiItem(offer)
  ? offerItemList(offer).map((item, index) => `${index + 1}. ${sentenceText(item.service)}`.slice(0, 600))
  : [sentenceText(offer?.service)].filter(Boolean)
// The text of a generated document beside the title: the Escopo of the letters, the Descrição do serviço of the sheets.
export const documentScope = (document) => Array.isArray(document?.scope) ? document.scope.join('\n') : String(document?.description || '')
// Until 2026-12-10 the form came filled with the descrição. Tells the documents generated that way, which still print it;
// the ones generated since then are marked (`descriptionInternal`): whatever they print was the title or was typed there.
// The first item had the descrição of the offer as its own at that time.
const describedScope = (offer) => isMultiItem(offer)
  ? offerItemList(offer).map((item, index) => { const described = item.id === MAIN_ITEM ? offer.itemDescription ?? offer.description : item.description; return `${index + 1}. ${sentenceText(item.service)}${described ? `: ${sentenceLines(described).join(' ')}` : ''}`.slice(0, 600) }).join('\n')
  : String(offer?.description || '')
export function printsDescription(offer, document = offer?.proposal?.document) {
  if (!document || document.descriptionInternal) return false
  const printed = documentScope(document)
  return Boolean(printed.trim()) && sameWorkText(printed, describedScope(offer)) && !sameWorkText(printed, titleScope(offer).join('\n'))
}

// The items of the offer for the proposal: every material and every hour of all of them (the options A to D sum the items).
export function combinedResources(offer) {
  const list = offerItemList(offer)
  if (list.length <= 1) return offer?.resources || { materials: [], laborEntries: [] }
  return {
    ...(offer.resources || {}),
    materials: list.flatMap((item) => item.resources?.materials || []),
    laborEntries: list.flatMap((item) => item.resources?.laborEntries || []),
    stages: [...new Set(list.flatMap((item) => item.resources?.stages || []))],
  }
}

// The fields of a new item typed in the form (Inserir oferta) or in the details (+ Adicionar item). "Sem quantidade
// definida" keeps 1 only as a placeholder, as the first item does. The Descrição do item is optional.
export function itemInput(body) {
  const pending = body?.quantityPending === true
  const service = upperText(String(body?.service ?? '').trim().slice(0, 160)), description = upperText(String(body?.description ?? '').trim().slice(0, 5000)), quantity = pending ? 1 : Number(body?.quantity)
  if (!service || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000000000) return { error: 'Preencha peça/serviço e quantidade de cada item.' }
  if (!validQuantityUnit(body?.quantityUnit)) return { error: quantityUnitMessage }
  return { item: { service, quantity, ...(pending ? { quantityPending: true } : {}), quantityUnit: quantityUnitOf(body?.quantityUnit), description } }
}

// Splits a total (in reais) by weights, in cents, without losing a cent: the last one takes what is left.
export function splitTotal(total, weights) {
  const cents = Math.round((Number(total) || 0) * 100), sum = weights.reduce((acc, value) => acc + (Number(value) > 0 ? Number(value) : 0), 0)
  const parts = weights.map((value) => (sum > 0 ? (Number(value) > 0 ? Number(value) : 0) / sum : 1 / weights.length))
  const shares = parts.map((part) => Math.floor(cents * part))
  shares[shares.length - 1] = cents - shares.slice(0, -1).reduce((acc, value) => acc + value, 0)
  return shares.map((value) => value / 100)
}

// The value of each item in a proposal option: the costs of the item with the margin and the discount of the option (the
// same % for every item). With the document generated, the items share its total: a model B with one line per item gives
// each item the total of its line; otherwise each item gets its part of the total, in the proportion of its value.
export function proposalItemShares(offer, proposal = {}) {
  const list = offerItemList(offer)
  const priced = list.map((item) => { const costs = proposalCosts(item.resources || {}); return { costs, ...proposalPricing({ ...costs, margin: proposal.margin, discount: proposal.discount }) } })
  const lines = proposal.document?.model === 'model-b' && Array.isArray(proposal.document.items) && proposal.document.items.length === list.length ? proposal.document.items : null
  const total = proposal.document || proposal.osValue != null ? osValueOf({ ...proposal, offerItemShare: false }) : priced.reduce((acc, item) => acc + item.osValue, 0)
  // A discount or interest of the document (2026-12-22) is on the whole total: the lines share the final total in their proportion.
  const lineTotals = lines ? lines.map((line) => round2((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0))) : null
  const adjusted = lineTotals && (Number(proposal.document.discountValue) > 0 || Number(proposal.document.interestValue) > 0)
  const values = lineTotals ? (adjusted ? splitTotal(total, lineTotals) : lineTotals) : splitTotal(total, priced.map((item) => item.osValue || item.serviceValue))
  return list.map((item, index) => ({ id: item.id, index, osValue: values[index], serviceValue: priced[index].serviceValue, materials: priced[index].costs.materials, labor: priced[index].costs.labor, machine: hoursText(priced[index].costs.machineHours), serviceTime: hoursText(priced[index].costs.serviceHours), totalTime: hoursText(priced[index].costs.totalHours) }))
}

// The proposal of the OS of one item: the option chosen for the offer, with the value, the costs and the stages of the item.
// The document stays the one sent to the client (its quote number shows on the OS).
export function itemProposal(offer, proposal, id) {
  const { items: _shares, ...rest } = proposal || {}
  const shares = Array.isArray(proposal?.items) && proposal.items.length === itemCount(offer) ? proposal.items : proposalItemShares(offer, proposal)
  const share = shares.find((entry) => entry.id === itemIdOf(id))
  const item = findOfferItem(offer, id)?.item
  if (!share || !item) return rest
  return { ...rest, offerItemShare: true, osValue: share.osValue, serviceValue: share.serviceValue, materials: share.materials, labor: share.labor, profit: round2(share.osValue - share.serviceValue), machine: share.machine, serviceTime: share.serviceTime, totalTime: share.totalTime, stages: item.resources?.stages ?? rest.stages ?? [], kind: item.resources?.kind ?? rest.kind ?? 'service' }
}

// "Oferta OF-2026-0002 · item 1 de 3" below the code of the OS.
export const offerItemText = (order) => order?.offerItem && order.offerItem.count > 1 && order.offerItem.offerCode ? `${order.offerItem.offerCode} · item ${order.offerItem.index + 1} de ${order.offerItem.count}` : ''
