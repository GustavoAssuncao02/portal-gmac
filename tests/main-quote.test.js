import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { currentQuote } from '../server/quoteStatus.js'

// Cotação principal (2026-12-14): any quote of the offer may be the main one again, with its number, value and PDF, at any
// time. Where the system is different, who chooses says which side stays.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }

async function setup(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { issueAdminToken } = await f.serverModule('accounts.js')
  f.admin = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Nilson', role: 'admin' })}` }
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).data.item
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const steel = { id: 'm1', name: 'Chapa', detail: '1/4', unit: 'kg', quantity: 10, unitPrice: 8 }
  const planOf = (minutes, materials = [steel]) => ({ materials, laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: minutes }, stageResources: { turning: { type: 'machine', id: machine.id } } })
  const listed = async (id) => ok(await f.adminRequest('/offers')).items.find((item) => item.id === id)
  const quotes = async (id) => ok(await f.adminRequest(`/offers/${id}/quotes`))
  const draftOf = async (id, query = '') => ok(await f.adminRequest(`/offers/${id}/proposal-draft?model=model-a&value=680${query}`)).draft
  const generate = async (id, price, { option = { key: 'A', margin: 20, discount: 0 }, query = '', quantity = null, ...body } = {}) => {
    const draft = await draftOf(id, query)
    return ok(await f.adminRequest(`/offers/${id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice: price, ...(quantity ? { quantity } : {}) }] }, option, ...body })).item
  }
  const edit = (offer, changes) => f[offer.proposal ? 'confirmedRequest' : 'adminRequest'](`/offers/${offer.id}`, 'PUT', { cnpj: offer.cnpj, company: offer.company, requesters: [offer.requester].filter(Boolean), buyer: offer.buyer || '', service: offer.service, description: offer.description, labelNumber: offer.labelNumber || '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: offer.quantity, quantityUnit: offer.quantityUnit, ...changes })
  const create = async (fields, minutes = 300) => { const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, ...fields })).item; ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', planOf(minutes))); return offer }
  const main = (id, quoteId, body = {}) => f.adminRequest(`/offers/${id}/quotes/${quoteId}/main`, 'POST', body)
  const events = async (id) => ok(await f.adminRequest(`/offers/${id}/history`)).items
  // Two quotes: 13483 (5 pieces, 10 kg, 5 h, "Eixo") and 13484 (8 pieces, 10 + 4 kg, 6 h, "Eixo retificado"), the main one.
  const twoQuotes = async () => {
    const offer = await create({ service: 'Eixo', quantity: 5, requesters: ['Francisco'], buyer: 'Karoline' })
    await generate(offer.id, 200)
    ok(await edit(await listed(offer.id), { service: 'Eixo retificado', quantity: 8, requesters: ['Marta'] }))
    ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', planOf(360, [steel, { id: 'm2', name: 'Barra', detail: '', unit: 'kg', quantity: 4, unitPrice: 5 }])))
    await generate(offer.id, 150)
    const [second, first] = (await quotes(offer.id)).items
    assert.deepEqual([second.number, second.current, first.number, first.choosable], ['13484', true, '13483', true])
    return { offer, first, second }
  }
  return { f, ok, listed, quotes, draftOf, generate, edit, create, main, events, twoQuotes, planOf }
}

test('an old quote is the main one again, and the system stays as it is until told otherwise', async (t) => {
  const { f, ok, listed, quotes, main, events, twoQuotes } = await setup(t)
  const { offer, first } = await twoQuotes()
  const rows = (list) => list.map((row) => [row.label, row.quoted, row.now])
  const expected = [['Peça/serviço', 'Eixo', 'EIXO RETIFICADO'], ['Solicitante', 'FRANCISCO', 'MARTA'], ['Quantidade', '5 unidades', '8 unidades'], ['Materiais', 'Sem este material', 'BARRA · 4 kg · R$ 5,00/kg'], ['Etapas e horas', 'TORNEARIA · 5h · TORNO CNC', 'TORNEARIA · 6h · TORNO CNC']]
  assert.deepEqual(rows(first.differences), expected)

  // Different data: it is asked, nothing changes before the answer.
  const asked = await main(offer.id, first.id)
  assert.deepEqual([asked.status, asked.data.code, rows(asked.data.differences)], [409, 'QUOTE_DATA', expected])
  assert.equal(currentQuote(await listed(offer.id)).number, '13484')
  assert.equal((await main(offer.id, 'outra', { takeData: true })).status, 404)

  ok(await main(offer.id, first.id, { takeData: false }))
  let now = await listed(offer.id)
  assert.deepEqual([now.status, now.service, now.quantity, now.resources.materials.length, now.requester], ['proposed', 'EIXO RETIFICADO', 8, 2, 'MARTA'])
  assert.deepEqual([currentQuote(now).number, currentQuote(now).total, now.proposal.document.quoteNumber, now.proposal.chosenByName, now.proposal.dataChoice], ['13483', 1000, '13483', 'Nilson', 'system'])
  assert.deepEqual(rows(now.proposal.differences), expected, 'the screens go on showing it')
  assert.deepEqual(['basis' in now.proposal, now.quoteHistory.map((quote) => [quote.number, 'document' in quote, 'basis' in quote])], [false, [['13484', false, false]]])
  // The costs are the ones of today: 80 + 20 of material and 6 h of 90.
  assert.deepEqual([now.proposal.serviceValue, now.proposal.osValue, now.proposal.margin], [640, 1000, 56.3])
  const pdf = await fetch(`${f.url}/api/offers/${offer.id}/proposal.pdf`, { headers: f.admin })
  assert.match(pdf.headers.get('content-disposition'), /Proposta-13483\.pdf/)
  let [event] = await events(offer.id)
  assert.deepEqual([event.title, event.byName, event.lines.map((line) => [line.label, line.from, line.to]), event.file.name], ['Cotação principal trocada', 'Nilson', [['Cotação principal', 'Nº 13484 · R$ 1.200,00', 'Nº 13483 · R$ 1.000,00'], ['Dados do sistema', undefined, 'Mantidos, diferentes dos da cotação']], 'Proposta-13483.pdf'])

  // "Usar os dados da cotação no sistema".
  assert.equal((await f.adminRequest(`/offers/${offer.id}/quote-data`, 'POST', { quote: 'outra' })).status, 409)
  ok(await f.adminRequest(`/offers/${offer.id}/quote-data`, 'POST', { quote: currentQuote(now).key }))
  now = await listed(offer.id)
  assert.deepEqual([now.service, now.quantity, now.resources.materials.map((row) => row.name), now.resources.stageTimes, now.requester, now.requesters.length], ['EIXO', 5, ['Chapa'], { turning: 300 }, 'FRANCISCO', 1])
  assert.deepEqual([now.proposal.differences, now.proposal.serviceValue, now.proposal.margin, currentQuote(now).number, currentQuote(now).total], [[], 530, 88.7, '13483', 1000])
  ;[event] = await events(offer.id)
  assert.deepEqual(event.lines.filter((line) => line.area === 'quote').map((line) => line.to), ['O sistema ficou com os dados da cotação nº 13483'])
  assert.ok(event.lines.some((line) => line.label === 'Quantidade' && line.to === '5 unidades'))
  assert.equal((await f.adminRequest(`/offers/${offer.id}/quote-data`, 'POST', { quote: currentQuote(now).key })).status, 409, 'nothing left to take')

  // Back to the other one, now taking its data in the same step; and as many times as needed.
  const other = (await quotes(offer.id)).items.find((quote) => quote.number === '13484')
  ok(await main(offer.id, other.id, { takeData: true }))
  now = await listed(offer.id)
  assert.deepEqual([currentQuote(now).number, now.service, now.quantity, now.resources.materials.length, now.requester, now.proposal.differences, now.proposal.margin], ['13484', 'EIXO RETIFICADO', 8, 2, 'MARTA', [], 87.5])
  assert.deepEqual((await quotes(offer.id)).items.map((quote) => [quote.number, quote.current]), [['13484', true], ['13483', false]])
  assert.equal((await fetch(`${f.url}/api/offers/${offer.id}/quotes/${other.id}/main`, { method: 'POST' })).status, 401)
})

test('a quote discarded by a change comes back, and another is made with the data of the system', async (t) => {
  const { f, ok, listed, quotes, draftOf, generate, edit, create, main } = await setup(t)
  const offer = await create({ service: 'Mancal', quantity: 2 })
  await generate(offer.id, 400)
  ok(await edit(await listed(offer.id), { quantity: 3 }))
  assert.equal((await listed(offer.id)).proposal, null)
  const [lost] = (await quotes(offer.id)).items
  ok(await main(offer.id, lost.id, { takeData: false }))
  const back = await listed(offer.id)
  assert.deepEqual([back.status, currentQuote(back).number, back.quantity, back.proposal.differences.map((row) => row.field)], ['proposed', '13483', 3, ['quantity']])

  // The form comes with what the system has; the number is the one chosen.
  const typed = { ...await draftOf(offer.id) }
  assert.deepEqual([typed.quoteNumber, typed.items[0].quantity], ['13484', 3])
  assert.equal((await draftOf(offer.id, '&number=keep')).quoteNumber, '13483')
  const again = await generate(offer.id, 450, { query: '&number=keep', keepNumber: true })
  assert.equal(again.proposal.document.quoteNumber, '13483')
  const list = (await quotes(offer.id)).items
  assert.deepEqual(list.map((quote) => [quote.number, quote.total, quote.current]), [['13483', 1350, true], ['13483', 800, false]])
  for (const quote of list) assert.equal((await fetch(`${f.url}${quote.file.url}`, { headers: f.admin })).status, 200)
  assert.deepEqual((await listed(offer.id)).proposal.differences, [])
  // Only with the choice, and only the number of this offer: the rule of one number for each PDF stays.
  assert.equal((await generate(offer.id, 460, { query: '&number=keep' })).proposal.document.quoteNumber, '13484')
  const other = await create({ service: 'Polia' })
  const draft = { ...await draftOf(other.id), quoteNumber: '13483' }
  assert.equal(ok(await f.adminRequest(`/offers/${other.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option: {}, keepNumber: true })).item.proposal.document.quoteNumber, '13485')
})

