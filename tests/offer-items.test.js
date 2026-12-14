import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { hasPendingQuantity, itemView, offerItemText, offerLocked, pendingOfferItems, pendingQuantityItems, printsDescription, proposalItemShares, proposalTitle, quantityTotalText, splitTotal, titleScope } from '../server/offerItems.js'
import { osValueOf } from '../server/proposalMath.js'
import { materialRequestSources, sourceOrder } from '../server/materialRequestSources.js'
import { invoiceNumbers, workNumbers } from '../server/workNumbers.js'
import { createWorkSearch } from '../src/workSearch.js'
import { requestDay } from '../server/retroactiveEntry.js'

// Vários itens numa cotação (2026-12-05, caso 1 da proposta "Uma oferta, várias OS e faturamento em partes"): the offer is
// item 1 and the others live in `extraItems`; each item approved becomes its own OS. An offer of one item stays as before.
const items = [{ service: 'Flange', quantity: 2, quantityUnit: 'un', description: 'Flange de 200 mm' }, { service: 'Bucha', quantity: 4, quantityUnit: 'un', description: 'Bucha de bronze' }]
const plan = (materials) => ({ materials, laborEntries: [], kind: 'service', stages: ['turning'] })

// An offer of three items, each planned with its own material, and the proposal of option A generated (the same functions the
// route of the proposal documents uses: the commercial models need the fiscal catalog, tested in proposal-documents).
async function proposedOffer(f) {
  const created = await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo do redutor', items })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const offer = created.data.item
  const [flange, bucha] = offer.extraItems
  await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan([{ id: 'm-eixo', name: 'Aço 1045', quantity: 1, unitPrice: 300 }]))
  await f.adminRequest(`/offers/${offer.id}/resources?item=${flange.id}`, 'PUT', plan([{ id: 'm-flange', name: 'Chapa', quantity: 1, unitPrice: 100 }]))
  await f.adminRequest(`/offers/${offer.id}/resources?item=${bucha.id}`, 'PUT', plan([{ id: 'm-bucha', name: 'Bronze', quantity: 1, unitPrice: 100 }]))
  const { documentProposal, withItemShares } = await f.serverModule('proposalDocuments.js')
  await f.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
    item.status = 'proposed'
  })
  return { offer, flange, bucha }
}
const storeOf = (f) => f.mutateStore((data) => structuredClone(data))

test('the value of each item: shares that add up to the total, the line of each item in a model B', () => {
  assert.deepEqual(splitTotal(100, [1, 1, 1]), [33.33, 33.33, 33.34], 'no cent is lost')
  assert.deepEqual(splitTotal(10, [0, 0]), [5, 5], 'without costs, equal parts')
  const offer = { service: 'A', quantity: 1, resources: plan([{ id: 'a', quantity: 1, unitPrice: 300 }]), extraItems: [{ id: 'x', service: 'B', quantity: 1, resources: plan([{ id: 'b', quantity: 1, unitPrice: 100 }]) }] }
  assert.deepEqual(proposalItemShares(offer, { margin: 10, discount: 0 }).map((share) => share.osValue), [330, 110], 'the margin of the option on each item')
  assert.deepEqual(proposalItemShares(offer, { document: { model: 'model-a', total: 500 } }).map((share) => share.osValue), [375, 125], 'the total of the document in the proportion of each item')
  assert.deepEqual(proposalItemShares(offer, { document: { model: 'model-b', total: 500, items: [{ quantity: 1, unitPrice: 200 }, { quantity: 2, unitPrice: 150 }] } }).map((share) => share.osValue), [200, 300], 'a model B line per item')
  assert.equal(osValueOf({ offerItemShare: true, osValue: 125, document: { total: 500 } }), 125, 'the OS of an item charges its part')
  assert.equal(osValueOf({ osValue: 125, document: { total: 500 } }), 500, 'a proposal of one item is read as before')
  assert.equal(itemView({ id: 'o', service: 'A' }, 'main').service, 'A')
})

