// Gestão Financeira › Notas fiscais recebidas: certificado, lista, janela da nota, arquivo, downloads e solicitação do arquivo
// completo, com uma SEFAZ simulada. As regras de consulta estão em received-invoices.test.js.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { cancellation, certificateFile, company, nfeKey, serviceNote, summary, wholeNote } from './receivedInvoiceSamples.js'
import { openSidebarItem } from './sidebarNavigation.js'

const env = { DEMO_ADMIN_CPF: '02427847550', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Rafael Teste' }
const NOW = Date.parse('2026-12-18T13:00:00Z'), clock = { at: NOW }, asked = []
const many = Array.from({ length: 55 }, (_, index) => wholeNote({ number: 100 + index, issuer: `DISTRIBUIDORA ${String.fromCharCode(65 + index % 26)} LTDA`, cents: 10000 + index * 137, issuedAt: `2026-11-${String(1 + index % 28).padStart(2, '0')}T09:30:00-03:00` }))
const first = [summary(), summary({ number: 5001, issuer: 'COMÉRCIO DE PARAFUSOS E FERRAMENTAS INDUSTRIAIS DO RECÔNCAVO BAIANO LTDA' }), wholeNote({ number: 71, issuer: 'AÇOS DO NORDESTE S/A', issuerDocument: '20304050000160', cents: 1234567 }), wholeNote({ number: 72, issuedAt: '2026-06-10T09:30:00-03:00' }), wholeNote({ number: 73 }), cancellation(73), wholeNote({ number: 74, issuer: 'NORDESTE FERRAGENS LTDA', issuerDocument: '10203040000150', cents: 50000 }), ...many]
const later = [wholeNote({ number: 8000, issuer: 'NOTA QUE CHEGOU DEPOIS LTDA' })]
const lot = (documents, lastNsu) => ({ status: '138', documents: documents.map((xml, index) => ({ nsu: index + 1, xml })), lastNsu, topNsu: lastNsu }), nothing = (nsu) => ({ status: '137', documents: [], lastNsu: nsu, topNsu: nsu })
const fixture = await createWorkflowFixture({ accountsEnv: env, developerRoutes: true, invoiceClock: () => clock.at, invoiceServices: {
  nfe: async (_, item, nsu) => nsu === 0 ? lot(first, 100) : nsu === 100 ? lot(later, 101) : nothing(nsu),
  nfse: async (_, item, nsu) => nsu ? nothing(nsu) : { ...lot([serviceNote()], 1), topNsu: 0 },
  awareness: async (_, item, key) => { asked.push(key); return key === nfeKey(5001) ? { status: '596', message: 'Evento apresentado fora do prazo' } : { status: '135', message: '' } },
  nfeByKey: async () => lot([wholeNote()], 1),
} })
const browser = await chromium.launch()
const shots = 'test-results/received-invoices'
await mkdir(shots, { recursive: true })
const errors = []

async function open(viewport, theme) {
  const page = await browser.newPage({ viewport, locale: 'pt-BR', acceptDownloads: true })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.clock.setFixedTime(new Date(NOW))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  if (theme) await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
  return page
}
// Nada passa da largura da tela, e nenhum botão ou texto fica cortado.
const overflow = (page) => page.evaluate(() => {
  const found = [], width = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > width + 1) found.push(`página com ${document.documentElement.scrollWidth} de ${width}`)
  for (const element of document.querySelectorAll('.received-heading button, .received-screen button, .received-screen strong, .received-screen td, .received-screen select, .received-screen input, .payable-modal button, .payable-modal dd, .payable-modal td, .payable-modal strong, .payable-modal input')) {
    const box = element.getBoundingClientRect()
    if (box.width && (box.right > width + 1 || box.left < -1)) found.push(`${element.className || element.tagName} "${element.textContent.slice(0, 30)}" sai da tela`)
    if (!['INPUT', 'SELECT'].includes(element.tagName) && element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).display !== 'inline') found.push(`${element.className || element.tagName} "${element.textContent.slice(0, 30)}" cortado`)
  }
  return found
})
const row = (page, number) => page.getByRole('row').filter({ has: page.locator('td[data-label="Número"]', { hasText: new RegExp(`^${number}$`) }) })
async function saved(page, click) { const waiting = page.waitForEvent('download'); await click(); const file = await waiting; return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) } }

