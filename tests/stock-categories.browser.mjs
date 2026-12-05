import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Categorias do estoque (2026-12-05): "Categorias" on each stock screen creates, edits and deletes them; the new one is a
// tile of the filter and a choice of the "Categoria" in the entry; deleting it moves its materials.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'test-stock', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const shots = 'test-results/stock-categories'
await mkdir(shots, { recursive: true })
const filter = page.getByRole('group', { name: 'Filtrar por tipo de material', exact: true })
const rows = () => page.locator('.inventory-row:not(.inventory-row--header) .inventory-material-name strong').allTextContents()

try {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await openSidebarItem(page, 'Estoque')
  await page.getByRole('heading', { name: 'Estoque', exact: true }).waitFor()

  // Categorias: the list of the stock; a new one with name and icon.
  await page.locator('.inventory-header').getByRole('button', { name: 'Categorias', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Categorias · Estoque', exact: true })
  await modal.getByText('Chapas', { exact: true }).waitFor()
  await modal.getByRole('button', { name: 'Nova categoria', exact: true }).click()
  await modal.getByLabel('Nome da categoria').fill('Conexões')
  await modal.getByRole('button', { name: 'Ícone 27', exact: true }).click()
  await page.screenshot({ path: `${shots}/nova-categoria.png` })
  await modal.getByRole('button', { name: 'Criar categoria', exact: true }).click()
  await modal.getByText('Conexões', { exact: true }).waitFor()
  await modal.getByRole('button', { name: 'Fechar janela', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await filter.getByRole('button', { name: /^Conexões/ }).waitFor()

  // The entry: a new material asks its category; the new one is there.
  await page.locator('.inventory-header').getByRole('button', { name: 'Adicionar material', exact: true }).click()
  const entry = page.getByRole('dialog', { name: 'Dar entrada', exact: true })
  await entry.getByRole('combobox', { name: 'Material', exact: true }).fill('Luva rosca 1/2')
  await entry.getByLabel('Unidade do material 1').selectOption('un')
  await entry.getByLabel('Quantidade do material 1').fill('20')
  await entry.getByLabel('Valor unitário do material 1').fill('4,90')
  await entry.getByRole('button', { name: /^Sem conta/ }).click()
  await entry.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
  await entry.getByRole('alert').filter({ hasText: 'Escolha a categoria de LUVA ROSCA 1/2.' }).waitFor()
  await entry.getByRole('button', { name: 'Categoria do material 1', exact: true }).click()
  await page.screenshot({ path: `${shots}/entrada-categoria.png` })
  await entry.getByRole('group', { name: 'Categoria do material 1', exact: true }).getByRole('button', { name: 'Conexões', exact: true }).click()
  await entry.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
  await entry.waitFor({ state: 'detached' })
  await filter.getByRole('button', { name: /^Conexões/ }).click()
  assert.deepEqual(await rows(), ['LUVA ROSCA 1/2'])
  await filter.getByRole('button', { name: /^Todos/ }).click()

  // Deleting it asks where its material goes.
  await page.locator('.inventory-header').getByRole('button', { name: 'Categorias', exact: true }).click()
  await modal.getByRole('button', { name: 'Excluir Conexões', exact: true }).click()
  const removing = modal.getByRole('group', { name: 'Excluir Conexões', exact: true })
  await removing.getByText('O material desta categoria vai para:').waitFor()
  await removing.getByRole('combobox').selectOption({ label: 'Tubos' })
  await page.screenshot({ path: `${shots}/excluir-categoria.png` })
  await removing.getByRole('button', { name: 'Excluir', exact: true }).click()
  await removing.waitFor({ state: 'detached' })
  assert.equal(await modal.getByText('Conexões', { exact: true }).count(), 0)
  await modal.getByRole('button', { name: 'Fechar janela', exact: true }).click()
  assert.equal(await filter.getByRole('button', { name: /^Conexões/ }).count(), 0)
  await filter.getByRole('button', { name: /^Tubos/ }).click()
  assert.deepEqual(await rows(), ['LUVA ROSCA 1/2'])

  // Estoque Administrativo: the same button, its own list.
  await openSidebarItem(page, 'Estoque Administrativo')
  await page.getByRole('heading', { name: 'Estoque Administrativo', exact: true }).waitFor()
  await page.locator('.inventory-header').getByRole('button', { name: 'Categorias', exact: true }).click()
  const office = page.getByRole('dialog', { name: 'Categorias · Estoque Administrativo', exact: true })
  await office.getByText('Material de expediente', { exact: true }).waitFor()
  assert.equal(await office.getByText('Chapas', { exact: true }).count(), 0)
  await office.getByRole('button', { name: 'Fechar janela', exact: true }).click()

  assert.deepEqual(errors, [])
  console.log('Categorias do estoque passed: create with icon, filter tile, entry asks the category of a new material, delete moving materials, own list per stock.')
} catch (error) {
  await page.screenshot({ path: `${shots}/failure.png`, fullPage: true })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
