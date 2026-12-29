import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { attachOrderInvoice } from './orderInvoiceSteps.js'

// "Concluir OS sem faturar" (2026-12-29) in the browser: in the window of the NF-e, with an observation of up to 30
// characters that appears in Pendências. The OS stays in "Não faturado" (an etiqueta leaves "Etiqueta aprovada" for it),
// the observation is changed in the same window, and the NF-e attached later takes the OS to "Faturado".
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola' }
const shots = 'test-results/billing-deferred'
await mkdir(shots, { recursive: true })
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const headers = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const request = (route, method = 'GET', body) => fixture.request(route, method, body, headers)
  const finish = async (code, change = () => {}) => {
    const { operation } = (await request('/operations/orders')).data.items.find((item) => item.code === code)
    await fixture.mutateStore((store) => {
      const order = store.orders.find((item) => item.code === code)
      order.operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: new Date(Date.now() - 86400000).toISOString(), completionAcknowledgedAt: null, stageCounts: Object.fromEntries(operation.stages.map((stage) => [stage.key, order.quantity])) }
      change(order)
    })
  }
  async function order(service, labelNumber) {
    const offer = (await request('/offers', 'POST', { ...offerDraft, service, ...(labelNumber ? { labelNumber } : {}) })).data.item
    await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
    if (labelNumber) await request(`/offers/${offer.id}/finish`, 'POST', {})
    else await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 738 } })
    return (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  const lever = await order('Alavanca do NPM'), label = await order('Guia do aplicador', '8500')
  await finish(lever.code)
  await finish(label.code, (item) => { item.labelQuote = { ...item.labelQuote, pending: false, generatedAt: new Date().toISOString(), generatedByName: 'Lola', approved: { at: new Date().toISOString(), by: null, byName: 'Nilson' } } })

  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: 'America/Bahia' })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').waitFor()
  await openSidebarItem(page, 'Serviços em andamento')
  const waiting = page.locator('.admin-invoice-block--waiting'), approved = page.locator('.admin-invoice-block--approved')
  const row = waiting.locator('tbody tr').filter({ hasText: lever.code })
  await row.waitFor()

  // The window of the NF-e: the new way out beside the other one, and what each one is for.
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  const modal = page.getByRole('dialog', { name: `NF-e · ${lever.code}`, exact: true })
  await modal.getByRole('button', { name: 'Concluir OS sem faturar', exact: true }).waitFor()
  assert.deepEqual((await modal.locator('footer button').allInnerTexts()).map(plain), ['Cancelar', 'Concluir sem NF-e', 'Concluir OS sem faturar', 'Concluir OS'])
  const tops = await modal.locator('footer button').evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)))
  assert.equal(new Set(tops).size, 1, 'the four buttons in one line on the computer')
  assert.match(plain(await modal.innerText()), /Concluir OS sem faturar é para a nota que será emitida em outra data: a OS permanece em Não faturado/)
  await page.screenshot({ path: `${shots}/window.png` })
  await modal.getByRole('button', { name: 'Concluir OS sem faturar', exact: true }).click()
  const ask = page.getByRole('dialog', { name: 'Concluir OS sem faturar', exact: true })
  const field = ask.getByRole('textbox')
  await field.pressSequentially('Faturar após 05/01 com a nota do frete')
  assert.equal((await field.inputValue()).length, 30, 'no more than 30 characters fit')
  await field.fill('Faturar a partir de 05/01/2027')
  await ask.getByText(/^30 de 30 caracteres\./).waitFor()
  await page.screenshot({ path: `${shots}/observation.png` })
  await ask.getByRole('button', { name: 'Concluir OS sem faturar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })

  // It stays in "Não faturado", with the observation in Pendências, and nothing goes to "Faturado".
  const mark = row.locator('.admin-invoice-deferred')
  await mark.waitFor()
  assert.equal(plain(await mark.innerText()), 'Concluída sem faturar Faturar a partir de 05/01/2027')
  assert.match(await mark.getAttribute('title'), /^Concluída sem faturar por LOLA em \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/)
  assert.equal(await page.locator('.admin-invoiced-table tbody tr, .admin-invoice-block--invoiced tbody tr').filter({ hasText: lever.code }).count(), 0)
  assert.equal((await request('/receivables')).data.items?.length || 0, 0)

  // The etiqueta already quoted: concluded without billing, it goes from "Etiqueta aprovada" to "Não faturado".
  await approved.locator('tbody tr').filter({ hasText: label.code }).getByRole('button', { name: 'Etiqueta aprovada', exact: true }).click()
  await page.getByRole('dialog', { name: `Etiqueta aprovada · ${label.code}`, exact: true }).getByRole('button', { name: 'Concluir OS', exact: true }).click()
  await page.getByRole('dialog', { name: `NF-e · ${label.code}`, exact: true }).getByRole('button', { name: 'Concluir OS sem faturar', exact: true }).click()
  await ask.getByRole('button', { name: 'Concluir OS sem faturar', exact: true }).click()
  const labelRow = waiting.locator('tbody tr').filter({ hasText: label.code })
  await labelRow.locator('.admin-invoice-deferred').waitFor()
  assert.equal(plain(await labelRow.locator('.admin-invoice-deferred').innerText()), 'Concluída sem faturar', 'the observation is optional')
  assert.equal(await approved.locator('tbody tr').count(), 0)
  await page.screenshot({ path: `${shots}/panel.png`, fullPage: true })
  await labelRow.getByRole('button', { name: 'Não faturado', exact: true }).click()
  const quote = page.getByRole('dialog', { name: `Não faturado · ${label.code}`, exact: true })
  await quote.getByText(/^Concluída sem faturar por Lola em \d{2}\/\d{2}\/\d{4}\.$/).waitFor()
  assert.equal(await quote.getByRole('button', { name: 'Salvar orçamento', exact: true }).isDisabled(), true)
  await quote.getByRole('button', { name: 'Fechar', exact: true }).click()

  // Opened again: who concluded it, and the observation changed.
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  await modal.getByText(/^Concluída sem faturar por Lola em \d{2}\/\d{2}\/\d{4}\. Observação: Faturar a partir de 05\/01\/2027$/).waitFor()
  await modal.getByRole('button', { name: 'Alterar observação', exact: true }).click()
  const change = page.getByRole('dialog', { name: 'Alterar observação', exact: true })
  assert.equal(await change.getByRole('button', { name: 'Salvar observação', exact: true }).isDisabled(), true, 'nothing changed yet')
  await change.getByRole('textbox').fill('Faturar em fevereiro')
  await change.getByRole('textbox').press('Enter')
  await modal.waitFor({ state: 'detached' })
  await row.getByText('Faturar em fevereiro', { exact: true }).waitFor()

  // Exportar and Ver OS say it too.
  const exported = page.waitForRequest((item) => item.url().endsWith('/api/service-list/export'))
  await page.getByRole('button', { name: /^Exportar/ }).first().click()
  const option = page.getByRole('menuitem', { name: /PDF simplificado/ })
  if (await option.count()) await option.click()
  const { sections } = (await exported).postDataJSON()
  const line = sections.find((section) => section.name === 'Não faturado').rows.find((item) => item.code === lever.code)
  assert.deepEqual([line.status, line.flags], ['Não faturado', 'Concluída sem faturar: Faturar em fevereiro'])
  await row.getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-invoices .order-invoice-deferred').waitFor()
  assert.match(plain(await page.locator('.os-invoices .order-invoice-deferred').innerText()), /^Concluída sem faturar por Lola em .+ Observação: Faturar em fevereiro$/)
  await page.locator('.os-history-trigger').click()
  await page.getByRole('dialog', { name: 'Histórico de operações', exact: true }).getByText('Concluída sem faturar', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Fechar histórico', exact: true }).click()

  // On the phone nothing goes out of the screen.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'America/Bahia', storageState: await page.context().storageState() })
  phone.on('pageerror', (error) => errors.push(error.message))
  await phone.goto(fixture.url)
  await phone.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await phone.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await phone.getByRole('button', { name: 'Entrar', exact: true }).click()
  await phone.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  await openSidebarItem(phone, 'Serviços em andamento')
  const phoneRow = phone.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: lever.code })
  await phoneRow.getByRole('button', { name: 'Não faturado', exact: true }).click()
  await phone.getByRole('button', { name: 'Alterar observação', exact: true }).waitFor()
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await phone.screenshot({ path: `${shots}/phone-window.png` })
  await phone.getByRole('button', { name: 'Alterar observação', exact: true }).click()
  await phone.screenshot({ path: `${shots}/phone-observation.png` })
  await phone.close()

  // The day comes: the NF-e attached as always takes it to "Faturado".
  await openSidebarItem(page, 'Serviços em andamento')
  const today = todayBahia()
  await attachOrderInvoice({ fixture, page, headers, open: () => row.getByRole('button', { name: 'Não faturado', exact: true }).click(), code: lever.code, cnpj: offerDraft.cnpj, company: offerDraft.company, valueCents: 73800, issued: today, due: shiftMonth(today, 1), classification: '98.01 · Receita de teste' })
  await row.waitFor({ state: 'detached' })
  await page.locator('tbody tr').filter({ hasText: lever.code }).first().waitFor()
  assert.equal(await page.locator('tbody tr').filter({ hasText: lever.code }).locator('.admin-invoice-deferred').count(), 0)
  assert.equal((await fixture.mutateStore((store) => store.receivables.length)), 1)

  assert.deepEqual(errors, [])
  console.log('Concluir OS sem faturar: observation of 30 characters, Pendências, etiqueta, change, export, history and the NF-e afterwards passed.')
} finally {
  await browser.close()
  await fixture.close()
}
