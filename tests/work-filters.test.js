import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { clearWorkFilter, describeWorkFilters, emptyWorkFilters, filterNumber, matchesWorkFilters, normalizeWorkFilters, offerFacts, orderFacts, workFilterOptions, workFiltersProblem } from '../src/workFilters.js'
import createServiceListExportRouter, { SERVICE_LIST_TYPE, serviceListPdf } from '../server/serviceListExport.js'

// Filtros avançados of Ofertas e serviços, Serviços em andamento and Serviços concluídos, and the Exportar of the services
// (2026-12-15). Fictitious data only.
const proposal = (fields = {}) => ({ key: 'A', margin: 7.5, osValue: 1040, document: { model: 'model-a', total: 1040, quoteNumber: '13521' }, generatedAt: '2026-10-13T12:00:00.000Z', stages: ['turning'], ...fields })
const offers = [
  { id: 'o1', code: 'OF-1', company: 'Belgo', requesters: [{ name: 'Ana' }, { name: 'Bruno' }], buyer: 'Carla', origin: 'Inserida Manualmente', requestedAt: '2026-10-11T13:00:00.000Z', createdAt: '2026-10-12T13:00:00.000Z', deadline: '2026-10-30', quantity: 3, labelNumber: '4521', resources: { stages: ['turning', 'milling'], laborEntries: [{ type: 'machine', resource: 'Torno CNC', hours: 2 }] }, proposal: proposal(), status: 'accepted', attachments: [{ id: 'f1', name: 'desenho.pdf' }], proposalEmails: [{ id: 'e1', sentAt: '2026-10-13T14:00:00.000Z', to: ['compras@example.invalid'], attachments: [] }] },
  { id: 'o2', code: 'OF-2', company: 'Alfa', requesters: [{ name: 'Davi' }], origin: 'Site', requestedAt: '2026-11-02', createdAt: '2026-11-02T10:00:00.000Z', deadline: '2026-11-20', proposalDeadline: '2026-11-05', quantity: 10, labelNumber: '', resources: { stages: ['painting'], kind: 'product', serviceLocation: 'external' }, proposal: proposal({ key: 'B', margin: 20, osValue: 5000, generatedAt: '2026-11-03T12:00:00.000Z', document: { model: 'nestle', total: 5000, quoteNumber: '13600' }, stages: ['painting'] }), status: 'proposed', attachments: [] },
  { id: 'o3', code: 'OF-3', company: 'Belgo', requesters: [{ name: 'Ana' }], requestedAt: '2026-11-10', createdAt: '2026-11-10T10:00:00.000Z', deadline: '2026-12-01', quantity: 1, quantityPending: true, extraItems: [{ id: 'i2', service: 'Bucha', quantity: 4, resources: { stages: ['turning'] } }], status: 'review' },
]
const orders = [
  { code: 'OS-1', offerId: 'o1', company: 'Belgo', quantity: 3, createdAt: '2026-10-14T12:00:00.000Z', requestedAt: offers[0].requestedAt, deadline: '2026-10-30', labelNumber: '4521', proposal: proposal({ deadline: '2026-10-28' }), resources: offers[0].resources, entryInvoiceNumber: '55', purchaseOrderNumber: '', invoices: [{ number: '4955' }], returnNotes: [], purchaseOrders: [{ id: 'p1' }], operation: { status: 'completed', completedAt: '2026-10-27T15:00:00.000Z', stages: [{ key: 'stage-1', name: 'TORNEARIA' }, { key: 'stage-2', name: 'Pintura' }] } },
]

