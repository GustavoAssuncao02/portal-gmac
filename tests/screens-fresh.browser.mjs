import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// What another person does while a different screen is open is on the list as soon as it is opened (2026-12-12: a new OS
// took a minute to appear in Serviços em andamento, and Planejamento › Entregas did not follow the changes at all).
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const LIMIT = 5000
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const errors = []
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  // Delivered today, on the day of Bahia: always in the month Entregas opens on.
  const deadline = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bahia' })
  async function makeOffer(service) {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, deadline })).data.item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'm1', name: 'Aço', quantity: 1, unitPrice: 40 }], laborEntries: [], stages: ['cut-bend'], stageTimes: { 'cut-bend': 60 } })
    return offer
  }
  async function makeOrder(service) {
    const offer = await makeOffer(service)
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Opção A', deadline, serviceValue: 100, osValue: 120, materials: 40, labor: 60, margin: 20, discount: 0, profit: 20, machine: '1 hora', serviceTime: '0 horas', totalTime: '1 hora' } })
    const { status, data } = await api(`/offers/${offer.id}/accept`, 'POST')
    assert.equal(status, 201, JSON.stringify(data))
    return data.item
  }
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // The change is made with Clientes open, and its live notice has already passed when the screen is opened.
  const elsewhere = async (change) => { await openSidebarItem(page, 'Clientes'); await page.waitForTimeout(500); const result = await change(); await page.waitForTimeout(2000); return result }
  async function appears(name, locator) {
    const from = Date.now()
    await locator.waitFor({ timeout: 90000 }).catch(() => { throw new Error(`${name}: not there after 90 s`) })
    const took = Date.now() - from
    console.log(`${name}: ${(took / 1000).toFixed(1)} s`)
    assert.ok(took < LIMIT, `${name}: took ${took} ms`)
  }
  const line = (selector, text) => page.locator(selector).filter({ hasText: text }).first()

  const order = await elsewhere(() => makeOrder('Peça aceita por outra pessoa'))
  await openSidebarItem(page, 'Serviços em andamento')
  await appears('Serviços em andamento', line('.admin-os-table tbody tr', order.code))

  await elsewhere(() => makeOffer('Oferta inserida por outra pessoa'))
  await openSidebarItem(page, 'Ofertas e serviços')
  await appears('Ofertas e serviços', line('.offers-table-row', 'OFERTA INSERIDA POR OUTRA PESSOA'))

  // Ver OS, left open in its tab while the OS is changed.
  await openSidebarItem(page, 'Serviços em andamento')
  await line('.admin-os-table tbody tr', order.code).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-detail').waitFor()
  await elsewhere(async () => { const { status, data } = await api(`/orders/${order.code}/purchase-info`, 'PUT', { purchaseOrderNumber: '4500987', entryInvoiceNumber: '' }); assert.equal(status, 200, JSON.stringify(data)) })
  await page.getByRole('tab', { name: 'Ordem de serviço', exact: true }).click()
  await appears('Ver OS', page.locator('.os-detail').getByText('4500987').first())

  // Planejamento › Entregas: what came before it was opened, and what comes with it open.
  const before = await elsewhere(() => makeOrder('Entrega antes de abrir'))
  await openSidebarItem(page, 'Planejamento')
  await page.getByRole('button', { name: 'Entregas', exact: true }).or(page.getByRole('tab', { name: 'Entregas', exact: true })).first().click()
  await appears('Entregas, ao abrir', page.locator('.planning-deliveries-body').getByText(before.code).first())
  const during = await makeOrder('Entrega com a tela aberta')
  await appears('Entregas, com a tela aberta', page.locator('.planning-deliveries-body').getByText(during.code).first())

  assert.deepEqual(errors, [])
  console.log('Screens fresh passed: what other people did is on the screen as soon as it opens.')
} finally {
  await browser.close()
  await fixture.close()
}
