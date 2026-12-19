import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// 2026-12-18: Configurações › Menu lateral › Estilo do menu. "Clássico" (every account until it chooses) opens the screens
// of a group inside the menu; "Flyout menu" opens them in a panel beside it, by mouse, click, touch or keyboard.
const shots = process.argv[2] || 'test-results/menu-style'
await mkdir(shots, { recursive: true })
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, hasTouch: true })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const sidebar = page.locator('.sidebar'), panel = page.locator('.sidebar-flyout')
const group = (name) => sidebar.getByRole('button', { name, exact: true })
const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '')
const screens = () => panel.locator('.nav-item').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
const away = () => page.mouse.move(1000, 400)
const closed = () => panel.waitFor({ state: 'detached' })
const opened = (name) => page.getByRole('group', { name, exact: true }).and(panel).waitFor()
const inWindow = async () => {
  const box = await panel.locator('.sidebar-flyout-card').boundingBox(), size = page.viewportSize()
  assert.ok(box.y >= 0 && box.y + box.height <= size.height && box.x + box.width <= size.width, JSON.stringify({ box, size }))
  return box
}
const settings = page.locator('.account-settings-section')
const style = (name) => settings.getByRole('radiogroup', { name: 'Estilo do menu lateral' }).getByRole('radio', { name: new RegExp(`^${name}`) })
async function menuSettings() {
  await sidebar.getByRole('button', { name: 'Configurações', exact: true }).click()
  await page.getByRole('navigation', { name: 'Seções das configurações' }).getByRole('button', { name: /Menu lateral/ }).click()
  await style('Clássico').waitFor()
}

