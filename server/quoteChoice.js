import { combinedResources, isMultiItem, itemProposal, offerItemList, offerLocked, proposalItemShares } from './offerItems.js'
import { hoursText, letterAmounts, osValueOf, proposalCosts, proposalPricing, quoteTotalOf, round2 } from './proposalMath.js'
import { inOrder, mainDifferences, quoteDifferences, shownDifferences, takeQuoteData } from './quoteData.js'
import { quoteOption, quotesOf, replaceProposal } from './quoteHistory.js'
import { documentNumber, quoteSpans } from './quoteStatus.js'
import { recordOrderEvent } from './orderHistory.js'
import { acceptedDays, termDays } from './executionTerm.js'
import { activeInvoices } from './partialBilling.js'
import { upperText } from './workText.js'

// Cotação principal (2026-12-14): an offer keeps every quote it had (server/quoteHistory.js) and any of them may be made the
// main one again, at any time, as many times as needed, always with the history of who did it. It goes back with its own
// number, date and PDF; the one that was valid goes to the history. Where the system is different from the quote, whoever
// chooses says if the system takes the data of the quote or stays as it is; kept, the screens go on showing what is different.
const fail = (message, status = 409, extra = null) => { throw Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) }) }
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')
const text = (value, limit) => { const result = String(value ?? '').trim(); if (result.length > limit) fail('Opção da proposta inválida.', 400); return result }

// The proposal saved with a generated document. Costs and hours come from the planned resources of the offer, not from the
// form: they cannot be edited in the proposal. The OS value is the total of the generated document, which is what the
// customer receives.
export function documentProposal({ item, option = {}, document, model, stages, generatedBy = null }) {
  const key = ['A', 'B', 'C', 'D'].includes(option.key) ? option.key : 'A'
  // An offer with several items sums all of them (server/offerItems.js); one item, its own resources as before.
  const costs = proposalCosts(combinedResources(item)), margin = Math.min(1000, Math.max(0, Number(option.margin) || 0)), discount = Math.min(100, Math.max(0, Number(option.discount) || 0))
  const pricing = proposalPricing({ ...costs, margin, discount, discountValue: option.discountValue })
  // The margin and discount chosen in the card describe the document only while it charges the OS value they produce;
  // a price list (Nestlé, Etiqueta) or an edited price states its own, so the real margin on the cost is kept instead.
  const pieces = offerItemList(item).reduce((total, entry) => total + (Number(entry.quantity) || 1), 0) || 1, close = (left, right) => Math.abs(left - right) <= Math.max(0.05, pieces * 0.005)
  const marginOver = (value) => pricing.serviceValue > 0 ? Math.round((value - pricing.serviceValue) / pricing.serviceValue * 1000) / 10 : margin
  // Desconto e juros of the models A and B (2026-12-22): the items have the price before the discount, so the margin is the
  // one of the items and the discount and the interest are the ones typed in the document.
  const adjusted = document.originalTotal != null, amounts = adjusted ? letterAmounts(document) : null
  const asChosen = adjusted ? close(amounts.original, pricing.grossValue) : close(document.total, pricing.osValue)
  const charged = adjusted
    ? { discount: amounts.discount, discountValue: amounts.discountValue, interest: amounts.interest, interestValue: amounts.interestValue, margin: asChosen ? margin : marginOver(amounts.original) }
    : { discount: asChosen ? pricing.discount : 0, discountValue: asChosen ? pricing.discountValue : 0, margin: asChosen ? margin : marginOver(document.total) }
  return {
    key, title: text(option.title, 80) || `Opção ${key}`, deadline: text(option.deadline, 80),
    serviceValue: pricing.serviceValue, osValue: document.total, ...charged, profit: round2(document.total - pricing.serviceValue),
    machine: hoursText(costs.machineHours), serviceTime: hoursText(costs.serviceHours), totalTime: hoursText(costs.totalHours), materials: costs.materials, labor: costs.labor,
    stages, kind: item.resources?.kind ?? 'service', layout: model, document, generatedAt: new Date().toISOString(), generatedBy,
  }
}
// The proposal of an offer with several items keeps the value of each item (the OS of each one charges its part).
export function withItemShares(offer, proposal) {
  return isMultiItem(offer) ? { ...proposal, items: proposalItemShares(offer, proposal) } : proposal
}
export const quoteStages = (offer) => isMultiItem(offer) ? combinedResources(offer).stages : offer.resources?.stages ?? offer.proposal?.stages ?? []

