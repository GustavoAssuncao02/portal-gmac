import test from 'node:test'
import assert from 'node:assert/strict'
import { pauseRows, reasonNames } from '../server/pauseUsage.js'
import { createWorkflowFixture } from './workflowFixture.js'

// Cadastros › Razões de pausas and Funcionários, the "i" (2026-12-22): every pause, who made it, when, where, and when the
// same person went back to the OS. Fictitious data only.
const at = (minutes) => new Date(Date.UTC(2026, 11, 1, 11, 0) + minutes * 60000).toISOString()
const event = (id, type, minutes, fields = {}) => ({ id, type, at: at(minutes), orderCode: 'OS-2026-0001', employeeId: 'ana', employeeName: 'ANA TESTE', sessionId: 's1', machineName: 'TORNO 1', ...fields })
const orders = [{ code: 'OS-2026-0001', title: 'Eixo de transmissão', service: 'EIXO', company: 'CLIENTE A' }, { code: 'OS-2026-0002', service: 'FLANGE', company: 'CLIENTE B' }]

test('each pause tells the stage, the return of the same person to the OS and how long it stood still', () => {
  const events = [
    event('start', 'started', 0, { workStageKey: 'cut', workStageName: 'Corte' }),
    event('change', 'stage_changed', 20, { workStageKey: 'weld', workStageName: 'Solda' }),
    event('p1', 'paused', 30, { reason: 'Descanso', durationMs: 1800000 }),
    // Another person resuming the same OS does not end the pause of Ana.
    event('bruno', 'resumed', 40, { employeeId: 'bruno', employeeName: 'BRUNO TESTE', sessionId: 's2', workStageName: 'Pintura' }),
    event('back', 'resumed', 105, { sessionId: 's3', workStageName: 'Solda' }),
    event('p2', 'paused', 130, { sessionId: 's3', reason: 'Horário de almoço', laborServiceName: 'AJUSTE', machineName: null }),
    event('other', 'paused', 140, { orderCode: 'OS-2026-0002', employeeId: 'bruno', employeeName: 'BRUNO TESTE', sessionId: 's9', reason: 'Descanso' }),
  ]
  const rows = pauseRows(events, orders, (item) => item.reason === 'Descanso' || item.employeeId === 'ana')
  assert.deepEqual(rows.map((row) => row.id), ['other', 'p2', 'p1'], 'newest first')
  const [other, lunch, rest] = rows
  assert.deepEqual([rest.stage, rest.resource, rest.title, rest.company, rest.resumedAt, rest.pausedMs, rest.workedMs], ['Solda', 'TORNO 1', 'Eixo de transmissão', 'CLIENTE A', at(105), 75 * 60000, 1800000])
  assert.deepEqual([lunch.stage, lunch.resource, lunch.resumedAt, lunch.pausedMs], ['Solda', 'AJUSTE', null, null], 'not resumed yet')
  assert.deepEqual([other.title, other.stage, other.employeeName], ['FLANGE', '', 'BRUNO TESTE'], 'an OS without a title of its own shows its piece; a session without a start recorded has no stage')
  assert.deepEqual(pauseRows(events, orders, (item) => item.employeeId === 'nobody'), [])
})

test('a reason also has the pauses recorded under the names it had, unless another reason took the name', () => {
  const store = {
    pauseReasons: [{ id: 'r1', name: 'Pausa para descanso' }, { id: 'r2', name: 'Almoço' }],
    registryEvents: [
      { registry: 'pauseReasons', recordId: 'r1', type: 'created', changes: [{ field: 'name', before: '', after: 'Descanso' }] },
      { registry: 'pauseReasons', recordId: 'r1', type: 'edited', changes: [{ field: 'name', before: 'Descanso', after: 'Pausa para descanso' }] },
      { registry: 'pauseReasons', recordId: 'r2', type: 'edited', changes: [{ field: 'name', before: 'Horário de almoço', after: 'Almoço' }] },
      { registry: 'pauseReasons', recordId: 'r1', type: 'edited', changes: [{ field: 'name', before: 'Pausa para descanso', after: 'almoco' }, { field: 'name', before: 'almoco', after: 'Pausa para descanso' }] },
    ],
  }
  assert.deepEqual(reasonNames(store, store.pauseReasons[0]), ['Pausa para descanso', 'Descanso'], '"almoco" is the name of another reason today')
  assert.deepEqual(reasonNames(store, store.pauseReasons[1]), ['Almoço', 'Horário de almoço'])
  assert.deepEqual(reasonNames({}, { id: 'x', name: 'Descanso' }), ['Descanso'])
})

