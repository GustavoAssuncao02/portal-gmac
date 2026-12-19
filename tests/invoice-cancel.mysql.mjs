import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import mysql from 'mysql2/promise'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// NF-e cancelled (2026-12-18): the OS left without a valid note goes back to "Não faturado" and returns to "Faturado" with the
// note reactivated. With the database that state lives in order_operations: it is saved together with the note, or not at all.
const options = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD || '' }
const database = `gmac_test_invoice_cancel_${randomUUID().replaceAll('-', '')}`
assert.match(database, /^gmac_test_invoice_cancel_[a-f0-9]{32}$/)
const admin = await mysql.createConnection(options)
let pool, fixture
try {
  await admin.query(`CREATE DATABASE \`${database}\``)
  pool = mysql.createPool({ ...options, database, multipleStatements: true })
  const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8')
  await pool.query(schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS users'), schema.indexOf('CREATE TABLE IF NOT EXISTS inventory_materials')))
  await pool.query(await readFile(new URL('../database/migrations/003_operator_workflow.sql', import.meta.url), 'utf8'))
  const [inserted] = await pool.execute("INSERT INTO users (name, birth_date, cpf, email, password_hash, role) VALUES ('Gestor Teste', '1980-01-01', '11122233344', 'gestor@example.invalid', 'x', 'admin')")
  fixture = await createWorkflowFixture({ pool })
  // The token of the administrator of the temporary database, issued by the same module the portal under test uses.
  const { issueAdminToken } = await import(pathToFileURL(path.join(fixture.directory, 'accounts.js')).href)
  const auth = { Authorization: `Bearer ${await issueAdminToken({ id: inserted.insertId, name: 'Gestor Teste' })}` }
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const request = (path, method, body) => fixture.request(path, method, body, auth)
  const employee = (await request('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', birthDate: '1990-01-01', email: 'ana@example.invalid', identification: '001' })).data.item
  async function createOrder(service) {
    const offer = (await request('/offers', 'POST', { ...offerDraft, service })).data.item
    await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['painting'] })
    await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 960, osValue: 960, deadline: offer.deadline } })
    return (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  async function finish(order) {
    const route = `/operations/orders/${order.code}`
    const started = await fixture.request(`${route}/start`, 'POST', { employeeId: employee.id }, operator)
    assert.equal(started.status, 200, JSON.stringify(started.data))
    const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
    assert.equal((await fixture.request(`${route}/stages/${started.data.operation.stages[0].key}`, 'POST', { ...session, quantity: order.quantity }, operator)).status, 200)
    assert.equal((await fixture.request(`${route}/complete`, 'POST', session, operator)).status, 200)
  }
  const order = await createOrder('OS com a NF-e cancelada')
  await finish(order)
  const base = `/orders/${order.code}/invoices`
  const stateOf = async () => { const [[row]] = await pool.query('SELECT data FROM order_operations WHERE order_code = ?', [order.code]); return typeof row.data === 'string' ? JSON.parse(row.data) : row.data }
  const saved = async () => (await fixture.mutateStore((store) => structuredClone(store))).orders.find((item) => item.code === order.code)
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).invoices = [{ id: 'nota-1', kind: 'nfse', label: 'NFS-e', number: '10', name: 'nota.pdf', uploadedAt: new Date().toISOString(), receivableIds: [] }] })
  const concluded = await request(`/operations/orders/${order.code}/acknowledge-completion`, 'POST', {})
  assert.equal(concluded.status, 200, JSON.stringify(concluded.data))
  const before = await stateOf()
  assert.ok(before.completionAcknowledgedAt)

  const cancelled = await request(`${base}/nota-1/cancel`, 'POST', { receivables: false })
  assert.deepEqual([cancelled.status, cancelled.data.returned], [200, true], JSON.stringify(cancelled.data))
  assert.deepEqual(await stateOf(), { ...before, completionAcknowledgedAt: null }, 'only the conclusion changes')
  assert.ok((await saved()).invoices[0].cancelledAt)
  // A refused answer changes neither the note nor the state.
  assert.equal((await request(`${base}/nota-1/cancel`, 'POST', {})).status, 409)
  assert.equal((await stateOf()).completionAcknowledgedAt, null)

  const back = await request(`${base}/nota-1/reactivate`, 'POST', {})
  assert.deepEqual([back.status, back.data.concluded], [200, true], JSON.stringify(back.data))
  assert.ok((await stateOf()).completionAcknowledgedAt)
  assert.equal((await saved()).invoices[0].cancelledAt, undefined)

  // The state cannot be saved: the note stays valid too.
  await pool.query("CREATE TRIGGER refuse_state BEFORE UPDATE ON order_operations FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'recusado'")
  assert.equal((await request(`${base}/nota-1/cancel`, 'POST', {})).status, 500)
  await pool.query('DROP TRIGGER refuse_state')
  assert.equal((await saved()).invoices[0].cancelledAt, undefined, 'both or none')
  assert.ok((await stateOf()).completionAcknowledgedAt)
  assert.equal((await request(`${base}/nota-1/cancel`, 'POST', {})).data.returned, true, 'and it works again afterwards')
  console.log('Isolated MySQL NF-e cancellation passed: the OS goes back to Não faturado and to Faturado, saved together with the note or not at all.')
} finally {
  await fixture?.close()
  await pool?.end()
  await admin.query(`DROP DATABASE IF EXISTS \`${database}\``)
  await admin.end()
}
