// Recusa de oferta com justificativa (2026-11-29). When the GMAC will not do a service ("Recusar"), the person refusing
// writes why (optional), so whoever passes the offers on to the clients can tell them: they get it in the bell (Ofertas
// recusadas, on by default for the CPFs of OPEN_OFFER_DEFAULT_CPFS) and read it in "Ver motivo" on the list. The
// client's refusal of a proposal ("Cliente recusou") has the same optional justification and "Ver motivo", but notifies
// nobody. Shared by the server and the screens (no Node imports here).
import { inAnalysis, offerStage } from './offerAnalysis.js'

export const REJECTION_TEXT_MAX = 2000
export const rejectionHint = 'Esta justificativa será usada para avisar o cliente.'

// Who may be refused: a manual or site offer being created, open for the team or in analysis, without an OS. After the
// proposal is generated it is the client who refuses ("Cliente recusou").
const REFUSABLE_ORIGINS = ['Inserida Manualmente', 'Site']
export const rejectable = (offer) => Boolean(offer) && !offer.orderCode && REFUSABLE_ORIGINS.includes(offer.origin) && ['creating', 'review'].includes(offer.status)
export const rejectableStatuses = (offer) => REFUSABLE_ORIGINS.includes(offer?.origin) ? ['creating', 'review', 'rejected'] : []

// The status a refused offer goes back to with "Desfazer recusa": the one it had (kept since 2026-11-29); an older refusal
// follows the old rule (a site offer refused before its creation finished goes back to creation).
export const rejectedFrom = (offer) => offer?.rejection?.fromStatus || (offer?.origin === 'Site' && !offer?.creationFinishedAt ? 'creating' : 'review')

// What "Ver motivo" shows: who refused (the GMAC or the client, with the option of the proposal and the reason chosen),
// when, by whom and the justification. null when the offer is not refused.
export function rejectionDetails(offer) {
  if (offer?.status !== 'rejected') return null
  const decline = offer.proposalDecline
  if (decline) return { client: true, key: decline.key || null, reason: decline.reason || null, justification: decline.note || '', at: decline.at || offer.rejectedAt || null, byName: decline.byName || null, editedAt: decline.editedAt || null, editedByName: decline.editedByName || null }
  const rejection = offer.rejection || {}
  return { client: false, key: null, reason: null, justification: rejection.justification || '', at: rejection.at || offer.rejectedAt || null, byName: rejection.byName || null, editedAt: rejection.editedAt || null, editedByName: rejection.editedByName || null }
}

// The line of the notice in the bell: the offer, the client and the beginning of the justification.
const NOTICE_EXCERPT = 140
export const justificationExcerpt = (text) => {
  const line = String(text || '').replace(/\s+/g, ' ').trim()
  return line.length > NOTICE_EXCERPT ? `${line.slice(0, NOTICE_EXCERPT - 1).trimEnd()}…` : line
}
const offerLine = (offer) => [offer.code, offer.company].filter(Boolean).join(' · ')
export const rejectedNotice = (offer, name, text) => `${offerLine(offer)} · recusada por ${name}${text ? `: ${justificationExcerpt(text)}` : ' · sem justificativa'}`
export const unrejectedNotice = (offer, name, status) => `${offerLine(offer)} · recusa desfeita por ${name}: a oferta voltou para ${status === 'creating' && !inAnalysis(offer) ? 'a criação' : offerStage(offer)}`
export const justificationNotice = (offer, name, text) => `${offerLine(offer)} · por ${name}: ${justificationExcerpt(text)}`
