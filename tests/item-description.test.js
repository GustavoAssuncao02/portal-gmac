import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { itemView, offerItemList, printsDescription } from '../server/offerItems.js'
import { pictureChanges } from '../server/offerHistory.js'
import { quoteBasis, quoteDifferences, takeQuoteData } from '../server/quoteData.js'
import { defaultStageLayout, stageCodeOf } from '../server/serviceStages.js'
import { requestDay } from '../server/retroactiveEntry.js'

// Descrição da oferta and Descrição do item (2026-12-14): the first is of the whole offer and is required; each item, the
// first one too, may have its own. What was saved before stays where it was and is the Descrição da oferta (da OS).
const plan = (id) => ({ materials: [{ id, name: 'Aço 1045', quantity: 1, unitPrice: 100 }], laborEntries: [], kind: 'service', stages: ['turning'] })
const infoOf = (offer, fields) => ({ ...offerDraft, requestedAt: requestDay(offer.requestedAt), service: offer.service, quantity: offer.quantity, ...fields })

async function setup(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const create = async (fields) => ok(await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo', description: 'Parada de julho', ...fields })).item
  const stored = async (id) => (await f.mutateStore((data) => structuredClone(data))).offers.find((offer) => offer.id === id)
  const texts = async (id) => { const offer = await stored(id); return [offer.description, ...offerItemList(offer).map((item) => item.description)] }
  const propose = async (offer) => {
    const { documentProposal, withItemShares } = await f.serverModule('proposalDocuments.js')
    await f.mutateStore((store) => {
      const item = store.offers.find((entry) => entry.id === offer.id)
      item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
      item.status = 'proposed'
    })
  }
  const orders = async () => ok(await f.adminRequest('/operations/orders')).items
  return { f, ok, create, stored, texts, propose, orders }
}

test('Inserir oferta: the Descrição da oferta is required, the Descrição do item is optional in every item', async (t) => {
  const { f, create, texts, stored } = await setup(t)
  assert.equal((await f.adminRequest('/offers', 'POST', { ...offerDraft, description: ' ', itemDescription: 'Só do item' })).status, 400)
  const plain = await create({})
  assert.equal('itemDescription' in plain, false, 'an offer without it is saved as before')
  assert.deepEqual(await texts(plain.id), ['PARADA DE JULHO', ''])
  const offer = await create({ itemDescription: 'Eixo com chaveta', items: [{ service: 'Flange', quantity: 2 }, { service: 'Bucha', quantity: 4, description: 'Bucha de bronze' }] })
  assert.deepEqual(await texts(offer.id), ['PARADA DE JULHO', 'EIXO COM CHAVETA', '', 'BUCHA DE BRONZE'])
  assert.equal((await f.adminRequest('/offers', 'POST', { ...offerDraft, items: [{ service: '', quantity: 1 }] })).data.message, 'Preencha peça/serviço e quantidade de cada item.')
  // Each item is seen with the Descrição da oferta and its own.
  const view = itemView(await stored(offer.id), offer.extraItems[1].id)
  assert.deepEqual([view.description, view.itemDescription, view.service], ['PARADA DE JULHO', 'BUCHA DE BRONZE', 'BUCHA'])
})

test('changed in the details and in Editar informações: each text stays in its place', async (t) => {
  const { f, ok, create, texts, stored } = await setup(t)
  const offer = await create({ items: [{ service: 'Flange', quantity: 2, description: 'Flange de 200' }] }), [flange] = offer.extraItems
  const save = async (item, body) => ok(await f.adminRequest(`/offers/${offer.id}/resources${item ? `?item=${item}` : ''}`, 'PUT', { ...plan(item || 'm1'), ...body })).item
  const main = await save('', { itemDescription: 'Eixo retificado' })
  assert.deepEqual([main.description, main.itemDescription], ['PARADA DE JULHO', 'EIXO RETIFICADO'], 'the Descrição da oferta not sent stays')
  const second = await save(flange.id, { description: 'Parada de agosto', itemDescription: 'Flange de 250' })
  assert.deepEqual([second.description, second.itemDescription], ['PARADA DE AGOSTO', 'FLANGE DE 250'], 'the Descrição da oferta changes from any item')
  assert.deepEqual(await texts(offer.id), ['PARADA DE AGOSTO', 'EIXO RETIFICADO', 'FLANGE DE 250'])
  assert.equal((await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { ...plan('m1'), description: '', itemDescription: '' })).data.message, 'Preencha a descrição da oferta.')
  // A tab still open in the previous version sends the text of the item as `description`: it never takes the place of the
  // Descrição da oferta, except in the first item, where it was the one of the offer.
  await save(flange.id, { description: 'Flange da aba antiga' })
  assert.deepEqual(await texts(offer.id), ['PARADA DE AGOSTO', 'EIXO RETIFICADO', 'FLANGE DA ABA ANTIGA'])
  await save('', { description: 'Parada de setembro' })
  assert.deepEqual(await texts(offer.id), ['PARADA DE SETEMBRO', 'EIXO RETIFICADO', 'FLANGE DA ABA ANTIGA'])

  ok(await f.adminRequest(`/offers/${offer.id}?item=${flange.id}`, 'PUT', infoOf(offer, { service: 'Flange', quantity: 2, description: 'Parada de outubro', itemDescription: '' })))
  assert.deepEqual(await texts(offer.id), ['PARADA DE OUTUBRO', 'EIXO RETIFICADO', ''])
  ok(await f.adminRequest(`/offers/${offer.id}`, 'PUT', infoOf(offer, { description: 'Parada de outubro', itemDescription: '' })))
  assert.equal('itemDescription' in await stored(offer.id), false, 'emptied, it leaves the offer')
  // Neither of them touches a quote: both are internal.
  ok(await f.adminRequest(`/offers/${offer.id}?item=${flange.id}`, 'PUT', infoOf(offer, { service: 'Flange', quantity: 2, description: undefined, itemDescription: 'Com 8 furos' })))
  const history = ok(await f.adminRequest(`/offers/${offer.id}/history`)).items.flatMap((event) => event.lines.map((line) => [line.label, line.item || '', line.to]))
  assert.ok(history.some(([label, item, to]) => label === 'Descrição da oferta' && !item && to === 'PARADA DE OUTUBRO'), JSON.stringify(history))
  assert.ok(history.some(([label, item, to]) => label === 'Descrição do item' && item === 'Item 2 (FLANGE)' && to === 'COM 8 FUROS'), JSON.stringify(history))
})

