import { offerRequesterNames } from '../server/offerRequesters.js'
import { extraItems, isMultiItem, itemAttachments, itemView } from '../server/offerItems.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { termText } from '../server/executionTerm.js'

// The magnifier of Ofertas e serviços, Serviços em andamento and Serviços concluídos: one rule for the three screens.
// It finds service, the description of the offer and of each item (2026-12-16: the office searched by the description and
// found nothing), client, offer and OS codes, requesters and buyer, label, quote number (also of the quotes made before the
// current one), the client's purchase order number (also typed on the offer before the acceptance), the nota de entrada and the
// name of any attachment — of the offer, of its proposal e-mails, of the OS and of its "Anexos administrativos"
// (order.purchaseOrders), of its NF-e (order.invoices) and of its nota de retorno (order.returnNotes), these two also by the
// number of the note. An offer and its OS are one job: what belongs to either finds both. On Ofertas only (2026-12-15, in the
// place of the field Data), also the days of the offer as the list shows them: "11/10/2026" (or "11/10") finds the offers
// requested, wanted or with the proposal due that day.
// Accents, capitals and extra spaces do not matter, and each word typed is looked for by itself, in any order and in any of
// those fields (2026-12-16): "rosca envasadora" finds "COMPLEMENTO DE ROSCA DA ENVASADORA", "nestle rosca" the client and the
// service together.
export const workSearchPlaceholder = 'Buscar por serviço, cliente, OS, cotação ou anexo...'

export const foldSearch = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').trim()
export const searchWords = (query) => foldSearch(query).split(/\s+/).filter(Boolean)

const names = (files) => (Array.isArray(files) ? files : []).map((file) => file?.name)
// The numbers printed on the proposal or quote: Nº da cotação (models A/B), FS-3055 number (Nestlé), label (Etiqueta).
const quoteNumbers = (proposal) => { const document = proposal?.document; return document ? [document.quoteNumber, document.number, document.labelNumber] : [] }
// The quotes the offer had before the current one (server/quoteHistory.js): the list of the offers brings only the number.
const earlierQuoteNumbers = (offer) => (offer.quoteHistory || []).flatMap((quote) => [quote.number, ...quoteNumbers(quote)])

// An offer with several items (server/offerItems.js) is also found by the service, the description and the OS of each item;
// the OS of one item, by its own item only (`withItems` false, the offer seen as that item), its files included.
function offerTerms(offer, withItems = true) {
  if (!offer) return []
  return [offer.title, offer.service, offer.description, offer.itemDescription, offer.company, offer.code, offer.labelNumber, offer.orderCode, offer.purchaseOrderNumber, offer.entryInvoiceNumber, ...(withItems ? extraItems(offer).flatMap((item) => [item.service, item.description, item.orderCode]) : []), ...offerRequesterNames(offer), offer.buyer, ...quoteNumbers(offer.proposal), ...earlierQuoteNumbers(offer), ...names(withItems ? offer.attachments : itemAttachments(offer, offer.itemId)), ...(offer.proposalEmails || []).flatMap((email) => names(email.attachments))]
}

const shownDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value.split('-').reverse().join('/') : ''
const offerDays = (offer) => [shownDay(requestDay(offer?.requestedAt)), termText(offer?.deadline), shownDay(offer?.desiredDate), shownDay(offer?.proposalDeadline)]

function orderTerms(order) {
  if (!order) return []
  return [order.title, order.service, order.description, order.itemDescription, order.company, order.code, order.labelNumber, order.purchaseOrderNumber, order.entryInvoiceNumber, ...quoteNumbers(order.proposal), ...(order.labelQuote?.versions || []).map((version) => version.number), ...names(order.attachments), ...names(order.purchaseOrders), ...names(order.invoices), ...(order.invoices || []).map((file) => file.number), ...names(order.returnNotes), ...(order.returnNotes || []).map((file) => file.number)]
}

// Every word typed is in the text of the row (one field per line, so a word never joins the end of a field to the next).
const hasEvery = (text, words) => words.every((word) => text.includes(word))

// The screens call this on every render (the panel, every second): it is built once for each pair of lists and, inside it,
// the text of each offer and OS is put together once, so typing stays immediate with hundreds of rows.
const built = new WeakMap()

// `offers` and `orders` are the full lists, so each side also searches what belongs to the other.
export function createWorkSearch(offers = [], orders = []) {
  const known = built.get(offers)
  if (known?.orders === orders) return known.search
  const orderOf = (offer) => orders.find((order) => order.code === offer.orderCode || order.offerId === offer.id)
  const offerOf = (order) => offers.find((offer) => offer.id === order.offerId || offer.orderCode === order.code)
  const ordersOf = (offer) => isMultiItem(offer) ? orders.filter((order) => order.offerId === offer.id) : [orderOf(offer)]
  const offerFor = (order) => { const offer = offerOf(order); return order.offerItem && offer ? itemView(offer, order.offerItem.id) : offer }
  const texts = new Map()
  const textOf = (record, terms) => {
    if (!texts.has(record)) texts.set(record, terms().map(foldSearch).filter(Boolean).join('\n'))
    return texts.get(record)
  }
  const matches = (record, terms, query) => { const words = searchWords(query); return !words.length || hasEvery(textOf(record, terms), words) }
  const search = {
    offer: (offer, query) => matches(offer, () => [...offerTerms(offer), ...offerDays(offer), ...ordersOf(offer).flatMap(orderTerms)], query),
    order: (order, query) => matches(order, () => [...orderTerms(order), ...offerTerms(offerFor(order), !order.offerItem)], query),
  }
  built.set(offers, { orders, search })
  return search
}