// 2026-12-14: "5 peças e 1 conjunto" beside "Itens da oferta".
test('the whole quantity of the items, each measure on its own', () => {
  const item = (quantity, quantityUnit, more) => ({ quantity, quantityUnit, ...more })
  for (const [items, text] of [
    [[item(3, 'un'), item(2, 'un'), item(1, 'cj')], '5 peças e 1 conjunto'],
    [[item(1, 'cj'), item(2, 'par'), item(3, 'un'), item('2')], '5 peças, 2 pares e 1 conjunto'],
    [[item(1), item(1, 'par')], '1 peça e 1 par'],
    [[item(4, 'cj'), item(1, 'un', { quantityPending: true })], '4 conjuntos e 1 item a definir'],
    [[item(1, 'un', { quantityPending: true }), item(1, 'cj', { quantityPending: true })], '2 itens a definir'],
    [[], ''],
  ]) assert.equal(quantityTotalText(items), text)
})

// 2026-12-11 (OF-2026-0139): the client reads only the titles; the descrição of each item is internal.
test('the proposal of several items names their titles, never their descrição', () => {
  const offer = { service: 'EIXO', description: 'ESCOPO EM ANEXO', extraItems: [{ id: 'x', service: 'FLANGE', description: 'VER COM O NILSON' }] }
  assert.deepEqual([proposalTitle(offer), titleScope(offer)], ['Eixo, Flange', ['1. Eixo', '2. Flange']])
  const before = { scope: ['1. Eixo: Escopo em anexo', '2. Flange: Ver com o nilson'] }
  assert.equal(printsDescription(offer, before), true, 'a proposal of before still prints it')
  assert.equal(printsDescription(offer, { scope: titleScope(offer) }), false)
  assert.equal(printsDescription(offer, { ...before, descriptionInternal: true }), false, 'typed on purpose')
  assert.equal(printsDescription({ ...offer, proposal: null }), false)
})

test('an offer with several items: created, planned item by item, changed while open', async () => {
  const f = await createWorkflowFixture()
  try {
    const single = (await f.adminRequest('/offers', 'POST', offerDraft)).data.item
    assert.equal(single.extraItems, undefined, 'an offer of one item is saved as before')
    assert.equal((await f.adminRequest('/offers', 'POST', { ...offerDraft, items: [{ service: 'X', quantity: 0, description: 'Y' }] })).status, 400)
    assert.equal((await f.adminRequest('/offers', 'POST', { ...offerDraft, items: Array.from({ length: 30 }, () => items[0]) })).status, 400, 'at most 30 items')
    assert.equal((await f.adminRequest('/offers', 'POST', { ...offerDraft, labelNumber: '5319', items })).status, 400, 'an etiqueta keeps one item')

    const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, items })).data.item
    assert.deepEqual(offer.extraItems.map((item) => [item.service, item.quantity, item.orderCode]), [['FLANGE', 2, null], ['BUCHA', 4, null]])
    const [flange] = offer.extraItems
    const saved = await f.adminRequest(`/offers/${offer.id}/resources?item=${flange.id}`, 'PUT', plan([{ id: 'm1', name: 'Chapa', quantity: 2, unitPrice: 50 }]))
    assert.equal(saved.status, 200, JSON.stringify(saved.data))
    let stored = (await storeOf(f)).offers.find((item) => item.id === offer.id)
    assert.deepEqual([stored.resources?.materials?.length || 0, stored.extraItems[0].resources.materials[0].name], [0, 'Chapa'], 'the resources go to the item, not to the first one')
    const info = await f.adminRequest(`/offers/${offer.id}?item=${flange.id}`, 'PUT', { ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: 'Flange 250', quantity: 3, description: 'Flange maior' })
    assert.equal(info.status, 200, JSON.stringify(info.data))
    stored = (await storeOf(f)).offers.find((item) => item.id === offer.id)
    assert.deepEqual([stored.service, stored.extraItems[0].service, stored.extraItems[0].quantity], ['PECA DE TESTE', 'FLANGE 250', 3], 'Editar informações of item 2 changes item 2')

    // Added and removed while open; removing the first item puts the second in its place.
    const added = await f.adminRequest(`/offers/${offer.id}/items`, 'POST', { service: 'Pino', quantity: 1, description: 'Pino guia' })
    assert.equal(added.status, 201)
    assert.equal(added.data.item.extraItems.length, 3)
    const removed = await f.adminRequest(`/offers/${offer.id}/items/main`, 'DELETE')
    assert.equal(removed.status, 200, JSON.stringify(removed.data))
    assert.deepEqual([removed.data.item.service, removed.data.item.quantity, removed.data.item.extraItems.map((item) => item.service)], ['FLANGE 250', 3, ['BUCHA', 'PINO']])
    assert.equal((await f.adminRequest(`/offers/${single.id}/items/main`, 'DELETE')).status, 400, 'the offer keeps at least one item')

    // The proposal checks every item: an item without stages is named.
    const blocked = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-b', document: {} })
    assert.equal(blocked.status, 400)
    assert.match(blocked.data.message, /^Item 2 \(BUCHA\): Defina as etapas/)
    assert.match((await f.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })).data.message, /vários itens/, 'the old proposal route is for one item')
  } finally { await f.close() }
})

