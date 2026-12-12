import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { openSidebarItem, sidebarGroups } from '../sidebarNavigation.js'

const labels = ['Início', ...Object.values(sidebarGroups).flat(), 'Estoque Administrativo',
  'Calculadora de pesos e medidas', 'Relatórios', 'Ticket', 'Configurações', 'Ferramentas PDF', 'Anotações e Tarefas', 'Desenvolvedor']
const headings = {
  Início: /^Bem-vindo, Administrador/i,
  'Serviços em andamento': 'Painel de serviços em andamento',
  'Ofertas e serviços': 'Ofertas de serviços',
  Configurações: 'Configurações da conta',
  Ticket: 'Tickets de suporte',
}

for (const [device, viewport] of [['desktop', { width: 1440, height: 900 }], ['celular', { width: 390, height: 844 }]]) {
  test('Módulos do menu com a API real · ' + device, async (t) => {
    const browser = await chromium.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport, timezoneId: 'America/Bahia' })
    page.setDefaultTimeout(8000)
    const errors = []
    const loginErrors = []
    const pending = new Set()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (path.startsWith('/api/') && path !== '/api/live') pending.add(req)
    })
    page.on('requestfinished', (req) => pending.delete(req))
    page.on('requestfailed', (req) => {
      pending.delete(req)
      if (!req.failure()?.errorText.includes('ABORTED')) errors.push(req.method() + ' ' + new URL(req.url()).pathname + ' ' + req.failure()?.errorText)
    })
    page.on('response', (res) => {
      if (res.status() < 400) return
      const pathname = new URL(res.url()).pathname
      const unauthorizedAtLogin = res.status() === 401 && !res.request().headers().authorization &&
        ['/api/offers', '/api/operations/orders'].includes(pathname)
      const issues = unauthorizedAtLogin ? loginErrors : errors
      issues.push(res.status() + ' ' + pathname)
    })
    await page.goto(process.env.TEST_BASE_URL)
    await page.getByLabel('CPF', { exact: true }).fill(process.env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(process.env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    await t.test('Abertura do login sem consultas de dados protegidos recusadas', () => {
      assert.deepEqual(loginErrors, [], 'requisições feitas sem sessão ao abrir o login')
    })
    // Include the closed submenus. Removing a screen or shipping a new one
    // without a corresponding test must be visible in this run.
    await t.test('Inventário de módulos', async () => {
      const actual = await page.locator('.sidebar-nav button.nav-item:not([aria-controls])').evaluateAll(
        (buttons) => buttons.map((button) => button.getAttribute('aria-label')))
      assert.deepEqual(actual.sort(), [...labels].sort())
    })
    for (const label of labels) await t.test(label, async () => {
      const opener = page.getByRole('button', { name: 'Abrir menu de navegação' })
      if (await opener.isVisible() && await opener.getAttribute('aria-expanded') === 'false') await opener.click()
      await openSidebarItem(page, label)
      await page.locator('main').getByRole('heading', { name: headings[label] || label, exact: true, level: 1 }).waitFor()
      assert.equal(await page.getByRole('tab', { name: label, exact: true, includeHidden: true }).getAttribute('aria-selected'), 'true')
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const end = Date.now() + 8000
      while (pending.size && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50))
      assert.deepEqual([...pending].map((req) => new URL(req.url()).pathname), [], 'consultas pendentes')
      assert.deepEqual(errors.splice(0), [], 'erros da interface ou do servidor')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'página ultrapassa a largura da tela')
    })
    await t.test('Restauração da última tela após recarregar', async () => {
      await page.reload()
      await page.locator('main').getByRole('heading', { name: 'Desenvolvedor', exact: true }).waitFor()
      assert.deepEqual(errors, [])
    })
  })
}
