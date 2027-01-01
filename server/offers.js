import { validEntryMode, withEntryMode } from './entryMode.js'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { dataDirectory } from './dataDirectory.js'
import { peek, readStore, mutateStore as changeStore } from './store.js'
import { receiveFile } from './uploads.js'
import express from 'express'
import { exportPdf } from './documentExports.js'
import { renderProposalDocument } from './proposalPdf.js'
import { stageKnown, passagesInOrder, passagesOrderMessage, stageLabel, stageActive, stageContract, serviceDetails, serviceDescriptionText, readStageLayout, validStageLayout, stagePlanProblem, stagePlanPlace, offerServiceChoices, serviceChoicesProblem, serviceChoicesPlace } from './serviceStages.js'
import { checkOrderMaterials } from './orderMaterials.js'
import { clearTable, deliveredTo } from './separations.js'
import { RETURNS } from './stockMovements.js'
import { addNotification, workflowSnapshot, recordWorkflowNotifications } from './notificationEvents.js'
import { assignMaterialRequestCodes } from './materialRequestCodes.js'
import { adminIdentity, seedProposalNoticeDefaults } from './accounts.js'
import { recordOrderEvent, removeFromSiblings } from './orderHistory.js'
import { cleanStageResources, cleanStagePerPiece, cleanStageTimes, pieceTracking } from './pieces.js'
import { migrateSheetLabor, migrateStageLabor, stageLaborEntries } from './stageLabor.js'
import { proposalMargins, PROPOSAL_MARGIN_GAP, declineReasons } from './proposalMath.js'
import { requireAdminOrOperator } from './access.js'
import { documentDigits, documentKind, isClientDocument } from './clientDocument.js'
import { ensureClient, keepOrderClient, registeredClient } from './offerClients.js'
import { materialsStock } from './materialStock.js'
import { maxOfferRequesters } from './offerRequesters.js'
import { purchaseOrderText, receivedPurchaseOrders } from './purchaseOrderNumbers.js'
import { clientRequesters, offerRequesterInput, registerOfferContact, registerOfferRequesters } from './requesters.js'
import { actorOf, recordRegistryChange } from './registryHistory.js'
import { isPreRegisteredClient } from './sitePreRegistration.js'
import { currentServiceLocation, serviceLocationLabel, validServiceLocation } from './serviceLocation.js'
import { formatQuantity, materialUnit, validMaterialUnit, validQuantityFor } from './materialUnits.js'
import { labelEstimate, labelMarked, labelPlaceholderProposal } from './labelQuoteRules.js'
import { quantityLabel, quantityUnitMessage, quantityUnitOf, validQuantityUnit } from './quantityUnits.js'
import { cents, todayBahia } from './payableRules.js'
import { requestDay, retroactiveOrderDay } from './retroactiveEntry.js'
import { acceptedDays, deliveryDay, followTerm, isDay, isTerm, parseTerm, printedTerm, termInvalid, termLabel, termOf, termText, withDeliveryDay } from './executionTerm.js'
import { parseProposalDeadline, proposalDeadlineMessage } from './proposalDeadlineRules.js'
import { createOfferPresence } from './offerPresence.js'
import { REJECTION_TEXT_MAX, justificationNotice, rejectableStatuses, rejectedFrom, rejectedNotice, unrejectedNotice } from './offerRejection.js'
import { contractModelFor, contractOf, contractTitles } from './contractTables.js'
import { etiquetaMaterials, nestleMaterials } from './proposalDefaults.js'
import { sameWorkText, upperText, upperWorkTexts } from './workText.js'
import { discardProposal, quoteFileName, quotesOf, replaceProposal, withoutQuoteDocuments } from './quoteHistory.js'
import { currentQuote } from './quoteStatus.js'
import { keepQuoteAsIs, systemOnlyChoice } from './systemOnlyChange.js'
import { changesItems, quoteDifferences, quoteInputs, rememberBasis } from './quoteData.js'
import { chooseQuote, orderProposal, takeMainQuoteData } from './quoteChoice.js'
import { offerHistory, recordOfferHistory, withoutHistory } from './offerHistory.js'
import { MAX_OFFER_ITEMS, MAIN_ITEM, attachmentItemId, extraItems, hasOwnTitle, findOfferItem, isMultiItem, itemAttachments, itemCount, itemIdOf, itemInput, itemOrderCodes, itemProposal, itemView, offerItemList, offerLocked, pendingOfferItems, hasPendingQuantity, singleItemReason, writeItemDescription, writeOfferItem } from './offerItems.js'
import { ANALYSIS_TEXT_MAX, analysisProblem, endAnalysis, inAnalysis } from './offerAnalysis.js'

// The material lines of a client's price sheet as saved in Modelos de proposta (server/proposalDocuments.js).
const defaultContractMaterials = { nestle: nestleMaterials, etiqueta: etiquetaMaterials }
const contractMaterials = (store, model) => {
  const rows = store.proposalSettings?.tables?.[model]?.materials
  return Array.isArray(rows) ? rows : defaultContractMaterials[model] || []
}
// What changes when an offer moves into or out of a client's price sheet (CNPJ or Número da etiqueta edited): the stages
// and the materials were chosen for the other sheet, so they are cleared to be chosen again.
function clearForContract(item) {
  const resources = item.resources || {}
  const { stageLayout, ...rest } = resources
  item.resources = { ...rest, materials: [], laborEntries: (resources.laborEntries || []).filter((entry) => !entry.stageCode), stages: [], stageTimes: {}, stageResources: {}, ...(resources.stageTimesPerPiece ? { stageTimesPerPiece: {} } : {}) }
}

const filesDirectory = path.join(dataDirectory, 'files')
const router = express.Router()

export { readStore }

// Every change also records the workflow notifications it caused and numbers the new material requests.
export function mutateStore(change, options) {
  return changeStore(async (store) => {
    const notificationsBefore = workflowSnapshot(store)
    const result = await change(store)
    recordWorkflowNotifications(notificationsBefore, store)
    assignMaterialRequestCodes(store)
    return result
  }, options)
}

// A change made to one offer: what it did goes to the history of the offer (server/offerHistory.js), with who did it. Every
// route that changes an offer already created comes through here; `offerId` when it is not the id of the route.
export function changeOffer(request, change, options, offerId = request.params.id) {
  return mutateStore(async (store) => {
    const found = store.offers.find((entry) => entry.id === offerId)
    if (found) rememberBasis(found)
    const before = found ? structuredClone(found) : null, startedAt = new Date().toISOString()
    const result = await change(store)
    const after = before && store.offers.find((entry) => entry.id === offerId)
    if (after) { endAnalysis(after); recordOfferHistory(store, before, after, actorOf(request), startedAt) }
    return result
  }, options)
}

const handleError = (response, error) => {
  // `extra`: what goes with a refusal that asks for a confirmation (the quote that would no longer be valid).
  if (error.status) return response.status(error.status).json({ message: error.message, ...(error.extra || {}) })
  console.error('Falha ao salvar oferta:', error)
  response.status(500).json({ message: 'Não foi possível salvar os dados da oferta.' })
}

const clean = (value, limit = 500) => String(value ?? '').trim().slice(0, limit)
const eraseFiles = (files) => Promise.all((files || []).map((file) => rm(path.join(filesDirectory, file.id), { force: true }).catch(() => {})))
// The Descrição da oferta and the Descrição do item sent by a screen. One of the previous version (a tab not reloaded yet)
// sends as `description` the text of the item it is editing, and only the first item had the one of the offer: the text of
// another item never takes the place of the Descrição da oferta.
const itemTexts = (itemId, { description, itemDescription }) => itemId !== MAIN_ITEM && itemDescription === undefined ? { itemDescription: description } : { description, itemDescription }
// [field, history type, label, gender ending of its words]
const purchaseFields = [['purchaseOrderNumber', 'purchase_order_number', 'Nº do pedido de compra', 'o'], ['entryInvoiceNumber', 'entry_invoice_number', 'Nota de entrada', 'a']]
// The numbers of the client's documents on an OS, with the history of each change: Ver OS and Orçamentos Nestlé.
export function changePurchaseInfo(order, body, byName) {
  for (const [key, type, label, g] of purchaseFields) {
    if (!(key in body)) continue
    // An OS may have more than one purchase order (server/purchaseOrderNumbers.js), all in the same field.
    const several = key === 'purchaseOrderNumber'
    const value = several ? receivedPurchaseOrders(body[key]) : clean(body[key], 80), before = order[key] || ''
    if (value === (several ? purchaseOrderText(before) : before)) continue
    if (value) order[key] = value
    else delete order[key]
    recordOrderEvent(order, type, byName, !value ? `${label} removid${g} (era ${before}).` : before ? `${label} alterad${g} de ${before} para ${value}.` : `${label} informad${g}: ${value}.`)
  }
  return order
}
export const stillCreating = 'Esta oferta ainda está sendo criada: conclua os detalhes e clique em "Fazer proposta".'
// The Prazo de execução (server/executionTerm.js) is optional while the offer is created and analysed, but the proposal PDF is
// only generated with it: the OS comes from the accepted proposal, so every OS has a deadline (services panel, tablet,
// planning, Editar OS).
export const deadlineRequired = 'Informe o prazo de execução antes de gerar o PDF da proposta.'
// "Sem quantidade definida" (TCK-0005): the request arrives and someone goes to the client to count the pieces. The offer
// keeps quantity 1 only as a placeholder (quantityPending), the screens show "A definir", and the quantity is asked before
// the proposal options (PUT /offers/:id/quantity). Nothing that prints or opens an OS goes on without it.
export const quantityRequired = 'Informe a quantidade de peças da oferta antes de gerar a proposta.'
// Retroactive entries (2026-11-25): a manual offer takes the day of the request and the acceptance the day of the OS, both
// typed (today by default) and never after today. Today keeps the real moment, as before; an earlier day is kept at noon
// (UTC) of that day, since the screens show these dates by their UTC day, and the real moment of the entry is kept apart.
export const dayMoment = (day, now = new Date()) => day === todayBahia(now) ? now.toISOString() : `${day}T12:00:00.000Z`
export const afterToday = (day, now = new Date()) => day > todayBahia(now)
const brDay = (day) => day.split('-').reverse().join('/')
export const requestedDayFuture = 'A data da solicitação não pode ser depois de hoje.'
export const deadlineBeforeRequest = 'O prazo solicitado não pode ser antes da data da solicitação.'
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const lockedMessage = (offer) => `Esta oferta já foi aceita${itemOrderCodes(offer).length ? ` (${itemOrderCodes(offer).join(', ')})` : ''}: corrija os dados pela OS, em Editar OS.`
const date = (value) => value ? new Date(value).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : 'Não informado'

function serviceSettings(offer) {
  return { stages: offer.resources?.stages ?? offer.proposal?.stages ?? [], kind: offer.resources?.kind ?? offer.proposal?.kind ?? 'service', strictProcess: serviceDetails(offer.resources).strictProcess }
}

const proposalKeys = ['A', 'B', 'C', 'D']
const within = (value, min, max) => typeof value === 'number' && value >= min && value <= max

// Only what is chosen on the proposal screen is kept: the costs come from the offer and are worked out again on opening.
function proposalDraft(body) {
  const options = proposalKeys.map((key) => (Array.isArray(body?.options) ? body.options : []).find((option) => option?.key === key))
  // The discount is in R$ since 2026-12-22 (`discountValue`); `discount` keeps the % it is of the value before it.
  if (!proposalKeys.includes(body?.selectedKey) || options.some((option) => !option || !within(option.margin, 0, 1000) || !within(option.discount, 0, 100) || option.discountValue != null && !within(option.discountValue, 0, 1e9) || typeof option.deadline !== 'string')) return null
  return { selectedKey: body.selectedKey, options: options.map(({ key, margin, discount, discountValue, deadline }) => ({ key, margin, discount, ...(discountValue != null ? { discountValue: Math.round(discountValue * 100) / 100 } : {}), deadline: clean(deadline, 40) })) }
}

export function nextCode(prefix, rows) {
  const year = new Date().getFullYear()
  const start = `${prefix}-${year}-`
  const maximum = rows.reduce((max, row) => row.code?.startsWith(start) ? Math.max(max, Number(row.code.slice(start.length)) || 0) : max, 0)
  return `${start}${String(maximum + 1).padStart(4, '0')}`
}

// What the customer pays: the OS value when the proposal has one; older proposals kept the price in the service value.
// The service value of a proposal with an OS value is the internal cost and never goes to the customer.
const chargedValue = (proposal) => Number(proposal.osValue ?? proposal.serviceValue ?? 0)

// The proposal goes to the customer: internal cost and profit information never appears in it (margin, gross profit,
// material and labor costs, unit prices). Materials and labor are listed only by name and quantity. The descrição of the offer
// is internal too (2026-12-11, server/offerItems.js): the customer reads the peça/serviço.
export function proposalSections(offer, proposal, resources) {
  const facts = (name, entries) => ({ name, records: true, singleRecord: true, columns: entries.map(([label]) => label), rows: [entries.map(([, value]) => value)] })
  const sections = [
    facts('Dados da solicitação', [['Serviço', offer.service], ['Cliente', offer.company], [documentKind(offer.cnpj), offer.cnpj], ['Número da etiqueta', offer.labelNumber], ['Quantidade', quantityUnitOf(offer.quantityUnit) === 'un' ? offer.quantity : quantityLabel(offer.quantity, offer.quantityUnit)], [termLabel(offer.deadline), termText(offer.deadline) || 'Não informado']]),
    { name: 'Materiais necessários', columns: ['Material', 'Especificação', 'Quantidade', 'Unidade'], rows: (resources.materials || []).map((item) => [item.name, item.detail, Number(item.quantity), materialUnit(item.unit)]) },
    { name: 'Mão de obra', columns: ['Recurso', 'Horas previstas'], rows: (resources.laborEntries || []).map((item) => [item.resource, Number(item.hours)]) },
    facts('Condições da proposta', [['Opção', `${proposal.key} · ${proposal.title || `Opção ${proposal.key}`}`], ['Prazo de entrega', printedTerm(proposal.deadline)], ['Valor do serviço', chargedValue(proposal)], ['Desconto (%)', Number(proposal.discount || 0)], ['Tempo de máquina', proposal.machine], ['Tempo de serviço', proposal.serviceTime]]),
    facts('Processo de fabricação', [['Etapas', (proposal.stages || []).map(stageLabel).join(' > ') || 'A definir'], ['Processo', serviceDetails(resources).strictProcess ? 'Sequência obrigatória' : 'Etapas livres'], ['Tipo', proposal.kind === 'product' ? 'Produto' : 'Serviço'], ['Fabricado a partir de', resources.manufacturedFrom === 'sample' ? 'Amostra' : resources.manufacturedFrom === 'drawing' ? 'Desenho' : 'Não informado'], ['Têmpera', resources.tempering === true ? 'Sim' : resources.tempering === false ? 'Não' : 'Não informada'], ...(resources.stages?.includes('painting') ? [['Cor/Tipo', resources.paintColor || 'Não informado']] : [])]),
  ]
  if (offer.attachments?.length) sections.push({ name: 'Documentos vinculados', columns: ['Arquivo'], rows: offer.attachments.map((item) => [item.name]) })
  return sections
}

