import assert from 'node:assert/strict'
import test from 'node:test'
import { checkOrderMaterials, coverOrderIncrease, orderMaterialPlan } from '../server/orderMaterials.js'
import { materialCostDeltaCents } from '../server/separationRules.js'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Since 2026-12-18 nothing leaves the stock by itself: the OS only learns what the stock covers and what is left to buy.
test('opening an OS aggregates repeated rows, keeps partial shortages and takes nothing from the stock', async () => {
  const materials = [{ inventoryId: 1, name: 'Inox', quantity: 20 }, { name: 'Inox', quantity: 5 }, { inventoryId: 2, name: 'Inox', quantity: .3 }, { name: 'Titanio', quantity: 2 }]
  const inventory = [{ id: 1, name: 'Inox', quantity: 24, unitPrice: 38.4 }, { id: 2, name: 'Inox', quantity: .3, unitPrice: 10 }]
  const plan = orderMaterialPlan(materials, inventory)
  assert.deepEqual(plan.map((row) => [row.inventoryId, row.quantity, row.coveredQuantity, row.purchaseQuantity]), [[1, 25, 24, 1], [2, .3, .3, 0], [null, 2, 0, 2]])
  const writes = []
  const connection = { async execute(sql, args) { if (sql.startsWith('SELECT')) return [inventory]; writes.push({ sql, args }); return [{}] } }
  const order = { code: 'OS-TEST', resources: { materials } }
  await checkOrderMaterials(connection, order)
  assert.deepEqual(order.resources.materials.map((row) => row.purchaseQuantity), [0, 1, 0, 2])
  assert.deepEqual(order.resources.materials.map((row) => row.stockStatus), ['available', 'partial', 'available', 'unknown'])
  assert.deepEqual(order.resources.materials.map((row) => row.inventoryConsumedQuantity), [0, 0, 0, 0])
  assert.deepEqual(order.resources.materials.map((row) => [row.pricedQuantity, row.pricedCost]), [[20, 768], [4, 153.6], [.3, 3], [0, 0]], 'the price of the stock at the opening')
  assert.deepEqual(writes, [], 'no exit and no new balance')
})

test('invalid quantities are refused', () => {
  for (const quantity of [NaN, Infinity, 0, -1]) assert.throws(() => orderMaterialPlan([{ name: 'Inox', quantity }], []), { status: 400 })
})

test('an increase is covered by the stock without leaving it, discounting what the OS already counts on', async () => {
  const stock = { id: 1, quantity_kg: 12, unit_price: 10 }, statements = []
  const connection = { async execute(sql) { statements.push(sql); return [[stock]] } }
  const line = (id, fields) => ({ id, inventoryId: 1, name: 'Cobre', unitPrice: 8, stockAvailable: 12, inventoryConsumedQuantity: 0, inventoryConsumedCost: 0, ...fields })
  // 10 kg covered by the 12 of the stock; raised to 15, the stock has 2 left for it: 3 to buy.
  const before = [line('a', { quantity: 10, purchaseQuantity: 0, pricedQuantity: 10, pricedCost: 100 })]
  const order = { code: 'OS-1', resources: { materials: [{ ...before[0], quantity: 15, purchaseQuantity: 5 }] } }
  await coverOrderIncrease(connection, order, before)
  const [saved] = order.resources.materials
  assert.deepEqual([saved.purchaseQuantity, saved.stockStatus, saved.groupPurchaseQuantity, saved.pricedQuantity, saved.pricedCost], [3, 'partial', 3, 12, 120])
  assert.equal(materialCostDeltaCents(order), 2400, '12 kg at R$ 10 instead of R$ 8')
  assert.ok(statements.every((sql) => sql.startsWith('SELECT')))
  // Lowered to 6: what is not needed any more leaves the cost, in proportion.
  const raised = structuredClone(order.resources.materials)
  Object.assign(saved, { quantity: 6, purchaseQuantity: 0 })
  await coverOrderIncrease(connection, order, raised)
  assert.deepEqual([saved.pricedQuantity, saved.pricedCost, saved.purchaseQuantity], [6, 60, 0])
})

test('an OS that had its material taken by itself (until 2026-12-18) keeps it when the quantity grows', async () => {
  const before = [{ id: 'a', inventoryId: 1, name: 'Inox', quantity: 5, unitPrice: 8, purchaseQuantity: 0, stockAvailable: 5, inventoryConsumedQuantity: 5, inventoryConsumedCost: 45 }]
  const order = { code: 'OS-1', inventoryConsumption: { materials: [{ inventoryId: 1, quantity: 5, consumedQuantity: 5, purchaseQuantity: 0 }] }, resources: { materials: [{ ...before[0], quantity: 8, purchaseQuantity: 3 }] } }
  await coverOrderIncrease({ async execute(sql) { assert.ok(sql.startsWith('SELECT')); return [[{ id: 1, quantity_kg: 2, unit_price: 10 }]] } }, order, before)
  const [saved] = order.resources.materials
  assert.deepEqual([saved.inventoryConsumedQuantity, saved.purchaseQuantity, saved.pricedQuantity, saved.pricedCost], [5, 1, 7, 65])
  assert.deepEqual(order.inventoryConsumption.materials, [{ inventoryId: 1, quantity: 8, consumedQuantity: 5, purchaseQuantity: 1 }])
})

test('without the stock database the OS opens with what the offer had checked', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ inventoryId: 1, name: 'Inox', quantity: 1 }], laborEntries: [], stages: ['painting'], kind: 'service' })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', serviceValue: 100, deadline: offer.deadline } })
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).status, 201)
  const [order] = (await fixture.request('/orders', 'GET', undefined, fixture.admin)).data.items
  assert.deepEqual([order.resources.materials[0].inventoryConsumedQuantity, order.resources.materials[0].quantity], [0, 1])
})
