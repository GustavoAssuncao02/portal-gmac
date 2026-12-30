import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Estoque Administrativo (2026-11-14): right below Estoque in Almoxarifado, the same screen with office icons. "Dar baixa"
// on each material of both stocks (the factory stock since 2026-12-30). Both stocks filter by icon, with the icon and its name, and look the same.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'test-stock', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const officeIcons = ['Todos', 'Material de expediente', 'Material de limpeza', 'Copa e cozinha', 'Higiene pessoal', 'Descartáveis', 'Suprimentos de informática', 'Material elétrico', 'EPI e uniformes', 'Primeiros socorros', 'Embalagens', 'Manutenção predial', 'Outros']
const filter = page.getByRole('group', { name: 'Filtrar por tipo de material', exact: true })
const tiles = async () => (await filter.locator('button span').allTextContents())
const rows = () => page.locator('.inventory-row:not(.inventory-row--header) .inventory-material-name strong').allTextContents()
await mkdir('test-results', { recursive: true })

// "Adicionar material" opens "Dar entrada" (2026-12-04, one button); the icon is chosen in Editar.
async function addMaterial({ icon, name, quantity, minimum, price }) {
  await page.locator('.inventory-header').getByRole('button', { name: 'Adicionar material', exact: true }).click()
  const entry = page.getByRole('dialog', { name: 'Dar entrada', exact: true })
  await entry.getByRole('combobox', { name: 'Material', exact: true }).fill(name)
  await entry.getByRole('button', { name: 'Categoria do material 1', exact: true }).click()
  await entry.getByRole('group', { name: 'Categoria do material 1', exact: true }).getByRole('button', { name: icon, exact: true }).click()
  assert.equal(await entry.getByLabel('Unidade do material 1').inputValue(), 'un', 'office supplies are counted by unit')
  await entry.getByLabel('Estoque mínimo do material 1').fill(String(minimum))
  await entry.getByLabel('Quantidade do material 1').fill(String(quantity))
  await entry.getByLabel('Valor unitário do material 1').fill(String(price).replace('.', ','))
  await entry.getByRole('button', { name: /^Sem conta/ }).click()
  await entry.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
  await entry.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: `Editar ${name}`, exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Editar material', exact: true })
  assert.deepEqual(await modal.getByRole('group', { name: 'Ícones do material', exact: true }).locator('button span').allTextContents(), officeIcons.slice(1))
  await modal.getByRole('button', { name: icon, exact: true }).click()
  await modal.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
}

