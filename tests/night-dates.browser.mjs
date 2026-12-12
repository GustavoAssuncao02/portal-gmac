import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// From 21:00 on in Bahia the moment recorded is already the next day in UTC (2026-12-11): Ver OS ("Solicitação", "OS criada
// em") and the material orders ("Data") show the day of the office. The deadlines are plain days and do not change.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
await mkdir('test-results/night-dates', { recursive: true })
const browser = await chromium.launch()

try {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo da noite', quantity: 1 })).data.item
  const material = { id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20, inventoryId: null, stockAvailable: 0, stockStatus: 'missing', purchaseQuantity: 3 }
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })).status, 200)
  const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
  const { draft } = (await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a`)).data
  const model = 'model-a', unitPrice = 900
  const result = await fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice }] }, option: { key: 'A', deadline: offerDraft.deadline } })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  const accepted = await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const order = accepted.data.item
  // Requested on 08/12 at 22:30 and accepted on 09/12 at 21:10, in Bahia.
  await fixture.mutateStore((store) => {
    const row = store.orders.find((item) => item.code === order.code), source = store.offers.find((item) => item.id === offer.id)
    Object.assign(row, { requestedAt: '2026-12-09T01:30:00.000Z', createdAt: '2026-12-10T00:10:00.000Z', deadline: '2026-12-21' })
    for (const item of [row, source]) item.resources.materials = [{ ...material, requestedAt: '2026-12-09T02:59:00.000Z' }]
  })

  for (const timezoneId of ['America/Bahia', 'UTC']) {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId })).newPage()
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    await openSidebarItem(page, 'Serviços em andamento')
    await page.locator('.admin-os-table tbody tr').filter({ hasText: order.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
    const fact = (name) => page.locator('.os-order-summary > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd').first()
    await fact('Solicitação').waitFor()
    assert.match(await fact('Solicitação').innerText(), /^08\/12\/2026/, timezoneId)
    assert.match(await fact('OS criada em').innerText(), /^09\/12\/2026/, timezoneId)
    assert.match(await fact('Prazo solicitado').innerText(), /^21\/12\/2026/, timezoneId)
    await page.screenshot({ path: `test-results/night-dates/ver-os-${timezoneId.replace('/', '-')}.png` })
    await openSidebarItem(page, 'Pedidos de material')
    const day = page.locator('.material-orders-table tbody tr').filter({ hasText: 'SAE 1045' }).first().locator('[data-label="Data"]')
    assert.equal((await day.innerText()).trim(), '08/12/2026', timezoneId)
  }
  console.log('Night dates: Ver OS and material orders show the day of Bahia, the deadline does not change.')
} finally {
  await browser.close()
  await fixture.close()
}
