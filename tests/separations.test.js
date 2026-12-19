import test from 'node:test'
import assert from 'node:assert/strict'
import { createTestDatabase, createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { MENU_GROUPS } from '../server/menuOrder.js'
import { materialCostDeltaCents, orderSeparation, separationLines } from '../server/separationRules.js'
import { deliver, undoPurchaseOnTable } from '../server/separations.js'

// Almoxarifado › Separado (2026-12-18): stock → table of the OS → used in the OS.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }

async function setup(t) {
  const stock = await createTestDatabase('gmac_test_separations')
  const f = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
  t.after(async () => { await f.close(); await stock.drop() })
  const admin = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const raw = (route, method = 'GET', body) => f.request(route, method, body, { Authorization: `Bearer ${admin}` })
  const api = async (...args) => { const response = await raw(...args); assert.ok(response.status < 400, `${args[1] || 'GET'} ${args[0]}: ${response.status} ${JSON.stringify(response.data)}`); return response.data }
  const steel = (await api('/inventory', 'POST', { name: 'Aço 1045', unit: 'kg', quantity: 100, minimum: 92, unitPrice: 10, icon: 'sheet' })).id
  const screws = (await api('/inventory', 'POST', { name: 'Parafuso M8', unit: 'un', quantity: 50, minimum: 0, unitPrice: 2, icon: 'sheet' })).id
  const gloves = (await api('/admin-inventory', 'POST', { name: 'Luva', unit: 'un', quantity: 10, minimum: 0, unitPrice: 7, icon: 'office' })).id
  const person = (await api('/employees', 'POST', { name: 'Marcos Teste', cpf: '11144477735', email: 'marcos@exemplo.com', birthDate: '1990-01-01', type: 'operator', sectorIds: [], identification: '' })).item
  const balance = async (id, route = '/inventory') => { const row = (await api(route)).items.find((item) => item.id === id); return [Number(row.quantity), Number(row.unitPrice)] }
  const open = async (materials, service = 'Eixo') => {
    const offer = (await api('/offers', 'POST', { ...offerDraft, service })).item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials, laborEntries: [], kind: 'service', stages: ['turning'] })
    await api(`/offers/${offer.id}/finish`, 'POST', {})
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offer.deadline, materials: 120, labor: 200, serviceValue: 320, margin: 50, discount: 0, osValue: 480 } })
    return (await api(`/offers/${offer.id}/accept`, 'POST')).item
  }
  const costs = async (code) => (await api(`/payables/order-costs/${code}`)).item
  const see = async (code) => (await api(`/separations/${code}`)).item
  const move = (code, kind, body) => raw(`/separations/${code}/${kind}`, 'POST', body)
  const finish = (code, done = true) => f.mutateStore((store) => { const row = store.orders.find((item) => item.code === code); row.operation = { ...(row.operation || {}), status: done ? 'completed' : 'paused' } })
  return { f, api, raw, steel, screws, gloves, person, balance, open, costs, see, move, finish }
}
const planned = (inventoryId, quantity = 12) => [{ id: 'steel', inventoryId, name: 'Aço 1045', unit: 'kg', quantity, unitPrice: 10, detail: 'Barra 2"' }]
const line = (item, name) => item.lines.find((row) => row.name === name)

test('Separado is a screen of Almoxarifado', () => assert.deepEqual(MENU_GROUPS.warehouse.pages, ['Estoque', 'Separado', 'Estoque Administrativo']))

