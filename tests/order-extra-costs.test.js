import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Ver OS › Adicionar custo (2026-12-03): a title and a value that lower the real margin. No account payable is created.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }

test('additional costs of an OS: added, corrected and removed, in the margin and in the history', async (t) => {
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const token = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const request = (route, method = 'GET', body) => f.request(route, method, body, { Authorization: `Bearer ${token}` })
  const offer = (await request('/offers', 'POST', offerDraft)).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offer.deadline, materials: 100, labor: 200, serviceValue: 300, margin: 50, discount: 0, osValue: 450 } })
  const accepted = await request(`/offers/${offer.id}/accept`, 'POST')
  assert.ok(accepted.status < 300, JSON.stringify(accepted.data))
  const order = accepted.data.item, route = `/orders/${order.code}/extra-costs`
  const costs = async () => (await request(`/payables/order-costs/${order.code}`)).data.item
  const before = await costs()

  assert.equal((await f.request(route, 'POST', { title: 'Frete', value: '10' })).status, 401)
  assert.equal((await request(route, 'POST', { title: ' ', value: '10' })).status, 400)
  for (const value of ['', '0', '-5', 'abc']) assert.equal((await request(route, 'POST', { title: 'Frete', value })).status, 400, value)
  assert.equal((await request('/orders/OS-0/extra-costs', 'POST', { title: 'Frete', value: '10' })).status, 404)

  const created = await request(route, 'POST', { title: ' Frete da peça ', value: '40.50' })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const [cost] = created.data.item.extraCosts
  assert.deepEqual([cost.title, cost.valueCents, cost.by], ['Frete da peça', 4050, 'Gustavo'])
  let now = await costs()
  assert.deepEqual([now.valueCents, before.marginCents - now.marginCents, now.costCents - before.costCents], [before.valueCents, 4050, 4050])
  assert.deepEqual((await request('/payables')).data.items, [], 'nothing goes to Contas a Pagar')

  assert.equal((await request(`${route}/${cost.id}`, 'PUT', { title: 'Frete', value: '60' })).status, 200)
  now = await costs()
  assert.equal(before.marginCents - now.marginCents, 6000)
  assert.equal((await request(`${route}/nada`, 'PUT', { title: 'Frete', value: '60' })).status, 404)
  assert.equal((await request(`${route}/${cost.id}`, 'DELETE')).status, 200)
  assert.equal((await costs()).marginCents, before.marginCents)
  assert.equal((await request(`${route}/${cost.id}`, 'DELETE')).status, 404)
  const saved = (await (await f.serverModule('offers.js')).readStore()).orders.find((item) => item.code === order.code)
  assert.deepEqual((saved.auditEvents || []).filter((event) => event.type.startsWith('extra_cost')).map((event) => event.type), ['extra_cost_added', 'extra_cost_edited', 'extra_cost_removed'])
})
