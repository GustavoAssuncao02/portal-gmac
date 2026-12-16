import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { systemOnlyChanges } from '../server/systemOnlyChange.js'
import { hasOwnTitle, proposalTitle, titleItemsText, titleScope, workTitle } from '../server/offerItems.js'

// Título da oferta (2026-12-16): "PINTURA NA BELGO" is the title; "PINTURA NA SALA" and "PINTURA NO QUARTO" are its items. The
// title is not always the first item. Offers and OS from before it have no title: the first item goes on being it.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }

test('an offer from before the title keeps its first item as the title', () => {
  const old = { service: 'EIXO', extraItems: [{ id: 'i2', service: 'BUCHA', quantity: 1 }] }
  assert.deepEqual([hasOwnTitle(old), workTitle(old), titleItemsText(old), proposalTitle(old)], [false, 'EIXO', '', 'Eixo, Bucha'])
  const titled = { ...old, title: 'MANUTENÇÃO DA PRENSA' }
  assert.deepEqual([hasOwnTitle(titled), workTitle(titled), titleItemsText(titled), proposalTitle(titled)], [true, 'MANUTENÇÃO DA PRENSA', 'EIXO · BUCHA', 'Manutenção da prensa'])
  assert.deepEqual(titleScope(titled), ['1. Eixo', '2. Bucha'], 'the items go in the Escopo')
  assert.equal(workTitle({ title: '  ', service: 'EIXO' }), 'EIXO')
})

test('the title is typed apart, goes on the proposal and the OS, and a change after the quote is asked', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { issueAdminToken } = await f.serverModule('accounts.js')
  f.admin = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Nilson', role: 'admin' })}` }
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).data.item
  const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } } }
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const listed = async (id) => (await f.adminRequest('/offers')).data.items.find((item) => item.id === id)
  const draftOf = async (id) => ok(await f.adminRequest(`/offers/${id}/proposal-draft?model=model-a&value=680&deadline=`)).draft
  const info = (offer, changes) => ({ title: offer.title || '', cnpj: offer.cnpj, company: offer.company, requesters: [offer.requester].filter(Boolean), buyer: offer.buyer || '', service: offer.service, description: offer.description, labelNumber: offer.labelNumber || '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: offer.quantity, quantityUnit: offer.quantityUnit, ...changes })
  const edit = (offer, changes, choice = {}) => f.adminRequest(`/offers/${offer.id}?${new URLSearchParams(choice)}`, 'PUT', info(offer, changes))

  // Several items under one title: the Objeto is the title, the Escopo lists the items.
  const several = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, title: '  Pintura  na Belgo ', service: 'Pintura na sala', quantity: 1, items: [{ service: 'Pintura no quarto', quantity: 1, quantityUnit: 'un' }] })).item
  assert.deepEqual([several.title, several.service, titleItemsText(several)], ['PINTURA NA BELGO', 'PINTURA NA SALA', 'PINTURA NA SALA · PINTURA NO QUARTO'])
  const severalDraft = await draftOf(several.id)
  assert.deepEqual([severalDraft.subject, severalDraft.scope], ['Pintura na belgo', ['1. Pintura na sala', '2. Pintura no quarto']])

  // A screen of the previous version sends no title: the offer is as before.
  const untitled = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo de transmissão' })).item
  assert.equal(untitled.title, undefined)
  assert.equal((await draftOf(untitled.id)).subject, 'Eixo de transmissão')
  assert.equal(ok(await edit(untitled, { description: 'Outra descrição' })).item.title, undefined, 'an empty title keeps an offer without one')

  // One item: the title on the Objeto, the item in the Escopo and in the line of the value.
  const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, title: 'Reforma da prensa', service: 'Eixo da prensa', quantity: 2 })).item
  ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan))
  const draft = await draftOf(offer.id)
  assert.deepEqual([draft.subject, draft.scope, draft.items[0].description], ['Reforma da prensa', ['Eixo da prensa'], 'Eixo da prensa'])
  const quoted = ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option: { key: 'B', deadline: offer.deadline } })).item
  assert.deepEqual([quoted.title, quoted.service, quoted.proposal.basis.title], ['REFORMA DA PRENSA', 'EIXO DA PRENSA', 'REFORMA DA PRENSA'])

  // Once there is a title it cannot be left empty; a new one after the quote is asked, as the peça/serviço is.
  const before = await listed(offer.id)
  assert.equal((await edit(before, { title: ' ' })).data.message, 'Preencha o título da oferta.')
  const asked = await edit(before, { title: 'Reforma completa da prensa' })
  assert.deepEqual([asked.status, asked.data.code], [409, 'QUOTE_DISCARD'])
  assert.deepEqual(asked.data.systemOnly, { changes: [{ field: 'title', label: 'Título da oferta', quoted: 'Reforma da prensa', now: 'REFORMA COMPLETA DA PRENSA' }] })
  assert.equal((await listed(offer.id)).title, 'REFORMA DA PRENSA', 'nothing saved before the answer')
  const kept = ok(await edit(before, { title: 'Reforma completa da prensa' }, { keepQuote: asked.data.quote.key }))
  assert.deepEqual([kept.quoteKept, kept.item.title, kept.item.status], [{ number: quoted.proposal.document.quoteNumber }, 'REFORMA COMPLETA DA PRENSA', 'proposed'])
  assert.deepEqual(systemOnlyChanges(await listed(offer.id)).map(({ label, quoted: pdf, now }) => [label, pdf, now]), [['Título da oferta', 'Reforma da prensa', 'REFORMA COMPLETA DA PRENSA']])
  // The item renamed: compared with what it was, never with the Objeto (the title).
  const renamed = await edit(await listed(offer.id), { service: 'Eixo principal da prensa' })
  assert.deepEqual(renamed.data.systemOnly.changes.map(({ label, quoted: pdf, now }) => [label, pdf, now]), [['Peça/serviço', 'Eixo da prensa', 'EIXO PRINCIPAL DA PRENSA']])
  const [event] = ok(await f.adminRequest(`/offers/${offer.id}/history`)).items
  assert.deepEqual(event.lines[0], { area: 'info', label: 'Título da oferta', from: 'REFORMA DA PRENSA', to: 'REFORMA COMPLETA DA PRENSA' })

  // Another quote comes with the new title, and the OS keeps it, with its item.
  const again = await draftOf(offer.id)
  assert.equal(again.subject, 'Reforma completa da prensa')
  ok(await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...again, fiscal }, option: { key: 'B', deadline: offer.deadline } }))
  const order = ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', {})).item
  assert.deepEqual([order.title, order.service], ['REFORMA COMPLETA DA PRENSA', 'EIXO DA PRENSA'])
  const panel = ok(await f.request('/operations/orders', 'GET', undefined, f.admin)).items.find((item) => item.code === order.code)
  assert.deepEqual([panel.title, panel.service], ['REFORMA COMPLETA DA PRENSA', 'EIXO DA PRENSA'])
})
