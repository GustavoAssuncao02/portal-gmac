import express from 'express'
import { readStore, changeOffer } from './offers.js'
import { seedProposalNoticeDefaults } from './accounts.js'
import { addNotification } from './notificationEvents.js'
import { buildDraft, claimNestleNumber, claimQuoteNumber, clientOfOffer, documentProposal, fromSaved, normalizeDocument, ownQuoteNumber, paymentClientView, proposalSettings, remember, rememberClientPaymentDays, savedTitle, usedNestleNumbers } from './proposalDocuments.js'
import { actorOf } from './registryHistory.js'
import { renderProposalDocument } from './proposalPdf.js'
import { osValueOf, proposalCosts, proposalMargins, quoteTotalOf, round2 } from './proposalMath.js'
import { stageMinutes } from './pieces.js'
import { stageLabel } from './serviceStages.js'
import { recordOrderEvent } from './orderHistory.js'
import { coveredQuantity, coverOrderIncrease, trimPriced, updateMaterialGroups } from './orderMaterials.js'
import { consumedCost } from './separationRules.js'
import { formatQuantity, materialUnit, validQuantityFor } from './materialUnits.js'
import { CHARGE_SITUATIONS, chargedParts, chargeSituationNames, labelApproved, labelApprovedText, labelLetterPricing, labelPlaceholderProposal, partsHours, partsText, sameParts, sheetSituationOf, tidyParts, withdrawLabelApproval } from './labelQuoteRules.js'
import { contractModelFor } from './contractTables.js'
import { sheetHourlyRate } from './stageLabor.js'
import { replaceProposal } from './quoteHistory.js'
import { billingDeferred } from './partialBilling.js'

// "Aguardando NF-e" of an etiqueta OS (labelQuoteRules.js): once the operators finish every piece, the window of the OS
// shows the hours really worked and the material used. The material is corrected there (nothing leaves the stock, as in
// Editar OS; what had left it by itself until 2026-12-18 and was not used returns); then the quote is generated in one of the proposal models with those numbers, sent by
// e-mail (proposalEmails.js, "Medição de etiqueta") and the OS is concluded with the receivable of the quote's value.
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const kg = (value) => Number(Number(value).toFixed(3))
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const json = (value) => typeof value === 'string' ? JSON.parse(value) : value
export const labelQuoteWaiting = 'O orçamento da etiqueta é feito depois que os operadores concluem todas as peças.'

function labelOrder(store, code) {
  const order = (store.orders || []).find((item) => item.code === code)
  if (!order?.labelQuote) fail('OS de etiqueta não encontrada.', 404)
  return order
}

// What left the stock for the OS when it was opened, until 2026-12-18 (nothing in a new OS). A material not linked to the
// stock never had anything taken from it.
const fromStock = (material) => material.inventoryId == null ? 0 : Number(material.inventoryConsumedQuantity ?? (Number(material.quantity) - (Number(material.purchaseQuantity) || 0))) || 0

// Real hours of each stage, from the time the operators spent on it, with the machine or service planned for the stage
// (the same name the offer's labor used, so the proposal models put it on the same line of their price list).
export function realLabor(order, operation) {
  return Object.entries(stageMinutes(operation)).map(([code, minutes]) => ({ code, stage: stageLabel(code), resource: order.resources?.stageResources?.[code]?.name || stageLabel(code), hours: round2(minutes / 60) })).filter((row) => row.hours > 0)
}

export const realHours = (order, operation) => Object.fromEntries(realLabor(order, operation).map((row) => [row.code, row.hours]))

// Models of the quote (2026-12-07): the letters A and B and the Etiqueta sheet; the Nestlé sheet only for a Nestlé client.
export const labelQuoteModels = (order) => ['model-a', 'model-b', ...(contractModelFor({ cnpj: order?.cnpj }) === 'nestle' ? ['nestle'] : []), 'etiqueta']

