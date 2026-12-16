import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { identifiedOperator } from './operatorEntry.js'

// Descrição da oferta and Descrição do item (2026-12-14) in the browser: "Inserir oferta" with what is of the whole offer
// above and "Itens da oferta" below, the item 1 already open; the two texts in the details, in Editar informações, in Fazer
// proposta, in Ver oferta, in Ver OS, in Editar OS and on the tablet.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const folder = 'test-results/item-description'
await mkdir(folder, { recursive: true })
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const admin = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const api = async (route, method, body) => { const result = await fixture.request(route, method, body, admin); assert.ok(result.status < 300, `${route}: ${JSON.stringify(result.data)}`); return result.data }
  const stored = async (id) => (await fixture.mutateStore((data) => structuredClone(data.offers))).find((entry) => entry.id === id)
  const until = async (check, message) => { for (let attempt = 0; attempt < 40; attempt++) { if (await check()) return; await page.waitForTimeout(250) } assert.fail(message) }
  await api('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
  page.on('pageerror', (error) => errors.push(error.message))
  const shots = async (name, target = null) => {
    for (const [theme, width, height] of [['dark', 1440, 900], ['dark', 390, 844], ['light', 390, 844], ['light', 1440, 900]]) {
      await page.setViewportSize({ width, height })
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
      await page.waitForTimeout(150)
      if (target) await target.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name} ${width}: wider than the screen`)
      await page.screenshot({ path: `${folder}/${name}-${width}-${theme}.png` })
    }
  }
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // --- Inserir oferta: the item 1 open below the data of the offer; only the Descrição da oferta is required.
  await openSidebarItem(page, 'Ofertas e serviços')
  await page.getByRole('button', { name: 'Inserir oferta', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Inserir oferta' })
  await form.getByLabel('CNPJ/CPF *', { exact: true }).fill(offerDraft.cnpj)
  await form.getByLabel('Empresa *', { exact: true }).fill('Teste de fluxo')
  const list = form.getByRole('region', { name: 'Itens da oferta' })
  assert.equal(await list.locator('.offer-item-card').count(), 1, 'the item 1 is already open')
  const orderOf = async (locator) => (await locator.boundingBox()).y
  assert.ok(await orderOf(form.getByLabel('Descrição da oferta *', { exact: true })) < await orderOf(list.getByLabel('Peça/Serviço *', { exact: true })), 'what is of the whole offer comes first')
  await form.getByLabel('Título da oferta *', { exact: true }).fill('Eixo')
  await form.getByLabel('Descrição da oferta *', { exact: true }).fill('Parada de julho: peças do redutor')
  await list.getByLabel('Peça/Serviço *', { exact: true }).fill('Eixo')
  await list.getByLabel('Peça/Serviço *', { exact: true }).press('Tab')
  await list.getByLabel('Quantidade *', { exact: true }).fill('3')
  await shots('form-one', list.getByLabel('Descrição do item 1', { exact: true }))
  await list.getByLabel('Descrição do item 1', { exact: true }).fill('Com rasgo de chaveta')
  await list.getByRole('button', { name: /Adicionar outro item/ }).click()
  await list.getByLabel('Peça/Serviço do item 2', { exact: true }).fill('Flange')
  await list.getByLabel('Peça/Serviço do item 2', { exact: true }).press('Tab')
  await list.getByLabel('Quantidade do item 2', { exact: true }).fill('2')
  assert.equal(plain(await list.locator('.offer-items-strip-total').innerText()), '2 itens · 5 peças')
  assert.equal(await list.getByRole('button', { name: 'Remover item' }).count(), 1, 'the item 1 is the offer itself')
  await shots('form-two', list.getByLabel('Descrição do item 2', { exact: true }))
  await form.getByRole('button', { name: 'Adicionar solicitação', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  const created = (await api('/offers')).items.find((entry) => entry.service === 'EIXO')
  assert.deepEqual([created.description, created.itemDescription, created.extraItems.map((item) => [item.service, item.description])], ['PARADA DE JULHO: PEÇAS DO REDUTOR', 'COM RASGO DE CHAVETA', [['FLANGE', '']]])

  // --- Details: the two texts, and the Descrição da oferta is the same in every item.
  // Created by hand, the details open at once.
  const row = page.locator('.offers-table-row').filter({ hasText: created.code })
  await page.getByRole('heading', { name: `Detalhes da oferta ${created.code}` }).waitFor()
  const general = page.getByLabel('Descrição da oferta', { exact: true }), own = page.getByLabel('Descrição do item', { exact: true })
  assert.deepEqual([await general.inputValue(), await own.inputValue()], ['PARADA DE JULHO: PEÇAS DO REDUTOR', 'COM RASGO DE CHAVETA'])
  assert.match(plain(await page.locator('.offer-information-card').innerText()), /PARADA DE JULHO: PEÇAS DO REDUTOR Descrição do item 1 COM RASGO DE CHAVETA/i)
  await shots('details', own)
  // Typed in the item 1 and, right away, the item 2 opened and changed: neither goes back over the other.
  await general.fill('Parada de agosto')
  await page.locator('.offer-item-tab-main').nth(1).click()
  await page.locator('.offer-item-badge').filter({ hasText: 'Item 2 de 2' }).waitFor()
  await own.fill('Furação conforme amostra')
  await own.press('Tab')
  await until(async () => { const item = await stored(created.id); return item.description === 'PARADA DE AGOSTO' && item.extraItems[0].description === 'FURAÇÃO CONFORME AMOSTRA' }, 'the two texts saved')
  await until(async () => await general.inputValue() === 'PARADA DE AGOSTO', 'the Descrição da oferta changed in item 1 follows in item 2')
  await own.fill('Furação conforme desenho')
  await own.press('Tab')
  await until(async () => (await stored(created.id)).extraItems[0].description === 'FURAÇÃO CONFORME DESENHO', 'the text of item 2 saved again')
  assert.deepEqual([(await stored(created.id)).description, (await stored(created.id)).itemDescription], ['PARADA DE AGOSTO', 'COM RASGO DE CHAVETA'])

  // --- Editar informações of the item 2.
  await page.getByRole('button', { name: 'Editar', exact: true }).first().click()
  const info = page.getByRole('dialog', { name: 'Editar informações do serviço' })
  assert.deepEqual([await info.getByLabel(/^Descrição da oferta/).inputValue(), await info.getByLabel(/^Descrição do item 2/).inputValue()], ['PARADA DE AGOSTO', 'FURAÇÃO CONFORME DESENHO'])
  await shots('edit', info.getByLabel(/^Descrição do item 2/))
  await info.getByLabel(/^Descrição da oferta/).fill('Parada de setembro')
  await info.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await info.waitFor({ state: 'detached' })
  assert.equal(await general.inputValue(), 'PARADA DE SETEMBRO')
  assert.equal((await stored(created.id)).extraItems[0].description, 'FURAÇÃO CONFORME DESENHO')

  // --- Fazer proposta: the text of the offer and the ones of the items.
  const plan = (id) => ({ materials: [{ id, name: 'Aço 1045', quantity: 1, unitPrice: 300 }], laborEntries: [], kind: 'service', entryMode: 'total', stages: ['turning'] })
  await api(`/offers/${created.id}/resources`, 'PUT', plan('m-eixo'))
  await api(`/offers/${created.id}/resources?item=${created.extraItems[0].id}`, 'PUT', plan('m-flange'))
  await page.reload()
  await page.getByRole('heading', { name: `Detalhes da oferta ${created.code}` }).waitFor()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('heading', { name: 'Valor de cada item' }).waitFor()
  assert.equal(plain(await page.locator('.proposal-service-summary-copy').innerText()), 'Resumo do serviço PARADA DE SETEMBRO Item 1: COM RASGO DE CHAVETA Item 2: FURAÇÃO CONFORME DESENHO')
  await shots('proposal')

  // --- Accepted: Ver oferta, Ver OS, Editar OS and the tablet.
  const { documentProposal, withItemShares } = await fixture.serverModule('proposalDocuments.js')
  await fixture.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === created.id)
    item.deadline ||= offerDraft.deadline
    item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
    item.status = 'proposed'
  })
  await api(`/offers/${created.id}/accept`, 'POST', {})
  const orders = (await api('/orders')).items.filter((order) => order.offerId === created.id)
  const shaft = orders.find((order) => order.service === 'EIXO')
  await page.reload()
  await openSidebarItem(page, 'Ofertas e serviços')
  await row.getByRole('button', { name: 'Ver oferta', exact: true }).click()
  await page.getByRole('heading', { name: 'Descrição da oferta', exact: true }).waitFor()
  assert.deepEqual((await page.locator('.os-detail-primary .os-description').allInnerTexts()).map(plain), ['PARADA DE SETEMBRO', 'COM RASGO DE CHAVETA', 'FURAÇÃO CONFORME DESENHO'])
  await shots('overview', page.getByRole('heading', { name: 'Descrição do item 1', exact: true }))
  await page.getByRole('button', { name: `Ver ${shaft.code}`, exact: true }).click()
  const section = (name) => page.locator('.os-section').filter({ has: page.getByRole('heading', { name, exact: true }) }).locator('.os-description')
  await section('Descrição da OS').waitFor()
  assert.deepEqual([plain(await section('Descrição da OS').innerText()), plain(await section('Descrição do item').innerText())], ['PARADA DE SETEMBRO', 'COM RASGO DE CHAVETA'])
  await shots('order', section('Descrição do item'))
  await page.getByRole('button', { name: 'Editar OS' }).first().click()
  const editing = page.getByRole('dialog').filter({ hasText: 'Data da solicitação' })
  await editing.getByLabel('Descrição do item', { exact: true }).fill('Com rasgo de chaveta 8 mm')
  await shots('order-edit', editing.getByLabel('Descrição do item', { exact: true }))
  await editing.getByRole('button', { name: /^Salvar/ }).click()
  await until(async () => (await api('/orders')).items.find((order) => order.code === shaft.code).itemDescription === 'COM RASGO DE CHAVETA 8 MM', 'Editar OS saved the Descrição do item')
  assert.deepEqual([(await stored(created.id)).itemDescription, (await stored(created.id)).description], ['COM RASGO DE CHAVETA 8 MM', 'PARADA DE SETEMBRO'])

  const context = await browser.newContext({ viewport: { width: 1004, height: 628 }, timezoneId: 'America/Bahia' })
  await context.addInitScript(({ token, operator }) => { sessionStorage.setItem('gmac-operator-token', token); sessionStorage.setItem(...operator) }, { token: fixture.operatorToken, operator: identifiedOperator({ id: 'operador-teste', name: 'Operador Teste', identification: '001' }) })
  const tablet = await context.newPage()
  tablet.on('pageerror', (error) => errors.push(error.message))
  await tablet.goto(fixture.url)
  await tablet.locator('.operator-project').filter({ hasText: shaft.code }).click()
  await tablet.getByRole('button', { name: 'Visualizar informações do projeto' }).click()
  await tablet.getByRole('heading', { name: 'Descrição do item', exact: true }).waitFor()
  assert.deepEqual((await tablet.locator('.operator-info-description').allInnerTexts()).map(plain), ['PARADA DE SETEMBRO', 'COM RASGO DE CHAVETA 8 MM'])
  await tablet.getByRole('heading', { name: 'Descrição do item', exact: true }).scrollIntoViewIfNeeded()
  await tablet.screenshot({ path: `${folder}/tablet.png` })

  assert.deepEqual(errors, [])
  console.log('Item description passed: Inserir oferta with the item 1 open below the data of the offer and only the Descrição da oferta required, the two texts in the details (the one of the offer the same in every item), Editar informações, Fazer proposta, Ver oferta, Ver OS, Editar OS and the tablet.')
} catch (error) {
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: `${folder}/failure.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
