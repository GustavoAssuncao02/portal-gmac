import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { offerHistory, pictureChanges, recordOfferHistory } from '../server/offerHistory.js'
import { requestDay } from '../server/retroactiveEntry.js'

// Histórico da oferta (2026-12-12, "Ver oferta"): everything done to an offer until it becomes an OS, with who did it.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const tube = { id: 'm1', name: 'Tubo 110mm', unit: 'm', quantity: 4, unitPrice: 35 }
const plan = (fields) => ({ materials: [tube], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 60 }, ...fields })
const text = (line) => [line.item, `${line.label}:`, line.from, line.from && line.to ? '→' : '', line.to].filter(Boolean).join(' ')

test('the life of an offer, from the creation to the acceptance undone, by two people', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  f.finishCreatedOffers = false
  const { issueAdminToken } = await f.serverModule('accounts.js')
  const as = async (id, name) => { const headers = { Authorization: `Bearer ${await issueAdminToken({ id, name, role: 'admin' })}` }; return (route, method, body) => f.adminRequest(route, method, body, headers) }
  const lola = await as('a1', 'Lola'), nilson = await as('a2', 'Carlos')
  const offer = (await lola('/offers', 'POST', { ...offerDraft, service: 'Ponta de rosca', quantity: 4, open: true })).data.item
  const path = `/offers/${offer.id}`
  const history = async () => (await lola(`${path}/history`)).data
  const titles = async () => (await history()).items.map((item) => [item.title, item.byName])
  assert.deepEqual(await titles(), [['Oferta inserida', 'Lola']])

  // Another person takes it over and fills it in. Every change saves by itself: one line of the history.
  await nilson(`${path}/take-over`, 'POST')
  await nilson(`${path}/resources`, 'PUT', plan({ stages: [], stageTimes: {} }))
  await nilson(`${path}/resources`, 'PUT', plan({ materials: [{ ...tube, quantity: 5 }], stages: [], stageTimes: {} }))
  await nilson(`${path}/resources`, 'PUT', plan({ materials: [{ ...tube, quantity: 5 }] }))
  let { items, partial, quotes } = await history()
  assert.deepEqual([partial, quotes], [false, 0])
  assert.deepEqual(items.map((item) => [item.title, item.byName]), [['Oferta alterada: materiais, etapas e características do serviço', 'Carlos'], ['Oferta assumida', 'Carlos'], ['Oferta inserida', 'Lola']])
  assert.match(text(items[0].lines[0]), /^Material incluído: TUBO 110MM · 5 m · R\$ 35,00\/m$/)
  assert.match(text(items[0].lines[1]), /^Etapa incluída: TORNEARIA · 1h/)
  // Tipo, Tipo de proposta and Tipo de serviço come unchecked: choosing them is a change of the offer.
  assert.deepEqual(items[0].lines.slice(2).map(text), ['Tipo: não informado → SERVIÇO', 'Tipo de proposta: não informado → NORMAL', 'Tipo de serviço: não informado → INTERNO'])
  assert.ok(items[0].until, 'the sequence has its end')

  // Another person: another line, with what was and what is. What is put back as it was leaves no trace.
  await lola(`${path}/resources`, 'PUT', plan({ materials: [] }))
  await lola(`${path}/resources`, 'PUT', plan({ materials: [{ ...tube, quantity: 5 }] }))
  assert.equal((await history()).items.length, 3)
  await lola(`${path}/resources`, 'PUT', plan({ materials: [{ ...tube, quantity: 6 }] }))
  assert.deepEqual((await history()).items[0].lines.map(text), ['Material alterado: TUBO 110MM · 5 m · R$ 35,00/m → TUBO 110MM · 6 m · R$ 35,00/m'])
  assert.equal((await nilson(`${path}/finish`, 'POST')).status, 200)

  // Two quotes; then a change in the data that discards the second one.
  const generate = async (unitPrice) => {
    const { draft } = (await lola(`${path}/proposal-draft?model=model-a`)).data
    const result = await lola(`${path}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, items: [{ ...draft.items[0], quantity: 1, unitPrice }] }, option: { key: 'B', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
  }
  await generate(500)
  await generate(450)
  const saved = (await lola('/offers')).data.items[0]
  assert.ok(!('history' in saved) && !('historyPartial' in saved), 'the lists do not carry the history')
  // Always ahead of today: a deadline before it is refused.
  const later = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10)
  const info = { cnpj: saved.cnpj, company: saved.company, requesters: [], buyer: '', service: saved.service, labelNumber: '', deadline: later, requestedAt: requestDay(saved.requestedAt), quantity: 8 }
  const asked = await nilson(path, 'PUT', info)
  assert.deepEqual([asked.status, asked.data.code, asked.data.quote.number], [409, 'QUOTE_DISCARD', '13484'])
  assert.equal((await nilson(`${path}?discardQuote=${encodeURIComponent(asked.data.quote.key)}`, 'PUT', info)).data.proposalDiscarded, true)
  items = (await history()).items
  assert.deepEqual([items[0].title, items[0].byName, items[0].lines.map(text)], ['Dados da oferta alterados', 'Carlos', [`Prazo solicitado: 20/12/2026 → ${later.split('-').reverse().join('/')}`, 'Quantidade: 4 unidades → 8 unidades', 'Cotação descartada: Nº 13484, que deixou de valer com esta mudança']])
  assert.deepEqual([items[1].title, items[1].lines.map(text)], ['Cotação nº 13484 gerada', ['Modelo: Modelo A', 'Opção: B', 'Valor: R$ 450,00', 'No lugar da cotação: Nº 13483']])
  // The PDF of each quote opens from its line, also the one no longer valid.
  for (const item of items.filter((row) => row.type === 'quote')) assert.equal((await fetch(`${f.url}${item.file.url}`, { headers: f.admin })).status, 200, item.title)
  assert.deepEqual([items[3].title, items[3].byName], ['Cadastro da oferta concluído', 'Carlos'])

  // The client refuses, the refusal is undone, the offer is accepted and the acceptance is undone.
  await generate(400)
  await lola(`${path}/decline`, 'POST', { reason: 'Preço', note: 'Achou caro' })
  await lola(`${path}/undecline`, 'POST')
  await f.serverModule('store.js').then(({ mutateStore }) => mutateStore((store) => { store.offers[0].resources.materials = [] }))
  const accepted = await nilson(`${path}/accept`, 'POST', { purchaseOrderNumber: '4500' })
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const code = accepted.data.item.code
  items = (await history()).items
  assert.deepEqual(items.slice(0, 4).map((item) => [item.title, item.byName, item.lines.map(text)]), [
    ['Oferta aceita', 'Carlos', [`OS gerada: ${code}`, 'Nº do pedido de compra: 4500']], ['Recusa do cliente desfeita', 'Lola', []],
    ['Cliente recusou a proposta', 'Lola', ['Opção: B', 'Motivo: Preço', 'Justificativa: Achou caro']], ['Cotação nº 13485 gerada', 'Lola', ['Modelo: Modelo A', 'Opção: B', 'Valor: R$ 400,00']],
  ])
  assert.deepEqual(items[0].orderCodes, [code])
  // Accepted, what changes is in the history of the OS; the files of the offer are in both (2026-12-29).
  const count = items.length
  assert.equal((await fetch(`${f.url}/api/offers/${offer.id}/attachments?name=foto.txt&type=text/plain`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/octet-stream' }, body: 'foto' })).status, 201)
  assert.equal((await history()).items.length, count + 1)
  assert.deepEqual([(await history()).items[0].title, (await history()).items[0].lines.map(text)], ['Anexo incluído', ['Anexo incluído: foto.txt']])
  assert.equal((await lola(`${path}/unaccept`, 'POST')).status, 200)
  assert.deepEqual((await history()).items[0].lines.map(text), [`OS cancelada: ${code}`])

  // Only with the session of the office; an offer that does not exist is not found. Nothing internal goes to the screen.
  assert.equal((await f.request(`${path}/history`)).status, 401)
  assert.equal((await lola('/offers/inexistente/history')).status, 404)
  assert.ok((await history()).items.every((item) => !('base' in item) && !('by' in item)))
})

test('an offer from before the history shows what its fields tell and goes on from there', () => {
  const material = (id, name, at, by) => ({ id, name, unit: 'kg', quantity: 2, unitPrice: 10, requestedAt: at, requestedByName: by })
  const offer = {
    id: 'o1', code: 'OF-2026-0001', origin: 'Inserida Manualmente', status: 'proposed', createdAt: '2026-11-10T12:00:00.000Z', createdByName: 'LOLA', requestedAt: '2026-11-05T12:00:00.000Z', company: 'Cliente', service: 'EIXO', quantity: 1, deadline: '2026-12-20', attachments: [],
    resources: { stages: ['turning'], materials: [material('a', 'Aço', '2026-11-10T12:05:00.000Z', 'LOLA'), material('b', 'Chapa', '2026-11-10T12:09:00.000Z', 'LOLA'), material('c', 'Rolamento', '2026-11-10T15:00:00.000Z', 'CARLOS')] },
    creationFinishedAt: '2026-11-10T15:10:00.000Z', creationFinishedByName: 'CARLOS',
    proposal: { key: 'A', generatedAt: '2026-11-11T12:00:00.000Z', generatedBy: 'LOLA', osValue: 200, document: { model: 'model-a', quoteNumber: '13510', total: 200 } },
    proposalEmails: [{ id: 'e1', sentAt: '2026-11-11T13:00:00.000Z', sentByName: 'LOLA', to: ['compras@example.invalid'], cc: [], subject: 'Proposta 13510', attachments: [{ id: 'f1', name: 'Proposta-13510.pdf', proposal: true }] }],
  }
  const store = { offers: [offer], orders: [] }
  const shown = offerHistory(store, offer)
  assert.equal(shown.partial, true)
  assert.deepEqual(shown.items.map((item) => [item.title, item.byName]), [['Proposta enviada por e-mail', 'LOLA'], ['Cotação nº 13510 gerada', 'LOLA'], ['Cadastro da oferta concluído', 'CARLOS'], ['Material incluído', 'CARLOS'], ['Materiais incluídos', 'LOLA'], ['Oferta inserida', 'LOLA']])
  assert.deepEqual(shown.items.at(-1).lines.map(text), ['Data da solicitação: 05/11/2026 (lançamento retroativo)'])
  assert.deepEqual(offerHistory(store, offer).items.map((item) => item.id), shown.items.map((item) => item.id), 'the same ids at every reading')

  // The first change keeps what was known, also the material that is being removed, and records from then on.
  const before = structuredClone(offer)
  offer.resources.materials = offer.resources.materials.slice(1)
  recordOfferHistory(store, before, offer, { id: 1, name: 'CARLOS' })
  const next = offerHistory(store, offer)
  assert.equal(next.partial, true)
  assert.equal(next.items.length, shown.items.length + 1)
  assert.deepEqual([next.items[0].title, next.items[0].lines.map(text)], ['Material removido', ['Material removido: AÇO · 2 kg · R$ 10,00/kg']])
  assert.equal(next.items.find((item) => item.title === 'Materiais incluídos').lines.length, 2)
  // Saving without changing anything records nothing.
  recordOfferHistory(store, structuredClone(offer), offer, { id: 2, name: 'LOLA' })
  assert.equal(offerHistory(store, offer).items.length, next.items.length)
})

test('an offer with several items says which one changed; removing the first one is not a change of the second', () => {
  const item = (id, service, fields = {}) => ({ id, service, description: service, quantity: '1 unidade', materials: [], labor: [], stages: [], times: {}, machines: {}, details: {}, ...fields })
  const picture = (items) => ({ company: 'X', description: 'PARADA DE JULHO', items, attachments: [], options: null, quote: null })
  const main = item('main', 'EIXO'), ring = item('r', 'ANEL'), hub = item('h', 'CUBO')
  assert.deepEqual(pictureChanges(picture([main, ring]), picture([main, { ...ring, quantity: '3 unidades' }, hub])).map(text), ['Item 2 (ANEL) Quantidade: 1 unidade → 3 unidades', 'Item incluído: CUBO · 1 unidade'])
  assert.deepEqual(pictureChanges(picture([main, ring, hub]), picture([{ ...ring, id: 'main' }, hub])).map(text), ['Item removido: EIXO · 1 unidade'])
  assert.deepEqual(pictureChanges(picture([main, ring]), picture([main])).map(text), ['Item removido: ANEL · 1 unidade'])
})