test('stock, table and use: separate, deliver and give back, with who did it and who received it', async (t) => {
  const { api, steel, person, balance, open, see, move } = await setup(t)
  const { code } = await open(planned(steel))
  assert.deepEqual(await balance(steel), [100, 10], 'nothing leaves the stock by itself')
  const before = line(await see(code), 'Aço 1045')
  assert.deepEqual([before.planned, before.missing, before.table, before.used, before.balance, before.details], [12, 12, 0, 0, 100, ['Barra 2"']])

  const body = { requestId: 'press-1', items: [{ stock: 'factory', materialId: steel, quantity: 10 }] }
  await Promise.all([move(code, 'separate', body), move(code, 'separate', body)])
  assert.deepEqual(await balance(steel), [90, 10], 'the same press sent twice is done once')
  let item = await see(code)
  assert.deepEqual([line(item, 'Aço 1045').missing, line(item, 'Aço 1045').table], [2, 10])
  assert.deepEqual([item.events.length, item.events[0].type, item.events[0].byName], [1, 'separated', 'Gustavo'])
  const history = (await api(`/inventory/${steel}/history`)).history
  const out = history.find((row) => row.type === 'exit')
  assert.deepEqual([Number(out.quantity), out.destination, out.order], [10, 'Separado para a OS', code])

  assert.equal((await move(code, 'deliver', { items: [{ stock: 'factory', materialId: steel, quantity: 8 }] })).status, 400, 'who received it is required')
  assert.equal((await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 11 }] })).status, 409, 'not more than the table has')
  item = (await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 8 }] })).data.item
  assert.deepEqual([line(item, 'Aço 1045').table, line(item, 'Aço 1045').used, line(item, 'Aço 1045').missing, item.events[0].receiverName], [2, 8, 2, 'Marcos Teste'])
  assert.deepEqual(await balance(steel), [90, 10], 'the stock was already without it')

  // From the table it is still missing; what comes back after being delivered was left over; typed wrong, it goes back to the table.
  item = (await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 1, from: 'table' }] })).data.item
  assert.deepEqual([line(item, 'Aço 1045').table, line(item, 'Aço 1045').missing], [1, 3])
  item = (await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 2, from: 'used' }] })).data.item
  assert.deepEqual([line(item, 'Aço 1045').used, line(item, 'Aço 1045').missing], [6, 3])
  item = (await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 1, from: 'used', to: 'table' }] })).data.item
  assert.deepEqual([line(item, 'Aço 1045').used, line(item, 'Aço 1045').table, line(item, 'Aço 1045').missing], [5, 2, 3])
  assert.deepEqual(await balance(steel), [93, 10])
  assert.equal((await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 3, from: 'table' }] })).status, 409)
  assert.equal((await api('/stock-entries?stock=factory')).items.length, 2, 'what comes back is not a purchase')

  assert.equal((await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 94 }] })).status, 409, 'not more than the stock has')
  assert.equal((await move('OS-2000-0001', 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 1 }] })).status, 404)
  assert.equal((await api('/separations')).items.find((row) => row.code === code).lines.length, 1)
})

test('both stocks, materials outside the plan and one press for several, all or nothing', async (t) => {
  const { api, raw, steel, screws, gloves, person, balance, open, see, move } = await setup(t)
  const { code } = await open(planned(steel))
  assert.equal((await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 12 }, { stock: 'admin', materialId: gloves, quantity: 99 }] })).status, 409)
  assert.deepEqual(await balance(steel), [100, 10], 'nothing is separated by halves')
  assert.equal((await move(code, 'separate', { items: [{ stock: 'factory', materialId: screws, quantity: 1.5 }] })).status, 400, 'units are whole')
  const item = (await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 12 }, { stock: 'factory', materialId: screws, quantity: 4 }, { stock: 'admin', materialId: gloves, quantity: 2 }] })).data.item
  assert.deepEqual(item.lines.map((row) => [row.name, row.stock, row.outside, row.table]), [['Aço 1045', 'factory', false, 12], ['Parafuso M8', 'factory', true, 4], ['Luva', 'admin', true, 2]])
  assert.deepEqual(await balance(gloves, '/admin-inventory'), [8, 7])
  const office = (await api(`/admin-inventory/${gloves}/history`)).history.find((row) => row.type === 'exit')
  assert.deepEqual([office.userName, office.notes], ['Gustavo', `Separado · ${code}`])
  // A material on a table stays registered.
  const refused = await raw(`/admin-inventory/${gloves}`, 'DELETE')
  assert.equal(refused.status, 409); assert.match(refused.data.message, new RegExp(`2 un na mesa da ${code}`))
  assert.equal((await raw(`/inventory/${steel}`, 'DELETE')).status, 409)
  await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'admin', materialId: gloves, quantity: 2 }] })
  assert.equal(line(await see(code), 'Luva').used, 2)
})