// What the proposal of an offer keeps only for the quotes of the offer: the OS takes the proposal without it.
const META = ['basis', 'option', 'spans', 'chosenAt', 'chosenByName', 'dataChoice', 'dataTakenAt', 'systemOnly']
export const orderProposal = (proposal) => Object.fromEntries(Object.entries(proposal || {}).filter(([key]) => !META.includes(key)))
// Editar OS writes its proposal back on the offer: what is only of the offer stays there.
export const withQuoteMeta = (proposal, offer) => ({ ...proposal, ...Object.fromEntries(META.filter((key) => offer.proposal?.[key] !== undefined).map((key) => [key, offer.proposal[key]])) })

// ---------- Which quotes may be the main one.
const ordersOf = (store, offer) => (store.orders || []).filter((order) => order.offerId === offer.id)
// '' when it may be chosen; otherwise why not.
function blockedReason(store, offer, quote) {
  if (offer.labelQuote || ordersOf(store, offer).some((order) => order.labelQuote)) return 'O orçamento da etiqueta é gerado em Serviços em andamento, com as horas e o material da OS.'
  if (offer.status === 'rejected') return 'Desfaça a recusa da oferta antes de trocar a cotação.'
  if (offer.status === 'creating') return 'Esta oferta ainda está sendo criada.'
  return quote?.document ? '' : 'Desta cotação só ficou guardado o PDF: para usar os valores dela, gere outra cotação.'
}

// The quotes of the offer for the screens (server/quoteHistory.js), each one with what is different from the system, and the
// OS that would change together.
export function quoteChoices(store, offer) {
  const { items, ...rest } = quotesOf(store, offer)
  const kept = new Map((offer.quoteHistory || []).map((quote) => [quote.id, quote]))
  return {
    ...rest,
    items: items.map((item) => {
      const quote = item.current ? offer.proposal : kept.get(item.id), blocked = item.current ? '' : blockedReason(store, offer, quote)
      const differences = !quote?.document || offer.labelQuote ? [] : item.current ? mainDifferences(offer) : quoteDifferences(offer, quote, true)
      // The acceptance of an offer with several items shows the part of each one in the quote the client approved.
      const shares = !blocked && quote?.document && isMultiItem(offer) ? proposalItemShares(offer, { ...quoteOption(quote), document: quote.document, osValue: quote.document.total }).map(({ id, osValue }) => ({ id, osValue })) : null
      return { ...item, choosable: !item.current && !blocked, ...(blocked ? { blocked } : {}), differences: shownDifferences(offer, differences), dataKept: Boolean(quote?.basis), ...(!blocked && quote?.document ? { executionDays: item.current ? { system: acceptedDays(offer), quote: acceptedDays(offer) } : quoteDays(offer, quote, differences) } : {}), ...(shares ? { shares } : {}) }
    }),
    orders: ordersOf(store, offer).map((order) => ({ code: order.code, invoices: activeInvoices(order).length, receivables: (store.receivables || []).filter((row) => row.orderCode === order.code && !row.inactive).length })),
  }
}