try {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // Clássico is the default: the group opens inside the menu and there is no panel.
  await group('Almoxarifado').click()
  await sidebar.locator('#sidebar-warehouse-menu').getByRole('button', { name: 'Estoque', exact: true }).waitFor()
  assert.equal(await panel.count(), 0)
  await menuSettings()
  assert.deepEqual([await style('Clássico').isChecked(), await style('Flyout menu').isChecked()], [true, false])
  await page.screenshot({ path: `${shots}/1-configuracoes-classico.png` })

  // Flyout menu: saved at once; the groups close in the menu.
  await style('Flyout menu').check()
  await settings.getByRole('status').getByText('Estilo do menu salvo.', { exact: true }).waitFor()
  assert.equal(await sidebar.locator('.sidebar-submenu').count(), 0)
  await away()
  assert.equal(await panel.count(), 0)
  assert.equal(await sidebar.locator('.sidebar-nav--more-above, .sidebar-nav--more-below').count(), 0, 'the whole menu fits: no faded edge')
  await page.screenshot({ path: `${shots}/2-configuracoes-flyout.png` })

  // Mouse: over the group it opens, over the panel it stays, away it closes; another group takes its place.
  await group('Almoxarifado').hover()
  await opened('Almoxarifado')
  assert.deepEqual(await screens(), ['Estoque', 'Separado', 'Estoque Administrativo'])
  assert.equal(await group('Almoxarifado').getAttribute('aria-expanded'), 'true')
  const box = await inWindow(), side = await sidebar.boundingBox()
  assert.ok(box.x >= side.x + side.width && box.x - side.x - side.width < 12, 'beside the menu')
  await panel.getByRole('button', { name: 'Separado', exact: true }).hover()
  await page.waitForTimeout(400)
  assert.equal(await panel.count(), 1, 'the mouse is over the panel')
  await group('Gestão Financeira').hover()
  await opened('Gestão Financeira')
  assert.equal((await screens()).length, 13)
  await inWindow()
  await page.screenshot({ path: `${shots}/3-financeiro.png` })
  await away()
  await closed()

  // Click: it stays open without the mouse; a second click, a click outside and Esc close it.
  await group('Cadastros').click()
  await opened('Cadastros')
  await away()
  await page.waitForTimeout(400)
  assert.equal(await panel.count(), 1, 'kept open by the click')
  await inWindow()
  await group('Cadastros').click()
  await closed()
  await group('Cadastros').click()
  await opened('Cadastros')
  await page.mouse.click(1000, 30)
  await closed()
  await group('Cadastros').click()
  await opened('Cadastros')
  await page.keyboard.press('Escape')
  await closed()

  // A screen chosen: the panel closes and its group is the active one of the menu.
  await group('Cadastros').click()
  await panel.getByRole('button', { name: 'Clientes', exact: true }).click()
  await page.getByRole('heading', { name: 'Clientes' }).first().waitFor()
  await closed()
  assert.match(await group('Cadastros').getAttribute('class'), /nav-item--active/)
  await away()
  await group('Cadastros').hover()
  await opened('Cadastros')
  assert.match(await panel.getByRole('button', { name: 'Clientes', exact: true }).getAttribute('class'), /nav-item--active/)
  // The screen already open closes the panel too.
  await panel.getByRole('button', { name: 'Clientes', exact: true }).click()
  await closed()

  // Keyboard: Enter opens on the first screen, the arrows move, ← goes back, → opens, Tab goes on in the menu.
  await away()
  await group('Almoxarifado').focus()
  await page.keyboard.press('Enter')
  await opened('Almoxarifado')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Estoque')
  await page.keyboard.press('ArrowDown')
  assert.equal(await focused(), 'Separado')
  await page.keyboard.press('End')
  assert.equal(await focused(), 'Estoque Administrativo')
  await page.keyboard.press('ArrowDown')
  assert.equal(await focused(), 'Estoque', 'round to the first')
  await page.keyboard.press('ArrowUp')
  assert.equal(await focused(), 'Estoque Administrativo')
  await page.keyboard.press('ArrowLeft')
  await closed()
  assert.equal(await focused(), 'Almoxarifado')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Estoque')
  await page.keyboard.press('Escape')
  await closed()
  assert.equal(await focused(), 'Almoxarifado')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Estoque')
  await page.keyboard.press('Tab')
  await closed()
  assert.equal(await focused(), 'Calculadora de pesos e medidas')
  await group('Almoxarifado').focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Estoque')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Estoque', exact: true }).first().waitFor()
  await closed()

  // The order chosen for the screens is the order of the panel; the menu collapsed opens the same panel.
  await sidebar.getByRole('button', { name: 'Recolher menu lateral', exact: true }).click()
  await group('Operação').hover()
  await opened('Operação')
  assert.deepEqual(await screens(), ['Serviços em andamento', 'Serviços concluídos', 'Ofertas e serviços', 'Orçamentos Nestlé', 'Planejamento'])
  const narrow = await sidebar.boundingBox()
  assert.ok((await inWindow()).x < 100 && narrow.width < 80)
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${shots}/4-recolhido.png` })
  await panel.getByRole('button', { name: 'Serviços em andamento', exact: true }).click()
  await page.locator('.admin-os-shell').first().waitFor()
  await sidebar.getByRole('button', { name: 'Expandir menu lateral', exact: true }).click()

  // Touch: one touch opens, another outside closes.
  await away()
  await group('Gestão Operacional').tap()
  await opened('Gestão Operacional')
  await page.waitForTimeout(400)
  assert.equal(await panel.count(), 1)
  await page.touchscreen.tap(1000, 30)
  await closed()

  // A low window: the longest group still fits, with its own scroll when needed.
  await page.setViewportSize({ width: 1366, height: 420 })
  await group('Gestão Financeira').scrollIntoViewIfNeeded()
  await group('Gestão Financeira').click()
  await opened('Gestão Financeira')
  await inWindow()
  await panel.getByRole('button', { name: 'Classificações', exact: true }).scrollIntoViewIfNeeded()
  assert.equal(await panel.count(), 1, 'the scroll of the panel does not close it')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1366, height: 768 })

  // Saved on the account: after a reload the menu opens in the chosen style, from the first drawing.
  await page.reload()
  await group('Almoxarifado').waitFor()
  assert.equal(await sidebar.locator('.sidebar-submenu').count(), 0)
  for (const [theme, name] of [['dark', 'escuro'], ['black', 'escuro-intenso']]) {
    await page.evaluate(async (value) => { await fetch('/api/account/appearance', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token')}` }, body: JSON.stringify({ theme: value }) }) }, theme)
    await page.reload()
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
    await menuSettings()
    await group('Gestão Financeira').hover()
    await opened('Gestão Financeira')
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${shots}/5-${name}.png` })
    await away()
    await closed()
  }

  // The phone always uses the classic menu.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  await openSidebarItem(page, 'Separado')
  await page.getByRole('heading', { name: 'Separado' }).first().waitFor()
  assert.equal(await panel.count(), 0)
  await page.setViewportSize({ width: 1366, height: 768 })

  // A failure keeps the style in use and says so; back to Clássico, the groups open inside the menu again.
  await menuSettings()
  await page.route('**/account/appearance', (route) => route.request().method() === 'PATCH' ? route.fulfill({ status: 503, json: { message: 'Falha simulada no menu.' } }) : route.continue())
  await style('Clássico').click()
  await settings.getByRole('alert').getByText('Falha simulada no menu.', { exact: true }).waitFor()
  assert.equal(await style('Flyout menu').isChecked(), true)
  await page.unroute('**/account/appearance')
  await style('Clássico').click()
  await settings.getByRole('status').getByText('Estilo do menu salvo.', { exact: true }).waitFor()
  if (!await sidebar.locator('#sidebar-finance-menu').isVisible()) await group('Gestão Financeira').click()
  await sidebar.locator('#sidebar-finance-menu').getByRole('button', { name: 'Tesouraria', exact: true }).waitFor()
  assert.equal(await panel.count(), 0)
  assert.deepEqual(errors, [])
  console.log('Menu style passed: Clássico by default; Flyout menu by mouse, click, touch and keyboard, collapsed, low window, themes, phone, saved per account and back.')
} catch (error) {
  await page.screenshot({ path: `${shots}/failure.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