test('the facts of an offer and of an OS are read the same way', () => {
  const [first, second, third] = offers.map((offer) => offerFacts(offer, orders))
  assert.deepEqual(first.dates, { requested: ['2026-10-11'], inserted: ['2026-10-12'], quote: ['2026-10-13'], proposalDeadline: [], deadline: ['2026-10-30'], order: ['2026-10-14'] })
  assert.deepEqual([first.value, first.margin, first.quantity, first.stages, first.machines], [1040, 7.5, 3, ['turning', 'milling'], ['TORNO CNC']])
  assert.deepEqual(first.has, { quote: true, emailed: true, label: true, order: true, purchaseOrder: false, entryInvoice: true, invoice: true, returnNote: false, attachments: true, multiItem: false })
  assert.deepEqual([first.requesters, first.buyer, first.model, first.option, first.kind], [['Ana', 'Bruno'], 'Carla', 'model-a', 'A', 'Serviço'])
  assert.deepEqual([second.kind, second.model, second.origin, second.has.order, second.dates.proposalDeadline], ['Produto', 'nestle', 'Site', false, ['2026-11-05']])
  // Several items: the stages of all of them; an item "a definir" stays out of the quantity; no proposal, no value.
  assert.deepEqual([third.has.multiItem, third.quantity, third.value, third.margin, third.stages], [true, 4, null, null, ['turning']])
  const order = orderFacts(orders[0], offers)
  // The stages of the production keep their names: TORNEARIA is the stage "turning", Pintura "painting".
  assert.deepEqual(order.stages.sort(), ['milling', 'painting', 'turning'])
  assert.deepEqual([order.dates.order, order.dates.delivery, order.dates.completed, order.dates.inserted], [['2026-10-14'], ['2026-10-28'], ['2026-10-27'], ['2026-10-12']])
  assert.deepEqual([order.has.administrative, order.has.invoice, order.has.purchaseOrder, order.has.emergency, order.requesters], [true, true, false, false, ['Ana', 'Bruno']])
  // "Proposta enviada por e-mail": the e-mails stay on the offer, and its OS takes them from there.
  assert.deepEqual([first.has.emailed, second.has.emailed, third.has.emailed, order.has.emailed, orderFacts({ code: 'OS-9' }, offers).has.emailed], [true, false, false, true, false])
})

test('the filters combine: dates, ranges, stages, numbers and the lists', () => {
  const facts = offers.map((offer) => offerFacts(offer, orders))
  const found = (filters) => offers.filter((offer, index) => matchesWorkFilters(facts[index], normalizeWorkFilters({ ...emptyWorkFilters, ...filters }, 'offers'))).map((offer) => offer.code)
  assert.deepEqual(found({}), ['OF-1', 'OF-2', 'OF-3'])
  assert.deepEqual(found({ marginMin: '5', marginMax: '10' }), ['OF-1'], 'margem entre 5% e 10%')
  assert.deepEqual(found({ marginMin: '7,5', marginMax: '7,5' }), ['OF-1'], 'the edges count')
  assert.deepEqual(found({ valueMin: '1.000', valueMax: '2.000,00' }), ['OF-1'])
  assert.deepEqual(found({ valueMin: '1000' }), ['OF-1', 'OF-2'], 'no proposal, no value: out')
  assert.deepEqual(found({ quantityMin: '4' }), ['OF-2', 'OF-3'])
  assert.deepEqual(found({ stages: ['turning'] }), ['OF-1', 'OF-3'])
  assert.deepEqual(found({ stages: ['turning', 'milling'] }), ['OF-1'], 'all the stages marked')
  assert.deepEqual(found({ stages: ['milling', 'painting'], stagesMode: 'any' }), ['OF-1', 'OF-2'], 'any of them')
  assert.deepEqual(found({ has: { label: 'yes' } }), ['OF-1'])
  assert.deepEqual(found({ has: { label: 'no', quote: 'no' } }), ['OF-3'])
  assert.deepEqual(found({ has: { entryInvoice: 'yes' } }), ['OF-1'], 'a note of the OS of the offer')
  assert.deepEqual(found({ has: { emailed: 'yes' } }), ['OF-1'])
  assert.deepEqual(found({ has: { emailed: 'no' } }), ['OF-2', 'OF-3'], 'a proposal only generated was not sent')
  assert.deepEqual(found({ dateField: 'requested', from: '2026-11-01', to: '2026-11-30' }), ['OF-2', 'OF-3'])
  assert.deepEqual(found({ dateField: 'quote', from: '2026-10-13', to: '2026-10-13' }), ['OF-1'])
  assert.deepEqual(found({ dateField: 'order', from: '2026-10-01' }), ['OF-1'], 'no OS, no date of the OS')
  assert.deepEqual(found({ client: 'BELGO' }), ['OF-1', 'OF-3'], 'capitals do not matter')
  assert.deepEqual(found({ requester: 'bruno' }), ['OF-1'])
  assert.deepEqual(found({ origin: 'SITE', model: 'nestle', option: 'B', kind: 'Produto' }), ['OF-2'])
  assert.deepEqual(found({ machine: 'TORNO CNC' }), ['OF-1'])
  assert.deepEqual(found({ location: 'Externo' }), ['OF-2'])
  assert.deepEqual(found({ location: 'Interno' }), ['OF-1', 'OF-3'])
})