test('a quote from before this version is compared by its PDF', async (t) => {
  const { f, ok, listed, quotes, edit, create, generate, main } = await setup(t)
  const offer = await create({ service: 'Flange', quantity: 4, requesters: ['Francisco'] })
  await generate(offer.id, 100)
  await f.mutateStore((store) => { const item = store.offers.find((entry) => entry.id === offer.id); delete item.proposal.basis })
  // The first change keeps what the system had, so the next ones are compared with it.
  ok(await edit(await listed(offer.id), { quantity: 6 }))
  assert.deepEqual((await quotes(offer.id)).items.map((quote) => [quote.dataKept, quote.differences.map((row) => row.field)]), [[true, ['quantity']]])
  await f.mutateStore((store) => { for (const quote of store.offers.find((entry) => entry.id === offer.id).quoteHistory) { delete quote.basis; delete quote.option } })
  ok(await edit(await listed(offer.id), { service: 'Flange cega', requesters: ['Marta', 'Ana'], quantity: 6 }))
  const [old] = (await quotes(offer.id)).items
  assert.deepEqual([old.dataKept, old.differences.map((row) => [row.field, row.quoted, row.now])], [false, [['service', 'Flange', 'FLANGE CEGA'], ['requester', 'FRANCISCO', 'MARTA, ANA'], ['quantity', '4 unidades', '6 unidades']]])
  ok(await main(offer.id, old.id, { takeData: true }))
  const now = await listed(offer.id)
  assert.deepEqual([now.service, now.quantity, now.requester, now.proposal.differences, currentQuote(now).total], ['FLANGE', 4, 'FRANCISCO', [], 400])
  // Only the PDF of an e-mail was kept: there is no value to go back to.
  await f.mutateStore((store) => { store.offers.find((entry) => entry.id === offer.id).quoteHistory = [{ id: 'q0', number: '13400', model: 'model-a', generatedAt: '2026-10-01T12:00:00.000Z', document: null }] })
  const [, pdfOnly] = (await quotes(offer.id)).items
  assert.deepEqual([pdfOnly.choosable, /só ficou guardado o PDF/.test(pdfOnly.blocked), (await main(offer.id, 'q0', {})).status], [false, true, 409])
})