test('the cost of the OS is what was used, and its value does not change', async (t) => {
  const { steel, screws, person, balance, open, see, costs, move, finish } = await setup(t)
  const { code } = await open(planned(steel))
  const first = await costs(code)
  assert.deepEqual([first.valueCents, first.materialCostCents], [48000, 12000])
  await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 10 }] })
  assert.equal((await costs(code)).materialCostCents, 12000, '10 kg on the table and 2 kg still to separate')
  await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 8 }] })
  await move(code, 'separate', { items: [{ stock: 'factory', materialId: screws, quantity: 5 }] })
  assert.equal((await costs(code)).materialCostCents, 13000, 'what was not planned counts too')
  await finish(code)
  const left = await costs(code)
  assert.equal(left.materialCostCents, 11000, 'finished: nothing is missing any more, and the table counts until it is cleared')
  assert.equal((await see(code)).lines.some((row) => row.missing > 0), false)
  assert.equal((await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 1 }] })).status, 409, 'nothing else is separated for it')
  assert.equal((await move(code, 'leftovers', { action: 'other' })).status, 400)
  const done = (await move(code, 'leftovers', { action: 'return' })).data.item
  assert.ok(done.lines.every((row) => row.table === 0))
  assert.deepEqual([await balance(steel), await balance(screws)], [[92, 10], [50, 2]])
  const real = await costs(code)
  assert.deepEqual([real.materialCostCents, real.valueCents, real.marginCents - first.marginCents], [8000, 48000, 4000], '8 of the 12 kg: the margin grows, the value stays')
  assert.equal((await move(code, 'leftovers', { action: 'return' })).status, 409)

  // Nobody separated anything: the planned cost stays, so forgetting it never shows a margin that does not exist.
  const other = (await open(planned(steel), 'Bucha')).code
  await finish(other)
  assert.equal((await costs(other)).materialCostCents, 12000)
  // Marked as used, what was on the table is part of the cost.
  const third = (await open(planned(steel), 'Pino')).code
  await move(third, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 5 }] })
  await finish(third)
  assert.equal((await move(third, 'leftovers', { action: 'use' })).data.item.events[0].type, 'used')
  assert.equal((await costs(third)).materialCostCents, 5000)
})

test('a purchase made for an OS goes straight to its table, at the price paid, and comes back when the entry is undone', async (t) => {
  const { api, raw, steel, person, balance, open, see, costs, move } = await setup(t)
  const order = await open(planned(steel, 110)), { code } = order, requestId = `${order.offerId}-steel`
  assert.equal(order.resources.materials[0].purchaseQuantity, 10)
  const entry = (receiptId, quantity, totalCents) => ({ finance: 'none', totalCents, freightCents: 0, taxesCents: 0, discountCents: 0, lines: [{ stock: 'factory', materialId: steel, name: 'Aço 1045', quantity, totalCents, materialRequestId: requestId, receiptId }] })
  const bought = (await api('/stock-entries', 'POST', entry('r1', 12, 18000))).item
  assert.deepEqual(await balance(steel), [102, 10.1], '10 of the 12 kg went to the table; (100 × 10 + 2 × 15) / 102')
  let item = await see(code)
  assert.deepEqual([line(item, 'Aço 1045').table, line(item, 'Aço 1045').missing, line(item, 'Aço 1045').toBuy, item.events[0].type], [10, 100, 0, 'purchased'])
  assert.equal((await costs(code)).materialCostCents, 12000 + 10 * 500, 'counted at the price paid (the proposal had R$ 120 of material)')
  const receipt = (await api(`/material-requests/${requestId}/history`)).items.find((row) => row.type === 'received')
  assert.deepEqual([receipt.quantity, receipt.tableQuantity], [12, 10])

  await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 4 }] })
  const refused = await raw(`/stock-entries/${bought.id}/undo`, 'POST', {})
  assert.equal(refused.status, 409); assert.match(refused.data.message, /Separado/)
  assert.deepEqual(await balance(steel), [102, 10.1])
  await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 4, from: 'used', to: 'table' }] })
  await api(`/stock-entries/${bought.id}/undo`, 'POST', {})
  assert.deepEqual(await balance(steel), [100, 10])
  item = await see(code)
  assert.deepEqual([line(item, 'Aço 1045').table, line(item, 'Aço 1045').toBuy], [0, 10])
  assert.equal((await costs(code)).materialCostCents, 12000)
  // The button of the stock (one material) does the same.
  await api(`/inventory/${steel}/movements`, 'POST', { type: 'entry', quantityKg: 10, unitPrice: 15, materialRequestId: requestId, materialReceiptId: 'r2' })
  assert.deepEqual([await balance(steel), line(await see(code), 'Aço 1045').table], [[100, 10], 10])
})

