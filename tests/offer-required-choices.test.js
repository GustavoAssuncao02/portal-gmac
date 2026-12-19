import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { serviceChoices, serviceChoicesProblem } from '../server/serviceStages.js'
import { offerFacts } from '../src/workFilters.js'

// Tipo, Tipo de proposta and Tipo de serviço come unchecked in the details of the offer (2026-12-18): whoever fills it in
// chooses the three, and the proposal (or the OS of an etiqueta) waits for them.
const all = { kind: 'product', urgency: 'emergency', serviceLocation: 'external' }
const none = { kind: null, urgency: null, serviceLocation: null }

test('nothing is chosen in a new offer; an offer saved before a field existed keeps what it showed', () => {
  for (const fresh of [undefined, {}, { materials: [], laborEntries: [] }, { stages: [] }, { ...none, stages: ['turning'] }]) assert.deepEqual(serviceChoices(fresh), none)
  assert.deepEqual(serviceChoices({ kind: 'product', stages: ['turning'] }), { kind: 'product', urgency: 'normal', serviceLocation: 'internal' })
  assert.deepEqual(serviceChoices({ stages: ['turning'] }), { kind: 'service', urgency: 'normal', serviceLocation: 'internal' })
  assert.deepEqual(serviceChoices({ ...none, kind: 'service' }), { ...none, kind: 'service' }, 'chosen by parts: the others are still to be chosen')
  assert.equal(serviceChoicesProblem(undefined), 'Selecione os campos obrigatórios: Tipo, Tipo de proposta e Tipo de serviço.')
  assert.equal(serviceChoicesProblem({ ...all, kind: null }), 'Selecione o campo obrigatório: Tipo.')
  assert.equal(serviceChoicesProblem(all), '')
  assert.equal(offerFacts({ id: 'a', resources: { ...none, stages: ['turning'] } }).kind, '', 'the filter Tipo does not count it as Serviço')
  assert.equal(offerFacts({ id: 'a', resources: { stages: ['turning'] } }).kind, 'Serviço')
})

test('the proposal and the OS of an etiqueta wait for Tipo, Tipo de proposta and Tipo de serviço', async (t) => {
  const f = await createWorkflowFixture({ fillStageTimes: false })
  t.after(() => f.close())
  f.finishCreatedOffers = false
  await f.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01' }] })
  const planned = { materials: [], laborEntries: [], stages: ['turning'], stageTimes: { turning: 60 }, stageResources: { turning: { type: 'machine', id: 'torno' } } }
  const create = async (fields) => (await f.adminRequest('/offers', 'POST', { ...offerDraft, ...fields })).data.item
  const save = (offer, fields, item) => f.adminRequest(`/offers/${offer.id}/resources${item ? `?item=${item}` : ''}`, 'PUT', { ...planned, ...fields })
  const finish = (offer) => f.adminRequest(`/offers/${offer.id}/finish`, 'POST', {})
  const choicesOf = ({ data }) => { const { kind, urgency, serviceLocation } = data.item.resources; return { kind, urgency, serviceLocation } }

  // Sent as not chosen, or not sent at all: the server never chooses for the person.
  const offer = await create({})
  assert.deepEqual(choicesOf(await save(offer, none)), none)
  assert.deepEqual(choicesOf(await save(offer, {})), none)
  let refused = await finish(offer)
  assert.equal(refused.status, 400)
  assert.match(refused.data.message, /^Selecione os campos obrigatórios: Tipo, Tipo de proposta e Tipo de serviço\./)
  await save(offer, { kind: 'product', urgency: 'emergency' })
  refused = await finish(offer)
  assert.match(refused.data.message, /^Selecione o campo obrigatório: Tipo de serviço\./)
  assert.deepEqual(choicesOf(await save(offer, { ...none, serviceLocation: 'external' })), all, 'a screen without the choice does not take it away')
  assert.equal((await finish(offer)).status, 200)

  // An offer already in analysis (as the ones of the site) is asked when the proposal is generated.
  const site = await create({})
  await save(site, none)
  await f.mutateStore((store) => { store.offers.find((item) => item.id === site.id).status = 'review' })
  for (const [route, body] of [['proposal', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offerDraft.deadline } }], ['proposal-document', { model: 'model-a' }]]) {
    const result = await f.adminRequest(`/offers/${site.id}/${route}`, 'POST', body)
    assert.equal(result.status, 400)
    assert.match(result.data.message, /Selecione os campos obrigatórios/)
  }

  // Saved by an older version, without the two newer fields: it goes on as it was.
  const older = await create({})
  await f.mutateStore((store) => { Object.assign(store.offers.find((item) => item.id === older.id), { resources: { ...planned, kind: 'service' } }) })
  assert.equal((await finish(older)).status, 200)
  assert.deepEqual(choicesOf(await save(older, {})), { kind: 'service', urgency: 'normal', serviceLocation: 'internal' })

  // Every item has its own.
  const several = await create({ items: [{ service: 'Bucha', quantity: 2, quantityUnit: 'un' }] })
  const second = several.extraItems[0].id
  await save(several, all)
  await save(several, none, second)
  refused = await finish(several)
  assert.match(refused.data.message, /^Item 2 \(BUCHA\): Selecione os campos obrigatórios/)
  const changed = (await save(several, all, second)).data.item
  assert.equal(changed.resources.kind, 'product')
  assert.equal((await finish(several)).status, 200)

  // An etiqueta opens its OS without a proposal: the choices are asked there too.
  const label = await create({ labelNumber: '4321' })
  await save(label, none)
  await f.mutateStore((store) => { store.offers.find((item) => item.id === label.id).status = 'review' })
  refused = await f.adminRequest(`/offers/${label.id}/accept`, 'POST', {})
  assert.equal(refused.status, 400)
  assert.match(refused.data.message, /^Selecione os campos obrigatórios.* Preencha nos detalhes da oferta antes de aceitar\.$/)
  await save(label, all)
  const order = (await f.adminRequest(`/offers/${label.id}/accept`, 'POST', {})).data.item
  assert.deepEqual([order.resources.kind, order.resources.urgency, order.resources.serviceLocation], ['product', 'emergency', 'external'])

  // "Preencher com o histórico" brings the materials, the stages and the times, never the type.
  const again = await create({})
  const { item: history } = (await f.adminRequest(`/pieces/suggestion?${new URLSearchParams({ name: again.service, quantity: '1', offerId: again.id })}`)).data
  assert.ok(history.resources.stages.length)
  for (const key of Object.keys(none)) assert.equal(key in history.resources, false, key)
})
