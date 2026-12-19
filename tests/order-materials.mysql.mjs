import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import mysql from 'mysql2/promise'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { purchaseMaterialRequests } from '../src/offerResources.js'

const options = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD || '' }
const database = `gmac_test_stock_${randomUUID().replaceAll('-', '')}`
assert.match(database, /^gmac_test_stock_[a-f0-9]{32}$/)
const admin = await mysql.createConnection(options)
let pool, fixture
try {
  await admin.query(`CREATE DATABASE \`${database}\``)
  pool = mysql.createPool({ ...options, database, multipleStatements: true })
  const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8')
  await pool.query(schema.slice(schema.indexOf('CREATE TABLE')))
  await pool.execute('INSERT INTO inventory_materials (name, quantity_kg, unit_price) VALUES (?, ?, ?)', ['Inox', 24, 38.4])
  fixture = await createWorkflowFixture({ inventoryPool: pool })
  async function proposed(materials) {
    const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
    assert.equal((await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials, laborEntries: [], stages: ['painting'], kind: 'service' })).status, 200)
    assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste SQL', serviceValue: 960, materials: 960, labor: 0, deadline: offer.deadline } })).status, 200)
    return offer
  }
  async function balance() { const [[row]] = await pool.execute('SELECT quantity_kg FROM inventory_materials WHERE id=1'); return Number(row.quantity_kg) }
  const offer = await proposed([{ id: 'first', inventoryId: 1, name: 'Inox', quantity: 20 }, { id: 'second', inventoryId: 1, name: 'Inox', quantity: 5 }])
  assert.equal(await balance(), 24, 'Saving resources or generating PDFs must not deduct stock')
  const results = await Promise.all([fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST'), fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')])
  assert.deepEqual(results.map((row) => row.status), [201, 201])
  const order = results[0].data.item
  assert.equal(results[1].data.item.code, order.code)
  assert.equal(await balance(), 24, 'Opening an OS takes nothing from the stock')
  const movements = async () => (await pool.execute('SELECT COUNT(*) AS total FROM inventory_movements'))[0][0].total
  assert.equal(await movements(), 0)
  assert.deepEqual(order.resources.materials.map((row) => row.purchaseQuantity), [0, 1])
  assert.equal(purchaseMaterialRequests([], [order])[0].quantity, 1)
  assert.equal((await fixture.request('/orders', 'GET', undefined, fixture.admin)).data.items.length, 1)

  // Another OS with the same material: the 24 kg are for the first one, so everything it needs is a purchase. When the first
  // one is finished, what is in the stock counts again.
  const second = (await fixture.adminRequest(`/offers/${(await proposed([{ id: 'retry', inventoryId: 1, name: 'Inox', quantity: 3 }])).id}/accept`, 'POST')).data.item
  assert.deepEqual([second.resources.materials[0].stockStatus, second.resources.materials[0].purchaseQuantity], ['missing', 3])
  await pool.execute('INSERT INTO order_operations (order_code, data) VALUES (?, ?)', [order.code, JSON.stringify({ status: 'completed' })])
  const third = (await fixture.adminRequest(`/offers/${(await proposed([{ id: 'third', inventoryId: 1, name: 'Inox', quantity: 3 }])).id}/accept`, 'POST')).data.item
  assert.deepEqual([third.resources.materials[0].stockStatus, third.resources.materials[0].purchaseQuantity], ['available', 0])
  assert.deepEqual([await balance(), await movements()], [24, 0])

  // An acceptance sent again returns the same OS, with its materials as they were checked.
  const again = await fixture.adminRequest(`/offers/${third.offerId}/accept`, 'POST')
  assert.deepEqual([again.status, again.data.item.code], [201, third.code])
  assert.equal((await fixture.request('/orders', 'GET', undefined, fixture.admin)).data.items.length, 3)
  console.log('Isolated MySQL stock tests passed: nothing leaves the stock on acceptance, 24/25 kg shortage, concurrent retries and what other OS count on.')
} finally {
  await fixture?.close()
  await pool?.end()
  await admin.query(`DROP DATABASE IF EXISTS \`${database}\``)
  await admin.end()
}
