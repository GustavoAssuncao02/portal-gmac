import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Operação › Orçamentos Nestlé (2026-12-12): the whole sheet fits the window (HD, Full HD and 4K), the last quote stands out
// with the ones before below it and the "i" that opens each PDF, the PDC and the Status are filled in on the sheet, and the
// search looks at everything. People and numbers are made up.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Pessoa do Escritório' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const folder = 'test-results/nestle-quotes'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const errors = []

try {
  await (await fixture.serverModule('stageCatalog.js')).ensureStageCatalog()
  const machine = (await fixture.adminRequest('/machines', 'POST', { name: 'Centro de usinagem', type: 'CNC', sector: 'Usinagem', hourlyRate: 100 })).data.item
  const services = ['Conjunto de peças para alinhamento do empurrador da linha dois', 'Tampa do recipiente', 'Eixo da cadeia', 'Rolete de alinhamento com colar e base de fixação', 'Base de reforço', 'Prensa da garra', 'Guia de caixa', 'Stop de caixa', 'Eixo de fixação', 'Peça de nylon para rolete', 'Ajustador de rolete', 'Suporte do sensor']
  const offers = []
  const generate = async (offer) => {
    const { draft } = (await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=nestle&value=0`)).data
    const result = await fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'nestle', document: draft, option: { key: 'A', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    return result.data.item.proposal.document.number
  }
  const send = (offer) => fixture.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    item.proposalEmails = [...(item.proposalEmails || []), { id: `${item.code}-${item.proposal.document.number}`, sentAt: new Date().toISOString(), sentByName: 'PESSOA DO ESCRITÓRIO', from: 'a@example.invalid', to: ['b@example.invalid'], cc: [], subject: 'Cotação', message: '', attachments: [{ id: 'a1', name: `FS-3055-${item.proposal.document.number}.pdf`, proposal: true, type: 'application/pdf', data: 'JVBERi0xLjQK' }] }]
  })
  for (const [index, service] of services.entries()) {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, cnpj: '60.409.075/0120-88', company: 'Nestlé de teste', labelNumber: '', quantity: 1, service, requesters: [index % 2 ? 'Solicitante Um' : 'Solicitante de Nome Comprido'] })).data.item
    const stages = index % 3 ? ['ct-nestle-fs-l11'] : ['ct-nestle-fs-l7', 'ct-nestle-fs-l9', 'ct-nestle-fs-l11']
    const planned = await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { kind: 'service', description: offer.description, laborEntries: [], stages, stageTimes: Object.fromEntries(stages.map((stage, position) => [stage, (index + position + 1) * 60])), stageResources: Object.fromEntries(stages.map((stage) => [stage, { type: 'machine', id: machine.id }])), materials: [{ id: 'n1', name: 'Barra', contractRow: 'fs-m4', unit: 'kg', quantity: index + 20, unitPrice: 19.97 }] })
    assert.equal(planned.status, 200, JSON.stringify(planned.data))
    offers.push({ ...offer, numbers: [await generate(offer)] })
    if (index !== 2) await send(offer)
  }
  // The fourth was quoted twice: the first one left, with other hours.
  const twice = offers[3]
  const stages = ['ct-nestle-fs-l7']
  await fixture.confirmedRequest(`/offers/${twice.id}/resources`, 'PUT', { kind: 'service', description: twice.description, laborEntries: [], stages, stageTimes: { [stages[0]]: 22.7 * 60 }, stageResources: { [stages[0]]: { type: 'machine', id: machine.id } }, materials: [] })
  twice.numbers.unshift(await generate(twice))
  await send(twice)
  assert.notEqual(twice.numbers[0], twice.numbers[1])
  const accepted = offers[4]
  accepted.orderCode = (await fixture.adminRequest(`/offers/${accepted.id}/accept`, 'POST')).data.item.code

  async function open(width, height, options = {}) {
    const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...options })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    const item = page.locator('.sidebar').getByRole('button', { name: 'Orçamentos Nestlé', exact: true })
    if (!await item.isVisible()) {
      const menu = page.getByRole('button', { name: 'Abrir menu' })
      if (await menu.isVisible()) await menu.click()
      if (!await item.isVisible()) await page.locator('.sidebar').getByRole('button', { name: 'Operação', exact: true }).click()
    }
    await item.click()
    await page.locator('.nestle-table tbody tr').nth(services.length - 1).waitFor({ state: 'attached' })
    return page
  }

  // HD, Full HD and 4K: the nine columns and the toolbar inside the window, nothing scrolls but the rows, under the header.
  const wanted = { '1280x720': 6, '1366x768': 7, '1920x1080': 10, '3840x2160': services.length }
  for (const [size, least] of Object.entries(wanted)) {
    const [width, height] = size.split('x').map(Number)
    const page = await open(width, height)
    const seen = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      const root = document.documentElement, sheet = document.querySelector('.nestle-sheet'), area = sheet.getBoundingClientRect(), head = box('.nestle-table thead th')
      const cells = [...document.querySelectorAll('.nestle-table :is(th, td)')]
      return {
        page: [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight], sideways: sheet.scrollWidth - sheet.clientWidth,
        columns: document.querySelectorAll('.nestle-table th').length, right: Math.max(...[...document.querySelectorAll('.nestle-table th, .nestle-toolbar > *')].map((item) => item.getBoundingClientRect().right)), width: root.clientWidth,
        cut: cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.className),
        rows: [...document.querySelectorAll('.nestle-table tbody tr')].filter((row) => { const { top, bottom } = row.getBoundingClientRect(); return top >= head.bottom - 1 && bottom <= area.bottom + 1 }).length,
        toolbar: box('.nestle-toolbar').top < box('.admin-tools-heading h1').bottom, below: area.bottom <= box('.notes-fab').top, current: parseFloat(getComputedStyle(document.querySelector('.nestle-number strong')).fontSize), earlier: parseFloat(getComputedStyle(document.querySelector('.nestle-earlier small')).fontSize),
      }
    })
    assert.deepEqual([seen.page, seen.sideways, seen.columns, seen.cut], [[0, 0], 0, 9, []], `${size}: ${JSON.stringify(seen)}`)
    assert.ok(seen.right <= seen.width && seen.toolbar && seen.below, `${size}: ${JSON.stringify(seen)}`)
    assert.ok(seen.rows >= least, `${size}: ${seen.rows} linhas inteiras`)
    assert.ok(seen.current >= seen.earlier * 1.25, `${size}: a cotação atual é maior que as anteriores`)
    await page.screenshot({ path: `${folder}/${size}.png` })
    if (size === '1280x720') {
      await page.locator('.nestle-sheet').evaluate((sheet) => { sheet.scrollTop = sheet.scrollHeight })
      const [head, area] = await Promise.all([page.locator('.nestle-table thead th').first().boundingBox(), page.locator('.nestle-sheet').boundingBox()])
      assert.ok(Math.abs(head.y - area.y) <= 2, 'the header stays while the rows scroll')
      await page.screenshot({ path: `${folder}/${size}-fim.png` })
    }
    await page.context().close()
  }

  const page = await open(1366, 768)
  const row = (offer) => page.locator('.nestle-table tbody tr').filter({ hasText: offer.code })
  const codes = () => page.locator('.nestle-table tbody .nestle-codes button:first-child').allInnerTexts()
  const search = page.getByRole('searchbox', { name: 'Buscar nos orçamentos Nestlé' })
  // The last number on top, with the one before below it, smaller.
  assert.equal((await codes())[0], twice.code)
  assert.equal(await row(twice).locator('.nestle-number strong').innerText(), twice.numbers[0])
  assert.deepEqual(await row(twice).locator('.nestle-earlier small').allInnerTexts(), [twice.numbers[1]])
  assert.equal(await row(offers[2]).locator('.nestle-unsent').innerText(), 'Não enviada')
  assert.equal(await page.locator('.nestle-unsent').count(), 1)

  // The PDC: before the OS it waits in the offer, with it goes to the OS. Esc gives up; Enter saves; the row is marked.
  await row(offers[0]).getByRole('button', { name: /^Informar PDC/ }).click()
  await page.keyboard.type('999')
  await page.keyboard.press('Escape')
  assert.equal(await row(offers[0]).locator('.nestle-pdc').innerText(), 'Informar')
  for (const [offer, number, message] of [[offers[0], '4500000001', /No aceite da oferta/], [accepted, '4500000002', new RegExp(`salvo também na ${accepted.orderCode}`)]]) {
    await row(offer).getByRole('button', { name: /^Informar PDC/ }).click()
    await page.keyboard.type(number)
    await page.keyboard.press('Enter')
    // Without an OS yet, the acceptance opens with it (tests/main-quote.browser.mjs): here only the number is saved.
    if (offer === offers[0]) await page.getByRole('button', { name: 'Só salvar o PDC', exact: true }).click()
    await page.locator('.app-toast').filter({ hasText: message }).waitFor()
    assert.equal(await row(offer).locator('.nestle-pdc').innerText(), number)
    assert.equal(await row(offer).locator('.nestle-pdc span').evaluate((item) => Math.round(item.getBoundingClientRect().height / parseFloat(getComputedStyle(item).lineHeight))), 1, 'the ten digits in one line')
    assert.match(await row(offer).getAttribute('class'), /nestle-row--pdc/)
  }
  assert.equal((await fixture.adminRequest('/orders')).data.items.find((order) => order.code === accepted.orderCode).purchaseOrderNumber, '4500000002')
  // More than one PDC (2026-12-28): separated by a comma in the field, one per line on the sheet.
  const pdcField = async (offer) => { await row(offer).getByRole('button', { name: /^Alterar PDC/ }).click(); return row(offer).getByRole('textbox', { name: /^PDC da cotação/ }) }
  await (await pdcField(accepted)).fill('4500000002, 4500000003')
  assert.equal(await row(accepted).locator('.nestle-pdc-hint').innerText(), 'Mais de um: separar por vírgula')
  await page.screenshot({ path: `${folder}/pdc-varios-campo.png` })
  await page.keyboard.press('Enter')
  await page.locator('.app-toast').filter({ hasText: `PDC salvos também na ${accepted.orderCode}.` }).waitFor()
  assert.equal(await row(accepted).locator('.nestle-pdc').innerText(), '4500000002\n4500000003')
  assert.equal(await row(accepted).evaluate((line) => line.scrollWidth - line.clientWidth), 0)
  await page.screenshot({ path: `${folder}/pdc-varios.png` })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await pdcField(accepted)
  await page.screenshot({ path: `${folder}/pdc-varios-escuro.png` })
  await page.evaluate(() => { delete document.documentElement.dataset.theme })
  await (await row(accepted).getByRole('textbox', { name: /^PDC da cotação/ })).fill('4500000002')
  await page.keyboard.press('Enter')
  await row(accepted).locator('.nestle-pdc').filter({ hasText: /^4500000002$/ }).waitFor()
  // The Status: one box or the other, and a second click clears it.
  const mark = (offer, name) => row(offer).getByRole('button', { name, exact: true })
  const marks = async (offer) => [await mark(offer, 'Marcar P/A').getAttribute('aria-pressed'), await mark(offer, 'Marcar ✓').getAttribute('aria-pressed')].join()
  const marked = async (offer, name) => { await Promise.all([page.waitForResponse((response) => response.request().method() === 'PUT'), mark(offer, name).click()]); await page.waitForTimeout(80); return marks(offer) }
  assert.equal(await marked(offers[0], 'Marcar P/A'), 'true,false')
  assert.equal(await marked(offers[0], 'Marcar ✓'), 'false,true')
  assert.equal(await marked(offers[1], 'Marcar P/A'), 'true,false')
  assert.equal(await marked(offers[1], 'Marcar P/A'), 'false,false')
  await page.screenshot({ path: `${folder}/preenchida.png` })

  // The search: hours and material of the client's order, an earlier quote, the PDC, a name, the OS; and the filters.
  const found = async (query) => { await search.fill(query); await page.waitForTimeout(60); return codes() }
  assert.deepEqual(await found('12h 31kg'), [offers[11].code])
  assert.deepEqual(await found('22,7h'), [twice.code])
  assert.deepEqual(await found('23kg'), [twice.code], 'what only the earlier quote had')
  assert.match(await row(twice).locator('.nestle-found').innerText(), new RegExp(`Está na cotação anterior ${twice.numbers[1]}: .*\\(4\\) 23 kg`))
  assert.equal(await row(twice).locator('.nestle-earlier--found').innerText(), twice.numbers[1])
  await page.screenshot({ path: `${folder}/busca-cotacao-anterior.png` })
  assert.deepEqual(await found('4500000002'), [accepted.code])
  assert.deepEqual(await found(accepted.orderCode), [accepted.code])
  assert.deepEqual(await found('nylon'), [offers[9].code])
  assert.deepEqual(await found('não enviada'), [offers[2].code])
  assert.equal((await found('COMPRIDO')).length, 6)
  assert.deepEqual(await found('nada disso'), [])
  assert.match(await page.locator('.nestle-empty').innerText(), /Nenhum orçamento encontrado/)
  await search.fill('')
  const filter = (name) => page.getByRole('group', { name: 'Filtros' }).getByRole('button', { name })
  await filter(/^Com PDC/).click()
  assert.deepEqual((await codes()).sort(), [offers[0].code, accepted.code].sort())
  // The Excel has what is on the screen.
  const exported = async (kind) => {
    await page.getByRole('button', { name: 'Exportar' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: kind }).click()])
    await page.getByRole('button', { name: 'Exportar' }).waitFor()
    return download
  }
  const download = await exported(/^Excel/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(await download.path())
  assert.deepEqual([4, 5].map((number) => workbook.worksheets[0].getRow(number).getCell(8).text).sort(), ['4500000001', '4500000002'])
  assert.equal(workbook.worksheets[0].rowCount, 5)
  // The Status adds to the filter above (2026-12-14); the PDF and the PNG have the same rows.
  await filter('Marcados com ✓: 1').click()
  assert.deepEqual(await codes(), [offers[0].code])
  assert.deepEqual([await filter(/^Com PDC/).getAttribute('aria-pressed'), await filter('Marcados com ✓: 1').getAttribute('aria-pressed')], ['true', 'true'])
  await page.getByRole('button', { name: 'Exportar' }).click()
  await page.screenshot({ path: `${folder}/filtros-e-exportar.png` })
  await page.keyboard.press('Escape')
  const sheetPdf = await exported(/^PDF/)
  assert.equal(sheetPdf.suggestedFilename(), 'Pedidos de orçamento - Nestlé.pdf')
  await sheetPdf.saveAs(`${folder}/planilha.pdf`)
  const started = Date.now(), picture = await exported(/^Imagem/)
  console.log(`PNG em 4K: ${Date.now() - started} ms`)
  assert.equal(picture.suggestedFilename(), 'Pedidos de orçamento - Nestlé.png')
  await picture.saveAs(`${folder}/planilha.png`)
  const png = await readFile(`${folder}/planilha.png`)
  assert.equal(png.readUInt32BE(16), 3840, 'the picture is 4K wide')
  await filter('Marcados com P/A: 0').click()
  assert.deepEqual(await codes(), [], 'one mark or the other')
  assert.equal(await page.getByRole('button', { name: 'Exportar' }).isDisabled(), true)
  await filter(/^Todas/).click()
  assert.equal((await codes()).length, services.length, 'Todas clears the Status too')

  // The "i": each quote with its own PDF, to see and to download.
  await row(twice).getByRole('button', { name: 'Ver as cotações anteriores' }).click()
  const window = page.getByRole('dialog')
  for (const number of twice.numbers) await window.getByRole('button', { name: `Ver o PDF da cotação ${number}` }).waitFor()
  await page.screenshot({ path: `${folder}/cotacoes.png` })
  await window.getByRole('button', { name: `Ver o PDF da cotação ${twice.numbers[1]}` }).click()
  const preview = page.getByRole('dialog', { name: `FS-3055-${twice.numbers[1]}.pdf`, exact: true })
  await preview.locator('iframe').waitFor()
  const [quotePdf] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Baixar', exact: true }).click()])
  assert.equal(quotePdf.suggestedFilename(), `FS-3055-${twice.numbers[1]}.pdf`)
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await window.waitFor({ state: 'detached' })

  // The PDC typed here is already in the window of the acceptance.
  const nav = (name) => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
  await nav('Ofertas e serviços')
  await page.locator('.offers-table-row').filter({ hasText: offers[0].code }).getByRole('button', { name: /Aceitar Oferta/ }).click()
  const acceptance = page.getByRole('dialog', { name: 'Tem certeza que deseja aceitar a oferta?', exact: true })
  assert.equal(await acceptance.getByLabel('Nº do pedido de compra').inputValue(), '4500000001')
  await page.screenshot({ path: `${folder}/aceite.png` })
  await page.keyboard.press('Escape')
  await acceptance.waitFor({ state: 'detached' })

  // A quote that never left keeps its number when made again, and the form offers the next one; the code opens the offer.
  await nav('Orçamentos Nestlé')
  await row(offers[2]).getByRole('button', { name: offers[2].code }).click()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.locator('.proposal-card').first().click()
  await page.getByRole('button', { name: /^Gerar (nova )?proposta em PDF/ }).click()
  await page.getByRole('button', { name: 'Gerar nova proposta', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Proposta · Nestlé (FS-3055)', exact: true })
  const number = form.getByLabel(/^Nº da solicitação/)
  assert.equal(await number.inputValue(), offers[2].numbers[0])
  assert.match(await form.locator('.proposal-number-kept').innerText(), /^Mesmo número: a cotação anterior não foi enviada pelo portal/)
  await page.screenshot({ path: `${folder}/mesmo-numero.png` })
  await form.locator('.proposal-number-kept button').click()
  assert.equal(await number.inputValue(), String(Number(twice.numbers[0]) + 1))
  assert.equal(await form.locator('.proposal-number-kept').count(), 0)
  await page.context().close()

  // The dark modes keep the empty boxes and the mark of the PDC in sight; the tablet keeps the table; the phone has cards.
  const tablet = await open(1180, 820)
  assert.equal(await tablet.locator('.nestle-sheet').evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth), 0)
  await tablet.screenshot({ path: `${folder}/ipad.png` })
  await tablet.evaluate(() => { document.documentElement.dataset.theme = 'dark'; document.documentElement.dataset.tone = 'black' })
  await tablet.screenshot({ path: `${folder}/ipad-escuro.png` })
  await tablet.context().close()
  const phone = await open(390, 844, { hasTouch: true, isMobile: true })
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0)
  const card = phone.locator('.nestle-table tbody tr').filter({ hasText: offers[0].code })
  assert.equal(await phone.locator('.nestle-table thead').isVisible(), false)
  assert.equal(await card.locator('.nestle-col-pdc').evaluate((cell) => getComputedStyle(cell, ':before').content), '"PDC"')
  assert.ok((await card.getByRole('button', { name: 'Marcar P/A' }).boundingBox()).height >= 44)
  await phone.screenshot({ path: `${folder}/celular.png` })
  await phone.context().close()
  assert.deepEqual(errors, [])
  console.log('Orçamentos Nestlé: planilha inteira em HD, Full HD e 4K, PDC, status, busca, cotações anteriores e Excel verificados.')
} finally {
  await browser.close()
  await fixture.close()
}