test('removing the first item keeps the Descrição da oferta, and the item that takes its place brings its own', async (t) => {
  const { f, ok, create, texts } = await setup(t)
  const offer = await create({ itemDescription: 'Eixo com chaveta', items: [{ service: 'Flange', quantity: 2, description: 'Flange de 200' }, { service: 'Bucha', quantity: 4 }] })
  ok(await f.adminRequest(`/offers/${offer.id}/items/main`, 'DELETE'))
  assert.deepEqual(await texts(offer.id), ['PARADA DE JULHO', 'FLANGE DE 200', ''])
  ok(await f.adminRequest(`/offers/${offer.id}/items/main`, 'DELETE'))
  assert.deepEqual(await texts(offer.id), ['PARADA DE JULHO', ''], 'an item without it does not inherit the one that left')
})

test('a quote with the items of before brings each item back with its own description', () => {
  const offer = { service: 'EIXO', quantity: 1, description: 'GERAL', itemDescription: 'COM CHAVETA', resources: { materials: [], laborEntries: [] }, extraItems: [{ id: 'x', service: 'FLANGE', quantity: 2, description: 'DE 200', resources: { materials: [], laborEntries: [] } }] }
  const quote = { document: { model: 'model-a' }, basis: quoteBasis(offer) }
  assert.deepEqual(quote.basis.items.map((item) => item.description), ['COM CHAVETA', 'DE 200'])
  const changed = { service: 'FLANGE', quantity: 2, description: 'GERAL NOVA', itemDescription: 'DE 200', resources: { materials: [], laborEntries: [] } }
  takeQuoteData(changed, quote, quoteDifferences(changed, quote))
  assert.deepEqual([changed.service, changed.description, changed.itemDescription, changed.extraItems.map((item) => [item.service, item.description])], ['EIXO', 'GERAL NOVA', 'COM CHAVETA', [['FLANGE', 'DE 200']]])
})

