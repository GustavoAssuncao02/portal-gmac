import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { todayBahia } from '../../server/payableRules.js'
import { openSidebarItem } from '../sidebarNavigation.js'
import { startPortal } from './environment.mjs'

test('Tesouraria, comprovante e sessão administrativa sobrevivem ao reinício da API', async (t) => {
  const env = process.env
  assert.equal(env.DB_HOST, '127.0.0.1')
  const options = { host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD }
  const portal = await startPortal(env.FULL_TEST_DIRECTORY, { options, env })
  t.after(() => portal.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
  await page.goto(portal.url)
  await page.getByLabel('CPF', { exact: true }).fill(portal.env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(portal.env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const token = await page.evaluate(() => sessionStorage.getItem('gmac-admin-token'))
  const headers = { Authorization: 'Bearer ' + token }
  const api = async (route, method, body, status = 200) => {
    const res = await page.request.fetch(portal.url + '/api' + route, { method, headers, data: body })
    assert.equal(res.status(), status, `${method} ${route}: ${await res.text()}`)
    return res.json()
  }
  const supplier = (await api('/suppliers', 'POST', { name: 'Fornecedor da regressão', document: '12345678000190' })).item
  const category = (await api('/classifications', 'GET')).items.find((row) => row.code === '2.01')
  const payment = (await api('/payables', 'POST', { treasury: true, supplierId: supplier.id, classificationId: category.id,
    description: 'Despesa de conferência', date: todayBahia(), method: 'cash', value: '125.45' }, 201)).items[0]
  assert.equal(payment.payment.finalCents, 12545)
  const receipt = Buffer.from('Comprovante de teste — R$ 125,45', 'utf8')
  const uploaded = await page.request.post(portal.url + '/api/payables/' + payment.id + '/files?name=recibo.txt&type=text/plain',
    { headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: receipt })
  assert.equal(uploaded.status(), 201, await uploaded.text())
  const fileId = (await uploaded.json()).item.id
  await openSidebarItem(page, 'Tesouraria')
  const entry = page.getByRole('row').filter({ hasText: payment.id })
  await entry.waitFor()
  assert.match(await entry.innerText(), /125,45/)
  await portal.restart()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: 'Tesouraria' }).waitFor()
  await entry.waitFor()
  assert.match(await entry.innerText(), /125,45/)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('gmac-admin-token')), token)
  const details = await api('/payables/' + payment.id, 'GET')
  assert.deepEqual([details.item.status, details.item.payment.finalCents], ['paid', 12545])
  const download = await page.request.get(portal.url + '/api/payables/' + payment.id + '/files/' + fileId, { headers })
  assert.equal(download.status(), 200)
  assert.deepEqual(await download.body(), receipt)
})