try {
  const page = await open({ width: 1366, height: 900 })
  await openSidebarItem(page, 'Notas fiscais recebidas')
  await page.getByRole('heading', { name: 'Notas fiscais recebidas', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Certificado digital não cadastrado', exact: true }).waitFor()
  assert.equal(await page.locator('.received-start').getByRole('button').count(), 0)
  await page.screenshot({ path: `${shots}/1-inicio.png` })

  // The certificate is added in Desenvolvedor: the wrong password says so, and the right one starts the first query.
  await openSidebarItem(page, 'Desenvolvedor')
  const certificates = page.getByRole('region', { name: 'Certificados digitais', exact: true }), add = certificates.getByRole('button', { name: 'Adicionar certificado', exact: true })
  assert.equal(await add.isDisabled(), true)
  await certificates.getByLabel('Arquivo do certificado').setInputFiles({ name: 'empresa.pfx', mimeType: 'application/x-pkcs12', buffer: certificateFile() })
  await certificates.getByLabel('Senha do certificado').fill('errada')
  await add.click()
  await certificates.getByRole('alert').filter({ hasText: 'senha do certificado não confere' }).waitFor()
  await certificates.getByLabel('Senha do certificado').fill('senha-teste')
  await add.click()
  await certificates.getByText(/^Certificado de EMPRESA DE TESTE LTDA adicionado/).waitFor()
  assert.equal(await certificates.getByLabel(/^Solicitar o arquivo completo automaticamente/).isChecked(), false, 'off until somebody turns it on')
  assert.equal(await certificates.getByLabel('Senha do certificado').inputValue(), '')
  await certificates.getByText(/válido até .* · adicionado por Rafael Teste$/).waitFor()
  await certificates.screenshot({ path: `${shots}/2-desenvolvedor-certificados.png` })
  await fixture.receivedInvoicesSweep()

  // The window of the screen only says which certificates are in use.
  await openSidebarItem(page, 'Notas fiscais recebidas')
  await page.getByRole('button', { name: 'Certificados', exact: true }).click()
  const inUse = page.getByRole('dialog', { name: 'Certificados', exact: true })
  await inUse.getByText(company.name, { exact: true }).waitFor()
  assert.equal(await inUse.locator('input, form').count(), 0)
  assert.deepEqual((await inUse.getByRole('button').allTextContents()).filter(Boolean), ['Fechar'])
  await page.screenshot({ path: `${shots}/2-certificados.png` })
  await inUse.getByRole('button', { name: 'Fechar', exact: true }).click()

  // The list: what each note is, its number and its value, as soon as it arrives.
  await row(page, 71).waitFor({ timeout: 15000 })
  assert.match(await page.getByRole('list', { name: 'Consulta das empresas' }).textContent(), /EMPRESA DE TESTE LTDA.*NF-e consultada às 10:00 · próxima às 11:01/)
  assert.match(await page.locator('.received-selection').textContent(), /^61 notas · R\$/, 'the ninety days, without the note of June')
  const cells = async (number) => (await row(page, number).locator('td[data-label]').allTextContents()).map((text) => text.replace(/\s+/g, ' '))
  assert.deepEqual(await cells(71), ['AÇOS DO NORDESTE S/ANF-e20.304.050/0001-60', '71', '18/12/2026', 'R$ 12.345,67', 'Autorizada'])
  assert.deepEqual((await cells(73)).at(-1), 'Cancelada')
  assert.equal(await row(page, 4955).getByRole('button', { name: /^Visualizar/ }).count(), 0, 'only the summary: no file to open')
  assert.deepEqual(await overflow(page), [])
  await page.screenshot({ path: `${shots}/3-lista.png` })

  // Filters, search and pages.
  const summaryText = () => page.locator('.received-selection').textContent()
  await page.getByRole('button', { name: 'Próxima página', exact: true }).click()
  await page.getByText('2 / 2', { exact: true }).waitFor()
  await page.getByRole('group', { name: 'Tipo de nota' }).getByRole('button', { name: /^NFS-e/ }).click()
  assert.match(await summaryText(), /^1 nota · R\$\s800,00$/)
  await page.getByRole('group', { name: 'Tipo de nota' }).getByRole('button', { name: /^Todas/ }).click()
  await page.getByLabel(/^Situação/).selectOption('brief')
  assert.match(await summaryText(), /^2 notas/)
  await page.getByLabel(/^Situação/).selectOption('cancelled')
  assert.match(await summaryText(), /^1 nota · R\$\s0,00$/, 'a cancelled note is not money')
  await page.getByLabel(/^Situação/).selectOption({ label: 'Todas' })
  await page.getByLabel(/^Período/).selectOption('all')
  assert.match(await summaryText(), /^62 notas/)
  await page.getByLabel(/^Período/).selectOption('last')
  assert.match(await summaryText(), /^55 notas/)
  await page.getByLabel(/^Período/).selectOption('90')
  for (const text of ['nordeste aços', '12.345,67', '12345,67', nfeKey(71)]) {
    await page.getByLabel('Buscar nota', { exact: true }).fill(text)
    assert.match(await summaryText(), /^1 nota · R\$\s12\.345,67$/, text)
  }
  await page.getByLabel('Buscar nota', { exact: true }).fill('não existe')
  await page.getByText('Nenhuma nota encontrada com estes filtros.', { exact: true }).waitFor()
  await page.getByLabel('Buscar nota', { exact: true }).fill('')

  // "Filtros": the type of date, the value and several companies at once, with what is in use in view.
  const filtersButton = page.getByRole('button', { name: /^Filtros/ }), window = page.getByRole('dialog', { name: 'Filtros avançados', exact: true }), chips = page.getByRole('group', { name: 'Filtros em uso' })
  const pick = async (dialog, label, names, where = page) => { await dialog.getByRole('button', { name: new RegExp(`^${label}`) }).click(); const list = where.getByRole('group', { name: `Opções de ${label}` }); for (const name of names) await list.getByRole('checkbox', { name, exact: true }).check(); await list.getByRole('button', { name: 'Concluir', exact: true }).click() }
  assert.equal(await filtersButton.textContent(), 'Filtros', 'the period of the list is not a filter chosen')
  await filtersButton.click()
  assert.equal(await window.getByLabel('Tipo de data').inputValue(), 'issue')
  assert.equal(await window.getByLabel('De', { exact: true }).inputValue(), '2026-09-19')
  assert.deepEqual(await window.getByLabel('Tipo de data').locator('option').allTextContents(), ['Data de emissão', 'Data de competência', 'Data de vencimento', 'Data de recebimento no portal'])
  await window.getByLabel('Tipo de data').selectOption('due')
  await window.getByText('O vencimento consta apenas nas NF-e com arquivo completo e parcelas informadas.', { exact: true }).waitFor()
  await window.getByLabel('De', { exact: true }).fill('2027-02-01')
  await window.getByLabel('Até', { exact: true }).fill('2027-02-28')
  await window.getByText(/^59 notas · /).waitFor()
  await window.getByLabel('Valor mínimo (R$)').fill('500')
  await window.getByLabel('Valor máximo (R$)').fill('100')
  await window.getByRole('alert').filter({ hasText: 'Valor da nota: o mínimo é maior que o máximo.' }).waitFor()
  await window.getByLabel('Valor mínimo (R$)').fill('100')
  await window.getByLabel('Valor máximo (R$)').fill('')
  await pick(window, 'Empresa emitente', ['AÇOS DO NORDESTE S/A', 'NORDESTE FERRAGENS LTDA'])
  await window.getByText('2 notas · R$ 12.845,67', { exact: true }).waitFor()
  await page.screenshot({ path: `${shots}/3-filtros.png` })
  await window.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  await window.waitFor({ state: 'detached' })
  assert.match(await summaryText(), /^2 notas · R\$\s12\.845,67$/)
  assert.deepEqual((await chips.locator('.work-filter-chip').allTextContents()), ['Data de vencimento: 01/02/2027 a 28/02/2027', 'Valor da nota: a partir de R$ 100,00', 'Empresa emitente: AÇOS DO NORDESTE S/A e NORDESTE FERRAGENS LTDA'])
  assert.equal((await cells(71))[2], '18/12/2026Vencimento 18/02/2027')
  assert.equal(await page.getByLabel(/^Período/).inputValue(), 'custom')
  assert.deepEqual(await overflow(page), [])
  await page.screenshot({ path: `${shots}/3-filtrada.png` })
  // The filters stay after another screen; each one is taken back by its "×".
  await openSidebarItem(page, 'Contas a Pagar')
  await page.getByRole('heading', { name: 'Contas a Pagar', exact: true }).waitFor()
  await openSidebarItem(page, 'Notas fiscais recebidas')
  await row(page, 71).waitFor()
  assert.match(await summaryText(), /^2 notas/)
  await chips.getByRole('button', { name: /^Tirar o filtro Data de vencimento/ }).click()
  assert.equal(await page.getByLabel(/^Período/).inputValue(), 'all')
  assert.equal(await page.getByLabel(/^Período/).locator('option').count(), 4, 'no period of the window in use')
  await filtersButton.click()
  await window.getByLabel('Tipo de data').selectOption('competence')
  await window.getByLabel('De', { exact: true }).fill('2026-12-17')
  await window.getByLabel('Até', { exact: true }).fill('2026-12-17')
  await window.getByRole('radiogroup', { name: 'ISS retido', exact: true }).getByRole('radio', { name: 'Com', exact: true }).click()
  await pick(window, 'Empresa destinatária', [company.name])
  await window.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
  assert.match(await summaryText(), /^0 notas/, 'the service note is of another company')
  await chips.getByRole('button', { name: /^Tirar o filtro Empresa emitente/ }).click()
  assert.match(await summaryText(), /^1 nota · R\$\s800,00$/)
  assert.equal((await cells(321))[2], '17/12/2026Competência 17/12/2026')
  await page.getByLabel(/^Período/).selectOption('last')
  assert.match(await summaryText(), /^0 notas/)
  await chips.getByRole('button', { name: 'Limpar filtros', exact: true }).click()
  assert.match(await summaryText(), /^61 notas/)
  assert.equal(await page.getByLabel(/^Período/).inputValue(), '90')
  assert.equal(await chips.count(), 0)

  // A click opens the note with everything in it, and the file opens from there and comes back to it.
  await row(page, 71).locator('td[data-label="Emissão"]').click()
  const note = page.getByRole('dialog', { name: 'NF-e 71', exact: true })
  await note.getByRole('heading', { name: 'Produtos (2)', exact: true }).waitFor()
  const all = await note.textContent()
  for (const text of ['AÇOS DO NORDESTE S/A', 'R$ 12.345,67', 'VENDA DE MERCADORIA', 'EMPRESA DE TESTE LTDA', 'BARRA REDONDA DE AÇO SAE 1045', '72149910', 'Boleto bancário', '18/01/2027', 'TRANSPORTES TESTE', 'Pedido de compra 1234', nfeKey(71).match(/.{4}/g).join(' ')]) assert.ok(all.replace(/\u00a0/g, ' ').includes(text), text)
  await page.screenshot({ path: `${shots}/4-nota.png` })
  await note.getByRole('heading', { name: 'Valores', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shots}/5-nota-valores.png` })
  await note.getByRole('button', { name: 'Visualizar NF', exact: true }).click()
  const file = page.getByRole('dialog', { name: 'NF-e 71 - AÇOS DO NORDESTE S/A.pdf', exact: true })
  await file.locator('iframe.payable-preview-frame').waitFor()
  await file.getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await note.waitFor()
  const alone = await saved(page, async () => { await note.getByRole('button', { name: 'Baixar', exact: true }).click(); await page.getByRole('menuitem', { name: /^PDF$/ }).click() })
  assert.match(alone.name, /^NF-e 71 - AÇOS DO NORDESTE S.?A\.pdf$/)
  assert.equal(alone.bytes.subarray(0, 5).toString(), '%PDF-')
  await page.keyboard.press('Escape')
  await note.waitFor({ state: 'detached' })

  // Several at once: one zip. What has no file stays out, and the notice says so.
  for (const number of [71, 321, 4955]) await row(page, number).getByRole('checkbox').check()
  assert.match(await summaryText(), /^3 notas selecionadas · R\$\s14\.396,17/)
  await page.screenshot({ path: `${shots}/6-selecionadas.png` })
  const zip = await saved(page, async () => { await page.locator('.received-selection').getByRole('button', { name: 'Baixar', exact: true }).click(); await page.getByRole('menuitem', { name: /^PDF e XML/ }).click() })
  assert.match(zip.name, /\.zip$/)
  assert.equal(Object.keys(unzipSync(new Uint8Array(zip.bytes))).length, 4)
  await page.getByText('2 notas baixadas. 1 ficou de fora, sem o arquivo completo.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Limpar seleção', exact: true }).click()

  // The whole file: nothing goes to SEFAZ before the confirmation.
  await page.getByRole('button', { name: 'Solicitar o arquivo completo da nota 4955', exact: true }).click()
  const request = page.getByRole('dialog', { name: 'Solicitar arquivo completo', exact: true })
  await request.getByText(/em nome de EMPRESA DE TESTE LTDA e não pode ser desfeito/).waitFor()
  await page.screenshot({ path: `${shots}/7-solicitar.png` })
  await request.getByRole('button', { name: 'Cancelar', exact: true }).click()
  assert.deepEqual(asked, [])
  await page.getByRole('button', { name: 'Solicitar o arquivo completo da nota 4955', exact: true }).click()
  await request.getByRole('button', { name: 'Enviar ciência e solicitar', exact: true }).click()
  await page.getByText('Arquivo completo recebido.', { exact: true }).waitFor()
  assert.deepEqual(asked, [nfeKey(4955)])
  await row(page, 4955).getByRole('button', { name: 'Visualizar a nota 4955', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Solicitar o arquivo completo da nota 5001', exact: true }).click()
  await request.getByRole('button', { name: 'Enviar ciência e solicitar', exact: true }).click()
  await request.getByRole('alert').filter({ hasText: 'Evento apresentado fora do prazo' }).waitFor()
  await request.getByRole('button', { name: 'Fechar', exact: true }).last().click()

  // Before the hour "Atualizar" says when; after it, a new note comes in without touching the screen.
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click()
  await page.getByText(/11:01/).last().waitFor()
  clock.at += 62 * 60000
  await fixture.receivedInvoicesSweep()
  await row(page, 8000).waitFor({ timeout: 15000 })

  // Other screens and the dark look.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.screenshot({ path: `${shots}/8-escuro.png` })
  await filtersButton.click()
  await window.getByLabel('Tipo de data').selectOption('competence')
  await page.screenshot({ path: `${shots}/8-escuro-filtros.png` })
  await page.keyboard.press('Escape')
  await window.waitFor({ state: 'detached' })
  await row(page, 321).locator('td[data-label="Emissão"]').click()
  await page.getByRole('dialog', { name: 'NFS-e 321', exact: true }).getByRole('heading', { name: 'Serviço', exact: true }).waitFor()
  assert.deepEqual(await overflow(page), [])
  await page.screenshot({ path: `${shots}/9-escuro-servico.png` })
  await page.keyboard.press('Escape')
  await Promise.all([['tablet', { width: 1004, height: 700 }], ['celular', { width: 390, height: 844 }]].map(async ([name, viewport]) => {
    const small = await open(viewport)
    const menu = small.getByRole('button', { name: 'Abrir menu de navegação', exact: true })
    if (await menu.isVisible()) await menu.click()
    await openSidebarItem(small, 'Notas fiscais recebidas')
    await row(small, 71).waitFor()
    await small.waitForTimeout(300)
    assert.deepEqual(await overflow(small), [], name)
    await small.screenshot({ path: `${shots}/10-${name}.png` })
    await small.getByRole('button', { name: /^Filtros/ }).click()
    const advanced = small.getByRole('dialog', { name: 'Filtros avançados', exact: true })
    await advanced.getByLabel('Tipo de data').selectOption('due')
    await advanced.getByLabel('De', { exact: true }).fill('2027-01-01')
    await pick(advanced, 'Empresa emitente', ['AÇOS DO NORDESTE S/A'], small)
    await small.screenshot({ path: `${shots}/10-${name}-filtros.png` })
    await advanced.getByRole('button', { name: 'Aplicar filtros', exact: true }).click()
    await small.locator('.received-selection').getByText(/^1 nota/).waitFor()
    assert.deepEqual(await overflow(small), [], `${name} com filtros`)
    await small.screenshot({ path: `${shots}/10-${name}-filtrada.png` })
    await row(small, 71).scrollIntoViewIfNeeded()
    await small.screenshot({ path: `${shots}/11-${name}-lista.png` })
    await row(small, 71).locator('td[data-label="Emissão"]').click()
    const window = small.getByRole('dialog', { name: 'NF-e 71', exact: true })
    await window.getByRole('heading', { name: 'Valores', exact: true }).scrollIntoViewIfNeeded()
    assert.deepEqual(await overflow(small), [], `${name}: window`)
    await small.screenshot({ path: `${shots}/12-${name}-nota.png` })
    await small.close()
  }))

  // Removing the certificate (Desenvolvedor) keeps the notes.
  await openSidebarItem(page, 'Desenvolvedor')
  await certificates.getByRole('button', { name: `Remover o certificado de ${company.name}`, exact: true }).click()
  await certificates.getByRole('button', { name: 'Remover', exact: true }).click()
  await certificates.getByText('Nenhum certificado cadastrado.', { exact: true }).waitFor()
  await openSidebarItem(page, 'Notas fiscais recebidas')
  await row(page, 71).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Atualizar', exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('Notas fiscais recebidas: certificado, lista, filtros, janela da nota, arquivo, downloads e solicitação funcionando.')
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: `${shots}/erro.png` })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
