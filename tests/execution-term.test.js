import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { acceptedDays, deliveryDay, followTerm, parseTerm, printedTerm, termDays, termOf, termOrder, termText, writtenDays } from '../server/executionTerm.js'
import { operationVersion } from '../server/orderEditing.js'
import { describeOrderChanges } from '../server/orderHistory.js'
import { systemOnlyChanges } from '../server/systemOnlyChange.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { todayBahia } from '../server/payableRules.js'

// Prazo de execução (2026-12-18): the offer has days instead of a fixed date, the proposal prints "N dias após o pedido de
// compra" and the acceptance counts them from its own day. The offers from before keep their date.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const br = (day) => day.split('-').reverse().join('/')
const inDays = (days) => deliveryDay(days, todayBahia())

test('the days are read, printed, sorted and counted from the acceptance', () => {
  assert.deepEqual(['', '10', '10 dias', '010 dias', '1', '1 dia', '2026-12-20'].map(parseTerm), ['', '10 dias', '10 dias', '10 dias', '1 dia', '1 dia', '2026-12-20'])
  assert.deepEqual(['0', '-5', '1000', '10,5', '10 dias úteis', '2026-02-30', 'logo'].map(parseTerm), [null, null, null, null, null, null, null])
  assert.deepEqual([termOf(1), termOf('30'), termOf(0), termOf('')], ['1 dia', '30 dias', '', ''])
  assert.deepEqual([termDays('10 dias'), termDays('2026-12-20'), termDays(''), termDays(undefined)], [10, null, null, null])
  assert.deepEqual([printedTerm('10 dias'), printedTerm('1 dia'), printedTerm('2026-12-24'), printedTerm('a combinar'), printedTerm('')], ['10 dias após o pedido de compra', '1 dia após o pedido de compra', '24/12/2026', 'a combinar', ''])
  assert.deepEqual([termText('10 dias'), termText('2026-12-24'), termText(null)], ['10 dias', '24/12/2026', ''])
  assert.deepEqual(['15 dias após pedido de compra', '15 dias corridos', '15 dias úteis após o pedido', '24/12/2026', 'A combinar', '0 dias'].map(writtenDays), [15, 15, null, null, null, null])
  assert.deepEqual(['30 dias', '', '2026-12-24', '7 dias'].map(termOrder).filter(Boolean).sort(), ['0007', '0030', '2026-12-24'])
  // Accepted on the 23rd, 10 days later is the 2nd of January: calendar days, over the end of the month and of the year.
  assert.equal(deliveryDay(10, '2026-12-23'), '2027-01-02')

  assert.equal(acceptedDays({ deadline: '10 dias', proposal: { deadline: '7 dias' } }), 7, 'the option the client approved')
  assert.equal(acceptedDays({ deadline: '10 dias', proposal: { deadline: '' } }), 10)
  assert.equal(acceptedDays({ deadline: '10 dias', proposal: null }), 10, 'an etiqueta has no proposal')
  assert.equal(acceptedDays({ deadline: '2026-12-24', proposal: { deadline: '15 dias após pedido de compra' } }), null, 'an offer from before stays as it is')

  const options = [{ deadline: '2026-12-20' }, { deadline: '2026-12-28' }, { deadline: '' }, { deadline: '15 dias após pedido de compra' }]
  followTerm(options, '2026-12-20', '10 dias')
  assert.deepEqual(options.map((option) => option.deadline), ['10 dias', '10 dias', '', '15 dias após pedido de compra'])

  const changes = { changed: ['deadline', 'proposal'], before: { deadline: '2026-12-28', proposal: { deadline: '2026-12-28' } }, after: { deadline: '2026-12-30', proposal: { deadline: '2026-12-30' } } }
  assert.deepEqual(describeOrderChanges(changes, { oneDeadline: true }), ['Prazo de entrega: 28/12/2026 → 30/12/2026'], 'one date, said once')
})

