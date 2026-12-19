import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Materials and labor are listed with the same look: gray head, rows with an icon tile, name and detail, aligned columns.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
// The stage is left without time or machine, so the only labor is the one typed by hand (stageLabor.js).
const fixture = await createWorkflowFixture({ accountsEnv: env, fillStageTimes: false })
const browser = await chromium.launch({ headless: true })
await mkdir('test-results', { recursive: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const machine = (await api('/machines/import', 'POST', { items: [{ id: 'm-torno', name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 145 }] })).data
  const [first] = (await api('/labor-services')).data.items
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo com materiais e mão de obra' })).data.item
  await api(`/offers/${offer.id}/resources`, 'PUT', {
    materials: [{ id: 'material-1', name: 'Alumínio 6061', detail: 'Chapa 10 mm', quantity: 12.5, unitPrice: 40, icon: '▰' }],
    stages: ['turning'], kind: 'service',
  })
  // Labor comes from the stages now; an older offer still has the labor typed by hand, listed with the same look and a
  // button to remove it.
  const handLabor = (entries) => fixture.mutateStore((store) => { store.offers.find((row) => row.id === offer.id).resources.laborEntries = entries })
  await handLabor([
    { id: 'labor-1', type: 'machine', machineId: 'm-torno', resource: 'Torno CNC', hours: 6, hourlyRate: 145 },
    { id: 'labor-2', type: 'person', laborServiceId: first.id, resource: first.name, hours: 3.5, hourlyRate: first.hourlyRate },
    { id: 'labor-3', type: 'person', resource: 'Serviço removido do cadastro', hours: 1, hourlyRate: 50 },
  ])
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await page.locator('.offers-table-row').filter({ hasText: 'Eixo com materiais e mão de obra' }).locator('.offer-review-button, .offer-creating-badge').click()
  await page.getByRole('heading', { name: `Detalhes da oferta ${offer.code}`, exact: true }).waitFor()
  const labor = page.locator('.offer-material-row--labor')
  await labor.nth(2).waitFor()

  // Same structure as the materials list.
  const heads = page.locator('.offer-materials-head')
  assert.equal(await heads.count(), 2)
  assert.deepEqual(await heads.nth(1).locator('span').allTextContents(), ['Tipo', 'Máquina / serviço', 'Tempo (h)', 'Setor', 'Valor/hora', 'Valor total', 'Ações'])
  const columns = (locator) => locator.evaluate((element) => getComputedStyle(element).gridTemplateColumns)
  assert.equal(await columns(heads.nth(1)), await columns(heads.nth(0)), 'head columns match')
  const materialRow = page.locator('.offer-material-row:not(.offer-material-row--labor)').first()
  assert.equal(await columns(labor.first()), await columns(materialRow), 'row columns match')
  const style = (locator) => locator.evaluate((element) => { const css = getComputedStyle(element); return [css.minHeight, css.fontSize, css.borderBottomWidth, css.color].join('|') })
  // The only material is also the last row of its list, so it is compared with the last labor row.
  assert.equal(await style(labor.last()), await style(materialRow), 'row typography and spacing match')
  assert.equal(await style(heads.nth(1)), await style(heads.nth(0)), 'head style matches')
  const edge = (locator, name) => locator.locator(name).first().evaluate((element) => Math.round(element.getBoundingClientRect().right))
  // The Ações column lines up (materials also have the edit button there, so the × alone sits in its middle).
  for (const name of ['> span:nth-child(5)', '> strong:nth-child(6)', '.offer-resource-actions']) assert.equal(await edge(labor.first(), name), await edge(materialRow, name), `${name} lines up with the materials above`)

  // Content.
  assert.match((await labor.nth(0).innerText()).replace(/\s+/g, ' '), /^TORNO CNC Hora máquina · Lançada à mão antes das etapas 6 h USINAGEM R\$\s145,00 R\$\s870,00 ×$/)
  assert.match((await labor.nth(1).innerText()).replace(/\s+/g, ' '), new RegExp(`^${first.name.toUpperCase()} Hora homem · Lançada à mão antes das etapas 3,5 h ${first.sector.toUpperCase()} `))
  assert.match((await labor.nth(2).innerText()).replace(/\s+/g, ' '), /^SERVIÇO REMOVIDO DO CADASTRO Hora homem · Lançada à mão antes das etapas 1 h — R\$\s50,00 R\$\s50,00 ×$/)
  assert.equal(await labor.first().locator('.material-visual svg').count(), 1)
  assert.equal(await page.locator('.offer-labor-row').count(), 0, 'old labor row is gone')
  await page.screenshot({ path: 'test-results/offer-resources-style-desktop.png', fullPage: true })

  // Removing and the empty state follow the materials pattern.
  await labor.nth(2).getByRole('button', { name: 'Remover Serviço removido do cadastro', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.offer-material-row--labor').length === 2)
  for (const name of ['Torno CNC', first.name]) await page.getByRole('button', { name: `Remover ${name}`, exact: true }).click()
  const empty = page.locator('.offer-empty-state').filter({ hasText: 'Nenhuma mão de obra ainda' })
  await empty.waitFor()
  // Nothing to add by hand any more: the empty state only points to the stages (no + icon, not a button).
  assert.equal(await empty.locator('svg').count(), 0)
  assert.equal(await empty.evaluate((element) => element.tagName), 'DIV')
  assert.equal(await empty.evaluate((element) => getComputedStyle(element).minHeight), '90px', 'lower than the materials empty state, which is a button')
  await page.screenshot({ path: 'test-results/offer-resources-style-empty.png', fullPage: true })
  await handLabor([
    { id: 'labor-1', type: 'machine', machineId: 'm-torno', resource: 'Torno CNC', hours: 6, hourlyRate: 145 },
    { id: 'labor-2', type: 'person', laborServiceId: first.id, resource: first.name, hours: 3.5, hourlyRate: first.hourlyRate },
  ])
  await page.reload()
  await page.locator('.offer-material-row--labor').nth(1).waitFor()

  // Dark theme and phone.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.screenshot({ path: 'test-results/offer-resources-style-dark.png', fullPage: true })
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no page overflow')
  assert.equal(await page.locator('.offer-materials-head').first().isVisible(), false)
  // The labels are drawn by the stylesheet (::before), so they are read from the computed style.
  const labels = await page.locator('.offer-material-row--labor').first().evaluate((row) => [3, 4, 5].map((index) => getComputedStyle(row.children[index - 1], '::before').content))
  assert.deepEqual(labels, ['"Tempo: "', '"Setor: "', '"Valor/hora: "'])
  assert.match((await page.locator('.offer-material-row--labor').first().innerText()).replace(/\s+/g, ' '), /TORNO CNC Hora máquina · Lançada à mão antes das etapas 6 h USINAGEM R\$\s145,00 R\$\s870,00/)
  await page.locator('.offer-material-row--labor').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/offer-resources-style-mobile.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('Offer resources style passed: labor list shares the materials structure, columns, typography, icon tile, remove button, empty state, dark theme and phone layout.')
} catch (error) {
  await page.screenshot({ path: 'test-results/offer-resources-style-failure.png', fullPage: true })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