test('"Tipo de serviço": the OS says where it is now, an offer without OS what was chosen', () => {
  const [first, second, third] = offers.map((offer) => offerFacts(offer, orders))
  // OF-3: the first item has no choice yet, the second one is an older item (internal).
  assert.deepEqual([first.locations, second.locations, third.locations], [['Interno'], ['Externo'], ['Interno']])
  assert.deepEqual(offerFacts({ id: 'novo', resources: { stages: ['turning'], kind: null, urgency: null, serviceLocation: null } }).locations, [], 'not chosen: neither one')
  // Ver OS switched the OS to Externo: the OS and its offer follow it.
  const moved = { ...orders[0], locationChanges: [{ from: 'internal', to: 'external', at: '2026-10-20T12:00:00.000Z' }] }
  assert.deepEqual([orderFacts(orders[0], offers).locations, orderFacts(moved, offers).locations, offerFacts(offers[0], [moved]).locations], [['Interno'], ['Externo'], ['Externo']])
  // Several items, one OS each: an item without OS yet keeps its choice.
  const multi = { id: 'o4', code: 'OF-4', status: 'accepted', resources: { stages: ['turning'], serviceLocation: 'internal' }, orderCode: 'OS-4', extraItems: [{ id: 'i9', service: 'Eixo', quantity: 1, resources: { stages: ['turning'], serviceLocation: 'external' }, orderCode: null }] }
  const multiOrder = { code: 'OS-4', offerId: 'o4', offerItem: { id: 'main' }, resources: { serviceLocation: 'internal' }, locationChanges: [{ from: 'internal', to: 'external', at: '2026-10-20T12:00:00.000Z' }] }
  assert.deepEqual(offerFacts(multi, [multiOrder]).locations, ['Externo'])
  assert.deepEqual(offerFacts({ ...multi, extraItems: [{ ...multi.extraItems[0], resources: { stages: ['turning'], serviceLocation: 'internal' } }] }, [multiOrder]).locations, ['Interno', 'Externo'])
  const services = normalizeWorkFilters({ location: 'Externo' }, 'services')
  assert.deepEqual([matchesWorkFilters(orderFacts(moved, offers), services), matchesWorkFilters(orderFacts(orders[0], offers), services)], [true, false])
  assert.deepEqual(describeWorkFilters(services, 'completed').map((chip) => chip.text), ['Tipo de serviço: Externo'])
  assert.equal(describeWorkFilters(clearWorkFilter(services, 'location'), 'services').length, 0)
  assert.equal(normalizeWorkFilters({ location: 'Externo' }, 'offers').location, 'Externo')
})

