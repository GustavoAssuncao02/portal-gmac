import express, { Router } from 'express'
import { exportPdf } from './documentExports.js'

// Ofertas de serviços › Exportar (2026-12-15): the offers on the screen, in its order and with its filters (the tab, the
// search, the column chosen to sort), as:
// - PDF completo: one card per offer with every field (items, requesters, buyer, numbers, description, refusal);
// - PDF simplificado: one line per offer, the columns of the screen;
// - PNG: the PDF simplificado drawn by the browser (src/offerListExport.js), its last page ending where the list ends.
// The screen sends the texts it shows (status, quantity, city, the badge of the proposal deadline), so the file always
// matches the list; here they are only checked and laid out. A list with everything passes the 100 KB of the JSON of the
// other routes: it comes with its own type and limit.
export const OFFER_LIST_TYPE = 'application/vnd.gmac.offer-list+json'
const MAX_OFFERS = 5000
const text = (value, max = 300) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '')
const lines = (...values) => values.filter(Boolean).join('\n')

function offerOf(raw) {
  const item = raw && typeof raw === 'object' ? raw : {}
  return {
    code: text(item.code, 40), service: text(item.service, 600), more: text(item.more, 40),
    items: (Array.isArray(item.items) ? item.items : []).slice(0, 50).map((part) => ({ text: text(part?.text, 600), description: text(part?.description, 1500), order: text(part?.order, 40) })),
    company: text(item.company), city: text(item.city, 120), document: text(item.document, 30), label: text(item.label, 60),
    quantity: text(item.quantity, 120), requested: text(item.requested, 20), deadline: text(item.deadline, 30),
    proposalDeadline: text(item.proposalDeadline, 20), proposalNote: text(item.proposalNote, 60),
    status: text(item.status, 60), statusDetail: text(item.statusDetail, 200), origin: text(item.origin, 60),
    requesters: text(item.requesters, 400), buyer: text(item.buyer, 120), numbers: text(item.numbers, 300), orders: text(item.orders, 400),
    description: text(item.description, 3000), rejection: text(item.rejection, 1500),
  }
}

// The cards on top: how many offers, then the most common status among them.
function summaryOf(offers) {
  const counts = new Map()
  for (const offer of offers) if (offer.status) counts.set(offer.status, (counts.get(offer.status) || 0) + 1)
  const common = [...counts].sort((left, right) => right[1] - left[1]).slice(0, 4)
  return [['Ofertas', String(offers.length)], ...common.map(([status, count]) => [status, String(count)])]
}

const dateWithNote = (offer) => lines(offer.proposalDeadline, offer.proposalNote)
const itemLines = (offer) => offer.items.map((item, index) => `${index + 1}. ${item.text}${item.order ? ` · ${item.order}` : ''}${item.description ? `\n   ${item.description}` : ''}`).join('\n')

// `kind`: 'full' or 'simple'; `filters`: the lines that say how the list was filtered and sorted.
export function offerListPdf({ kind = 'simple', offers: given = [], filters = [], generatedAt = new Date().toISOString() } = {}, { picture = false } = {}) {
  const offers = given.map(offerOf)
  const full = kind === 'full'
  const service = (offer) => `${offer.service}${offer.more ? ` (${offer.more})` : ''}`
  const sections = full
    ? [{ name: 'Ofertas', records: true,
      // The short fields fill the grid of the card, the long ones (the service, the items) take a line each.
      columns: ['Oferta', 'Status', 'Peça / Serviço', 'Cliente', 'CNPJ / CPF', 'Quantidade', 'Solicitação', 'Prazo de execução', 'Proposta até', 'Origem', 'Solicitantes', 'Comprador', 'Números', 'Descrição da oferta', 'Motivo da recusa', 'Itens'],
      rows: offers.map((offer) => [offer.code, [offer.status, offer.statusDetail].filter(Boolean).join(' · '), service(offer), [offer.company, offer.city].filter(Boolean).join(' · '), offer.document, offer.quantity, offer.requested, offer.deadline, [offer.proposalDeadline, offer.proposalNote].filter(Boolean).join(' · '), offer.origin, offer.requesters, offer.buyer, [offer.numbers, offer.label && `Etiqueta: ${offer.label}`, offer.orders && `OS: ${offer.orders}`].filter(Boolean).join(' · '), offer.description, offer.rejection, itemLines(offer)]) }]
    : [{ name: 'Ofertas',
      columns: ['Peça / Serviço', 'Cliente', 'Quantidade', 'Solicitação', 'Prazo', 'Proposta até', 'Status'],
      rows: offers.map((offer) => [lines(service(offer), [offer.code, offer.statusDetail].filter(Boolean).join(' · ')), lines(offer.company, offer.city), offer.quantity, offer.requested, offer.deadline, dateWithNote(offer), offer.status.replace(/ /g, '\u00a0')]) }]
  return exportPdf({
    title: 'Ofertas de serviços', eyebrow: full ? 'Ofertas · completo' : 'Ofertas · simplificado', generatedAt,
    summary: summaryOf(offers), highlight: true, notes: (Array.isArray(filters) ? filters : []).slice(0, 6).map((line) => text(line, 900)).filter(Boolean), sections,
  }, { orientation: 'landscape', picture, layout: full ? 'compact' : 'classic' })
}

export default function createOfferListExportRouter(requireAdmin) {
  const router = Router()
  router.post('/offer-list/export', requireAdmin, express.json({ type: OFFER_LIST_TYPE, limit: '8mb' }), async (request, response) => {
    try {
      const body = request.body
      if (!body || !Array.isArray(body.offers)) return response.status(400).json({ message: 'Lista de ofertas inválida.' })
      if (body.offers.length > MAX_OFFERS) return response.status(400).json({ message: `Exporte até ${MAX_OFFERS} ofertas de cada vez: use a busca ou um filtro.` })
      const kind = body.kind === 'full' ? 'full' : 'simple'
      const file = await offerListPdf({ kind, offers: body.offers, filters: body.filters }, { picture: body.picture === true })
      response.set('Cache-Control', 'no-store').type('application/pdf').attachment(`Ofertas de servicos${kind === 'simple' ? ' (simplificado)' : ''}.pdf`).send(file)
    } catch (error) {
      console.error('Falha ao exportar a lista de ofertas:', error)
      response.status(500).json({ message: 'Não foi possível gerar o arquivo.' })
    }
  })
  return router
}