test('undoing the acceptance brings back what is on the table, and waits for what was delivered', async (t) => {
  const { raw, steel, gloves, person, balance, open, move } = await setup(t)
  const { code, offerId } = await open(planned(steel))
  await move(code, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 12 }, { stock: 'admin', materialId: gloves, quantity: 3 }] })
  await move(code, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 1 }] })
  const refused = await raw(`/offers/${offerId}/unaccept`, 'POST', {})
  assert.equal(refused.status, 409); assert.match(refused.data.message, /já entregue/)
  await move(code, 'return', { items: [{ stock: 'factory', materialId: steel, quantity: 1, from: 'used' }] })
  const undone = await raw(`/offers/${offerId}/unaccept`, 'POST', {})
  assert.equal(undone.status, 200, JSON.stringify(undone.data))
  assert.deepEqual([await balance(steel), await balance(gloves, '/admin-inventory')], [[100, 10], [10, 7]])
})

test('an OS opened before keeps what it had taken; a material without link is the one chosen for it', () => {
  const old = { resources: { materials: [{ id: 'a', inventoryId: 1, name: 'Aço', unit: 'kg', quantity: 20, unitPrice: 6, purchaseQuantity: 0, inventoryConsumedQuantity: 20, inventoryConsumedCost: 130 }] } }
  assert.deepEqual([orderSeparation(old, null)[0].missing, orderSeparation(old, null)[0].taken, materialCostDeltaCents(old)], [0, 20, 1000])
  const extra = { id: 'OS-1', events: [{ type: 'separated', stock: 'factory', materialId: 1, name: 'Aço', unit: 'kg', quantity: 2, cost: 20 }] }
  assert.equal(materialCostDeltaCents(old, extra), 3000, 'more of it, separated now')
  const loose = { resources: { materials: [{ id: 'b', inventoryId: null, name: 'Bronze', unit: 'kg', quantity: 3, unitPrice: 5, purchaseQuantity: 3, inventoryConsumedQuantity: 0, inventoryConsumedCost: 0 }] } }
  const chosen = { id: 'OS-2', events: [{ type: 'separated', stock: 'factory', materialId: 9, name: 'Bronze TM23', unit: 'kg', quantity: 3, cost: 30, plannedId: 'b' }] }
  const [row, ...others] = orderSeparation(loose, chosen)
  assert.deepEqual([others.length, row.outside, row.materialId, row.missing, row.table], [0, false, 9, 0, 3])
  assert.equal(separationLines({ events: [] }).size, 0)
})

