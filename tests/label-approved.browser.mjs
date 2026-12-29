import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// "Etiqueta aprovada" (2026-12-29): on the phone, Nilson corrects the hours and the material of a finished etiqueta and presses
// "Salvar orçamento"; the OS leaves "Não faturado" for its own block and filter. Marina (OPEN_OFFER_DEFAULT_CPFS) is told in the
// bell, the notice opens the window of the quote and she generates the PDF. Fictitious data.
process.env.OPEN_OFFER_DEFAULT_CPFS = '12345678902'
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Nilson' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/label-approved'
await mkdir(shots, { recursive: true })
const errors = []
async function signIn(cpf, options) {
  const page = await (await browser.newContext({ acceptDownloads: true, timezoneId: 'America/Bahia', ...options })).newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(cpf)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  return page
}
const chip = (page, name) => page.locator('.deadline-filters').getByRole('button', { name: new RegExp(`^${name}\\s*\\d+$`) })
const count = (page, name) => chip(page, name).locator('strong').innerText()
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method = 'GET', body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  await api('/admins', 'POST', { name: 'Marina', birthDate: '1990-01-01', cpf: '12345678902', email: 'marina@example.invalid', password: env.DEMO_ADMIN_PASSWORD })
  const open = async (service, labelNumber, stages) => {
    const offer = (await api('/offers', 'POST', { ...offerDraft, company: 'Cliente de Arames', service, labelNumber, quantity: 4 })).data.item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 12, unitPrice: 20 }], laborEntries: [], kind: 'service', stages })
    await api(`/offers/${offer.id}/finish`, 'POST', {})
    return (await api(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  const label = await open('Eixo e engrenagem', '8500', ['turning', 'cut-bend'])
  const other = await open('Bucha de bronze', '8501', ['turning'])
  const operations = (await api('/operations/orders')).data.items
  await fixture.mutateStore((store) => {
    for (const code of [label.code, other.code]) {
      const { operation } = operations.find((item) => item.code === code)
      store.orders.find((item) => item.code === code).operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-13T17:43:00Z', completionAcknowledgedAt: null, activeSession: null, stageTimeMs: Object.fromEntries(operation.stages.map((stage, index) => [stage.key, [6.89, 6.15][index] * 3600000])) }
    }
  })

  // Marina is at her desk, on another screen.
  const marina = await signIn('12345678902', { viewport: { width: 1366, height: 768 } })
  const nilson = await signIn(env.DEMO_ADMIN_CPF, { viewport: { width: 430, height: 873 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

  // The phone: the new filter, still empty, after Faturado.
  await nilson.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  await openSidebarItem(nilson, 'Serviços em andamento')
  const waiting = nilson.locator('.admin-invoice-block--waiting'), approved = nilson.locator('.admin-invoice-block--approved')
  await waiting.locator('tbody tr').filter({ hasText: label.code }).waitFor()
  assert.deepEqual([await count(nilson, 'Não faturado'), await count(nilson, 'Etiqueta aprovada')], ['2', '0'])
  assert.match(await nilson.locator('.deadline-filters button').last().innerText(), /Etiqueta aprovada/)
  assert.equal(await approved.count(), 0, 'without any, there is no block')
  await waiting.locator('tbody tr').filter({ hasText: label.code }).getByRole('button', { name: 'Não faturado', exact: true }).click()

  let modal = nilson.getByRole('dialog', { name: `Não faturado · ${label.code}`, exact: true })
  // Inside the window's own scroll, between its title and its buttons.
  const onScreen = (target) => target.evaluate((item) => { const box = item.getBoundingClientRect(), area = item.closest('.payable-modal-body').getBoundingClientRect(); return box.top >= area.top - 1 && box.bottom <= area.bottom + 1 })
  const save = (scope) => scope.getByRole('button', { name: 'Salvar orçamento', exact: true })
  await save(modal).waitFor()
  const footer = await modal.locator('footer button').allInnerTexts()
  assert.deepEqual(footer.map((text) => text.trim()), ['Fechar', 'Salvar orçamento', 'Gerar orçamento', 'Enviar por e-mail', 'Concluir OS'])
  const fields = nilson.locator('.label-quote-modal input[aria-label^="Horas a cobrar de"]')
  assert.equal(await fields.count(), 2)
  await nilson.screenshot({ path: `${shots}/phone-before.png` })

  // Something missing is said and nothing is saved.
  await fields.nth(0).fill('')
  await save(modal).click()
  assert.match(await modal.getByRole('alert').innerText(), /informe as horas a cobrar/)
  assert.ok(await onScreen(modal.getByRole('alert')), 'the error is scrolled into view')
  // Hours and material in one go, without "Salvar horas" and "Salvar material".
  await fields.nth(0).fill('7')
  await fields.nth(1).fill('6,3')
  await modal.getByLabel('Quantidade usada de Aço SAE 1045', { exact: true }).fill('10')
  await save(modal).click()
  modal = nilson.getByRole('dialog', { name: `Etiqueta aprovada · ${label.code}`, exact: true })
  const saved = modal.getByText('Orçamento salvo. A OS está em “Etiqueta aprovada”.', { exact: true })
  await saved.waitFor()
  assert.ok(await onScreen(saved), 'the confirmation is scrolled into view')
  assert.match(await modal.innerText(), /Orçamento salvo por NILSON em .+\. Falta gerar o PDF e enviar por e-mail\./)
  assert.deepEqual([await save(modal).isDisabled(), await modal.getByRole('button', { name: 'Gerar orçamento', exact: true }).isDisabled()], [true, false])
  assert.equal(await modal.getByRole('alert').count(), 0)
  assert.ok(await noSideScroll(nilson))
  await nilson.screenshot({ path: `${shots}/phone-saved.png` })
  await modal.locator('.label-quote-total').scrollIntoViewIfNeeded()
  assert.equal(new Set(await modal.locator('.label-quote-total td:not(:first-child)').evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)))).size, 1, 'the three totals in one line')
  await nilson.screenshot({ path: `${shots}/phone-total.png` })
  // Changing it again: what the partial button undoes is said beside it.
  await fields.nth(0).fill('8')
  await modal.getByText(/Salvar somente esta parte devolve a etiqueta para “Não faturado”/).waitFor()
  assert.equal(await save(modal).isDisabled(), false)
  await fields.nth(0).fill('7')
  assert.equal(await save(modal).isDisabled(), true)
  await modal.getByRole('button', { name: 'Fechar', exact: true }).click()

  // Out of "Não faturado", in its own block, and the filter shows only it.
  const row = approved.locator('tbody tr').filter({ hasText: label.code })
  await row.waitFor()
  assert.deepEqual([await count(nilson, 'Não faturado'), await count(nilson, 'Etiqueta aprovada'), await count(nilson, 'Todos')], ['1', '1', '2'])
  assert.equal(await waiting.locator('tbody tr').filter({ hasText: label.code }).count(), 0)
  assert.match(await row.innerText(), /Aprovada em \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\s+NILSON[\s\S]*Gerar o PDF do orçamento/)
  await chip(nilson, 'Etiqueta aprovada').click()
  assert.deepEqual([await waiting.count(), await nilson.locator('.admin-os-table').count(), await approved.locator('tbody tr').count()], [0, 0, 1])
  assert.ok(await noSideScroll(nilson))
  await nilson.screenshot({ path: `${shots}/phone-filter.png`, fullPage: true })
  await nilson.context().close()

  // Marina: the bell tells, and the notice opens the window on its filter.
  const bell = marina.getByRole('button', { name: 'Notificações', exact: true })
  await bell.locator('.notifications-count').waitFor()
  await bell.click()
  const notice = marina.locator('.notifications-popup button').filter({ hasText: 'Etiqueta aprovada' })
  await notice.waitFor()
  assert.match(await notice.innerText(), new RegExp(`Orçamento da etiqueta 8500 salvo · CLIENTE DE ARAMES[\\s\\S]*${label.code} · Nilson`, 'i'))
  assert.equal(await notice.count(), 1)
  await marina.screenshot({ path: `${shots}/bell.png` })
  await notice.click()
  const desk = marina.getByRole('dialog', { name: `Etiqueta aprovada · ${label.code}`, exact: true })
  await desk.waitFor()
  assert.deepEqual(await desk.locator('input[aria-label^="Horas a cobrar de"]').evaluateAll((items) => items.map((item) => item.value)), ['7', '6,3'])
  assert.equal(await desk.getByLabel('Quantidade usada de Aço SAE 1045', { exact: true }).inputValue(), '10')
  await marina.screenshot({ path: `${shots}/desk-window.png` })
  const boxes = await desk.locator('footer button').evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)))
  assert.equal(new Set(boxes).size, 1, 'the five buttons in one line on the computer')

  // She generates the PDF; the etiqueta stays approved, now waiting for the e-mail.
  await desk.getByRole('button', { name: 'Gerar orçamento', exact: true }).click()
  await marina.getByRole('dialog', { name: 'Escolha o modelo do orçamento', exact: true }).locator('.proposal-model-card--etiqueta').click()
  const quote = marina.getByRole('dialog', { name: 'Orçamento da etiqueta · Etiqueta', exact: true })
  const lines = quote.getByLabel(/^Linha da planilha para/)
  await quote.getByLabel('Requisitante', { exact: true }).fill('Joaci')
  for (const line of await lines.all()) if (!await line.inputValue()) await line.selectOption({ index: 1 })
  const download = marina.waitForEvent('download')
  await quote.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  assert.equal((await download).suggestedFilename(), 'Etiqueta-8500.pdf')
  await quote.waitFor({ state: 'hidden' })
  assert.equal((await api(`/orders/${label.code}/label-quote`)).data.approved.byName, 'Nilson')
  await desk.getByRole('button', { name: 'Fechar', exact: true }).click()
  const deskRow = marina.locator('.admin-invoice-block--approved tbody tr').filter({ hasText: label.code })
  await deskRow.filter({ hasText: 'Enviar o orçamento por e-mail' }).waitFor()
  assert.equal(await chip(marina, 'Etiqueta aprovada').getAttribute('class'), 'selected', 'the notice opened its filter')
  assert.equal(await marina.locator('.admin-invoice-block--waiting').count(), 0)
  await fixture.mutateStore((store) => { store.offers.find((item) => item.id === label.offerId).proposalEmails = [{ id: 'sent', sentAt: new Date(Date.now() + 1000).toISOString(), sentByName: 'Marina', to: ['comprador@example.invalid'], subject: 'MEDIÇÃO', attachments: [{ name: 'Etiqueta-8500.pdf' }] }] })
  await marina.reload()
  await marina.locator('.sidebar').waitFor()
  await openSidebarItem(marina, 'Serviços em andamento')
  await deskRow.filter({ hasText: 'Anexar a NF-e' }).waitFor()
  await chip(marina, 'Todos').click()
  await marina.locator('.admin-invoice-block--waiting').waitFor()
  await marina.screenshot({ path: `${shots}/panel.png`, fullPage: true })

  // Exportar takes the block as a part of the file, with its status.
  const exported = marina.waitForRequest((request) => request.url().endsWith('/api/service-list/export'))
  await marina.getByRole('button', { name: /^Exportar/ }).first().click()
  const option = marina.getByRole('menuitem', { name: /PDF simplificado/ })
  if (await option.count()) await option.click()
  const { sections } = (await exported).postDataJSON()
  assert.deepEqual(sections.map((section) => [section.name, section.rows.map((item) => [item.code, item.status])]).filter(([, rows]) => rows.length), [['Não faturado', [[other.code, 'Não faturado']]], ['Etiqueta aprovada', [[label.code, 'Etiqueta aprovada']]]])

  // The history of Ver OS says it in words.
  await deskRow.getByRole('button', { name: 'Ver OS', exact: true }).click()
  await marina.locator('.os-history-trigger').click()
  await marina.getByText('Orçamento da etiqueta salvo', { exact: true }).first().waitFor()
  assert.equal(await marina.getByText('label_quote_generated').count(), 0)
  await marina.getByText('Orçamento da etiqueta gerado', { exact: true }).first().waitFor()
  await marina.screenshot({ path: `${shots}/history.png` })
  await marina.getByRole('button', { name: 'Fechar histórico', exact: true }).click()

  // The switch of Configurações, on for her. Modo de exibição (the TV): no filter and no block.
  await openSidebarItem(marina, 'Serviços em andamento')
  await marina.getByRole('button', { name: 'Modo de exibição', exact: true }).click()
  await marina.waitForFunction(() => document.fullscreenElement?.classList.contains('admin-os-main'))
  await marina.locator('.admin-invoice-block--approved').waitFor({ state: 'detached' })
  assert.equal(await chip(marina, 'Etiqueta aprovada').count(), 0)
  await marina.getByRole('button', { name: 'Sair do modo de exibição', exact: true }).click()

  // The dark theme, for the colors of the block.
  await marina.evaluate(() => fetch('/api/account/appearance', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token')}` }, body: JSON.stringify({ theme: 'dark' }) }))
  await marina.reload()
  await marina.locator('.sidebar').waitFor()
  await openSidebarItem(marina, 'Serviços em andamento')
  await deskRow.waitFor()
  await marina.screenshot({ path: `${shots}/panel-dark.png`, fullPage: true })

  assert.deepEqual(errors, [])
  console.log('Etiqueta aprovada: saved on the phone, own block and filter, bell of the configured CPF, PDF, export and history passed.')
} finally {
  await browser.close()
  await fixture.close()
}
