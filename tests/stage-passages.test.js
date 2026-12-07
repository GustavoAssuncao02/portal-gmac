import test from 'node:test'
import assert from 'node:assert/strict'
import { baseStageCode, nextPassageCode, passagesInOrder, passagesOrderMessage, renamedStageName, stageActive, stageCodeOf, stageGroupLabel, stageKnown, stageLabel, stagePassage } from '../server/serviceStages.js'
import { orderStages } from '../server/planningRules.js'
import { operationVersion } from '../server/orderEditing.js'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// The body of Editar OS for an OS, its stages read back by name (as src/OrderEditModal.jsx does).
function draftFor(order) {
  const stages = order.operation.stages.map((stage) => stageCodeOf(stage))
  return { order: { ...structuredClone(order), attachmentIds: (order.attachments || []).map((item) => item.id), resources: { ...order.resources, stages, kind: 'service', manufacturedFrom: null, tempering: null, paintColor: '', serviceDescription: '', strictProcess: true }, proposal: { materials: 0, labor: 0, discount: 0, margin: 0, ...order.proposal } }, expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: operationVersion(order.operation), stageCounts: Object.fromEntries(stages.map((code) => [code, 0])) }
}

// Etapa repetida (2026-12-07): the piece goes back to a stage later in the order ("Corte e dobra · 2ª vez").
test('stage passages: code, name, sector and order of the passages of a stage', () => {
  assert.deepEqual(stagePassage('cut-bend#2'), { base: 'cut-bend', number: 2 })
  assert.deepEqual(stagePassage('cut-bend'), { base: 'cut-bend', number: 1 })
  // "#1" is not a passage of its own: the 1ª vez is the stage itself.
  assert.deepEqual(stagePassage('cut-bend#1'), { base: 'cut-bend#1', number: 1 })
  assert.equal(baseStageCode('cut-bend#3'), 'cut-bend')
  assert.equal(stageLabel('cut-bend#2'), 'Corte e dobra · 2ª vez')
  assert.equal(stageLabel('cut-bend'), 'Corte e dobra')
  assert.equal(stageGroupLabel('cut-bend#2'), 'Caldeiraria')
  assert.equal(stageKnown('cut-bend#2'), true)
  assert.equal(stageKnown('cut-bend#1'), false)
  assert.equal(stageKnown('nada#2'), false)
  assert.equal(stageActive('cut-bend#2'), stageActive('cut-bend'))
  // An OS keeps its stages by name: the name of a passage gives back its code, and the rename in Etapas follows it.
  assert.equal(stageCodeOf({ name: 'Corte e dobra · 2ª vez' }), 'cut-bend#2')
  assert.equal(stageCodeOf('CORTE E DOBRA · 3ª VEZ'), 'cut-bend#3')
  assert.equal(stageCodeOf('Corte e dobra · 1ª vez'), null)
  assert.equal(stageCodeOf('Outra coisa · 2ª vez'), null)
  assert.equal(renamedStageName('Corte e dobra · 2ª vez', 'Corte e dobra', 'Dobra'), 'Dobra · 2ª vez')
  assert.equal(renamedStageName('Corte e dobra', 'Corte e dobra', 'Dobra'), 'Dobra')
  assert.equal(renamedStageName('Tornearia · 2ª vez', 'Corte e dobra', 'Dobra'), null)
  assert.equal(nextPassageCode(['cut-bend', 'turning'], 'cut-bend'), 'cut-bend#2')
  assert.equal(nextPassageCode(['cut-bend', 'turning', 'cut-bend#2'], 'cut-bend#2'), 'cut-bend#3')
  assert.equal(nextPassageCode(['turning'], 'cut-bend'), 'cut-bend')
  assert.equal(passagesInOrder(['cut-bend', 'turning', 'cut-bend#2', 'cut-bend#3']), true)
  assert.equal(passagesInOrder(['cut-bend#2', 'turning', 'cut-bend']), false, 'the 2ª vez before the 1ª')
  assert.equal(passagesInOrder(['cut-bend', 'cut-bend#3']), false, 'a gap')
  assert.equal(passagesInOrder(['turning#2']), false, 'a passage without its stage')
  assert.equal(passagesInOrder(['cut-bend', 'cut-bend']), false, 'the same passage twice')
})

