import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Classificação tributária under each NBS of the models A and B, and the regime of the company in "Empresas" (2026-12-19).
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  const { syncFiscalCatalog, fiscalSources } = await import(new URL(`file:///${path.join(fixture.directory, 'fiscalCatalog.js').replace(/\\/g, '/')}`))
  const nbs = ['NBS 2.0;DESCRIÇÃO', '1.2001.50.00;Serviços de manutenção e reparação de maquinários e equipamentos de uso industrial', '1.0101.11.00;Serviços de construção de edificações residenciais de um e dois pavimentos', '1.0202.00.00;Serviços de comércio varejista', ...Array.from({ length: 520 }, (_, index) => `1.30${String(10 + Math.floor(index / 100))}.${String(index % 100).padStart(2, '0')}.00;Outro serviço ${index}`)].join('\r\n')
  await syncFiscalCatalog({ fetcher: async (url) => url === fiscalSources.nbs ? { status: 200, body: Buffer.from(nbs, 'latin1') } : { status: 503, body: Buffer.from('') } })
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Suporte de mancal em chapa', quantity: 1 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await page.locator('.offer-review-button, .offer-creating-badge').first().click()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()

  // The regime of each company is in "Empresas", already filled.
  await page.getByRole('button', { name: 'Empresas, tabelas de preço e catálogo fiscal', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Modelos de proposta', exact: true })
  const regimes = settings.getByLabel('Regime tributário (modelos A e B)', { exact: true })
  await regimes.first().waitFor()
  assert.deepEqual(await regimes.evaluateAll((list) => list.map((item) => item.value)), ['Lucro Real', 'Lucro Real'])
  await regimes.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/tax-regime-settings.png' })
  await settings.getByRole('button', { name: 'Salvar configurações', exact: true }).click()
  await settings.getByText('Configurações salvas.').waitFor()
  await settings.getByRole('button', { name: 'Fechar', exact: true }).click()

  await page.getByRole('button', { name: /^Modelo A/ }).click()
  const letter = page.getByRole('dialog', { name: 'Proposta · Modelo A', exact: true })
  const pick = async (code) => { await letter.getByRole('combobox', { name: 'NBS (serviço)' }).fill(code); await letter.getByRole('option', { name: new RegExp(code.replace(/\./g, '\\.')) }).click() }
  const card = (code) => letter.locator('.fiscal-picker-value').filter({ hasText: code })
  await letter.getByRole('combobox', { name: 'CNAE (código de atividade)' }).waitFor()
  assert.equal(await letter.locator('.fiscal-class').count(), 0, 'only with an NBS')

  // One option: filled. Several: chosen. Outside the table: the whole list.
  await pick('1.2001.50.00')
  await card('1.2001.50.00').getByText('Situações tributadas integralmente pelo IBS e CBS').waitFor()
  assert.equal(await card('1.2001.50.00').locator('select').count(), 0)
  await pick('1.0101.11.00')
  const houses = letter.getByLabel('Classificação tributária do NBS 1.0101.11.00', { exact: true })
  assert.deepEqual(await houses.locator('option').evaluateAll((list) => list.map((item) => item.value)), ['', '200046', '200045'])
  await pick('1.0202.00.00')
  const shop = letter.getByLabel('Classificação tributária do NBS 1.0202.00.00', { exact: true })
  assert.equal(await shop.locator('option').count(), 33)
  await letter.locator('.proposal-fiscal').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/tax-classification-form.png' })

  // Without the choice the PDF is not generated and the field is pointed out.
  await letter.getByLabel('Valor unitário do item 1', { exact: true }).fill('500,00')
  await letter.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  assert.equal(await houses.evaluate((field) => field === document.activeElement), true)
  await houses.selectOption('200045')
  await shop.selectOption('000001')
  assert.equal(await letter.locator('.fiscal-class--missing').count(), 0)
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    await letter.locator('.proposal-fiscal').screenshot({ path: `test-results/tax-classification-${theme}.png` })
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await letter.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1), 'no sideways scroll on the phone')
  await letter.locator('.proposal-fiscal').screenshot({ path: 'test-results/tax-classification-phone.png' })
  await page.setViewportSize({ width: 1440, height: 900 })

  const download = page.waitForEvent('download')
  await letter.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  await (await download).saveAs('test-results/tax-classification.pdf')
  const saved = (await fixture.adminRequest('/offers')).data.items.find((item) => item.id === offer.id).proposal.document
  assert.deepEqual(saved.fiscal.nbs.map((entry) => [entry.code, entry.classification.code]), [['1.2001.50.00', '000001'], ['1.0101.11.00', '200045'], ['1.0202.00.00', '000001']])
  assert.equal(saved.issuer.taxRegime, 'Lucro Real')
  assert.deepEqual(errors, [])
  console.log('Tax classification: filled, chosen and free options, required choice, regime of the companies, dark theme and phone passed.')
} catch (error) { await page.screenshot({ path: 'test-results/tax-classification-failure.png', fullPage: true }); throw error } finally { await browser.close(); await fixture.close() }
