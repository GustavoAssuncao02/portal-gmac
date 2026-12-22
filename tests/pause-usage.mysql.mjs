import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { applyTestSchema } from './full/schema.mjs'
import mysql from 'mysql2/promise'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Cadastros › Razões de pausas and Funcionários, the "i" (2026-12-22), on MySQL: the pauses come from
// order_operation_events, and the changes of an employee saved in MySQL reach the history of the registration.
const options = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD || '' }
const database = `gmac_test_pause_${randomUUID().replaceAll('-', '')}`
assert.match(database, /^gmac_test_pause_[a-f0-9]{32}$/)
const admin = await mysql.createConnection(options)
let pool, fixture
try {
  await admin.query(`CREATE DATABASE \`${database}\``)
  pool = mysql.createPool({ ...options, database, multipleStatements: true })
  await applyTestSchema(pool, database)
  fixture = await createWorkflowFixture({ pool })
  const auth = { Authorization: `Bearer ${fixture.adminToken}` }
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const request = (path, method, body) => fixture.request(path, method, body, auth)
  const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }

  const employee = ok(await request('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', email: 'ana@example.invalid', type: 'operator' })).item
  ok(await request(`/employees/${employee.id}`, 'PUT', { name: 'Ana Teste Silva', cpf: '00000000001', email: 'ana@example.invalid', type: 'operator' }))
  const history = ok(await request(`/registry-history/employees/${employee.id}`)).items
  assert.deepEqual(history.map((event) => event.type), ['edited', 'created'])
  assert.deepEqual(history[0].changes.map((change) => [change.field, change.before, change.after]), [['name', 'Ana Teste', 'Ana Teste Silva']])

  const offer = ok(await request('/offers', 'POST', offerDraft)).item
  ok(await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['painting'] }))
  ok(await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offer.deadline } }))
  const order = ok(await request(`/offers/${offer.id}/accept`, 'POST')).item
  const route = `/operations/orders/${order.code}`
  const work = async (reason) => {
    const started = await fixture.request(`${route}/start`, 'POST', { employeeId: employee.id }, operator)
    assert.equal(started.status, 200, JSON.stringify(started.data))
    const pause = await fixture.request(`${route}/pause`, 'POST', { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken, reason }, operator)
    assert.equal(pause.status, 200, JSON.stringify(pause.data))
  }
  await work('Descanso')
  await work('Horário de almoço')

  const rest = ok(await request('/pause-reasons')).items.find((item) => item.name === 'Descanso')
  const usage = ok(await request(`/pause-reasons/${rest.id}/usage`)).items
  assert.equal(usage.length, 1)
  const [row] = usage
  assert.deepEqual([row.employeeName, row.orderCode, row.reason, row.stage !== ''], ['Ana Teste Silva', order.code, 'Descanso', true])
  assert.ok(row.resumedAt && row.pausedMs >= 0, 'the second start is the return of the same person to the OS')
  const pauses = ok(await request(`/employees/${employee.id}/pauses`)).items
  assert.deepEqual(pauses.map((item) => [item.reason, item.resumedAt === null]), [['Horário de almoço', true], ['Descanso', false]])
  console.log('Isolated MySQL pause usage passed: pauses of a reason and of an employee read from the operation events, return to the OS, history of an employee saved in MySQL.')
} finally {
  await fixture?.close()
  await pool?.end()
  await admin.query(`DROP DATABASE IF EXISTS \`${database}\``)
  await admin.end()
}
