import { randomUUID } from 'node:crypto'
import { quoteTotalOf } from './proposalMath.js'
import { currentQuote, documentNumber, sentQuoteOf, sentEmail, validWhen } from './quoteStatus.js'
import { mainDifferences, shownDifferences } from './quoteData.js'

// Histórico das cotações (2026-12-11): a new quote used to erase the one before it. Now the offer keeps every quote that was
// replaced, or discarded by a change in the offer, in `quoteHistory` (the newest first), with its whole document, so the PDF
// of each one is built again as it was. The "i" beside the Nº da cotação in Ver OS lists them.
// Every place that changes the proposal of an offer goes through replaceProposal, so none of them loses a quote. `byName`: who
// did it, shown with the quote that is no longer valid.
// `option` and `basis` (server/quoteData.js): the option it was made with and what the system had then, for the quote to be
// chosen again as the main one (server/quoteChoice.js).
export function replaceProposal(offer, proposal, byName = null) {
  const { document, generatedAt, generatedBy, basis, spans } = offer.proposal || {}, at = new Date().toISOString()
  // A proposal from before the models has no document of its own: it stays in the list without a PDF. The placeholder of an
  // etiqueta still without its quote was never a quote.
  if (document || generatedAt) offer.quoteHistory = [{ id: randomUUID(), generatedAt: generatedAt || null, generatedByName: generatedBy || null, total: quoteTotalOf(offer.proposal), replacedAt: at, replacedByName: byName, document: document || null, ...(document ? { option: quoteOption(offer.proposal) } : {}), ...(basis ? { basis } : {}), ...(spans ? { spans: spans.map((span) => span.to ? span : { ...span, to: at }) } : {}) }, ...(offer.quoteHistory || [])]
  offer.proposal = proposal
}

// The option a quote was made with. Chosen again, the margin of the proposal is worked out again over the costs of today.
export const quoteOption = ({ option, key, title, deadline, margin, discount, discountValue }) => option || { key, title, deadline, margin, discount, ...(discountValue != null ? { discountValue } : {}) }

// A change that makes the quote no longer valid (2026-12-12): correcting a letter of the description of OF-2026-0117 erased a
// quote the client already had, and nobody noticed. The change is only made when the person confirmed it for this quote
// (`confirmed`, its quoteKey); otherwise it is refused and the screen asks. Confirmed, the quote goes to the history.
// `systemOnly`: for a change that may stay only in the system, what the window shows (server/systemOnlyChange.js).
export function discardProposal(offer, { confirmed, byName, systemOnly = null } = {}) {
  if (!offer.proposal) return false
  const quote = currentQuote(offer)
  if (quote && String(confirmed || '') !== quote.key) {
    const day = (at) => new Date(at).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })
    const what = `${quote.number ? `A cotação nº ${quote.number}` : 'A proposta'}${quote.sentAt ? `, enviada em ${day(quote.sentAt)}` : quote.generatedAt ? `, gerada em ${day(quote.generatedAt)}` : ''}`
    throw Object.assign(new Error(`Nada foi salvo. ${what}, deixaria de valer com esta mudança. Atualize a página (F5) e faça a mudança novamente para confirmar.`), { status: 409, extra: { code: 'QUOTE_DISCARD', quote, ...(systemOnly ? { systemOnly } : {}) } })
  }
  replaceProposal(offer, null, byName)
  offer.status = 'review'
  return true
}

// The list of the offers goes to every screen: the documents of the old quotes and the data each quote was made with stay on
// the server; `differences` says what the valid one has of different from the system (server/quoteData.js).
// A quote recovered only by its number (`number` and `model` of its own) has no document.
export function withoutQuoteDocuments(offer) {
  const next = { ...offer }
  if (offer.proposal?.basis || offer.proposal?.chosenAt) {
    const { basis: _basis, ...proposal } = offer.proposal
    next.proposal = { ...proposal, differences: shownDifferences(offer, mainDifferences(offer)) }
  }
  if (offer.quoteHistory) next.quoteHistory = offer.quoteHistory.map(({ document, basis: _basis, option: _option, ...quote }) => ({ ...quote, number: documentNumber(document) || quote.number || '', model: document?.model || quote.model || null }))
  return next
}

