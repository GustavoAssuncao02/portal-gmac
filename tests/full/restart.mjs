import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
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
  // Patrimônio (2026-12-19): assets, photo, history and categories are the same afterwards, and the numbers go on.
  const photo = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#2b74b9' } }).png().toBuffer()
  const sent = await page.request.post(portal.url + '/api/fixed-assets/uploads?kind=photo&name=foto.png', { headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: photo })
  assert.equal(sent.status(), 201, await sent.text())
  const custom = (await api('/fixed-assets/categories', 'POST', { label: 'Elétrica', icon: 'Zap' }, 201)).items.find((item) => item.label === 'Elétrica')
  await api('/fixed-assets', 'POST', { name: 'Multímetro', category: custom.key, situation: 'stored', quantity: 3, value: '350.00', place: 'Escritório', photoId: (await sent.json()).item.id, requestId: 'reinicio' }, 201)
  const [asset, sold] = (await api('/fixed-assets', 'GET')).items
  await api('/fixed-assets/' + asset.id, 'PUT', { ...asset, value: '350.00', responsible: 'Ana', fileIds: [], revision: asset.revision })
  await api('/fixed-assets/' + sold.id + '/write-off', 'POST', { reason: 'sold', date: todayBahia(), note: 'Vendido' })
  const assets = await api('/fixed-assets', 'GET'), history = await api('/fixed-assets/' + asset.id + '/history', 'GET')
  assert.deepEqual(assets.items.map((item) => [item.number, Boolean(item.writeOff), item.valueCents]), [['PAT-0001', false, 35000], ['PAT-0002', true, 35000], ['PAT-0003', false, 35000]])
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
  assert.deepEqual(await api('/fixed-assets', 'GET'), assets)
  assert.deepEqual(await api('/fixed-assets/' + asset.id + '/history', 'GET'), history)
  assert.equal((await page.request.get(portal.url + '/api/fixed-assets/photos/' + asset.photoId, { headers })).status(), 200)
  assert.deepEqual((await api('/fixed-assets', 'POST', { name: 'Alicate', category: custom.key, situation: 'stored', quantity: 1 }, 201)).created, ['PAT-0004'])
})