test('the acceptance asks which quote the client approved, and the OS takes it', async (t) => {
  const { f, ok, listed, twoQuotes, events, main, quotes } = await setup(t)
  const { offer, first } = await twoQuotes()
  const refused = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { quote: { id: first.id } })
  assert.deepEqual([refused.status, refused.data.code, (await listed(offer.id)).status], [409, 'QUOTE_DATA', 'proposed'])
  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { purchaseOrderNumber: '45', quote: { id: first.id, takeData: true } })).item
  assert.deepEqual([order.service, order.quantity, order.resources.stageTimes, order.proposal.document.quoteNumber, order.proposal.osValue, order.purchaseOrderNumber], ['EIXO', 5, { turning: 300 }, '13483', 1000, '45'])
  for (const key of ['basis', 'option', 'spans', 'chosenAt', 'chosenByName', 'dataChoice', 'systemOnly']) assert.equal(key in order.proposal, false, key)
  assert.deepEqual((await events(offer.id)).slice(0, 2).map((event) => event.title), ['Oferta aceita', 'Cotação principal trocada'])

  // With the OS open, at any time: the value and the number change; quantity, materials and stages only in Editar OS.
  const data = await quotes(offer.id), other = data.items.find((quote) => quote.number === '13484')
  assert.deepEqual([data.orders.map((item) => [item.code, item.invoices, item.receivables]), other.choosable], [[[order.code, 0, 0]], true])
  assert.deepEqual(other.differences.map((row) => [row.field, Boolean(row.inOrder)]), [['service', false], ['requester', false], ['quantity', true], ['materials', true], ['work', true]])
  ok(await main(offer.id, other.id, { takeData: true }))
  const { orders } = { orders: ok(await f.adminRequest('/orders')).items }
  const changed = orders.find((item) => item.code === order.code), after = await listed(offer.id)
  assert.deepEqual([changed.service, changed.quantity, changed.resources.stageTimes, changed.proposal.document.quoteNumber, changed.proposal.osValue, changed.proposal.serviceValue, changed.proposal.margin], ['EIXO RETIFICADO', 5, { turning: 300 }, '13484', 1200, 530, 126.4])
  assert.deepEqual([after.status, after.orderCode, after.requester, currentQuote(after).number, after.proposal.osValue, after.proposal.margin], ['accepted', order.code, 'MARTA', '13484', 1200, 126.4])
  const event = changed.auditEvents.at(-1)
  assert.deepEqual([event.type, event.employeeName, event.details], ['quote_changed', 'Nilson', 'Cotação nº 13483 (R$ 1.000,00) trocada pela nº 13484 (R$ 1.200,00). Serviço: EIXO → EIXO RETIFICADO; Solicitante: FRANCISCO → MARTA.'])
  assert.deepEqual(after.proposal.differences.map((row) => row.field), ['quantity', 'materials', 'work'])
})