// "Sem quantidade definida" item by item (2026-12-05): each item may be "a definir"; the proposal waits for all of them, and
// the quantities are defined together (PUT /offers/:id/quantity with `items`).
test('an offer with several items, some without quantity: each item "a definir", defined together before the proposal', async () => {
  const f = await createWorkflowFixture()
  try {
    const created = await f.adminRequest('/offers', 'POST', { ...offerDraft, quantity: undefined, quantityPending: true, items: [{ ...items[0], quantity: undefined, quantityPending: true }, items[1]] })
    assert.equal(created.status, 201, JSON.stringify(created.data))
    const offer = created.data.item
    const [flange, bucha] = offer.extraItems
    assert.deepEqual([offer.quantityPending, offer.quantity, flange.quantityPending, flange.quantity, bucha.quantityPending, bucha.quantity], [true, 1, true, 1, undefined, 4], 'item 1 and item 2 "a definir", item 3 with its quantity')
    assert.deepEqual(pendingQuantityItems(offer).map((item) => item.id), ['main', flange.id])
    assert.equal(itemView(offer, bucha.id).quantityPending, undefined, 'the view of an item shows its own "a definir"')
    assert.equal(itemView(offer, flange.id).quantityPending, true)

    // Added "a definir" and edited keeping it.
    const added = await f.adminRequest(`/offers/${offer.id}/items`, 'POST', { service: 'Pino', quantityPending: true, description: 'Pino guia' })
    assert.equal(added.status, 201, JSON.stringify(added.data))
    const pino = added.data.item.extraItems[2]
    assert.deepEqual([pino.quantityPending, pino.quantity], [true, 1])
    const edited = await f.adminRequest(`/offers/${offer.id}?item=${flange.id}`, 'PUT', { ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: 'Flange 250', quantity: null, quantityPending: true, description: 'Flange maior' })
    assert.equal(edited.status, 200, JSON.stringify(edited.data))
    let stored = (await storeOf(f)).offers.find((item) => item.id === offer.id)
    assert.deepEqual([stored.extraItems[0].service, stored.extraItems[0].quantityPending, stored.quantityPending], ['FLANGE 250', true, true], 'the item keeps its own "a definir"; item 1 keeps its')
    // Item 3 defined: editing it with "a definir" is possible while there is no proposal.
    const back = await f.adminRequest(`/offers/${offer.id}?item=${bucha.id}`, 'PUT', { ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: 'Bucha', quantity: null, quantityPending: true, description: 'Bucha de bronze' })
    assert.equal(back.status, 200, JSON.stringify(back.data))
    const defined = await f.adminRequest(`/offers/${offer.id}?item=${bucha.id}`, 'PUT', { ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: 'Bucha', quantity: 4, description: 'Bucha de bronze' })
    assert.equal(defined.status, 200, JSON.stringify(defined.data))
    assert.equal(defined.data.item.extraItems[1].quantityPending, undefined)

    // "Fazer proposta" waits for every quantity.
    await f.mutateStore((store) => { store.offers.find((item) => item.id === offer.id).status = 'creating' })
    const finish = await f.adminRequest(`/offers/${offer.id}/finish`, 'POST')
    assert.deepEqual([finish.status, finish.data.message], [409, 'Informe a quantidade de peças da oferta antes de gerar a proposta.'])
    await f.mutateStore((store) => { store.offers.find((item) => item.id === offer.id).status = 'review' })
    assert.equal((await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-b', document: {} })).status, 409, 'no proposal PDF with an item "a definir"')

    // Defined together: every quantity valid, every item still "a definir".
    const quantity = (body) => f.adminRequest(`/offers/${offer.id}/quantity`, 'PUT', body)
    assert.equal((await quantity({ items: [{ id: 'main', quantity: 0 }] })).status, 400)
    assert.equal((await quantity({ items: [] })).status, 400)
    assert.equal((await quantity({ items: [{ id: 'nenhum', quantity: 3 }] })).status, 404)
    const already = await quantity({ items: [{ id: bucha.id, quantity: 3 }] })
    assert.deepEqual([already.status, already.data.message], [409, 'A quantidade do item 3 já foi definida: corrija em Informações do serviço.'])
    const set = await quantity({ items: [{ id: 'main', quantity: 10 }, { id: flange.id, quantity: 2 }, { id: pino.id, quantity: 7 }] })
    assert.equal(set.status, 200, JSON.stringify(set.data))
    stored = (await storeOf(f)).offers.find((item) => item.id === offer.id)
    assert.deepEqual([stored.quantity, stored.quantityPending, stored.extraItems.map((item) => [item.quantity, item.quantityPending])], [10, undefined, [[2, undefined], [4, undefined], [7, undefined]]])
    assert.equal(hasPendingQuantity(stored), false)

    // Once there is a proposal (or saved options), an item does not go back to "a definir".
    await f.mutateStore((store) => { store.offers.find((item) => item.id === offer.id).proposalDraft = { options: [] } })
    const again = await f.adminRequest(`/offers/${offer.id}?item=${flange.id}`, 'PUT', { ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: 'Flange 250', quantity: null, quantityPending: true, description: 'Flange maior' })
    assert.deepEqual([again.status, again.data.message], [400, 'Esta oferta já tem proposta: a quantidade não pode voltar para "a definir".'])

    // Removing item 1 brings the "a definir" of the next item to the offer.
    const other = (await f.adminRequest('/offers', 'POST', { ...offerDraft, items: [{ ...items[0], quantity: undefined, quantityPending: true }] })).data.item
    const removed = await f.adminRequest(`/offers/${other.id}/items/main`, 'DELETE')
    assert.equal(removed.status, 200, JSON.stringify(removed.data))
    assert.deepEqual([removed.data.item.service, removed.data.item.quantityPending, removed.data.item.extraItems], ['FLANGE', true, undefined])
    // An offer of one item: "a definir" as before (the quantity alone).
    const single = (await f.adminRequest('/offers', 'POST', { ...offerDraft, quantity: undefined, quantityPending: true })).data.item
    const one = await f.adminRequest(`/offers/${single.id}/quantity`, 'PUT', { quantity: 5 })
    assert.deepEqual([one.status, one.data.item.quantity, one.data.item.quantityPending], [200, 5, undefined])
  } finally { await f.close() }
})

test('an item "a definir" is not accepted', async () => {
  const f = await createWorkflowFixture()
  try {
    const { offer, bucha } = await proposedOffer(f)
    await f.mutateStore((store) => { store.offers.find((item) => item.id === offer.id).extraItems[1].quantityPending = true })
    const refused = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: [bucha.id] })
    assert.deepEqual([refused.status, refused.data.message], [409, 'Item 3 (BUCHA): informe a quantidade de peças antes de aceitar.'])
  } finally { await f.close() }
})