const documentName = (document, offer) => ({ nestle: `FS-3055-${document.number}`, etiqueta: `Etiqueta-${document.labelNumber || offer.orderCode || offer.code}` }[document.model] || `Proposta-${document.quoteNumber}`)
export const quoteFileName = (document, offer) => `${(document ? documentName(document, offer) : `Proposta-${offer.code}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`

// Quotes replaced before this day were erased: only the ones sent by e-mail can still be shown.
const KEPT_SINCE = '2026-12-12T03:00:00.000Z'

// Every quote of the offer, the current one first and then the newest: { id, number, model, total, generatedAt,
// generatedByName, current, sentAt, sentByName, file: { url, name } | null }.
export function quotesOf(store, offer) {
  const api = `/api/offers/${encodeURIComponent(offer.id)}`
  const view = ({ document, basis: _basis, option: _option, ...quote }, url) => ({ ...quote, number: documentNumber(document) || quote.number || '', model: document?.model || quote.model || null, current: false, sentAt: null, sentByName: null, file: document ? { url, name: quoteFileName(document, offer) } : null })
  const current = offer.proposal?.document ? { ...view({ id: 'current', generatedAt: offer.proposal.generatedAt || null, generatedByName: offer.proposal.generatedBy || null, total: quoteTotalOf(offer.proposal), document: offer.proposal.document, spans: offer.proposal.spans, ...(offer.proposal.chosenAt ? { chosenAt: offer.proposal.chosenAt, chosenByName: offer.proposal.chosenByName || null } : {}) }, `${api}/proposal.pdf`), current: true } : null
  const known = [...(current ? [current] : []), ...(offer.quoteHistory || []).map((quote) => view(quote, `${api}/quotes/${quote.id}/pdf`))]
  // The quote of an etiqueta already kept a line of each version, without its document.
  for (const order of (store.orders || []).filter((item) => item.offerId === offer.id)) for (const version of order.labelQuote?.versions || []) {
    if (!known.some((quote) => quote.generatedAt === version.generatedAt)) known.push({ id: `version-${version.generatedAt}`, number: String(version.number ?? '').trim(), model: version.model, total: version.total ?? null, generatedAt: version.generatedAt, generatedByName: version.generatedByName || null, current: false, sentAt: null, sentByName: null, file: null })
  }
  // The portal attaches only the quote of the offer itself (`proposal`); a PDF attached by hand may be of another one.
  const elsewhere = (number) => (store.offers || []).some((item) => item.id !== offer.id && [item.proposal, ...(item.quoteHistory || [])].some((quote) => documentNumber(quote?.document) === number))
  const emails = [...(offer.proposalEmails || [])].sort((a, b) => String(a.sentAt).localeCompare(String(b.sentAt)))
  for (const email of emails) for (const attachment of email.attachments || []) {
    const carried = sentQuoteOf(attachment)
    if (!carried) continue
    const { model, number } = carried
    const file = { url: `${api}/proposal-emails/${encodeURIComponent(email.id)}/files/${encodeURIComponent(attachment.id)}`, name: attachment.name }
    // The same number may be of several quotes: the e-mail carried the one that was valid then or, without it, the last one
    // generated before it.
    const same = known.filter((quote) => quote.number === number && (!quote.generatedAt || quote.generatedAt <= email.sentAt)).sort((a, b) => String(b.generatedAt || '').localeCompare(String(a.generatedAt || '')))
    const sent = same.find((quote) => validWhen(quote, email.sentAt)) || same[0]
    if (sent) { sent.file ||= file; sent.sentAt ||= email.sentAt; sent.sentByName ||= email.sentByName || null; continue }
    if (!attachment.proposal && elsewhere(number)) continue
    known.push({ id: `email-${attachment.id}`, number, model, total: null, generatedAt: null, generatedByName: null, current: false, sentAt: email.sentAt, sentByName: email.sentByName || null, file })
  }
  // The file may have been attached by hand, with another name: the same rule as the offer screen (quoteStatus.js).
  for (const quote of known) {
    const email = !quote.sentAt && quote.generatedAt ? sentEmail(offer, quote) : null
    if (email) Object.assign(quote, { sentAt: email.sentAt, sentByName: email.sentByName || null })
  }
  const moment = (quote) => String(quote.generatedAt || quote.sentAt || '')
  return { items: known.sort((a, b) => Number(b.current) - Number(a.current) || moment(b).localeCompare(moment(a))).map(({ spans: _spans, ...quote }) => quote), olderMissing: String(offer.createdAt || '') < KEPT_SINCE }
}