export function labelQuoteView(order, operation, offer) {
  const estimate = order.labelQuote?.estimate || {}
  const real = realLabor(order, operation)
  const codes = [...new Set([...(order.resources?.stages || []), ...real.map((row) => row.code)])]
  const versions = order.labelQuote?.versions || []
  return {
    order: { code: order.code, offerId: order.offerId, service: order.service, company: order.company, cnpj: order.cnpj, labelNumber: order.labelNumber, labelWithoutNumber: order.labelWithoutNumber === true, quantity: order.quantity, quantityUnit: order.quantityUnit, deadline: order.proposal?.deadline || order.deadline },
    completed: operation?.status === 'completed', concluded: Boolean(operation?.completionAcknowledgedAt), models: labelQuoteModels(order),
    approved: labelApproved(order) ? { at: order.labelQuote.approved.at, byName: order.labelQuote.approved.byName } : null, deferred: billingDeferred(order, operation),
    hours: codes.map((code) => { const realHours = real.find((row) => row.code === code)?.hours || 0; return { code, stage: stageLabel(code), resource: order.resources?.stageResources?.[code]?.name || '', estimatedHours: round2((Number(estimate.stages?.[code] ?? order.resources?.stageTimes?.[code]) || 0) / 60), realHours, charged: chargedParts(order, code, realHours) } }),
    materials: (order.resources?.materials || []).map((material) => ({ id: material.id, name: material.name, detail: material.detail || '', unit: materialUnit(material.unit), estimated: Number(estimate.materials?.[material.id] ?? material.requestedQuantity ?? material.quantity) || 0, quantity: Number(material.quantity) || 0, fromStock: fromStock(material), pending: Number(material.purchaseQuantity) || 0, linked: material.inventoryId != null })),
    quote: { pending: Boolean(order.labelQuote?.pending), generatedAt: order.labelQuote?.generatedAt || null, generatedByName: order.labelQuote?.generatedByName || null, total: order.labelQuote?.pending ? null : quoteTotalOf(order.proposal), document: order.labelQuote?.pending ? null : order.proposal?.document ? { model: order.proposal.document.model, number: order.proposal.document.quoteNumber || order.proposal.document.labelNumber || order.proposal.document.number || '' } : null, versions },
    emails: (offer?.proposalEmails || []).map(({ id, sentAt, sentByName, subject, to }) => ({ id, sentAt, sentByName, subject, to })),
  }
}

// The hourly rate a letter model charges for a stage, as an offer does (server/stageLabor.js): the line of the client's
// sheet for a stage of a sheet, otherwise the machine or labor service registered today, otherwise the rate the OS had.
function stageRate(store, order, code) {
  const sheet = sheetHourlyRate(store, code)
  if (sheet != null) return { rate: sheet, rateSource: 'sheet' }
  const choice = order.resources?.stageResources?.[code]
  const machine = choice?.type === 'machine'
  const registered = choice ? ((machine ? store.machines : store.laborServices) || []).find((item) => String(item.id) === String(choice.id)) : null
  if (Number(registered?.hourlyRate) > 0) return { rate: Number(registered.hourlyRate), rateSource: machine ? 'machine' : 'service' }
  const entry = (order.resources?.laborEntries || []).find((row) => row.stageCode === code)
  return Number(entry?.hourlyRate) > 0 ? { rate: Number(entry.hourlyRate), rateSource: 'order' } : { rate: 0, rateSource: null }
}

// What the letter models need to price the quote: the hours charged of each stage with its rate, the material at the price
// of the OS, the gross profit of the options of the offers and the surcharges of the situations.
export function labelLetterCalc(store, order, view) {
  const lines = view.hours.map((row) => ({ code: row.code, stage: row.stage, resource: row.resource || row.stage, ...stageRate(store, order, row.code), parts: row.charged.filter((part) => part.hours > 0) })).filter((line) => line.parts.length)
  const materials = (order.resources?.materials || []).filter((item) => Number(item.quantity) > 0).map((item) => ({ name: [item.name, item.detail].filter(Boolean).join(' '), quantity: Number(item.quantity) || 0, unit: materialUnit(item.unit), unitPrice: Number(item.unitPrice) || 0, total: round2((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)) }))
  const margins = proposalMargins(store.orders || [], store.offers || []).map(({ key, margin }) => ({ key, margin }))
  return { lines, materials, materialsTotal: proposalCosts(order.resources || {}).materials, margins, surcharges: proposalSettings(store).surcharges }
}