test('the OS has the Descrição da OS and the Descrição do item, also on the tablet, and Editar OS changes both', async (t) => {
  const { f, ok, create, texts, propose, orders } = await setup(t)
  const offer = await create({ itemDescription: 'Eixo com chaveta', items: [{ service: 'Flange', quantity: 2 }, { service: 'Bucha', quantity: 4, description: 'Bucha de bronze' }] })
  ok(await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan('m1')))
  for (const item of offer.extraItems) ok(await f.adminRequest(`/offers/${offer.id}/resources?item=${item.id}`, 'PUT', plan(item.id)))
  await propose(offer)
  // Without a stock database the materials only stay pending.
  ok(await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', {}))
  const created = (await orders()).filter((order) => order.offerId === offer.id).sort((a, b) => a.offerItem.index - b.offerItem.index)
  assert.deepEqual(created.map((order) => [order.service, order.description, order.itemDescription]), [['EIXO', 'PARADA DE JULHO', 'EIXO COM CHAVETA'], ['FLANGE', 'PARADA DE JULHO', undefined], ['BUCHA', 'PARADA DE JULHO', 'BUCHA DE BRONZE']])

  const bodyOf = (order, fields) => {
    const stages = order.operation.stages.map((stage) => stageCodeOf(stage) || stage.name)
    return { order: { ...structuredClone(order), attachmentIds: [], resources: { materials: [], laborEntries: [], ...order.resources, stages, stageLayout: order.resources?.stageLayout || defaultStageLayout(), kind: 'service', manufacturedFrom: null, tempering: null, urgency: null, strictProcess: false, paintColor: '', serviceDescription: '' }, ...fields }, stageCounts: Object.fromEntries(order.operation.stages.map((stage, index) => [stages[index], Number(order.operation.stageCounts[stage.key] || 0)])), expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: { status: order.operation.status, stages: order.operation.stages, stageCounts: order.operation.stageCounts, activeSessionIds: [] } }
  }
  const { itemDescription: _not, ...oldScreen } = created[2]
  const kept = ok(await f.adminRequest(`/operations/orders/${created[2].code}`, 'PUT', bodyOf(oldScreen, {}))).item
  assert.equal(kept.itemDescription, 'BUCHA DE BRONZE', 'a screen of the previous version keeps it')
  const edited = ok(await f.adminRequest(`/operations/orders/${created[2].code}`, 'PUT', bodyOf(kept, { itemDescription: 'Bucha de bronze SAE 65' })))
  assert.equal(edited.item.itemDescription, 'BUCHA DE BRONZE SAE 65')
  assert.match(edited.event.details, /Campos atualizados: Descrição do item\./)
  assert.deepEqual(await texts(offer.id), ['PARADA DE JULHO', 'EIXO COM CHAVETA', '', 'BUCHA DE BRONZE SAE 65'], 'the offer follows the OS of the item')

  const tablet = ok(await f.request('/operations/operator/orders', 'GET', undefined, { Authorization: `Bearer ${f.operatorToken}` })).items.find((order) => order.code === created[0].code)
  assert.equal(tablet.itemDescription, 'EIXO COM CHAVETA')
})

test('an offer from before: its text is the Descrição da oferta and nothing is written in its history for that', () => {
  const before = { id: 'o', service: 'EIXO', description: 'ESCOPO EM ANEXO' }
  assert.deepEqual([itemView(before, 'main').description, itemView(before, 'main').itemDescription, offerItemList(before)[0].description], ['ESCOPO EM ANEXO', '', ''])
  // The last event of an offer may still have the picture of the previous version, with the text in the first item.
  const item = { id: 'main', service: 'EIXO', quantity: '1 peça', materials: [], labor: [], stages: [], times: {}, machines: {}, details: {} }
  const rest = { attachments: [], options: null, quote: null }
  assert.deepEqual(pictureChanges({ ...rest, items: [{ ...item, description: 'ESCOPO EM ANEXO' }] }, { ...rest, description: 'ESCOPO EM ANEXO', items: [{ ...item, description: '' }] }), [])
  // The proposals of until 2026-12-10, which still print the text of the first item, go on being recognized.
  const printed = { scope: ['1. Eixo: Escopo em anexo', '2. Flange: De 200'] }
  assert.equal(printsDescription({ ...before, extraItems: [{ id: 'x', service: 'FLANGE', description: 'DE 200' }] }, printed), true)
})
