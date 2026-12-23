// Business Intelligence: "Custo real e margem por OS" em páginas de 20 OS e os gráficos de gastos com 20 itens à vista, o resto
// rolando dentro da caixa. A exportação continua com tudo.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const ORDERS = 47, SUPPLIERS = 34, code = (number) => `OS-2026-${String(number).padStart(4, '0')}`
const fixture = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
const browser = await chromium.launch()
const folder = 'test-results/bi-lists'
await mkdir(folder, { recursive: true })
try {
  await (await fixture.serverModule('accountPlan.js')).ensureAccountPlan()
  const api = async (route, method, body) => { const result = await fixture.adminRequest(route, method, body); assert.ok(result.status < 400, `${route}: ${result.data?.message}`); return result.data }
  const { items } = await api('/classifications'), costs = items.filter((item) => item.code.startsWith('1.') || /^[2-5]\./.test(item.code)).slice(0, 26), today = todayBahia()
  assert.equal(costs.length, 26)
  const supplier = (await api('/suppliers', 'POST', { name: 'Fornecedor 01', document: '12345678000190' })).item
  await api('/payables', 'POST', { supplierId: supplier.id, classificationId: costs[0].id, dueDate: today, issueDate: today, value: '3400.00', description: 'Compra 1', kind: 'normal' })
  await fixture.mutateStore((store) => {
    const [account] = store.payables, base = store.suppliers.find((item) => item.id === supplier.id)
    for (let number = 2; number <= SUPPLIERS; number++) {
      // Every third name is long, to take two lines.
      store.suppliers.push({ ...structuredClone(base), id: `forn-${number}`, name: `Fornecedor ${String(number).padStart(2, '0')}${number % 3 ? '' : ' Comércio e Indústria de Produtos Metalúrgicos do Nordeste Ltda'}`, document: String(10000000000000 + number) })
      store.payables.push({ ...structuredClone(account), id: `PAG-2026-${9000 + number}`, supplierId: `forn-${number}`, classificationId: costs[number % costs.length].id, valueCents: 340000 - number * 5000, description: `Compra ${number}` })
    }
  })
  const margins = Array.from({ length: ORDERS }, (_, index) => ({ code: code(index + 1), service: `Serviço ${index + 1}`, company: 'NESTLE NORDESTE', valueCents: 100000 + index * 1000, estimatedCostCents: 50000, costCents: 50000, materialCostCents: 0, materialEstimatedCents: 0, extraCostCents: index < 23 ? 100 : 0, pendingCostCents: 0, payableCount: index < 23 ? 1 : 0, marginCents: 50000 + index * 1000, marginPercent: 100 + index, expectedMarginPercent: 100 + index }))

  const signIn = async (viewport) => {
    const page = await (await browser.newContext({ viewport, acceptDownloads: true, hasTouch: viewport.width < 760 })).newPage()
    page.setDefaultTimeout(15000)
    page.errors = []
    page.on('pageerror', (error) => page.errors.push(error.message))
    await page.route('**/api/payables/order-costs', (route) => route.fulfill({ json: { items: margins } }))
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    if (viewport.width < 760) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
    const sidebar = page.locator('.sidebar'), item = sidebar.getByRole('button', { name: 'Business Intelligence', exact: true })
    if (!await item.isVisible()) await sidebar.getByRole('button', { name: 'Gestão Financeira', exact: true }).click()
    await item.click()
    await page.locator('.order-margins-table tbody tr').first().waitFor()
    return page
  }
  const listed = (page) => page.locator('.order-margins-table tbody td:first-child strong').allInnerTexts()
  const range = (from, to) => Array.from({ length: Math.abs(from - to) + 1 }, (_, index) => code(from > to ? from - index : from + index))
  // Items wholly inside the box, and whether the box has more to scroll.
  const box = (page, title) => page.locator('.payable-chart').filter({ has: page.getByRole('heading', { name: title, exact: true }) }).locator('> div').evaluate((list) => {
    const area = list.getBoundingClientRect(), bars = [...list.children]
    return { total: bars.length, inSight: bars.filter((bar) => { const row = bar.getBoundingClientRect(); return row.top >= area.top - 1 && row.bottom <= area.bottom + 1 }).length, scrolls: list.scrollHeight > list.clientHeight + 1, height: area.height, wide: list.scrollWidth > list.clientWidth }
  })

  const page = await signIn({ width: 1440, height: 900 }), section = page.locator('.order-margins')
  const next = section.getByRole('button', { name: 'Próxima página' }), previous = section.getByRole('button', { name: 'Página anterior' })
  assert.deepEqual(await listed(page), range(47, 28), 'the latest 20')
  assert.match((await section.locator('.order-margins-pages').innerText()).replace(/\s+/g, ' '), /47 OS 1 \/ 3/)
  assert.ok(await previous.isDisabled())
  await section.locator('.order-margins-pages').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/paginas.png` })
  await next.click()
  await page.waitForFunction(() => { const { top } = document.querySelector('.order-margins .payable-table-scroll').getBoundingClientRect(); return top >= 0 && top < 200 })
  assert.deepEqual(await listed(page), range(27, 8))
  await page.screenshot({ path: `${folder}/pagina-2.png` })
  await next.click()
  assert.deepEqual(await listed(page), range(7, 1))
  assert.ok(await next.isDisabled())
  await section.getByRole('button', { name: 'Valor da OS' }).click()
  await section.getByRole('button', { name: 'Valor da OS' }).click()
  assert.deepEqual(await listed(page), range(1, 20), 'the title orders every OS, not only the page, and goes back to page 1')
  await next.click()
  await section.getByLabel('Somente OS com custos adicionais').check()
  assert.deepEqual(await listed(page), range(1, 20), 'the filter goes back to page 1')
  assert.match(await section.locator('.order-margins-pages').innerText(), /23 OS/)
  await section.getByLabel('Somente OS com custos adicionais').uncheck()

  for (const [title, total] of [['Gastos por classificação', 26], ['Gastos por fornecedor', SUPPLIERS]]) {
    const { total: found, inSight, scrolls, wide } = await box(page, title)
    assert.deepEqual({ found, inSight, scrolls, wide }, { found: total, inSight: 20, scrolls: true, wide: false }, title)
  }
  assert.equal((await box(page, 'Pagamentos por mês').catch(() => ({ scrolls: false }))).scrolls, false)
  assert.deepEqual(await page.locator('.payable-chart-total').allInnerTexts(), ['26 itens no total', '34 itens no total'])
  const suppliers = page.locator('.payable-chart').filter({ hasText: 'Gastos por fornecedor' })
  await suppliers.locator('h2').scrollIntoViewIfNeeded()
  await page.locator('.payable-bi-charts').screenshot({ path: `${folder}/gastos.png` })
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.waitForTimeout(300)
  assert.equal((await box(page, 'Gastos por fornecedor')).inSight, 20, 'measured again in another width')
  await page.setViewportSize({ width: 1440, height: 900 })
  // The last one is reached inside the box and still filters the screen.
  await suppliers.locator('.payable-chart-bar').last().click()
  assert.equal(await suppliers.locator('.payable-chart-bar[aria-pressed=true]').count(), 1)
  await page.locator('.payable-bi-active button').click()

  const main = page.locator('.admin-tools-main')
  await main.getByRole('button', { name: 'Exportar', exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), main.getByRole('menuitem', { name: 'Excel completo' }).click()])
  await download.saveAs(`${folder}/bi.xlsx`)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await readFile(`${folder}/bi.xlsx`))
  const count = (name) => workbook.worksheets.find((sheet) => sheet.name.endsWith(name)).getSheetValues().slice(2).filter((row) => row).length
  assert.deepEqual([count('Custo real por OS'), count('Gastos por fornecedor')], [ORDERS, SUPPLIERS], 'the export keeps every OS and every supplier')
  assert.deepEqual(page.errors, [])

  const phone = await signIn({ width: 390, height: 844 })
  assert.equal((await listed(phone)).length, 20)
  const pages = phone.locator('.order-margins-pages')
  assert.equal(await pages.evaluate((element) => getComputedStyle(element).position), 'static', 'below the table, not fixed to the screen')
  await pages.scrollIntoViewIfNeeded()
  await phone.screenshot({ path: `${folder}/celular-paginas.png` })
  await pages.getByRole('button', { name: 'Próxima página' }).click()
  assert.deepEqual(await listed(phone), range(27, 8))
  await phone.waitForTimeout(300)
  await phone.screenshot({ path: `${folder}/celular-pagina-2.png` })
  const small = await box(phone, 'Gastos por fornecedor')
  assert.ok(small.scrolls && small.height <= 844 * 0.7 + 1, 'the box never fills the phone')
  await phone.locator('.payable-chart').filter({ hasText: 'Gastos por fornecedor' }).locator('h2').evaluate((title) => title.scrollIntoView({ block: 'center' }))
  await phone.screenshot({ path: `${folder}/celular-gastos.png` })
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no sideways scroll')
  assert.deepEqual(phone.errors, [])
  console.log('Business Intelligence lists passed: 20 OS per page, order and filter over all of them, 20 items in sight in the charts, export with everything, phone.')
} finally {
  await browser.close()
  await fixture.close()
}