async function setup(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const machine = ok(await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).item
  const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } } }
  const listed = async (id) => (await f.adminRequest('/offers')).data.items.find((item) => item.id === id)
  const create = async (fields = {}) => {
    const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, deadline: '10 dias', ...fields })).item
    ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan))
    return offer
  }
  const draftOf = async (id, deadline, model = 'model-a') => ok(await f.adminRequest(`/offers/${id}/proposal-draft?${new URLSearchParams({ model, value: 680, deadline })}`)).draft
  const generate = async (id, draft, option) => ok(await f.adminRequest(`/offers/${id}/proposal-document`, 'POST', { model: draft.model, document: { ...draft, fiscal }, option })).item
  const info = (offer, changes) => ({ cnpj: offer.cnpj, company: offer.company, requesters: [offer.requester].filter(Boolean), buyer: offer.buyer || '', service: offer.service, description: offer.description, labelNumber: offer.labelNumber || '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: offer.quantity, quantityUnit: offer.quantityUnit, ...changes })
  const edit = (offer, changes, choice = {}) => f.adminRequest(`/offers/${offer.id}?${new URLSearchParams(choice)}`, 'PUT', info(offer, changes))
  const accept = (id, body = {}) => f.adminRequest(`/offers/${id}/accept`, 'POST', body)
  return { f, ok, listed, create, draftOf, generate, edit, accept, plan }
}

test('the proposal prints the days and the OS gets the date counted from the day of the acceptance', async (t) => {
  const { f, ok, listed, create, draftOf, generate, accept } = await setup(t)
  const refused = await f.adminRequest('/offers', 'POST', { ...offerDraft, deadline: '0 dias' })
  assert.deepEqual([refused.status, refused.data.message], [400, 'Prazo de execução inválido: informe os dias, de 1 a 999, ou deixe em branco.'])
  const offer = await create()
  assert.equal(offer.deadline, '10 dias')
  const draft = await draftOf(offer.id, '10 dias')
  assert.equal(draft.deliveryTerm, '10 dias após o pedido de compra')
  const quoted = await generate(offer.id, draft, { key: 'A', deadline: '10 dias' })
  assert.deepEqual([quoted.proposal.deadline, quoted.proposal.document.deliveryTerm], ['10 dias', '10 dias após o pedido de compra'])

  // The client took 5 days to answer: the days count from now, not from when the offer or the proposal was made.
  await f.mutateStore((store) => { const item = store.offers.find((entry) => entry.id === offer.id), past = new Date(Date.now() - 5 * 86400000).toISOString(); item.createdAt = past; item.requestedAt = past; item.proposal.generatedAt = past })
  const order = ok(await accept(offer.id)).item
  assert.deepEqual([order.deadline, order.proposal.deadline, order.executionDays], [inDays(10), inDays(10), 10])
  assert.match(order.auditEvents.at(-1).details, new RegExp(`Prazo de entrega: ${br(inDays(10))} \\(10 dias após o aceite\\)\\.`))
  const accepted = await listed(offer.id)
  assert.deepEqual([accepted.deadline, accepted.proposal.deadline], ['10 dias', '10 dias'], 'the offer keeps what was agreed')
  const onTablet = (await f.request('/operations/operator/orders', 'GET', undefined, { Authorization: `Bearer ${f.operatorToken}` })).data.items.find((item) => item.code === order.code)
  assert.deepEqual([onTablet.deadline, onTablet.deliveryDeadline, onTablet.executionDays], [inDays(10), inDays(10), 10])

  // The acceptance undone gives the offer back with the days; accepted again, another date chosen in the window.
  ok(await f.adminRequest(`/offers/${offer.id}/unaccept`, 'POST', {}))
  assert.deepEqual([(await listed(offer.id)).status, (await listed(offer.id)).deadline], ['proposed', '10 dias'])
  assert.deepEqual([(await accept(offer.id, { deliveryDay: '2026-02-30' })).data.message, (await accept(offer.id, { deliveryDay: deliveryDay(-30) })).data.message], ['Prazo de entrega inválido: escolha uma data.', 'O prazo de entrega não pode ser antes da data da OS.'])
  const again = ok(await accept(offer.id, { deliveryDay: inDays(14) })).item
  assert.deepEqual([again.deadline, again.proposal.deadline, again.executionDays], [inDays(14), inDays(14), 10])
  assert.match(again.auditEvents.at(-1).details, new RegExp(`Prazo de entrega: ${br(inDays(14))}, escolhido no aceite \\(prazo de execução: 10 dias\\)\\.`))
})

test('days typed in the document count, and another term in the option reaches the form', async (t) => {
  const { ok, create, draftOf, generate, accept } = await setup(t)
  const offer = await create()
  const first = await generate(offer.id, { ...await draftOf(offer.id, '10 dias'), deliveryTerm: '15 dias após o pedido de compra' }, { key: 'A', deadline: '10 dias' })
  assert.equal(first.proposal.deadline, '15 dias', 'what the client received')
  // The form made again: the same term keeps what was typed; another one in the option comes in it.
  assert.equal((await draftOf(offer.id, '15 dias')).deliveryTerm, '15 dias após o pedido de compra')
  assert.equal((await draftOf(offer.id, '20 dias')).deliveryTerm, '20 dias após o pedido de compra')
  assert.equal(ok(await accept(offer.id)).item.deadline, inDays(15))
})

test('the term is changed in Informações do serviço, and an offer from before may go on to days', async (t) => {
  const { f, ok, listed, create, draftOf, generate, edit, accept } = await setup(t)
  // A fixed date, as before: printed, compared and accepted as a date.
  const old = await create({ deadline: '2027-03-20' })
  const options = ['A', 'B', 'C', 'D'].map((key, index) => ({ key, margin: 15 + index * 5, discount: 0, deadline: key === 'D' ? '2027-04-01' : '2027-03-20' }))
  ok(await f.adminRequest(`/offers/${old.id}/proposal-draft`, 'PUT', { selectedKey: 'A', options }))
  assert.equal((await draftOf(old.id, '2027-03-20')).deliveryTerm, '20/03/2027')
  assert.equal((await edit(await listed(old.id), { deadline: 'em breve' })).status, 400)
  const inTerm = ok(await edit(await listed(old.id), { deadline: '10 dias' })).item
  assert.deepEqual([inTerm.deadline, inTerm.proposalDraft.options.map((option) => option.deadline)], ['10 dias', ['10 dias', '10 dias', '10 dias', '10 dias']])
  const [event] = ok(await f.adminRequest(`/offers/${old.id}/history`)).items
  assert.deepEqual([event.lines[0].label, event.lines[0].from, event.lines[0].to], ['Prazo de execução', '20/03/2027', '10 dias'])

  // With the proposal generated: kept only in the system, the screens say what the PDF has and the OS follows the system.
  const quoted = await generate(old.id, await draftOf(old.id, '10 dias'), { key: 'A', deadline: '10 dias' })
  assert.match((await edit(await listed(old.id), { deadline: '' }, { discardQuote: quoted.proposal.generatedAt })).data.message, /prazo de execução não pode ficar em branco/)
  ok(await edit(await listed(old.id), { deadline: '20 dias' }, { keepQuote: quoted.proposal.generatedAt }))
  const kept = await listed(old.id)
  assert.deepEqual(systemOnlyChanges(kept).map(({ label, quoted: pdf, now }) => [label, pdf, now]), [['Prazo de execução', '10 dias após o pedido de compra', '20 dias após o pedido de compra']])
  assert.equal(ok(await accept(old.id)).item.deadline, inDays(20))

  const fixed = await create({ deadline: '2027-03-20' })
  await generate(fixed.id, await draftOf(fixed.id, '2027-03-20'), { key: 'A', deadline: '2027-03-20' })
  const order = ok(await accept(fixed.id, { deliveryDay: inDays(3) })).item
  assert.deepEqual([order.deadline, order.proposal.deadline, order.executionDays], ['2027-03-20', '2027-03-20', undefined], 'an offer from before keeps its date')
})

test('another quote approved in the acceptance counts its own days', async (t) => {
  const { f, ok, listed, create, draftOf, generate, edit, accept } = await setup(t)
  const offer = await create()
  const first = await generate(offer.id, await draftOf(offer.id, '10 dias'), { key: 'A', deadline: '10 dias' })
  ok(await edit(await listed(offer.id), { deadline: '30 dias' }, { discardQuote: first.proposal.generatedAt }))
  await generate(offer.id, await draftOf(offer.id, '30 dias'), { key: 'A', deadline: '30 dias' })
  const quotes = ok(await f.adminRequest(`/offers/${offer.id}/quotes`)).items
  const old = quotes.find((quote) => !quote.current)
  assert.deepEqual([quotes.find((quote) => quote.current).executionDays, old.executionDays], [{ system: 30, quote: 30 }, { system: 30, quote: 10 }])
  const order = ok(await accept(offer.id, { quote: { id: old.id, takeData: true } })).item
  assert.deepEqual([order.deadline, order.executionDays, (await listed(offer.id)).deadline], [inDays(10), 10, '10 dias'])
})

test('every item, the etiqueta and Editar OS use the date of the delivery; the offer goes on with the days', async (t) => {
  const { f, ok, listed, create, draftOf, generate, accept, plan } = await setup(t)
  const several = await create({ items: [{ service: 'Suporte', quantity: 2, quantityUnit: 'un', description: '' }] })
  ok(await f.adminRequest(`/offers/${several.id}/resources?item=${several.extraItems[0].id}`, 'PUT', plan))
  await generate(several.id, await draftOf(several.id, '10 dias', 'model-b'), { key: 'A', deadline: '10 dias' })
  const orders = ok(await accept(several.id)).items
  assert.deepEqual(orders.map((order) => [order.deadline, order.proposal.deadline, order.executionDays]), [[inDays(10), inDays(10), 10], [inDays(10), inDays(10), 10]])

  // An etiqueta opens its OS without a proposal: the term is asked before it, and the date is the same.
  const label = await create({ labelNumber: 'ETQ-9', deadline: '' })
  assert.match((await accept(label.id)).data.message, /Informe o prazo de execução/)
  ok(await f.adminRequest(`/offers/${label.id}/deadline`, 'PUT', { deadline: '15' }))
  const opened = ok(await accept(label.id)).item
  assert.deepEqual([opened.deadline, opened.proposal.deadline, opened.executionDays], [inDays(15), inDays(15), 15])

  // Editar OS: a new date with its reason, in both deadlines, said once in the history; the offer keeps the days.
  const order = (await f.adminRequest('/operations/orders')).data.items.find((item) => item.code === opened.code)
  const body = { order: { ...structuredClone(order), deadline: inDays(18), attachmentIds: [], proposal: { ...order.proposal, deadline: inDays(18) } }, expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: operationVersion(order.operation), stageCounts: { turning: 0 } }
  const editing = (extra) => f.adminRequest(`/operations/orders/${order.code}`, 'PUT', { ...body, ...extra })
  const unexplained = await editing({})
  assert.equal(unexplained.status, 400)
  assert.match(unexplained.data.message, /Justifique a alteração do prazo de entrega/)
  const saved = ok(await editing({ deadlineReason: 'Cliente pediu mais prazo' }))
  assert.deepEqual([saved.item.deadline, saved.item.proposal.deadline, saved.item.executionDays], [inDays(18), inDays(18), 15])
  assert.match(saved.event.details, /Campos atualizados: Prazo de entrega/)
  assert.equal((await listed(label.id)).deadline, '15 dias')
})
