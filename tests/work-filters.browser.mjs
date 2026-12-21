import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Filtros avançados (2026-12-15) on Ofertas e serviços, Serviços em andamento and Serviços concluídos, and the Exportar of
// the services: the window (live count, problems typed, outside click), the chips with their "×", the filters kept with
// the tabs and the search, and the files following the screen. Fictitious data only.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const folder = 'test-results/work-filters'
await mkdir(folder, { recursive: true })
const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString()
const pdfText = async (path) => {
  const document = await getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true }).promise
  let text = ''
  for (let number = 1; number <= document.numPages; number++) text += ` ${(await (await document.getPage(number)).getTextContent()).items.map((item) => item.str).join(' ')}`
  return text
}

async function createOrder(service, stages) {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages, kind: 'service' })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 100 } })
  const result = await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(result.status, 201, JSON.stringify(result.data))
  return { offer, order: result.data.item }
}

try {
  const lathe = await createOrder('Eixo com tornearia e fresa', ['turning', 'milling'])
  const paint = await createOrder('Bucha só pintura', ['painting'])
  const noted = await createOrder('Flange com nota de entrada', ['turning'])
  const done = await createOrder('Polia concluída', ['turning'])
  const withoutOrder = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Oferta ainda sem OS' })).data.item
  // The OS of the painting goes to Externo in Ver OS (each switch is kept).
  assert.equal((await fixture.adminRequest(`/orders/${paint.order.code}/location`, 'PUT', { location: 'external' })).status, 200)
  const operations = (await fixture.request('/operations/orders', 'GET', undefined, fixture.admin)).data.items
  await fixture.mutateStore((store) => {
    const order = (code) => store.orders.find((item) => item.code === code)
    const offer = (id) => store.offers.find((item) => item.id === id)
    for (const [entry, margin] of [[lathe, 15], [paint, 30], [noted, 7], [done, 8]]) { order(entry.order.code).proposal.margin = margin; offer(entry.offer.id).proposal.margin = margin }
    Object.assign(order(noted.order.code), { entryInvoiceNumber: 'NE-9' })
    offer(paint.offer.id).proposalEmails = [{ id: 'e1', sentAt: daysAgo(5), sentByName: 'ANA', to: ['compras@example.invalid'], cc: [], subject: 'Proposta', attachments: [] }]
    const finished = order(done.order.code)
    finished.operation = { ...operations.find((item) => item.code === done.order.code).operation, status: 'completed', startedAt: daysAgo(3), completedAt: daysAgo(2), completionAcknowledgedAt: daysAgo(2), activeSession: null }
  })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia', acceptDownloads: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const go = async (name) => {
    const item = page.locator('.sidebar').getByRole('button', { name, exact: true })
    if (!await item.isVisible()) await page.locator('.sidebar').getByRole('button', { name: 'Operação', exact: true }).click()
    await item.click()
  }

  // ---------- Ofertas e serviços.
  await go('Ofertas e serviços')
  const offerRows = page.locator('.offers-table-row:not(.offers-table-header)')
  await offerRows.first().waitFor()
  const offerCodes = async () => (await offerRows.locator('.offer-piece > span:not(.work-number)').allInnerTexts()).map((text) => text.trim()).filter((text) => /^OF-/.test(text)).sort()
  assert.equal((await offerCodes()).length, 5)
  const filtersButton = page.locator('.offers-board').getByRole('button', { name: /^Filtros/ })
  await filtersButton.click()
  const dialog = page.getByRole('dialog', { name: 'Filtros avançados' })
  await dialog.waitFor()
  const preview = dialog.locator('.work-filter-preview')
  assert.equal(await preview.innerText(), '5 resultados')
  await dialog.getByRole('button', { name: 'Tornearia', exact: true }).click()
  assert.equal(await preview.innerText(), '3 resultados', 'the count follows what is chosen')
  await dialog.getByLabel('Margem de lucro: mínimo').fill('5')
  await dialog.getByLabel('Margem de lucro: máximo').fill('10')
  assert.equal(await preview.innerText(), '2 resultados')
  await page.screenshot({ path: `${folder}/janela-ofertas.png` })
  // Typed wrong: said, and nothing applied.
  await dialog.getByLabel('Margem de lucro: mínimo').fill('12')
  await dialog.getByRole('alert').filter({ hasText: 'Margem de lucro: o mínimo é maior que o máximo.' }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Aplicar filtros' }).isDisabled(), true)
  await dialog.getByLabel('Margem de lucro: mínimo').fill('5')
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await offerCodes(), [noted.offer.code, done.offer.code].sort())
  const chips = page.locator('.offers-board .work-filter-chips')
  assert.deepEqual(await chips.locator('.work-filter-chip').allInnerTexts(), ['Margem de lucro: 5% a 10%', 'Etapa: Tornearia'])
  assert.match(await filtersButton.innerText(), /Filtros\s*2/)
  // With the tab and the search: they add up.
  await page.getByLabel('Buscar ofertas', { exact: true }).fill('flange')
  assert.deepEqual(await offerCodes(), [noted.offer.code])
  const [simple] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('.offers-export').getByRole('button', { name: 'Exportar' }).click(); await page.getByRole('menuitem', { name: 'PDF simplificado' }).click() })()])
  await simple.saveAs(`${folder}/ofertas.pdf`)
  const offersPdf = await pdfText(`${folder}/ofertas.pdf`)
  assert.ok(offersPdf.includes(noted.offer.code) && !offersPdf.includes(lathe.offer.code), offersPdf)
  assert.match(offersPdf, /Filtros: Margem de lucro: 5% a 10% · Etapa: Tornearia/)
  await page.getByLabel('Buscar ofertas', { exact: true }).fill('')
  await page.screenshot({ path: `${folder}/ofertas-filtradas.png` })
  // Each chip comes off alone; Limpar filtros takes them all.
  await chips.getByRole('button', { name: 'Tirar o filtro Margem de lucro: 5% a 10%' }).click()
  assert.deepEqual(await offerCodes(), [lathe.offer.code, noted.offer.code, done.offer.code].sort())
  await chips.getByRole('button', { name: 'Limpar filtros' }).click()
  assert.equal((await offerCodes()).length, 5)
  assert.equal(await chips.count(), 0)
  // "Sem OS" finds the offer still without one; the window closes on a click outside, as the others.
  await filtersButton.click()
  await dialog.getByRole('radiogroup', { name: 'OS gerada' }).getByRole('radio', { name: 'Não' }).click()
  assert.equal(await preview.innerText(), '1 resultado')
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await offerCodes(), [withoutOrder.code])
  await filtersButton.click()
  await page.mouse.click(4, 4)
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await offerCodes(), [withoutOrder.code], 'closing outside changes nothing')
  await chips.getByRole('button', { name: 'Limpar filtros' }).click()
  // "Proposta enviada por e-mail": Sim is the offer whose proposal went by the portal's e-mail, Não the others.
  await filtersButton.click()
  const emailed = dialog.getByRole('radiogroup', { name: 'Proposta enviada por e-mail' })
  assert.deepEqual(await emailed.getByRole('radio').allInnerTexts(), ['Todos', 'Sim', 'Não'])
  await emailed.getByRole('radio', { name: 'Sim' }).click()
  assert.equal(await preview.innerText(), '1 resultado')
  await emailed.getByRole('radio', { name: 'Não' }).click()
  assert.equal(await preview.innerText(), '4 resultados')
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await offerCodes(), [lathe.offer.code, noted.offer.code, done.offer.code, withoutOrder.code].sort())
  assert.deepEqual(await chips.locator('.work-filter-chip').allInnerTexts(), ['Proposta não enviada por e-mail'])
  await chips.getByRole('button', { name: 'Limpar filtros' }).click()
  // "Tipo de serviço" (2026-12-21): the offer follows its OS switched to Externo.
  await filtersButton.click()
  const location = dialog.getByRole('combobox', { name: 'Tipo de serviço' })
  assert.deepEqual(await location.locator('option').allInnerTexts(), ['Todos', 'Interno', 'Externo'])
  await location.selectOption('Externo')
  assert.equal(await preview.innerText(), '1 resultado')
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await offerCodes(), [paint.offer.code])
  assert.deepEqual(await chips.locator('.work-filter-chip').allInnerTexts(), ['Tipo de serviço: Externo'])
  await chips.getByRole('button', { name: 'Limpar filtros' }).click()

  // ---------- Serviços em andamento: the filters and the export.
  await go('Serviços em andamento')
  await page.getByRole('heading', { name: 'Painel de serviços em andamento' }).waitFor()
  const serviceRows = page.locator('.admin-os-table tbody tr')
  await serviceRows.first().waitFor()
  const serviceCodes = async () => (await serviceRows.locator('td:first-child small').allInnerTexts()).map((text) => text.match(/OS-\d{4}-\d{4}/)?.[0]).filter(Boolean)
  assert.deepEqual((await serviceCodes()).sort(), [lathe.order.code, paint.order.code, noted.order.code].sort())
  const tools = page.locator('.admin-os-list-tools')
  await tools.getByRole('button', { name: /^Filtros/ }).click()
  await dialog.waitFor()
  assert.deepEqual(await dialog.getByRole('combobox', { name: /^Data/ }).locator('option').allInnerTexts(), ['Data da solicitação', 'Inserção no sistema', 'Criação da cotação', 'Criação da OS', 'Prazo solicitado', 'Prazo de entrega acordado'])
  await dialog.getByRole('radiogroup', { name: 'Nota de entrada' }).getByRole('radio', { name: 'Com' }).click()
  assert.equal(await preview.innerText(), '1 resultado')
  await page.screenshot({ path: `${folder}/janela-servicos.png` })
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await serviceCodes(), [noted.order.code])
  assert.deepEqual(await tools.locator('.work-filter-chip').allInnerTexts(), ['Com nota de entrada'])
  const exported = async (option) => {
    await tools.getByRole('button', { name: 'Exportar' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: option, exact: true }).click()])
    await tools.getByRole('button', { name: 'Exportar' }).waitFor()
    return download
  }
  assert.deepEqual(await (async () => { await tools.getByRole('button', { name: 'Exportar' }).click(); const names = await page.getByRole('menuitem').allInnerTexts(); await page.keyboard.press('Escape'); return names })(), ['PDF completo', 'PDF simplificado', 'PNG'])
  const servicesSimple = await exported('PDF simplificado')
  assert.equal(servicesSimple.suggestedFilename(), 'Serviços em andamento (simplificado).pdf')
  await servicesSimple.saveAs(`${folder}/andamento-simplificado.pdf`)
  const simpleText = await pdfText(`${folder}/andamento-simplificado.pdf`)
  assert.ok(simpleText.includes(noted.order.code) && !simpleText.includes(lathe.order.code), simpleText)
  assert.match(simpleText, /Filtros: Com nota de entrada/)
  await tools.getByRole('button', { name: 'Limpar filtros' }).click()
  // "Tipo de serviço": Interno and Externo, as the OS is now.
  await tools.getByRole('button', { name: /^Filtros/ }).click()
  // The count has the blocks below the table too: the two in production and the one finished, still to be invoiced.
  await dialog.getByRole('combobox', { name: 'Tipo de serviço' }).selectOption('Interno')
  assert.equal(await preview.innerText(), '3 resultados')
  await dialog.getByRole('combobox', { name: 'Tipo de serviço' }).selectOption('Externo')
  assert.equal(await preview.innerText(), '1 resultado')
  await dialog.getByRole('combobox', { name: 'Tipo de serviço' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/janela-tipo-de-servico.png` })
  await dialog.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await serviceCodes(), [paint.order.code])
  assert.deepEqual(await tools.locator('.work-filter-chip').allInnerTexts(), ['Tipo de serviço: Externo'])
  await tools.getByRole('button', { name: 'Limpar filtros' }).click()
  // The order of the column chosen.
  const codeHeader = page.locator('.admin-os-table thead').getByRole('button', { name: 'OS / Serviço' })
  await codeHeader.click()
  const shown = await serviceCodes()
  assert.deepEqual(shown, [...shown].sort().reverse(), 'the largest code first')
  const servicesFull = await exported('PDF completo')
  assert.equal(servicesFull.suggestedFilename(), 'Serviços em andamento.pdf')
  await servicesFull.saveAs(`${folder}/andamento-completo.pdf`)
  const fullText = await pdfText(`${folder}/andamento-completo.pdf`)
  const positions = shown.map((code) => fullText.indexOf(code))
  assert.ok(positions.every((at) => at >= 0))
  assert.deepEqual([...positions].sort((left, right) => left - right), positions, 'in the order of the screen')
  assert.match(fullText, /Ordem: OS \/ Serviço \(decrescente\)/)
  for (const value of ['Valor da OS', 'Margem', 'Etapas', 'TORNEARIA']) assert.ok(fullText.includes(value), value)
  await (await exported('PDF simplificado')).saveAs(`${folder}/andamento-todas.pdf`)
  // One OS, one page: one picture (a longer list gives one per page, downloaded one after the other).
  await page.getByLabel('Buscar serviços', { exact: true }).fill(noted.order.code)
  await page.waitForFunction(() => document.querySelectorAll('.admin-os-table tbody tr').length === 1)
  const picture = await exported('PNG')
  assert.equal(picture.suggestedFilename(), 'Serviços em andamento.png')
  await picture.saveAs(`${folder}/andamento.png`)
  assert.equal((await readFile(`${folder}/andamento.png`)).readUInt32BE(16), 3840)
  await page.getByLabel('Buscar serviços', { exact: true }).fill('')

  // ---------- Serviços concluídos.
  await go('Serviços concluídos')
  await page.getByRole('heading', { name: 'Serviços concluídos' }).waitFor()
  await serviceRows.first().waitFor()
  assert.deepEqual(await serviceCodes(), [done.order.code])
  await tools.getByRole('button', { name: /^Filtros/ }).click()
  assert.ok((await dialog.getByRole('combobox', { name: /^Data/ }).locator('option').allInnerTexts()).includes('Conclusão da OS'))
  await dialog.getByRole('combobox', { name: /^Data/ }).selectOption('completed')
  await dialog.locator('.work-filter-dates input[type="date"]').first().fill(new Date(Date.now() - 86400000 * 30).toISOString().slice(0, 10))
  assert.equal(await preview.innerText(), '1 resultado')
  await dialog.locator('.work-filter-dates input[type="date"]').first().fill(new Date(Date.now() + 86400000).toISOString().slice(0, 10))
  assert.equal(await preview.innerText(), '0 resultados')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  const completed = await exported('PDF simplificado')
  assert.equal(completed.suggestedFilename(), 'Serviços concluídos (simplificado).pdf')
  await completed.saveAs(`${folder}/concluidos.pdf`)
  assert.ok((await pdfText(`${folder}/concluidos.pdf`)).includes(done.order.code))
  await page.screenshot({ path: `${folder}/concluidos.png` })

  // Dark theme and phone.
  await go('Serviços em andamento')
  await serviceRows.first().waitFor()
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await tools.getByRole('button', { name: /^Filtros/ }).click()
  await page.screenshot({ path: `${folder}/janela-escuro.png` })
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing past the right edge')
  await tools.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/celular-ferramentas.png` })
  await tools.getByRole('button', { name: /^Filtros/ }).click()
  await page.screenshot({ path: `${folder}/celular-janela.png` })
  const box = await dialog.boundingBox()
  assert.ok(box.width <= 391, `the window fits the phone (${box.width})`)
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('work-filters: ok')
} finally {
  await browser.close()
  await fixture.close()
}
