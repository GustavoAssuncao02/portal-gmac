// "Em análise" (2026-12-19): until now an offer went to "Em análise" by itself, as soon as its materials and labor were filled
// in. Now it stays "Em aberto" until it has a quote, and "Em análise" is what a person says about it ("Colocar em análise"):
// somebody is going to visit the client, an information is missing. The list shows who did it, since when and the observation,
// which is optional. It is a mark on the offer (`analysis`), not a status of its own: the offer goes on from where it was, and
// it ends with "Voltar para em aberto", with the proposal saved or generated or with the OS.
// Also the name of the stage of an offer that has no quote yet, the same on every screen.
// Shared by the server and the screens (no Node imports here).
export const ANALYSIS_TEXT_MAX = 2000

// A manual offer starts as "Criando oferta" (status 'creating') and "Fazer proposta" finishes its data ('review').
export const isCreating = (offer) => offer?.status === 'creating'
// In real time (server/offerPresence.js): the person creating it left its details, so it is "Em aberto" since then.
// An editingBy saved before this rule has no `active` and counts as stopped.
export const stoppedCreating = (offer) => isCreating(offer) && Boolean(offer.editingBy) && !offer.editingBy.active
// Being created but with nobody on it: left for the team ("Deixar oferta em aberto e notificar") and not taken yet, or stopped.
const isOpenOffer = (offer) => isCreating(offer) && ((offer.openForTeam && !offer.editingBy) || stoppedCreating(offer))

// Still without a quote: being created, open or with its data finished.
const waiting = (offer) => Boolean(offer) && !offer.orderCode && ['creating', 'review'].includes(offer.status)
// The proposal screen was saved: the list shows it and opens the proposal as it was left.
export const savedProposal = (offer) => offer?.status === 'review' && Boolean(offer.proposalDraft)
export const inAnalysis = (offer) => waiting(offer) && Boolean(offer.analysis)
// "Em aberto": waiting for somebody to go on with it. An offer of the site nobody took yet waits the same way. It is also
// when "Colocar em análise" is there.
export const openOffer = (offer) => waiting(offer) && !offer.analysis && !savedProposal(offer) && !(isCreating(offer) && offer.editingBy?.active)

// The stage shown for an offer without a quote; null for the others (Proposta gerada, Aceita, Recusada).
export function offerStage(offer) {
  if (!waiting(offer)) return null
  if (inAnalysis(offer)) return 'Em análise'
  if (savedProposal(offer)) return 'Proposta salva'
  return isCreating(offer) && !isOpenOffer(offer) ? 'Criando oferta' : 'Em aberto'
}

// Why the offer cannot be put in analysis now, in words; '' when it can. Whoever is on its details may do it.
export function analysisProblem(offer, userId) {
  if (inAnalysis(offer)) return `Esta oferta já está em análise${offer.analysis.byName ? `, colocada por ${offer.analysis.byName}` : ''}.`
  if (savedProposal(offer)) return 'Esta oferta já está com a proposta salva.'
  if (!waiting(offer)) return 'Somente ofertas em aberto podem ser colocadas em análise.'
  if (isCreating(offer) && offer.editingBy?.active && String(offer.editingBy.id ?? '') !== String(userId ?? '')) return `${offer.editingBy.name || 'Outra pessoa'} está preenchendo esta oferta agora.`
  return ''
}

// After every change of the offer: the analysis ends when the proposal is saved or generated and when the offer is accepted.
// A refused offer keeps it, so "Desfazer recusa" brings it back as it was.
export function endAnalysis(offer) {
  if (offer.analysis && !(waiting(offer) && !savedProposal(offer)) && !(offer.status === 'rejected' && !offer.proposalDecline)) delete offer.analysis
}
