import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createTestDatabase, createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// The etiqueta quote of 2026-12-07 (server/labelQuotes.js): "Não faturado" shows the hours to charge beside the real ones
// ("Cobrar": changed and divided by situation), "Gerar orçamento" lets the model be chosen, the model A prices the hours at
// the machine rate with the surcharge of the situation plus the material and the gross profit, the Etiqueta sheet puts
// Saturday in its "Noturna semanal e sábados" column and Modelos de proposta has the surcharges. Dark mode, as the office uses.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const shots = 'test-results/label-quote-pricing'
const stock = await createTestDatabase('gmac_test_label_pricing_browser')
const fixture = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
const browser = await chromium.launch()
await mkdir(shots, { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const money = (value) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ')
const spaces = (text) => text.replace(/\s/g, ' ')

try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method = 'GET', body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const steel = (await api('/inventory', 'POST', { name: 'Aço SAE 1045', unit: 'kg', quantity: 10, unitPrice: 20 })).data
  const machines = [['torch-cut', 'macarico', 'MAÇARICO', 60, 120, 65.4], ['turning', 'torno-2', 'TORNO CONVENCIONAL 2', 100, 420, 421.8], ['milling', 'fresadora', 'FRESADORA CONVENCIONAL', 90, 120, 109.8]]
  await fixture.mutateStore((store) => { store.machines = [...(store.machines || []), ...machines.map(([, id, name, hourlyRate]) => ({ id, name, type: 'Máquina', sectors: [], hourlyRate }))] })
  const offer = (await api('/offers', 'POST', { ...offerDraft, company: 'SEARA ALIMENTOS LTDA - AVES', service: 'Rolo da esteira da recepção', labelNumber: '00025', quantity: 1 })).data.item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20, inventoryId: steel.id, stockAvailable: 10, stockStatus: 'available', purchaseQuantity: 0 }], laborEntries: [], kind: 'service', stages: machines.map(([code]) => code) })
  await api(`/offers/${offer.id}/finish`, 'POST', {})
  const accepted = await api(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const order = (await api('/operations/orders')).data.items.find((item) => item.offerId === offer.id)
  // Each stage on its machine, with the estimate and the real time of the operators (1,09 h, 7,03 h, 1,83 h).
  await fixture.mutateStore((store) => {
    const row = store.orders.find((item) => item.code === order.code)
    row.resources.stageResources = Object.fromEntries(machines.map(([code, id, name]) => [code, { type: 'machine', id, name }]))
    row.resources.stageTimes = Object.fromEntries(machines.map(([code, , , , minutes]) => [code, minutes]))
    row.labelQuote.estimate.stages = row.resources.stageTimes
    row.operation = { ...order.operation, status: 'completed', startedAt: '2026-12-05T10:00:00Z', completedAt: '2026-12-06T12:00:00Z', completionAcknowledgedAt: null, activeSession: null, stageTimeMs: Object.fromEntries(order.operation.stages.map((stage, index) => [stage.key, machines[index][5] * 60000])) }
  })
  assert.deepEqual((await api(`/orders/${order.code}/label-quote`)).data.hours.map((row) => row.realHours), [1.09, 7.03, 1.83])

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })

  // Ver OS: no proposal to download while the quote is pending (2026-12-07).
  const viewOrder = async () => { await openSidebarItem(page, 'Serviços em andamento'); await page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: order.code }).getByRole('button', { name: 'Ver OS', exact: true }).click(); await page.locator('.os-detail').waitFor() }
  await viewOrder()
  await page.locator('.os-proposal-stages').waitFor()
  assert.equal(await page.locator('.os-detail .os-download-button').count(), 0, 'no proposal PDF while the quote is pending')
  await openSidebarItem(page, 'Serviços em andamento')
  const row = page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: order.code })
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  const modal = page.getByRole('dialog', { name: `Não faturado · ${order.code}`, exact: true })
  await modal.getByText('Orçamento pendente: gere o orçamento').waitFor()
  const hoursTable = modal.locator('.label-quote-hours-table')
  assert.equal(await modal.getByLabel('Horas a cobrar de Tornearia', { exact: true }).inputValue(), '7,03', 'Cobrar starts as the real hours')
  assert.match(spaces(await hoursTable.locator('tfoot').innerText()), /Total\s+11 h\s+9,95 h\s+9,95 h/)
  await modal.screenshot({ path: `${shots}/1-nao-faturado-cobrar.png` })

  // 9 h of the lathe charged: 7 h normal + 2 h on Saturday.
  await modal.getByLabel('Horas a cobrar de Tornearia', { exact: true }).fill('7')
  await modal.getByRole('group', { name: 'Cobrar: Tornearia', exact: true }).getByRole('button', { name: 'Dividir horas', exact: true }).click()
  await modal.getByLabel('Situação das horas de Tornearia 2', { exact: true }).selectOption({ label: 'Sábado' })
  await modal.getByLabel('Horas a cobrar de Tornearia (Sábado)', { exact: true }).fill('2')
  assert.match(spaces(await hoursTable.locator('tfoot').innerText()), /11,92 h/)
  assert.equal(await modal.getByRole('button', { name: 'Gerar orçamento', exact: true }).isDisabled(), true, 'save the hours first')
  await modal.getByRole('group', { name: 'Cobrar: Tornearia', exact: true }).evaluate((element) => element.closest('tr').scrollIntoView({ block: 'start' }))
  await modal.screenshot({ path: `${shots}/2-dividir-horas-sabado.png` })
  await modal.getByRole('button', { name: 'Salvar horas', exact: true }).click()
  await modal.getByText('Horas a cobrar salvas.').waitFor()
  assert.deepEqual((await api(`/orders/${order.code}/label-quote`)).data.hours[1].charged, [{ situation: 'normal', hours: 7 }, { situation: 'saturday', hours: 2 }])

  // The model is chosen.
  await modal.getByRole('button', { name: 'Gerar orçamento', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Escolha o modelo do orçamento', exact: true })
  await chooser.locator('.proposal-model-card').first().waitFor()
  assert.deepEqual(await chooser.locator('.proposal-model-card strong').allInnerTexts(), ['Modelo A', 'Modelo B', 'Etiqueta'])
  await chooser.screenshot({ path: `${shots}/3-escolha-do-modelo.png` })

  // Model A: 1,09 h × 60 + 7 h × 100 + 2 h × 200 (Saturday +100%) + 1,83 h × 90 + 3 kg × 20, plus the gross profit of the option A.
  await chooser.locator('.proposal-model-card--model-a').click()
  const letter = page.getByRole('dialog', { name: 'Orçamento da etiqueta · Modelo A', exact: true })
  const pricing = letter.locator('.label-pricing')
  await pricing.waitFor()
  const cost = 65.4 + 700 + 400 + 164.7 + 60
  const margins = (await api(`/orders/${order.code}/label-quote-draft?model=model-a`)).data.labelCalc.margins
  const priceWith = (margin) => Math.round(Math.round(cost * 100) * (100 + margin) / 100) / 100
  assert.match(spaces(await pricing.locator('.label-pricing-cost').innerText()), new RegExp(money(cost).replace(/[.$]/g, '\\$&')))
  assert.match(spaces(await pricing.locator('.label-pricing-total').innerText()), new RegExp(money(priceWith(margins[0].margin)).replace(/[.$]/g, '\\$&')))
  assert.match(spaces(await pricing.locator('tbody').innerText()), /Sábado\s*\+100%\s*2 h\s*R\$ 200,00/)
  await pricing.scrollIntoViewIfNeeded()
  await letter.screenshot({ path: `${shots}/4-modelo-a-calculo.png` })
  await pricing.screenshot({ path: `${shots}/5-modelo-a-calculo-completo.png` })
  // The gross profit of the option B: the price of the composition follows.
  await pricing.getByRole('button', { name: `B · ${margins[1].margin.toLocaleString('pt-BR')}%`, exact: true }).click()
  const unit = letter.getByLabel('Valor unitário do item 1', { exact: true })
  // The field follows an instant after the click: wait for it before reading.
  const priceB = money(priceWith(margins[1].margin)).replace('R$ ', '')
  for (let tries = 0; tries < 40 && spaces(await unit.inputValue()) !== priceB; tries++) await page.waitForTimeout(50)
  assert.equal(spaces(await unit.inputValue()), priceB)
  await letter.getByRole('combobox', { name: 'NBS (serviço)' }).fill('1.2001.50.00')
  await letter.getByRole('button', { name: /Usar o código digitado/ }).click()
  const download = page.waitForEvent('download')
  await letter.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  await download
  await letter.waitFor({ state: 'hidden' })
  await modal.getByText('Orçamento gerado. Envie por e-mail e conclua a OS.').waitFor()
  const generated = (await api(`/orders/${order.code}/label-quote`)).data.quote
  assert.deepEqual([generated.document.model, generated.total], ['model-a', priceWith(margins[1].margin)])
  await modal.locator('.label-quote-state').scrollIntoViewIfNeeded()
  await modal.screenshot({ path: `${shots}/6-orcamento-modelo-a-gerado.png` })
  // Ver OS downloads the quote once it exists.
  await modal.getByRole('button', { name: 'Fechar', exact: true }).click()
  await modal.waitFor({ state: 'hidden' })
  await viewOrder()
  const quoteButton = page.locator('.os-detail').getByRole('button', { name: 'Baixar PDF do orçamento', exact: true })
  const quotePdf = page.waitForEvent('download')
  await quoteButton.click()
  assert.match((await quotePdf).suggestedFilename(), /^Proposta-\d+\.pdf$/, 'the PDF of the model A quote')
  await quoteButton.scrollIntoViewIfNeeded()
  await page.locator('.os-proposal-stages').evaluate((element) => element.closest('section').scrollIntoView({ block: 'end' }))
  await page.screenshot({ path: `${shots}/9-ver-os-baixar-orcamento.png` })
  await openSidebarItem(page, 'Serviços em andamento')
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  await modal.getByText(/Modelo A nº/).waitFor()

  // Modelos de proposta › Acréscimos de hora.
  await modal.getByRole('button', { name: 'Gerar orçamento novamente', exact: true }).click()
  await page.getByRole('dialog', { name: 'Já existe um orçamento gerado', exact: true }).getByRole('button', { name: 'Gerar novo orçamento', exact: true }).click()
  await chooser.getByRole('button', { name: 'Empresas, tabelas de preço e catálogo fiscal', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Modelos de proposta', exact: true })
  await settings.getByRole('tab', { name: 'Acréscimos de hora', exact: true }).click()
  assert.equal(await settings.getByLabel('Acréscimo da hora Sábado', { exact: true }).inputValue(), '100')
  await settings.screenshot({ path: `${shots}/7-acrescimos-de-hora.png` })
  await settings.getByRole('button', { name: 'Fechar', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })

  // The Etiqueta sheet keeps the contract rates: Saturday goes to "Noturna semanal e sábados".
  await chooser.locator('.proposal-model-card--etiqueta').click()
  const sheet = page.getByRole('dialog', { name: 'Orçamento da etiqueta · Etiqueta', exact: true })
  const lathe = sheet.getByRole('group', { name: 'Horas divididas de Serv Usinagem em Torno Convencional', exact: true })
  await lathe.waitFor()
  assert.equal(await lathe.getByLabel('Horas noturna de Serv Usinagem em Torno Convencional', { exact: true }).inputValue(), '2')
  await lathe.scrollIntoViewIfNeeded()
  await sheet.screenshot({ path: `${shots}/8-etiqueta-sabado-na-coluna-noturna.png` })

  assert.deepEqual(errors, [])
  console.log('Etiqueta pricing: Cobrar with Dividir horas, model chooser, model A priced by the hours with surcharge and gross profit, Etiqueta sheet columns, Acréscimos de hora passed.')
} finally {
  await browser.close()
  await fixture.close()
  await stock.drop()
}