test('the client approves some items: one OS per item, the others accepted later, the last acceptance undone', async () => {
  const f = await createWorkflowFixture()
  try {
    const { offer, flange, bucha } = await proposedOffer(f)
    const accepted = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: ['main', bucha.id] })
    assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
    const [eixoOs, buchaOs] = accepted.data.items
    assert.equal(accepted.data.item.code, eixoOs.code, 'the first OS stays in `item` for the screens of one item')
    assert.deepEqual([eixoOs.service, eixoOs.quantity, buchaOs.service, buchaOs.quantity], ['EIXO DO REDUTOR', 10, 'BUCHA', 4])
    assert.deepEqual([eixoOs.offerItem.index, eixoOs.offerItem.count, buchaOs.offerItem.index, eixoOs.offerItem.batch === buchaOs.offerItem.batch], [0, 3, 2, true])
    assert.equal(offerItemText(buchaOs), `${offer.code} · item 3 de 3`)
    assert.deepEqual(workNumbers(buchaOs)[0], ['Oferta', `${offer.code} · item 3 de 3`], 'below the code on the panels')
    // Each OS charges its part of the total, in the proportion of its cost (material + the hour of its stage: 365, 165 and
    // 165 of 1000); the last item takes the cent left.
    assert.deepEqual([osValueOf(eixoOs.proposal), osValueOf(buchaOs.proposal)], [525.17, 237.42])
    assert.deepEqual([eixoOs.resources.materials.map((item) => item.name), buchaOs.resources.materials.map((item) => item.name)], [['Aço 1045'], ['Bronze']])

    let stored = await storeOf(f)
    let item = stored.offers.find((entry) => entry.id === offer.id)
    assert.deepEqual([item.status, item.orderCode, item.extraItems.map((entry) => entry.orderCode)], ['accepted', eixoOs.code, [null, buchaOs.code]])
    assert.deepEqual(pendingOfferItems(item).map((entry) => entry.id), [flange.id], 'item 2 is "Não aprovado"')
    assert.equal(offerLocked(item), true)
    assert.equal((await f.adminRequest(`/offers/${offer.id}/resources?item=${flange.id}`, 'PUT', plan([]))).status, 404, 'an accepted offer is not planned again (as an offer of one item)')
    // The material of each item becomes a request of its own OS.
    const sources = materialRequestSources(stored.offers, stored.orders)
    assert.deepEqual(sources.filter((source) => source.id === offer.id).map((source) => [source.orderCode, source.resources.materials[0].name]), [[eixoOs.code, 'Aço 1045'], [buchaOs.code, 'Bronze']])
    assert.equal(sourceOrder(stored.orders, sources.find((source) => source.orderCode === buchaOs.code)).code, buchaOs.code)
    // The search finds the offer by any item, and an OS only by its own.
    const search = createWorkSearch(stored.offers, stored.orders)
    assert.deepEqual([search.offer(item, 'bucha'), search.order(stored.orders.find((entry) => entry.code === eixoOs.code), 'bucha'), search.order(stored.orders.find((entry) => entry.code === buchaOs.code), 'bucha')], [true, false, true])

    // Item 2 accepted later: a new acceptance, its own OS.
    const later = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: [flange.id] })
    assert.equal(later.status, 201, JSON.stringify(later.data))
    const flangeOs = later.data.item
    assert.deepEqual([flangeOs.service, flangeOs.offerItem.index, osValueOf(flangeOs.proposal)], ['FLANGE', 1, 237.41])
    assert.equal(Math.round((525.17 + 237.41 + 237.42) * 100), 100000, 'the three OS add up to the proposal')
    assert.notEqual(flangeOs.offerItem.batch, eixoOs.offerItem.batch)
    assert.equal((await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: [flange.id] })).status, 409, 'an item has one OS')

    // "Desfazer aceite" undoes the last acceptance only; the offer stays accepted with the OS of the first one.
    const undone = await f.request(`/offers/${offer.id}/unaccept`, 'POST', {}, f.admin)
    assert.equal(undone.status, 200, JSON.stringify(undone.data))
    assert.deepEqual(undone.data.orderCodes, [flangeOs.code])
    stored = await storeOf(f)
    item = stored.offers.find((entry) => entry.id === offer.id)
    assert.deepEqual([item.status, item.extraItems[0].orderCode, stored.orders.filter((entry) => entry.offerId === offer.id).length], ['accepted', null, 2])
    // From Ver OS, the acceptance of that OS: both OS of the first acceptance; with no OS left, the proposal is back.
    assert.equal((await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCode: 'OS-OUTRA' }, f.admin)).status, 409)
    const first = await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCode: buchaOs.code }, f.admin)
    assert.equal(first.status, 200, JSON.stringify(first.data))
    assert.deepEqual(first.data.orderCodes, [eixoOs.code, buchaOs.code])
    stored = await storeOf(f)
    item = stored.offers.find((entry) => entry.id === offer.id)
    assert.deepEqual([item.status, item.orderCode, item.extraItems.map((entry) => entry.orderCode), stored.orders.filter((entry) => entry.offerId === offer.id).length], ['proposed', null, [null, null], 0])
    assert.deepEqual(stored.cancelledOrders.map((entry) => entry.code).sort(), [eixoOs.code, buchaOs.code, flangeOs.code].sort(), 'the numbers are never reused')
    // Accepted again with nothing chosen: every item.
    const all = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST')
    assert.equal(all.data.items?.length, 3, JSON.stringify(all.data))

    // "Quais itens terão o aceite desfeito?": only the OS checked, whatever acceptance they came from.
    const [eixo2, flange2, bucha2] = all.data.items.map((entry) => entry.code)
    assert.equal((await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCodes: [] }, f.admin)).status, 400, 'at least one OS')
    assert.equal((await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCodes: [flange2, 'OS-OUTRA'] }, f.admin)).status, 409, 'only OS of this offer')
    const chosen = await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCodes: [bucha2, flange2, flange2] }, f.admin)
    assert.equal(chosen.status, 200, JSON.stringify(chosen.data))
    assert.deepEqual(chosen.data.orderCodes, [flange2, bucha2], 'in the order of the items')
    stored = await storeOf(f)
    item = stored.offers.find((entry) => entry.id === offer.id)
    assert.deepEqual([item.status, item.orderCode, item.extraItems.map((entry) => entry.orderCode)], ['accepted', eixo2, [null, null]], 'item 1 keeps its OS; items 2 and 3 can be accepted again')
    assert.deepEqual(stored.orders.filter((entry) => entry.offerId === offer.id).map((entry) => entry.code), [eixo2])
    const last = await f.request(`/offers/${offer.id}/unaccept`, 'POST', { orderCodes: [eixo2] }, f.admin)
    assert.equal(last.status, 200, JSON.stringify(last.data))
    assert.equal((await storeOf(f)).offers.find((entry) => entry.id === offer.id).status, 'proposed', 'with no OS left, the proposal is back')
  } finally { await f.close() }
})