test('an e-mail belongs to the quote that was valid when it left', async (t) => {
  const { f, ok, listed, quotes, generate, create, main } = await setup(t)
  const offer = await create({ service: 'Bucha', quantity: 1 })
  await generate(offer.id, 300)
  const mail = (id, number) => f.mutateStore((store) => { const item = store.offers.find((entry) => entry.id === offer.id); item.proposalEmails = [{ id, sentAt: new Date().toISOString(), sentByName: 'Ana', to: ['a@b.com'], attachments: [{ id: `f${id}`, name: `Proposta-${number}.pdf`, proposal: true }] }, ...(item.proposalEmails || [])] })
  await generate(offer.id, 350, { query: '&number=keep', keepNumber: true })
  await mail('e1', '13483')
  const sent = async () => (await quotes(offer.id)).items.map((quote) => [quote.total, quote.current, Boolean(quote.sentAt)])
  assert.deepEqual(await sent(), [[350, true, true], [300, false, false]])
  ok(await main(offer.id, (await quotes(offer.id)).items[1].id))
  assert.deepEqual(await sent(), [[300, true, false], [350, false, true]], 'the one chosen again was never sent')
  assert.equal(currentQuote(await listed(offer.id)).sentAt, null)
  await mail('e2', '13483')
  assert.deepEqual(await sent(), [[300, true, true], [350, false, true]])
})

test('a Nestlé quote made again keeps its number when asked to, even after it was sent', async (t) => {
  const { f, ok, listed, quotes, edit, main } = await setup(t)
  await (await f.serverModule('stageCatalog.js')).ensureStageCatalog()
  const machine = (await f.adminRequest('/machines')).data.items[0]
  const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, cnpj: '60.409.075/0120-88', company: 'Nestlé de teste', labelNumber: '', quantity: 1, service: 'Guia' })).item
  const plan = (minutes) => ({ kind: 'service', materials: [], laborEntries: [], stages: ['ct-nestle-fs-l11'], stageTimes: { 'ct-nestle-fs-l11': minutes }, stageResources: { 'ct-nestle-fs-l11': { type: 'machine', id: machine.id } } })
  ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan(120)))
  const sheet = async (query = '') => ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=nestle&value=0${query}`))
  const make = async (query, body = {}) => ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'nestle', document: (await sheet(query)).draft, option: { key: 'A' }, ...body })).item
  const number = (await make()).proposal.document.number
  await f.mutateStore((store) => { store.offers.find((entry) => entry.id === offer.id).proposalEmails = [{ id: 'n1', sentAt: new Date().toISOString(), sentByName: 'Ana', to: ['a@b.com'], attachments: [{ id: 'f1', name: `FS-3055-${number}.pdf`, proposal: true }] }] })
  ok(await edit(await listed(offer.id), { quantity: 2 }))
  ok(await main(offer.id, (await quotes(offer.id)).items[0].id, { takeData: false }))
  // Sent, the usual rule gives a new number; the choice says which one.
  assert.notEqual(String((await sheet()).draft.number), String(number))
  const kept = await sheet('&number=keep')
  assert.deepEqual([String(kept.draft.number), kept.ownNumber, kept.draft.quantity], [String(number), String(number), 2])
  assert.equal(String((await make('&number=keep', { keepNumber: true })).proposal.document.number), String(number))
  // Another model has its own sequence: there is no number to keep.
  assert.equal(ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=0&number=keep`)).ownNumber, undefined)
})

