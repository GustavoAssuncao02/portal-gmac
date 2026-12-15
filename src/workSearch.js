import { offerRequesterNames } from '../server/offerRequesters.js'
import { extraItems, isMultiItem, itemView } from '../server/offerItems.js'
import { requestDay } from '../server/retroactiveEntry.js'

// The magnifier of Ofertas e serviços, Serviços em andamento and Serviços concluídos: one rule for the three screens.
// It finds service, client, offer and OS codes, requesters and buyer, label, quote number, the client's purchase order
// number, the nota de entrada and the name of any attachment — of the offer, of its proposal e-mails, of the OS and of its "Anexos
// administrativos" (order.purchaseOrders), of its NF-e (order.invoices) and of its nota de retorno (order.returnNotes), these two also
// by the number of the note. An offer and its OS are one job: what belongs to either finds both. Accents
// and capitals do not matter. On Ofertas only (2026-12-15, in the place of the field Data), also the days of the offer as
// the list shows them: "11/10/2026" (or "11/10") finds the offers requested, wanted or with the proposal due that day.
export const workSearchPlaceholder = 'Buscar por serviço, cliente, OS, cotação ou anexo...'

export const foldSearch = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').trim()

const names = (files) => (Array.isArray(files) ? files : []).map((file) => file?.name)
// The numbers printed on the proposal or quote: Nº da cotação (models A/B), FS-3055 number (Nestlé), label (Etiqueta).
const quoteNumbers = (proposal) => { const document = proposal?.document; return document ? [document.quoteNumber, document.number, document.labelNumber] : [] }

// An offer with several items (server/offerItems.js) is also found by the service and the OS of each item; the OS of one
// item, by its own item only (`withItems` false, the offer seen as that item).
function offerTerms(offer, withItems = true) {
  if (!offer) return []
  return [offer.service, offer.company, offer.code, offer.labelNumber, offer.orderCode, ...(withItems ? extraItems(offer).flatMap((item) => [item.service, item.orderCode]) : []), ...offerRequesterNames(offer), offer.buyer, ...quoteNumbers(offer.proposal), ...names(offer.attachments), ...(offer.proposalEmails || []).flatMap((email) => names(email.attachments))]
}

const shownDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value.split('-').reverse().join('/') : ''
const offerDays = (offer) => [shownDay(requestDay(offer?.requestedAt)), shownDay(offer?.deadline), shownDay(offer?.proposalDeadline)]

function orderTerms(order) {
  if (!order) return []
  return [order.service, order.company, order.code, order.labelNumber, order.purchaseOrderNumber, order.entryInvoiceNumber,...quoteNumbers(order.proposal), ...(order.labelQuote?.versions || []).map((version) => version.number), ...names(order.attachments), ...names(order.purchaseOrders), ...names(order.invoices), ...(order.invoices || []).map((file) => file.number), ...names(order.returnNotes), ...(order.returnNotes || []).map((file) => file.number)]
}

// `offers` and `orders` are the full lists, so each side also searches what belongs to the other.
export function createWorkSearch(offers = [], orders = []) {
  const orderOf = (offer) => orders.find((order) => order.code === offer.orderCode || order.offerId === offer.id)
  const offerOf = (order) => offers.find((offer) => offer.id === order.offerId || offer.orderCode === order.code)
  const matches = (terms, query) => { const wanted = foldSearch(query); return !wanted || terms.some((term) => foldSearch(term).includes(wanted)) }
  const ordersOf = (offer) => isMultiItem(offer) ? orders.filter((order) => order.offerId === offer.id) : [orderOf(offer)]
  const offerFor = (order) => { const offer = offerOf(order); return order.offerItem && offer ? itemView(offer, order.offerItem.id) : offer }
  return {
    offer: (offer, query) => matches([...offerTerms(offer), ...offerDays(offer), ...ordersOf(offer).flatMap(orderTerms)], query),
    order: (order, query) => matches([...orderTerms(order), ...offerTerms(offerFor(order), !order.offerItem)], query),
  }
}
