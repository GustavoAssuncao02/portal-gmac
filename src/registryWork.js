import { documentDigits } from '../server/clientDocument.js'
import { fold } from '../server/filterValues.js'
import { offerRequesterNames, offerRequesters } from '../server/offerRequesters.js'
import { offerStage } from '../server/offerAnalysis.js'
import { isMultiItem, itemCount, itemOrderCodes, workTitle } from '../server/offerItems.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { workValue } from './workFilters.js'
import { waitingInvoiceText } from '../server/labelQuoteRules.js'

// Cadastros › the "i" of a client, a requester or a buyer (2026-12-22): besides the history of the registration, its OS and
// its offers (OF). A client is found by its CPF/CNPJ, the one written in the offer and in the OS. A requester or a buyer is
// found by its registration in the offer; an offer made while the client was not registered has no registration there, and
// is found by the name together with the CPF/CNPJ of the client. The OS of a requester or a buyer are the OS of its offers.

const sameDocument = (value, document) => Boolean(document) && documentDigits(value) === document

export function clientWork(client, offers = [], orders = []) {
  const document = documentDigits(client?.document)
  return { offers: offers.filter((offer) => sameDocument(offer.cnpj, document)), orders: orders.filter((order) => sameDocument(order.cnpj, document)) }
}

// `kind`: 'requesters' or 'buyers'; `clientDocument`: the CPF/CNPJ of the client the requester or the buyer belongs to.
export function namesContact(kind, contact, offer, clientDocument) {
  const id = String(contact?.id ?? ''), name = fold(contact?.name), document = documentDigits(clientDocument)
  const linked = (link) => link.id != null && link.id !== '' ? String(link.id) === id : Boolean(name) && fold(link.name) === name && sameDocument(offer.cnpj, document)
  return kind === 'buyers' ? Boolean(String(offer.buyer ?? '').trim()) && linked({ id: offer.buyerId, name: offer.buyer }) : offerRequesters(offer).some(linked)
}

export function contactWork(kind, contact, clientDocument, offers = [], orders = []) {
  const found = offers.filter((offer) => namesContact(kind, contact, offer, clientDocument))
  const ids = new Set(found.map((offer) => offer.id))
  return { offers: found, orders: orders.filter((order) => ids.has(order.offerId)) }
}

// The status, in the words of the screens: Serviços em andamento for an OS, Ofertas e serviços for an offer. `tone` colors it.
const operationLabels = { waiting: 'Aguardando', running: 'Em execução', paused: 'Pausado', stage_done: 'Etapa concluída', finalizing: 'Finalizando' }
const concluded = (order) => order?.operation?.status === 'completed' && Boolean(order.operation.completionAcknowledgedAt)
export function orderStatus(order) {
  const status = order?.operation?.status || 'waiting'
  if (status === 'completed') return concluded(order) ? { label: 'Concluída', tone: 'done' } : { label: waitingInvoiceText(order), tone: 'warn' }
  return { label: operationLabels[status] || 'Aguardando', tone: ['running', 'finalizing'].includes(status) ? 'active' : status === 'paused' ? 'warn' : 'neutral' }
}
export function offerStatus(offer, orders = []) {
  const stage = offerStage(offer)
  if (stage) return { label: stage, tone: stage === 'Em aberto' || stage === 'Criando oferta' ? 'neutral' : 'active' }
  if (offer.status === 'proposed') return { label: 'Proposta gerada', tone: 'active' }
  if (offer.status === 'rejected') return { label: offer.proposalDecline ? `Proposta ${offer.proposalDecline.key} recusada` : 'Recusada', tone: 'danger' }
  const codes = itemOrderCodes(offer)
  if (codes.length && codes.every((code) => concluded(orders.find((order) => order.code === code)))) return { label: 'OS concluída', tone: 'done' }
  return { label: isMultiItem(offer) && codes.length < itemCount(offer) ? 'Aceita em parte' : 'Aceita', tone: 'done' }
}

// A day (AAAA-MM-DD) of Bahia, as the lists show and sort it; '' without one.
const day = (value) => /^\d{4}-\d{2}-\d{2}/.test(String(value || '')) ? String(value).slice(0, 10) : value ? requestDay(value) : ''
const isDate = (value) => /^\d{4}-\d{2}-\d{2}/.test(String(value || ''))

// The lines of the tabs OS and OF: who asked and the buyer come from the offer of the OS.
export function orderRows(orders = [], offers = []) {
  return orders.map((order) => {
    const offer = offers.find((item) => item.id === order.offerId) || null
    return {
      key: order.code, code: order.code, title: workTitle(order), status: orderStatus(order),
      created: day(order.createdAt), delivery: day(isDate(order.proposal?.deadline) ? order.proposal.deadline : order.deadline), completed: day(order.operation?.completedAt),
      value: workValue(order), requesters: offer ? offerRequesterNames(offer).join(', ') : '', buyer: offer?.buyer || '',
    }
  })
}
export function offerRows(offers = [], orders = []) {
  return offers.map((offer) => ({
    key: offer.id, id: offer.id, code: offer.code, title: workTitle(offer), status: offerStatus(offer, orders),
    requested: day(offer.requestedAt), quoted: day(offer.proposal?.generatedAt), value: workValue(offer),
    requesters: offerRequesterNames(offer).join(', '), buyer: offer.buyer || '', orders: itemOrderCodes(offer).join(', '),
  }))
}
export const valueTotal = (rows) => rows.reduce((total, row) => total + (Number(row.value) || 0), 0)