test('a quote with other items is exchanged before the acceptance, which asks item by item', async (t) => {
  const { f, ok, listed, quotes, create, generate, main, planOf } = await setup(t)
  const offer = await create({ service: 'Base', quantity: 1 })
  await generate(offer.id, 700)
  const added = ok(await f.confirmedRequest(`/offers/${offer.id}/items`, 'POST', { service: 'Pino', quantity: 2, description: 'Pino guia' })).item
  const pin = added.extraItems[0].id
  ok(await f.adminRequest(`/offers/${offer.id}/resources?item=${pin}`, 'PUT', planOf(60)))
  const { draft } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-b&value=900`))
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-b', document: { ...draft, fiscal, items: draft.items.map((item, index) => ({ ...item, unitPrice: index ? 100 : 700 })) }, option: { key: 'A', margin: 20 } }))
  const [both, one] = (await quotes(offer.id)).items
  assert.deepEqual([both.total, one.total, one.differences.filter((row) => row.field === 'items').map((row) => [row.label, row.quoted, row.now])], [900, 700, [['Item 2', 'Não está nesta cotação', 'PINO · 2 unidades']]])
  assert.deepEqual([both.shares.map((share) => share.osValue), one.shares.length], [[700, 200], 2])
  const refused = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: ['main', pin], quote: { id: one.id, takeData: true } })
  assert.deepEqual([refused.status, /outros itens/.test(refused.data.message), (await listed(offer.id)).status], [409, true, 'proposed'])
  // Exchanged in the details, the offer is of one item again; and goes back to two, with what each one had.
  ok(await main(offer.id, one.id, { takeData: true }))
  let now = await listed(offer.id)
  assert.deepEqual([now.extraItems ?? null, now.proposal.osValue, now.proposal.items ?? null], [null, 700, null])
  ok(await main(offer.id, (await quotes(offer.id)).items.find((quote) => quote.total === 900).id, { takeData: true }))
  now = await listed(offer.id)
  assert.deepEqual([now.extraItems.map((item) => [item.service, item.quantity, item.description, item.resources.stageTimes]), now.proposal.items.map((share) => share.osValue), now.proposal.differences], [[['PINO', 2, 'PINO GUIA', { turning: 60 }]], [700, 200], []])
  const orders = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: ['main', pin] })).items
  assert.deepEqual(orders.map((order) => [order.service, order.proposal.osValue, 'basis' in order.proposal]), [['BASE', 700, false], ['PINO', 200, false]])
})

test('Editar OS keeps what is only of the quotes, and the invoice already attached is said before the exchange', async (t) => {
  const { f, ok, listed, quotes, main, twoQuotes } = await setup(t)
  const { offer, first } = await twoQuotes()
  ok(await main(offer.id, first.id, { takeData: true }))
  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST')).item
  const info = ok(await f.request('/operations/orders', 'GET', undefined, f.admin)).items.find((item) => item.code === order.code)
  const edited = await f.request(`/operations/orders/${order.code}`, 'PUT', { order: { ...info, service: 'Eixo revisado', resources: order.resources, attachmentIds: [], proposal: { ...order.proposal, osValue: 1100 } }, expectedUpdatedAt: info.updatedAt || info.createdAt, expectedOperation: { status: info.operation.status, stages: info.operation.stages, stageCounts: info.operation.stageCounts, activeSessionIds: [] }, stageCounts: { turning: 0 } }, f.admin)
  assert.equal(edited.status, 200, JSON.stringify(edited.data))
  const after = await listed(offer.id)
  assert.deepEqual([after.proposal.osValue, after.proposal.chosenByName, after.proposal.differences.map((row) => [row.field, row.quoted, row.now])], [1100, 'Nilson', [['service', 'Eixo', 'EIXO REVISADO']]])
  assert.equal('basis' in edited.data.item.proposal, false)
  await f.mutateStore((store) => { store.orders.find((item) => item.code === order.code).invoices = [{ id: 'n1', number: '10' }]; (store.receivables ||= []).push({ id: 'REC-1', orderCode: order.code }, { id: 'REC-2', orderCode: order.code, inactive: true }) })
  assert.deepEqual((await quotes(offer.id)).orders, [{ code: order.code, invoices: 1, receivables: 1 }])
})
