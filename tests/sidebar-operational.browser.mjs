import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'

// "Gestão Operacional" groups Máquinas, Serviços, Etapas, Pedidos de material and Produtividade right below Início;
// Almoxarifado, with Estoque and Estoque Administrativo, comes right below it (2026-12-18). Like
// Cadastros and Gestão Financeira it starts closed, opens with any of its screens and keeps its state for the session.
// Administrative employees see it too, without Produtividade (2026-12-15, administrators only), and the ticket form asks
// for its screen like the other groups.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'test-menu', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const sidebar = page.locator('.sidebar')
const group = sidebar.getByRole('button', { name: 'Gestão Operacional', exact: true })
const submenu = sidebar.locator('#sidebar-operational-menu')
const members = ['Máquinas', 'Serviços', 'Etapas', 'Pedidos de material', 'Produtividade']
const staffMembers = members.filter((name) => name !== 'Produtividade')
const navigate = (name) => sidebar.getByRole('button', { name, exact: true }).click()
const signIn = async (cpf, password) => {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(cpf)
  await page.getByLabel('Senha', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
}
await mkdir('test-results', { recursive: true })

try {
  await signIn(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  // Right below Início, before the calculator and the other groups; closed at first.
  const top = await sidebar.locator('.sidebar-nav > .nav-item, .sidebar-nav > .sidebar-nav-group > .sidebar-nav-group-toggle').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')))
  assert.deepEqual(top.slice(0, 4), ['Início', 'Gestão Operacional', 'Almoxarifado', 'Calculadora de pesos e medidas'])
  assert.deepEqual(await sidebar.locator('.sidebar-nav-group-toggle').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))), ['Gestão Operacional', 'Almoxarifado', 'Cadastros', 'Operação', 'Gestão Financeira'])
  assert.equal(await group.getAttribute('aria-expanded'), 'false')
  for (const name of members) assert.equal(await sidebar.getByRole('button', { name, exact: true }).count(), 0, `${name} is inside the closed group`)
  await page.screenshot({ path: 'test-results/sidebar-operational-closed.png' })

  await group.click()
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(await submenu.locator('.nav-item').allTextContents(), members)
  for (const name of members) {
    await navigate(name)
    await page.getByRole('tab', { name, exact: true }).waitFor()
    assert.equal(await submenu.locator('.nav-item--active').getAttribute('aria-label'), name)
  }
  await page.screenshot({ path: 'test-results/sidebar-operational-open.png' })
  await group.click()
  assert.equal(await group.getAttribute('aria-expanded'), 'false')
  assert.ok((await group.getAttribute('class')).includes('nav-item--active'), 'the closed group shows that the current screen is inside it')

  // Almoxarifado: the two stocks and what was separated, in the same way.
  const warehouse = sidebar.getByRole('button', { name: 'Almoxarifado', exact: true }), stocks = sidebar.locator('#sidebar-warehouse-menu')
  assert.equal(await warehouse.getAttribute('aria-expanded'), 'false')
  await warehouse.click()
  assert.deepEqual(await stocks.locator('.nav-item').allTextContents(), ['Estoque', 'Separado', 'Estoque Administrativo'])
  for (const name of ['Estoque', 'Separado', 'Estoque Administrativo']) {
    await navigate(name)
    await page.getByRole('heading', { name, exact: true }).waitFor()
    assert.equal(await stocks.locator('.nav-item--active').getAttribute('aria-label'), name)
  }
  await page.screenshot({ path: 'test-results/sidebar-warehouse-open.png' })
  await warehouse.click()
  assert.ok((await warehouse.getAttribute('class')).includes('nav-item--active'))

  // Closed stays closed for the session; a tab of one of its screens opens it again.
  await navigate('Início')
  await page.reload()
  await page.locator('.admin-home-main').waitFor()
  assert.deepEqual([await group.getAttribute('aria-expanded'), await warehouse.getAttribute('aria-expanded')], ['false', 'false'])
  await page.getByRole('tab', { name: 'Estoque', exact: true }).click()
  await page.getByRole('heading', { name: 'Estoque', exact: true }).waitFor()
  assert.deepEqual([await group.getAttribute('aria-expanded'), await warehouse.getAttribute('aria-expanded')], ['false', 'true'])
  await group.click()

  // Phone: the group and its screens fit the menu.
  await navigate('Início')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no overflow')
  for (const name of ['Gestão Operacional', ...members]) {
    const button = sidebar.getByRole('button', { name, exact: true })
    const bounds = await button.boundingBox(), icon = await button.locator('.nav-icon').boundingBox()
    assert.ok(icon.x >= bounds.x && icon.x + icon.width <= bounds.x + bounds.width, `${name} icon inside`)
  }
  await page.screenshot({ path: 'test-results/sidebar-operational-mobile.png' })
  await page.getByRole('button', { name: 'Fechar menu', exact: true }).click()
  await page.setViewportSize({ width: 1366, height: 900 })

  // The ticket form: Gestão Operacional is one module, with its screens as sub-modules.
  await page.locator('.sidebar').getByRole('button', { name: 'Ticket', exact: true }).click()
  const form = page.getByRole('region', { name: 'Abrir novo ticket', exact: true })
  const modules = form.getByRole('group', { name: 'Módulo do sistema', exact: true })
  const moduleNames = await modules.locator('.ticket-module-option').allTextContents()
  assert.ok(moduleNames.includes('Gestão Operacional') && moduleNames.includes('Almoxarifado'))
  for (const name of ['Estoque', 'Estoque Administrativo', 'Pedidos de material']) assert.ok(!moduleNames.includes(name), `${name} is a screen of a group`)
  await form.getByRole('radio', { name: 'Médio', exact: true }).check()
  await modules.getByRole('radio', { name: 'Gestão Operacional', exact: true }).check()
  const screens = form.getByRole('group', { name: 'Sub-módulo de Gestão Operacional', exact: true })
  assert.deepEqual(await screens.locator('.ticket-module-option').allTextContents(), members)
  await screens.getByRole('radio', { name: 'Etapas', exact: true }).check()
  await form.getByLabel('Título', { exact: true }).fill('Etapa sem máquina')
  await form.getByLabel('Descrição do problema', { exact: true }).fill('A etapa nova não aparece no tablet.')
  await page.screenshot({ path: 'test-results/sidebar-operational-ticket.png', fullPage: true })
  await form.getByRole('button', { name: 'Abrir ticket', exact: true }).click()
  await page.locator('.ticket-module-cell').filter({ hasText: 'Etapas' }).waitFor()
  assert.match(await page.locator('.ticket-module-cell').first().innerText(), /Gestão Operacional\s*Etapas/)

  // An administrative employee has the same group without Produtividade (and no Gestão Financeira).
  await fixture.adminRequest('/employees', 'POST', { name: 'Bruno Administrativo', birthDate: '1990-01-01', cpf: '00000000002', email: 'bruno@example.invalid', identification: '', type: 'administrative', password: 'senha123' })
  await page.evaluate(() => sessionStorage.clear())
  await sidebar.getByRole('button', { name: 'Sair', exact: true }).click()
  await signIn('00000000002', 'senha123')
  assert.equal(await sidebar.getByRole('button', { name: 'Gestão Financeira', exact: true }).count(), 0)
  await group.click()
  assert.deepEqual(await submenu.locator('.nav-item').allTextContents(), staffMembers)
  await page.screenshot({ path: 'test-results/sidebar-operational-staff.png' })
  assert.deepEqual(errors, [])
  console.log('Gestão Operacional passed: below Início, five ordered screens (four for the administrative employee), Almoxarifado with the two stocks right below, starts closed, session state, tab auto-open, phone, ticket module and administrative employee.')
} catch (error) {
  await page.screenshot({ path: 'test-results/sidebar-operational-failure.png' })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
