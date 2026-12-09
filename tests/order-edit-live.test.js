import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultStageLayout, serviceDetails, stageCodeOf, stageLabel } from '../server/serviceStages.js'
import { editOrder, operationVersion } from '../server/orderEditing.js'
import { EDIT_PAUSE_REASON } from '../server/operationSessions.js'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Editar OS with the service in progress (2026-12-09): stages, process and pieces change without closing the work on the
// tablet. Whoever is working goes on with the same key; only whoever is on a stage that leaves the OS, or that gets every
// piece, is paused ("OS alterada pelo escritório"). The office confirms the list first. Pieces registered on the tablet
// while the window was open are kept.

// The body of Editar OS for an OS, its stages read back by name and the pieces as the window loaded them.
function draftFor(order) {
  const stages = order.operation.stages.map((stage) => stageCodeOf(stage) || stage.name)
  return { order: { ...structuredClone(order), attachmentIds: (order.attachments || []).map((item) => item.id), resources: { materials: [], laborEntries: [], ...order.resources, stages, stageLayout: order.resources?.stageLayout || defaultStageLayout(), kind: 'service', manufacturedFrom: null, tempering: null, paintColor: '', serviceDescription: '', strictProcess: serviceDetails(order.resources).strictProcess }, proposal: { materials: 0, labor: 0, discount: 0, margin: 0, ...order.proposal } }, expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: structuredClone(operationVersion(order.operation)), stageCounts: Object.fromEntries(stages.map((code, index) => [code, order.operation.stageCounts[order.operation.stages[index].key] || 0])) }
}
const withStages = (draft, stages, stageTimes) => ({ ...draft, order: { ...draft.order, resources: { ...draft.order.resources, stages, stageTimes: { ...draft.order.resources.stageTimes, ...stageTimes } } } })

async function seed(fixture, names) {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 10 })).data.item
  const saved = await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', strictProcess: false, stages: ['cut-bend', 'turning'], stageTimes: { 'cut-bend': 60, turning: 90 } })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  const proposal = { key: 'A', title: 'Teste', deadline: '2026-12-20', serviceValue: 600, materials: 0, labor: 600, machine: '2 horas', serviceTime: '2 horas', margin: 0, discount: 0, profit: 0 }
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { proposal, layout: 'classic' })).status, 200)
  const accepted = await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const code = accepted.data.item.code
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const employees = []
  for (const [index, name] of names.entries()) employees.push((await fixture.adminRequest('/employees', 'POST', { name, cpf: `0000000000${index + 1}`, identification: `00${index + 1}`, birthDate: '1990-01-01', email: `func${index + 1}@example.invalid` })).data.item)
  const load = async () => (await fixture.adminRequest('/operations/orders')).data.items.find((row) => row.code === code)
  const order = await load()
  // Each employee starts on a stage of the OS, in the order given.
  const sessions = []
  for (const [index, employee] of employees.entries()) {
    const started = await fixture.request(`/operations/orders/${code}/start`, 'POST', { employeeId: employee.id, stageKey: order.operation.stages[index].key }, operator)
    assert.equal(started.status, 200, JSON.stringify(started.data))
    sessions.push({ sessionId: started.data.session.id, sessionToken: started.data.sessionToken })
  }
  return { code, url: `/operations/orders/${code}`, operator, sessions, load }
}

test('a stage added with someone working: the office confirms, the work goes on with the same key on the tablet', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const { url, operator, sessions, load } = await seed(fixture, ['Ana Teste'])
  const order = await load()
  const [stage] = order.operation.stages
  const draft = withStages(draftFor(order), ['cut-bend', 'turning', 'painting'], { painting: 30 })
  draft.stageCounts.painting = 0
  const asked = await fixture.adminRequest(url, 'PUT', draft)
  assert.equal(asked.status, 409, JSON.stringify(asked.data))
  assert.equal(asked.data.code, 'ACTIVE_SESSIONS')
  assert.deepEqual(asked.data.activeSessions, [{ id: sessions[0].sessionId, employeeName: 'Ana Teste', stageName: stage.name, resource: null, outcome: 'continue' }])
  assert.equal((await load()).operation.stages.length, 2, 'nothing saved before the confirmation')
  const saved = await fixture.adminRequest(url, 'PUT', { ...draft, activeSessionsConfirmation: [[sessions[0].sessionId, 'continue']] })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.deepEqual(saved.data.item.operation.stages.map((item) => item.name), [stageLabel('cut-bend'), stageLabel('turning'), stageLabel('painting')])
  assert.deepEqual(saved.data.item.operation.activeSessions.map((item) => item.id), [sessions[0].sessionId])
  assert.equal(saved.data.item.operation.status, 'running')
  assert.equal(saved.data.event.type, 'order_edited')
  // The tablet goes on with the key it has: no new identification.
  const pieces = await fixture.request(`${url}/stages/${stage.key}`, 'POST', { ...sessions[0], quantity: 2 }, operator)
  assert.equal(pieces.status, 200, JSON.stringify(pieces.data))
  const events = (await fixture.adminRequest(`${url}/events`)).data.items
  const edited = events.filter((event) => event.type === 'order_edited').at(-1)
  assert.match(edited.details, /Alterada com o serviço em andamento: Ana Teste continuou trabalhando\./)
  assert.equal(events.some((event) => event.type === 'paused'), false)
  assert.equal(JSON.stringify(events).includes('tokenHash'), false, 'the keys of the sessions stay out of the history')
  // A change that does not touch the production needs no confirmation, with the work going on.
  const current = await load()
  const text = draftFor(current)
  text.order.description = 'Descrição revisada com o serviço em andamento'
  const plain = await fixture.adminRequest(url, 'PUT', text)
  assert.equal(plain.status, 200, JSON.stringify(plain.data))
  assert.equal(plain.data.item.operation.activeSessions.length, 1)
})

