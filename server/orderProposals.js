import express from 'express'
import { readStore, changeOffer } from './offers.js'
import { buildDraft, claimNestleNumber, claimQuoteNumber, clientOfOffer, fromSaved, normalizeDocument, ownQuoteNumber, paymentClientView, proposalSettings, remember, rememberClientPaymentDays, savedTitle, usedNestleNumbers } from './proposalDocuments.js'
import { renderProposalDocument } from './proposalPdf.js'
import { amountWithPercent, letterAmounts, osValueOf, proposalCosts, proposalPricing, quoteTotalOf } from './proposalMath.js'
import { combinedResources, extraItems, offerLocked } from './offerItems.js'
import { documentProposal, quoteStages, updateOrders, withItemShares } from './quoteChoice.js'
import { quoteOption, replaceProposal } from './quoteHistory.js'
import { quoteBasis } from './quoteData.js'
import { documentNumber } from './quoteStatus.js'
import { contractModelFor } from './contractTables.js'
import { labelQuoteModels } from './labelQuotes.js'
import { describeOrderChanges, realChangedFields } from './orderHistory.js'
import { actorOf } from './registryHistory.js'
import { adminIdentity } from './accounts.js'
import { todayBahia } from './payableRules.js'

// Propostas da OS (2026-12-22): from Ver OS a new proposal is generated at any time, "do zero" (the data of the OS and the
// price worked out again from its materials and hours, with the gross profit accepted) or with the proposal of now as the
// model (the same text, today's date). The new one becomes the proposal of the offer and of every OS of it: the Valor da OS
// changes, the one before stays in the history of the quotes and nothing already billed or posted changes. The Nestlé and the
// Belgo (etiqueta) keep their own model; an etiqueta OS makes its quote in the flow of the etiqueta (server/labelQuotes.js).
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')
const json = (value) => typeof value === 'string' ? JSON.parse(value) : value
const modelNames = { 'model-a': 'Modelo A', 'model-b': 'Modelo B', nestle: 'Nestlé FS-3055', etiqueta: 'Etiqueta' }

function orderAndOffer(store, code) {
  const order = (store.orders || []).find((item) => item.code === code) || fail('OS não encontrada.', 404)
  const offer = (store.offers || []).find((item) => item.id === order.offerId) || fail('A oferta desta OS não foi encontrada.', 404)
  return { order, offer }
}

// Which models the new proposal of the OS may have: the Nestlé and the Belgo stay in their own sheet; the others, the letters.
export function orderProposalKind(order, offer) {
  if (order.labelQuote) return { kind: 'label', models: labelQuoteModels(order) }
  const model = offer?.proposal?.document?.model
  const contract = contractModelFor({ cnpj: order.cnpj || offer?.cnpj, labelNumber: order.labelNumber, labelWithoutNumber: order.labelWithoutNumber })
  if (model === 'nestle' || (!model && contract === 'nestle')) return { kind: 'nestle', models: ['nestle'] }
  if (model === 'etiqueta' || (!model && contract === 'etiqueta')) return { kind: 'etiqueta', models: ['etiqueta'] }
  return { kind: 'letter', models: ['model-a', 'model-b'] }
}

// The offer as the OS has it now: client, title, items and their materials and hours come from the OS (of each item).
export function orderSource(store, offer) {
  const orders = new Map((store.orders || []).filter((item) => item.offerId === offer.id).map((item) => [item.code, item]))
  const fields = (order) => order ? Object.fromEntries(['service', 'quantity', 'quantityUnit', 'resources'].filter((key) => order[key] !== undefined).map((key) => [key, structuredClone(order[key])])) : {}
  const main = orders.get(offer.orderCode)
  return {
    ...offer,
    ...(main ? { company: main.company ?? offer.company, cnpj: main.cnpj ?? offer.cnpj, labelNumber: main.labelNumber ?? offer.labelNumber, ...(main.title ? { title: main.title } : {}), ...fields(main) } : {}),
    ...(extraItems(offer).length ? { extraItems: extraItems(offer).map((item) => ({ ...item, ...fields(orders.get(item.orderCode)) })) } : {}),
  }
}

// The gross profit the client accepted: the one of the option of the proposal of now.
const acceptedMargin = (offer) => Math.min(1000, Math.max(0, Number(quoteOption(offer.proposal || {}).margin) || 0))

// The proposal of the OS of now, for the section Propostas of Ver OS.
export function orderProposalView(store, order, offer) {
  const { kind, models } = orderProposalKind(order, offer)
  const document = offer.proposal?.document || null
  const pending = kind === 'label' && Boolean(order.labelQuote?.pending)
  return { kind, models, pending, current: document ? { model: document.model, number: documentNumber(document), total: quoteTotalOf(offer.proposal), usable: models.includes(document.model) } : null, osValue: osValueOf(order.proposal) }
}

