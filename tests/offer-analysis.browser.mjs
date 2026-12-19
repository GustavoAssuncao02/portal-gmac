import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// "Em análise" (2026-12-19): an offer with everything filled in and no quote stays "Em aberto", with the blue "Colocar em
// análise" beside it. The window asks an optional observation; the list shows who put it there and for how long.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo Assunção' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const note = 'O Nilson vai visitar o cliente na segunda-feira para tirar as medidas do eixo. Falta também o desenho da engrenagem, que o cliente ficou de enviar.'
try {
  const create = async (service, fields = {}) => (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, title: service, ...fields })).data.item
  const ready = await create('Eixo pronto para cotar')
  await create('Placa da etiqueta', { labelNumber: 'ETQ-10' })
  const waiting = await create('Engrenagem aguardando visita')
  const stopped = await create('Flange em criação')
  await fixture.mutateStore((store) => {
    const of = (item) => store.offers.find((entry) => entry.id === item.id)
    of(waiting).analysis = { note, at: new Date(Date.now() - 3 * 86400000).toISOString(), by: 'nilson', byName: 'Nilson Gomes' }
    Object.assign(of(stopped), { status: 'creating', editingBy: { id: 'outro', name: 'Marina Souza Albuquerque', at: new Date().toISOString(), active: false, lastActiveAt: new Date(Date.now() - 200 * 60000).toISOString() } })
  })
  const open = async (options, theme = {}) => {
    const context = await browser.newContext(options), page = await context.newPage(), errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    if (options.viewport.width < 760) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
    await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
    const rowOf = (text) => page.locator('.offers-table-row').filter({ hasText: text.toLocaleUpperCase('pt-BR') })
    await rowOf('Eixo pronto para cotar').waitFor()
    await page.evaluate((values) => Object.assign(document.documentElement.dataset, values), theme)
    return { page, context, errors, rowOf }
  }
  const { page, errors, rowOf, context } = await open({ viewport: { width: 1920, height: 1080 } })
  const count = (key) => page.locator(`.offer-filter--${key} strong`).first().innerText()
  const row = rowOf('Eixo pronto para cotar'), status = row.locator('.offer-table-status')

  // Everything filled in and no quote: "Em aberto", with the blue button beside the box.
  assert.equal(await status.innerText(), 'Em aberto')
  assert.deepEqual([await count('new'), await count('review')], ['3', '1'])
  const box = row.locator('.offer-creating-badge'), analyse = row.getByRole('button', { name: 'Colocar em análise', exact: true })
  assert.match(await box.innerText(), /Em aberto\s+Administrador\s+agora há pouco/)
  const [boxAt, analyseAt] = [await box.boundingBox(), await analyse.boundingBox()]
  assert.ok(analyseAt.x >= boxAt.x + boxAt.width && analyseAt.y < boxAt.y + boxAt.height, `beside the box: ${JSON.stringify([boxAt, analyseAt])}`)
  const blue = await analyse.evaluate((element) => getComputedStyle(element).backgroundColor.match(/\d+/g).map(Number))
  assert.ok(blue[2] > blue[0] + 60, `blue: ${blue}`)
  // The etiqueta keeps its way to the OS; a creation that stopped may be put in analysis too.
  await rowOf('Placa da etiqueta').getByRole('button', { name: '✓ Abrir OS da etiqueta', exact: true }).waitFor()
  assert.equal(await rowOf('Flange em criação').getByRole('button', { name: 'Colocar em análise', exact: true }).count(), 1)
  // The one in analysis: who, for how long and the observation.
  const analysed = rowOf('Engrenagem aguardando visita')
  assert.match(await analysed.locator('.offer-creating-badge').innerText(), /Em análise\s+Nilson Gomes\s+há 3 dias/)
  assert.equal(await analysed.locator('.offer-table-status').innerText(), 'Em análise')
  assert.equal(await analysed.locator('.offer-analysis-note').innerText(), note)
  assert.equal(await analysed.getByRole('button', { name: 'Colocar em análise', exact: true }).count(), 0)
  await page.screenshot({ path: 'test-results/offer-analysis-list-1920.png', fullPage: true })

  // The window: cancelled and refused by the server, nothing changes; without an observation it is accepted.
  await analyse.click()
  const modal = page.getByRole('dialog', { name: `Colocar em análise · ${ready.code}` })
  await modal.getByLabel(/^Observação \(opcional\)/).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA')
  await page.screenshot({ path: 'test-results/offer-analysis-modal-1920.png' })
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await analyse.click()
  await page.route('**/offers/*/analysis', (route) => route.fulfill({ status: 409, json: { message: 'Falha de teste' } }))
  await modal.getByRole('button', { name: 'Colocar em análise', exact: true }).click()
  await modal.getByRole('alert').getByText('Falha de teste').waitFor()
  await page.unroute('**/offers/*/analysis')
  await modal.getByRole('button', { name: 'Colocar em análise', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await page.getByRole('status').filter({ hasText: `Oferta ${ready.code} colocada em análise` }).waitFor()
  assert.match(await box.innerText(), /Em análise\s+Gustavo Assunção\s+agora há pouco/)
  assert.deepEqual([await status.innerText(), await count('new'), await count('review')], ['Em análise', '2', '2'])
  assert.equal(await row.locator('.offer-analysis-note').count(), 0)

  // "Ver análise": the observation written afterwards shows on the list; then back to "Em aberto".
  await row.getByRole('button', { name: 'Ver análise', exact: true }).click()
  const details = page.getByRole('dialog', { name: `Oferta em análise · ${ready.code}` })
  await details.getByText('Nenhuma observação informada.').waitFor()
  await details.getByRole('button', { name: 'Escrever observação', exact: true }).click()
  await details.getByLabel(/^Observação/).fill('Aguardando o desenho do cliente')
  await details.getByRole('button', { name: 'Salvar observação', exact: true }).click()
  await details.getByText(/Editada por GUSTAVO ASSUNÇÃO em/).waitFor()
  await page.screenshot({ path: 'test-results/offer-analysis-view-1920.png' })
  await details.getByRole('button', { name: 'Fechar', exact: true }).click()
  assert.equal(await row.locator('.offer-analysis-note').innerText(), 'Aguardando o desenho do cliente')
  await page.locator('.offer-filter--review').click()
  assert.equal(await page.locator('.offers-table-row:not(.offers-table-header)').count(), 2)
  await page.locator('.offer-filter--review').click()

  // In the details it is always in sight, and the history tells it.
  await box.click()
  const strip = page.locator('.offer-analysis-strip')
  assert.match(await strip.innerText(), /Em análise agora há pouco · colocada por GUSTAVO ASSUNÇÃO em [\s\S]*Aguardando o desenho do cliente/)
  await page.screenshot({ path: 'test-results/offer-analysis-details-1920.png' })
  await page.getByRole('button', { name: 'Histórico da oferta', exact: true }).click()
  await page.getByText('Oferta colocada em análise', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/offer-analysis-history-1920.png', fullPage: true })
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await row.getByRole('button', { name: 'Ver análise', exact: true }).click()
  await details.getByRole('button', { name: 'Voltar para em aberto', exact: true }).click()
  await details.waitFor({ state: 'detached' })
  assert.deepEqual([await status.innerText(), await count('new'), await count('review')], ['Em aberto', '3', '1'])
  // Refused in analysis, undoing it says where it goes back to.
  await analysed.getByRole('button', { name: 'Recusar', exact: true }).click()
  await page.getByRole('dialog', { name: 'Recusar oferta?' }).getByRole('button', { name: 'Recusar oferta', exact: true }).click()
  await analysed.getByRole('button', { name: 'Desfazer recusa', exact: true }).click()
  const undo = page.getByRole('dialog', { name: `Desfazer a recusa da ${waiting.code}?` })
  await undo.getByText(/volta para "Em análise"/).waitFor()
  await undo.getByRole('button', { name: 'Sim, desfazer', exact: true }).click()
  assert.match(await analysed.locator('.offer-creating-badge').innerText(), /Em análise\s+Nilson Gomes\s+há 3 dias/)
  assert.deepEqual(errors, [])
  await context.close()

  // The other screens and themes: nothing goes past the page and no label is cut.
  const views = [['1366', { viewport: { width: 1366, height: 768 } }], ['1600-dark', { viewport: { width: 1600, height: 900 } }, { theme: 'dark' }], ['1920-black', { viewport: { width: 1920, height: 1080 } }, { theme: 'dark', tone: 'black' }], ['ipad', { viewport: { width: 820, height: 1180 } }], ['phone', { viewport: { width: 393, height: 852 }, hasTouch: true }]]
  await Promise.all(views.map(async ([name, options, theme]) => {
    const view = await open(options, theme)
    const overflow = await view.page.evaluate(() => [document.documentElement.scrollWidth > innerWidth, [...document.querySelectorAll('.offer-table-actions button')].filter((button) => button.scrollWidth > button.clientWidth + 1).map((button) => button.innerText)])
    assert.deepEqual(overflow, [false, []], name)
    await view.page.screenshot({ path: `test-results/offer-analysis-list-${name}.png`, fullPage: true })
    await view.rowOf('Engrenagem aguardando visita').getByRole('button', { name: 'Ver análise', exact: true }).click()
    await view.page.getByRole('dialog', { name: /^Oferta em análise/ }).waitFor()
    await view.page.screenshot({ path: `test-results/offer-analysis-view-${name}.png` })
    assert.deepEqual(view.errors, [], name)
    await view.context.close()
  }))
  console.log('Offer analysis passed: "Em aberto" until somebody puts it in analysis, the blue button beside the box, optional observation, who and for how long, Ver análise (write, back to open), details, history, refusal undone, themes, tablet and phone.')
} finally { await browser.close(); await fixture.close() }