test('the chips say what is in use, and each one comes off alone', () => {
  const filters = normalizeWorkFilters({ dateField: 'order', from: '2026-10-01', to: '2026-10-31', marginMin: '5', marginMax: '10', valueMax: '2000', stages: ['turning', 'milling'], has: { emailed: 'no', entryInvoice: 'yes', returnNote: 'no', emergency: 'yes' }, client: 'BELGO' }, 'services')
  const chips = describeWorkFilters(filters, 'services')
  assert.deepEqual(chips.map((chip) => chip.text), ['Criação da OS: 01/10/2026 a 31/10/2026', 'Valor da OS: até R$ 2.000,00', 'Margem de lucro: 5% a 10%', 'Etapas: Tornearia e Freza', 'Proposta não enviada por e-mail', 'Com nota de entrada', 'Sem nota de retorno', 'Emergencial', 'Cliente: BELGO'])
  const less = clearWorkFilter(filters, 'has:returnNote')
  assert.deepEqual(less.has, { emailed: 'no', entryInvoice: 'yes', emergency: 'yes' })
  assert.deepEqual(describeWorkFilters(normalizeWorkFilters({ has: { emailed: 'yes' } }, 'offers'), 'offers').map((chip) => chip.text), ['Proposta enviada por e-mail'])
  assert.deepEqual(describeWorkFilters(clearWorkFilter(clearWorkFilter(filters, 'margin'), 'date'), 'services').length, chips.length - 2)
  assert.deepEqual(describeWorkFilters(normalizeWorkFilters({ from: '2026-10-01' }, 'offers'), 'offers').map((chip) => chip.text), ['Data da solicitação: a partir de 01/10/2026'])
  assert.equal(describeWorkFilters(emptyWorkFilters, 'offers').length, 0)
})

test('what is typed wrong is said, and a saved state of another version never breaks the screen', () => {
  assert.equal(workFiltersProblem({ ...emptyWorkFilters, marginMin: '12', marginMax: '10' }), 'Margem de lucro: o mínimo é maior que o máximo.')
  assert.equal(workFiltersProblem({ ...emptyWorkFilters, from: '2026-10-10', to: '2026-10-01' }), 'A data final é antes da inicial.')
  assert.equal(workFiltersProblem({ ...emptyWorkFilters, valueMin: 'dez' }), 'Valor: o mínimo não é um número.')
  assert.equal(workFiltersProblem({ ...emptyWorkFilters, valueMin: 'R$ 1.500,50', valueMax: '1600' }), '')
  assert.deepEqual([filterNumber('R$ 1.500,50'), filterNumber('10%'), filterNumber('7.5'), filterNumber('')], [1500.5, 10, 7.5, null])
  assert.deepEqual(['1.000', '12.345.678', '0.125', '1500.5'].map(filterNumber), [1000, 12345678, 0.125, 1500.5], 'a point before three digits separates the thousands')
  const odd = normalizeWorkFilters({ dateField: 'completed', stages: 'x', has: { emergency: 'yes', nothing: 'yes', label: 'talvez' }, marginMin: { x: 1 } }, 'offers')
  assert.deepEqual([odd.dateField, odd.stages, odd.has, odd.marginMin], ['requested', [], {}, ''], 'Ofertas has no date of conclusion nor "Emergencial"')
  assert.deepEqual(normalizeWorkFilters(null, 'completed').dateField, 'requested')
})

test('the lists of the window offer only what the records have', () => {
  const options = workFilterOptions([...offers.map((offer) => offerFacts(offer, orders)), orderFacts(orders[0], offers)])
  assert.deepEqual(options.client, ['ALFA', 'BELGO'])
  assert.deepEqual(options.requester, ['ANA', 'BRUNO', 'DAVI'])
  assert.deepEqual(options.model, [['model-a', 'Modelo A'], ['nestle', 'Nestlé']])
  assert.deepEqual(options.option, [['A', 'Opção A'], ['B', 'Opção B']])
  assert.deepEqual(options.location, ['Interno', 'Externo'])
  assert.deepEqual(workFilterOptions([offerFacts(offers[1], orders)]).location, ['Externo'])
  assert.deepEqual(options.stages, [['Usinagem', [['milling', 'Freza'], ['turning', 'Tornearia']]], ['Pintura', [['painting', 'Pintura']]]])
})

