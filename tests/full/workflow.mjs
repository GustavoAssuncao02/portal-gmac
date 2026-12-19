import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { todayBahia, shiftMonth } from '../../server/payableRules.js'
import { enterOperatorCode, openOrder, startWork } from '../operatorEntry.js'

const env = process.env
const origin = new URL(env.TEST_BASE_URL)
assert.equal(origin.hostname, '127.0.0.1')
assert.match(env.DB_NAME || '', /^gmac_test_full_[a-f0-9]+$/)

function client(token) {
  return async (route, method = 'GET', body, expected = 200) => {
    const response = await fetch(new URL('/api' + route, origin), {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    const data = response.status === 204 ? null : await response.json()
    assert.equal(response.status, expected, `${method} ${route}: ${response.status} ${data?.message || ''}`)
    return data
  }
}
const guest = client()
async function login() {
  const { token } = await guest('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })
  assert.ok(token)
  return client(token)
}

test('Da oferta ao financeiro, com duas sessões administrativas e o tablet', async (t) => {
  const first = await login(), second = await login()
  const due = shiftMonth(todayBahia(), 1)
  const supplier = (await first('/suppliers', 'POST', { name: 'Fornecedor da suíte', document: '12345678000270' })).item
  const cost = (await second('/classifications')).items.find((item) => item.dreLine === 'operating')
  const payable = (await first('/payables', 'POST', { supplierId: supplier.id, classificationId: cost.id,
    description: 'Inspeção de teste', issueDate: todayBahia(), dueDate: due, value: '150', kind: 'normal' }, 201)).items[0]
  const operator = (await first('/employees', 'POST', { name: 'Operador da suíte', identification: '401',
    cpf: '00000000401', email: 'operador@example.invalid', birthDate: '1991-01-01' }, 201)).item
  const labor = (await first('/labor-services')).items[0]
  assert.ok(labor.id)
  const material = await first('/inventory', 'POST', { name: 'Aço da suíte', quantity: 20, minimum: 1, unitPrice: 10, unit: 'kg' }, 201)
  const offer = (await first('/offers', 'POST', { company: 'Indústria Teste', cnpj: '12345678000190', service: 'Peça da suíte',
    quantity: 2, deadline: due, description: 'Produzir duas peças para a regressão' }, 201)).item
  const prefix = '/offers/' + offer.id
  assert.equal(offer.status, 'creating')
  const proposal = { layout: 'classic', proposal: { key: 'A', deadline: due, serviceValue: 960, osValue: 960 } }
  await first(prefix + '/proposal', 'POST', proposal, 409)
  await first(prefix + '/resources', 'PUT', { entryMode: 'total', kind: 'service', urgency: 'normal', serviceLocation: 'internal', stages: ['turning'], stageTimes: { turning: 60 },
    stageResources: { turning: { type: 'labor-service', id: labor.id } }, laborEntries: [],
    materials: [{ id: 'steel', inventoryId: material.id, name: 'Aço da suíte', quantity: 4, unit: 'kg', unitPrice: 10 }] })
  assert.equal((await first(prefix + '/finish', 'POST', {})).item.status, 'review')
  await first(prefix + '/proposal', 'POST', proposal)
  const orders = await Promise.all([first, second].map((api) => api(prefix + '/accept', 'POST', {}, 201)))
  const code = orders[0].item.code
  assert.equal(orders[1].item.code, code)
  assert.equal((await second('/orders')).items.filter((row) => row.offerId === offer.id).length, 1)
  const steel = (await second('/inventory')).items.find((row) => row.id === material.id)
  // Opening the OS takes nothing from the stock: the material leaves it when somebody separates it in Separado.
  assert.equal(Number(steel.quantity), 20)
  assert.equal(steel.history.filter((row) => row.type === 'exit').length, 0)
  const classification = (await second('/classifications')).items.find((item) => item.code === '7.02')
  assert.ok(classification)
  const bill = { orderCode: code, value: '960', dueDate: due, classificationId: classification.id }
  await second('/receivables', 'POST', bill, 409)
  const work = '/operations/orders/' + code
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true })
  await page.goto(origin.href)
  await page.getByRole('button', { name: 'Operador', exact: true }).click()
  await page.getByLabel('Usuário compartilhado').fill(env.OPERATOR_USERNAME)
  await page.getByLabel('Senha', { exact: true }).fill(env.OPERATOR_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.operator-entry').waitFor()
  await enterOperatorCode(page, operator.accessCode)
  await openOrder(page, offer.service)
  const [response] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === '/api' + work + '/start'),
    startWork(page),
  ])
  assert.equal(response.status(), 200)
  const started = await response.json()
  assert.equal(String(started.operation.activeSession.employeeId), String(operator.id))
  const tablet = client(await page.evaluate(() => sessionStorage.getItem('gmac-operator-token')))
  const session = { sessionId: started.operation.activeSession.id, sessionToken: started.sessionToken }
  await tablet(work + '/pause', 'POST', { ...session, reason: 'Descanso' })
  const stageKey = started.operation.stages[0].key
  const resumed = await tablet(work + '/start', 'POST', { employeeId: operator.id, stageKey, laborServiceId: labor.id })
  const resumedSession = { sessionId: resumed.session.id, sessionToken: resumed.sessionToken }
  await tablet(work + '/stages/' + stageKey, 'POST', { ...resumedSession, quantity: 2 })
  assert.equal((await tablet(work + '/complete', 'POST', resumedSession)).operation.status, 'completed')
  assert.ok((await second(work + '/events')).items.some((event) => event.type === 'completed'))
  const item = (await second('/receivables', 'POST', bill, 201)).item
  assert.deepEqual([item.orderCode, item.valueCents, item.status], [code, 96000, 'pending'])
  await first('/receivables', 'POST', bill, 409)
  assert.equal((await first('/receivables')).items.filter((row) => row.orderCode === code).length, 1)

  const dev = (await first('/developer/overview')).users.people.find(({ name }) => name === 'Administrador da suíte')
  const adminHistory = (await first(`/developer/users/${encodeURIComponent(dev.key)}/activity`)).items
  assert.ok(adminHistory.some((entry) => entry.title === 'Conta a pagar lançada' && entry.reference === payable.id))
  assert.ok(adminHistory.some((entry) => entry.title === 'Nova oferta inserida' && entry.reference === offer.code))
  const tabletHistory = (await first('/developer/users/operator%3Ashared/activity')).items.filter((entry) => entry.reference === code)
  assert.deepEqual(tabletHistory.map((entry) => entry.title), [
    'Ordem de serviço concluída', 'Peças adicionadas', 'Atividade retomada', 'Atividade pausada', 'Atividade iniciada',
  ])
  assert.ok(tabletHistory.every((entry) => entry.operator === operator.name && !entry.historical))
  assert.equal(tabletHistory[1].quantity, 2)
  assert.equal(tabletHistory[3].reason, 'Descanso')
  const activityLog = (await first('/developer/logs?search=' + encodeURIComponent('Peças adicionadas'))).items[0]
  assert.equal(activityLog.id, tabletHistory[1].id)
  assert.match(activityLog.message, /Peças adicionadas.*Operador da suíte.*2 peças/)
  assert.ok(!JSON.stringify(activityLog).includes(resumed.sessionToken))
})

