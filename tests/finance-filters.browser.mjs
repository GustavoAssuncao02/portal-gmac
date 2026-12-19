import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import ExcelJS from 'exceljs'
import { createWorkflowFixture } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'

// "Filtros" of Contas a Pagar, Contas a Receber and Tesouraria (2026-12-18): the window of the Operação screens with every
// filter of the accounts, the type of date, the range of values and lists that accept more than one choice.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/finance-filters'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = [], today = todayBahia(), day = (shift) => new Date(Date.parse(today) + shift * 86400000).toISOString().slice(0, 10), br = (value) => value.split('-').reverse().join('/')
page.on('pageerror', (error) => errors.push(error.message))
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = async (route, method, body) => { const { data } = await fixture.request(route, method, body, { Authorization: `Bearer ${token}` }); return data.item || data.items?.[0] || data }
  const energy = await api('/classifications', 'POST', { name: 'Energia elétrica' }), freight = await api('/classifications', 'POST', { name: 'Fretes' }), steel = await api('/classifications', 'POST', { name: 'Matéria-prima' })
  const [sicoob, itau] = [await api('/banks', 'POST', { name: 'Sicoob', agency: '0001', account: '123' }), await api('/banks', 'POST', { name: 'Itaú' })]
  const names = ['COMPANHIA DE ELETRICIDADE DO ESTADO DA BAHIA', 'AÇOS SÃO JORGE', 'POSTO AVENIDA', 'TRANSPORTES RÁPIDOS', 'MADEIREIRA', 'TINTAS DO NORTE', 'PARAFUSOS UNIÃO', 'GRÁFICA LESTE'], suppliers = []
  for (const [index, name] of names.entries()) suppliers.push(await api('/suppliers', 'POST', { name, document: ['15139629000194', '11222333000181', '11444777000161', '45997418000153', '60701190000104', '33000167000101', '00000000000191', '07526557000100'][index] }))
  const bill = (supplier, classification, value, more = {}) => api('/payables', 'POST', { supplierId: suppliers[supplier].id, classificationId: classification.id, description: `Conta de ${names[supplier].split(' ')[0].toLowerCase()}`, issueDate: today, value, dueDate: day(5), kind: 'normal', ...more })
  const rows = [await bill(0, energy, '1840.37'), await bill(1, steel, '9250', { issueDate: day(-20), dueDate: day(40), documentNumber: '4955' }), await bill(2, freight, '310'), await bill(3, freight, '720.90', { dueDate: day(60) }), await bill(4, steel, '150'), await bill(5, steel, '88.10'), await bill(6, steel, '42'), await bill(7, energy, '99')]
  await api(`/payables/${rows[4].id}/pay`, 'POST', { date: day(-2), method: 'pix', bankId: sicoob.id })
  await api(`/payables/${rows[5].id}/pay`, 'POST', { date: today, method: 'boleto', bankId: itau.id })
  for (const [customerName, value] of [['NESTLÉ BRASIL', '5000'], ['BELGO BEKAERT', '1200'], ['SUCATA BAHIA', '300']]) await api('/receivables', 'POST', { customerName, description: 'Serviço', value, issueDate: today, dueDate: day(10), kind: 'single' })
  await api('/receivables', 'POST', { treasury: true, customerName: 'SUCATA BAHIA', description: 'Venda de sucata', value: '450', date: today, method: 'pix', bankId: sicoob.id })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // ---------- Contas a Pagar.
  await openSidebarItem(page, 'Contas a Pagar')
  const list = page.locator('.payable-table tbody tr:has(.payable-id)'), button = page.locator('.payable-toolbar').getByRole('button', { name: /^Filtros/ })
  const dialog = page.getByRole('dialog', { name: 'Filtros avançados' }), preview = dialog.locator('.work-filter-preview'), chips = page.locator('.work-filter-chip')
  const shown = async () => (await list.locator('.payable-id').allInnerTexts()).sort()
  const apply = async () => { await dialog.getByRole('button', { name: 'Aplicar filtros' }).click(); await dialog.waitFor({ state: 'detached' }) }
  const choose = async (label, options) => {
    await dialog.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    const panel = dialog.getByRole('group', { name: `Opções de ${label}` })
    for (const option of options) await panel.getByRole('checkbox', { name: option, ...(typeof option === 'string' ? { exact: true } : {}) }).check()
    return panel
  }
  await list.first().waitFor()
  assert.equal((await shown()).length, 6)
  await button.click()
  await dialog.waitFor()
  assert.match((await preview.innerText()).replace(/\s/g, ' '), /^6 contas · R\$ 12\.262,27$/)
  assert.deepEqual(await dialog.getByLabel('Tipo de data').locator('option').allTextContents(), ['Data de vencimento', 'Data de emissão', 'Data de cadastro no sistema', 'Data do pagamento'])
  await page.screenshot({ path: `${shots}/01-janela.png` })
  // More than one supplier; a long list has a search.
  const people = await choose('Fornecedor', ['POSTO AVENIDA'])
  await people.getByLabel('Buscar em Fornecedor').fill('acos')
  assert.deepEqual(await people.locator('.multi-choice-option').allInnerTexts(), ['AÇOS SÃO JORGE'])
  await people.getByRole('checkbox', { name: 'AÇOS SÃO JORGE' }).check()
  await people.getByLabel('Buscar em Fornecedor').fill('')
  await page.screenshot({ path: `${shots}/02-fornecedores.png` })
  const panelBox = await people.boundingBox()
  assert.ok(panelBox.y >= 0 && panelBox.y + panelBox.height <= 900 && panelBox.x + panelBox.width <= 1440, 'the list stays inside the window of the browser')
  // Escape closes the list, not the window.
  await page.keyboard.press('Escape')
  await people.waitFor({ state: 'detached' })
  assert.ok(await dialog.isVisible())
  assert.match(await preview.innerText(), /^2 contas/)
  const kinds = await choose('Classificação', [/Matéria-prima$/, /Fretes$/])
  await page.screenshot({ path: `${shots}/03-classificacoes.png` })
  await kinds.getByRole('button', { name: 'Concluir' }).click()
  // The range of values: typed wrong, nothing is applied.
  await dialog.getByLabel('Valor mínimo (R$)').fill('500')
  await dialog.getByLabel('Valor máximo (R$)').fill('100')
  await dialog.getByRole('alert').filter({ hasText: 'Valor: o mínimo é maior que o máximo.' }).waitFor()
  assert.ok(await dialog.getByRole('button', { name: 'Aplicar filtros' }).isDisabled())
  await dialog.getByLabel('Valor máximo (R$)').fill('10.000,00')
  // The date is the one chosen: issue, not due.
  await dialog.getByLabel('Tipo de data').selectOption('issue')
  await dialog.getByLabel('De', { exact: true }).fill(day(-30))
  await dialog.getByLabel('Até', { exact: true }).fill(day(-10))
  assert.match((await preview.innerText()).replace(/\s/g, ' '), /^1 conta · R\$ 9\.250,00$/)
  await page.screenshot({ path: `${shots}/04-preenchida.png` })
  await apply()
  assert.deepEqual(await shown(), [rows[1].id])
  assert.deepEqual(await chips.allInnerTexts(), [`Data de emissão: ${br(day(-30))} a ${br(day(-10))}`, 'Valor: R$ 500,00 a R$ 10.000,00', 'Fornecedor: AÇOS SÃO JORGE e POSTO AVENIDA', 'Classificação: Fretes e Matéria-prima'].map((text) => text.replace('AÇOS SÃO JORGE e POSTO AVENIDA', 'POSTO AVENIDA e AÇOS SÃO JORGE').replace('Fretes e Matéria-prima', 'Matéria-prima e Fretes')))
  assert.match(await button.innerText(), /Filtros\s*4/)
  await page.screenshot({ path: `${shots}/05-pagar-filtrado.png` })
  // The file exported has the same rows and says the filters.
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('.payable-toolbar').getByRole('button', { name: 'Exportar', exact: true }).click(); await page.getByRole('menuitem', { name: /^Excel completo/ }).click() })()])
  await download.saveAs(`${shots}/pagar.xlsx`)
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(`${shots}/pagar.xlsx`)
  const texts = book.worksheets.flatMap((sheet) => Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1).values.join('|')))
  assert.equal(texts.filter((text) => /PAG-\d{6}/.test(text)).length, 1)
  for (const note of ['Fornecedor: POSTO AVENIDA e AÇOS SÃO JORGE', 'Data de emissão:', 'Valor: R$ 500,00 a R$ 10.000,00']) assert.ok(texts.some((text) => text.includes(note)), note)
  // Coming back to the screen keeps the filters; each "×" takes one back.
  await openSidebarItem(page, 'Contas a Receber')
  await openSidebarItem(page, 'Contas a Pagar')
  await list.first().waitFor()
  assert.deepEqual(await shown(), [rows[1].id])
  await page.getByRole('button', { name: /^Tirar o filtro Data de emissão/ }).click()
  await page.getByRole('button', { name: /^Tirar o filtro Valor/ }).click()
  assert.deepEqual(await shown(), [rows[1].id, rows[2].id])
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click()
  assert.equal(await chips.count(), 0)
  // More than one bank shows the accounts paid, without choosing the Situação.
  await button.click()
  await (await choose('Banco da baixa', ['Itaú', 'Sicoob · Ag. 0001 · C/C 123'])).getByRole('button', { name: 'Concluir' }).click()
  await dialog.getByText('a lista mostra as contas pagas').waitFor()
  await apply()
  assert.deepEqual(await shown(), [rows[4].id, rows[5].id])
  // A click outside closes the window and changes nothing.
  await button.click()
  await dialog.getByRole('radio', { name: 'Vencidas', exact: true }).click()
  await page.mouse.click(4, 4)
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await shown(), [rows[4].id, rows[5].id])
  // "Limpar tudo" empties the window; the quick filter of the due date is not repeated among the chips.
  await button.click()
  await dialog.getByRole('button', { name: 'Limpar tudo' }).click()
  await apply()
  await page.getByRole('button', { name: 'Próximos 7 dias', exact: true }).click()
  assert.equal(await chips.count(), 0)
  assert.equal((await shown()).length, 4)
  assert.equal(await button.innerText(), 'Filtros')
  await page.getByRole('button', { name: 'Próximos 7 dias', exact: true }).click()

  // ---------- Contas a Receber.
  await openSidebarItem(page, 'Contas a Receber')
  await list.first().waitFor()
  assert.equal((await shown()).length, 3)
  await button.click()
  await (await choose('Cliente', ['NESTLÉ BRASIL', 'BELGO BEKAERT'])).getByRole('button', { name: 'Concluir' }).click()
  await dialog.getByLabel('Valor mínimo (R$)').fill('1000')
  assert.match((await preview.innerText()).replace(/\s/g, ' '), /^2 contas · R\$ 6\.200,00$/)
  await page.screenshot({ path: `${shots}/06-receber-janela.png` })
  await apply()
  assert.equal((await shown()).length, 2)
  await page.screenshot({ path: `${shots}/07-receber-filtrado.png` })
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click()

  // ---------- Tesouraria.
  await openSidebarItem(page, 'Tesouraria')
  await list.first().waitFor()
  const period = page.getByRole('group', { name: 'Período', exact: true })
  assert.equal(await period.getByRole('button', { name: 'Este mês' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await chips.count(), 0, 'it opens on this month, already shown in Período')
  await period.getByRole('button', { name: 'Todo o período' }).click()
  assert.equal((await shown()).length, 3)
  await button.click()
  await (await choose('Banco', ['Sicoob · Ag. 0001 · C/C 123'])).getByRole('button', { name: 'Concluir' }).click()
  await (await choose('Favorecido / Pagador', ['MADEIREIRA', 'SUCATA BAHIA', 'TINTAS DO NORTE'])).getByRole('button', { name: 'Concluir' }).click()
  assert.match((await preview.innerText()).replace(/\s/g, ' '), /^2 movimentações · R\$ 300,00$/)
  await page.screenshot({ path: `${shots}/08-tesouraria-janela.png` })
  await apply()
  assert.equal((await shown()).length, 2)
  assert.deepEqual(await chips.allInnerTexts(), ['Favorecido / Pagador: MADEIREIRA, SUCATA BAHIA e mais 1', 'Banco: Sicoob · Ag. 0001 · C/C 123'])
  await page.screenshot({ path: `${shots}/09-tesouraria-filtrada.png` })
  await page.getByRole('button', { name: 'Só lançadas aqui', exact: true }).click()
  assert.equal((await shown()).length, 1)
  assert.equal(await chips.count(), 2)

  // Dark and black, with the window and a list open.
  for (const tone of ['dark', 'black']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = 'dark'; if (value === 'black') document.documentElement.dataset.tone = 'black' }, tone)
    await button.click()
    const open = await choose('Favorecido / Pagador', [])
    await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/10-${tone}.png` })
    await open.getByRole('button', { name: 'Concluir' }).click()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await page.screenshot({ path: `${shots}/11-${tone}-tela.png` })
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.tone })

  // Tablet and phone: nothing cut, the list of choices inside the screen.
  for (const [name, width, height] of [['tablet', 1024, 600], ['celular', 390, 844]]) {
    await page.setViewportSize({ width, height })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no page overflow`)
    await page.screenshot({ path: `${shots}/12-${name}-tela.png` })
    await button.click()
    await page.screenshot({ path: `${shots}/13-${name}-janela.png` })
    const open = await choose('Classificação', [])
    await page.waitForTimeout(100)
    const box = await open.boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `${name}: ${JSON.stringify(box)}`)
    await page.screenshot({ path: `${shots}/14-${name}-lista.png` })
    await open.getByRole('button', { name: 'Concluir' }).click()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
  }
  assert.deepEqual(errors, [])
  console.log('Finance filters verified')
} finally { await browser.close(); await fixture.close() }