function createPdf(offer, proposal, resources, layout, generatedAt = new Date().toISOString()) {
  const sections = proposalSections(offer, proposal, resources)
  return exportPdf({ title: `Proposta ${offer.code}`, eyebrow: 'Proposta comercial', highlight: true, generatedAt, summary: [['Valor do serviço', money(chargedValue(proposal))], ['Prazo de entrega', printedTerm(proposal.deadline)], ['Cliente', offer.company]], notes: [], sections }, { layout, orientation: 'portrait' })
}

router.get('/offers', async (_request, response) => {
  try { response.json({ items: peek(await readStore(), 'offers').map((offer) => withoutHistory(withoutQuoteDocuments(offer))) }) } catch (error) { handleError(response, error) }
})

router.get('/orders', async (_request, response) => {
  try { response.json({ items: (await readStore()).orders }) } catch (error) { handleError(response, error) }
})

router.post('/offers', async (request, response) => {
  const { cnpj, company, service, quantity, description, labelNumber, buyer } = request.body ?? {}
  // "Deixar oferta em aberto e notificar": someone registers it and the people in charge take it over later.
  const open = request.body?.open === true
  // The Prazo de execução, in days, may be left for later; it is asked when the proposal PDF is generated. A screen of the
  // previous version still sends a date.
  const deadline = parseTerm(request.body?.deadline)
  const quantityPending = request.body?.quantityPending === true
  // "Tratar como OS de etiqueta": only without a label number (a number already makes it an etiqueta).
  const labelWithoutNumber = request.body?.labelWithoutNumber === true && !clean(labelNumber, 80)
  if (!isClientDocument(cnpj) || !clean(company) || !clean(service) || (!quantityPending && (!Number.isInteger(Number(quantity)) || Number(quantity) < 1)) || !clean(description)) {
    return response.status(400).json({ message: 'Preencha CNPJ (14 dígitos) ou CPF (11), empresa, peça/serviço, quantidade e descrição.' })
  }
  if (deadline === null) return response.status(400).json({ message: termInvalid })
  // "Data da solicitação": today by default, an earlier day for a retroactive entry. Not sent (older screen), it is now.
  const requestedDay = String(request.body?.requestedAt ?? '').trim()
  if (requestedDay && !isDay(requestedDay)) return response.status(400).json({ message: 'Data da solicitação inválida: escolha uma data.' })
  if (requestedDay && afterToday(requestedDay)) return response.status(400).json({ message: requestedDayFuture })
  if (requestedDay && isDay(deadline) && deadline < requestedDay) return response.status(400).json({ message: deadlineBeforeRequest })
  // Unidades, pares ou conjuntos (TCK-0009); not sent, it is unidades.
  if (!validQuantityUnit(request.body?.quantityUnit)) return response.status(400).json({ message: quantityUnitMessage })
  // Prazo para enviar a proposta (TCK-0012): an optional day, not before the Data da solicitação.
  const proposalDeadline = parseProposalDeadline(request.body?.proposalDeadline, requestedDay || todayBahia())
  if (Number.isNaN(proposalDeadline)) return response.status(400).json({ message: proposalDeadlineMessage })
  // Os outros itens da cotação (2026-12-05, server/offerItems.js); a oferta é o item 1. Not sent (one item), as before.
  const extraInput = Array.isArray(request.body?.items) ? request.body.items : []
  const extra = []
  if (extraInput.length) {
    if (extraInput.length > MAX_OFFER_ITEMS - 1) return response.status(400).json({ message: `A oferta aceita no máximo ${MAX_OFFER_ITEMS} itens.` })
    const single = singleItemReason({ cnpj, labelNumber, labelWithoutNumber })
    if (single) return response.status(400).json({ message: single })
    for (const entry of extraInput) {
      const { item, error } = itemInput(entry)
      if (error) return response.status(400).json({ message: error })
      extra.push({ id: randomUUID(), ...item, resources: { materials: [], laborEntries: [] }, orderCode: null })
    }
  }
  // "Descrição da oferta" (`description`) is of the whole offer; the item 1 may have its own, as the others have.
  const itemDescription = upperText(clean(request.body?.itemDescription, 5000))
  // Título da oferta (2026-12-16, server/offerItems.js): the form asks for it. A screen of the previous version (a tab not
  // reloaded yet) and the offers of the site do not send it: the first item goes on being the title, as before.
  const title = upperText(clean(request.body?.title, 160)).replace(/\s+/g, ' ')
  try {
    // Up to 5 requesters; each new one is registered in the client like a single one was.
    const requesterNames = offerRequesterInput(request.body)
    // Everything typed is valid: a client that is not registered yet is registered with the offer.
    const { client: offerClient, created: clientCreated } = await ensureClient(request.offerAccounts, { cnpj, company }, actorOf(request))
    let requestersCreated = 0, buyerCreated = false
    const offer = await mutateStore((store) => {
      const requesters = registerOfferRequesters(store, offerClient, requesterNames, actorOf(request))
      const buyerLink = registerOfferContact(store, 'buyers', offerClient, buyer, actorOf(request))
      requestersCreated = requesters.created
      buyerCreated = buyerLink.created
      // A manual offer starts as "Criando oferta": only "Fazer proposta" in its details (POST /offers/:id/finish) puts it
      // in analysis. The person who is creating it (editingBy) and since when are shown on the list.
      const at = new Date().toISOString(), author = { id: request.adminId ?? null, name: request.adminName || 'Administrador' }
      const item = { id: randomUUID(), code: nextCode('OF', [...store.offers, ...(store.discardedOffers || [])]), createdAt: at, createdBy: author.id, createdByName: author.name, ...(open ? { openForTeam: true } : { editingBy: { ...author, at, active: true, lastActiveAt: at } }), cnpj: clean(cnpj, 18), company: clean(company, 160), ...requesters.fields, buyer: buyerLink.name, buyerId: buyerLink.id, deadline, ...(title ? { title } : {}), service: upperText(clean(service, 160)), quantity: quantityPending ? 1 : Number(quantity), ...(quantityPending ? { quantityPending: true } : {}), quantityUnit: quantityUnitOf(request.body?.quantityUnit), description: upperText(clean(description, 5000)), ...(itemDescription ? { itemDescription } : {}), labelNumber: clean(labelNumber, 80), ...(labelWithoutNumber ? { labelWithoutNumber: true } : {}), contract: contractModelFor({ cnpj, labelNumber, labelWithoutNumber }), requestedAt: requestedDay ? dayMoment(requestedDay, new Date(at)) : at, ...(proposalDeadline ? { proposalDeadline, proposalDeadlineSetAt: at } : {}), origin: 'Inserida Manualmente', status: 'creating', attachments: [], resources: { materials: [], laborEntries: [] }, proposal: null, orderCode: null, ...(extra.length ? { extraItems: extra } : {}), history: [] }
      store.offers.unshift(item)
      // An open offer has nobody creating it: it waits on the list, like the offers of the site, and the others are told.
      if (open) addNotification(store, { type: 'open-offer', offerId: item.id, authorId: author.id, title: 'Nova oferta em aberto', description: `${item.code} · ${item.company} · inserida por ${author.name}` })
      return item
    })
    response.status(201).json({ item: offer, clientCreated, requesterCreated: requestersCreated > 0, requestersCreated, buyerCreated })
  } catch (error) { handleError(response, error) }
})

router.put('/offers/:id/resources', async (request, response) => {
  const resources = request.body ?? {}
  if (!Array.isArray(resources.materials) || (resources.laborEntries !== undefined && !Array.isArray(resources.laborEntries))) return response.status(400).json({ message: 'Recursos inválidos.' })
  // Each material is counted in kilos or in units; units are whole numbers.
  if (resources.materials.some((material) => material?.unit != null && !validMaterialUnit(material.unit))) return response.status(400).json({ message: 'Escolha a unidade de cada material: quilo, metro, unidade ou conjunto.' })
  if (resources.entryMode !== undefined && !validEntryMode(resources.entryMode)) return response.status(400).json({ message: 'Forma de lançamento inválida.' })
  // Per piece, a unit can be a fraction (a bar that makes 4 pieces): the total is rounded up.
  if (resources.materials.some((material) => material?.quantityPerPiece != null ? !(Number(material.quantityPerPiece) > 0) : !validQuantityFor(material?.quantity, material?.unit))) return response.status(400).json({ message: 'Material contado por unidade aceita só quantidades inteiras.' })
  if (resources.stages !== undefined && (!Array.isArray(resources.stages) || resources.stages.some((stage) => typeof stage !== 'string' || !stageKnown(stage)))) return response.status(400).json({ message: 'Etapas inválidas.' })
  // The same stage again later in the order (server/serviceStages.js) comes after its previous passage.
  if (resources.stages !== undefined && !passagesInOrder([...new Set(resources.stages)])) return response.status(400).json({ message: passagesOrderMessage })
  if (resources.stageLayout !== undefined && !validStageLayout(resources.stageLayout)) return response.status(400).json({ message: 'Ordem dos grupos ou subetapas inválida.' })
  if (resources.kind != null && !['service', 'product'].includes(resources.kind)) return response.status(400).json({ message: 'Tipo inválido.' })
  if (resources.manufacturedFrom != null && !['sample', 'drawing'].includes(resources.manufacturedFrom)) return response.status(400).json({ message: 'Origem de fabricação inválida.' })
  if (resources.tempering != null && typeof resources.tempering !== 'boolean') return response.status(400).json({ message: 'Têmpera inválida.' })
  if (resources.urgency != null && !['normal', 'emergency'].includes(resources.urgency)) return response.status(400).json({ message: 'Tipo de proposta inválido.' })
  if (resources.serviceLocation != null && !validServiceLocation(resources.serviceLocation)) return response.status(400).json({ message: 'Tipo de serviço inválido: escolha interno ou externo.' })
  if (resources.strictProcess !== undefined && typeof resources.strictProcess !== 'boolean') return response.status(400).json({ message: 'Informe se o processo segue uma sequência obrigatória.' })
  if (['paintColor', 'serviceDescription'].some((field) => resources[field] != null && typeof resources[field] !== 'string')) return response.status(400).json({ message: 'Descrição inválida.' })
  if (['description', 'itemDescription'].some((field) => resources[field] !== undefined && typeof resources[field] !== 'string')) return response.status(400).json({ message: 'Descrição inválida.' })
  // Each item of an offer with several (server/offerItems.js) has its own resources: `?item=` says which; none, the first.
  const itemId = itemIdOf(request.query.item)
  try {
    const offer = await changeOffer(request, (store) => {
      const offerRecord = store.offers.find((entry) => entry.id === request.params.id)
      if (!offerRecord || offerLocked(offerRecord) || offerRecord.status === 'rejected') return null
      if (!findOfferItem(offerRecord, itemId)) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
      // `item` is the offer seen as the item being edited (the offer itself for the first one).
      const item = itemView(offerRecord, itemId)
      const settings = serviceSettings(item)
      // The details screen edits the same description typed when the offer was created. A separate text of an older offer
      // (or of a caller that still sends it) joins the end of the description.
      const currentDescription = serviceDescriptionText(item.description, item.resources?.serviceDescription)
      // In capitals, as the offer keeps it (server/workText.js).
      const texts = itemTexts(itemId, resources)
      const description = upperText(clean(texts.description ?? serviceDescriptionText(item.description, itemId === MAIN_ITEM ? resources.serviceDescription ?? item.resources?.serviceDescription : ''), 5000))
      if (!description && currentDescription) throw Object.assign(new Error('Preencha a descrição da oferta.'), { status: 400 })
      const sized = withEntryMode({ ...resources, entryMode: resources.entryMode ?? item.resources?.entryMode, stageTimesPerPiece: resources.stageTimesPerPiece ?? item.resources?.stageTimesPerPiece, stageTimes: resources.stageTimes ?? item.resources?.stageTimes }, item.quantity)
      // The material requests of the offer are named by the offer and the material (server/materialRequests.js): the same
      // material id in two items (filled from the same history) gets a new one.
      const otherIds = new Set(offerItemList(offerRecord).filter((entry) => entry.id !== itemId).flatMap((entry) => (entry.resources?.materials || []).map((material) => material.id)))
      if (otherIds.size) sized.materials = sized.materials.map((material) => otherIds.has(material.id) ? { ...material, id: randomUUID() } : material)
      const materials = sized.materials.map((material) => {
        const previous = item.resources?.materials?.find((entry) => entry.id === material.id)
        const { requestedBy, requestedByName, requestedAt, requestedQuantity, requestRejection, requestReceipt, requestReceipts, ...fields } = material
        return { ...fields, requestedAt: previous?.requestedAt || (previous ? item.requestedAt : new Date().toISOString()), requestedBy: previous?.requestedBy ?? (previous ? null : request.adminId ?? null), requestedByName: previous?.requestedByName ?? (previous ? null : request.adminName || null), requestedQuantity: previous?.requestedQuantity ?? Number(material.purchaseQuantity ?? material.quantity), ...(previous?.requestRejection ? { requestRejection: previous.requestRejection } : {}), ...(previous?.requestReceipt ? { requestReceipt: previous.requestReceipt, requestReceipts: previous.requestReceipts } : {}) }
      })
      // A deactivated stage stays where it was checked, but cannot be checked again.
      const reactivated = (resources.stages || []).filter((code) => !settings.stages.includes(code) && !stageActive(code))
      if (reactivated.length) throw Object.assign(new Error(`A etapa ${reactivated.map(stageLabel).join(', ')} está desativada em Etapas: não pode ser marcada.`), { status: 400 })
      // Nestlé and etiqueta of the Belgo (server/contractTables.js): only the lines of the sheet. Any other offer never
      // takes them. What was already checked or added stays (an older offer keeps its stages and materials).
      const contract = contractOf(item)
      const foreign = (resources.stages || []).filter((code) => !settings.stages.includes(code) && (stageContract(code) || null) !== contract)
      if (foreign.length) throw Object.assign(new Error(contract ? `Esta oferta usa a planilha ${contractTitles[contract]}: escolha as etapas da planilha.` : `A etapa ${foreign.map(stageLabel).join(', ')} é da planilha de um cliente: só vale para ofertas da Nestlé ou etiquetas da Belgo.`), { status: 400 })
      if (contract) {
        const sheet = contractMaterials(store, contract)
        const outside = materials.filter((material) => (material.contractRow != null || !item.resources?.materials?.some((entry) => entry.id === material.id)) && !sheet.some((row) => row.id === material.contractRow))
        if (outside.length) throw Object.assign(new Error(`Esta oferta usa a planilha ${contractTitles[contract]}: escolha os materiais na lista da planilha.`), { status: 400 })
      }
      // Not chosen yet stays so (null); a screen that still does not have the choice never takes it away.
      const choices = offerServiceChoices(item)
      for (const key of Object.keys(choices)) choices[key] = resources[key] ?? choices[key]
      const nextResources = { materials, laborEntries: [], stages: [...new Set(resources.stages ?? settings.stages)], stageLayout: readStageLayout({ stages: resources.stages ?? settings.stages, stageLayout: resources.stageLayout ?? item.resources?.stageLayout }, contract), ...serviceDetails({ ...item.resources, ...resources }), ...choices, paintColor: clean(resources.paintColor ?? item.resources?.paintColor, 160), serviceDescription: '' }
      nextResources.stageTimes = cleanStageTimes(sized.stageTimes, nextResources.stages)
      if (sized.entryMode) nextResources.entryMode = sized.entryMode
      if (sized.entryMode === 'piece') nextResources.stageTimesPerPiece = cleanStagePerPiece(sized.stageTimesPerPiece, nextResources.stages)
      nextResources.stageResources = cleanStageResources(resources.stageResources ?? item.resources?.stageResources, nextResources.stages, { machines: store.machines, laborServices: store.laborServices })
      // Labor is not typed: it comes from the time and the machine or service of each stage. An older hand-typed row stays
      // while the screen still sends it (it can only be removed).
      const sent = new Set((resources.laborEntries || []).map((entry) => entry?.id))
      nextResources.laborEntries = stageLaborEntries(nextResources, store, (item.resources?.laborEntries || []).filter((entry) => !entry.stageCode && sent.has(entry.id)))
      // A quote already generated is only touched by what makes its price (quoteInputs): the materials, the stages with their
      // time and machine or service. Everything else is saved and keeps it. The change itself is confirmed on the screen.
      // An offer still being created stays so: only "Fazer proposta" finishes it.
      if (offerRecord.status !== 'creating' && quoteInputs(item.resources, settings.stages) !== quoteInputs(nextResources, nextResources.stages)) discardProposal(offerRecord, { confirmed: request.query.discardQuote, byName: request.adminName })
      offerRecord.description = description
      writeOfferItem(offerRecord, itemId, { ...(texts.itemDescription === undefined ? {} : { itemDescription: upperText(clean(texts.itemDescription, 5000)) }), resources: nextResources })
      return offerRecord
    })
    if (!offer) return response.status(404).json({ message: 'Oferta não encontrada, já aceita ou recusada.' })
    response.json({ item: itemId === MAIN_ITEM ? offer : itemView(offer, itemId) })
  } catch (error) { handleError(response, error) }
})