test('Perfis administrativo e operador conservam os limites de acesso no servidor publicado localmente', async () => {
  const admin = await login()
  const employee = { name: 'Administrativo da suíte', cpf: '00000000402', birthDate: '1990-01-01',
    email: 'administrativo@example.invalid', type: 'administrative', password: 'senha-da-suite' }
  await admin('/employees', 'POST', employee, 201)
  const session = await guest('/auth/login', 'POST', { cpf: employee.cpf, password: employee.password })
  assert.equal(session.user.role, 'staff')
  const staff = client(session.token)
  assert.ok(Array.isArray((await staff('/clients')).items))
  await staff('/developer/overview', 'GET', undefined, 403)
  await staff('/developer/users/operator%3Ashared/activity', 'GET', undefined, 403)
  await staff('/dre', 'GET', undefined, 403)
  const operator = client((await guest('/auth/operator-login', 'POST', { username: env.OPERATOR_USERNAME, password: env.OPERATOR_PASSWORD })).token)
  assert.ok(Array.isArray((await operator('/operations/operator/orders')).items))
  for (const api of [guest, operator]) await api('/employees', 'GET', undefined, 401)
  assert.equal((await staff('/auth/logout', 'POST', {})).ok, true)
  await staff('/clients', 'GET', undefined, 401)
})

test('Saídas concorrentes de estoque administrativo preservam o saldo, o histórico e o estoque de produção', async () => {
  const first = await login(), second = await login()
  const name = 'Material de conferência'
  const office = await first('/admin-inventory', 'POST', { name, quantity: 10, unit: 'un', minimum: 4, unitPrice: 2, icon: 'hygiene' }, 201)
  const factory = await second('/inventory', 'POST', { name, quantity: 20, minimum: 2, unitPrice: 5, unit: 'kg' }, 201)
  const outcomes = await Promise.allSettled([first, second].map((api) =>
    api('/admin-inventory/' + office.id + '/movements', 'POST', { type: 'exit', quantity: 7 }, 201)))
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1)
  const refused = outcomes.find((result) => result.status === 'rejected')
  assert.equal(refused.reason.actual, 409, refused.reason.message)
  const remaining = (await first('/admin-inventory')).items.find((row) => row.id === office.id)
  assert.equal(Number(remaining.quantity), 3)
  assert.equal(remaining.history.filter((row) => row.type === 'exit').length, 1)
  assert.equal(Number((await second('/inventory')).items.find((row) => row.id === factory.id).quantity), 20)
})

test('Colaboração entre o administrativo e o desenvolvedor por anotação e ticket', async () => {
  const admin = await login()
  const employee = { name: 'Suporte da suíte', cpf: '00000000403', birthDate: '1991-04-01',
    email: 'suporte@example.invalid', type: 'administrative', password: 'teste-suporte' }
  await admin('/employees', 'POST', employee, 201)
  const { user, token } = await guest('/auth/login', 'POST', { cpf: employee.cpf, password: employee.password })
  const staff = client(token)
  const note = (await admin('/notes', 'POST', { kind: 'note', title: 'Revisar pedido', text: 'Aguardando conferência', share: [user.id] }, 201)).item
  assert.ok((await staff('/notes')).invites.some((row) => row.id === note.id))
  await staff('/notes/' + note.id + '/answer', 'POST', { accept: true })
  await staff('/notes/' + note.id, 'PUT', { title: 'Pedido conferido' })
  assert.equal((await admin('/notes')).items.find((row) => row.id === note.id).title, 'Pedido conferido')
  const ticket = (await staff('/support-tickets', 'POST', { module: 'finance', submodule: 'payables', urgency: 'high',
    title: 'Conferir pagamento', description: 'Verificar o lançamento do pedido de teste.' }, 201)).item
  const status = '/support-tickets/' + ticket.id + '/status'
  await staff(status, 'POST', { status: 'closed', note: 'Conferido' }, 403)
  await admin(status, 'POST', { status: 'closed', note: 'Pagamento conferido' })
  const row = (await staff('/support-tickets')).items.find((item) => item.id === ticket.id)
  assert.deepEqual([row.status, row.resolution], ['closed', 'Pagamento conferido'])
})