const readPdf = async (bytes) => {
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise
  let text = ''
  for (let number = 1; number <= document.numPages; number++) text += ` ${(await (await document.getPage(number)).getTextContent()).items.map((item) => item.str).join(' ')}`
  return { text, pages: document.numPages }
}
const row = (code, fields = {}) => ({ code, service: `EIXO ${code}`, company: 'BELGO', city: 'SERRA', quantity: '3 UN', pieces: '1 de 3', stage: 'Usinagem · TORNEARIA', stages: '1. TORNEARIA · 1/3', active: '01:30:00', remaining: '2 dias', delivery: '28/10/2026', status: 'Dentro do prazo', statusNote: 'Em execução', value: 'R$ 1.040,00', margin: '7,5%', ...fields })

test('the PDF of the services: the blocks of the screen, in their order, with the columns of the panel', async () => {
  const sections = [{ name: 'Em produção', rows: [row('OS-3'), row('OS-1', { flags: 'Emergencial' })] }, { name: 'Não faturado', rows: [row('OS-2', { status: 'Não faturado', statusNote: '' })] }, { name: 'Faturado (últimos 30 dias)', rows: [] }]
  const simple = await readPdf(await serviceListPdf({ kind: 'simple', sections, filters: ['Filtro: Todos', 'Filtros: Margem de lucro: 5% a 10%'] }))
  for (const value of ['Em produção', 'Não faturado', 'Etapa atual', 'Tempo ativo', 'Entrega 28/10/2026', 'Filtros: Margem de lucro: 5% a 10%', 'Emergencial']) assert.ok(simple.text.includes(value), value)
  assert.ok(simple.text.indexOf('OS-3') < simple.text.indexOf('OS-1') && simple.text.indexOf('OS-1') < simple.text.indexOf('OS-2'), 'the order of the screen')
  assert.ok(!simple.text.includes('Faturado (últimos'), 'an empty block stays out')
  const full = await readPdf(await serviceListPdf({ kind: 'full', sections }))
  // The reader of the PDF may split a number in pieces ("7" ",5%"): compared without spaces.
  const squash = (value) => value.replace(/\s/g, '')
  for (const value of ['Valor da OS', 'R$ 1.040,00', 'Margem', '7,5%', 'Etapas', '1. TORNEARIA · 1/3', 'Tempo restante']) assert.ok(squash(full.text).includes(squash(value)), value)
  const completed = await readPdf(await serviceListPdf({ kind: 'simple', completed: true, sections: [{ name: 'Serviços concluídos', rows: [row('OS-9', { collaborators: 'JOÃO', completion: '27/10/2026 15:00', administrative: 'Possui (1)' })] }] }))
  for (const value of ['Serviços concluídos', 'Colaboradores', 'JOÃO', 'Conclusão', 'Possui (1)']) assert.ok(completed.text.includes(value), value)
})

test('the route of the services takes a big list with its own type, only for administrators', async (context) => {
  const app = express()
  app.use(express.json())
  app.use('/api', createServiceListExportRouter((request, response, next) => request.headers.authorization === 'Bearer admin' ? next() : response.status(403).json({ message: 'Acesso negado.' })))
  const server = app.listen(0)
  context.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/api/service-list/export`
  const send = (body, token = 'admin') => fetch(url, { method: 'POST', headers: { 'Content-Type': SERVICE_LIST_TYPE, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  assert.equal((await send({ sections: [] }, 'staff')).status, 403)
  assert.equal((await send({ sections: 'x' })).status, 400)
  assert.equal((await send({ sections: [{ name: 'A', rows: Array.from({ length: 5001 }, () => ({})) }] })).status, 400)
  const rows = Array.from({ length: 200 }, (_, index) => row(`OS-${index + 1}`, { description: 'Texto longo da OS. '.repeat(40) }))
  const body = { kind: 'full', completed: true, sections: [{ name: 'Serviços concluídos', rows }] }
  assert.ok(JSON.stringify(body).length > 150_000)
  const response = await send(body)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-disposition'), /Servicos concluidos\.pdf/)
  const simple = await send({ kind: 'simple', sections: [{ name: 'Em produção', rows: rows.slice(0, 2) }] })
  assert.match(simple.headers.get('content-disposition'), /Servicos em andamento \(simplificado\)\.pdf/)
  assert.equal(Buffer.from(await simple.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
})
