import assert from 'node:assert/strict'
import test from 'node:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'

// Desconto em R$ e Propostas da OS (2026-12-22): the discount of Fazer proposta is typed in R$, with its % beside; the letters A
// and B print the items at full price and, below the Preço global, the Valor original, the discount or the interest and the
// Valor final. In Ver OS a new proposal is generated at any time, from zero or with the one of now as the model.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const space = (text) => text.replace(/\s+/g, ' ')

async function setup(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { issueAdminToken } = await f.serverModule('accounts.js')
  f.admin = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Nilson', role: 'admin' })}` }
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).data.item
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const steel = { id: 'm1', name: 'Chapa', detail: '1/4', unit: 'kg', quantity: 10, unitPrice: 8 }
  // 80 of material and 5 h of 90: cost R$ 530,00.
  const plan = { materials: [steel], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } } }
  const listed = async (id) => ok(await f.adminRequest('/offers')).items.find((item) => item.id === id)
  const orderOf = async (code) => ok(await f.adminRequest('/orders')).items.find((item) => item.code === code)
  const create = async (fields = {}) => { const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 1, ...fields })).item; ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan)); return offer }
  const pdfText = async (url) => {
    const response = await fetch(`${f.url}${url}`, { headers: f.admin })
    assert.equal(response.status, 200)
    const document = await getDocument({ data: new Uint8Array(await response.arrayBuffer()), useSystemFonts: true }).promise
    const pages = []
    for (let index = 1; index <= document.numPages; index++) pages.push((await (await document.getPage(index)).getTextContent()).items.map((item) => item.str).join(' '))
    return space(pages.join(' '))
  }
  return { f, ok, listed, orderOf, create, pdfText }
}

test('Fazer proposta: the discount in R$ goes to the letter apart from the items and the PDF shows it with its %', async (t) => {
  const { f, ok, listed, create, pdfText } = await setup(t)
  const offer = await create()
  // Option with 20% over R$ 530,00 = R$ 636,00, R$ 36,00 of discount: R$ 600,00.
  const option = { key: 'A', margin: 20, discount: 5.66, discountValue: 36, deadline: offer.deadline }
  const { draft } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=36`))
  assert.deepEqual([draft.items[0].unitPrice, draft.discountValue, draft.interestValue], [636, 36, undefined])
  const generated = ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, interestValue: 0, showDiscount: true }, option })).item
  const { document } = generated.proposal
  assert.deepEqual([document.originalTotal, document.discountValue, 'interestValue' in document, document.total], [636, 36, false, 600])
  assert.deepEqual([generated.proposal.osValue, generated.proposal.discountValue, generated.proposal.discount, generated.proposal.margin], [600, 36, 5.66, 20])
  const text = await pdfText(`/api/offers/${offer.id}/proposal.pdf`)
  for (const expected of ['Valor original R$ 636,00', 'Desconto R$ 36,00 (5,66%)', 'Valor final R$ 600,00']) assert.ok(text.includes(expected), `${expected} em ${text}`)
  assert.ok(!text.includes('Juros'), 'zero is not printed')

  // Saved, the option keeps the discount in R$; reopened, the document comes with the discount of the card.
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft`, 'PUT', { selectedKey: 'A', options: ['A', 'B', 'C', 'D'].map((key, index) => ({ key, margin: 20 + index * 5, discount: key === 'A' ? 7.86 : 0, discountValue: key === 'A' ? 50 : 0, deadline: offer.deadline })) }))
  assert.equal((await listed(offer.id)).proposalDraft.options[0].discountValue, 50)
  const reopened = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=50`)).draft
  assert.deepEqual([reopened.items[0].unitPrice, reopened.discountValue], [636, 50])
  // The history of the offer says the discount in R$, with its %.
  const [event] = ok(await f.adminRequest(`/offers/${offer.id}/history`)).items
  assert.ok(event.lines.some((line) => space(line.to || '').includes('desconto R$ 50,00 (7,86%)') || line.label === 'Opção A · desconto' && space(line.to) === 'R$ 50,00 (7,86%)'), JSON.stringify(event.lines))

  // Discount and interest together; a discount as large as the value is refused.
  const both = ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...reopened, fiscal, discountValue: 50, interestValue: 19.08, showInterest: true }, option: { ...option, discountValue: 50 } })).item
  assert.deepEqual([both.proposal.document.total, both.proposal.osValue, both.proposal.interestValue, both.proposal.interest], [605.08, 605.08, 19.08, 3])
  const again = await pdfText(`/api/offers/${offer.id}/proposal.pdf`)
  for (const expected of ['Desconto R$ 50,00 (7,86%)', 'Juros R$ 19,08 (3%)', 'Valor final R$ 605,08']) assert.ok(again.includes(expected), `${expected} em ${again}`)
  const refused = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...reopened, fiscal, discountValue: 636 }, option })
  assert.deepEqual([refused.status, refused.data.message], [400, 'O desconto deve ser menor que o valor original da proposta.'])
})

test('a discount or interest not marked goes inside the price of the items, and is not in the PDF', async (t) => {
  const { f, ok, create, pdfText } = await setup(t)
  const offer = await create()
  const option = { key: 'A', margin: 20, discount: 5.66, discountValue: 36, deadline: offer.deadline }
  const { draft } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=36`))
  assert.equal(draft.showDiscount, undefined, 'unmarked by default')
  const hidden = ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option })).item
  assert.deepEqual([hidden.proposal.osValue, hidden.proposal.discountValue, hidden.proposal.document.items[0].unitPrice, hidden.proposal.document.showDiscount], [600, 36, 636, false])
  const text = await pdfText(`/api/offers/${offer.id}/proposal.pdf`)
  assert.ok(text.includes('R$ 600,00'), text)
  for (const absent of ['Desconto', 'Juros', 'Valor original', '636,00']) assert.ok(!text.includes(absent), `${absent} em ${text}`)
  // Only the interest marked: the discount is inside the Valor original.
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, interestValue: 30, showInterest: true }, option }))
  const mixed = await pdfText(`/api/offers/${offer.id}/proposal.pdf`)
  for (const expected of ['Valor original R$ 600,00', 'Juros R$ 30,00 (5%)', 'Valor final R$ 630,00']) assert.ok(mixed.includes(expected), `${expected} em ${mixed}`)
  assert.ok(!mixed.includes('Desconto'), mixed)
  const { draft: again } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=36`))
  assert.deepEqual([again.items[0].unitPrice, again.showDiscount, again.showInterest], [636, false, true], 'reopened as it was marked')
})

test('a document saved before keeps the discount inside its prices: reopened, it is not taken off again', async (t) => {
  const { f, ok, create } = await setup(t)
  const offer = await create()
  // As a PDF of before 2026-12-22: the items at the value after the discount, no Valor original.
  await f.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    item.status = 'proposed'
    item.proposal = { key: 'A', margin: 20, discount: 5, osValue: 604.2, serviceValue: 530, layout: 'model-a', generatedAt: '2026-12-01T12:00:00.000Z', document: { model: 'model-a', issuerId: 'gmac', date: '2026-12-01', quoteNumber: '13490', customer: 'Cliente', subject: 'Eixo', scope: ['Eixo'], items: [{ description: 'Eixo', quantity: 1, unit: 'Un', unitPrice: 604.2 }], total: 604.2, fiscal } }
  })
  const { draft } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=31.8`))
  assert.deepEqual([draft.items[0].unitPrice, draft.discountValue], [604.2, 0])
})

