import { documentDigits, maskClientDocument } from './clientDocument.js'
import { MAIN_ITEM, findOfferItem, hasOwnTitle, isMultiItem, itemIdOf, offerItemList } from './offerItems.js'
import { printedTerm, termLabel } from './executionTerm.js'
import { sameWorkText, sentenceText, upperText } from './workText.js'

// "Mudar só no sistema" (2026-12-14, OF-2026-0169): a letter wrong in the title of an offer already quoted could only be
// corrected by giving up the quote. Now the correction may stay only in the portal: the quote goes on valid, with the same
// number, value and PDF, and `proposal.systemOnly` keeps which fields no longer match it, so the screens say so. Only what
// does not make the price: quantity, measure, label number, materials, stages and items still need another quote.
// Shared with the browser: no server-only module here.
export const systemOnlyLabels = { title: 'Título da oferta', service: 'Peça/serviço', company: 'Empresa', cnpj: 'CNPJ/CPF', requester: 'Solicitante', buyer: 'Comprador', deadline: 'Prazo de execução' }

// Where each model prints these fields; one it does not print has no difference to show.
// The Título da oferta (2026-12-16) is printed where the peça/serviço was: an offer without one has nothing to compare there.
const letter = { title: 'subject', service: 'subject', company: 'customer', cnpj: 'customerDocument', requester: 'requester', buyer: 'attention', deadline: 'deliveryTerm' }
const printedAs = { 'model-a': letter, 'model-b': letter, nestle: { title: 'description', service: 'description', requester: 'requester' }, etiqueta: { service: 'componentName', requester: 'requester' } }
const documentKey = (document, field, offer) => field === 'title' && !hasOwnTitle(offer) ? null : printedAs[document?.model]?.[field] || null
// The peça/serviço is not the Objeto by itself: with several items the Objeto joins all of them, and with a title it is the title
// (the items go in the Escopo). The Nome do componente of the Etiqueta is always the peça.
const listed = (offer, field, document) => field === 'service' && (isMultiItem(offer) || (hasOwnTitle(offer) && document?.model !== 'etiqueta'))

const shown = (field, value) => field === 'deadline' ? printedTerm(value) : field === 'cnpj' ? maskClientDocument(value) : upperText(value).trim()
const sameValue = (field, a, b) => field === 'cnpj' ? documentDigits(a) === documentDigits(b) : sameWorkText(a, b)
const valueOf = (offer, { field, itemId }) => field === 'service' ? findOfferItem(offer, itemId)?.item.service : offer[field]

// One changed field beside the quote: { label, quoted, now }. `quoted` is what the PDF says (null: this model does not print
// it). With several items, the PDF joins the titles of all of them, so the title before the change stands for it.
function besideQuote(offer, entry, document = offer.proposal?.document) {
  const { field, itemId, was } = entry, key = documentKey(document, field, offer)
  const several = field === 'service' && isMultiItem(offer)
  return {
    field, label: several ? `${systemOnlyLabels.service} do item ${(findOfferItem(offer, itemId)?.index ?? 0) + 1}` : field === 'deadline' ? termLabel(offer.deadline) : systemOnlyLabels[field],
    quoted: !key ? null : listed(offer, field, document) ? sentenceText(was) : String(document[key] ?? '').trim(), now: shown(field, valueOf(offer, entry)),
  }
}

// Can this change stay only in the system? `fields`: the printed fields that changed. Returns { changes } to show beside the
// quote, { blocked } with the reason, or null when there is no choice to offer (a proposal from before the models has no
// document of its own: its PDF is made of the data of the offer). `offer` already has the change.
const otherFields = { quantity: 'a quantidade', quantityUnit: 'a medida', labelNumber: 'o número da etiqueta' }
export function systemOnlyChoice(offer, { fields, before, itemId, contractChanged = false }) {
  if (!offer.proposal?.document) return null
  if (contractChanged) return { blocked: 'Esta mudança troca a planilha de preços da oferta, por isso precisa de outra cotação.' }
  const others = fields.filter((field) => !systemOnlyLabels[field]).map((field) => otherFields[field] || field)
  if (others.length) {
    const names = others.length > 1 ? `${others.slice(0, -1).join(', ')} e ${others.at(-1)}` : others[0]
    return { blocked: `Para mudar ${names}, é preciso gerar outra cotação.${others.length < fields.length ? ` Para corrigir só os outros dados e manter esta, salve sem mudar ${names}.` : ''}` }
  }
  return { changes: fields.map((field) => besideQuote(offer, { field, itemId: itemIdOf(itemId), was: before[field] })) }
}

// Keeps the quote with the change already made in the offer. `was` is the value the quote was made with: correcting the same
// field again does not change it.
export function keepQuoteAsIs(offer, { fields, before, itemId, byName = null }) {
  const at = new Date().toISOString(), entries = [...(offer.proposal.systemOnly || [])]
  for (const field of fields) {
    const id = field === 'service' ? itemIdOf(itemId) : MAIN_ITEM
    const index = entries.findIndex((entry) => entry.field === field && entry.itemId === id)
    if (index >= 0) entries[index] = { ...entries[index], at, byName }
    else entries.push({ field, itemId: id, was: before[field] ?? '', at, byName })
  }
  offer.proposal.systemOnly = entries
  // The OS, the planning and the calendar go by the deadline of the proposal (Prazo acordado), not by the one of the offer;
  // the options saved with the old date follow it, so a proposal made again does not bring it back.
  if (fields.includes('deadline')) {
    for (const option of offer.proposalDraft?.options || []) if (option.deadline === before.deadline || option.key === offer.proposal.key) option.deadline = offer.deadline
    offer.proposal.deadline = offer.deadline
  }
}