test('a repeated stage goes from the offer to the OS as a stage of its own, and the OS edit keeps the passages in order', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
  const route = `/offers/${offer.id}/resources`
  const base = { materials: [], laborEntries: [], kind: 'service' }
  const wrong = await fixture.adminRequest(route, 'PUT', { ...base, stages: ['cut-bend#2', 'turning', 'cut-bend'] })
  assert.equal(wrong.status, 400)
  assert.equal(wrong.data.message, passagesOrderMessage)
  assert.equal((await fixture.adminRequest(route, 'PUT', { ...base, stages: ['cut-bend', 'cut-bend#3'] })).status, 400)
  assert.equal((await fixture.adminRequest(route, 'PUT', { ...base, stages: ['nada#2'] })).status, 400)
  const stages = ['cut-bend', 'turning', 'cut-bend#2']
  const saved = await fixture.adminRequest(route, 'PUT', { ...base, stages, stageTimes: { 'cut-bend': 90, turning: 120, 'cut-bend#2': 30 } })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.deepEqual(saved.data.item.resources.stages, stages)
  assert.equal(saved.data.item.resources.stageTimes['cut-bend#2'], 30, 'each passage has its own time')
  const proposal = { key: 'A', title: 'Teste', deadline: '2026-12-20', serviceValue: 600, materials: 0, labor: 600, machine: '2 horas', serviceTime: '2 horas', margin: 0, discount: 0, profit: 0 }
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { proposal, layout: 'classic' })).status, 200)
  const accepted = await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201)
  const order = (await fixture.request('/operations/orders', 'GET', undefined, fixture.admin)).data.items.find((row) => row.code === accepted.data.item.code)
  assert.deepEqual(order.operation.stages.map((stage) => stage.name), ['Corte e dobra', 'Tornearia', 'Corte e dobra · 2ª vez'])
  assert.equal(new Set(order.operation.stages.map((stage) => stage.key)).size, 3, 'pieces and time of each passage apart')
  // The planning reads each passage with its own time.
  assert.deepEqual(orderStages(order).map(({ code, name, plannedMinutes, group }) => [code, name, plannedMinutes, group]), [['cut-bend', 'Corte e dobra', 90, 'Caldeiraria'], ['turning', 'Tornearia', 120, 'Usinagem'], ['cut-bend#2', 'Corte e dobra · 2ª vez', 30, 'Caldeiraria']])
  // Editar OS: the draft reads the passages back by name; a 3ª vez can be added at the end, not before the 2ª.
  const draft = draftFor(order)
  assert.deepEqual(draft.order.resources.stages, stages)
  const url = `/operations/orders/${order.code}`
  const admin = { Authorization: `Bearer ${fixture.adminToken}` }
  const before = await fixture.request(url, 'PUT', { ...draft, order: { ...draft.order, resources: { ...draft.order.resources, stages: ['cut-bend#2', 'cut-bend', 'turning'] } } }, admin)
  assert.equal(before.status, 400)
  assert.equal(before.data.message, passagesOrderMessage)
  const edited = await fixture.request(url, 'PUT', { ...draft, order: { ...draft.order, resources: { ...draft.order.resources, stages: ['cut-bend', 'turning', 'cut-bend#2', 'cut-bend#3'] } }, stageCounts: { ...draft.stageCounts, 'cut-bend#3': 0 } }, admin)
  assert.equal(edited.status, 200, JSON.stringify(edited.data))
  assert.deepEqual(edited.data.item.operation.stages.map((stage) => stage.name), ['Corte e dobra', 'Tornearia', 'Corte e dobra · 2ª vez', 'Corte e dobra · 3ª vez'])
  assert.deepEqual(edited.data.item.operation.stages.slice(0, 3).map((stage) => stage.key), order.operation.stages.map((stage) => stage.key), 'the passages already there keep their pieces')
})