router.post('/offers/:id/attachments', async (request, response) => {
  const filename = clean(request.query.name, 180)
  if (!filename) return response.status(400).json({ message: 'Selecione um arquivo válido.' })
  // `?item=`: the file is of that item (server/offerItems.js); none, of the whole offer.
  const itemId = clean(request.query.item, 80) || null
  try {
    const existing = (await readStore()).offers.find((entry) => entry.id === request.params.id)
    if (!existing || existing.status === 'rejected') return response.status(404).json({ message: 'Oferta não encontrada ou recusada.' })
    if (itemId && !findOfferItem(existing, itemId)) return response.status(404).json({ message: 'Item da oferta não encontrado.' })
    // The file is written before the record; if the record is not saved, the file does not stay on the disk alone.
    const id = randomUUID()
    const received = await receiveFile(request, filesDirectory, id)
    if (!received) return response.status(400).json({ message: 'Selecione um arquivo válido.' })
    const attachment = { id, name: path.basename(filename), size: received.size, contentType: clean(request.query.type, 100) || 'application/octet-stream', ...(itemId ? { itemId } : {}) }
    const { discard } = received
    const offer = await changeOffer(request, (store) => {
      const item = store.offers.find((entry) => entry.id === request.params.id)
      if (!item || item.status === 'rejected') return null
      if (itemId && !findOfferItem(item, itemId)) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
      // A file added to the offer does not change the quote (until 2026-12-12 it erased it, sent or not).
      item.attachments.push(attachment)
      // An offer with several items has one OS per approved item: a file of the whole offer reaches all of them; one of an item,
      // only the OS of that item.
      for (const order of store.orders.filter((entry) => entry.offerId === item.id)) {
        const files = order.offerItem ? itemAttachments(item, order.offerItem.id) : [...item.attachments]
        if (!files.includes(attachment)) continue
        order.attachments = files
        recordOrderEvent(order, 'attachment_added', request.adminName, `Anexo da OS incluído: ${attachment.name}`)
        order.updatedAt = new Date().toISOString()
        item.updatedAt = order.updatedAt
      }
      return item
    }).catch(async (error) => { await discard(); throw error })
    if (!offer) { await discard(); return response.status(404).json({ message: 'Oferta não encontrada.' }) }
    response.status(201).json({ item: offer })
  } catch (error) { handleError(response, error) }
})

router.get('/offers/:id/attachments/:attachmentId', async (request, response) => {
  try {
    const offer = (await readStore()).offers.find((item) => item.id === request.params.id)
    const attachment = offer?.attachments.find((item) => item.id === request.params.attachmentId)
    if (!attachment) return response.status(404).json({ message: 'Anexo não encontrado.' })
    response.download(path.join(filesDirectory, attachment.id), attachment.name)
  } catch (error) { handleError(response, error) }
})

router.post('/offers/:id/proposal', async (request, response) => {
  const proposal = request.body?.proposal
  const layout = request.body?.layout
  if (!proposal || !['classic', 'executive', 'compact'].includes(layout)) return response.status(400).json({ message: 'Selecione uma proposta e um modelo.' })
  try {
    const offer = (await readStore()).offers.find((item) => item.id === request.params.id)
    if (!offer || offerLocked(offer) || offer.status === 'rejected') return response.status(404).json({ message: 'Oferta não encontrada, já aceita ou recusada.' })
    if (offer.status === 'creating') return response.status(409).json({ message: stillCreating })
    // The older generic layouts know one piece: an offer with several items uses the proposal models (A, B).
    if (isMultiItem(offer)) return response.status(409).json({ message: 'Oferta com vários itens: gere a proposta pelos modelos de proposta.' })
    if (offer.quantityPending) return response.status(409).json({ message: quantityRequired })
    if (!isTerm(offer.deadline)) return response.status(400).json({ message: deadlineRequired })
    const settings = serviceSettings(offer)
    if (!settings.stages.length) return response.status(400).json({ message: 'Defina as etapas nos detalhes da oferta antes de gerar a proposta.' })
    const problem = stagePlanProblem(settings.stages, offer.resources)
    if (problem) return response.status(400).json({ message: `${problem} ${stagePlanPlace}` })
    const choice = serviceChoicesProblem(offer.resources)
    if (choice) return response.status(400).json({ message: `${choice} ${serviceChoicesPlace}` })
    const selectedProposal = { ...proposal, ...settings }
    // The PDF is built on every download; generating it once here makes a problem with the data show up now.
    await createPdf(offer, selectedProposal, offer.resources, layout)
    const updated = await changeOffer(request, (store) => {
      const item = store.offers.find((entry) => entry.id === request.params.id)
      if (!item || offerLocked(item) || ['rejected', 'creating'].includes(item.status) || item.description !== offer.description || JSON.stringify(item.resources) !== JSON.stringify(offer.resources)) return null
      replaceProposal(item, { ...selectedProposal, layout, generatedAt: new Date().toISOString() }, request.adminName)
      item.status = 'proposed'
      return item
    })
    if (!updated) return response.status(404).json({ message: 'Oferta não encontrada ou já aceita.' })
    response.json({ item: updated })
  } catch (error) { handleError(response, error) }
})

// The four options and the one chosen stay as they were left, so another person can finish the quote; every save notifies
// the other administrative accounts (the author already knows).
router.put('/offers/:id/proposal-draft', async (request, response) => {
  const draft = proposalDraft(request.body)
  if (!draft) return response.status(400).json({ message: 'Proposta inválida: confira a opção escolhida, o % de lucro bruto, o desconto e o prazo.' })
  try {
    const offer = await changeOffer(request, (store) => {
      const item = store.offers.find((entry) => entry.id === request.params.id)
      if (!item || offerLocked(item) || item.status === 'rejected') return null
      if (item.status === 'creating') throw Object.assign(new Error(stillCreating), { status: 409 })
      item.proposalDraft ={ ...draft, savedAt: new Date().toISOString(), savedBy: request.adminId ?? null, savedByName: request.adminName || 'Administrador' }
      addNotification(store, { type: 'proposal-saved', at: item.proposalDraft.savedAt, authorId: item.proposalDraft.savedBy, offerId: item.id, title: 'Proposta salva', description: `${item.code} · ${item.service} · Proposta ${draft.selectedKey}`, employeeName: item.proposalDraft.savedByName })
      return item
    })
    if (!offer) return response.status(404).json({ message: 'Oferta não encontrada, já aceita ou recusada.' })
    response.json({ item: offer })
  } catch (error) { handleError(response, error) }
})

// Always built from the saved proposal: editing the resources discards the proposal, so it matches the current offer,
// and files stored by earlier versions are never sent. Also the attachment of the proposal e-mail (proposalEmails.js).
// Proposals made with the commercial models (A, B, Nestlé, Etiqueta) keep their own document; older ones use the generic layout.
export async function proposalPdfFile(offer) {
  const document = offer.proposal.document
  const content = document ? await renderProposalDocument(document) : await createPdf(offer, offer.proposal, offer.resources, offer.proposal.layout || 'classic', offer.proposal.generatedAt)
  return { name: quoteFileName(document, offer), content }
}

router.get('/offers/:id/proposal.pdf', async (request, response) => {
  try {
    const offer = (await readStore()).offers.find((item) => item.id === request.params.id)
    if (!offer?.proposal) return response.status(404).json({ message: 'Proposta não encontrada.' })
    const { name, content } = await proposalPdfFile(offer)
    response.type('pdf').attachment(name).send(content)
  } catch (error) { handleError(response, error) }
})

// "Deixar oferta em aberto e notificar" comes checked for the CPFs listed in OPEN_OFFER_DEFAULT_CPFS (comma separated).
export const openOfferDefault = (cpf, env = process.env) => {
  const own = documentDigits(cpf)
  return own.length === 11 && String(env.OPEN_OFFER_DEFAULT_CPFS || '').split(',').map((item) => documentDigits(item)).includes(own)
}