test('a group made by whoever separates: any material, under a name, for the OS chosen or for none', async (t) => {
  const { f, api, raw, steel, screws, gloves, person, balance, open, costs, see, move, finish } = await setup(t)
  const first = (await open(planned(steel), 'Eixo')).code, second = (await open(planned(steel, 5), 'Suporte')).code
  const body = { name: '  Carga  de quinta ', orders: [first, second], requestId: 'press-g', items: [
    { stock: 'factory', materialId: steel, quantity: 10, orderCode: first }, { stock: 'factory', materialId: steel, quantity: 5, orderCode: second },
    { stock: 'factory', materialId: screws, quantity: 4 }, { stock: 'admin', materialId: gloves, quantity: 2, orderCode: first },
  ] }
  for (const [wrong, status, message] of [[{ ...body, name: ' ' }, 400, /nome do grupo/], [{ ...body, items: [] }, 400, /pelo menos um material/], [{ ...body, orders: ['OS-2026-9999'] }, 404, /não encontrada/],
    [{ ...body, orders: [first] }, 409, new RegExp(`A ${second} não está neste grupo`)], [{ ...body, items: [{ stock: 'factory', materialId: steel, quantity: 60, orderCode: first }, { stock: 'factory', materialId: steel, quantity: 60 }] }, 409, /o Estoque tem 40 kg/]]) {
    const answer = await raw('/separations/groups', 'POST', { ...wrong, requestId: undefined })
    assert.deepEqual([answer.status, message.test(answer.data.message)], [status, true], answer.data.message)
  }
  assert.deepEqual([await balance(steel), (await api('/separations')).items.filter((item) => item.group).length], [[100, 10], 0], 'a refused group leaves nothing behind')

  const answers = await Promise.all([raw('/separations/groups', 'POST', body), raw('/separations/groups', 'POST', body)])
  assert.deepEqual(answers.map((answer) => [answer.status, answer.data.item.code]), [[201, 'SEP-0001'], [201, 'SEP-0001']], 'the same press twice is one group')
  assert.deepEqual([await balance(steel), await balance(screws), await balance(gloves, '/admin-inventory')], [[85, 10], [46, 2], [8, 7]])
  const group = answers[0].data.item
  assert.deepEqual([group.title, group.createdBy, group.orders.map((item) => [item.code, item.title])], ['Carga de quinta', 'Gustavo', [[first, 'EIXO'], [second, 'SUPORTE']]])
  assert.deepEqual(group.lines.map((row) => [row.name, row.orderCode, row.table]).sort(), [['Aço 1045', first, 10], ['Aço 1045', second, 5], ['Luva', first, 2], ['Parafuso M8', null, 4]])

  // Each OS has its part on its own table; what is for no OS is in none of them, nor in their cost.
  const eixo = await see(first), steelLine = line(eixo, 'Aço 1045')
  assert.deepEqual([steelLine.missing, steelLine.table, steelLine.inGroups], [2, 10, [{ name: 'Carga de quinta', table: 10 }]])
  assert.equal(eixo.events[0].groupName, 'Carga de quinta')
  assert.equal(line(eixo, 'Parafuso M8'), undefined)
  assert.deepEqual([line(await see(second), 'Aço 1045').missing, line(await see(second), 'Aço 1045').table], [0, 5])
  const out = (await api(`/inventory/${screws}/history`)).history.find((row) => row.type === 'exit')
  assert.deepEqual([out.destination, out.order], ['Separado no grupo Carga de quinta', null])
  const mine = (await api(`/inventory/${steel}/history`)).history.find((row) => row.order === first)
  assert.deepEqual([mine.destination, mine.notes], ['Separado para a OS', 'Grupo Carga de quinta'])

  // More of the same material, separated in the OS itself: the OS delivers its own part first, and then what is in the group.
  await move(first, 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 2 }] })
  await move(first, 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 5 }] })
  const partOf = async (code) => (await see('SEP-0001')).lines.filter((row) => row.orderCode === code && row.name === 'Aço 1045').map((row) => [row.table, row.used])[0]
  assert.deepEqual([await partOf(first), [line(await see(first), 'Aço 1045').table, line(await see(first), 'Aço 1045').used]], [[7, 3], [7, 5]])
  assert.equal((await move('SEP-0001', 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 8, orderCode: first }] })).status, 409, 'not more than the group has')
  await move('SEP-0001', 'deliver', { employeeId: person.id, items: [{ stock: 'factory', materialId: steel, quantity: 7, orderCode: first }, { stock: 'factory', materialId: screws, quantity: 3 }] })
  assert.deepEqual([await partOf(first), [line(await see(first), 'Aço 1045').table, line(await see(first), 'Aço 1045').used]], [[0, 10], [0, 12]])

  // Back to the stock, from the group: with an OS and without.
  await move('SEP-0001', 'return', { items: [{ stock: 'factory', materialId: screws, quantity: 1 }] })
  await move('SEP-0001', 'return', { items: [{ stock: 'factory', materialId: screws, quantity: 1, from: 'used' }, { stock: 'factory', materialId: steel, quantity: 5, orderCode: second }] })
  assert.deepEqual([await balance(steel), await balance(screws)], [[88, 10], [48, 2]])
  assert.deepEqual((await api(`/inventory/${screws}/history`)).history.filter((row) => row.type === 'entry').map((row) => [row.destination, row.notes]), [['Devolução do grupo de separação', 'Grupo Carga de quinta'], ['Devolução do grupo de separação', 'Grupo Carga de quinta']])
  assert.equal(line(await see(second), 'Aço 1045').missing, 5, 'it is missing again')
  assert.equal((await see('SEP-0001')).events.length, 10)

  // The cost of the OS counts what came through the group: 12 kg of steel (as planned) and the two gloves (14).
  const item = await costs(first)
  assert.deepEqual([item.materialCostCents, item.materialEstimatedCents], [13400, 12000])

  // Name and OS changed: an OS with material in the group stays in it; one finished does not come in.
  const refused = await raw('/separations/groups/SEP-0001', 'PUT', { name: 'Carga de sexta', orders: [second] })
  assert.deepEqual([refused.status, /Devolva o material antes de retirar a OS/.test(refused.data.message)], [409, true])
  const changed = (await api('/separations/groups/SEP-0001', 'PUT', { name: 'Carga de sexta', orders: [first] })).item
  assert.deepEqual([changed.title, changed.orders.map((row) => row.code)], ['Carga de sexta', [first]])
  await finish(second)
  assert.deepEqual((await api('/separations/options')).orders.map((row) => row.code), [first])
  assert.equal((await raw('/separations/groups/SEP-0001', 'PUT', { name: 'Carga de sexta', orders: [first, second] })).status, 409)
  assert.equal((await raw('/separations/groups', 'POST', { ...body, requestId: 'outro' })).status, 409)

  // The OS finished with something on its table: the answer given there is worth for the group too.
  await finish(first)
  assert.equal((await move('SEP-0001', 'separate', { items: [{ stock: 'factory', materialId: steel, quantity: 1, orderCode: first }] })).status, 409)
  await move(first, 'leftovers', { action: 'return' })
  assert.deepEqual([await balance(gloves, '/admin-inventory'), (await see('SEP-0001')).lines.map((row) => [row.name, row.table, row.used])], [[10, 7], [['Aço 1045', 0, 10], ['Parafuso M8', 0, 2]]])
  assert.equal((await raw('/separations/SEP-0001/leftovers', 'POST', { action: 'use' })).status, 404)

  // A group without OS, and a material that cannot leave the stock list while it is in one.
  const loose = (await api('/separations/groups', 'POST', { name: 'Manutenção da prensa', items: [{ stock: 'factory', materialId: screws, quantity: 6 }] })).item
  assert.deepEqual([loose.code, loose.orders, loose.lines[0].table], ['SEP-0002', [], 6])
  const kept = await raw(`/inventory/${screws}`, 'DELETE')
  assert.deepEqual([kept.status, /6 un separado no grupo Manutenção da prensa/.test(kept.data.message)], [409, true], kept.data.message)
  assert.deepEqual((await f.request('/separations/groups', 'POST', {})).status, 401)
})