test('taking out the stage someone is on pauses only them; another list than the one confirmed asks again', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const { url, operator, sessions, load } = await seed(fixture, ['Ana Teste', 'Bia Teste'])
  const order = await load()
  const [cut, turning] = order.operation.stages
  const draft = withStages(draftFor(order), ['cut-bend'])
  const asked = await fixture.adminRequest(url, 'PUT', draft)
  assert.equal(asked.status, 409)
  assert.deepEqual(asked.data.activeSessions.map(({ employeeName, outcome }) => [employeeName, outcome]), [['Ana Teste', 'continue'], ['Bia Teste', 'stage-removed']])
  const stale = await fixture.adminRequest(url, 'PUT', { ...draft, activeSessionsConfirmation: sessions.map((session) => [session.sessionId, 'continue']) })
  assert.equal(stale.status, 409)
  assert.equal(stale.data.code, 'ACTIVE_SESSIONS')
  const saved = await fixture.adminRequest(url, 'PUT', { ...draft, activeSessionsConfirmation: asked.data.activeSessions.map((item) => [item.id, item.outcome]) })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.deepEqual(saved.data.item.operation.stages, [cut])
  assert.deepEqual(saved.data.item.operation.activeSessions.map((item) => item.employeeName), ['Ana Teste'])
  assert.equal(saved.data.item.operation.status, 'running')
  assert.ok(saved.data.item.operation.stageTimeMs?.[turning.key] >= 0, 'the time of Bia stays with the stage she was on')
  const events = (await fixture.adminRequest(`${url}/events`)).data.items
  const paused = events.filter((event) => event.type === 'paused')
  assert.equal(paused.length, 1)
  assert.equal(paused[0].employeeName, 'Bia Teste')
  assert.equal(paused[0].reason, EDIT_PAUSE_REASON)
  assert.equal(paused[0].sessionId, sessions[1].sessionId)
  assert.match(paused[0].details, /a etapa Tornearia saiu da OS/)
  assert.match(events.filter((event) => event.type === 'order_edited').at(-1).details, /Ana Teste continuou trabalhando; o trabalho de Bia Teste foi pausado \(a etapa Tornearia saiu da OS\)\./)
  // Bia starts again on the tablet; Ana never stopped.
  assert.notEqual((await fixture.request(`${url}/stages/${cut.key}`, 'POST', { ...sessions[1], quantity: 1 }, operator)).status, 200)
  assert.equal((await fixture.request(`${url}/stages/${cut.key}`, 'POST', { ...sessions[0], quantity: 1 }, operator)).status, 200)
  // The reason is the system's: nobody registers it by hand.
  assert.equal((await fixture.adminRequest('/pause-reasons', 'POST', { name: EDIT_PAUSE_REASON })).status, 409)
})

// The same rules on the function itself: a stage that gets every piece, the whole OS done, and the pieces of the tablet.
const names = [stageLabel('cut-bend'), stageLabel('turning')]
function scenario({ counts = [4, 0], working = true } = {}) {
  const state = { status: working ? 'running' : 'paused', stages: names.map((name, index) => ({ key: `stage-${index + 1}`, name })), stageCounts: { 'stage-1': counts[0], 'stage-2': counts[1] }, activeSessions: working ? [{ id: 'ana', tokenHash: 'private', employeeName: 'Ana', startedAt: '2026-12-09T10:00:00Z', stageKey: 'stage-1', stageName: names[0], stageSince: '2026-12-09T11:00:00Z' }] : [], activeSince: working ? '2026-12-09T10:00:00Z' : null, accumulatedMs: 1000, startedAt: '2026-12-09T09:00:00Z' }
  const order = { ...offerDraft, quantity: 10, code: 'OS-LIVE', createdAt: '2026-12-01T10:00:00Z', requestedAt: '2026-12-01T10:00:00Z', operation: state, attachments: [], resources: { materials: [], laborEntries: [] }, proposal: { key: 'A', deadline: '2026-12-20', serviceValue: 500, materials: 0, labor: 0, margin: 15, discount: 0 } }
  return { order, state, draft: draftFor(order) }
}
const confirmed = (draft, outcome) => ({ ...draft, activeSessionsConfirmation: [['ana', outcome]] })