// A change in what the quote was made with (material, hours charged) discards the quote already generated and the approval
// ("Etiqueta aprovada") of the values from before. An OS concluded without billing had that quote: it is concluded again.
function discardQuote(store, order, operation, byName) {
  const offer = store.offers.find((item) => item.id === order.offerId)
  const discarded = !order.labelQuote.pending
  const undeferred = Boolean(billingDeferred(order, operation))
  const withdrawn = withdrawLabelApproval(order, realHours(order, operation)) && !undeferred
  delete order.billingDeferred
  order.labelQuote = { ...order.labelQuote, pending: true, ...(discarded ? { discardedAt: new Date().toISOString() } : {}) }
  order.proposal = { ...labelPlaceholderProposal({ ...order, deadline: order.proposal?.deadline || order.deadline }), strictProcess: order.proposal?.strictProcess ?? true }
  if (offer) {
    offer.resources = structuredClone(order.resources)
    if (discarded) replaceProposal(offer, null, byName)
    offer.labelQuote = { pending: true }
    offer.updatedAt = new Date().toISOString()
  }
  order.updatedAt = new Date().toISOString()
  return { discarded, withdrawn, undeferred }
}
const discardText = ({ discarded, withdrawn, undeferred }) => `${discarded ? ' O orçamento gerado antes foi descartado.' : ''}${withdrawn ? ' A etiqueta voltou para “Não faturado”.' : ''}${undeferred ? ' A OS deixou de estar concluída sem faturar.' : ''}`
const effectsOf = (result) => ({ changed: result.changed, discarded: Boolean(result.discarded), withdrawn: Boolean(result.withdrawn), undeferred: Boolean(result.undeferred) })

// The hours of one stage as "Não faturado" sends them: one to six situations, each with hours from 0 to 10 000.
function chargedInput(parts, stage) {
  if (!Array.isArray(parts) || !parts.length || parts.length > CHARGE_SITUATIONS.length) fail(`${stage}: informe as horas a cobrar.`)
  return tidyParts(parts.map((part) => {
    if (!CHARGE_SITUATIONS.includes(part?.situation)) fail(`${stage}: situação da hora inválida.`)
    const hours = Number(part.hours)
    if (part.hours === '' || part.hours == null || !Number.isFinite(hours) || hours < 0 || hours > 10000) fail(`${stage}: informe as horas a cobrar (${chargeSituationNames[part.situation].toLowerCase()}).`)
    return { situation: part.situation, hours: round2(hours) }
  }))
}

// The hours to charge sent by the window: changes the OS and returns what changed, one text per stage.
function chargeHours(order, operation, sent) {
  const view = labelQuoteView(order, operation)
  const charged = { ...order.labelQuote.charged }, lines = []
  for (const entry of sent) {
    const row = view.hours.find((item) => item.code === entry?.code) || fail('Etapa da OS não encontrada. Abra a janela novamente.', 409)
    const parts = chargedInput(entry.parts, row.stage)
    if (sameParts(parts, row.charged)) continue
    lines.push(`${row.stage}: ${partsText(row.charged)} → ${partsText(parts)}`)
    charged[row.code] = parts
  }
  if (lines.length) order.labelQuote = { ...order.labelQuote, charged }
  return lines
}
const hoursEvent = (order, byName, lines, effects = {}) => recordOrderEvent(order, 'label_hours_adjusted', byName, `Horas cobradas no orçamento da etiqueta: ${lines.join('; ')}.${discardText(effects)}`)
const materialsEvent = (order, byName, lines, effects = {}) => recordOrderEvent(order, 'label_materials_adjusted', byName, `Material consumido corrigido para o orçamento da etiqueta: ${lines.join('; ')}.${discardText(effects)}`)
const sentHours = (body) => Array.isArray(body?.hours) && body.hours.length <= 200 ? body.hours : fail('Informe as horas a cobrar.')
const sentMaterials = (body) => Array.isArray(body?.materials) ? body.materials : fail('Informe o material consumido.')

