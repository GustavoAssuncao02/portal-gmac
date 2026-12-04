import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// 2026-12-04: an open group of the side menu has a light gray title; Configurações › Menu lateral puts the menu and the
// screens of each group in the order of the account (arrows or dragging), Início always first.
const shots = process.argv[2] || 'test-results/menu-order'
await mkdir(shots, { recursive: true })
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1366, height: 1100 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const sidebar = page.locator('.sidebar')
const menuItems = () => sidebar.locator('.sidebar-nav > .nav-item, .sidebar-nav > .sidebar-nav-group > .sidebar-nav-group-toggle').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
const groupScreens = (id) => sidebar.locator(`#${id} .nav-item`).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
const background = (name) => sidebar.getByRole('button', { name, exact: true }).evaluate((node) => getComputedStyle(node).backgroundColor)
const settings = page.locator('.account-settings-section')
const saved = () => settings.getByRole('status').getByText('Ordem do menu salva.').waitFor()

try {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const defaults = await menuItems()
  assert.deepEqual(defaults.slice(0, 4), ['Início', 'Gestão Operacional', 'Estoque Administrativo', 'Calculadora de pesos e medidas'])

  // Operação starts open: its title is gray; closed, it is not; Gestão Financeira opened is gray too.
  assert.equal(await background('Operação'), 'rgb(236, 239, 243)')
  await sidebar.getByRole('button', { name: 'Operação', exact: true }).click()
  await page.mouse.move(900, 450)
  assert.equal(await background('Operação'), 'rgba(0, 0, 0, 0)')
  await sidebar.getByRole('button', { name: 'Gestão Financeira', exact: true }).click()
  await page.mouse.move(900, 450)
  assert.equal(await background('Gestão Financeira'), 'rgb(236, 239, 243)')
  await page.screenshot({ path: `${shots}/menu-grupo-aberto.png`, clip: { x: 0, y: 0, width: 300, height: 900 } })

  await openSidebarItem(page, 'Configurações')
  await page.getByRole('navigation', { name: 'Seções das configurações' }).getByRole('button', { name: /Menu lateral/ }).click()
  const list = settings.getByRole('list', { name: 'Ordem do menu lateral' })
  await list.waitFor()
  assert.equal(await settings.getByRole('button', { name: 'Voltar à ordem padrão' }).isDisabled(), true)

  // Cadastros up to the top with the arrows: right after Início, in the list and in the menu.
  for (let index = 0; index < 3; index += 1) { await settings.getByRole('button', { name: 'Subir Cadastros', exact: true }).click(); await saved() }
  assert.deepEqual((await menuItems()).slice(0, 3), ['Início', 'Cadastros', 'Gestão Operacional'])
  assert.equal(await settings.getByRole('button', { name: 'Subir Cadastros', exact: true }).isDisabled(), true, 'first after Início')

  // Inside a group: Tesouraria first in Gestão Financeira.
  await list.getByRole('button', { name: 'Gestão Financeira 11 telas', exact: true }).click()
  const finance = settings.getByRole('list', { name: 'Telas de Gestão Financeira' })
  for (let index = 0; index < 2; index += 1) { await finance.getByRole('button', { name: 'Subir Tesouraria', exact: true }).click(); await saved() }
  assert.deepEqual((await groupScreens('sidebar-finance-menu')).slice(0, 3), ['Tesouraria', 'Contas a Pagar', 'Contas a Receber'])

  // Dragging a line: Ticket onto Cadastros goes before it (the group closed again, the whole list in view).
  await list.getByRole('button', { name: 'Gestão Financeira 11 telas', exact: true }).click()
  await list.locator('.menu-order-item').filter({ hasText: 'Ticket' }).locator('.menu-order-row').first().dragTo(list.locator('.menu-order-item').filter({ hasText: 'Cadastros' }).locator('.menu-order-row').first())
  await saved()
  assert.deepEqual((await menuItems()).slice(0, 3), ['Início', 'Ticket', 'Cadastros'])
  await page.screenshot({ path: `${shots}/configuracoes-menu-lateral.png`, fullPage: true })

  // It stays after reloading (saved for the account).
  await page.reload()
  await settings.getByRole('list', { name: 'Ordem do menu lateral' }).waitFor()
  assert.deepEqual((await menuItems()).slice(0, 3), ['Início', 'Ticket', 'Cadastros'])
  assert.deepEqual((await groupScreens('sidebar-finance-menu')).slice(0, 1), ['Tesouraria'])

  // Back to the default order, after the question.
  page.once('dialog', (dialog) => dialog.accept())
  await settings.getByRole('button', { name: 'Voltar à ordem padrão' }).click()
  await saved()
  assert.deepEqual(await menuItems(), defaults)
  assert.deepEqual(errors, [])
  console.log('Menu order passed: gray open group, arrows, screens of a group, dragging, reload and default order.')
} finally { await browser.close(); await fixture.close() }