test('the "i" of a reason and of an employee lists the pauses; the changes of an employee are recorded without secrets', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' } })
  t.after(() => fixture.close())
  // Signed in as a named administrator, so the history says who made each change.
  const token = (await fixture.request('/auth/login', 'POST', { cpf: '12345678901', password: 'teste123' })).data.token
  const admin = { Authorization: `Bearer ${token}` }
  const request = (route, method, body) => fixture.request(route, method, body, admin)
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
  const history = async (id) => ok(await request(`/registry-history/employees/${id}`)).items

  const ana = ok(await request('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', email: 'ana@example.invalid', type: 'operator', accessCode: '4821' })).item
  const [created] = await history(ana.id)
  assert.equal(created.type, 'created')
  assert.deepEqual(Object.fromEntries(created.changes.map((change) => [change.field, change.after])), { name: 'Ana Teste', cpf: '00000000001', email: 'ana@example.invalid', employeeType: 'Operador', resources: 'Todas as máquinas e serviços', active: 'Ativo' })
  assert.ok(!JSON.stringify(created).includes('4821'), 'the access code never goes into the history')

  ok(await request(`/employees/${ana.id}`, 'PUT', { name: 'Ana Teste Silva', cpf: '00000000001', email: 'ana@example.invalid', type: 'operator', accessCode: '7310' }))
  ok(await request(`/employees/${ana.id}/active`, 'PATCH', { active: false }))
  const [deactivated, edited] = await history(ana.id)
  assert.deepEqual(edited.changes.map((change) => [change.field, change.before, change.after]), [['name', 'Ana Teste', 'Ana Teste Silva'], ['accessCode', '', '']])
  assert.ok(!JSON.stringify(edited).includes('7310'))
  assert.deepEqual(deactivated.changes.map((change) => [change.field, change.before, change.after]), [['active', 'Ativo', 'Desativado']])
  assert.deepEqual([created, edited, deactivated].map((item) => item.userName), ['Gustavo', 'Gustavo', 'Gustavo'], 'who made the change')
  // Saving without changing anything records nothing.
  ok(await request(`/employees/${ana.id}`, 'PUT', { name: 'Ana Teste Silva', cpf: '00000000001', email: 'ana@example.invalid', type: 'operator' }))
  assert.equal((await history(ana.id)).length, 3)

  const bruno = ok(await request('/employees', 'POST', { name: 'Bruno Teste', cpf: '00000000002', type: 'operator' })).item
  const reasons = ok(await request('/pause-reasons')).items
  const rest = reasons.find((item) => item.name === 'Descanso')
  await fixture.mutateStore((store) => {
    const base = Date.UTC(2026, 11, 1, 11, 0)
    const item = (id, type, minutes, who, fields = {}) => ({ id, type, at: new Date(base + minutes * 60000).toISOString(), employeeId: who.id, employeeName: who.name, sessionId: `${who.id}-${minutes}`, machineName: 'TORNO 1', ...fields })
    store.orders = [{ code: 'OS-2026-0101', title: 'Eixo de transmissão', service: 'EIXO', company: 'CLIENTE A', quantity: 2, operationEvents: [
      item('a1', 'started', 0, ana, { sessionId: 'sa', workStageName: 'Corte' }),
      item('a2', 'paused', 30, ana, { sessionId: 'sa', reason: 'Descanso' }),
      item('a3', 'resumed', 45, ana, { workStageName: 'Corte' }),
      item('b1', 'paused', 60, bruno, { reason: 'Descanso' }),
      item('a4', 'paused', 90, ana, { reason: 'Horário de almoço' }),
    ] }]
  })
  // Renamed afterwards: the pauses recorded with the old name stay with the reason.
  ok(await request(`/pause-reasons/${rest.id}`, 'PUT', { name: 'Pausa para descanso' }))
  const usage = ok(await request(`/pause-reasons/${rest.id}/usage`))
  assert.deepEqual(usage.names, ['Pausa para descanso', 'Descanso'])
  assert.deepEqual(usage.items.map((row) => [row.id, row.employeeName, row.orderCode, row.title, row.stage, row.pausedMs]), [['b1', 'Bruno Teste', 'OS-2026-0101', 'Eixo de transmissão', '', null], ['a2', 'Ana Teste', 'OS-2026-0101', 'Eixo de transmissão', 'Corte', 15 * 60000]])
  const pauses = ok(await request(`/employees/${ana.id}/pauses`)).items
  assert.deepEqual(pauses.map((row) => [row.id, row.reason]), [['a4', 'Horário de almoço'], ['a2', 'Descanso']])
  assert.equal((await request('/employees/nobody/pauses')).status, 404)
  assert.equal((await request('/pause-reasons/nobody/usage')).status, 404)
  assert.ok((await fixture.request(`/pause-reasons/${rest.id}/usage`, 'GET', undefined, { Authorization: `Bearer ${fixture.operatorToken}` })).status >= 400, 'the operator account does not read who paused')

  // Deleting a registration without work keeps its history.
  assert.equal((await request('/employees', 'POST', { name: 'Carla Teste', cpf: '00000000003', type: 'operator' })).status, 201)
  const carla = ok(await request('/employees')).items.find((item) => item.name === 'Carla Teste')
  assert.equal((await request(`/employees/${carla.id}`, 'DELETE')).status, 204)
  assert.deepEqual((await history(carla.id)).map((item) => item.type), ['deleted', 'created'])
})
