import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture } from './workflowFixture.js'
import { MENU_GROUPS, MENU_TOP, groupKey, menuOrder, moveItem, ordered, validMenuOrder } from '../server/menuOrder.js'

// Configurações › Menu lateral (2026-12-04): each account keeps its own order of the side menu; Início is not in it.
test('the order of the menu: what is gone leaves, a new screen comes after the one before it, and a move', () => {
  const defaults = menuOrder(null)
  assert.deepEqual(defaults.top, MENU_TOP)
  assert.ok(!defaults.top.includes('Dashboard'), 'Início is always first and is not ordered')
  assert.deepEqual(ordered(['a', 'b', 'c', 'd'], ['c', 'x', 'a', 'c']), ['c', 'd', 'a', 'b'], 'x is gone, c once; b after a and d after c, as in the default')
  assert.deepEqual(ordered(['a', 'b'], null), ['a', 'b'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'a', 'b', true), ['b', 'a', 'c'])
  assert.deepEqual(moveItem(['a', 'b'], 'a', 'z'), ['a', 'b'])
  // An order saved before Almoxarifado (2026-12-18): the rest stays as the person left it and the group comes right after
  // Gestão Operacional, with the two stocks, which leave the places they had.
  const before = menuOrder({ top: ['Ticket', groupKey('finance'), groupKey('operational'), 'Estoque Administrativo', groupKey('cadastros')], groups: { operational: ['Estoque', 'Etapas', 'Máquinas'] } })
  assert.deepEqual(before.top.filter((item) => ['Ticket', groupKey('finance'), groupKey('operational'), groupKey('warehouse'), 'Estoque Administrativo', groupKey('cadastros')].includes(item)), ['Ticket', groupKey('finance'), groupKey('operational'), groupKey('warehouse'), groupKey('cadastros')])
  assert.ok(!before.groups.operational.includes('Estoque') && before.groups.operational.indexOf('Etapas') < before.groups.operational.indexOf('Máquinas'))
  assert.deepEqual(before.groups.warehouse, ['Estoque', 'Separado', 'Estoque Administrativo'])
  for (const wrong of [null, {}, { top: 'Ticket' }, { top: [1] }, { top: [], groups: [] }, { top: [], groups: { finance: 'DRE' } }, { top: ['x'.repeat(81)] }]) assert.equal(validMenuOrder(wrong), null)
})

test('the menu order is saved by account, without changing the order of another one', async (t) => {
  const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123' }
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const login = async (cpf, password) => (await fixture.request('/auth/login', 'POST', { cpf, password })).data.token
  const headers = { Authorization: `Bearer ${await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)}` }
  const route = '/account/menu-order'
  assert.equal((await fixture.request(route)).status, 401)
  assert.deepEqual((await fixture.request(route, 'GET', undefined, headers)).data.order, menuOrder(null))
  // Cadastros on top, Relatórios second, Tesouraria first in its group; a name that does not exist is left out.
  const top = [groupKey('cadastros'), 'Relatórios', 'Tela que não existe', ...MENU_TOP.filter((item) => ![groupKey('cadastros'), 'Relatórios'].includes(item))]
  const finance = moveItem(MENU_GROUPS.finance.pages, 'Tesouraria', 'Contas a Pagar')
  const saved = await fixture.request(route, 'PUT', { top, groups: { finance } }, headers)
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.data.order.top.slice(0, 3), [groupKey('cadastros'), 'Relatórios', groupKey('operational')])
  assert.equal(saved.data.order.top.length, MENU_TOP.length)
  assert.deepEqual(saved.data.order.groups.finance.slice(0, 2), ['Tesouraria', 'Contas a Pagar'])
  assert.deepEqual(saved.data.order.groups.cadastros, MENU_GROUPS.cadastros.pages, 'a group not sent keeps its order')
  assert.deepEqual((await fixture.request(route, 'GET', undefined, headers)).data.order, saved.data.order)
  for (const wrong of [{}, { top: 'Ticket' }, { top: [], groups: [] }]) assert.equal((await fixture.request(route, 'PUT', wrong, headers)).status, 400)
  // Another account has its own order.
  assert.equal((await fixture.request('/admins', 'POST', { name: 'Outro Admin', cpf: '00000000001', email: 'outro@example.invalid', birthDate: '1990-01-01', password: 'teste123' }, headers)).status, 200)
  const other = { Authorization: `Bearer ${await login('00000000001', 'teste123')}` }
  assert.deepEqual((await fixture.request(route, 'GET', undefined, other)).data.order, menuOrder(null))
  // Back to the default order: nothing is kept for the account.
  assert.deepEqual((await fixture.request(route, 'PUT', menuOrder(null), headers)).data.order, menuOrder(null))
  assert.equal(await fixture.mutateStore((store) => (store.adminMenuOrders || []).length), 0)
})
