import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'
import { defaultStageLayout, stageCodeOf } from '../server/serviceStages.js'

// Every offer has its client registered, and so does every OS (2026-12-23, server/offerClients.js). Fictitious data only.
const day = (offset) => new Date(Date.parse(`${todayBahia()}T12:00:00Z`) + offset * 864e5).toISOString().slice(0, 10)
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const setup = async () => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  const api = async (path, method, body, status = 200) => { const result = await fixture.adminRequest(path, method, body); assert.equal(result.status, status, JSON.stringify(result.data)); return result.data }
  const clients = async () => (await api('/clients')).items
  const draft = { ...offerDraft, deadline: day(20), company: 'Oficina Nova Ltda.', cnpj: '11.444.777/0001-61' }
  return { fixture, api, clients, draft }
}
// What the screen "Editar OS" sends.
const bodyOf = (order, fields) => {
  const stages = order.operation.stages.map((stage) => stageCodeOf(stage) || stage.name)
  return { order: { ...structuredClone(order), attachmentIds: [], resources: { materials: [], laborEntries: [], ...order.resources, stages, stageLayout: order.resources?.stageLayout || defaultStageLayout(), kind: 'service', manufacturedFrom: null, tempering: null, urgency: null, strictProcess: false, paintColor: '', serviceDescription: '' }, ...fields }, stageCounts: Object.fromEntries(order.operation.stages.map((stage, index) => [stages[index], Number(order.operation.stageCounts[stage.key] || 0)])), expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: { status: order.operation.status, stages: order.operation.stages, stageCounts: order.operation.stageCounts, activeSessionIds: [] } }
}
const accepted = async ({ api }, offer, status = 201) => {
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
  await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: day(20), serviceValue: 5000 } })
  return (await api(`/offers/${offer.id}/accept`, 'POST', undefined, status)).item
}

test('an offer of a client that is not registered registers it, with its requester and buyer, only once', async (t) => {
  const context = await setup(), { fixture, api, clients, draft } = context
  t.after(() => fixture.close())
  const before = (await clients()).length
  const first = await api('/offers', 'POST', { ...draft, requester: 'Maria', buyer: 'Carla' }, 201)
  assert.deepEqual([first.clientCreated, first.requesterCreated, first.buyerCreated], [true, true, true])
  const [client] = (await clients()).filter((row) => row.document === '11444777000161')
  assert.deepEqual([client.name, client.documentType, client.preRegistered], ['Oficina Nova Ltda.', 'cnpj', undefined])
  assert.equal((await api('/requesters')).items.find((row) => row.id === first.item.requesterId).clientId, String(client.id))
  // The same document, written another way and with another name: the registered client, unchanged.
  const second = await api('/offers', 'POST', { ...draft, cnpj: '11444777000161', company: 'Oficina Nova' }, 201)
  assert.deepEqual([second.clientCreated, (await clients()).length], [false, before + 1])
  // A person, by the CPF.
  assert.equal((await api('/offers', 'POST', { ...draft, cnpj: '529.982.247-25', company: 'João Pereira' }, 201)).clientCreated, true)
  assert.equal((await clients()).find((row) => row.document === '52998224725').documentType, 'cpf')
  // Two at the same time: one registration.
  const both = await Promise.all([1, 2].map(() => api('/offers', 'POST', { ...draft, cnpj: '22.333.444/0001-81', company: 'Dupla' }, 201)))
  assert.equal((await clients()).filter((row) => row.document === '22333444000181').length, 1)
  assert.equal(both.length, 2)
})

test('an offer refused by its data registers nobody', async (t) => {
  const { fixture, api, clients, draft } = await setup()
  t.after(() => fixture.close())
  const before = (await clients()).length
  await api('/offers', 'POST', { ...draft, service: '' }, 400)
  await api('/offers', 'POST', { ...draft, requesters: ['A', 'B', 'C', 'D', 'E', 'F'] }, 400)
  await api('/offers', 'POST', { ...draft, cnpj: '123' }, 400)
  assert.equal((await clients()).length, before)
})

test('another client in the offer or in the OS is registered too, and so is the one of an older offer when it becomes an OS', async (t) => {
  const context = await setup(), { fixture, api, clients, draft } = context
  t.after(() => fixture.close())
  const has = async (document) => (await clients()).some((row) => row.document === document)
  const { item: offer } = await api('/offers', 'POST', draft, 201)
  await api(`/offers/${offer.id}`, 'PUT', { ...draft, cnpj: '22.333.444/0001-81', company: 'Segunda Ltda.', requestedAt: day(0), title: 'Teste' })
  assert.equal(await has('22333444000181'), true)
  // As an offer from before this rule: its client is not in the registry when it is accepted.
  const second = (await clients()).find((row) => row.document === '22333444000181')
  await api(`/clients/${second.id}`, 'DELETE')
  const order = await accepted(context, offer)
  assert.equal(await has('22333444000181'), true, 'an OS always has its client')
  const current = (await api('/operations/orders')).items.find((row) => row.code === order.code)
  await api(`/operations/orders/${order.code}`, 'PUT', bodyOf(current, { cnpj: '529.982.247-25', company: 'João Pereira', proposal: { materials: 0, labor: 0, margin: 0, discount: 0, ...current.proposal } }))
  assert.equal(await has('52998224725'), true)
  // An offer that cannot be edited any more registers nobody.
  await api(`/offers/${offer.id}`, 'PUT', { ...draft, cnpj: '33.444.555/0001-81', company: 'Terceira', requestedAt: day(0), title: 'Teste' }, 409)
  assert.equal(await has('33444555000181'), false)
})
