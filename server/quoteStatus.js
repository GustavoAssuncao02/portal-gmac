import { quoteTotalOf } from './proposalMath.js'

// What the screens say about the quote of an offer (2026-12-12, OF-2026-0117): which one is valid, if it was already sent, by
// whom, and, when none is valid any more, the last one that was. Shared with the browser: no server-only module here.
export const documentNumber = (document) => String((document?.model === 'nestle' ? document.number : document?.model === 'etiqueta' ? document.labelNumber : document?.quoteNumber) ?? '').trim()

// The PDF of a quote sent by e-mail is kept with the e-mail: "Proposta-13588.pdf", "FS-3055-2022952.pdf", "Etiqueta-5319.pdf".
const sentPdf = /^(Proposta|FS-3055|Etiqueta)-(\d[\w.-]*)\.pdf$/i
const sentModels = { proposta: null, 'fs-3055': 'nestle', etiqueta: 'etiqueta' }
export function sentQuoteOf(attachment) {
  const match = String(attachment?.name || '').match(sentPdf)
  return match ? { model: sentModels[match[1].toLowerCase()], number: match[2] } : null
}

// The last e-mail that took this quote. The number of a Nestlé form or of an etiqueta may be of several quotes of the offer:
// an e-mail is of the quote that was valid when it left. One without the PDF of the portal (the file was attached by hand,
// with another name) goes by the moment alone.
// `spans`: a quote that stopped being valid and was chosen again (server/quoteChoice.js) was valid more than once.
export const quoteSpans = ({ generatedAt, replacedAt, spans }) => spans?.length ? spans : [{ from: generatedAt || null, to: replacedAt || null }]
export const validWhen = (quote, at) => quoteSpans(quote).some(({ from, to }) => (!from || at >= from) && (!to || at <= to))
const took = (email, number) => { const quotes = (email.attachments || []).map(sentQuoteOf).filter(Boolean); return !quotes.length || quotes.some((quote) => quote.number === number) }
export function sentEmail(offer, { number, generatedAt, replacedAt, spans }) {
  return (offer.proposalEmails || []).filter((email) => took(email, number) && validWhen({ generatedAt, replacedAt, spans }, email.sentAt))
    .sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)))[0] || null
}
const withEmail = (offer, quote) => {
  const email = sentEmail(offer, quote)
  return { ...quote, sentAt: email?.sentAt || null, sentByName: email?.sentByName || null, sentTo: email?.to || [] }
}

// What a confirmation names: another quote generated in the meantime is asked again.
export const quoteKey = (proposal) => String(proposal?.generatedAt || 'sem-data')

// The quote that is valid today.
export function currentQuote(offer) {
  const proposal = offer?.proposal
  if (!proposal || proposal.labelQuotePending) return null
  return withEmail(offer, { key: quoteKey(proposal), number: documentNumber(proposal.document), model: proposal.document?.model || null, total: quoteTotalOf(proposal), generatedAt: proposal.generatedAt || null, generatedByName: proposal.generatedBy || null, ...(proposal.spans ? { spans: proposal.spans } : {}), ...(proposal.chosenAt ? { chosenAt: proposal.chosenAt, chosenByName: proposal.chosenByName || null } : {}) })
}

// Without a valid quote, the last one the offer had: from the history or, when it was lost before the history existed, from
// the e-mail that took it.
export function lastQuote(offer) {
  if (!offer || offer.proposal) return null
  const [quote] = offer.quoteHistory || []
  if (quote) return withEmail(offer, { number: quote.number ?? documentNumber(quote.document), model: quote.model ?? quote.document?.model ?? null, total: quote.total ?? null, generatedAt: quote.generatedAt || null, generatedByName: quote.generatedByName || null, replacedAt: quote.replacedAt || null, replacedByName: quote.replacedByName || null, ...(quote.spans ? { spans: quote.spans } : {}) })
  const email = [...(offer.proposalEmails || [])].filter((item) => (item.attachments || []).some(sentQuoteOf)).sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)))[0]
  if (!email) return null
  return { ...sentQuoteOf(email.attachments.find(sentQuoteOf)), total: null, generatedAt: null, generatedByName: null, replacedAt: null, replacedByName: null, sentAt: email.sentAt, sentByName: email.sentByName || null, sentTo: email.to || [] }
}