// What the history of the proposal says of a document: its model, number and value, with the discount and the interest.
function documentText(document, total) {
  if (!document) return `Valor ${money(total)}`
  const amounts = document.originalTotal != null ? letterAmounts(document) : null
  return [`${modelNames[document.model] || 'Proposta'}${documentNumber(document) ? ` nº ${documentNumber(document)}` : ''}`, amounts && (amounts.discountValue || amounts.interestValue) ? `Valor original ${money(amounts.original)}` : '', amounts?.discountValue ? `Desconto ${amountWithPercent(amounts.discountValue, amounts.discount)}${document.showDiscount === false ? ', não exibido no PDF' : ''}` : '', amounts?.interestValue ? `Juros ${amountWithPercent(amounts.interestValue, amounts.interest)}${document.showInterest === false ? ', não exibidos no PDF' : ''}` : '', `${amounts && (amounts.discountValue || amounts.interestValue) ? 'Valor final' : 'Valor'} ${money(total ?? document.total)}`].filter(Boolean).join(' · ')
}

// The "i" of Propostas: who did what with the proposal of the OS, and when. The quotes of the offer (generated, chosen
// again, replaced, sent by e-mail), what the OS registered when its quote changed and the edits of the proposal in Editar OS.
export function orderProposalHistory(store, order, offer, operationEvents = []) {
  const entries = []
  const quotes = [...(offer.proposal ? [{ ...offer.proposal, generatedByName: offer.proposal.generatedBy, total: quoteTotalOf(offer.proposal) }] : []), ...(offer.quoteHistory || [])]
  for (const quote of quotes) {
    if (quote.generatedAt) entries.push({ at: quote.generatedAt, byName: quote.generatedByName || null, action: 'Proposta gerada', lines: [documentText(quote.document, quote.total)] })
    if (quote.chosenAt) entries.push({ at: quote.chosenAt, byName: quote.chosenByName || null, action: 'Cotação escolhida como principal', lines: [documentText(quote.document, quote.total)] })
  }
  for (const email of offer.proposalEmails || []) entries.push({ at: email.sentAt, byName: email.sentByName || null, action: 'Proposta enviada por e-mail', lines: [[(email.to || []).join(', '), email.subject].filter(Boolean).join(' · ')].filter(Boolean) })
  for (const event of order.auditEvents || []) {
    if (!['quote_changed', 'label_quote_generated'].includes(event.type)) continue
    // The change of the quote of the OS happens together with the generation (or the choice) of the quote: one line only.
    const gap = (entry) => Math.abs(Date.parse(entry.at) - Date.parse(event.at))
    const same = entries.filter((entry) => !entry.merged && ['Proposta gerada', 'Cotação escolhida como principal'].includes(entry.action) && gap(entry) < 5000).sort((left, right) => gap(left) - gap(right))[0]
    if (same) same.merged = true
    if (same) { same.lines.push(event.details); same.action = /^Nova proposta gerada na OS/.test(event.details) ? 'Nova proposta gerada na OS' : /^Novo orçamento da etiqueta/.test(event.details) ? 'Novo orçamento da etiqueta gerado na OS' : event.type === 'label_quote_generated' ? 'Orçamento da etiqueta gerado' : same.action; continue }
    entries.push({ at: event.at, byName: event.employeeName || null, action: event.type === 'label_quote_generated' ? 'Orçamento da etiqueta gerado' : 'Proposta da OS alterada', lines: [event.details] })
  }
  for (const event of operationEvents) {
    if (event.type !== 'order_edited' || !realChangedFields(event.changes).includes('proposal')) continue
    const lines = describeOrderChanges({ changed: ['proposal'], before: { proposal: event.changes.before?.proposal }, after: { proposal: event.changes.after?.proposal } })
    if (lines.length) entries.push({ at: event.at, byName: event.employeeName || null, action: 'Proposta alterada em Editar OS', lines })
  }
  return entries.filter((entry) => entry.at).map(({ merged: _merged, ...entry }) => entry).sort((left, right) => String(right.at).localeCompare(String(left.at)))
}

