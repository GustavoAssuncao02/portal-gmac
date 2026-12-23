// "Lançado por" and "Alterado por" of the windows "Filtros avançados" (2026-12-23): who posted a record and who changed it
// afterwards, read from the history each one already keeps, so what was posted before these filters is found too. A person is
// known by the name kept in the history, in capital letters like on the screens. What counts as a change:
// - accounts: edits, files, deactivation and reversals. Paying or receiving is the normal course of the account, not a change;
// - patrimônio: everything after the registration, the write-off included;
// - offers (server/offerHistory.js): see offerEditors;
// - OS: everything the office changed after it was opened (orderEditors); the work recorded on the tablet is not a change.
// The same few people sign thousands of events: each name is worked out once.
const known = new Map()
export function personName(name) {
  if (!name) return ''
  let result = known.get(name)
  if (result === undefined) {
    if (known.size > 5000) known.clear()
    known.set(name, result = String(name).replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR'))
  }
  return result
}
export const personNames = (names) => [...new Set([names].flat().map(personName).filter(Boolean))]
// As the lists of the windows read them: [[value, label], ...].
export const personChoices = (names) => personNames(names).map((name) => [name, name])

const accountChanges = new Set(['edited', 'attachment_added', 'attachment_removed', 'deactivated', 'reactivated', 'reversed', 'partial_reversed'])
const assetChanges = new Set(['edited', 'written_off', 'restored'])
// The files sent with a new account are recorded one by one right after it: they are part of posting it.
const TOGETHER_MS = 5000

// One pass over the events of a list: Map(id → { postedBy, changedBy? }).
function authorsOf(events, idField, changes) {
  const found = new Map(), posted = new Map()
  for (const event of events || []) {
    const id = event[idField], name = personName(event.userName)
    if (!id || !name) continue
    // An installment that an edit added to the plan has no "created" of its own.
    const created = event.type === 'created' || event.type === 'edited' && event.changes && !event.changes.before && !found.get(id)?.postedBy
    if (!created && !changes.has(event.type)) continue
    const entry = found.get(id) || {}
    found.set(id, entry)
    if (created) { entry.postedBy = name; posted.set(id, Date.parse(event.at)); continue }
    if (event.type === 'attachment_added' && (event.details?.receipt || entry.postedBy === name && Date.parse(event.at) - posted.get(id) < TOGETHER_MS)) continue
    if (!entry.changedBy?.includes(name)) entry.changedBy = [...(entry.changedBy || []), name]
  }
  return found
}
export const accountAuthors = (events) => authorsOf(events, 'accountId', accountChanges)
export const assetAuthors = (events) => authorsOf(events, 'assetId', assetChanges)

const offerChanges = new Set(['edited', 'quote-chosen', 'quote-discarded', 'reason', 'unrejected', 'unaccepted', 'analysis-note'])
// Who changed an offer: its data, the main quote, the justification of a refusal, or undid a refusal or an acceptance.
// Generating and sending the proposal have filters of their own. The details are filled in after the offer is created: while
// "Criando oferta", what its own author fills in is still posting it.
export function offerEditors(offer) {
  const author = personName(offer.createdByName), finished = offer.creationFinishedAt || (offer.status === 'creating' ? '9999' : '')
  const events = Array.isArray(offer.history) ? offer.history.filter((event) => offerChanges.has(event.type)) : [
    // From before the history: what its own fields still tell (oldEvents in server/offerHistory.js).
    ...(offer.resources?.materials || []).map((row) => ({ at: row.requestedAt, byName: row.requestedByName })),
    { at: offer.quantityDefinedAt, byName: offer.quantityDefinedByName }, { at: offer.proposalDraft?.savedAt, byName: offer.proposalDraft?.savedByName },
    ...[...(offer.rejectionHistory || []), ...(offer.declineHistory || []), ...(offer.acceptHistory || [])].map((row) => ({ at: row.undoneAt, byName: row.undoneByName })),
  ]
  return personNames(events.filter((event) => event.at && (personName(event.byName) !== author || event.at > finished)).map((event) => event.byName))
}

// Who changed an OS. `names`: who edited it, reopened it or corrected its times (kept with the production records).
export const orderEditors = (order, names = []) => personNames([...names, ...(order.auditEvents || []).filter((event) => event.type !== 'order_created').map((event) => event.employeeName)])
export const orderAuthor = (order) => personName((order.auditEvents || []).find((event) => event.type === 'order_created')?.employeeName)
