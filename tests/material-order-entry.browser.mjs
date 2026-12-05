import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
try {
  const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
  const unknown = { id: 'unknown', name: 'Titanio solicitado', detail: 'Chapa 10mm', quantity: 5, purchaseQuantity: 5, unitPrice: 20, stockStatus: 'unknown' }
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [unknown], laborEntries: [], stages: ['painting'], kind: 'service' })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', serviceValue: 250, deadline: offer.deadline } })
  const accepted = await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201)
  const admin = { Authorization: `Bearer ${fixture.adminToken}` }
  const stored = async () => (await fixture.request('/inventory', 'GET', undefined, admin)).data.items
  const created = await fixture.request('/inventory', 'POST', { name: 'Aco SAE 1020', unit: 'kg', quantity: 0, minimum: 10, unitPrice: 12.8 }, admin)
  assert.equal(created.status, 201)
  const existing = { id: created.data.id, name: 'Aco SAE 1020', detail: 'Barra redonda', quantity: 0, minimum: 10, unitPrice: 12.8 }
  const requested = { id: 'registered', inventoryId: existing.id, name: existing.name, detail: existing.detail, quantity: 170, purchaseQuantity: 10, inventoryConsumedQuantity: 160, stockStatus: 'partial', unitPrice: 12.8 }
  await fixture.mutateStore((store) => {
    store.offers.find((item) => item.id === offer.id).resources.materials = [requested, unknown]
    store.orders.find((item) => item.code === accepted.data.item.code).resources.materials = [requested, unknown]
  })
  for (const { width, height } of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 393, height: 852 }, { width: 430, height: 932 }]) {
    await fixture.mutateStore((store) => {
      store.offers.find((item) => item.id === offer.id).resources.materials = structuredClone([requested, unknown])
      store.orders.find((item) => item.code === accepted.data.item.code).resources.materials = structuredClone([requested, unknown])
      store.materialRequestStatuses = []
    })
    const page = await browser.newPage({ viewport: { width, height } })
    page.setDefaultTimeout(10000)
    const writes = [], errors = []
    let rejectSave = true
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/api/stock-entries', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      writes.push(route.request().postDataJSON())
      if (rejectSave) { rejectSave = false; return route.fulfill({ status: 500, json: { message: 'Falha de teste' } }) }
      return route.continue()
    })
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    if (width < 768) await page.getByRole('button', { name: 'Abrir menu de navega\u00e7\u00e3o', exact: true }).click()
    await openSidebarItem(page, 'Pedidos de material')
    const table = page.locator('.material-orders-table')
    await table.getByRole('button', { name: existing.name, exact: true }).waitFor()
    assert.deepEqual(await table.locator('th').allTextContents(), ['Código','Material solicitado', 'Especifica\u00e7\u00e3o', 'Quantidade a pedir', 'Quantidade necess\u00e1ria', 'OS / Oferta relacionada', 'Data', 'A\u00e7\u00f5es', 'Histórico'])
    const row = table.locator('tbody tr').filter({ has: page.getByRole('button', { name: existing.name, exact: true }) })
    await page.screenshot({ path: `test-results/material-order-entry-table-${width}.png`, fullPage: true })
    await row.getByRole('button', { name: 'Adicionar material', exact: true }).click()
    const modal = page.getByRole('dialog', { name: 'Dar entrada', exact: true })
    const quantity = modal.getByLabel('Quantidade do material 1', { exact: true })
    assert.equal(await quantity.inputValue(), '10', 'Prefill the shortage, not the 170 kg total or the current balance')
    assert.equal(await modal.getByRole('combobox', { name: 'Material', exact: true }).inputValue(), existing.name)
    assert.equal(await modal.getByLabel('Valor unitário do material 1', { exact: true }).inputValue(), '12,80')
    assert.equal(await modal.getByLabel('Valor total do material 1', { exact: true }).inputValue(), '128,00')
    await modal.getByText(`Pedido da ${accepted.data.item.code}`, { exact: true }).waitFor()
    assert.equal(await modal.getByLabel('Estoque do material 1', { exact: true }).isDisabled(), true, 'a request enters the factory stock')
    assert.equal(writes.length, 0)
    await page.screenshot({ path: `test-results/material-order-entry-modal-${width}.png`, fullPage: true })
    await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await modal.waitFor({ state: 'detached' })
    await row.getByRole('button', { name: 'Adicionar material', exact: true }).click()
    await quantity.fill('12')
    await modal.getByLabel('Valor unitário do material 1', { exact: true }).fill('14')
    assert.equal(await modal.getByLabel('Valor total do material 1', { exact: true }).inputValue(), '168,00')
    await modal.getByRole('button', { name: /^Sem conta/ }).click()
    await modal.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
    await modal.getByRole('alert').waitFor()
    assert.equal(await quantity.inputValue(), '12')
    await modal.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
    await modal.waitFor({ state: 'detached' })
    await page.getByText(/^Entrada ENT-\d+ salva sem conta\.$/).waitFor()
    await row.getByText('Material solicitado adicionado', { exact: true }).waitFor()
    assert.equal(await row.getByRole('button', { name: 'Adicionar material', exact: true }).count(), 0)
    assert.equal(await row.getByRole('button', { name: 'Recusar pedido', exact: true }).count(), 0)
    assert.equal(writes.length, 2)
    assert.equal(writes[0].clientKey, writes[1].clientKey, 'trying again is the same entry')
    assert.deepEqual([writes[1].lines[0].materialId, writes[1].lines[0].quantity, writes[1].lines[0].totalCents], [existing.id, 12, 16800])
    assert.ok(writes[1].lines[0].materialRequestId, 'Stock entry should be linked to its request')
    assert.equal((await stored()).filter((item) => item.name === existing.name).length, 1, 'Do not duplicate an existing material')
    const newRow = table.locator('tbody tr').filter({ has: page.getByRole('button', { name: unknown.name, exact: true }) })
    await newRow.getByRole('button', { name: 'Adicionar material', exact: true }).click()
    assert.equal(await quantity.inputValue(), '5')
    await modal.getByText('Material novo').first().waitFor()
    const newName = `Titanio recebido ${width}`
    await modal.getByRole('combobox', { name: 'Material', exact: true }).fill(newName)
    await modal.getByRole('button', { name: 'Categoria do material 1', exact: true }).click()
    await modal.getByRole('group', { name: 'Categoria do material 1', exact: true }).getByRole('button', { name: 'Barras', exact: true }).click()
    await quantity.fill('6')
    await modal.getByRole('button', { name: /^Sem conta/ }).click()
    await modal.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
    await modal.waitFor({ state: 'detached' })
    await newRow.getByText('Material solicitado adicionado', { exact: true }).waitFor()
    await page.reload()
    await table.waitFor()
    await row.getByText('Material solicitado adicionado', { exact: true }).waitFor()
    await newRow.getByText('Material solicitado adicionado', { exact: true }).waitFor()
    assert.equal(await table.getByRole('button', { name: 'Adicionar material', exact: true }).count(), 0)
    assert.equal(await table.getByRole('button', { name: 'Recusar pedido', exact: true }).count(), 0)
    await page.screenshot({ path: `test-results/material-order-received-${width}.png`, fullPage: true })
    if (width < 768) await page.getByRole('button', { name: 'Abrir menu de navega\u00e7\u00e3o', exact: true }).click()
    await page.locator('.sidebar').getByRole('button', { name: 'Servi\u00e7os em andamento', exact: true }).click()
    await page.locator('.admin-os-table').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Material pendente', exact: true }).count(), 0)
    assert.deepEqual([writes.at(-1).lines[0].name, writes.at(-1).lines[0].materialId, writes.at(-1).lines[0].quantity], [newName, null, 6])
    assert.equal(Object.hasOwn(writes.at(-1).lines[0], 'detail'), false, 'the request specification stays on the request, not in stock')
    assert.equal(Number((await stored()).find((item) => item.name === newName).quantity), 1, '6 kg received, 5 for the OS')
    assert.deepEqual(errors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.close()
  }
  console.log('Material order entry: last action column, 10 kg shortage prefill, existing stock entry, new editable material, cancel/retry, stock saved on the server; desktop and iPhone 15/Pro Max passed.')
} finally { await browser.close(); await fixture.close() }