export default function createOrderProposalsRouter({ pool, requireAdmin, accounts = null }) {
  const router = express.Router()
  router.use(['/orders/:code/proposals', '/orders/:code/proposal-draft', '/orders/:code/proposal-document', '/orders/:code/proposal-history'], requireAdmin, (request, _response, next) => { const actor = adminIdentity(request); if (actor) { request.adminId = actor.id; request.adminName = actor.name } next() })
  const handle = (task) => async (request, response) => {
    try { await task(request, response) } catch (error) {
      if (!error.status) console.error('Falha na proposta da OS:', error)
      response.status(error.status || 500).json({ message: error.status ? error.message : 'Não foi possível concluir a operação da proposta da OS.' })
    }
  }
  // The operation events of the OS: in MySQL, or kept in the OS itself when there is no pool.
  async function eventsOf(order) {
    if (!pool?.execute) return order.operationEvents || []
    const [rows] = await pool.execute('SELECT data FROM order_operation_events WHERE order_code = ? ORDER BY seq', [order.code])
    return rows.map((row) => json(row.data)).filter(Boolean)
  }

  router.get('/orders/:code/proposals', handle(async (request, response) => {
    const store = await readStore()
    const { order, offer } = orderAndOffer(store, request.params.code)
    response.set('Cache-Control', 'no-store').json(orderProposalView(store, order, offer))
  }))

  router.get('/orders/:code/proposal-history', handle(async (request, response) => {
    const store = await readStore()
    const { order, offer } = orderAndOffer(store, request.params.code)
    response.set('Cache-Control', 'no-store').json({ items: orderProposalHistory(store, order, offer, await eventsOf(order)) })
  }))

  // `base`: "fresh" (do zero) or "current" (the proposal of now as the model). `number`: "keep" or "new".
  router.get('/orders/:code/proposal-draft', handle(async (request, response) => {
    const store = await readStore()
    const { order, offer } = orderAndOffer(store, request.params.code)
    const { kind, models } = orderProposalKind(order, offer)
    if (kind === 'label') fail('O orçamento da etiqueta é gerado com as horas e o material da OS.', 409)
    const model = String(request.query.model || '')
    if (!models.includes(model)) fail('Modelo de proposta inválido para esta OS.')
    const settings = proposalSettings(store), source = orderSource(store, offer), client = await clientOfOffer(accounts, source)
    const pricing = proposalPricing({ ...proposalCosts(combinedResources(source)), margin: acceptedMargin(offer) })
    const deadline = offer.proposal?.deadline || order.proposal?.deadline || offer.deadline
    const fresh = await buildDraft({ model, store, offer: { ...source, proposalScope: request.query.base === 'fresh' ? '' : source.proposalScope }, value: pricing.grossValue, deadline, client })
    // The proposal of now is the model only in its own model: another model chosen in the window starts from zero.
    const saved = offer.proposal?.document, asModel = request.query.base === 'current' && saved?.model === model
    const own = request.query.number === 'keep' ? ownQuoteNumber(offer, model) : null
    // As the model: what was typed in it, with today's date and the number chosen. Desconto e juros start at zero.
    const base = asModel ? { ...fromSaved(saved, settings), ...savedTitle(saved, source), date: todayBahia(), usage: fresh.usage, ...(model === 'nestle' ? { number: fresh.number } : { quoteNumber: fresh.quoteNumber }) } : fresh
    const { discountValue: _discount, interestValue: _interest, showDiscount: _showDiscount, showInterest: _showInterest, originalTotal: _original, total: _total, ...draft } = base
    if (own) Object.assign(draft, model === 'nestle' ? { number: own } : { quoteNumber: own })
    response.set('Cache-Control', 'no-store').json({ draft, settings, paymentClient: paymentClientView(client), ...(own ? { ownNumber: own } : {}), ...(model === 'nestle' ? { usedNumbers: usedNestleNumbers(store, offer.id) } : {}), current: { osValue: osValueOf(offer.proposal), number: documentNumber(saved) } })
  }))

  router.post('/orders/:code/proposal-document', handle(async (request, response) => {
    const { model, document: input, assignments, repeatNumber, keepNumber, base } = request.body || {}
    const before = await readStore()
    const { order, offer } = orderAndOffer(before, request.params.code)
    const { kind, models } = orderProposalKind(order, offer)
    if (kind === 'label') fail('O orçamento da etiqueta é gerado com as horas e o material da OS.', 409)
    if (!models.includes(model)) fail('Modelo de proposta inválido para esta OS.')
    if (!offerLocked(offer)) fail('A oferta desta OS não está aceita.', 409)
    const document = await normalizeDocument(model, input, before)
    await renderProposalDocument(document)
    const byName = request.adminName || null
    const updated = await changeOffer(request, (store) => {
      const { offer: item } = orderAndOffer(store, request.params.code)
      if (keepNumber !== true || documentNumber(document) !== ownQuoteNumber(item, model)) {
        claimQuoteNumber(store, document)
        claimNestleNumber(store, document, item.id, repeatNumber)
      }
      const option = { ...quoteOption(item.proposal || {}), margin: acceptedMargin(item), deadline: item.proposal?.deadline || item.deadline }
      const previous = item.proposal ? { number: documentNumber(item.proposal.document), total: osValueOf(item.proposal) } : null
      const proposal = withItemShares(item, documentProposal({ item, option, document, model, stages: quoteStages(item), generatedBy: byName }))
      replaceProposal(item, proposal, byName)
      item.proposal.basis = quoteBasis(item)
      updateOrders(store, item, { before: previous, taken: [], byName, lead: `Nova proposta gerada na OS ${base === 'fresh' ? 'do zero' : 'com a anterior como modelo'}.` })
      remember(store, model, document, assignments)
      item.updatedAt = new Date().toISOString()
      return item
    }, undefined, offer.id)
    await rememberClientPaymentDays({ accounts, offer: updated, document, actor: actorOf(request) })
    const store = await readStore()
    const found = orderAndOffer(store, request.params.code)
    response.json({ order: found.order, offer: found.offer, view: orderProposalView(store, found.order, found.offer) })
  }))
  return router
}
