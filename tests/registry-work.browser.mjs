// Cadastros › "i" (2026-12-22): Clientes, Solicitantes and Compradores show their OS and offers beside the history, in a
// larger window with tabs; Fornecedores shows its accounts payable. The titles sort the tables and a line opens what it is.
// REGISTRY_WORK_SHOTS=folder saves pictures of the window. Fictitious data only.
import assert from 'node:assert/strict'
import path from 'node:path'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// The currency format puts a non-breaking space after "R$"; the comparisons use a normal one.
const texts = async (locator) => (await locator.allTextContents()).map((text) => text.replace(/\u00a0/g, ' '))
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = process.env.REGISTRY_WORK_SHOTS || ''
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = async (route, method, body) => { const result = await fixture.request(route, method, body, { Authorization: `Bearer ${token}` }); assert.ok(result.status < 300, JSON.stringify(result.data)); return result.data }
  await api('/clients', 'POST', { name: 'METALURGICA ALFA LTDA', documentType: 'cnpj', document: '11222333000181', email: '' })
  await api('/clients', 'POST', { name: 'INDUSTRIA BETA SA', documentType: 'cnpj', document: '99888777000166', email: '' })
  const offer = async (cnpj, company, title, requesters, buyer) => (await api('/offers', 'POST', { ...offerDraft, cnpj, company, title, requesters, buyer })).item
  const first = await offer('11.222.333/0001-81', 'METALURGICA ALFA LTDA', 'EIXO DE TRANSMISSAO', ['ANA TESTE', 'BRUNO TESTE'], 'CARLA TESTE')
  const second = await offer('11.222.333/0001-81', 'METALURGICA ALFA LTDA', 'BUCHA DE BRONZE', ['ANA TESTE'], '')
  // Another client with a requester of the same name: a registration of its own, and not on the lists of the first one.
  await offer('99.888.777/0001-66', 'INDUSTRIA BETA SA', 'FLANGE', ['ANA TESTE'], 'CARLA TESTE')
  // The first offer accepted, with its OS (written in the store, as the acceptance leaves it).
  await fixture.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === first.id)
    const proposal = { key: 'A', osValue: 1500, document: { model: 'model-a', total: 1500 }, generatedAt: '2026-12-01T12:00:00.000Z', deadline: '2026-12-30' }
    Object.assign(item, { status: 'accepted', orderCode: 'OS-2026-0901', proposal })
    store.orders.push({ code: 'OS-2026-0901', offerId: first.id, cnpj: item.cnpj, company: item.company, title: item.title, service: item.service, quantity: 10, requestedAt: item.requestedAt, createdAt: '2026-12-02T12:00:00.000Z', deadline: '2026-12-30', description: item.description, resources: { materials: [], laborEntries: [] }, proposal, attachments: [] })
  })
  const supplier = (await api('/suppliers', 'POST', { name: 'ACOS GAMA LTDA', document: '44555666000177' })).item
  const category = (await api('/classifications', 'POST', { name: 'Matéria-prima' })).item
  for (const [value, dueDate] of [['300.00', '2026-12-10'], ['450.50', '2027-01-10']]) await api('/payables', 'POST', { supplierId: supplier.id, classificationId: category.id, issueDate: '2026-12-01', value, dueDate, kind: 'normal', description: 'Chapa de aço' })

  const errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const nav = async (name) => {
    const item = page.locator('.sidebar').getByRole('button', { name, exact: true })
    if (!await item.isVisible()) await page.locator('.sidebar').getByRole('button', { name: 'Cadastros', exact: true }).click()
    await item.click()
  }
  const shot = (name) => shots ? page.screenshot({ path: path.join(shots, `${name}.png`) }) : null
  const rows = (dialog) => dialog.locator('tbody tr')

  // Clientes: the window is larger than the one of the history alone, and opens on the history.
  await nav('Clientes')
  await page.getByRole('button', { name: 'Ver histórico, OS e ofertas de METALURGICA ALFA LTDA', exact: true }).click()
  const client = page.getByRole('dialog', { name: 'Cliente · METALURGICA ALFA LTDA', exact: true })
  await client.waitFor()
  assert.ok((await client.boundingBox()).width > 1300, 'the window takes most of the screen')
  assert.equal(await client.getByRole('tab', { selected: true }).textContent(), 'Histórico')
  await client.getByRole('tab', { name: 'OS 1', exact: true }).click()
  await rows(client).first().waitFor()
  assert.deepEqual(await texts(rows(client).first().locator('td')), ['OS-2026-0901', 'EIXO DE TRANSMISSAO', 'Aguardando', '02/12/2026', '30/12/2026', '—', 'R$ 1.500,00', 'ANA TESTE, BRUNO TESTE', 'CARLA TESTE'])
  assert.match(await client.locator('.registry-work-summary').textContent(), /1 OS · Valor total: R\$\s1\.500,00/)
  await shot('cliente-os')
  // OF: the latest first; the title of the column turns it around.
  await client.getByRole('tab', { name: 'OF 2', exact: true }).click()
  const codes = () => texts(rows(client).locator('td:first-child'))
  assert.deepEqual(await codes(), [second.code, first.code].sort().reverse())
  await client.getByRole('button', { name: 'OF', exact: true }).click()
  assert.deepEqual(await codes(), [second.code, first.code].sort())
  // Solicitação is the day the offer was inserted (today), so it is left out.
  const cells = await texts(rows(client).filter({ hasText: first.code }).locator('td'))
  assert.deepEqual([...cells.slice(0, 3), ...cells.slice(4)], [first.code, 'EIXO DE TRANSMISSAO', 'Aceita', '01/12/2026', 'R$ 1.500,00', 'ANA TESTE, BRUNO TESTE', 'CARLA TESTE', 'OS-2026-0901'])
  await shot('cliente-of')
  // A line of the OS opens Ver OS.
  await client.getByRole('tab', { name: 'OS 1', exact: true }).click()
  await rows(client).first().click()
  await page.locator('.os-detail').filter({ hasText: 'OS-2026-0901' }).waitFor()

  // Solicitantes: the offers that name this registration, not the ones of the requester of the same name of another client.
  await nav('Solicitantes')
  await page.getByRole('row').filter({ hasText: 'METALURGICA ALFA LTDA' }).filter({ hasText: 'ANA TESTE' }).getByRole('button', { name: 'Ver histórico, OS e ofertas de ANA TESTE', exact: true }).click()
  const requester = page.getByRole('dialog', { name: 'Solicitante · ANA TESTE', exact: true })
  await requester.getByRole('tab', { name: 'OF 2', exact: true }).click()
  assert.deepEqual(await texts(rows(requester).locator('td:first-child')), [second.code, first.code].sort().reverse())
  await requester.getByRole('tab', { name: 'OS 1', exact: true }).waitFor()
  await requester.getByRole('button', { name: 'Fechar', exact: true }).click()

  // Compradores: only the offer that names this buyer.
  await nav('Compradores')
  await page.getByRole('row').filter({ hasText: 'METALURGICA ALFA LTDA' }).getByRole('button', { name: 'Ver histórico, OS e ofertas de CARLA TESTE', exact: true }).click()
  const buyer = page.getByRole('dialog', { name: 'Comprador · CARLA TESTE', exact: true })
  await buyer.getByRole('tab', { name: 'OF 1', exact: true }).click()
  assert.deepEqual(await texts(rows(buyer).locator('td:first-child')), [first.code])
  await buyer.getByRole('button', { name: 'Fechar', exact: true }).click()

  // Fornecedores: the accounts payable of the supplier, with the totals; a line opens it in Contas a Pagar.
  await nav('Fornecedores')
  await page.getByRole('button', { name: 'Ver histórico e contas a pagar de ACOS GAMA LTDA', exact: true }).click()
  const accounts = page.getByRole('dialog', { name: 'Fornecedor · ACOS GAMA LTDA', exact: true })
  await accounts.getByRole('tab', { name: 'Contas a pagar 2', exact: true }).click()
  assert.match(await accounts.locator('.registry-work-summary').textContent(), /2 contas · Valor total: R\$\s750,50 · Em aberto: R\$\s750,50/)
  assert.deepEqual(await texts(rows(accounts).locator('td:nth-child(7)')), ['R$ 450,50', 'R$ 300,00'])
  await accounts.getByRole('button', { name: 'Valor', exact: true }).click()
  assert.deepEqual(await texts(rows(accounts).locator('td:nth-child(7)')), ['R$ 450,50', 'R$ 300,00'], 'values start from the largest')
  await accounts.getByRole('button', { name: 'Valor', exact: true }).click()
  assert.deepEqual(await texts(rows(accounts).locator('td:nth-child(7)')), ['R$ 300,00', 'R$ 450,50'])
  await shot('fornecedor-contas')
  const id = await rows(accounts).first().locator('td:first-child').textContent()
  await rows(accounts).first().click()
  await page.getByRole('heading', { name: 'Contas a Pagar', exact: true }).waitFor()
  await page.getByRole('dialog').filter({ hasText: id }).waitFor()

  assert.deepEqual(errors, [])
  console.log('registry-work.browser.mjs: ok')
} finally {
  await browser.close()
  await fixture.close()
}
