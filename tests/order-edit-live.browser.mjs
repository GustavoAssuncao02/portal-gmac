import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Editar OS with the service in progress (2026-12-09): the Processo tab says who is working, saving a change of the pieces
// opens "Salvar com o serviço em andamento?" with who goes on and who is paused; Voltar and Esc close only that window,
// and the confirmation saves without stopping the work on the tablet. Screens in test-results/order-edit-live.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const shots = 'test-results/order-edit-live'
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir(shots, { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo do bobinador', quantity: 10 })).data.item
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', strictProcess: false, stages: ['cut-bend', 'turning'], stageTimes: { 'cut-bend': 60, turning: 90 } })).status, 200)
  const proposal = { key: 'A', title: 'Teste', deadline: '2026-12-20', serviceValue: 600, materials: 0, labor: 600, machine: '2 horas', serviceTime: '2 horas', margin: 0, discount: 0, profit: 0 }
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { proposal, layout: 'classic' })).status, 200)
  const code = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item.code
  const employee = (await fixture.adminRequest('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', identification: '001', birthDate: '1990-01-01', email: 'ana@example.invalid' })).data.item
  const load = async () => (await fixture.adminRequest('/operations/orders')).data.items.find((row) => row.code === code)
  const started = await fixture.request(`/operations/orders/${code}/start`, 'POST', { employeeId: employee.id, stageKey: (await load()).operation.stages[0].key }, { Authorization: `Bearer ${fixture.operatorToken}` })
  assert.equal(started.status, 200, JSON.stringify(started.data))

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  // The menu only after the login: looked for before, the open "Operação" group would be clicked closed.
  await page.locator('.sidebar').getByRole('button', { name: 'Operação', exact: true }).waitFor()
  await openSidebarItem(page, 'Ofertas e serviços')
  await page.locator('.offers-table-row').filter({ hasText: 'EIXO DO BOBINADOR' }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-detail').getByRole('button', { name: 'Editar OS', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Editar ordem de serviço' })
  await edit.getByRole('tab', { name: 'Processo', exact: true }).click()
  const notice = edit.locator('.os-live-edit-notice')
  await notice.waitFor()
  assert.match(await notice.innerText(), /Serviço em andamento: ANA TESTE \(CORTE E DOBRA\)\./)
  await page.screenshot({ path: `${shots}/1-aviso-na-aba-processo.png` })

  // Pieces typed in Tornearia: Ana, in Corte e dobra, goes on working.
  await edit.getByRole('spinbutton', { name: 'TORNEARIA', exact: true }).fill('3')
  await edit.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Salvar com o serviço em andamento?' })
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /Continua trabalhando, sem parar:\s*ANA TESTE · CORTE E DOBRA/)
  assert.equal(await confirm.getByText('Terá o trabalho pausado:').count(), 0)
  await page.screenshot({ path: `${shots}/2-confirmacao-continua.png` })
  // Voltar and Esc close only the confirmation: the edit stays open, nothing saved.
  await confirm.getByRole('button', { name: 'Voltar', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  assert.ok(await edit.isVisible())
  await edit.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await confirm.waitFor()
  await page.keyboard.press('Escape')
  await confirm.waitFor({ state: 'detached' })
  assert.ok(await edit.isVisible(), 'Esc closes only the confirmation')
  assert.equal(Object.values((await load()).operation.stageCounts).join(','), '0,0')

  // Corte e dobra with every piece too: Ana's stage is complete, so she is paused; the window says it before saving.
  await edit.getByRole('spinbutton', { name: 'CORTE E DOBRA', exact: true }).fill('10')
  await edit.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /Terá o trabalho pausado:\s*ANA TESTE · CORTE E DOBRA: a etapa fica com todas as peças/)
  await page.screenshot({ path: `${shots}/3-confirmacao-pausa.png` })
  await confirm.getByRole('button', { name: 'Voltar', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  await edit.getByRole('spinbutton', { name: 'CORTE E DOBRA', exact: true }).fill('0')
  await edit.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await confirm.waitFor()
  await confirm.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await edit.waitFor({ state: 'detached' })
  const saved = await load()
  assert.deepEqual(Object.values(saved.operation.stageCounts), [0, 3])
  assert.deepEqual(saved.operation.activeSessions.map((session) => session.employeeName), ['Ana Teste'], 'the work goes on')
  assert.equal(saved.operation.status, 'running')
  await page.screenshot({ path: `${shots}/4-salvo.png` })
  assert.deepEqual(errors, [])
  console.log('order-edit-live.browser: ok')
} finally {
  await browser.close()
  await fixture.close()
}
