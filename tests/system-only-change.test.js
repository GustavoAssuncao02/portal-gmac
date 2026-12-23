import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { systemOnlyChanges } from '../server/systemOnlyChange.js'
import { todayBahia } from '../server/payableRules.js'

// Deadlines counted from today: a fixed one makes the test fail when its day passes.
const dayAhead = (days) => new Date(Date.parse(`${todayBahia()}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
const printed = (day) => day.split('-').reverse().join('/')

// 2026-12-14, OF-2026-0169: "MODURA" in the title of an offer already quoted could only be corrected by giving up the quote.
// "Mudar só no sistema" corrects the portal and keeps the quote as the client has it; what makes the price still needs another.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }

async function setup(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { issueAdminToken } = await f.serverModule('accounts.js')
  f.admin = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Nilson', role: 'admin' })}` }
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).data.item
  const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } } }
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const listed = async (id) => (await f.adminRequest('/offers')).data.items.find((item) => item.id === id)
  const draftOf = async (id, model = 'model-a', deadline = '') => ok(await f.adminRequest(`/offers/${id}/proposal-draft?model=${model}&value=680&deadline=${deadline}`)).draft
  const generate = async (id, draft, option) => ok(await f.adminRequest(`/offers/${id}/proposal-document`, 'POST', { model: draft.model, document: { ...draft, fiscal }, option })).item
  const create = async (fields) => {
    const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, deadline: dayAhead(30), ...fields })).item
    ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan))
    return offer
  }
  const info = (offer, changes) => ({ cnpj: offer.cnpj, company: offer.company, requesters: [offer.requester].filter(Boolean), buyer: offer.buyer || '', service: offer.service, description: offer.description, labelNumber: offer.labelNumber || '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: offer.quantity, quantityUnit: offer.quantityUnit, ...changes })
  // `choice`: what the window of the screen sends after the person chose.
  const edit = (offer, changes, choice, item = '') => f.adminRequest(`/offers/${offer.id}?${new URLSearchParams({ ...(item ? { item } : {}), ...choice })}`, 'PUT', info(offer, changes))
  return { f, ok, listed, draftOf, generate, create, edit, plan }
}

test('the title corrected only in the system keeps the quote, and everything after it uses the right title', async (t) => {
  const { f, ok, listed, draftOf, generate, create, edit } = await setup(t)
  const offer = await create({ service: 'Modura metalica para substação', description: 'Fabricação', requesters: ['Francisco'], buyer: 'Karoline', quantity: 5 })
  const first = await draftOf(offer.id)
  const quoted = await generate(offer.id, { ...first, scope: [...first.scope, 'Pintura da modura metalica para substação inclusa'] }, { key: 'B', deadline: offer.deadline })
  const { document, generatedAt } = quoted.proposal
  const before = await listed(offer.id)

  // Asked first: what will be different, and nothing saved.
  const asked = await edit(before, { service: 'Moldura metálica para substação' })
  assert.deepEqual([asked.status, asked.data.code], [409, 'QUOTE_DISCARD'])
  assert.deepEqual(asked.data.systemOnly, { changes: [{ field: 'service', label: 'Peça/serviço', quoted: 'Modura metalica para substação', now: 'MOLDURA METÁLICA PARA SUBSTAÇÃO' }] })
  assert.equal((await listed(offer.id)).service, before.service)
  // The choice is of one quote: another key is asked again.
  assert.equal((await edit(before, { service: 'Moldura metálica para substação' }, { keepQuote: 'outra' })).data.code, 'QUOTE_DISCARD')

  const saved = ok(await edit(before, { service: 'Moldura metálica para substação' }, { keepQuote: asked.data.quote.key }))
  assert.deepEqual([saved.proposalDiscarded, saved.quoteKept, saved.item.status, saved.item.service], [false, { number: document.quoteNumber }, 'proposed', 'MOLDURA METÁLICA PARA SUBSTAÇÃO'])
  const kept = await listed(offer.id)
  assert.deepEqual([kept.proposal.document, kept.proposal.generatedAt, kept.proposal.osValue, kept.quoteHistory], [document, generatedAt, quoted.proposal.osValue, undefined], 'the quote is the same')
  assert.deepEqual(systemOnlyChanges(kept).map(({ label, quoted: pdf, now, byName }) => [label, pdf, now, byName]), [['Peça/serviço', 'Modura metalica para substação', 'MOLDURA METÁLICA PARA SUBSTAÇÃO', 'Nilson']])
  const [event] = ok(await f.adminRequest(`/offers/${offer.id}/history`)).items
  assert.deepEqual([event.title, event.byName, event.lines.map((line) => [line.label, line.from, line.to])], ['Dados da oferta alterados', 'Nilson', [['Peça/serviço', 'MODURA METALICA PARA SUBSTAÇÃO', 'MOLDURA METÁLICA PARA SUBSTAÇÃO'], ['Cotação mantida', undefined, `Nº ${document.quoteNumber} continua valendo: a mudança foi feita só no sistema`]]])

  // Corrected again: still compared with what the quote says. The client and the people too.
  const more = { service: 'Moldura metálica', company: 'Belgo Bekaert', requesters: ['Francisco Junior'], buyer: 'Karoline Sacramento' }
  ok(await edit(kept, more, { keepQuote: generatedAt }))
  const changed = await listed(offer.id)
  assert.deepEqual(systemOnlyChanges(changed).map(({ field, quoted: pdf, now }) => [field, pdf, now]), [['service', 'Modura metalica para substação', 'MOLDURA METÁLICA'], ['company', document.customer, 'BELGO BEKAERT'], ['requester', 'FRANCISCO', 'FRANCISCO JUNIOR'], ['buyer', 'KAROLINE', 'KAROLINE SACRAMENTO']])

  // The form of another quote opens corrected; what was typed in it stays.
  const again = await draftOf(offer.id)
  assert.deepEqual([again.subject, again.items[0].description, again.customer, again.requester, again.attention], ['Moldura metálica', 'Moldura metálica', 'Belgo Bekaert', 'FRANCISCO JUNIOR', 'KAROLINE SACRAMENTO'])
  assert.deepEqual(again.scope, ['Moldura metálica', 'Pintura da modura metalica para substação inclusa'])
  const next = await generate(offer.id, again, { key: 'B', deadline: offer.deadline })
  assert.deepEqual([next.service, next.proposal.systemOnly, systemOnlyChanges(next)], ['MOLDURA METÁLICA', undefined, []], 'the new quote has nothing different')

  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', {})).item
  assert.deepEqual([order.service, order.company, order.proposal.document.quoteNumber], ['MOLDURA METÁLICA', 'Belgo Bekaert', next.proposal.document.quoteNumber])
})

test('a deadline changed only in the system reaches the OS and the options saved', async (t) => {
  const { f, ok, listed, draftOf, generate, create, edit } = await setup(t)
  const later = dayAhead(60), last = dayAhead(90)
  const offer = await create({ service: 'Eixo', description: 'Eixo', quantity: 2 })
  const options = ['A', 'B', 'C', 'D'].map((key, index) => ({ key, margin: 15 + index * 5, discount: 0, deadline: key === 'D' ? last : offer.deadline }))
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-draft`, 'PUT', { selectedKey: 'B', options }))
  const quoted = await generate(offer.id, await draftOf(offer.id, 'model-a', offer.deadline), { key: 'B', deadline: offer.deadline })
  const before = await listed(offer.id)
  ok(await edit(before, { deadline: later }, { keepQuote: quoted.proposal.generatedAt }))
  const kept = await listed(offer.id)
  assert.deepEqual([kept.deadline, kept.proposal.deadline, kept.proposalDraft.options.map((option) => option.deadline)], [later, later, [later, later, later, last]])
  assert.deepEqual(systemOnlyChanges(kept).map(({ label, quoted: pdf, now }) => [label, pdf, now]), [['Prazo solicitado', offer.deadline.split('-').reverse().join('/'), printed(later)]])
  assert.equal((await draftOf(offer.id, 'model-a', later)).deliveryTerm, printed(later))
  const [event] = ok(await f.adminRequest(`/offers/${offer.id}/history`)).items
  assert.deepEqual(event.lines.map((line) => line.label), ['Prazo solicitado', 'Cotação mantida'], 'the options that followed are not changes of their own')

  // Put back as the quote says: nothing different any more.
  ok(await edit(kept, { deadline: offer.deadline }, { keepQuote: quoted.proposal.generatedAt }))
  assert.deepEqual(systemOnlyChanges(await listed(offer.id)), [])
  ok(await edit(await listed(offer.id), { deadline: later }, { keepQuote: quoted.proposal.generatedAt }))
  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', {})).item
  assert.deepEqual([order.deadline, order.proposal.deadline], [later, later])
})

test('what makes the price never stays only in the system', async (t) => {
  const { f, listed, draftOf, generate, create, edit, plan } = await setup(t)
  const offer = await create({ service: 'Eixo', description: 'Eixo', quantity: 5 })
  const key = (await generate(offer.id, await draftOf(offer.id), { key: 'A', deadline: offer.deadline })).proposal.generatedAt
  const before = await listed(offer.id)
  const refused = async (changes, reason) => {
    const answer = await edit(before, changes, { keepQuote: key })
    assert.deepEqual([answer.status, answer.data.code, answer.data.systemOnly], [409, 'QUOTE_DISCARD', { blocked: reason }], JSON.stringify(changes))
  }
  await refused({ quantity: 6 }, 'Para mudar a quantidade, é preciso gerar outra cotação.')
  await refused({ quantity: 6, quantityUnit: 'par', service: 'Eixo novo' }, 'Para mudar a quantidade e a medida, é preciso gerar outra cotação. Para corrigir só os outros dados e manter esta, salve sem mudar a quantidade e a medida.')
  await refused({ labelNumber: '5319' }, 'Para mudar o número da etiqueta, é preciso gerar outra cotação.')
  for (const [route, method, body] of [[`/offers/${offer.id}/resources`, 'PUT', { ...plan, stageTimes: { turning: 360 } }], [`/offers/${offer.id}/items`, 'POST', { service: 'Anel', quantity: 1, description: 'Anel' }]]) {
    const answer = await f.adminRequest(`${route}?keepQuote=${encodeURIComponent(key)}`, method, body)
    assert.deepEqual([answer.status, answer.data.code, answer.data.systemOnly], [409, 'QUOTE_DISCARD', undefined], route)
  }
  const after = await listed(offer.id)
  assert.deepEqual([after.service, after.quantity, after.proposal], [before.service, 5, before.proposal])

  // Another price sheet clears the stages and the materials: the quote would be left without its base.
  const { contractModelFor } = await f.serverModule('contractTables.js')
  const nestle = '60.409.075/0120-88'
  assert.equal(contractModelFor({ cnpj: nestle }), 'nestle')
  await refused({ cnpj: nestle }, 'Esta mudança troca a planilha de preços da oferta, por isso precisa de outra cotação.')

  // A proposal from before the models: its PDF is made of the data of the offer, so there is nothing to keep apart.
  await f.mutateStore((store) => { delete store.offers.find((item) => item.id === offer.id).proposal.document })
  const old = await edit(before, { service: 'Eixo novo' }, { keepQuote: key })
  assert.deepEqual([old.status, old.data.systemOnly], [409, undefined])
})

test('with several items, the title of one of them; a field the sheet does not print is not a difference', async (t) => {
  const { f, ok, listed, draftOf, generate, create, edit, plan } = await setup(t)
  const offer = await create({ service: 'Eixo', description: 'Eixo', quantity: 1 })
  const second = ok(await f.adminRequest(`/offers/${offer.id}/items`, 'POST', { service: 'Modura', quantity: 2, description: 'Modura' })).item.extraItems[0]
  ok(await f.adminRequest(`/offers/${offer.id}/resources?item=${second.id}`, 'PUT', plan))
  const quoted = await generate(offer.id, await draftOf(offer.id, 'model-b'), { key: 'A', deadline: offer.deadline })
  const before = await listed(offer.id)
  const view = { ...before, service: 'MODURA', quantity: 2, description: 'MODURA' }
  const asked = await edit(view, { service: 'Moldura' }, {}, second.id)
  assert.deepEqual(asked.data.systemOnly.changes, [{ field: 'service', label: 'Peça/serviço do item 2', quoted: 'Modura', now: 'MOLDURA' }])
  ok(await edit(view, { service: 'Moldura' }, { keepQuote: quoted.proposal.generatedAt }, second.id))
  const kept = await listed(offer.id)
  assert.deepEqual([kept.service, kept.extraItems[0].service, kept.proposal.document], ['EIXO', 'MOLDURA', quoted.proposal.document])
  assert.deepEqual(systemOnlyChanges(kept).map((row) => [row.label, row.quoted, row.now]), [['Peça/serviço do item 2', 'Modura', 'MOLDURA']])
  const draft = await draftOf(offer.id, 'model-b')
  assert.deepEqual([draft.subject, draft.scope, draft.items.map((item) => item.description)], ['Eixo, Moldura', ['1. Eixo', '2. Moldura'], ['Eixo', 'Moldura']])

  const sheet = { status: 'proposed', service: 'EIXO', buyer: 'ANA MARIA', deadline: '2027-01-20', proposal: { document: { model: 'nestle', number: '2022999', description: 'Eixo', requester: 'RUI' }, systemOnly: [{ field: 'buyer', itemId: 'main', was: 'ANA' }, { field: 'deadline', itemId: 'main', was: '2027-01-10' }] } }
  assert.deepEqual(systemOnlyChanges(sheet), [])
})
