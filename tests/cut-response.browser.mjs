import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// A connection cut in the middle of an answer (2026-12-29, a phone outside the office): the server sent 200 and half of the
// list, and the screen stopped responding. The list must stay, the screen must say what happened and recover by itself.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const deadline = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)
for (const service of ['Eixo', 'Flange']) assert.equal((await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, deadline })).status, 201)
const target = new URL(fixture.url)
let cutPath = null, cuts = 0
const proxy = http.createServer((request, response) => {
  const cut = cutPath && request.method === 'GET' && request.url.split('?')[0] === cutPath
  const headers = { ...request.headers, host: target.host }
  if (cut) { delete headers['if-none-match']; delete headers['accept-encoding'] }
  const upstream = http.request({ host: target.hostname, port: target.port, path: request.url, method: request.method, headers }, (answer) => {
    if (!cut) { response.writeHead(answer.statusCode, answer.headers); return answer.pipe(response) }
    const parts = []
    answer.on('data', (part) => parts.push(part)).on('end', () => {
      const body = Buffer.concat(parts)
      cuts++
      response.writeHead(200, { ...answer.headers, 'content-length': body.length })
      response.write(body.subarray(0, Math.floor(body.length / 2)), () => setTimeout(() => response.socket?.destroy(), 100))
    })
  })
  upstream.on('error', () => response.destroy())
  response.on('close', () => upstream.destroy())
  request.pipe(upstream)
})
await new Promise((done) => proxy.listen(0, '127.0.0.1', done))
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
try {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 } }), errors = [], logged = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => { if (request.url().includes('/api/client-logs')) logged.push(...JSON.parse(request.postData()).entries) })
  await page.goto(`http://127.0.0.1:${proxy.address().port}/`)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const go = async (screen) => { await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click(); await openSidebarItem(page, screen) }
  await go('Ofertas e serviços')
  await page.getByText('EIXO', { exact: true }).first().waitFor()

  // The list is cut while it is open: opening the screen again reads it.
  cutPath = '/api/offers'
  await go('Planejamento')
  await go('Ofertas e serviços')
  await page.getByText(/^Não foi possível carregar ofertas e OS: A conexão foi interrompida/).first().waitFor()
  assert.ok(cuts > 0)
  assert.equal(await page.locator('.screen-error').count(), 0, 'the screen keeps working')
  assert.ok(await page.getByText('EIXO', { exact: true }).first().isVisible(), 'the last list stays')
  await page.screenshot({ path: 'test-results/cut-response-offers-393.png' })
  for (let turn = 0; turn < 60 && !logged.some((entry) => entry.kind === 'conexao'); turn++) await page.waitForTimeout(100)
  const entry = logged.find((item) => item.kind === 'conexao')
  assert.deepEqual([entry?.level, entry?.message], ['warn', 'Resposta interrompida: /api/offers'], 'it goes to the system logs')

  // The connection is back: the screen reads again without "Recarregar".
  cutPath = null
  await go('Planejamento')
  await go('Ofertas e serviços')
  await page.getByText(/^Não foi possível carregar ofertas e OS/).first().waitFor({ state: 'detached' })

  // The bell, which is on every screen.
  cutPath = '/api/notifications'; cuts = 0
  await page.reload()
  await page.getByText('EIXO', { exact: true }).first().waitFor()
  for (let turn = 0; turn < 60 && !cuts; turn++) await page.waitForTimeout(100)
  assert.ok(cuts > 0)
  await page.waitForTimeout(800)
  assert.equal(await page.locator('.screen-error').count(), 0, 'the bell does not take the screen down')
  assert.ok(await page.getByText('EIXO', { exact: true }).first().isVisible())
  assert.deepEqual(errors, [])
  assert.deepEqual(logged.filter((item) => item.kind === 'tela'), [])
  console.log('Cut response: the offers list and the bell keep the screen working, with the notice, the log entry and the recovery passed.')
} finally { await browser.close(); proxy.closeAllConnections(); proxy.close(); await fixture.close() }