test('undoing the acceptance with material of the OS in a group', async (t) => {
  const { api, raw, steel, balance, open, see } = await setup(t)
  const order = await open(planned(steel))
  await api('/separations/groups', 'POST', { name: 'Kit', orders: [order.code], items: [{ stock: 'factory', materialId: steel, quantity: 6, orderCode: order.code }] })
  const undone = await raw(`/offers/${order.offerId}/unaccept`, 'POST', {})
  assert.equal(undone.status < 300, true, JSON.stringify(undone.data))
  assert.deepEqual(await balance(steel), [100, 10])
  const group = await see('SEP-0001')
  assert.deepEqual([group.orders, group.lines, group.events.length], [[], [], 2], 'the group stays, without the OS')
  assert.equal((await api('/separations')).items.length, 1)
})

test('the entry of a purchase is not undone with what a group has of the same material', () => {
  const steel = { stock: 'factory', materialId: 1, name: 'Aço', unit: 'kg' }
  const store = { separations: [{ id: 'OS-2026-0001', events: [{ ...steel, type: 'purchased', receiptId: 'r1', quantity: 5, cost: 50 }, { ...steel, type: 'separated', groupId: 'SEP-0001', quantity: 5, cost: 60 }] }] }
  deliver(store, { code: 'OS-2026-0001', stock: 'factory', materialId: 1, quantity: 5 })
  assert.throws(() => undoPurchaseOnTable(store, 'OS-2026-0001', 'r1'), /já saiu da mesa/)
  assert.deepEqual(store.separations[0].events.at(-1).cost, 50, 'the purchase itself was delivered, at its own price')
})
