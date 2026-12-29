import express, { Router } from 'express'
import { exportPdf } from './documentExports.js'

// Serviços em andamento and Serviços concluídos › Exportar (2026-12-15), as Ofertas de serviços (server/offerListExport.js):
// the OS on the screen, in its order and with its filters (tab, search, Filtros, the column chosen), as
// - PDF completo: one card per OS with every field (stages, numbers, notes, people, value and margin, description);
// - PDF simplificado: one line per OS, the columns of the panel;
// - PNG: the PDF simplificado drawn by the browser, its last page ending where the list ends.
// The panel of the work in progress has up to four parts (the production, "Não faturado", "Etiqueta aprovada" and "Faturado"): each one is a
// section of the file. The screen sends the texts it shows; here they are only checked and laid out.
export const SERVICE_LIST_TYPE = 'application/vnd.gmac.service-list+json'
const MAX_ORDERS = 5000
const text = (value, max = 300) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '')
const lines = (...values) => values.filter(Boolean).join('\n')

function orderOf(raw) {
  const item = raw && typeof raw === 'object' ? raw : {}
  const fields = {
    code: 40, service: 600, company: 300, city: 120, document: 30, quantity: 60, pieces: 60, stage: 120, stages: 2000, active: 30, planned: 60,
    remaining: 60, delivery: 20, completion: 40, deadlineState: 60, status: 60, statusNote: 200, collaborators: 600, requesters: 400, buyer: 120,
    offer: 80, numbers: 400, invoices: 400, returnNotes: 300, administrative: 60, value: 40, margin: 20, requested: 20, created: 20, description: 3000, flags: 300,
  }
  return Object.fromEntries(Object.entries(fields).map(([key, max]) => [key, text(item[key], max)]))
}

function summaryOf(sections) {
  const all = sections.flatMap((section) => section.rows)
  const counts = new Map()
  for (const order of all) if (order.status) counts.set(order.status, (counts.get(order.status) || 0) + 1)
  return [['OS', String(all.length)], ...[...counts].sort((left, right) => right[1] - left[1]).slice(0, 4).map(([status, count]) => [status, String(count)])]
}

// `completed`: the list of Serviços concluídos (its own columns); `sections`: [{ name, rows }], in the order of the screen.
export function serviceListPdf({ kind = 'simple', completed = false, sections: given = [], filters = [], generatedAt = new Date().toISOString() } = {}, { picture = false } = {}) {
  const sections = (Array.isArray(given) ? given : []).slice(0, 5).map((section) => ({ name: text(section?.name, 80) || 'Serviços', rows: (Array.isArray(section?.rows) ? section.rows : []).map(orderOf) }))
  const full = kind === 'full'
  const service = (order) => lines(order.service, [order.code, order.flags].filter(Boolean).join(' · '), order.numbers)
  const client = (order) => lines(order.company, order.city)
  const status = (order) => (order.status || '—').replace(/ /g, ' ')
  const simple = (section) => completed
    ? { name: section.name, columns: ['OS / Serviço', 'Cliente', 'Colaboradores', 'Peças', 'Tempo ativo', 'Conclusão', 'Anexos administrativos'], rows: section.rows.map((order) => [service(order), client(order), order.collaborators || '—', order.pieces, order.active, order.completion || '—', order.administrative || '—']) }
    : { name: section.name, columns: ['OS / Serviço', 'Cliente', 'Etapa atual', 'Peças', 'Tempo ativo', 'Prazo', 'Status'], rows: section.rows.map((order) => [service(order), client(order), lines(order.stage || '—', order.statusNote), order.pieces, lines(order.active, order.planned), lines(order.remaining, order.delivery && `Entrega ${order.delivery}`), status(order)]) }
  const cards = (section) => ({
    name: section.name, records: true,
    columns: ['OS', 'Status', 'Peça / Serviço', 'Cliente', 'CNPJ / CPF', 'Quantidade', 'Peças concluídas', 'Etapa atual', 'Andamento', 'Avisos', 'Tempo ativo', 'Prazo de entrega', completed ? 'Conclusão' : 'Tempo restante', 'Situação do prazo', 'Colaboradores', 'Solicitantes', 'Comprador', 'Oferta', 'Números', 'Notas fiscais', 'Notas de retorno', 'Valor da OS', 'Margem', 'Solicitação', 'OS criada em', 'Etapas', 'Descrição da OS'],
    rows: section.rows.map((order) => [order.code, status(order), order.service, client(order).replace('\n', ' · '), order.document, order.quantity, order.pieces, order.stage, order.statusNote, order.flags, lines(order.active, order.planned).replace('\n', ' · '), order.delivery, completed ? order.completion : order.remaining, order.deadlineState, order.collaborators, order.requesters, order.buyer, order.offer, order.numbers, order.invoices, order.returnNotes, order.value, order.margin, order.requested, order.created, order.stages, order.description]),
  })
  const name = completed ? 'Serviços concluídos' : 'Serviços em andamento'
  return exportPdf({
    title: name, eyebrow: `${completed ? 'Concluídos' : 'Em andamento'} · ${full ? 'completo' : 'simplificado'}`, generatedAt,
    summary: summaryOf(sections), highlight: true, notes: (Array.isArray(filters) ? filters : []).slice(0, 6).map((line) => text(line, 900)).filter(Boolean),
    sections: sections.filter((section) => section.rows.length || sections.length === 1).map(full ? cards : simple),
  }, { orientation: 'landscape', picture, layout: full ? 'compact' : 'classic' })
}

export default function createServiceListExportRouter(requireAdmin) {
  const router = Router()
  router.post('/service-list/export', requireAdmin, express.json({ type: SERVICE_LIST_TYPE, limit: '8mb' }), async (request, response) => {
    try {
      const body = request.body
      if (!body || !Array.isArray(body.sections)) return response.status(400).json({ message: 'Lista de serviços inválida.' })
      const total = body.sections.reduce((sum, section) => sum + (Array.isArray(section?.rows) ? section.rows.length : 0), 0)
      if (total > MAX_ORDERS) return response.status(400).json({ message: `Exporte até ${MAX_ORDERS} OS de cada vez: use a busca ou um filtro.` })
      const kind = body.kind === 'full' ? 'full' : 'simple', completed = body.completed === true
      const file = await serviceListPdf({ kind, completed, sections: body.sections, filters: body.filters }, { picture: body.picture === true })
      const name = `${completed ? 'Servicos concluidos' : 'Servicos em andamento'}${kind === 'simple' ? ' (simplificado)' : ''}.pdf`
      response.set('Cache-Control', 'no-store').type('application/pdf').attachment(name).send(file)
    } catch (error) {
      console.error('Falha ao exportar a lista de serviços:', error)
      response.status(500).json({ message: 'Não foi possível gerar o arquivo.' })
    }
  })
  return router
}