// `accounts` (optional): the client of the OS, whose payment term fills the letter models and is learned from them.
export default function createLabelQuotesRouter({ pool, inventoryPool = pool, requireAdmin, accounts = null }) {
  const router = express.Router()
  router.use(['/orders/:code/label-quote', '/orders/:code/label-quote-draft', '/orders/:code/label-quote-document', '/orders/:code/label-quote/materials', '/orders/:code/label-quote/hours'], requireAdmin)
  const handle = (task) => async (request, response) => {
    try { await task(request, response) } catch (error) {
      if (!error.status) console.error('Falha no orçamento da etiqueta:', error)
      response.status(error.status || 500).json({ message: error.status ? error.message : 'Não foi possível concluir a operação do orçamento da etiqueta.' })
    }
  }
  async function operationOf(order) {
    if (!pool?.execute) return order.operation || null
    const [rows] = await pool.execute('SELECT data FROM order_operations WHERE order_code = ?', [order.code])
    return rows.length ? json(rows[0].data) : order.operation || null
  }
  // Material and quote change only while the OS waits for its NF-e: every piece done, OS not concluded yet. `anyTime`: a new
  // quote asked in Propostas of Ver OS (2026-12-22), also after the conclusion; what was already billed does not change.
  function assertWaiting(operation, { anyTime = false } = {}) {
    if (operation?.status !== 'completed') fail(labelQuoteWaiting, 409)
    if (operation.completionAcknowledgedAt && !anyTime) fail('Esta OS já foi concluída: o orçamento da etiqueta não pode mais mudar.', 409)
  }

  // The stock takes part only when a material linked to it changes: its transaction ends with the change of the OS.
  function stockTransaction() {
    let connection = null
    return {
      current: () => connection,
      async open() {
        if (connection) return
        if (!inventoryPool?.getConnection) fail('O banco de estoque precisa estar disponível para ajustar o material.', 503)
        connection = await inventoryPool.getConnection()
        await connection.beginTransaction()
      },
      options: { commit: () => connection?.commit(), rollback: () => connection?.rollback() },
      release: () => connection?.release(),
    }
  }
  // The material really used. Less than what had left the stock returns to it ("Devolução da OS"); more takes nothing from
  // the stock (what it lacks stays pending purchase, as in Editar OS). Changes the OS and returns what changed, one text per
  // material.
  async function useMaterials(store, order, sent, stock) {
    const materials = order.resources?.materials || []
    const previous = structuredClone(materials)
    const lines = []
    for (const entry of sent) {
      const material = materials.find((item) => item.id === entry?.id) || fail('Material da OS não encontrado. Abra a janela novamente.', 409)
      const quantity = Number(entry.quantity), unit = materialUnit(material.unit)
      if (entry.quantity === '' || entry.quantity == null || !Number.isFinite(quantity) || quantity < 0 || quantity > 1e9) fail(`${material.name}: informe a quantidade consumida.`)
      if (!validQuantityFor(quantity, unit)) fail(`${material.name}: material contado por unidade aceita só quantidades inteiras.`)
      if (kg(quantity) === kg(material.quantity)) continue
      const taken = fromStock(material)
      if (material.inventoryId != null) await stock.open()
      lines.push(`${material.name}: ${formatQuantity(material.quantity, unit)} → ${formatQuantity(quantity, unit)}`)
      if (quantity >= taken) {
        const pending = kg(Math.max(0, quantity - coveredQuantity(material)))
        Object.assign(material, { quantity: kg(quantity), purchaseQuantity: pending })
        if (material.inventoryId != null) material.stockStatus = pending > 0 ? quantity > pending ? 'partial' : 'missing' : 'available'
        trimPriced(material)
        continue
      }
      // Less than what the stock gave: the difference goes back to it.
      const connection = stock.current()
      const back = kg(taken - quantity)
      const [[item]] = await connection.execute('SELECT id, quantity_kg, unit_price FROM inventory_materials WHERE id = ? FOR UPDATE', [material.inventoryId])
      if (item) {
        const balance = kg(Number(item.quantity_kg) + back)
        await connection.execute('UPDATE inventory_materials SET quantity_kg = ? WHERE id = ?', [balance, item.id])
        await connection.execute(`INSERT INTO inventory_movements (material_id, movement_type, quantity_kg, unit_price_kg, balance_after_kg, destination, order_code, notes)
                                  VALUES (?, 'entry', ?, ?, ?, ?, ?, ?)`, [item.id, back, Number(item.unit_price), balance, 'Devolução da OS', order.code, `Material consumido corrigido no orçamento da etiqueta: ${formatQuantity(material.quantity, unit)} → ${formatQuantity(quantity, unit)}.`])
        const summary = order.inventoryConsumption?.materials?.find((row) => row.inventoryId === material.inventoryId)
        if (summary) summary.balance = balance
      }
      // What goes back leaves the real cost of the OS at the average price of what it had taken.
      Object.assign(material, { quantity: kg(quantity), inventoryConsumedQuantity: kg(quantity), inventoryConsumedCost: Number((consumedCost(material) * quantity / taken).toFixed(4)), stockAvailable: kg(quantity), purchaseQuantity: 0, stockStatus: 'available' })
      trimPriced(material)
    }
    if (lines.length) {
      await coverOrderIncrease(stock.current(), order, previous, store)
      updateMaterialGroups(order)
    }
    return lines
  }
  // The window after a change: the OS as it was saved.
  async function savedView(code, operation) {
    const store = await readStore()
    const order = labelOrder(store, code)
    return labelQuoteView(order, operation, store.offers.find((item) => item.id === order.offerId))
  }

  router.get('/orders/:code/label-quote', handle(async (request, response) => {
    const store = await readStore()
    const order = labelOrder(store, request.params.code)
    response.set('Cache-Control', 'no-store').json(labelQuoteView(order, await operationOf(order), store.offers.find((item) => item.id === order.offerId)))
  }))

  // "Salvar material": what was really used (useMaterials). A quote already generated is discarded: it was made with the old
  // quantities.
  router.put('/orders/:code/label-quote/materials', handle(async (request, response) => {
    const sent = sentMaterials(request.body)
    const before = await readStore()
    const operation = await operationOf(labelOrder(before, request.params.code))
    assertWaiting(operation)
    const stock = stockTransaction()
    try {
      const result = await changeOffer(request, async (store) => {
        const order = labelOrder(store, request.params.code)
        const lines = await useMaterials(store, order, sent, stock)
        if (!lines.length) return { changed: false }
        const effects = discardQuote(store, order, operation, request.adminName)
        materialsEvent(order, request.adminName, lines, effects)
        return { changed: true, ...effects }
      }, stock.options, labelOrder(before, request.params.code).offerId)
      response.json({ ...await savedView(request.params.code, operation), ...effectsOf(result) })
    } finally { stock.release() }
  }))

  // "Salvar horas" (2026-12-07): the hours to charge of each stage, the real ones by default; changed, or divided by
  // situation, here. The real time of the operators is not touched. A quote already generated is discarded, as with the material.
  router.put('/orders/:code/label-quote/hours', handle(async (request, response) => {
    const sent = sentHours(request.body)
    const before = await readStore()
    const operation = await operationOf(labelOrder(before, request.params.code))
    assertWaiting(operation)
    const result = await changeOffer(request, (store) => {
      const order = labelOrder(store, request.params.code)
      const lines = chargeHours(order, operation, sent)
      if (!lines.length) return { changed: false }
      const effects = discardQuote(store, order, operation, request.adminName)
      hoursEvent(order, request.adminName, lines, effects)
      return { changed: true, ...effects }
    }, undefined, labelOrder(before, request.params.code).offerId)
    response.json({ ...await savedView(request.params.code, operation), ...effectsOf(result) })
  }))

  // "Salvar orçamento" (2026-12-29): the hours and the material as they are in the window, saved together and approved. The OS
  // goes to "Etiqueta aprovada", where the PDF is generated and sent, and whoever has "Etiquetas aprovadas" on is told (not
  // the person who saved). Saved again without any change, nothing happens and nobody is told twice.
  router.post('/orders/:code/label-quote/approval', handle(async (request, response) => {
    const hours = sentHours(request.body), materials = sentMaterials(request.body)
    const before = await readStore()
    const operation = await operationOf(labelOrder(before, request.params.code))
    assertWaiting(operation)
    const persons = accounts?.people ? await accounts.people() : []
    const stock = stockTransaction()
    try {
      const result = await changeOffer(request, async (store) => {
        const order = labelOrder(store, request.params.code)
        const hourLines = chargeHours(order, operation, hours), materialLines = await useMaterials(store, order, materials, stock)
        const changed = hourLines.length > 0 || materialLines.length > 0
        if (!changed && labelApproved(order)) return { changed, saved: false }
        const undone = billingDeferred(order, operation)
        const { discarded, undeferred = Boolean(undone) } = changed ? discardQuote(store, order, operation, request.adminName) : {}
        delete order.billingDeferred
        if (hourLines.length) hoursEvent(order, request.adminName, hourLines)
        if (materialLines.length) materialsEvent(order, request.adminName, materialLines)
        const at = new Date().toISOString(), byName = request.adminName || 'Administrador'
        const view = labelQuoteView(order, operation)
        // Every stage keeps the hours approved, also the ones equal to the real time, which may still be corrected.
        order.labelQuote = { ...order.labelQuote, charged: Object.fromEntries(view.hours.map((row) => [row.code, row.charged])), approved: { at, by: request.adminId ?? null, byName } }
        order.updatedAt = at
        const worked = view.hours.filter((row) => partsHours(row.charged) > 0).map((row) => `${row.stage} ${partsText(row.charged)}`)
        const used = view.materials.filter((row) => row.quantity > 0).map((row) => `${row.name} ${formatQuantity(row.quantity, row.unit)}`)
        recordOrderEvent(order, 'label_quote_approved', request.adminName, `${labelApprovedText}. Horas a cobrar: ${worked.join('; ') || 'nenhuma'}. Material: ${used.join('; ') || 'nenhum'}.${discardText({ discarded, undeferred })}`)
        seedProposalNoticeDefaults(store, persons)
        const number = String(order.labelNumber ?? '').trim()
        addNotification(store, { type: 'label-approved', at, orderCode: order.code, offerId: order.offerId, authorId: request.adminId ?? null, employeeName: byName, title: labelApprovedText, description: `Orçamento ${number ? `da etiqueta ${number}` : 'de etiqueta'} salvo · ${order.company}` })
        return { changed, saved: true, discarded }
      }, stock.options, labelOrder(before, request.params.code).offerId)
      response.json({ ...await savedView(request.params.code, operation), changed: result.changed, saved: result.saved, discarded: Boolean(result.discarded) })
    } finally { stock.release() }
  }))

  // The form of the quote, in the chosen model: the hours charged of each stage (the real time unless changed in "Não
  // faturado"), material as used in the OS. The sheets put each situation in their column; the letters A and B come with
  // the price of those hours (labelLetterCalc), which the form recalculates with the gross profit chosen.
  router.get('/orders/:code/label-quote-draft', handle(async (request, response) => {
    const store = await readStore()
    const order = labelOrder(store, request.params.code)
    const operation = await operationOf(order)
    const model = String(request.query.model || '')
    if (!labelQuoteModels(order).includes(model)) fail('Modelo de orçamento inválido.')
    const view = labelQuoteView(order, operation)
    const letter = !['nestle', 'etiqueta'].includes(model)
    const laborEntries = view.hours.flatMap((row) => row.charged.filter((part) => part.hours > 0).map((part) => ({ stageCode: row.code, resource: row.resource || row.stage, hours: part.hours, situation: sheetSituationOf(part.situation), chargeSituation: part.situation })))
    const source = { ...order, resources: { ...order.resources, laborEntries } }
    const client = await clientOfOffer(accounts, order)
    const saved = order.labelQuote.pending ? null : order.proposal?.document
    const reopened = saved?.model === model && !request.query.fresh
    const calc = letter ? labelLetterCalc(store, order, view) : null
    const savedMargin = Number(saved?.labelPricing?.margin)
    const margin = reopened && saved?.labelPricing && Number.isFinite(savedMargin) ? savedMargin : calc?.margins[0]?.margin ?? 0
    const value = letter ? labelLetterPricing({ lines: calc.lines, materials: calc.materialsTotal, margin, surcharges: calc.surcharges }).total : order.labelQuote.pending ? 0 : osValueOf(order.proposal)
    const fresh = await buildDraft({ model, store, offer: source, client, value, deadline: order.proposal?.deadline || order.deadline })
    if (fresh.usage) fresh.usage = fresh.usage.map((item) => ({ ...item, source: item.kind === 'labor' ? 'Horas cobradas da OS' : 'Consumido na OS' }))
    if (letter) fresh.labelPricing = { margin }
    const draft = reopened ? { ...fromSaved(saved, proposalSettings(store)), ...savedTitle(saved, source), date: fresh.date, ...(fresh.quoteNumber ? { quoteNumber: fresh.quoteNumber } : {}), ...(model === 'nestle' ? { number: fresh.number } : {}), ...(letter ? { labelPricing: { margin } } : {}), usage: fresh.usage } : fresh
    // A new quote from Propostas of Ver OS may keep the number of the one before ("keep").
    const offer = store.offers.find((item) => item.id === order.offerId), own = request.query.number === 'keep' && offer ? ownQuoteNumber(offer, model) : null
    if (own) Object.assign(draft, model === 'nestle' ? { number: own } : { quoteNumber: own })
    response.set('Cache-Control', 'no-store').json({ draft, settings: proposalSettings(store), paymentClient: paymentClientView(client), ...(own ? { ownNumber: own } : {}), ...(calc ? { labelCalc: calc } : {}), ...(model === 'nestle' ? { usedNumbers: usedNestleNumbers(store, order.offerId) } : {}) })
  }))

  router.post('/orders/:code/label-quote-document', handle(async (request, response) => {
    const { model, document: input, assignments, repeatNumber, keepNumber, fromProposals } = request.body || {}
    const before = await readStore()
    const operation = await operationOf(labelOrder(before, request.params.code))
    assertWaiting(operation, { anyTime: fromProposals === true })
    if (!labelQuoteModels(labelOrder(before, request.params.code)).includes(model)) fail('Modelo de orçamento inválido.')
    const document = await normalizeDocument(model, input, before, { labelOptional: labelOrder(before, request.params.code).labelWithoutNumber === true })
    await renderProposalDocument(document)
    await changeOffer(request, (store) => {
      const order = labelOrder(store, request.params.code)
      const offer = store.offers.find((item) => item.id === order.offerId)
      const number = String((model === 'nestle' ? document.number : document.quoteNumber) ?? '').trim()
      if (keepNumber !== true || !offer || number !== ownQuoteNumber(offer, model)) {
        claimQuoteNumber(store, document)
        claimNestleNumber(store, document, order.offerId, repeatNumber)
      }
      const proposal = { ...documentProposal({ item: order, option: { key: 'A', title: 'Etiqueta', deadline: order.proposal?.deadline || order.deadline }, document, model, stages: order.resources?.stages || [], generatedBy: request.adminName || null }), strictProcess: order.proposal?.strictProcess ?? true }
      const version = { model, number: document.quoteNumber || document.labelNumber || document.number || '', total: document.total, generatedAt: proposal.generatedAt, generatedByName: request.adminName || 'Administrador' }
      order.proposal = proposal
      order.labelQuote = { ...order.labelQuote, pending: false, generatedAt: version.generatedAt, generatedByName: version.generatedByName, versions: [...(order.labelQuote.versions || []), version] }
      // The offer carries the same proposal: its PDF and its e-mail are the ones of every proposal.
      if (offer) { replaceProposal(offer, structuredClone(proposal), request.adminName); offer.labelQuote = { pending: false, generatedAt: version.generatedAt }; offer.updatedAt = version.generatedAt }
      remember(store, model, document, assignments)
      order.updatedAt = version.generatedAt
      recordOrderEvent(order, 'label_quote_generated', request.adminName, `${fromProposals === true ? 'Novo orçamento da etiqueta gerado na OS' : 'Orçamento da etiqueta gerado'}${version.number ? ` (nº ${version.number})` : ''}: ${money(document.total)}.`)
    }, undefined, labelOrder(before, request.params.code).offerId)
    const store = await readStore()
    const order = labelOrder(store, request.params.code)
    const paymentRegistered = await rememberClientPaymentDays({ accounts, offer: order, document, actor: actorOf(request) })
    response.json({ ...labelQuoteView(order, operation, store.offers.find((item) => item.id === order.offerId)), paymentRegistered })
  }))
  return router
}