test('Ver OS: a new proposal from zero or with the one of now as the model, for every OS, with the history of who did it', async (t) => {
  const { f, ok, listed, orderOf, create, pdfText } = await setup(t)
  const offer = await create({ requesters: ['Francisco'] })
  const { draft } = ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=36`))
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option: { key: 'A', margin: 20, discount: 5.66, discountValue: 36, deadline: offer.deadline } }))
  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { purchaseOrderNumber: '45' })).item
  assert.deepEqual([order.proposal.osValue, order.proposal.document.quoteNumber], [600, '13483'])

  const view = ok(await f.adminRequest(`/orders/${order.code}/proposals`))
  assert.deepEqual([view.kind, view.models, view.pending, view.current], ['letter', ['model-a', 'model-b'], false, { model: 'model-a', number: '13483', total: 600, usable: true }])

  // The material of the OS grows to 20 kg: "do zero" prices it again (R$ 610,00 of cost with the 20% accepted = R$ 732,00),
  // without the discount, which starts at zero.
  await f.mutateStore((store) => { store.orders.find((item) => item.code === order.code).resources.materials[0].quantity = 20 })
  const fresh = ok(await f.adminRequest(`/orders/${order.code}/proposal-draft?model=model-a&base=fresh&number=new`))
  assert.deepEqual([fresh.draft.items[0].unitPrice, fresh.draft.discountValue, fresh.draft.quoteNumber, fresh.current.osValue], [732, undefined, '13484', 600])
  // As the model: the text of the proposal of now, today's date, the same number when asked, without its discount.
  const model = ok(await f.adminRequest(`/orders/${order.code}/proposal-draft?model=model-a&base=current&number=keep`))
  assert.deepEqual([model.draft.items[0].unitPrice, model.draft.discountValue, model.draft.quoteNumber, model.ownNumber, model.draft.date], [636, undefined, '13483', '13483', todayBahia()])
  assert.equal((await f.adminRequest(`/orders/${order.code}/proposal-draft?model=nestle&base=fresh&number=new`)).status, 400, 'only the letters for this OS')

  const saved = ok(await f.adminRequest(`/orders/${order.code}/proposal-document`, 'POST', { model: 'model-a', base: 'current', keepNumber: true, document: { ...model.draft, fiscal, discountValue: 0, interestValue: 64, showInterest: true } }))
  assert.deepEqual([saved.order.proposal.osValue, saved.order.proposal.document.quoteNumber, saved.order.proposal.interestValue, saved.view.current.total], [700, '13483', 64, 700])
  const now = await listed(offer.id)
  assert.deepEqual([now.status, now.proposal.osValue, now.quoteHistory.map((quote) => [quote.number, quote.total, quote.replacedByName])], ['accepted', 700, [['13483', 600, 'Nilson']]])
  // The costs of the OS stay; only its value and its number change.
  const changed = await orderOf(order.code)
  assert.deepEqual([changed.proposal.serviceValue, changed.purchaseOrderNumber, changed.resources.materials[0].quantity], [order.proposal.serviceValue, '45', 20])
  const event = changed.auditEvents.at(-1)
  assert.deepEqual([event.type, event.employeeName, space(event.details)], ['quote_changed', 'Nilson', 'Nova proposta gerada na OS com a anterior como modelo. Cotação nº 13483 (R$ 600,00) trocada pela nº 13483 (R$ 700,00).'])
  const text = await pdfText(`/api/offers/${offer.id}/proposal.pdf`)
  for (const expected of ['Valor original R$ 636,00', 'Juros R$ 64,00 (10,06%)', 'Valor final R$ 700,00']) assert.ok(text.includes(expected), `${expected} em ${text}`)

  // From zero, with a new number.
  const second = ok(await f.adminRequest(`/orders/${order.code}/proposal-document`, 'POST', { model: 'model-b', base: 'fresh', document: { ...fresh.draft, fiscal } }))
  assert.deepEqual([second.order.proposal.osValue, second.order.proposal.document.quoteNumber, second.order.proposal.document.model], [732, '13484', 'model-b'])
  assert.equal((await orderOf(order.code)).auditEvents.at(-1).details.startsWith('Nova proposta gerada na OS do zero.'), true)

  // The "i": who did what with the proposal, the newest first.
  const { items } = ok(await f.adminRequest(`/orders/${order.code}/proposal-history`))
  assert.deepEqual(items.map((item) => [item.action, item.byName]), [['Nova proposta gerada na OS', 'Nilson'], ['Nova proposta gerada na OS', 'Nilson'], ['Proposta gerada', 'Nilson']])
  assert.deepEqual(items[0].lines.map(space), ['Modelo B nº 13484 · Valor R$ 732,00', 'Nova proposta gerada na OS do zero. Cotação nº 13483 (R$ 700,00) trocada pela nº 13484 (R$ 732,00).'])
  assert.equal(space(items[1].lines[0]), 'Modelo A nº 13483 · Valor original R$ 636,00 · Juros R$ 64,00 (10,06%) · Valor final R$ 700,00')
  assert.equal(space(items[2].lines[0]), 'Modelo A nº 13483 · Valor original R$ 636,00 · Desconto R$ 36,00 (5,66%), não exibido no PDF · Valor final R$ 600,00')
  assert.equal((await f.request(`/orders/${order.code}/proposal-history`, 'GET')).status, 401, 'administrators only')
})

test('an etiqueta OS makes its new quote in the flow of the etiqueta', async (t) => {
  const { f, ok, create } = await setup(t)
  const offer = await create({ labelNumber: '5319' })
  await f.mutateStore((store) => {
    store.orders.push({ code: 'OS-2026-9001', offerId: offer.id, company: offer.company, cnpj: offer.cnpj, service: 'Eixo', quantity: 1, labelNumber: '5319', resources: { materials: [], laborEntries: [], stages: [] }, labelQuote: { pending: true }, proposal: { key: 'A', osValue: 0, serviceValue: 0 } })
    store.offers.find((item) => item.id === offer.id).orderCode = 'OS-2026-9001'
  })
  const pending = ok(await f.adminRequest('/orders/OS-2026-9001/proposals'))
  assert.deepEqual([pending.kind, pending.pending, pending.models.includes('etiqueta')], ['label', true, true])
  assert.equal((await f.adminRequest('/orders/OS-2026-9001/proposal-draft?model=etiqueta&base=fresh&number=new')).status, 409, 'not in the letters flow')
  assert.equal((await f.adminRequest('/orders/OS-9999/proposals')).status, 404)
})