test('the stage of who is working gets every piece: paused unless the whole OS is done', () => {
  const { order, state, draft } = scenario()
  draft.stageCounts['cut-bend'] = 10
  assert.throws(() => editOrder(structuredClone(order), structuredClone(state), draft), (error) => error.code === 'ACTIVE_SESSIONS' && error.activeSessions[0].outcome === 'stage-complete')
  const result = editOrder(order, state, confirmed(draft, 'stage-complete'))
  assert.deepEqual(state.activeSessions, [])
  assert.equal(state.status, 'paused')
  assert.equal(state.lastPauseReason, EDIT_PAUSE_REASON)
  assert.equal(state.stageTimeMs['stage-1'], Date.parse(result.at) - Date.parse('2026-12-09T11:00:00Z'))
  assert.equal(state.accumulatedMs, 1000 + Date.parse(result.at) - Date.parse('2026-12-09T10:00:00Z'))
  assert.deepEqual(result.paused.map(({ session, outcome }) => [session.employeeName, outcome]), [['Ana', 'stage-complete']])
  assert.deepEqual(result.continued, [])
  // Every stage with every piece: the work stays open until the OS is concluded, as on the tablet.
  const done = scenario()
  Object.assign(done.draft.stageCounts, { 'cut-bend': 10, turning: 10 })
  const finishing = editOrder(done.order, done.state, confirmed(done.draft, 'continue'))
  assert.equal(done.state.status, 'finalizing')
  assert.equal(done.state.activeSessions[0].tokenHash, 'private')
  assert.equal(done.state.activeSessions[0].stageSince, '2026-12-09T11:00:00Z', 'the session goes on as it was')
  assert.deepEqual(finishing.continued.map((session) => session.id), ['ana'])
  // A stage already full before the edit keeps whoever is on it.
  const full = scenario({ counts: [10, 0] })
  full.draft.order.quantity = 10
  full.draft.stageCounts.turning = 3
  editOrder(full.order, full.state, confirmed(full.draft, 'continue'))
  assert.equal(full.state.activeSessions.length, 1)
})

test('pieces registered on the tablet while the window was open are kept; changing the same stage is refused', () => {
  // Opened with 4 pieces in Corte e dobra; the tablet registered 2 more before the save.
  const opened = (mutate) => {
    const { order, state, draft } = scenario({ working: false })
    state.stageCounts['stage-1'] = 6
    mutate?.(draft)
    return { order, state, draft }
  }
  const kept = opened((draft) => { draft.order.description = 'Só o texto mudou' })
  editOrder(kept.order, kept.state, kept.draft)
  assert.equal(kept.state.stageCounts['stage-1'], 6)
  const other = opened((draft) => { draft.stageCounts.turning = 3 })
  editOrder(other.order, other.state, other.draft)
  assert.deepEqual(other.state.stageCounts, { 'stage-1': 6, 'stage-2': 3 })
  const same = opened((draft) => { draft.stageCounts['cut-bend'] = 5 })
  assert.throws(() => editOrder(same.order, same.state, same.draft), (error) => error.status === 409 && /agora são 6/.test(error.message))
  // Typing the same number the tablet reached is no conflict.
  const equal = opened((draft) => { draft.stageCounts['cut-bend'] = 6 })
  editOrder(equal.order, equal.state, equal.draft)
  assert.equal(equal.state.stageCounts['stage-1'], 6)
  // Work started while the window was open does not refuse a change of text.
  const started = scenario()
  started.draft.expectedOperation.activeSessionIds = []
  started.draft.expectedOperation.status = 'paused'
  started.draft.order.description = 'Outra descrição'
  editOrder(started.order, started.state, started.draft)
  assert.equal(started.state.activeSessions.length, 1)
  // Another change in the office (the OS itself or its stages) still asks to open the edit again.
  const stale = scenario({ working: false })
  stale.draft.expectedUpdatedAt = '2026-11-30T10:00:00Z'
  assert.throws(() => editOrder(stale.order, stale.state, stale.draft), (error) => error.status === 409 && /alterada enquanto você editava/.test(error.message))
  const renamed = scenario({ working: false })
  renamed.draft.expectedOperation.stages = [renamed.state.stages[0]]
  assert.throws(() => editOrder(renamed.order, renamed.state, renamed.draft), (error) => error.status === 409)
})
