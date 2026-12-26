import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Detalhes da oferta never runs off the right edge (2026-12-24): at 1280 px with the menu open the materials card was cut,
// with the button "Adicionar material" and the column Ações. Side by side while the lists fit, one under the other below
// that, and from the width where both cards always fitted the screen stays as it was.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
// The scroll bar takes its room, as in the browser of the users.
const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 800 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await mkdir('test-results/offer-details-width', { recursive: true })
try {
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno convencional 1', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 145 }] })
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Suporte de mancal em aço com revestimento', quantity: 50 })).data.item
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'material-1', name: 'Alumínio 6061 laminado', detail: 'Chapa 10 mm', quantity: 12.5, unitPrice: 40, icon: '▰' }], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 240 }, stageResources: { turning: { type: 'machine', id: 'torno' } } })).status, 200)
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await page.locator('.offers-table-row').filter({ hasText: offer.code }).locator('.offer-creating-badge').click()
  await page.locator('.offer-material-row--labor').waitFor()

  const layout = () => page.evaluate(() => {
    const main = document.querySelector('.offer-details-main'), right = main.getBoundingClientRect().left + main.clientWidth
    const [info, materials] = [...document.querySelectorAll('.offer-details-grid > section')].map((card) => card.getBoundingClientRect())
    const inside = [...document.querySelectorAll('.offer-details-grid > section, .offer-add-resource-button, .offer-materials-head, .offer-material-row, .offer-resource-actions button, .offer-resource-totals')]
      .filter((element) => element.getBoundingClientRect().width).every((element) => element.getBoundingClientRect().right <= right)
    const columns = (selector) => getComputedStyle(document.querySelector(selector)).gridTemplateColumns
    return { page: document.documentElement.scrollWidth <= innerWidth, main: main.scrollWidth <= main.clientWidth, inside, sideBySide: Math.round(info.top) === Math.round(materials.top), info: Math.round(info.width), icon: parseFloat(columns('.offer-material-row')), aligned: columns('.offer-materials-head') === columns('.offer-material-row') }
  })
  const fits = async (where, sideBySide) => {
    await page.waitForTimeout(150)
    const found = await layout()
    await page.screenshot({ path: `test-results/offer-details-width/${where.replaceAll(' ', '-')}.png` })
    assert.deepEqual([found.page, found.main, found.inside, found.aligned], [true, true, true, true], `${where}: ${JSON.stringify(found)}`)
    assert.equal(found.sideBySide, sideBySide, `${where}: ${JSON.stringify(found)}`)
    return found
  }
  // The menu open, then collapsed.
  for (const [menu, sizes] of [['menu aberto', [[1024, false], [1180, false], [1280, true], [1366, true], [1920, true]]], ['menu recolhido', [[1024, false], [1180, true], [1280, true], [1920, true]]]]) {
    if (menu === 'menu recolhido') await page.locator('.sidebar-toggle').first().click()
    for (const [width, sideBySide] of sizes) {
      await page.setViewportSize({ width, height: 800 })
      const found = await fits(`${width} ${menu}`, sideBySide)
      if (width >= 1366) assert.ok(found.icon === 62 && found.info >= 330, `${width} ${menu}: with room the columns are the usual ones`)
    }
  }
  // The form of a new material fits too, and its suggestions open over the lists, not inside a box of their own.
  await page.setViewportSize({ width: 1180, height: 800 })
  await page.getByRole('button', { name: 'Adicionar material', exact: true }).first().click()
  await page.getByRole('form', { name: 'Adicionar material' }).waitFor()
  await fits('1180 formulário', true)
  // The largest letters of Configurações.
  await page.evaluate(() => { document.documentElement.dataset.fontSize = 'large' })
  for (const [width, sideBySide] of [[1180, true], [1024, false]]) { await page.setViewportSize({ width, height: 800 }); await fits(`${width} letra grande`, sideBySide) }
  await page.evaluate(() => { delete document.documentElement.dataset.fontSize })
  // The phone keeps its own layout.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(150)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no page overflow')
  assert.equal(await page.locator('.offer-materials-head').first().isVisible(), false)
  assert.deepEqual(errors, [])
  console.log('Offer details width passed: nothing off the right edge from 1024 to 1920 px, menu open or collapsed, with the form open, with large letters and on the phone.')
} catch (error) {
  await page.screenshot({ path: 'test-results/offer-details-width/falha.png' }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