test('Editar OS of the OS of an item changes that item; the notes of the billing are shown with their pieces', async () => {
  const f = await createWorkflowFixture()
  try {
    const { offer, bucha } = await proposedOffer(f)
    const buchaOs = (await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: [bucha.id] })).data.item
    const info = (await f.adminRequest('/operations/orders')).data.items.find((entry) => entry.code === buchaOs.code)
    const base = { order: { ...info, resources: { ...buchaOs.resources }, attachmentIds: [], proposal: { ...buchaOs.proposal } }, expectedUpdatedAt: info.updatedAt || info.createdAt, expectedOperation: { status: info.operation.status, stages: info.operation.stages, stageCounts: info.operation.stageCounts, activeSessionIds: [] }, stageCounts: { turning: 0 } }
    const edited = await f.adminRequest(`/operations/orders/${buchaOs.code}`, 'PUT', { ...base, order: { ...base.order, service: 'Bucha de latão', quantity: 6 } })
    assert.equal(edited.status, 200, JSON.stringify(edited.data))
    const stored = (await storeOf(f)).offers.find((entry) => entry.id === offer.id)
    assert.deepEqual([stored.service, stored.extraItems[1].service, stored.extraItems[1].quantity], ['EIXO DO REDUTOR', 'BUCHA DE LATÃO', 6], 'the first item is not touched')
    assert.equal(stored.proposal.document.total, 1000, 'the proposal of the offer stays the one sent to the client')
  } finally { await f.close() }
  assert.deepEqual(invoiceNumbers({ invoices: [{ label: 'NFS-e', number: '4990', partial: true, pieces: 5 }] }), [['NFS-e', '4990 (5 peças)']])
  assert.deepEqual(invoiceNumbers({ invoices: [{ label: 'NFS-e', number: '4990', partial: true, pieces: 5 }, { label: 'NFS-e', number: '5012' }] }), [['NFS-e', '4990, 5012']], 'with the last note, only the numbers')
})
