import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { allowedResources, resourceAllowed } from '../server/operatorResources.js'

test('allowed resources: nothing unmarked means everything, including what is registered later', () => {
  assert.equal(allowedResources(null), null)
  assert.equal(allowedResources('null'), null)
  assert.deepEqual(allowedResources('{"machines":[1,"2","2",""]}'), { machines: ['1', '2'], laborServices: [] })
  assert.ok(resourceAllowed(null, 'machine', 'x'))
  assert.ok(resourceAllowed({ machines: ['1'], laborServices: [] }, 'machine', 1))
  assert.ok(!resourceAllowed({ machines: ['1'], laborServices: [] }, 'labor-service', 1))
})

test('an operator with machines unmarked only starts on the marked ones', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const request = (...args) => fixture.request(...args), adminRequest = (...args) => fixture.adminRequest(...args)
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const machine = async (name) => (await adminRequest('/machines', 'POST', { name, sectors: ['Usinagem'], hourlyRate: 100 })).data.item
  const first = await machine('Torno teste'), second = await machine('Freza teste'), services = (await adminRequest('/labor-services')).data.items
  const offer = (await adminRequest('/offers', 'POST', offerDraft)).data.item
  await adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning', 'milling'], strictProcess: false, stageTimes: { turning: 60, milling: 30 }, stageResources: { turning: { type: 'machine', id: first.id, name: first.name }, milling: { type: 'machine', id: second.id, name: second.name } } })
  await adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })
  const order = (await adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  const person = { name: 'Ana Teste', birthDate: '1990-01-01', cpf: '00000000001', email: 'ana@example.invalid', identification: '001' }
  const ana = (await adminRequest('/employees', 'POST', person)).data.item
  assert.equal(ana.allowedResources, null, 'a new operator has everything marked')

  assert.equal((await adminRequest(`/employees/${ana.id}`, 'PUT', { ...person, allowedResources: { machines: [], laborServices: [] } })).status, 400, 'at least one stays marked')
  const limited = (await adminRequest(`/employees/${ana.id}`, 'PUT', { ...person, allowedResources: { machines: [first.id], laborServices: [services[0].id] } })).data.item
  assert.deepEqual(limited.allowedResources, { machines: [String(first.id)], laborServices: [String(services[0].id)] })
  assert.deepEqual((await adminRequest(`/employees/${ana.id}`, 'PUT', person)).data.item.allowedResources, limited.allowedResources, 'a request without the field keeps what is registered')

  const stage = (name) => order.operation?.stages?.find((item) => item.code === name) || { key: name === 'turning' ? 'stage-1' : 'stage-2' }
  const refused = await request(`/operations/orders/${order.code}/start`, 'POST', { employeeId: ana.id, machineId: second.id, stageKey: stage('milling').key }, operator)
  assert.equal(refused.status, 403)
  assert.match(refused.data.message, /não está liberada/)
  const started = await request(`/operations/orders/${order.code}/start`, 'POST', { employeeId: ana.id, machineId: first.id, stageKey: stage('turning').key }, operator)
  assert.equal(started.status, 200)
  const moved = await request(`/operations/orders/${order.code}/work-stage`, 'POST', { stageKey: stage('milling').key, sessionId: started.data.session.id, sessionToken: started.data.sessionToken }, operator)
  assert.equal(moved.status, 403, 'changing the stage follows the same rule')

  // The tablet reads what is allowed with the queue; the queue follows the marked machines even without a sector.
  const queue = (await request(`/planning/operator-queue?employeeId=${ana.id}`, 'GET', undefined, operator)).data
  assert.deepEqual(queue.allowed, limited.allowedResources)
  // Everything marked again: nothing is locked.
  await adminRequest(`/employees/${ana.id}`, 'PUT', { ...person, allowedResources: null })
  assert.equal((await request(`/operations/orders/${order.code}/work-stage`, 'POST', { stageKey: stage('milling').key, sessionId: started.data.session.id, sessionToken: started.data.sessionToken }, operator)).status, 200)
})
