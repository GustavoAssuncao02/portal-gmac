import test from 'node:test'
import assert from 'node:assert/strict'
import { createTestDatabase, createWorkflowFixture } from './workflowFixture.js'

// Categorias do estoque (2026-12-05): each stock has its own list, created, renamed and deleted on its screen; the
// entry by the supplier's note asks the category of a new material and may reclassify one of the stock.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }

async function setup(t) {
  const stock = await createTestDatabase('gmac_test_stock_categories')
  const f = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
  t.after(async () => { await f.close(); await stock.drop() })
  const login = async (cpf, password) => (await f.request('/auth/login', 'POST', { cpf, password })).data.token
  const admin = await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  const call = (token) => (route, method = 'GET', body) => f.request(route, method, body, { Authorization: `Bearer ${token}` })
  return { f, raw: call(admin), call, login }
}

test('each stock starts with its own list; categories are created, renamed and deleted, moving their materials', async (t) => {
  const { f, raw, call, login } = await setup(t)
  const factory = (await raw('/stock-categories/factory')).data
  assert.deepEqual(factory.items.slice(0, 3).map((item) => [item.key, item.label, item.icon, item.count]), [['sheet', 'Chapas', 'Layers', 0], ['bar', 'Barras', 'Minus', 0], ['tube', 'Tubos', 'Cylinder', 0]])
  assert.ok(factory.icons.includes('Spline') && factory.icons.includes('Layers'))
  assert.equal((await raw('/stock-categories/admin')).data.items[0].label, 'Material de expediente')
  assert.equal((await raw('/stock-categories/other')).status, 404)

  // Created with name and icon; never twice with the same name, never with an icon out of the gallery.
  const created = await raw('/stock-categories/factory', 'POST', { label: '  Conexões ', icon: 'Spline' })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const key = created.data.item.key
  assert.deepEqual([created.data.item.label, created.data.items.at(-1).key], ['Conexões', key])
  assert.equal((await raw('/stock-categories/factory', 'POST', { label: 'conexões', icon: 'Plug' })).status, 409)
  assert.equal((await raw('/stock-categories/factory', 'POST', { label: 'Válvulas', icon: 'NoSuchIcon' })).status, 400)
  assert.equal((await raw('/stock-categories/factory', 'POST', { label: ' ', icon: 'Plug' })).status, 400)
  assert.ok(!(await raw('/stock-categories/admin')).data.items.some((item) => item.key === key), 'the other stock keeps its own list')

  // A material of the new category; the stock accepts it, as any other one.
  const material = (await raw('/inventory', 'POST', { name: 'Luva rosca 1/2', unit: 'un', quantity: 5, minimum: 1, unitPrice: 4, icon: key })).data
  assert.equal((await raw('/inventory')).data.items.find((row) => row.id === material.id).icon, key)
  assert.equal((await raw('/inventory', 'POST', { name: 'Outro', unit: 'un', quantity: 1, minimum: 0, unitPrice: 1, icon: 'unknown' })).status, 400)

  // Renamed and with another icon.
  const renamed = await raw(`/stock-categories/factory/${key}`, 'PUT', { label: 'Conexões e registros', icon: 'Plug' })
  assert.deepEqual([renamed.status, renamed.data.item.label, renamed.data.items.find((item) => item.key === key).count], [200, 'Conexões e registros', 1])
  assert.equal((await raw(`/stock-categories/factory/${key}`, 'PUT', { label: 'Chapas', icon: 'Plug' })).status, 409)

  // Deleting one with materials asks where they go; an empty one leaves at once.
  assert.equal((await raw(`/stock-categories/factory/${key}`, 'DELETE', {})).status, 400)
  assert.equal((await raw(`/stock-categories/factory/${key}`, 'DELETE', { moveTo: key })).status, 400)
  const removed = await raw(`/stock-categories/factory/${key}`, 'DELETE', { moveTo: 'tube' })
  assert.deepEqual([removed.status, removed.data.moved, removed.data.items.some((item) => item.key === key)], [200, 1, false])
  assert.equal((await raw('/inventory')).data.items.find((row) => row.id === material.id).icon, 'tube')
  assert.equal((await raw('/stock-categories/factory/chain', 'DELETE', {})).status, 200)

  // The last category of a stock stays.
  const admins = (await raw('/stock-categories/admin')).data.items
  for (const item of admins.slice(1)) assert.equal((await raw(`/stock-categories/admin/${item.key}`, 'DELETE', {})).status, 200)
  assert.equal((await raw(`/stock-categories/admin/${admins[0].key}`, 'DELETE', {})).status, 409)

  // Administrative employees manage them too; operators never.
  await raw('/employees', 'POST', { name: 'Jessica Teste', cpf: '98765432100', email: 'jessica@exemplo.com', birthDate: '1990-01-01', type: 'administrative', password: 'senha-forte-1', sectorIds: [], identification: '' })
  const staff = call(await login('98765432100', 'senha-forte-1'))
  assert.equal((await staff('/stock-categories/factory', 'POST', { label: 'Válvulas', icon: 'Gauge' })).status, 201)
  assert.equal((await f.request('/stock-categories/factory', 'GET', undefined, { Authorization: `Bearer ${f.operatorToken}` })).status, 401)
})

test('the entry asks the category of a new material and reclassifies one of the stock', async (t) => {
  const { raw } = await setup(t)
  const steel = (await raw('/classifications', 'POST', { name: 'Matéria-prima teste' })).data.item
  const options = (await raw('/stock-entries/options')).data
  assert.equal(options.categories.factory[0].key, 'sheet')
  assert.equal(options.categories.admin[0].key, 'office')
  assert.ok(options.categoryIcons.includes('Spline'))
  const fitting = (await raw('/stock-categories/factory', 'POST', { label: 'Conexões', icon: 'Spline' })).data.item.key
  const plate = (await raw('/inventory', 'POST', { name: 'Chapa 3mm', unit: 'kg', quantity: 10, minimum: 1, unitPrice: 9, icon: 'sheet' })).data.id
  const entry = (lines) => ({ finance: 'none', documentNumber: '77', issueDate: '2026-12-05', totalCents: 0, lines })
  const fresh = { stock: 'factory', name: 'Cotovelo 90 1/2', unit: 'un', quantity: 4, totalCents: 2000, classificationId: steel.id }

  const missing = await raw('/stock-entries', 'POST', entry([fresh]))
  assert.deepEqual([missing.status, missing.data.message], [400, 'Escolha a categoria de Cotovelo 90 1/2.'])
  assert.equal((await raw('/stock-entries', 'POST', entry([{ ...fresh, icon: 'office' }]))).status, 400, 'a category of the other stock is refused')

  const saved = await raw('/stock-entries', 'POST', entry([{ ...fresh, icon: fitting }, { stock: 'factory', materialId: plate, name: 'Chapa 3mm', quantity: 1, totalCents: 900, icon: 'bar' }, { stock: 'factory', materialId: plate, name: 'Chapa 3mm', quantity: 1, totalCents: 900 }]))
  assert.equal(saved.status, 201, JSON.stringify(saved.data))
  const items = (await raw('/inventory')).data.items
  assert.equal(items.find((row) => row.name === 'Cotovelo 90 1/2').icon, fitting)
  assert.equal(items.find((row) => row.id === plate).icon, 'bar', 'another category chosen in the entry reclassifies the material')
})
