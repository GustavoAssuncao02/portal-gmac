import { extraItems } from './offerItems.js'

// The material planned in an offer becomes a purchase request only when the offer is accepted (it has an OS): before
// that the proposal may still change or be declined. OS without their offer (older records) count as well.
// The other items of an offer with several (server/offerItems.js) count each with its own OS, named by the offer like the
// first item (the request id is the offer and the material, and the material ids never repeat inside an offer).
export function materialRequestSources(offers = [], orders = []) {
  return [
    ...offers.filter((offer) => offer.status !== 'rejected' && offer.orderCode),
    ...offers.filter((offer) => offer.status !== 'rejected').flatMap((offer) => extraItems(offer).filter((item) => item.orderCode).map((item) => ({ ...offer, service: item.service, quantity: item.quantity, quantityUnit: item.quantityUnit, itemDescription: item.description, resources: item.resources, orderCode: item.orderCode, itemId: item.id }))),
    ...orders.filter((order) => !offers.some((offer) => offer.id === order.offerId)).map((order) => ({ ...order, id: order.offerId, orderCode: order.code })),
  ]
}

// The OS of a source: the one with its code (an offer with several items has one OS per item), else the OS of the offer.
export const sourceOrder = (orders = [], source) => orders.find((order) => order.offerId === source.id && order.code === source.orderCode) || orders.find((order) => order.offerId === source.id)