// ---------- The choice.
const documentDay = (document) => { const [, day, month, year] = String(document?.deliveryTerm ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || []; return year ? `${year}-${month}-${day}` : '' }
// The agreed deadline goes with the quote, unless the system stays with another requested deadline.
const agreedDeadline = (offer, quote, rows, taken) => rows.some((row) => row.field === 'deadline') && !taken ? offer.deadline : quoteOption({ option: quote.option }).deadline || documentDay(quote.document) || offer.deadline || ''

// Prazo de execução: how many days the acceptance of this quote counts, with the system as it is and with the data of the quote.
function quoteDays(offer, quote, rows) {
  const row = rows.find((item) => item.field === 'deadline'), days = (taken) => acceptedDays(row && taken ? { ...offer, deadline: row.was } : offer, { deadline: agreedDeadline(offer, quote, rows, taken) })
  return { system: days(false), quote: days(true) }
}

const name = (quote) => quote.number ? `nº ${quote.number}` : 'sem número'
const named = (proposal) => proposal ? { number: documentNumber(proposal.document), total: quoteTotalOf(proposal) } : null

// The OS already open: the value and the number become the ones of the quote; the costs, the stages and the agreed deadline
// of the OS stay. Nothing already billed or posted is touched. `same`: the quote is the same one, only its data were taken.
// `lead`: what started the change, said first in the history of the OS (a new proposal generated in Ver OS, 2026-12-22).
const OF_ORDER = ['serviceValue', 'materials', 'labor', 'machine', 'serviceTime', 'totalTime', 'stages', 'kind', 'strictProcess', 'deadline']
export function updateOrders(store, offer, { before = null, same = false, taken, byName, lead = '' }) {
  const orders = ordersOf(store, offer), at = new Date().toISOString()
  for (const order of orders) {
    const changes = []
    if (taken.some((row) => row.field === 'service')) {
      const service = offerItemList(offer).find((item) => order.offerItem ? item.id === order.offerItem.id : true)?.service
      if (service && service !== order.service) { changes.push(`Serviço: ${upperText(order.service)} → ${upperText(service)}`); order.service = service }
    }
    // Título da oferta (2026-12-16): the OS keeps the title of its offer.
    if (taken.some((row) => row.field === 'title') && (offer.title || '') !== (order.title || '')) {
      changes.push(`Título: ${upperText(order.title || order.service)} → ${upperText(offer.title || order.service)}`)
      if (offer.title) order.title = offer.title
      else delete order.title
    }
    for (const row of taken) if (['requester', 'buyer'].includes(row.field)) changes.push(`${row.label}: ${row.now || 'em branco'} → ${row.quoted || 'em branco'}`)
    order.updatedAt = at
    if (same) {
      if (changes.length) recordOrderEvent(order, 'quote_changed', byName, `Dados trocados pelos da cotação ${name(named(offer.proposal))}: ${changes.join('; ')}.`)
      continue
    }
    const own = order.offerItem ? itemProposal(offer, offer.proposal, order.offerItem.id) : offer.proposal
    const kept = Object.fromEntries(OF_ORDER.filter((key) => order.proposal?.[key] !== undefined).map((key) => [key, order.proposal[key]]))
    const osValue = osValueOf(own), cost = Number(kept.serviceValue) || 0, previous = { number: documentNumber(order.proposal?.document), total: osValueOf(order.proposal) }
    // A document with Desconto e juros (2026-12-22) keeps them: the margin is the one of its items, before them.
    const adjusted = own.document?.originalTotal != null && (Number(own.discountValue) > 0 || Number(own.interestValue) > 0), priced = adjusted ? round2(Number(own.document.originalTotal) / (Number(own.document.total) || 1) * osValue) : osValue
    order.proposal = { ...orderProposal(own), ...kept, osValue, profit: round2(osValue - cost), ...(cost > 0 ? { margin: Math.round((priced - cost) / cost * 1000) / 10, ...(adjusted ? {} : { discount: 0, discountValue: 0 }) } : {}) }
    // The OS has the date of the delivery; its offer goes on with the days it agreed.
    if (!order.offerItem) Object.assign(offer.proposal, order.proposal, termDays(offer.deadline) === null ? {} : { deadline: own.deadline })
    const now = { number: documentNumber(offer.proposal.document), total: osValue }
    recordOrderEvent(order, 'quote_changed', byName, `${lead ? `${lead} ` : ''}${before ? `Cotação ${name(previous)} (${money(previous.total)}) trocada pela ${name(now)} (${money(now.total)}).` : `Cotação ${name(now)} (${money(now.total)}) escolhida.`}${changes.length ? ` ${changes.join('; ')}.` : ''}`)
  }
}

// `takeData`: true, the system takes the data of the quote; false, it stays as it is. Asked only when something is different.
// `helpers`: see takeQuoteData.
export function chooseQuote(store, offer, quoteId, { takeData, byName = null, helpers } = {}) {
  const quote = (offer.quoteHistory || []).find((item) => item.id === quoteId) || fail('Cotação não encontrada. Atualize a página e escolha novamente.', 404)
  const reason = blockedReason(store, offer, quote)
  if (reason) fail(reason)
  const differences = quoteDifferences(offer, quote, true), rows = differences.filter((row) => !inOrder(offer, row))
  if (rows.length && typeof takeData !== 'boolean') fail('Esta cotação tem dados diferentes dos do sistema: escolha se o sistema fica com os dados dela ou como está.', 409, { code: 'QUOTE_DATA', differences: shownDifferences(offer, differences) })
  const taken = takeData ? rows : [], before = named(offer.proposal), at = new Date().toISOString()
  if (taken.length) takeQuoteData(offer, quote, taken, helpers)
  // A quote from before 1.0.47 does not say the option it was made with: the one chosen for the offer stands for it.
  const option = quote.option || offer.proposalDraft?.options?.find((item) => item.key === offer.proposalDraft.selectedKey) || quoteOption(offer.proposal || {})
  const { document } = quote
  const proposal = {
    ...withItemShares(offer, documentProposal({ item: offer, option: { ...option, deadline: agreedDeadline(offer, quote, differences, taken.length > 0) }, document, model: document.model, stages: quoteStages(offer), generatedBy: quote.generatedByName })),
    generatedAt: quote.generatedAt, ...(quote.option ? { option: quote.option } : {}), ...(quote.basis ? { basis: quote.basis } : {}),
    spans: [...quoteSpans(quote), { from: at, to: null }], chosenAt: at, chosenByName: byName, dataChoice: !differences.length ? 'same' : taken.length === differences.length ? 'quote' : taken.length ? 'part' : 'system',
  }
  offer.quoteHistory = offer.quoteHistory.filter((item) => item !== quote)
  replaceProposal(offer, proposal, byName)
  if (offerLocked(offer)) updateOrders(store, offer, { before, taken, byName })
  else offer.status = 'proposed'
  offer.updatedAt = at
  return offer
}

// "Usar os dados da cotação no sistema": the main quote stays the same; the system is corrected by it.
export function takeMainQuoteData(store, offer, { byName = null, helpers } = {}) {
  if (!offer.proposal?.document) fail('Esta oferta não tem cotação válida.')
  const reason = blockedReason(store, offer, offer.proposal)
  if (reason) fail(reason)
  const rows = mainDifferences(offer).filter((row) => !inOrder(offer, row))
  if (!rows.length) fail('Os dados do sistema já são os desta cotação. Atualize a página.')
  takeQuoteData(offer, offer.proposal, rows, helpers)
  const { document } = offer.proposal, at = new Date().toISOString()
  const deadline = rows.some((row) => row.field === 'deadline') ? agreedDeadline(offer, offer.proposal, rows, true) : offer.proposal.deadline
  if (offerLocked(offer)) updateOrders(store, offer, { same: true, taken: rows, byName })
  else {
    const { systemOnly: _corrected, ...meta } = offer.proposal
    offer.proposal = { ...meta, ...withItemShares(offer, documentProposal({ item: offer, option: { ...quoteOption(offer.proposal), deadline }, document, model: document.model, stages: quoteStages(offer), generatedBy: offer.proposal.generatedBy })), generatedAt: offer.proposal.generatedAt }
  }
  Object.assign(offer.proposal, { dataTakenAt: at }, offer.proposal.chosenAt ? { dataChoice: 'quote' } : {})
  offer.updatedAt = at
  return offer
}
