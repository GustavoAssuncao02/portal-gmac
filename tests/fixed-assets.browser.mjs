import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { todayBahia } from '../server/payableRules.js'

// Patrimônio on the screens (2026-12-19): the registration with photo and quantity, the plate that already exists, the list with
// its filters, the write-off, the labels, the address read by a phone, administrative employees, the three themes and the phone.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/fixed-assets'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = [], today = todayBahia(), day = (value) => value.split('-').reverse().join('/')
const shot = (name, fullPage = false, where = page) => where.screenshot({ path: `${shots}/${name}.png`, fullPage })
const dialog = (name, where = page) => where.getByRole('dialog', { name, exact: typeof name === 'string' })
const noSidewaysScroll = async (place, where = page) => assert.equal(await where.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${place}: the page does not scroll sideways`)
async function enter(where, cpf, password, address = '') {
  await where.goto(`${fixture.url}/${address}`)
  await where.getByLabel('CPF', { exact: true }).fill(cpf)
  await where.getByLabel('Senha', { exact: true }).fill(password)
  await where.getByRole('button', { name: 'Entrar', exact: true }).click()
}
page.setDefaultTimeout(9000)
page.on('pageerror', (error) => errors.push(error.message))
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const person = { name: 'Carla Dias', birthDate: '1990-01-01', cpf: '00000000004', email: 'carla@example.invalid', identification: '', type: 'administrative', password: 'senha123', accessCode: '1111' }
  assert.equal((await fixture.adminRequest('/employees', 'POST', person, fixture.admin)).status, 201)
  await api('/sectors', 'POST', { name: 'Usinagem' })
  await api('/suppliers', 'POST', { name: 'Loja de Informática Central', document: '12345678000190' })
  // A drawing of a notebook stands for the photo.
  const photo = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="#dfe7ee"/><rect x="380" y="260" width="840" height="540" rx="30" fill="#2b3440"/><rect x="420" y="300" width="760" height="460" fill="#6fa8dc"/><path d="M260 820h1080l90 120H170Z" fill="#8c98a5"/></svg>')).jpeg().toBuffer()

  await enter(page, env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  await page.locator('.admin-home-main').waitFor()
  const menu = (await page.locator('.sidebar .nav-item').allInnerTexts()).map((text) => text.trim())
  assert.equal(menu.indexOf('Patrimônio'), menu.indexOf('Configurações') + 1, 'right below Configurações')
  await openSidebarItem(page, 'Patrimônio')
  await page.getByRole('heading', { name: 'Patrimônio', level: 1, exact: true }).waitFor()
  await page.getByText('Nenhum patrimônio cadastrado').waitFor()
  await shot('01-vazio')

  // The first one: what is required is asked, and the photo is optional.
  await page.getByRole('button', { name: 'Novo patrimônio' }).click()
  const form = dialog('Novo patrimônio')
  assert.equal(await form.getByLabel('Nome *').evaluate((field) => field === document.activeElement), true, 'the name is ready to be typed')
  await form.getByText('PAT-0001').waitFor()
  await form.getByLabel('Nome *').fill('Notebook')
  await form.getByRole('button', { name: 'Cadastrar patrimônio' }).click()
  await form.getByText('Selecione a categoria.').waitFor()
  await form.getByRole('button', { name: 'Categoria' }).click()
  await form.getByRole('button', { name: 'Informática', exact: true }).click()
  await form.getByLabel('Foto do patrimônio').setInputFiles({ name: 'notebook.jpg', mimeType: 'image/jpeg', buffer: photo })
  await form.locator('.asset-form-photo img').waitFor()
  await form.getByLabel('Setor ou local').fill('Escritório')
  // The suggestions: who works here and the sectors, never anybody else.
  await page.waitForFunction(() => document.querySelectorAll('.asset-modal datalist option').length >= 4)
  const suggested = await form.locator('datalist option').evaluateAll((options) => options.map((option) => option.value))
  for (const name of ['USINAGEM', 'CARLA DIAS', 'GUSTAVO', 'LOJA DE INFORMÁTICA CENTRAL']) assert.ok(suggested.includes(name), name)
  await form.getByLabel('Pessoa responsável').fill('Carla Dias')
  await form.getByLabel('Marca').fill('Dell')
  await form.getByLabel('Modelo').fill('Latitude 5440')
  await form.getByLabel('Número de série').fill('BR-7731-XK')
  await form.getByLabel('Valor', { exact: true }).fill('4.500,50')
  await form.getByLabel('Data da compra').fill('2026-03-02')
  await form.getByLabel('Fim da garantia').fill('2031-03-02')
  await form.getByLabel('Fornecedor').fill('Loja de Informática Central')
  await form.getByLabel('Nota fiscal', { exact: true }).fill('4955')
  await form.locator('input[type=file][multiple]').setInputFiles({ name: 'nota-4955.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') })
  await shot('02-cadastro')
  await form.getByRole('button', { name: 'Cadastrar patrimônio' }).click()
  await form.waitFor({ state: 'detached' })
  await page.getByText('PAT-0001 cadastrado.').waitFor()
  await page.locator('.asset-table tbody .asset-visual img').waitFor()

  // Three equal ones at once, with a category created in the same window.
  await page.getByRole('button', { name: 'Novo patrimônio' }).click()
  await form.getByLabel('Nome *').fill('Cadeira giratória')
  await form.getByRole('button', { name: 'Categoria' }).click()
  await form.getByRole('button', { name: 'Móveis', exact: true }).click()
  await form.getByLabel('Quantidade').fill('3')
  await form.getByText('PAT-0002 a PAT-0004').waitFor()
  assert.equal(await form.getByLabel('Já tem plaqueta com número').count(), 0)
  await form.getByLabel('Valor de cada unidade').fill('350')
  await form.getByRole('button', { name: 'Cadastrar 3 patrimônios' }).click()
  await page.getByText('PAT-0002 a PAT-0004 cadastrados.').waitFor()
  // The labels of what was just registered are one click away.
  const [sheets] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.locator('.asset-notice').getByRole('button', { name: 'Imprimir etiquetas' }).click()
    const labels = dialog('Imprimir etiquetas')
    await labels.getByText('33 etiquetas por folha, de 63,5 × 25,4 mm · 1 folha').waitFor()
    await shot('03-etiquetas')
    await labels.getByRole('button', { name: 'Gerar PDF' }).click()
  })()])
  assert.equal(sheets.suggestedFilename(), 'etiquetas-patrimonio.pdf')

  // What already has a plate keeps its number.
  await page.getByRole('button', { name: 'Novo patrimônio' }).click()
  await form.getByLabel('Nome *').fill('Torno mecânico')
  await form.getByRole('button', { name: 'Categoria' }).click()
  await form.getByRole('button', { name: 'Nova categoria' }).click()
  await form.getByLabel('Nome da categoria').fill('Máquinas pesadas')
  await form.getByRole('button', { name: 'Ícone 36' }).click()
  await form.getByRole('button', { name: 'Criar e usar' }).click()
  await form.locator('.stock-category-current', { hasText: 'Máquinas pesadas' }).waitFor()
  await form.getByLabel('Já tem plaqueta com número').check()
  await form.getByLabel('Número da plaqueta').fill('1')
  await form.getByRole('button', { name: 'Cadastrar patrimônio' }).click()
  await form.getByText('O número PAT-0001 já é de NOTEBOOK.').waitFor()
  await form.getByLabel('Número da plaqueta').fill('57')
  await form.getByRole('button', { name: 'Cadastrar patrimônio' }).click()
  await page.getByText('PAT-0057 cadastrado.').waitFor()

  for (const item of [
    { name: 'Furadeira de impacto', category: 'ferramentas', situation: 'stored', brand: 'Bosch', model: 'GSB 16', place: 'Almoxarifado', value: '689.90', purchaseDate: '2025-01-10', warrantyUntil: '2026-01-10' },
    { name: 'Esmerilhadeira angular', category: 'ferramentas', situation: 'maintenance', brand: 'Makita', place: 'Assistência técnica', responsible: 'Carla Dias', value: '540' },
    { name: 'Caminhonete', category: 'veiculos', situation: 'in_use', brand: 'Fiat', model: 'Strada', place: 'Pátio', responsible: 'Gustavo', value: '98000', purchaseDate: '2024-06-01' },
  ]) assert.equal((await api('/fixed-assets', 'POST', item)).status, 201)
  // Registered from another place, they show by themselves.
  const row = (number) => page.locator('.asset-table tbody tr', { hasText: number })
  await row('PAT-0060').waitFor({ timeout: 65000 })
  await page.getByText('8 patrimônios').waitFor()
  await shot('04-lista')
  await noSidewaysScroll('list')

  // The search, the titles, the situations and the filters.
  const search = page.getByLabel('Buscar patrimônio'), numbers = () => page.locator('.asset-table tbody .payable-id').allInnerTexts()
  await search.fill('57'); await page.waitForFunction(() => document.querySelectorAll('.asset-table tbody tr').length === 1)
  assert.deepEqual(await numbers(), ['PAT-0057'])
  await search.fill('makita ferramentas'); assert.deepEqual(await numbers(), ['PAT-0059'])
  await search.fill('')
  await page.getByRole('columnheader', { name: 'Valor' }).getByRole('button').click()
  assert.deepEqual((await numbers()).slice(0, 2), ['PAT-0060', 'PAT-0001'], 'the largest first')
  await page.getByRole('button', { name: /^Em manutenção/ }).click()
  assert.deepEqual(await numbers(), ['PAT-0059'])
  await page.getByRole('button', { name: /^Ativos/ }).click()
  await page.getByRole('button', { name: 'Filtros' }).click()
  const filters = dialog('Filtros avançados')
  await filters.getByRole('button', { name: /^Responsável/ }).click()
  await page.locator('.multi-choice-panel').getByText('CARLA DIAS').click()
  await page.locator('.multi-choice-panel').getByRole('button', { name: 'Concluir' }).click()
  await filters.getByLabel('Valor mínimo (R$)').fill('1.000')
  await filters.getByText('1 patrimônio · R$ 4.500,50').waitFor()
  await shot('05-filtros')
  await filters.getByRole('button', { name: 'Aplicar filtros' }).click()
  assert.deepEqual(await numbers(), ['PAT-0001'])
  await page.getByRole('button', { name: 'Tirar o filtro Valor: a partir de R$ 1.000,00' }).click()
  assert.deepEqual((await numbers()).sort(), ['PAT-0001', 'PAT-0059'])
  const [file] = await Promise.all([page.waitForEvent('download'), (async () => { await page.getByRole('button', { name: 'Exportar' }).click(); await page.getByRole('menuitem', { name: /Excel/ }).click() })()])
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(await file.path())
  const excel = book.worksheets[0]
  assert.deepEqual([2, 3, 4].map((index) => excel.getRow(index).getCell(1).value), ['PAT-0001', 'PAT-0059', 'TOTAL'])
  assert.equal(book.getWorksheet('Informações').getSheetValues().flat().some((value) => value === 'Responsável: CARLA DIAS'), true, 'the file says its filters')
  await page.getByRole('button', { name: 'Limpar filtros' }).click()

  // The details, the change of person and its history.
  await row('PAT-0001').click()
  const details = dialog('PAT-0001')
  await details.locator('.asset-photo-open img').waitFor()
  await details.getByText('Na garantia').waitFor()
  await details.getByText('Cadastro', { exact: true }).last().waitFor()
  await shot('06-detalhes')
  await details.getByRole('button', { name: 'Ampliar a foto' }).click()
  await dialog('PAT-0001.webp').getByRole('img').waitFor()
  await dialog('PAT-0001.webp').getByRole('button', { name: 'Fechar', exact: true }).click()
  await details.getByRole('button', { name: 'Editar' }).click()
  const edit = dialog('Editar PAT-0001')
  assert.equal(await edit.getByLabel('Quantidade').count(), 0)
  await edit.getByLabel('Pessoa responsável').fill('Gustavo')
  await edit.locator('.payable-attachments').getByText('nota-4955.pdf').waitFor()
  await edit.getByRole('button', { name: 'Salvar alterações' }).click()
  await edit.waitFor({ state: 'detached' })
  await details.getByText('Responsável: CARLA DIAS → GUSTAVO').waitFor()

  // "Dar baixa" takes it out of the list, never deletes it.
  await details.getByRole('button', { name: 'Dar baixa' }).click()
  const off = dialog('Dar baixa')
  await off.getByLabel('Motivo *').selectOption('sold')
  await off.getByLabel('Observação').fill('Vendido para a loja de usados')
  await shot('07-baixa')
  await off.getByRole('button', { name: 'Dar baixa' }).click()
  await details.getByText(`Vendido em ${day(today)}`).waitFor()
  assert.equal(await details.getByRole('button', { name: 'Editar' }).isDisabled(), true)
  await shot('08-baixado')
  await details.getByRole('button', { name: 'Fechar janela' }).click()
  assert.equal(await row('PAT-0001').count(), 0)
  await page.getByRole('button', { name: /^Baixados/ }).click()
  await row('PAT-0001').click()
  await details.getByRole('button', { name: 'Desfazer baixa' }).click()
  await dialog('Desfazer baixa').getByRole('button', { name: 'Desfazer baixa' }).click()
  await details.getByText('De volta como em uso').waitFor()
  await details.getByRole('button', { name: 'Fechar janela' }).click()
  await page.getByText('Nenhum patrimônio baixado.').waitFor()
  await page.getByRole('button', { name: /^Ativos/ }).click()

  // The selection and the categories.
  await page.getByLabel('Selecionar PAT-0057').check(); await page.getByLabel('Selecionar PAT-0058').check()
  await page.getByText('2 selecionados · R$ 689,90').waitFor()
  const [chosen] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.locator('.payable-bulk-actions').getByRole('button', { name: 'Imprimir etiquetas' }).click()
    await dialog('Imprimir etiquetas').getByRole('button', { name: /Impressora de etiquetas/ }).click()
    await dialog('Imprimir etiquetas').getByRole('button', { name: 'Gerar PDF' }).click()
  })()])
  assert.equal(chosen.suggestedFilename(), 'etiquetas-patrimonio.pdf')
  await page.getByRole('button', { name: 'Categorias' }).click()
  const manage = dialog('Categorias · Patrimônio')
  await manage.getByText('3 patrimônios').waitFor()
  await shot('09-categorias')
  await manage.getByRole('button', { name: 'Excluir Máquinas pesadas' }).click()
  await manage.getByLabel('O patrimônio desta categoria vai para:').selectOption('maquinas')
  await manage.getByRole('button', { name: 'Excluir', exact: true }).click()
  await manage.getByRole('button', { name: 'Editar Máquinas pesadas' }).waitFor({ state: 'detached' })
  await manage.getByRole('button', { name: 'Fechar janela' }).click()
  await row('PAT-0057').getByText('Máquinas', { exact: true }).waitFor()

  // The dark themes.
  for (const tone of ['dark', 'black']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = 'dark'; if (value === 'black') document.documentElement.dataset.tone = 'black'; else delete document.documentElement.dataset.tone }, tone)
    await shot(`10-lista-${tone}`)
    await row('PAT-0001').click(); await details.locator('.asset-photo-open img').waitFor(); await details.getByText('Baixa desfeita').waitFor()
    await shot(`11-detalhes-${tone}`)
    await details.getByRole('button', { name: 'Editar' }).click(); await edit.locator('.asset-form-photo img').waitFor()
    await shot(`12-editar-${tone}`)
    await edit.getByRole('button', { name: 'Cancelar' }).click(); await details.getByRole('button', { name: 'Fechar janela' }).click()
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.tone })
  await page.setViewportSize({ width: 1180, height: 820 })
  await noSidewaysScroll('iPad 11')
  await shot('13-ipad')

  // The label read by a phone: the portal asks for the login and opens the asset; the address is clean again.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  phone.setDefaultTimeout(9000); phone.on('pageerror', (error) => errors.push(error.message))
  await enter(phone, person.cpf, person.password, '?patrimonio=PAT-0001')
  const onPhone = dialog('PAT-0001', phone)
  await onPhone.locator('.asset-photo-open img').waitFor()
  assert.equal(new URL(phone.url()).search, '')
  await shot('14-celular-etiqueta', false, phone)
  await noSidewaysScroll('phone details', phone)
  await onPhone.getByRole('button', { name: 'Fechar janela' }).click()
  await phone.getByText('8 patrimônios').waitFor()
  await shot('15-celular-lista', true, phone)
  await noSidewaysScroll('phone list', phone)
  // An administrative employee registers like an administrator.
  await phone.getByRole('button', { name: 'Novo patrimônio' }).click()
  const phoneForm = dialog('Novo patrimônio', phone)
  await phoneForm.getByLabel('Nome *').fill('Bebedouro')
  await phoneForm.getByRole('button', { name: 'Categoria' }).click(); await phoneForm.getByRole('button', { name: 'Outros', exact: true }).click()
  await shot('16-celular-cadastro', false, phone)
  await phoneForm.getByRole('button', { name: 'Cadastrar patrimônio' }).click()
  await phone.getByText('PAT-0061 cadastrado.').waitFor()
  // Reloading does not open the asset again; a label of something that is not here says so.
  await phone.reload(); await phone.getByText('9 patrimônios').waitFor()
  assert.equal(await phone.getByRole('dialog').count(), 0)
  await phone.goto(`${fixture.url}/?patrimonio=PAT-9999`)
  await phone.getByText('O patrimônio PAT-9999 não foi encontrado.').waitFor()
  assert.deepEqual(errors, [])
  console.log(`Patrimônio: telas em ${shots}`)
} catch (error) {
  await shot('erro').catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