// What the system has today that the quote says in another way. Put back as the quote says, it is no longer listed.
const different = (offer, entry, document) => {
  const { quoted } = besideQuote(offer, entry, document), value = valueOf(offer, entry)
  return quoted !== null && !sameValue(entry.field, quoted, entry.field === 'deadline' ? shown('deadline', value) : value)
}
// The fields to compare with a quote, with what the system had when it was made: `basis` (server/quoteData.js), kept with
// every quote since 1.0.47. One from before it has only its PDF: the valid quote is compared by the corrections recorded
// (`systemOnly`); one chosen again among the old ones (`byDocument`), by what its PDF prints. Who corrected goes along.
const documentDay = (text) => { const [, day, month, year] = String(text ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || []; return year ? `${year}-${month}-${day}` : '' }
function documentEntries(offer, document) {
  return Object.keys(systemOnlyLabels).flatMap((field) => {
    const key = documentKey(document, field, offer), text = String(document?.[key] ?? '').trim()
    if (!key) return []
    if (field === 'deadline') return documentDay(text) ? [{ field, itemId: MAIN_ITEM, was: documentDay(text) }] : []
    // With several items the PDF joins the titles; a longer one was typed only in the form; and the Nestlé sheets from before
    // 2026-12-11 print the descrição there.
    if (['title', 'service'].includes(field) && (!text || listed(offer, field, document) || text.length > 160 || (document.model === 'nestle' && !document.descriptionInternal))) return []
    return [{ field, itemId: MAIN_ITEM, was: text }]
  })
}
function basisEntries(offer, basis) {
  const titles = offerItemList(offer).flatMap((item) => { const old = basis.items.find((row) => row.id === item.id); return old ? [{ field: 'service', itemId: item.id, was: old.service }] : [] })
  return [...titles, ...Object.keys(systemOnlyLabels).filter((field) => field !== 'service').map((field) => ({ field, itemId: MAIN_ITEM, was: basis[field] ?? '' }))]
    .filter((entry) => !sameValue(entry.field, entry.was, valueOf(offer, entry)))
}
export function quotedEntries(offer, quote = offer?.proposal, byDocument = Boolean(quote?.chosenAt)) {
  if (!quote) return []
  const marks = quote.systemOnly || []
  const entries = quote.basis ? basisEntries(offer, quote.basis) : byDocument ? documentEntries(offer, quote.document) : marks
  return entries.filter((entry) => different(offer, entry, quote.document)).map((entry) => {
    const mark = marks.find((item) => item.field === entry.field && item.itemId === entry.itemId)
    return { ...entry, at: mark?.at, byName: mark?.byName }
  })
}
const currentEntries = (offer) => quotedEntries(offer)
export const quotedChanges = (offer, quote, byDocument) => quotedEntries(offer, quote, byDocument).map((entry) => ({ ...besideQuote(offer, entry, quote?.document), itemId: entry.itemId, was: entry.was, at: entry.at, byName: entry.byName }))
export const systemOnlyChanges = (offer) => quotedChanges(offer, offer?.proposal).map(({ itemId: _item, was: _was, ...row }) => row)

// The form of a proposal made again opens with the last document; what was corrected only in the system comes corrected (the
// old title would go back to the offer with the new PDF). `fresh`: the form made from the offer as it is now. What was typed
// in the form stays: only a line that is the old title itself changes.
export function withSystemOnly(draft, offer, fresh) {
  const document = offer.proposal?.document, next = { ...draft }
  for (const entry of currentEntries(offer)) {
    const key = documentKey(document, entry.field, offer)
    if (!key) continue
    if (entry.field !== 'service') { next[key] = fresh[key]; continue }
    const several = listed(offer, 'service', document), title = sentenceText(valueOf(offer, entry))
    const old = several ? [entry.was] : [entry.was, document[key]]
    const line = (text) => {
      const [, number = '', rest] = String(text ?? '').match(/^(\s*\d+\.\s+)?([\s\S]*)$/)
      return old.some((value) => sameWorkText(value, rest)) ? `${number}${title}` : text
    }
    // With several items the Objeto names all of them, one after the other; with a title, it is the title and stays.
    if (several && hasOwnTitle(offer)) { /* the Objeto is the title */ }
    else if (several) next[key] = replaceWords(next[key], entry.was, title)
    else next[key] = fresh[key]
    if (Array.isArray(next.scope)) next.scope = next.scope.map(line)
    if (Array.isArray(next.items)) next.items = next.items.map((item) => ({ ...item, description: line(item.description) }))
    if (document.model === 'etiqueta') next.description = line(next.description)
  }
  return next
}
function replaceWords(text, from, to) {
  const words = String(from ?? '').trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return words.length ? String(text ?? '').replace(new RegExp(`(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'), () => to) : text
}
