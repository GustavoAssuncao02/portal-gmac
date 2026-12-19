import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { systemOnlyChanges } from '../server/systemOnlyChange.js'
import { hasOwnTitle, itemUnderTitle, proposalTitle, titleItemsText, titleScope, workTitle } from '../server/offerItems.js'
import { defaultStageLayout, stageCodeOf } from '../server/serviceStages.js'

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

// Editar OS (2026-12-19): once accepted, the title is corrected in the OS, for the offer and every OS of it.
test('the title is changed in Editar OS, for the offer and every OS of it, and reaches the tablet and the planning', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  await f.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }] })
  const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 60 }, stageResources: { turning: { type: 'machine', id: 'torno' } } }
  const { documentProposal, withItemShares } = await f.serverModule('proposalDocuments.js')
  const accepted = async (fields) => {
    const offer = ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 1, ...fields })).item
    for (const id of ['main', ...(offer.extraItems || []).map((item) => item.id)]) ok(await f.adminRequest(`/offers/${offer.id}/resources?item=${id}`, 'PUT', plan))
    await f.mutateStore((store) => {
      const item = store.offers.find((entry) => entry.id === offer.id)
      item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 500 }, model: 'model-a', stages: ['turning'] }))
      item.status = 'proposed'
    })
    ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', {}))
    return offer.id
  }
  const ordersOf = async (id) => ok(await f.adminRequest('/operations/orders')).items.filter((order) => order.offerId === id).sort((left, right) => left.code.localeCompare(right.code))
  const offerOf = async (id) => (await f.mutateStore((store) => structuredClone(store.offers))).find((item) => item.id === id)
  const bodyOf = (order, fields) => {
    const stages = order.operation.stages.map((stage) => stageCodeOf(stage) || stage.name)
    return { order: { ...structuredClone(order), attachmentIds: [], resources: { ...order.resources, stages, stageLayout: order.resources?.stageLayout || defaultStageLayout(), manufacturedFrom: null, tempering: null, urgency: null, strictProcess: false, paintColor: '', serviceDescription: '' }, ...fields }, stageCounts: Object.fromEntries(order.operation.stages.map((stage, index) => [stages[index], order.operation.stageCounts[stage.key] || 0])), expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: { status: order.operation.status, stages: order.operation.stages, stageCounts: order.operation.stageCounts, activeSessionIds: [] } }
  }
  const save = (order, fields) => f.adminRequest(`/operations/orders/${order.code}`, 'PUT', bodyOf(order, fields))

  const id = await accepted({ title: 'Pintura na Belgo', service: 'Pintura na sala', items: [{ service: 'Pintura no quarto', quantity: 1, quantityUnit: 'un' }] })
  const [room, bedroom] = await ordersOf(id)
  assert.deepEqual([room, bedroom].map((order) => [workTitle(order), itemUnderTitle(order)]), [['PINTURA NA BELGO', 'PINTURA NA SALA'], ['PINTURA NA BELGO', 'PINTURA NO QUARTO']])
  const saved = ok(await save(room, { title: '  Pintura   na Belgo de Feira ' }))
  assert.equal(saved.item.title, 'PINTURA NA BELGO DE FEIRA')
  assert.match(saved.event.details, /Campos atualizados: Título da oferta[,.]/)
  assert.deepEqual([(await offerOf(id)).title, (await offerOf(id)).service], ['PINTURA NA BELGO DE FEIRA', 'PINTURA NA SALA'])
  const after = await ordersOf(id)
  assert.deepEqual(after.map((order) => [order.title, order.service]), [['PINTURA NA BELGO DE FEIRA', 'PINTURA NA SALA'], ['PINTURA NA BELGO DE FEIRA', 'PINTURA NO QUARTO']])
  // The other OS tells it in its history, and whoever had it open for editing reads it again instead of undoing the change.
  const history = ok(await f.adminRequest(`/operations/orders/${bedroom.code}/events`)).items
  assert.ok(history.some((event) => event.type === 'title_changed' && event.details === `Título da oferta: PINTURA NA BELGO → PINTURA NA BELGO DE FEIRA (alterado na ${room.code}).`), JSON.stringify(history.map((event) => event.type)))
  assert.equal((await save(bedroom, {})).status, 409)
  // Once there is one it is not left empty; a screen of the previous version keeps it; nothing changed, nothing is told.
  assert.equal((await save(after[0], { title: ' ' })).data.message, 'Preencha o título da oferta.')
  assert.equal((await save(after[0], { title: 5 })).status, 400)
  const { title: _not, ...oldScreen } = after[0]
  assert.equal(ok(await save(oldScreen, {})).item.title, 'PINTURA NA BELGO DE FEIRA')

  // The tablet and the planning receive it.
  const tablet = ok(await f.request('/operations/operator/orders', 'GET', undefined, { Authorization: `Bearer ${f.operatorToken}` })).items.find((order) => order.code === room.code)
  assert.deepEqual([tablet.title, tablet.service], ['PINTURA NA BELGO DE FEIRA', 'PINTURA NA SALA'])
  const planning = ok(await f.adminRequest('/planning'))
  assert.deepEqual(planning.backlog.filter((row) => row.orderCode === bedroom.code).map((row) => [row.title, row.service]), [['PINTURA NA BELGO DE FEIRA', 'PINTURA NO QUARTO']])

  // From before the title: empty it goes on without one, and it may get one here.
  const oldId = await accepted({ service: 'Eixo de transmissão' }), [old] = await ordersOf(oldId)
  assert.equal(ok(await save(old, { title: '' })).item.title, undefined)
  assert.deepEqual([workTitle(old), itemUnderTitle(old)], ['EIXO DE TRANSMISSÃO', ''])
  const named = ok(await save((await ordersOf(oldId))[0], { title: 'Reforma da prensa' })).item
  assert.deepEqual([named.title, (await offerOf(oldId)).title, itemUnderTitle(named)], ['REFORMA DA PRENSA', 'REFORMA DA PRENSA', 'EIXO DE TRANSMISSÃO'])
  assert.equal(itemUnderTitle({ title: 'EIXO', service: 'Eixo' }), '', 'the same text is not shown twice')
})