export default function createOffersRouter(pool, requireAdmin, accounts) {
  migrateStageLabor().then(migrateSheetLabor).catch((error) => console.error('Falha ao montar a mão de obra das etapas nas ofertas abertas:', error.message))
  // Peça/serviço and descrição in capitals (2026-11-30): the rows saved before are rewritten once. The store already reads
  // them in capitals, so this write only puts the database in line with what every screen sees.
  changeStore((store) => upperWorkTexts(store)).catch((error) => console.error('Falha ao passar peça/serviço e descrição para maiúsculas:', error.message))
  const configured = express.Router()
  configured.use((request, _response, next) => {
    const actor = adminIdentity(request)
    if (actor) { request.adminId = actor.id; request.adminName = actor.name }
    next()
  })
  // "Criando oferta" in real time: the details of the offer being created send a beat; without beats it is "Em aberto".
  const presence = createOfferPresence({ readStore, mutateStore, log: (error) => console.error('Falha ao atualizar quem está criando a oferta:', error.message) })
  const presenceTimer = setInterval(() => presence.sweep().catch((error) => console.error('Falha ao conferir quem está criando ofertas:', error.message)), 15000)
  presenceTimer.unref?.()
  configured.post('/presence/offers/:id', requireAdmin, async (request, response) => {
    try {
      const done = request.body?.leaving === true ? await presence.leave(request.params.id, request.adminId) : await presence.beat(request.params.id, request.adminId)
      response.json({ ok: Boolean(done) })
    } catch (error) { handleError(response, error) }
  })
  // Offers are created and handled only in the administrative portal (there is no public entry of offers). The files of
  // an OS are also opened by the operator account; everything else, including the lists and the proposal PDF, needs an
  // administrator.
  configured.get(['/offers', '/orders', '/offers/:id/proposal.pdf'], requireAdmin)
  configured.post(['/offers', '/offers/:id/attachments', '/offers/:id/proposal'], requireAdmin)
  // Where the client of a new offer (same CPF/CNPJ) is registered; the offer's requesters join it.
  configured.post('/offers', (request, _response, next) => { request.offerAccounts = accounts; next() })
  // Whether "Deixar oferta em aberto e notificar" comes checked for this account: the CPFs are in OPEN_OFFER_DEFAULT_CPFS
  // (server environment, outside the public repository); the browser only gets the answer.
  configured.get('/offers/open-default', requireAdmin, async (request, response) => {
    try {
      const account = accounts && request.adminId != null ? await accounts.account(request.adminId) : null
      response.set('Cache-Control', 'no-store').json({ checked: openOfferDefault(account?.cpf) })
    } catch (error) { handleError(response, error) }
  })
  // "Ver oferta": everything that happened to the offer (server/offerHistory.js) and its quotes.
  configured.get('/offers/:id/history', requireAdmin, async (request, response) => {
    try {
      const store = await readStore(), offer = store.offers.find((item) => item.id === request.params.id)
      if (!offer) return response.status(404).json({ message: 'Oferta não encontrada.' })
      response.set('Cache-Control', 'no-store').json({ ...offerHistory(store, offer), quotes: quotesOf(store, offer).items.length })
    } catch (error) { handleError(response, error) }
  })
  configured.put(['/offers/:id/resources', '/offers/:id/proposal-draft'], requireAdmin)
  // Per piece, the totals of the materials and the stage times follow the quantity (and so does what is left to buy).
  const resizePerPiece = (store, item, quantity, inventory) => {
    if (item.resources?.entryMode !== 'piece') return
    const sized = withEntryMode(item.resources, quantity)
    const stages = item.resources.stages || []
    const resources = { ...item.resources, materials: inventory ? materialsStock(sized.materials || [], inventory) : sized.materials || [], stageTimes: cleanStageTimes(sized.stageTimes, stages), stageTimesPerPiece: sized.stageTimesPerPiece }
    resources.laborEntries = stageLaborEntries(resources, store, (item.resources.laborEntries || []).filter((entry) => !entry.stageCode))
    item.resources = resources
  }
  const stockOf = async (offer) => (pool && offer?.resources?.entryMode === 'piece' && offer.resources.materials?.length ? (await pool.query('SELECT id, name, unit, quantity_kg AS quantity FROM inventory_materials'))[0] : null)
  // Informações do serviço of an offer not yet accepted: client (CPF/CNPJ and name), requester, buyer, piece, request date,
  // requested deadline, quantity and label. Everything but the request date and the descrição goes printed on the proposal, so changing it
  // discards a generated proposal, as a change of resources does; the saved options (proposalDraft) stay and the proposal
  // is generated again with the right data. Since 2026-12-14 a correction that does not touch the price may stay only in the
  // system (`?keepQuote=`, "Mudar só no sistema"): the quote goes on valid as the client has it (server/systemOnlyChange.js).
  // Launched per piece, materials and stage times follow the new quantity. An accepted offer is corrected in its OS (Editar
  // OS), which keeps the history of the order.
  configured.put('/offers/:id', requireAdmin, async (request, response) => {
    const body = request.body ?? {}
    // An offer with several items (server/offerItems.js): `?item=` says whose peça/serviço, quantity, measure and Descrição do
    // item these are; the rest is of the whole offer. None, the first item (the offer itself), as before.
    const itemId = itemIdOf(request.query.item)
    const fields = { cnpj: clean(body.cnpj, 18), company: clean(body.company, 160), service: upperText(clean(body.service, 160)), labelNumber: clean(body.labelNumber, 80), deadline: parseTerm(body.deadline), quantity: Number(body.quantity) }
    // Título da oferta: a screen of the previous version does not send it and keeps it. Once the offer has one, it cannot be
    // left empty; an offer from before it may get one here.
    if (body.title !== undefined && typeof body.title !== 'string') return response.status(400).json({ message: 'Título da oferta inválido.' })
    const title = body.title === undefined ? undefined : upperText(clean(body.title, 160)).replace(/\s+/g, ' ')
    // "Sem quantidade definida" kept (or chosen now): the placeholder quantity stays as it is.
    const quantityPending = body.quantityPending === true
    const requestedDay = String(body.requestedAt || '')
    if (!isClientDocument(fields.cnpj) || !fields.company || !fields.service || !isDay(requestedDay) || (!quantityPending && (!Number.isInteger(fields.quantity) || fields.quantity < 1 || fields.quantity > 1000000000))) {
      return response.status(400).json({ message: 'Preencha CNPJ (14 dígitos) ou CPF (11), empresa, peça/serviço, data da solicitação e quantidade.' })
    }
    if (fields.deadline === null) return response.status(400).json({ message: termInvalid })
    if (!validQuantityUnit(body.quantityUnit)) return response.status(400).json({ message: quantityUnitMessage })
    // Descrição da oferta and Descrição do item: also corrected here, beside the peça/serviço. A screen of the previous version
    // does not send them and keeps them.
    if (['description', 'itemDescription'].some((field) => body[field] !== undefined && typeof body[field] !== 'string')) return response.status(400).json({ message: 'Descrição inválida.' })
    const texts = itemTexts(itemId, body)
    const description = texts.description === undefined ? undefined : upperText(clean(texts.description, 5000))
    // Prazo para enviar a proposta: a screen of the previous version does not send it and keeps it; empty removes it.
    const proposalDeadline = body.proposalDeadline === undefined ? undefined : parseProposalDeadline(body.proposalDeadline)
    if (Number.isNaN(proposalDeadline)) return response.status(400).json({ message: proposalDeadlineMessage })
    try {
      const requesterNames = offerRequesterInput(body)
      const document = documentDigits(fields.cnpj)
      // Per piece, the totals of the materials change with the quantity and so does what is left to buy.
      const stored = (await readStore()).offers.find((entry) => entry.id === request.params.id)
      // Another client, not registered yet, is registered as in a new offer; an offer that cannot be edited registers nothing.
      const editable = stored && !stored.orderCode && !offerLocked(stored) && stored.status !== 'rejected'
      const { client } = editable ? await ensureClient(accounts, fields, actorOf(request)) : { client: null }
      const current = stored && findOfferItem(stored, itemId) ? itemView(stored, itemId) : stored
      if (quantityPending) fields.quantity = Number(current?.quantity) || 1
      const inventory = current && Number(current.quantity) !== fields.quantity ? await stockOf(current) : null
      let proposalDiscarded = false, contractCleared = false, quoteKept = null
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.orderCode) throw Object.assign(new Error(`Esta oferta já virou a ${item.orderCode}: corrija os dados pela OS, em Editar OS.`), { status: 409 })
        if (offerLocked(item)) throw Object.assign(new Error(lockedMessage(item)), { status: 409 })
        if (item.status === 'rejected') throw Object.assign(new Error('Oferta recusada não pode ser editada: desfaça a recusa antes.'), { status: 409 })
        if (!findOfferItem(item, itemId)) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
        // `target` keeps the item fields: the offer itself for the first item, its entry in extraItems for the others.
        const target = itemId === MAIN_ITEM ? item : extraItems(item).find((entry) => entry.id === itemId)
        const view = itemView(item, itemId)
        if (isMultiItem(item)) {
          const single = singleItemReason({ cnpj: fields.cnpj, labelNumber: fields.labelNumber, labelWithoutNumber: item.labelWithoutNumber })
          if (single) throw Object.assign(new Error(single), { status: 400 })
        }
        // Once the PDF exists the deadline can be changed (which discards it, as below) but not left empty.
        if (!fields.deadline && item.proposal) throw Object.assign(new Error('Com o PDF da proposta gerado, o prazo de execução não pode ficar em branco: altere os dias, se necessário.'), { status: 400 })
        // Kept "a definir" (an item added without its quantity) it saves; going back to it, only before the proposal.
        if (quantityPending && !view.quantityPending && (item.proposal || item.proposalDraft)) throw Object.assign(new Error('Esta oferta já tem proposta: a quantidade não pode voltar para "a definir".'), { status: 400 })
        // The same rules as a new offer, only for a date that changes: an older offer with dates out of order still saves.
        const dayChanged = requestedDay !== requestDay(item.requestedAt)
        if (dayChanged && afterToday(requestedDay)) throw Object.assign(new Error(requestedDayFuture), { status: 400 })
        if (isDay(fields.deadline) && fields.deadline < requestedDay && (dayChanged || fields.deadline !== String(item.deadline || ''))) throw Object.assign(new Error(deadlineBeforeRequest), { status: 400 })
        // The Prazo para enviar a proposta never before the day of the request (checked when either of them changes).
        if (proposalDeadline && proposalDeadline < requestedDay && (dayChanged || proposalDeadline !== (item.proposalDeadline ?? null))) throw Object.assign(new Error(proposalDeadlineMessage), { status: 400 })
        // A screen of the previous version (a tab not reloaded yet) sends the names joined in one field: unchanged, the list
        // stays as it is instead of becoming one requester called "Ana, Bruno".
        const unchangedOldScreen = !Array.isArray(body.requesters) && item.requesters?.length > 1 && upperText(String(body.requester ?? '').trim()) === upperText(item.requester)
        const requesters = registerOfferRequesters(store, client, unchangedOldScreen ? item.requesters.map((entry) => entry.name) : requesterNames, actorOf(request))
        const buyer = registerOfferContact(store, 'buyers', client, body.buyer, actorOf(request))
        // The measure of the quantity goes printed too; a screen of the previous version does not send it and keeps it.
        const next = { ...fields, ...requesters.fields, buyer: buyer.name, buyerId: buyer.id, quantityUnit: quantityUnitOf(body.quantityUnit === undefined ? item.quantityUnit : body.quantityUnit) }
        if (title === '' && hasOwnTitle(item)) throw Object.assign(new Error('Preencha o título da oferta.'), { status: 400 })
        if (title) next.title = title
        // The same document typed with another mask keeps the one already saved.
        if (documentDigits(item.cnpj) === document) next.cnpj = item.cnpj
        const printed = ['cnpj', 'company', 'requester', 'buyer', 'title', 'service', 'labelNumber', 'deadline', 'quantity'].filter((key) => key !== 'title' || next.title !== undefined)
        // The description is the same text the details screen edits (with the older separate details at its end). It is
        // internal: correcting it never touches the quote (2026-12-12), not even one of before, which still prints it.
        const currentDescription = serviceDescriptionText(view.description, view.resources?.serviceDescription)
        if (description === '' && currentDescription) throw Object.assign(new Error('Preencha a descrição da oferta.'), { status: 400 })
        const describedAgain = description !== undefined && !sameWorkText(description, currentDescription)
        const changedFields = [...printed.filter((key) => !sameWorkText(String(view[key] ?? ''), String(next[key] ?? ''))), ...(quantityUnitOf(view.quantityUnit) !== next.quantityUnit ? ['quantityUnit'] : [])]
        const quantityChanged = Number(view.quantity) !== fields.quantity
        // Another price sheet (or none): the stages and materials chosen for the previous one are cleared. An offer from
        // before the sheets (without the field) keeps the normal flow and what it has.
        const contract = contractModelFor({ ...next, labelWithoutNumber: item.labelWithoutNumber })
        const contractChanged = item.contract !== undefined && contract !== contractOf(item)
        if (contractChanged) { clearForContract(item); contractCleared = true }
        if (item.contract !== undefined) next.contract = contract
        // The options of the proposal saved with the old term go on with the new one.
        followTerm(item.proposalDraft?.options, String(item.deadline || ''), next.deadline)
        if (target === item) Object.assign(item, next)
        else {
          const { service, quantity, quantityUnit, ...offerFields } = next
          Object.assign(item, offerFields)
          Object.assign(target, { service, quantity, quantityUnit })
        }
        if (describedAgain) {
          item.description = description
          if (target === item && item.resources?.serviceDescription) item.resources.serviceDescription = ''
        }
        if (texts.itemDescription !== undefined) writeItemDescription(item, target, upperText(clean(texts.itemDescription, 5000)))
        // The item's own "a definir": the first item on the offer itself (as before), the others on their entry.
        if (quantityPending) target.quantityPending = true
        else delete target.quantityPending
        // Observação (interna, das ofertas do site): não sai no PDF da proposta, então mudá-la não descarta a proposta.
        if (body.notes !== undefined) item.notes = clean(body.notes, 2000)
        // The screens show the day of the request in Bahia (requestDay): a new day keeps it at noon UTC of that day.
        const requestDayKept = !dayChanged
        if (!requestDayKept) item.requestedAt = `${requestedDay}T12:00:00.000Z`
        // Prazo para enviar a proposta (TCK-0012): not printed on the proposal, so it never discards one. A new day starts
        // the notices again. The old fields of the first version (days for the client to answer) are dropped.
        const nextDeadline = proposalDeadline === undefined ? item.proposalDeadline ?? null : proposalDeadline
        if (nextDeadline !== (item.proposalDeadline ?? null)) {
          if (nextDeadline) Object.assign(item, { proposalDeadline: nextDeadline, proposalDeadlineSetAt: new Date().toISOString() })
          else { delete item.proposalDeadline; delete item.proposalDeadlineSetAt }
        }
        for (const key of ['responseDays', 'responseDeadline', 'responseSetAt']) delete item[key]
        if (quantityChanged) resizePerPiece(store, target, fields.quantity, inventory)
        if (changedFields.length) {
          const change = { fields: changedFields, before: view, itemId, contractChanged, byName: request.adminName }
          const systemOnly = systemOnlyChoice(item, change), quote = currentQuote(item)
          if (quote && systemOnly?.changes && request.query.keepQuote === quote.key) { keepQuoteAsIs(item, change); quoteKept = { number: quote.number } }
          else proposalDiscarded = discardProposal(item, { confirmed: request.query.discardQuote, byName: request.adminName, systemOnly })
        }
        item.updatedAt = new Date().toISOString()
        return item
      })
      response.json({ item: offer, proposalDiscarded, quoteKept, contractCleared })
    } catch (error) { handleError(response, error) }
  })
  // "Sem quantidade definida": the quantity counted at the client, asked before the proposal options (or the OS of an
  // etiqueta). Per piece, materials and stage times follow it. The offer leaves "A definir" for good.
  // With several items, `items: [{ id, quantity }]` defines every item still "a definir" at once.
  const validQuantity = (value) => Number.isInteger(value) && value >= 1 && value <= 1000000000
  const quantityMessage = 'Informe a quantidade de peças (número inteiro, a partir de 1).'
  configured.put('/offers/:id/quantity', requireAdmin, async (request, response, next) => {
    if (!Array.isArray(request.body?.items)) return next()
    const input = request.body.items.map((entry) => ({ id: itemIdOf(entry?.id), quantity: Number(entry?.quantity) }))
    if (!input.length || input.some((entry) => !validQuantity(entry.quantity))) return response.status(400).json({ message: quantityMessage })
    try {
      const stored = (await readStore()).offers.find((entry) => entry.id === request.params.id)
      const inventory = stored ? await stockOf({ resources: { entryMode: offerItemList(stored).some((entry) => entry.resources?.entryMode === 'piece') ? 'piece' : '', materials: offerItemList(stored).flatMap((entry) => entry.resources?.materials || []) } }) : null
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (offerLocked(item) || item.status === 'rejected') throw Object.assign(new Error('Esta oferta já foi aceita ou recusada.'), { status: 409 })
        const at = new Date().toISOString(), name = request.adminName || 'Administrador'
        for (const { id, quantity } of input) {
          const found = findOfferItem(item, id)
          if (!found) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
          if (!found.item.quantityPending) throw Object.assign(new Error(`A quantidade do item ${found.index + 1} já foi definida: corrija em Informações do serviço.`), { status: 409 })
          const target = id === MAIN_ITEM ? item : extraItems(item).find((entry) => entry.id === id)
          if (Number(target.quantity) !== quantity) resizePerPiece(store, target, quantity, inventory)
          target.quantity = quantity
          delete target.quantityPending
          Object.assign(target, { quantityDefinedAt: at, quantityDefinedByName: name })
        }
        item.updatedAt = at
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  configured.put('/offers/:id/quantity', requireAdmin, async (request, response) => {
    const quantity = Number(request.body?.quantity)
    if (!validQuantity(quantity)) return response.status(400).json({ message: quantityMessage })
    try {
      const inventory = await stockOf((await readStore()).offers.find((entry) => entry.id === request.params.id))
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (offerLocked(item) || item.status === 'rejected') throw Object.assign(new Error('Esta oferta já foi aceita ou recusada.'), { status: 409 })
        if (!item.quantityPending) throw Object.assign(new Error('A quantidade desta oferta já foi definida: corrija em Informações do serviço.'), { status: 409 })
        if (Number(item.quantity) !== quantity) resizePerPiece(store, item, quantity, inventory)
        item.quantity = quantity
        delete item.quantityPending
        item.quantityDefinedAt = new Date().toISOString()
        item.quantityDefinedByName = request.adminName || 'Administrador'
        item.updatedAt = item.quantityDefinedAt
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // Asked on the proposal screen when the PDF is generated for an offer created without the Prazo de execução. The options
  // with no term take the same one: it becomes the date of the OS on the acceptance.
  configured.put('/offers/:id/deadline', requireAdmin, async (request, response) => {
    const deadline = parseTerm(request.body?.deadline)
    if (!deadline) return response.status(400).json({ message: deadline === null ? termInvalid : 'Informe o prazo de execução, em dias.' })
    try {
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (offerLocked(item) || item.status === 'rejected') throw Object.assign(new Error('Esta oferta já foi aceita ou recusada.'), { status: 409 })
        if (item.proposal) throw Object.assign(new Error('Esta oferta já tem o PDF da proposta: troque o prazo em Informações do serviço.'), { status: 409 })
        item.deadline = deadline
        if (Array.isArray(item.proposalDraft?.options)) item.proposalDraft.options = item.proposalDraft.options.map((option) => String(option.deadline ?? '').trim() ? option : { ...option, deadline })
        item.updatedAt = new Date().toISOString()
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "Criando oferta": another administrator who confirms "editar mesmo assim" becomes the one creating it (the list shows
  // their name); the time keeps counting from the creation.
  const creatingOffer = (store, id) => {
    const item = store.offers.find((entry) => entry.id === id)
    if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
    if (item.status !== 'creating') throw Object.assign(new Error('Esta oferta já foi concluída e está na lista de ofertas.'), { status: 409 })
    return item
  }
  configured.post('/offers/:id/take-over', requireAdmin, async (request, response) => {
    try {
      const offer = await changeOffer(request, (store) => {
        const item = creatingOffer(store, request.params.id)
        // Taking over also means being there now (offerPresence.js): the list shows "Criando oferta" with the new name.
        const at = new Date().toISOString()
        if (String(item.editingBy?.id ?? '') !== String(request.adminId ?? '')) item.editingBy = { id: request.adminId ?? null, name: request.adminName || 'Administrador', at, active: true, lastActiveAt: at }
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "Fazer proposta" of an offer being created: with the stages planned (the same rule of the proposal), its data are finished
  // and the actions of the list are open to everybody. Without a quote yet, it goes on "Em aberto" (server/offerAnalysis.js).
  configured.post('/offers/:id/finish', requireAdmin, async (request, response) => {
    try {
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.status !== 'creating') return item
        if (hasPendingQuantity(item)) throw Object.assign(new Error(quantityRequired), { status: 409 })
        // Every item filled (the "Falta preencher" of the tabs): the same rule, item by item, named when there are several.
        for (const [index, entry] of offerItemList(item).entries()) {
          const view = itemView(item, entry.id)
          const label = isMultiItem(item) ? `Item ${index + 1} (${entry.service}): ` : ''
          const { stages } = serviceSettings(view)
          if (!stages.length) throw Object.assign(new Error(`${label}Selecione pelo menos uma etapa do serviço antes de fazer a proposta.`), { status: 400 })
          const problem = stagePlanProblem(stages, view.resources)
          if (problem) throw Object.assign(new Error(`${label}${problem} ${stagePlanPlace}`), { status: 400 })
          const choice = serviceChoicesProblem(view.resources)
          if (choice) throw Object.assign(new Error(`${label}${choice} ${serviceChoicesPlace}`), { status: 400 })
        }
        item.status = 'review'
        item.creationFinishedAt = new Date().toISOString()
        item.creationFinishedBy = request.adminId ?? null
        item.creationFinishedByName = request.adminName || 'Administrador'
        delete item.editingBy
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "+ Adicionar item" and removing an item in the details (server/offerItems.js), until the offer is accepted. The value of
  // the offer changes: a generated proposal is discarded, as a change of resources does (the saved options stay).
  const editableItems = (store, id) => {
    const item = store.offers.find((entry) => entry.id === id)
    if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
    if (offerLocked(item)) throw Object.assign(new Error(lockedMessage(item)), { status: 409 })
    if (item.status === 'rejected') throw Object.assign(new Error('Oferta recusada não pode ser editada: desfaça a recusa antes.'), { status: 409 })
    return item
  }
  const itemsChanged = (item, request) => {
    if (item.status !== 'creating') discardProposal(item, { confirmed: request.query.discardQuote, byName: request.adminName })
    item.updatedAt = new Date().toISOString()
  }
  configured.post('/offers/:id/items', requireAdmin, async (request, response) => {
    const { item: fields, error } = itemInput(request.body)
    if (error) return response.status(400).json({ message: error })
    try {
      const offer = await changeOffer(request, (store) => {
        const item = editableItems(store, request.params.id)
        if (offerItemList(item).length >= MAX_OFFER_ITEMS) throw Object.assign(new Error(`A oferta aceita no máximo ${MAX_OFFER_ITEMS} itens.`), { status: 400 })
        const single = singleItemReason({ cnpj: item.cnpj, labelNumber: item.labelNumber, labelWithoutNumber: item.labelWithoutNumber, contract: contractOf(item) })
        if (single) throw Object.assign(new Error(single), { status: 400 })
        item.extraItems = [...extraItems(item), { id: randomUUID(), ...fields, resources: { materials: [], laborEntries: [] }, orderCode: null }]
        itemsChanged(item, request)
        return item
      })
      response.status(201).json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // Removing the first item puts the second one in its place (the offer keeps its number, its description and everything of the
  // whole offer).
  configured.delete('/offers/:id/items/:itemId', requireAdmin, async (request, response) => {
    try {
      let files = []
      const offer = await changeOffer(request, (store) => {
        const item = editableItems(store, request.params.id)
        const itemId = itemIdOf(request.params.itemId)
        if (!findOfferItem(item, itemId)) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
        if (!isMultiItem(item)) throw Object.assign(new Error('A oferta precisa de pelo menos um item.'), { status: 400 })
        // The files of the item leave with it; the ones of the item that takes the first place follow it.
        files = (item.attachments || []).filter((file) => attachmentItemId(item, file) === itemId)
        item.attachments = (item.attachments || []).filter((file) => !files.includes(file))
        if (itemId === MAIN_ITEM) {
          const [next, ...others] = extraItems(item)
          for (const file of item.attachments) if (file.itemId === next.id) file.itemId = MAIN_ITEM
          Object.assign(item, { service: next.service, quantity: next.quantity, quantityUnit: next.quantityUnit, resources: next.resources || { materials: [], laborEntries: [] } })
          writeItemDescription(item, item, next.description)
          if (next.quantityPending) item.quantityPending = true
          else delete item.quantityPending
          item.extraItems = others
        } else item.extraItems = extraItems(item).filter((entry) => entry.id !== itemId)
        if (!item.extraItems.length) delete item.extraItems
        itemsChanged(item, request)
        return item
      })
      await eraseFiles(files)
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // The files of an offer not yet accepted (2026-12-29): moved to one of its items, or back to the whole offer, and taken out.
  // They are not printed, so the quote stays. Accepted, they are the ones of the OS (Ver OS › Anexos da OS).
  const offerFile = (item, id) => (item.attachments || []).find((file) => file.id === id) || (() => { throw Object.assign(new Error('Anexo não encontrado.'), { status: 404 }) })()
  configured.put('/offers/:id/attachments/:attachmentId', requireAdmin, async (request, response) => {
    const itemId = clean(request.body?.item, 80) || null
    try {
      const offer = await changeOffer(request, (store) => {
        const item = editableItems(store, request.params.id), file = offerFile(item, request.params.attachmentId)
        if (itemId && !findOfferItem(item, itemId)) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
        if (itemId) file.itemId = itemId
        else delete file.itemId
        item.updatedAt = new Date().toISOString()
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  configured.delete('/offers/:id/attachments/:attachmentId', requireAdmin, async (request, response) => {
    try {
      let removed = null
      const offer = await changeOffer(request, (store) => {
        const item = editableItems(store, request.params.id)
        removed = offerFile(item, request.params.attachmentId)
        item.attachments = item.attachments.filter((file) => file !== removed)
        item.updatedAt = new Date().toISOString()
        return item
      })
      await eraseFiles([removed])
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "Descartar oferta": an offer given up while being created is erased with its files. Its number is not reused (a short
  // record stays in discardedOffers); the requester and buyer registered with it stay registered.
  // A site offer also takes with it the pre-registration it created, but only while nobody touched it: the client is
  // still a pre-registration (sitePreRegistration.js), has no requesters or buyers, and no other offer or OS uses the
  // same document. The deletion joins the same transaction as the discard (commit/rollback of the store).
  configured.delete('/offers/:id', requireAdmin, async (request, response) => {
    let connection
    try {
      const removed = await mutateStore(async (store) => {
        const item = creatingOffer(store, request.params.id)
        store.offers = store.offers.filter((entry) => entry !== item)
        store.discardedOffers = [...(store.discardedOffers || []), { id: item.id, code: item.code, service: item.service, company: item.company, createdAt: item.createdAt, createdByName: item.createdByName, discardedAt: new Date().toISOString(), discardedBy: request.adminId ?? null, discardedByName: request.adminName || 'Administrador' }]
        const clientId = item.origin === 'Site' ? item.siteRequest?.preRegisteredClientId : null
        if (clientId != null && isPreRegisteredClient(store, clientId) && !clientRequesters(store, clientId, 'requesters') && !clientRequesters(store, clientId, 'buyers')) {
          const document = documentDigits(item.cnpj)
          const used = store.offers.some((entry) => documentDigits(entry.cnpj) === document) || (store.orders || []).some((entry) => documentDigits(entry.cnpj) === document)
          if (!used) {
            let client = null
            if (pool) {
              connection = await pool.getConnection()
              await connection.beginTransaction()
              const [[row]] = await connection.execute('SELECT id, name, document_type AS documentType, document, email FROM clients WHERE id = ?', [clientId])
              if (row && documentDigits(row.document) === document) {
                await connection.execute('DELETE FROM clients WHERE id = ?', [clientId])
                client = row
              }
            } else {
              const index = (store.clients || []).findIndex((row) => String(row.id) === String(clientId))
              if (index >= 0 && documentDigits(store.clients[index].document) === document) client = store.clients.splice(index, 1)[0]
            }
            if (client) recordRegistryChange(store, { registry: 'clients', recordId: clientId, type: 'deleted', actor: actorOf(request), before: { name: client.name, documentType: client.documentType, document: client.document, email: client.email || '', notes: client.notes || '' }, note: `Pré-cadastro apagado ao descartar a oferta ${item.code} do site.` })
          }
        }
        return item
      }, { commit: () => connection?.commit(), rollback: () => connection?.rollback() })
      await eraseFiles(removed.attachments)
      response.status(204).end()
    } catch (error) { handleError(response, error) }
    finally { connection?.release() }
  })
  configured.get('/offers/:id/attachments/:attachmentId', requireAdminOrOperator)
  configured.use(router)
  // Purchase orders back the billing of a service. They belong to the OS only (not the offer) and never reach operators.
  configured.post('/orders/:code/purchase-orders', requireAdmin, async (request, response) => {
    const filename = clean(request.query.name, 180)
    if (!filename) return response.status(400).json({ message: 'Selecione um arquivo válido.' })
    try {
      if (!(await readStore()).orders.some((entry) => entry.code === request.params.code)) return response.status(404).json({ message: 'OS não encontrada.' })
      const id = randomUUID()
      const received = await receiveFile(request, filesDirectory, id)
      if (!received) return response.status(400).json({ message: 'Selecione um arquivo válido.' })
      const file = { id, name: path.basename(filename), size: received.size, contentType: clean(request.query.type, 100) || 'application/octet-stream', uploadedAt: new Date().toISOString(), uploadedBy: request.adminName || 'Administrador' }
      const { discard } = received
      const order = await mutateStore((store) => {
        const item = store.orders.find((entry) => entry.code === request.params.code)
        if (!item) return null
        item.purchaseOrders = [...(item.purchaseOrders || []), file]
        recordOrderEvent(item, 'purchase_order_added', request.adminName, `Anexo administrativo adicionado: ${file.name}`)
        return item
      }).catch(async (error) => { await discard(); throw error })
      if (!order) { await discard(); return response.status(404).json({ message: 'OS não encontrada.' }) }
      response.status(201).json({ item: file })
    } catch (error) { handleError(response, error) }
  })
  configured.get('/orders/:code/purchase-orders/:fileId', requireAdmin, async (request, response) => {
    try {
      const file = (await readStore()).orders.find((entry) => entry.code === request.params.code)?.purchaseOrders?.find((item) => item.id === request.params.fileId)
      if (!file) return response.status(404).json({ message: 'Anexo não encontrado.' })
      response.download(path.join(filesDirectory, file.id), file.name)
    } catch (error) { handleError(response, error) }
  })
  configured.delete('/orders/:code/purchase-orders/:fileId', requireAdmin, async (request, response) => {
    try {
      const removed = await mutateStore((store) => {
        const item = store.orders.find((entry) => entry.code === request.params.code)
        if (!item?.purchaseOrders?.some((file) => file.id === request.params.fileId)) return false
        const removed = item.purchaseOrders.find((file) => file.id === request.params.fileId)
        item.purchaseOrders = item.purchaseOrders.filter((file) => file.id !== request.params.fileId)
        recordOrderEvent(item, 'purchase_order_removed', request.adminName, `Anexo administrativo removido: ${removed.name}`)
        return true
      })
      if (!removed) return response.status(404).json({ message: 'Anexo não encontrado.' })
      response.json({ ok: true })
    } catch (error) { handleError(response, error) }
  })
  // Nº do pedido de compra and Nota de entrada: asked when the offer is accepted ("Gerar OS com informações pendentes"
  // leaves them for later) and filled in or corrected in Ver OS. A field left out of the body is not touched; an empty
  // one is removed. The operators see only the two numbers, below the code of the OS (2026-12-03).
  configured.put('/orders/:code/purchase-info', requireAdmin, async (request, response) => {
    const body = request.body ?? {}
    try {
      const order = await mutateStore((store) => {
        const item = store.orders.find((entry) => entry.code === request.params.code)
        if (!item) throw Object.assign(new Error('OS não encontrada.'), { status: 404 })
        return changePurchaseInfo(item, body, request.adminName)
      })
      response.json({ item: order })
    } catch (error) { handleError(response, error) }
  })
  // Custos adicionais typed in Ver OS (2026-12-03): a title and a value that lower the real margin of the OS. They are not an
  // account payable. Added, corrected and removed by whoever opens Ver OS, also in a concluded OS; the history keeps who.
  const extraCostFields = (body) => {
    const title = clean(body?.title, 120)
    if (!title) throw Object.assign(new Error('Informe o título do custo.'), { status: 400 })
    let valueCents = 0
    try { valueCents = cents(body?.value) } catch (error) { throw Object.assign(error, { status: 400 }) }
    if (!valueCents) throw Object.assign(new Error('Informe um valor maior que zero.'), { status: 400 })
    return { title, valueCents }
  }
  const costText = (cost) => `${cost.title} (${(cost.valueCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})`
  const changeExtraCosts = async (request, response, status, change) => {
    try {
      const item = await mutateStore((store) => {
        const order = store.orders.find((entry) => entry.code === request.params.code)
        if (!order) throw Object.assign(new Error('OS não encontrada.'), { status: 404 })
        order.extraCosts ||= []
        const index = request.params.costId ? order.extraCosts.findIndex((cost) => cost.id === request.params.costId) : -1
        if (request.params.costId && index < 0) throw Object.assign(new Error('Este custo não está mais na OS.'), { status: 404 })
        change(order, index)
        return { code: order.code, extraCosts: order.extraCosts }
      })
      response.status(status).json({ item })
    } catch (error) { handleError(response, error) }
  }
  configured.post('/orders/:code/extra-costs', requireAdmin, (request, response) => changeExtraCosts(request, response, 201, (order) => {
    if (order.extraCosts.length >= 200) throw Object.assign(new Error('Esta OS já tem 200 custos adicionais.'), { status: 409 })
    const cost = { id: randomUUID(), ...extraCostFields(request.body), at: new Date().toISOString(), by: request.adminName || 'Administrador' }
    order.extraCosts.push(cost)
    recordOrderEvent(order, 'extra_cost_added', request.adminName, `Custo adicional incluído: ${costText(cost)}.`)
  }))
  configured.put('/orders/:code/extra-costs/:costId', requireAdmin, (request, response) => changeExtraCosts(request, response, 200, (order, index) => {
    const before = order.extraCosts[index], fields = extraCostFields(request.body)
    if (before.title === fields.title && before.valueCents === fields.valueCents) return
    order.extraCosts[index] = { ...before, ...fields, updatedAt: new Date().toISOString(), updatedBy: request.adminName || 'Administrador' }
    recordOrderEvent(order, 'extra_cost_edited', request.adminName, `Custo adicional alterado: ${costText(before)} → ${costText(fields)}.`)
  }))
  configured.delete('/orders/:code/extra-costs/:costId', requireAdmin, (request, response) => changeExtraCosts(request, response, 200, (order, index) => {
    const [removed] = order.extraCosts.splice(index, 1)
    recordOrderEvent(order, 'extra_cost_removed', request.adminName, `Custo adicional excluído: ${costText(removed)}.`)
  }))
  // Interno/Externo of the OS: each switch is kept with who made it, to measure the time spent in each one.
  configured.put('/orders/:code/location', requireAdmin, async (request, response) => {
    if (!validServiceLocation(request.body?.location)) return response.status(400).json({ message: 'Escolha se o serviço é interno ou externo.' })
    try {
      const order = await mutateStore((store) => {
        const item = store.orders.find((entry) => entry.code === request.params.code)
        if (!item) return null
        const from = currentServiceLocation(item), to = request.body.location
        if (from !== to) {
          item.locationChanges = [...(item.locationChanges || []), { at: new Date().toISOString(), from, to, by: request.adminName || 'Administrador' }]
          recordOrderEvent(item, 'location_changed', request.adminName, `Tipo de serviço alterado de ${serviceLocationLabel(from)} para ${serviceLocationLabel(to)}.`)
        }
        return item
      })
      if (!order) return response.status(404).json({ message: 'OS não encontrada.' })
      response.json({ item: { code: order.code, serviceLocation: currentServiceLocation(order), locationChanges: order.locationChanges || [] } })
    } catch (error) { handleError(response, error) }
  })
  // Files of the OS added by mistake are removed from the OS (and its offer) and from the disk.
  configured.delete('/orders/:code/attachments/:attachmentId', requireAdmin, async (request, response) => {
    try {
      const removed = await mutateStore((store) => {
        const order = store.orders.find((entry) => entry.code === request.params.code)
        const file = order?.attachments?.find((item) => item.id === request.params.attachmentId)
        if (!file) return null
        order.attachments = order.attachments.filter((item) => item.id !== file.id)
        const offer = store.offers.find((entry) => entry.id === order.offerId), before = offer && structuredClone(offer)
        if (offer) offer.attachments = (offer.attachments || []).filter((item) => item.id !== file.id)
        order.updatedAt = new Date().toISOString()
        if (offer) offer.updatedAt = order.updatedAt
        recordOrderEvent(order, 'attachment_removed', request.adminName, `Anexo da OS removido: ${file.name}`)
        // The other OS of the same offer (one per item) share the file: it leaves all of them.
        removeFromSiblings(store, order, file, request.adminName)
        if (offer) recordOfferHistory(store, before, offer, actorOf(request))
        return file
      })
      if (!removed) return response.status(404).json({ message: 'Anexo não encontrado.' })
      await rm(path.join(filesDirectory, removed.id), { force: true }).catch(() => {})
      response.status(204).end()
    } catch (error) { handleError(response, error) }
  })
  // An atypical OS (redone piece, broken machine…) is left out of the averages of material and time of its piece.
  configured.put('/orders/:code/atypical', requireAdmin, async (request, response) => {
    if (typeof request.body?.atypical !== 'boolean') return response.status(400).json({ message: 'Informe se a OS é atípica.' })
    try {
      const order = await mutateStore((store) => {
        const item = store.orders.find((entry) => entry.code === request.params.code)
        if (!item) return null
        if (Boolean(item.atypical) !== request.body.atypical) {
          item.atypical = request.body.atypical
          recordOrderEvent(item, item.atypical ? 'marked_atypical' : 'unmarked_atypical', request.adminName, item.atypical ? 'OS marcada como atípica: fica fora das médias de material e tempo da peça.' : 'OS desmarcada como atípica: volta a entrar nas médias da peça.')
        }
        return item
      })
      if (!order) return response.status(404).json({ message: 'OS não encontrada.' })
      response.json({ item: { code: order.code, atypical: Boolean(order.atypical) } })
    } catch (error) { handleError(response, error) }
  })
  configured.get('/proposal-margins', requireAdmin, async (_request, response) => {
    try { const store = await readStore(); response.set('Cache-Control', 'no-store').json({ items: proposalMargins(store.orders || [], store.offers || []), gap: PROPOSAL_MARGIN_GAP }) } catch (error) { handleError(response, error) }
  })
  // The customer said no to the proposal sent: the offer is closed as declined and the option is counted in its acceptance rate.
  configured.post('/offers/:id/decline', requireAdmin, async (request, response) => {
    const reason = request.body?.reason == null || request.body.reason === '' ? null : String(request.body.reason)
    if (reason && !declineReasons.includes(reason)) return response.status(400).json({ message: 'Motivo da recusa inválido.' })
    try {
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.orderCode || item.status === 'accepted') throw Object.assign(new Error('Esta oferta já gerou uma OS e não pode ser recusada.'), { status: 409 })
        if (item.status === 'rejected') return item
        if (!item.proposal?.key) throw Object.assign(new Error('Gere a proposta antes de registrar a recusa do cliente.'), { status: 409 })
        const at = new Date().toISOString()
        item.status = 'rejected'
        item.rejectedAt = at
        item.rejectedBy = request.adminId
        item.proposalDecline = { key: item.proposal.key, margin: Number(item.proposal.margin) || 0, reason, note: clean(request.body?.note, REJECTION_TEXT_MAX), at, by: request.adminId, byName: request.adminName || 'Administrador' }
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // Undoes a decline registered by mistake: the offer goes back to "Proposta gerada" and leaves the acceptance rate.
  // The decline that was undone stays on the offer for consultation.
  configured.post('/offers/:id/undecline', requireAdmin, async (request, response) => {
    try {
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.status !== 'rejected' || !item.proposalDecline) throw Object.assign(new Error('Esta oferta não tem uma recusa de proposta para desfazer.'), { status: 409 })
        item.declineHistory = [...(item.declineHistory || []), { ...item.proposalDecline, undoneAt: new Date().toISOString(), undoneBy: request.adminId, undoneByName: request.adminName || 'Administrador' }]
        delete item.proposalDecline
        item.status = 'proposed'
        item.rejectedAt = null
        item.rejectedBy = null
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // The accounts of the portal, for the notices that come on by CPF (Ofertas recusadas) before the first one goes out.
  const people = async () => (accounts?.people ? accounts.people() : [])
  // "Recusar": the GMAC will not do the service. Manual and site offers being created, open for the team (2026-11-29) or
  // in analysis. The justification is optional; it goes to "Ver motivo" and, with the notice "Oferta recusada", to whoever
  // has Ofertas recusadas on (not to the person refusing). The status it had is kept for "Desfazer recusa".
  configured.post('/offers/:id/reject', requireAdmin, async (request, response) => {
    try {
      const persons = await people()
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.orderCode || !rejectableStatuses(item).includes(item.status)) throw Object.assign(new Error('Somente ofertas em criação, em aberto ou em análise podem ser recusadas.'), { status: 409 })
        if (item.status === 'rejected') return item
        const at = new Date().toISOString(), name = request.adminName || 'Administrador', justification = clean(request.body?.justification, REJECTION_TEXT_MAX)
        // Whoever was creating it is kept, so undoing the refusal shows the offer "Em aberto" with that name again.
        item.rejection = { justification, at, by: request.adminId ?? null, byName: name, fromStatus: item.status, ...(item.editingBy ? { editingBy: item.editingBy } : {}) }
        item.status = 'rejected'
        item.rejectedAt = at
        item.rejectedBy = request.adminId
        // Uma oferta recusada ainda em criação deixa de estar "sendo criada".
        delete item.editingBy
        seedProposalNoticeDefaults(store, persons)
        addNotification(store, { type: 'offer-rejected', offerId: item.id, authorId: request.adminId ?? null, title: 'Oferta recusada', description: rejectedNotice(item, name, justification) })
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "Ver motivo" › Editar justificativa: written or completed after the refusal. The GMAC's refusal tells Ofertas recusadas
  // again when there is text; the client's refusal of a proposal ("Cliente recusou") notifies nobody.
  configured.put('/offers/:id/rejection', requireAdmin, async (request, response) => {
    try {
      const persons = await people()
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.status !== 'rejected') throw Object.assign(new Error('Esta oferta não está recusada.'), { status: 409 })
        const text = clean(request.body?.justification, REJECTION_TEXT_MAX), name = request.adminName || 'Administrador'
        const edited = { editedAt: new Date().toISOString(), editedBy: request.adminId ?? null, editedByName: name }
        if (item.proposalDecline) {
          if (text !== (item.proposalDecline.note || '')) Object.assign(item.proposalDecline, { note: text }, edited)
          return item
        }
        if (text === (item.rejection?.justification || '')) return item
        // A refusal from before the justification gets its record now, with what the offer knows of it.
        item.rejection = { ...(item.rejection || { at: item.rejectedAt || null, by: item.rejectedBy ?? null, byName: null }), justification: text, ...edited }
        if (text) {
          seedProposalNoticeDefaults(store, persons)
          addNotification(store, { type: 'offer-rejection-updated', offerId: item.id, authorId: request.adminId ?? null, title: 'Justificativa da recusa atualizada', description: justificationNotice(item, name, text) })
        }
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // TCK-0006: undoes a "Recusar" clicked by mistake. The offer goes back to where it was with everything it had (draft,
  // e-mails, attachments, resources, its analysis); a site offer refused while still being created goes back to "Criando oferta".
  // The refusal undone stays on the offer in rejectionHistory, like declineHistory.
  // Since 2026-11-29 it goes back to the status it had (an offer refused while being created goes back to creation, "Em
  // aberto" with whoever was creating it) and Ofertas recusadas is told, so nobody passes on a refusal that no longer holds.
  configured.post('/offers/:id/unreject', requireAdmin, async (request, response) => {
    try {
      const persons = await people()
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (item.status !== 'rejected' || item.proposalDecline || item.orderCode) throw Object.assign(new Error('Esta oferta não tem uma recusa para desfazer.'), { status: 409 })
        const name = request.adminName || 'Administrador', back = rejectedFrom(item), rejection = item.rejection
        item.rejectionHistory = [...(item.rejectionHistory || []), { rejectedAt: item.rejectedAt || null, rejectedBy: item.rejectedBy ?? null, ...(rejection ? { rejectedByName: rejection.byName ?? null, justification: rejection.justification || '', fromStatus: back } : {}), undoneAt: new Date().toISOString(), undoneBy: request.adminId ?? null, undoneByName: name }]
        item.status = back
        if (back === 'creating' && rejection?.editingBy) item.editingBy = { ...rejection.editingBy, active: false }
        delete item.rejection
        delete item.rejectedAt
        delete item.rejectedBy
        seedProposalNoticeDefaults(store, persons)
        addNotification(store, { type: 'offer-unrejected', offerId: item.id, authorId: request.adminId ?? null, title: 'Recusa desfeita', description: unrejectedNotice(item, name, back) })
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  })
  // "Colocar em análise" (server/offerAnalysis.js): the offer waits for something (a visit, an information of the client). The
  // observation is optional, and it may be written or corrected later.
  const changeAnalysis = async (request, response, change) => {
    try {
      const offer = await changeOffer(request, (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        change(item, clean(request.body?.note, ANALYSIS_TEXT_MAX), { at: new Date().toISOString(), id: request.adminId ?? null, name: request.adminName || 'Administrador' })
        return item
      })
      response.json({ item: offer })
    } catch (error) { handleError(response, error) }
  }
  const stillInAnalysis = (item) => { if (!inAnalysis(item)) throw Object.assign(new Error('Esta oferta não está mais em análise.'), { status: 409 }) }
  configured.post('/offers/:id/analysis', requireAdmin, (request, response) => changeAnalysis(request, response, (item, note, { at, id, name }) => {
    const problem = analysisProblem(item, id)
    if (problem) throw Object.assign(new Error(problem), { status: 409 })
    item.analysis = { note, at, by: id, byName: name }
  }))
  configured.put('/offers/:id/analysis', requireAdmin, (request, response) => changeAnalysis(request, response, (item, note, { at, id, name }) => {
    stillInAnalysis(item)
    if (note !== item.analysis.note) Object.assign(item.analysis, { note, editedAt: at, editedBy: id, editedByName: name })
  }))
  // "Voltar para em aberto": what was missing arrived.
  configured.delete('/offers/:id/analysis', requireAdmin, (request, response) => changeAnalysis(request, response, (item) => { stillInAnalysis(item); delete item.analysis }))
  configured.post('/offers/:id/accept', requireAdmin, async (request, response) => {
    // Nº do pedido de compra and Nota de entrada: asked on the acceptance; "Gerar OS com informações pendentes" keeps what
    // was filled in and leaves the rest for Ver OS.
    let purchaseOrderNumber = ''
    const entryInvoiceNumber = clean(request.body?.entryInvoiceNumber, 80)
    // Prazo de execução (server/executionTerm.js): the delivery is this day, the one of the acceptance, plus the days agreed.
    // The window shows the date and may send another one (`deliveryDay`). null: an offer from before, with a fixed date.
    const deliveryOf = (item, orderDay) => {
      const days = acceptedDays(item)
      if (days === null) return null
      const sent = String(request.body?.deliveryDay ?? '').trim(), day = deliveryDay(days)
      if (!sent || sent === day) return { days, day, text: `Prazo de entrega: ${brDay(day)} (${termOf(days)} após o aceite).` }
      if (!isDay(sent)) throw Object.assign(new Error('Prazo de entrega inválido: escolha uma data.'), { status: 400 })
      if (sent < (orderDay || todayBahia())) throw Object.assign(new Error('O prazo de entrega não pode ser antes da data da OS.'), { status: 400 })
      return { days, day: sent, text: `Prazo de entrega: ${brDay(sent)}, escolhido no aceite (prazo de execução: ${termOf(days)}).` }
    }
    // "Quais itens o cliente aprovou?": the ids of the items checked (none sent, every item still without OS).
    const acceptItems = async (store, item) => {
      if (!item.proposal) return null
      const pending = pendingOfferItems(item)
      const wanted = Array.isArray(request.body?.items) ? request.body.items.map(itemIdOf) : pending.map((entry) => entry.id)
      if (wanted.some((id) => !findOfferItem(item, id))) throw Object.assign(new Error('Item da oferta não encontrado.'), { status: 404 })
      const done = wanted.map((id) => findOfferItem(item, id).item).find((entry) => entry.orderCode)
      if (done) throw Object.assign(new Error(`O item ${done.service} já virou a ${done.orderCode}.`), { status: 409 })
      const approved = pending.filter((entry) => wanted.includes(entry.id))
      if (!approved.length) throw Object.assign(new Error(pending.length ? 'Marque pelo menos um item aprovado pelo cliente.' : 'Todos os itens desta oferta já viraram OS.'), { status: 400 })
      const count = itemCount(item)
      for (const entry of approved) {
        const view = itemView(item, entry.id)
        if (entry.quantityPending) throw Object.assign(new Error(`Item ${view.itemIndex + 1} (${view.service}): informe a quantidade de peças antes de aceitar.`), { status: 409 })
        const problem = stagePlanProblem(serviceSettings(view).stages, view.resources) || serviceChoicesProblem(view.resources)
        if (problem) throw Object.assign(new Error(`Item ${view.itemIndex + 1} (${view.service}): ${problem} Preencha nos detalhes da oferta antes de aceitar.`), { status: 400 })
      }
      const now = new Date(), orderDay = retroactiveOrderDay(item), retroactive = Boolean(orderDay)
      // The OS generated together form one acceptance: "Desfazer aceite" undoes the last one.
      const batch = randomUUID(), acceptedAt = now.toISOString(), delivery = deliveryOf(item, orderDay)
      const created = []
      for (const entry of approved) {
        const view = itemView(item, entry.id)
        const opened = { code: nextCode('OS', [...store.orders, ...(store.cancelledOrders || [])]), offerId: item.id, offerItem: { id: entry.id, index: view.itemIndex, count, offerCode: item.code, batch, acceptedAt }, createdAt: retroactive ? dayMoment(orderDay, now) : acceptedAt, ...(retroactive ? { registeredAt: acceptedAt } : {}), ...(purchaseOrderNumber ? { purchaseOrderNumber } : {}), ...(entryInvoiceNumber ? { entryInvoiceNumber } : {}), createdBy: request.adminId ?? null, status: 'Em andamento', company: item.company, cnpj: item.cnpj, ...(hasOwnTitle(item) ? { title: item.title } : {}), service: view.service, description: view.description, ...(view.itemDescription ? { itemDescription: view.itemDescription } : {}), labelNumber: item.labelNumber, quantity: view.quantity, quantityUnit: quantityUnitOf(view.quantityUnit), deadline: item.deadline, requestedAt: item.requestedAt, attachments: itemAttachments(item, entry.id), resources: view.resources, proposal: itemProposal(item, orderProposal(item.proposal), entry.id) }
        const order = delivery ? withDeliveryDay(opened, delivery) : opened
        await checkOrderMaterials(pool, order, store)
        order.materialsCheckedAt = new Date().toISOString()
        Object.assign(order, pieceTracking(store, order))
        recordOrderEvent(order, 'order_created', request.adminName, [`OS gerada a partir da proposta aceita (${item.code || item.id} · item ${view.itemIndex + 1} de ${count}).`, purchaseOrderNumber ? `Nº do pedido de compra: ${purchaseOrderNumber}.` : 'Sem pedido de compra.', entryInvoiceNumber ? `Nota de entrada: ${entryInvoiceNumber}.` : 'Sem nota de entrada.', delivery?.text, retroactive ? `Lançamento retroativo: data da OS ${brDay(orderDay)}.` : ''].filter(Boolean).join(' '))
        store.orders.unshift(order)
        writeOfferItem(item, entry.id, { orderCode: order.code, resources: order.resources })
        created.push(order)
      }
      item.status = 'accepted'
      item.updatedAt = acceptedAt
      return created
    }
    try {
      purchaseOrderNumber = receivedPurchaseOrders(request.body?.purchaseOrderNumber)
      // "Qual cotação o cliente aprovou?": another one than the main becomes the main one in the same step.
      const approved = request.body?.quote?.id && request.body.quote.id !== 'current' ? request.body.quote : null
      const helpers = approved ? await quoteHelpers(request) : null
      const order = await changeOffer(request, async (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (item?.status === 'rejected') throw Object.assign(new Error('Esta oferta foi recusada e não pode gerar uma OS.'), { status: 409 })
        if (item && approved) {
          if (offerLocked(item)) throw Object.assign(new Error('Esta oferta já tem OS: troque a cotação em Ver cotações.'), { status: 409 })
          const quote = (item.quoteHistory || []).find((entry) => entry.id === approved.id)
          if (approved.takeData && quote?.document && changesItems(quoteDifferences(item, quote, true))) throw Object.assign(new Error('Esta cotação tem outros itens: troque a cotação em Ver cotações, nos detalhes da oferta, e depois aceite.'), { status: 409 })
          chooseQuote(store, item, approved.id, { takeData: approved.takeData, byName: request.adminName || null, helpers: helpers(store, item) })
        }
        // An offer with several items (server/offerItems.js): each item approved by the client becomes its own OS, with the
        // normal numbering; the others stay "Não aprovado" and are accepted later through this same route. One item, as before.
        if (item && isMultiItem(item)) return acceptItems(store, item)
        // The PDC typed in Orçamentos Nestlé before the acceptance: the window comes filled in with it (what it sends is kept).
        if (item?.purchaseOrderNumber && !('purchaseOrderNumber' in (request.body ?? {}))) purchaseOrderNumber = item.purchaseOrderNumber
        // Etiqueta: an offer with a label number and no proposal opens its OS now; the quote comes at the end (labelQuotes.js).
        const label = labelMarked(item) && !item?.proposal
        if (!item?.proposal && !label) return null
        if (label && item.status === 'creating') throw Object.assign(new Error(stillCreating), { status: 409 })
        if (item.quantityPending) throw Object.assign(new Error('Informe a quantidade de peças da oferta antes de abrir a OS.'), { status: 409 })
        if (label && !isTerm(item.deadline)) throw Object.assign(new Error('Informe o prazo de execução (em Informações do serviço) antes de abrir a OS da etiqueta.'), { status: 400 })
        const existing = item.orderCode && store.orders.find((entry) => entry.offerId === item.id)
        if (existing?.inventoryConsumption || existing?.materialsCheckedAt) return existing
        if (item.orderCode && !existing) { const error = new Error('OS vinculada não encontrada.'); error.status = 409; throw error }
        // A proposal generated before the planned times and resources became mandatory still needs them to become an OS.
        const problem = existing ? '' : stagePlanProblem(serviceSettings(item).stages, item.resources) || serviceChoicesProblem(item.resources)
        if (problem) throw Object.assign(new Error(`${problem} Preencha nos detalhes da oferta antes de aceitar.`), { status: 400 })
        // Lançamento retroativo: an offer entered with an earlier "Data da solicitação" opens its OS on that same day, with
        // nothing asked again on the acceptance; the real moment of the entry is kept in registeredAt.
        const now = new Date(), orderDay = retroactiveOrderDay(item), retroactive = Boolean(orderDay), delivery = existing ? null : deliveryOf(item, orderDay)
        const opened = existing || { code: nextCode('OS', [...store.orders, ...(store.cancelledOrders || [])]), offerId: item.id, createdAt: retroactive ? dayMoment(orderDay, now) : now.toISOString(), ...(retroactive ? { registeredAt: now.toISOString() } : {}), ...(purchaseOrderNumber ? { purchaseOrderNumber } : {}), ...(entryInvoiceNumber ? { entryInvoiceNumber } : {}), createdBy: request.adminId ?? null, status: 'Em andamento', company: item.company, cnpj: item.cnpj, ...(contractOf(item) ? { contract: contractOf(item) } : {}), ...(hasOwnTitle(item) ? { title: item.title } : {}), service: item.service, description: item.description, ...(item.itemDescription ? { itemDescription: item.itemDescription } : {}), labelNumber: item.labelNumber, ...(item.labelWithoutNumber ? { labelWithoutNumber: true } : {}), quantity: item.quantity, quantityUnit: quantityUnitOf(item.quantityUnit), deadline: item.deadline, requestedAt: item.requestedAt, attachments: [...item.attachments], resources: item.resources, proposal: label ? labelPlaceholderProposal(item) : orderProposal(item.proposal), ...(label ? { labelQuote: { pending: true, openedAt: new Date().toISOString(), openedByName: request.adminName || 'Administrador', estimate: labelEstimate(item.resources) } } : {}) }
        const created = delivery ? withDeliveryDay(opened, delivery) : opened
        await checkOrderMaterials(pool, created, store)
        created.materialsCheckedAt = new Date().toISOString()
        if (!existing) { Object.assign(created, pieceTracking(store, created)); recordOrderEvent(created, 'order_created', request.adminName, [label ? `OS ${String(item.labelNumber ?? '').trim() ? `da etiqueta ${item.labelNumber}` : 'de etiqueta sem número'} aberta sem proposta (${item.code || item.id}): o orçamento é gerado no fim, com as horas e o material usados.` : `OS gerada a partir da proposta aceita (${item.code || item.id}).`, purchaseOrderNumber ? `Nº do pedido de compra: ${purchaseOrderNumber}.` : 'Sem pedido de compra.', entryInvoiceNumber ? `Nota de entrada: ${entryInvoiceNumber}.` : 'Sem nota de entrada.', delivery?.text, retroactive ? `Lançamento retroativo: data da OS ${brDay(orderDay)}.` : ''].filter(Boolean).join(' ')); store.orders.unshift(created) }
        else {
          if (purchaseOrderNumber && !existing.purchaseOrderNumber) existing.purchaseOrderNumber = purchaseOrderNumber
          if (entryInvoiceNumber && !existing.entryInvoiceNumber) existing.entryInvoiceNumber = entryInvoiceNumber
        }
        item.orderCode = created.code
        item.status = 'accepted'
        // From here on the number is on the OS.
        delete item.purchaseOrderNumber
        if (created.labelQuote) item.labelQuote = { pending: created.labelQuote.pending }
        item.resources = created.resources
        return created
      })
      if (!order) return response.status(409).json({ message: 'Gere a proposta em PDF antes de aceitar a oferta.' })
      // An offer from before its client was registered with it (2026-12-23).
      await keepOrderClient(accounts, Array.isArray(order) ? order[0] : order, actorOf(request))
      response.status(201).json(Array.isArray(order) ? { item: order[0], items: order } : { item: order })
    } catch (error) { handleError(response, error) }
  })
  // Cotação principal (server/quoteChoice.js). What comes from outside the offer: the registered client, for the names read in a
  // PDF, and the stock, for the materials the system takes back from a quote.
  const quoteHelpers = async (request) => {
    const clients = accounts ? await accounts.clients() : [], inventory = pool ? (await pool.query('SELECT id, name, unit, quantity_kg AS quantity FROM inventory_materials'))[0] : null
    return (store, offer) => {
      const client = () => registeredClient(clients, offer.cnpj)
      return {
        people: { requesters: (names) => registerOfferRequesters(store, client(), names.slice(0, maxOfferRequesters), actorOf(request)).fields, buyer: (name) => registerOfferContact(store, 'buyers', client(), name, actorOf(request)) },
        resize: (target, quantity) => resizePerPiece(store, target, quantity, inventory),
        refresh: inventory ? (materials) => materialsStock(materials, inventory) : null,
      }
    }
  }
  const offerOf = (store, id) => store.offers.find((entry) => entry.id === id) || (() => { throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 }) })()
  // Any quote of the offer becomes the main one, at any time. `takeData`: the system takes the data of the quote or stays as it is.
  configured.post('/offers/:id/quotes/:quoteId/main', requireAdmin, async (request, response) => {
    try {
      const helpers = await quoteHelpers(request)
      const offer = await changeOffer(request, (store) => {
        const item = offerOf(store, request.params.id)
        return chooseQuote(store, item, request.params.quoteId, { takeData: request.body?.takeData, byName: request.adminName || null, helpers: helpers(store, item) })
      })
      response.json({ item: withoutHistory(withoutQuoteDocuments(offer)) })
    } catch (error) { handleError(response, error) }
  })
  // The main quote stays the same and the system takes its data.
  configured.post('/offers/:id/quote-data', requireAdmin, async (request, response) => {
    try {
      const helpers = await quoteHelpers(request)
      const offer = await changeOffer(request, (store) => {
        const item = offerOf(store, request.params.id), quote = currentQuote(item)
        if (String(request.body?.quote || '') !== String(quote?.key || '')) throw Object.assign(new Error('A cotação desta oferta mudou. Atualize a página e confira novamente.'), { status: 409 })
        return takeMainQuoteData(store, item, { byName: request.adminName || null, helpers: helpers(store, item) })
      })
      response.json({ item: withoutHistory(withoutQuoteDocuments(offer)) })
    } catch (error) { handleError(response, error) }
  })
  // An offer accepted by mistake: while nothing happened in the OS, the acceptance is undone. A material that left the
  // stock for it (what is on its table, or what left by itself before 2026-12-18) comes back (an entry "Estorno de OS"), the
  // offer returns to "Proposta gerada" and the OS is not erased: it is kept as cancelled, out of the lists, and its number is
  // never reused.
  configured.post('/offers/:id/unaccept', requireAdmin, async (request, response) => {
    let connection
    // What stops undoing the acceptance of one OS. `requestPrefix` names the material requests of the OS (all of the offer
    // when it has one item).
    const undoBlockers = async (store, order, requestPrefixes) => {
      let operation = order.operation || null
      if (pool) {
        if (!connection) { connection = await pool.getConnection(); await connection.beginTransaction() }
        const [rows] = await connection.execute('SELECT data FROM order_operations WHERE order_code = ? FOR UPDATE', [order.code])
        operation = rows.length ? (typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data) : null
      }
      const blockers = []
      if (operation && (operation.startedAt || operation.activeSessions?.length || operation.activeSession || operation.status === 'completed' || Object.values(operation.stageCounts || {}).some((count) => Number(count) > 0))) blockers.push('o trabalho na OS já foi iniciado')
      if ((order.resources?.materials || []).some((material) => material.requestReceipt || material.requestReceipts?.length) || (store.materialRequestStatuses || []).some((status) => requestPrefixes.some((prefix) => String(status.id).startsWith(prefix)) && ['received', 'partially-received'].includes(status.status))) blockers.push('já foi recebido material de compra para a OS')
      if ((store.payables || []).some((row) => row.orderCode === order.code && !row.inactive)) blockers.push('há contas a pagar ligadas à OS')
      if ((store.receivables || []).some((row) => row.orderCode === order.code && !row.inactive)) blockers.push('há contas a receber ligadas à OS')
      if (order.extraCosts?.length) blockers.push('há custos adicionais lançados na OS')
      if (deliveredTo(store, order.code)) blockers.push('há material já entregue para a OS (devolva em Almoxarifado › Separado)')
      return blockers
    }
    // What left the stock with the number of this OS comes back (an entry "Estorno de OS").
    const returnStock = async (store, order, item) => {
      const returned = []
      if (connection) {
        // What is on its table, of both stocks, at what it cost; then whatever else left the factory stock with its number.
        const table = await clearTable(connection, store, order.code, { actor: { id: request.adminId, name: request.adminName || null }, destination: RETURNS[1] })
        returned.push(...table.map(({ materialId, name, unit, quantity }) => ({ materialId, name, unit, quantity })))
        const [moves] = await connection.execute("SELECT material_id AS materialId, movement_type AS type, SUM(quantity_kg) AS quantity FROM inventory_movements WHERE order_code = ? AND movement_type IN ('exit', 'entry') GROUP BY material_id, movement_type", [order.code])
        const net = new Map()
        for (const move of moves) net.set(move.materialId, (net.get(move.materialId) || 0) + (move.type === 'exit' ? 1 : -1) * Number(move.quantity))
        for (const [materialId, quantity] of net) {
          const amount = Number(quantity.toFixed(3))
          if (!(amount > 0)) continue
          const [[material]] = await connection.execute('SELECT id, name, unit, quantity_kg, unit_price FROM inventory_materials WHERE id = ? FOR UPDATE', [materialId])
          if (!material) continue
          const balance = Number((Number(material.quantity_kg) + amount).toFixed(3))
          await connection.execute('UPDATE inventory_materials SET quantity_kg = ? WHERE id = ?', [balance, materialId])
          await connection.execute("INSERT INTO inventory_movements (material_id, movement_type, quantity_kg, unit_price_kg, balance_after_kg, destination, order_code, notes) VALUES (?, 'entry', ?, ?, ?, ?, ?, ?)", [materialId, amount, Number(material.unit_price), balance, 'Estorno de OS', order.code, `Estorno da ${order.code}: aceite da oferta ${item.code} desfeito.`])
          returned.push({ materialId, name: material.name, unit: material.unit, quantity: amount })
        }
      }
      return returned
    }
    // The OS is kept as cancelled, out of the lists; the offer keeps the record of the acceptance undone.
    const cancelOrder = (store, item, order, returned, at, byName) => {
      recordOrderEvent(order, 'order_cancelled', byName, `Aceite desfeito: OS cancelada${returned.length ? `; devolvido ao estoque: ${returned.map((row) => `${row.name} ${formatQuantity(row.quantity, row.unit)}`).join(', ')}` : ''}.`)
      store.cancelledOrders ||= []
      store.cancelledOrders.push({ ...order, cancelledAt: at, cancelledBy: request.adminId, cancelledByName: byName, returnedMaterials: returned })
      store.orders = store.orders.filter((entry) => entry !== order)
      item.acceptHistory = [...(item.acceptHistory || []), { orderCode: order.code, acceptedAt: order.createdAt, undoneAt: at, undoneBy: request.adminId, undoneByName: byName, ...(order.offerItem ? { itemId: order.offerItem.id } : {}) }]
    }
    const cleanMaterials = (resources) => ({ ...resources, materials: (resources?.materials || []).map(({ inventoryConsumedQuantity, inventoryConsumedCost, pricedQuantity, pricedCost, groupStockStatus, groupPurchaseQuantity, requestRejection, ...material }) => material) })
    // An offer with several items: the OS chosen in the dialog ("Quais itens terão o aceite desfeito?", `orderCodes`) are
    // undone; the others stay. A screen of the previous version (no `orderCodes`) undoes one acceptance as before: the one
    // of the OS sent (`orderCode`, from Ver OS), or the last one. The offer goes back to "Proposta gerada" only when no item
    // keeps an OS.
    const undoItems = async (store, item) => {
      const orders = store.orders.filter((entry) => entry.offerId === item.id && entry.offerItem)
      if (!orders.length) throw Object.assign(new Error('Esta oferta não tem uma OS para desfazer.'), { status: 409 })
      const chosen = Array.isArray(request.body?.orderCodes) ? [...new Set(request.body.orderCodes.map(String))] : null
      if (chosen && !chosen.length) throw Object.assign(new Error('Marque pelo menos uma OS para desfazer o aceite.'), { status: 400 })
      if (chosen?.some((code) => !orders.some((entry) => entry.code === code))) throw Object.assign(new Error('Esta OS não é desta oferta.'), { status: 409 })
      const sent = !chosen && request.body?.orderCode ? orders.find((entry) => entry.code === String(request.body.orderCode)) : null
      if (!chosen && request.body?.orderCode && !sent) throw Object.assign(new Error('Esta OS não é desta oferta.'), { status: 409 })
      const last = sent || orders.reduce((latest, entry) => String(entry.offerItem.acceptedAt || '') > String(latest.offerItem.acceptedAt || '') ? entry : latest)
      const batch = (chosen ? orders.filter((entry) => chosen.includes(entry.code)) : orders.filter((entry) => entry.offerItem.batch === last.offerItem.batch)).sort((left, right) => left.offerItem.index - right.offerItem.index)
      const requestIdsOf = (order) => (order.resources?.materials || []).map((material) => `${item.id}-${material.id}`)
      for (const order of batch) {
        const blockers = await undoBlockers(store, order, requestIdsOf(order))
        if (blockers.length) throw Object.assign(new Error(`Não é possível desfazer o aceite: ${blockers.join('; ')}. Confira a OS ${order.code}.`), { status: 409 })
      }
      const at = new Date().toISOString(), byName = request.adminName || 'Administrador'
      const returned = [], requestIds = []
      for (const order of batch) {
        const back = await returnStock(store, order, item)
        returned.push(...back)
        cancelOrder(store, item, order, back, at, byName)
        const target = findOfferItem(item, order.offerItem.id)?.item
        if (target && target.orderCode === order.code) {
          writeOfferItem(item, order.offerItem.id, { orderCode: null, resources: cleanMaterials(target.resources) })
          requestIds.push(...requestIdsOf({ resources: target.resources }))
        }
      }
      if (!itemOrderCodes(item).length) item.status = 'proposed'
      store.materialRequestStatuses = (store.materialRequestStatuses || []).filter((status) => !requestIds.includes(status.id))
      store.silentMaterialRequestIds = requestIds
      const codes = batch.map((order) => order.code)
      store.operationalNotifications = (store.operationalNotifications || []).filter((notice) => !codes.includes(notice.orderCode))
      item.updatedAt = at
      return { item, orderCode: codes.join(', '), orderCodes: codes, returned }
    }
    try {
      const result = await changeOffer(request, async (store) => {
        const item = store.offers.find((entry) => entry.id === request.params.id)
        if (!item) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 })
        if (isMultiItem(item)) return undoItems(store, item)
        const order = item.orderCode && store.orders.find((entry) => entry.code === item.orderCode && entry.offerId === item.id)
        if (!order) throw Object.assign(new Error('Esta oferta não tem uma OS para desfazer.'), { status: 409 })
        const blockers = await undoBlockers(store, order, [`${item.id}-`])
        if (blockers.length) throw Object.assign(new Error(`Não é possível desfazer o aceite: ${blockers.join('; ')}. Confira a OS ${order.code}.`), { status: 409 })
        const returned = await returnStock(store, order, item)
        const at = new Date().toISOString(), byName = request.adminName || 'Administrador'
        cancelOrder(store, item, order, returned, at, byName)
        item.orderCode = null
        // Orçamentos Nestlé keeps the PDC of the row: the cancelled OS gives it back to the offer.
        if (contractModelFor(item) === 'nestle' && order.purchaseOrderNumber) item.purchaseOrderNumber = order.purchaseOrderNumber
        // An etiqueta had no proposal: it goes back to "Em aberto", where "Abrir OS da etiqueta" is again.
        item.status = item.labelQuote ? 'review' : 'proposed'
        delete item.labelQuote
        // The offer goes back to before the acceptance: what the OS took from the stock is not on it anymore, and the
        // decisions taken on its material requests during the OS (purchase requested, refused) are cleared, so a new
        // acceptance starts from zero. The notices of the cancelled OS go away with it.
        item.resources = cleanMaterials(item.resources)
        const requestIds = (item.resources.materials || []).map((material) => `${item.id}-${material.id}`)
        store.materialRequestStatuses = (store.materialRequestStatuses || []).filter((status) => !requestIds.includes(status.id))
        store.silentMaterialRequestIds = requestIds
        store.operationalNotifications = (store.operationalNotifications || []).filter((notice) => notice.orderCode !== order.code)
        item.updatedAt = at
        return { item, orderCode: order.code, returned }
      }, { commit: () => connection?.commit(), rollback: () => connection?.rollback() })
      response.json(result)
    } catch (error) { handleError(response, error) }
    finally { connection?.release() }
  })
  return configured
}