try {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  await openSidebarItem(page, 'Estoque Administrativo')
  await page.getByRole('heading', { name: 'Estoque Administrativo', exact: true }).waitFor()
  assert.deepEqual(await tiles(), officeIcons)
  await addMaterial({ icon: 'Higiene pessoal', name: 'Papel higiênico', quantity: 20, minimum: 5, price: 2.5 })
  await addMaterial({ icon: 'Material de expediente', name: 'Caneta azul', quantity: 50, minimum: 10, price: 1.2 })
  assert.deepEqual(await rows(), ['CANETA AZUL', 'PAPEL HIGIÊNICO'])
  assert.equal(await page.getByRole('img', { name: 'Higiene pessoal' }).count(), 1, 'the row shows the office icon')

  // The filter: icon and name; a click shows only that kind, a second click (or Todos) shows everything again.
  await filter.getByRole('button', { name: /^Higiene pessoal/ }).click()
  assert.deepEqual(await rows(), ['PAPEL HIGIÊNICO'])
  assert.equal(await filter.getByRole('button', { name: /^Higiene pessoal/ }).getAttribute('aria-pressed'), 'true')
  await page.screenshot({ path: 'test-results/admin-inventory-filter.png', fullPage: true })
  await filter.getByRole('button', { name: /^Todos/ }).click()
  assert.equal((await rows()).length, 2)

  // Dar baixa: never above the balance; the balance drops and the history shows the "baixa" and who registered it.
  await page.getByRole('button', { name: 'Dar baixa em Papel higiênico', exact: true }).click()
  const exit = page.getByRole('dialog', { name: 'Dar baixa', exact: true })
  const quantity = exit.getByLabel(/^Quantidade da baixa \(un\)/)
  await quantity.fill('25')
  await exit.getByText('A baixa não pode ser maior que o saldo disponível.', { exact: true }).waitFor()
  assert.equal(await exit.getByRole('button', { name: 'Dar baixa', exact: true }).isDisabled(), true)
  await quantity.fill('6')
  await exit.getByText('Saldo após a baixa: 14 un', { exact: true }).waitFor()
  await exit.getByLabel('Retirado por / destino', { exact: true }).fill('Banheiro da produção')
  await page.screenshot({ path: 'test-results/admin-inventory-exit.png' })
  await exit.getByRole('button', { name: 'Dar baixa', exact: true }).click()
  await exit.waitFor({ state: 'detached' })
  const paper = page.locator('.inventory-row').filter({ hasText: 'PAPEL HIGIÊNICO' })
  await paper.getByText('14 un', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Ver histórico de Papel higiênico', exact: true }).click()
  const history = page.locator('.inventory-history-modal')
  await history.getByText('Baixa de material', { exact: true }).waitFor()
  assert.ok((await history.innerText()).includes('Banheiro da produção'))
  assert.ok((await history.innerText()).includes('por Gustavo'))
  await page.screenshot({ path: 'test-results/admin-inventory-history.png' })
  await history.getByRole('button', { name: 'Fechar', exact: true }).click()
  await history.waitFor({ state: 'detached' })
  await page.screenshot({ path: 'test-results/admin-inventory.png', fullPage: true })

  // The factory stock: same filter with its own icons; office supplies never show up there.
  await openSidebarItem(page, 'Estoque')
  await page.getByRole('heading', { name: 'Estoque', exact: true }).waitFor()
  assert.deepEqual((await tiles()).slice(0, 4), ['Todos', 'Chapas', 'Barras', 'Tubos'])
  assert.ok(!(await rows()).some((name) => name.startsWith('PAPEL')))
  // "Dar baixa" here too, before the "i": the balance drops, and the history tells what for and who registered it.
  for (const [name, quantity] of [['Chapa preta 18', 10], ['Tubo sem saldo', 0]]) assert.equal((await fixture.adminRequest('/inventory', 'POST', { name, unit: 'kg', quantity, minimum: 2, unitPrice: 16, icon: 'sheet' })).status, 201)
  await openSidebarItem(page, 'Estoque Administrativo')
  await openSidebarItem(page, 'Estoque')
  const sheet = page.locator('.inventory-row').filter({ hasText: 'CHAPA PRETA 18' })
  await sheet.waitFor()
  assert.deepEqual(await sheet.locator('.inventory-row-actions button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))), ['Dar baixa em Chapa preta 18', 'Ver histórico de Chapa preta 18', 'Editar Chapa preta 18', 'Remover Chapa preta 18'])
  assert.ok(await sheet.evaluate((row) => { const buttons = [...row.querySelectorAll('.inventory-row-actions button')].map((button) => button.getBoundingClientRect()); return buttons.every((box) => box.top === buttons[0].top && box.right <= row.getBoundingClientRect().right + 1) }), 'the four buttons fit in one line of the row')
  assert.equal(await page.getByRole('button', { name: 'Dar baixa em Tubo sem saldo', exact: true }).isDisabled(), true)
  await page.screenshot({ path: 'test-results/inventory-row-exit.png', fullPage: true })
  await sheet.getByRole('button', { name: 'Dar baixa em Chapa preta 18', exact: true }).click()
  assert.equal(await exit.locator('.inventory-kicker').textContent(), 'Estoque')
  await exit.getByLabel(/^Quantidade da baixa \(kg\)/).fill('11')
  await exit.getByText('A baixa não pode ser maior que o saldo disponível.', { exact: true }).waitFor()
  await exit.getByLabel(/^Quantidade da baixa \(kg\)/).fill('4.5')
  await exit.getByText('Saldo após a baixa: 5,5 kg', { exact: true }).waitFor()
  await exit.getByLabel('Retirado por / destino', { exact: true }).fill('Manutenção da ponte rolante')
  await exit.getByLabel('Observação', { exact: true }).fill('Reforço do trilho')
  await page.screenshot({ path: 'test-results/inventory-exit.png' })
  await exit.getByRole('button', { name: 'Dar baixa', exact: true }).click()
  await exit.waitFor({ state: 'detached' })
  await sheet.getByText('5,5 kg', { exact: true }).waitFor()
  await sheet.getByRole('button', { name: 'Ver histórico de Chapa preta 18', exact: true }).click()
  await history.getByText('Baixa de material', { exact: true }).waitFor()
  for (const text of ['Manutenção da ponte rolante', 'Reforço do trilho', 'por Gustavo']) assert.ok((await history.innerText()).includes(text), text)
  await page.screenshot({ path: 'test-results/inventory-exit-history.png' })
  await history.getByRole('button', { name: 'Fechar', exact: true }).click()
  await history.waitFor({ state: 'detached' })
  await page.screenshot({ path: 'test-results/inventory-filter.png', fullPage: true })

  // Phone: the filter is one row that scrolls sideways; nothing overflows the page.
  await openSidebarItem(page, 'Estoque Administrativo')
  await page.getByRole('heading', { name: 'Estoque Administrativo', exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow')
  const bounds = await filter.boundingBox()
  assert.ok(bounds.height < 80, 'one row of tiles')
  assert.ok(await filter.evaluate((element) => element.scrollWidth > element.clientWidth), 'the row scrolls sideways')
  await page.screenshot({ path: 'test-results/admin-inventory-mobile.png', fullPage: true })
  await page.getByRole('button', { name: 'Dar baixa em Caneta azul', exact: true }).click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: 'test-results/admin-inventory-exit-mobile.png' })
  assert.deepEqual(errors, [])
  console.log('Estoque Administrativo passed: menu, office icons, unit by default, icon filter on both stocks, baixa on both stocks limited to the balance, history with who, factory stock apart, phone.')
} catch (error) {
  await page.screenshot({ path: 'test-results/admin-inventory-failure.png', fullPage: true })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
