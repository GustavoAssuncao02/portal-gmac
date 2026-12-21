import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Lotes on the screens (2026-12-18): Baixa em Lote gives the number, the details of an account show it or let the user make or
// choose a lot, and Tesouraria › Lotes lists, opens and changes them.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/settlement-lots'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = [], today = todayBahia()
page.on('pageerror', (error) => errors.push(error.message))
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const energy = (await api('/classifications', 'POST', { name: 'Energia elétrica' })).data.item
  const supplier = (await api('/suppliers', 'POST', { name: 'COMPANHIA DE ELETRICIDADE DO ESTADO DA BAHIA', document: '15139629000194' })).data.item
  const bill = async (description, value) => (await api('/payables', 'POST', { supplierId: supplier.id, classificationId: energy.id, description, issueDate: today, value, dueDate: today, kind: 'normal' })).data.items[0]
  const [factory, office, alone, third] = [await bill('Conta de energia da fábrica', '1840.37'), await bill('Conta de energia do escritório', '410.20'), await bill('Conta de energia do galpão', '96.30'), await bill('Religação', '55')]
  for (const row of [alone, third]) await api(`/payables/${row.id}/pay`, 'POST', { date: today, method: 'pix' })
  const sale = (await api('/receivables', 'POST', { treasury: true, customerName: 'SUCATA BAHIA', description: 'Venda de sucata', value: '450', date: today, method: 'pix' })).data.item
  await api('/payables/batch/items', 'POST', { ids: [factory.id, office.id] })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // Baixa em Lote: the notice says the number and opens the lot.
  await openSidebarItem(page, 'Baixa em Lote')
  await page.getByRole('button', { name: 'Efetivar baixa' }).click()
  await page.getByRole('dialog', { name: 'Efetivar baixa em lote' }).getByRole('button', { name: 'Confirmar' }).click()
  await page.getByText('2 contas baixadas com sucesso no Lote 1.').waitFor()
  await page.getByRole('button', { name: 'Ver o lote' }).click()
  const first = page.getByRole('dialog', { name: 'Lote 1', exact: true })
  await first.getByText(`${factory.id} · COMPANHIA`).waitFor()
  assert.equal((await first.locator('.lot-summary dd').first().innerText()).replace(/\s/g, ' '), 'R$ 2.250,57')
  await first.getByRole('button', { name: 'Fechar janela' }).click()

  // Contas a Pagar: an account settled alone says "Nenhum lote"; "Criar lote" takes it and the ones the user adds.
  await openSidebarItem(page, 'Contas a Pagar')
  await page.getByRole('button', { name: /^Pagas/ }).click()
  await page.locator('.payable-table tbody tr', { hasText: alone.id }).click()
  const details = page.getByRole('dialog', { name: alone.id, exact: true })
  await details.getByText('Nenhum lote').waitFor()
  await page.screenshot({ path: `${shots}/01-nenhum-lote.png` })
  await details.getByRole('button', { name: 'Criar lote' }).click()
  const create = page.getByRole('dialog', { name: 'Criar lote 2' })
  await create.getByLabel('Nome do lote').fill('Feira de dezembro')
  await create.getByRole('button', { name: 'Adicionar outros lançamentos' }).click()
  await create.getByLabel(`Escolher ${sale.id}`).click()
  // The accounts of other lots appear only when asked, and moving one is confirmed.
  assert.equal(await create.getByLabel(`Escolher ${office.id}`).count(), 0)
  await create.getByLabel('Somente sem lote').uncheck()
  await create.getByLabel(`Escolher ${office.id}`).click()
  await page.screenshot({ path: `${shots}/02-criar-lote.png` })
  await create.getByRole('button', { name: 'Criar lote', exact: true }).click()
  await create.getByText('Este lançamento já está em outro lote e vai mudar de lote:').waitFor()
  await page.screenshot({ path: `${shots}/03-confirmar-mudanca.png` })
  await create.getByRole('button', { name: 'Confirmar a mudança' }).click()
  await create.waitFor({ state: 'detached' })
  const link = details.getByRole('button', { name: 'Lote 2 · Feira de dezembro' })
  await link.waitFor()
  await details.getByText('Adicionado ao lote').waitFor()
  await link.click()
  const second = page.getByRole('dialog', { name: 'Lote 2 · Feira de dezembro' })
  await second.getByText('Contas a receber').waitFor()
  assert.equal(await second.locator('.lot-items li').count(), 3)
  await page.screenshot({ path: `${shots}/04-lote-aberto-no-detalhe.png` })
  await second.getByRole('button', { name: 'Fechar janela' }).click()
  await details.getByRole('button', { name: 'Fechar janela' }).click()

  // Associar a um lote.
  await page.locator('.payable-table tbody tr', { hasText: third.id }).click()
  const other = page.getByRole('dialog', { name: third.id, exact: true })
  await other.getByRole('button', { name: 'Associar a um lote' }).click()
  const associate = page.getByRole('dialog', { name: 'Associar a um lote' })
  assert.equal(await associate.getByRole('button', { name: 'Associar ao lote' }).isDisabled(), true)
  await associate.getByRole('radio').first().check()
  await page.screenshot({ path: `${shots}/05-associar.png` })
  await associate.getByRole('button', { name: 'Associar ao lote' }).click()
  await other.getByRole('button', { name: 'Lote 2 · Feira de dezembro' }).waitFor()
  await other.getByRole('button', { name: 'Fechar janela' }).click()

  // The Lote column beside the ID (2026-12-21), and "Lote 2" in the search finds only the accounts of that lot.
  const lotCells = () => page.locator('.payable-table tbody td[data-label="Lote"]').allInnerTexts().then((list) => list.map((text) => text.trim()))
  assert.equal((await page.locator('.payable-table tbody tr', { hasText: alone.id }).locator('td[data-label="Lote"]').innerText()).trim(), 'Lote 2')
  assert.ok((await lotCells()).includes('Lote 1'))
  await page.getByPlaceholder('ID, fornecedor, descrição ou documento').fill('Lote 2')
  await page.waitForFunction(() => [...document.querySelectorAll('.payable-table tbody td[data-label="Lote"]')].every((cell) => cell.textContent.trim() === 'Lote 2'))
  assert.ok((await page.locator('.payable-table tbody td.payable-id').allInnerTexts()).includes(alone.id))
  await page.screenshot({ path: `${shots}/05b-coluna-lote.png` })
  // The name of the lot finds it too, in any case and without the accents.
  await page.getByPlaceholder('ID, fornecedor, descrição ou documento').fill('')
  await page.waitForFunction(() => [...document.querySelectorAll('.payable-table tbody td[data-label="Lote"]')].some((cell) => cell.textContent.trim() === 'Lote 1'))
  await page.getByPlaceholder('ID, fornecedor, descrição ou documento').fill('feira de DEZEMBRO')
  await page.waitForFunction(() => [...document.querySelectorAll('.payable-table tbody td[data-label="Lote"]')].every((cell) => cell.textContent.trim() === 'Lote 2'))
  assert.ok((await page.locator('.payable-table tbody td.payable-id').allInnerTexts()).includes(alone.id))
  await page.getByPlaceholder('ID, fornecedor, descrição ou documento').fill('')

  // Tesouraria: the movement says its lot; the filter Lotes lists them in place of the movements.
  await openSidebarItem(page, 'Tesouraria')
  await page.locator('.treasury-table tbody tr', { hasText: third.id }).getByText('Lote 2 · Feira de dezembro').waitFor()
  await page.getByRole('group', { name: 'Tipo' }).getByRole('button', { name: /^Lotes/ }).click()
  const lots = page.locator('.lot-table tbody tr')
  await lots.first().waitFor()
  assert.deepEqual(await lots.locator('td:first-child').allInnerTexts().then((list) => list.map((text) => text.replace(/\s+/g, ' ').trim())), ['Lote 2 Feira de dezembro', 'Lote 1'])
  await page.screenshot({ path: `${shots}/06-tesouraria-lotes.png`, fullPage: true })
  await page.getByLabel('Busca rápida').fill('fábrica')
  await page.waitForFunction(() => document.querySelectorAll('.lot-table tbody tr').length === 1)
  assert.match(await lots.first().innerText(), /Lote 1/)
  await page.getByLabel('Busca rápida').fill('')
  await lots.filter({ hasText: 'Feira de dezembro' }).click()
  // Removing an account, adding another and opening an account from the lot.
  await second.getByLabel(`Remover ${third.id} do lote`).click()
  await second.getByRole('button', { name: 'Remover do lote', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('dialog[open] .lot-items li').length === 3)
  await second.getByRole('button', { name: 'Adicionar lançamentos' }).click()
  const add = page.getByRole('dialog', { name: 'Adicionar ao Lote 2 · Feira de dezembro' })
  await add.getByLabel(`Escolher ${third.id}`).check()
  await add.getByRole('button', { name: 'Adicionar ao lote' }).click()
  await page.waitForFunction(() => document.querySelectorAll('dialog[open] .lot-items li').length === 4)
  await second.getByRole('button', { name: `${sale.id} · SUCATA BAHIA` }).click()
  const entry = page.getByRole('dialog', { name: sale.id, exact: true })
  await entry.getByRole('button', { name: 'Lote 2 · Feira de dezembro' }).waitFor()
  await entry.getByRole('button', { name: 'Fechar janela' }).click()
  await page.screenshot({ path: `${shots}/07-lote-na-tesouraria.png` })
  for (const tone of ['dark', 'black']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = 'dark'; if (value === 'black') document.documentElement.dataset.tone = 'black' }, tone)
    await page.waitForTimeout(200); await page.screenshot({ path: `${shots}/07-${tone}.png` })
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.tone })
  // Deleting the lot keeps the accounts settled.
  await second.getByRole('button', { name: 'Excluir lote' }).click()
  await second.getByText('Os 4 lançamentos continuam baixados e ficam sem lote.').waitFor()
  await second.getByRole('button', { name: 'Confirmar exclusão' }).click()
  await second.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.querySelectorAll('.lot-table tbody tr').length === 1)
  assert.equal((await api(`/payables/${alone.id}`)).data.item.status, 'paid')

  // Phone: the list becomes cards and the window fits the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  await lots.first().click()
  await first.waitFor()
  await page.screenshot({ path: `${shots}/08-celular.png` })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page does not scroll sideways')
  assert.deepEqual(errors, [])
  console.log('Lotes: baixa em lote, criar, associar, filtro da Tesouraria, alterar e excluir aprovados.')
} finally { await browser.close(); await fixture.close() }
