import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { deliveryDay } from '../server/executionTerm.js'
import { todayBahia } from '../server/payableRules.js'

// Prazo de execução (2026-12-18): days with suggestions in Inserir oferta, Editar informações and the window before the PDF;
// the proposal prints "N dias após o pedido de compra"; the acceptance shows the date worked out from today, open to be
// changed, and the OS has it. Offers from before keep their date; an offer of the site shows the date the client asked for.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const today = todayBahia(), inDays = (days) => deliveryDay(days, today), br = (day) => day.split('-').reverse().join('/')
const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
const offers = async () => ok(await fixture.adminRequest('/offers')).items
const machine = ok(await fixture.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).item
const plan = { materials: [], laborEntries: [], kind: 'service', urgency: 'normal', serviceLocation: 'internal', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } } }
const errors = []

async function open(viewport) {
  const page = await browser.newPage({ viewport })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  return page
}
async function go(page, label) {
  const menu = page.getByRole('button', { name: 'Abrir menu de navegação', exact: true })
  if (await menu.isVisible()) await menu.click()
  await page.locator('.sidebar').getByRole('button', { name: label, exact: true }).click()
}
const rowOf = (page, text) => page.locator('.offers-table-row:not(.offers-table-header)').filter({ hasText: text })
const noSideScroll = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${where}: no sideways scroll`)

try {
  // The whole way, on each size of screen: typed, proposed, accepted.
  for (const viewport of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
    const page = await open(viewport), size = viewport.width, service = `Eixo prazo ${size}`
    await go(page, 'Ofertas e serviços')
    await page.getByRole('button', { name: 'Inserir oferta', exact: true }).click()
    const form = page.getByRole('dialog', { name: 'Inserir oferta' })
    await form.getByLabel('CNPJ/CPF *', { exact: true }).fill('12345678000190')
    await form.getByLabel('Empresa *', { exact: true }).fill('Cliente teste')
    const term = form.getByLabel('Prazo de execução', { exact: true }), suggestion = (days) => form.getByRole('button', { name: `${days} dias`, exact: true })
    assert.deepEqual(await form.getByRole('group', { name: 'Sugestões de prazo' }).getByRole('button').allInnerTexts(), ['10 dias', '15 dias', '20 dias', '30 dias'])
    await suggestion(20).click()
    assert.deepEqual([await term.inputValue(), await suggestion(20).getAttribute('aria-pressed'), await suggestion(10).getAttribute('aria-pressed')], ['20', 'true', 'false'])
    await term.fill('7')
    assert.match(await form.locator('.offer-term-note').innerText(), new RegExp(`Aceita hoje, a entrega seria em ${br(inDays(7))}`))
    await suggestion(10).click()
    assert.equal(await form.getByText('Prazo solicitado').count(), 0)
    await form.locator('.offer-term-field').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/execution-term-insert-${size}.png` })
    const inside = await form.locator('.offer-term-field').evaluate((element) => { const box = element.getBoundingClientRect(); return [...element.querySelectorAll('button, input')].every((item) => { const own = item.getBoundingClientRect(); return own.left >= box.left - 1 && own.right <= box.right + 1 }) })
    assert.ok(inside, `${size}: everything inside the field`)
    await form.getByLabel('Título da oferta *', { exact: true }).fill(service)
    await form.getByLabel('Peça/Serviço *', { exact: true }).fill(service)
    await form.getByLabel('Quantidade *', { exact: true }).fill('3')
    await form.getByLabel('Descrição da oferta *', { exact: true }).fill('Teste do prazo')
    await form.getByRole('button', { name: 'Adicionar solicitação', exact: true }).click()
    await form.waitFor({ state: 'detached' })
    await page.locator('.offer-detail-facts').getByText('10 dias', { exact: true }).waitFor()
    const offer = (await offers()).find((item) => item.title === service.toUpperCase())
    assert.equal(offer.deadline, '10 dias')

    // The proposal, made through the server: what the form opens with and what is printed.
    ok(await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan))
    ok(await fixture.adminRequest(`/offers/${offer.id}/finish`, 'POST', {}))
    const draft = ok(await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a&value=680&deadline=${encodeURIComponent('10 dias')}`)).draft
    ok(await fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option: { key: 'A', deadline: '10 dias' } }))
    await go(page, 'Ofertas e serviços')
    const row = rowOf(page, service.toUpperCase())
    await row.locator('[data-label="Prazo"]').getByText('10 dias', { exact: true }).waitFor()
    await page.screenshot({ path: `test-results/execution-term-list-${size}.png` })
    await noSideScroll(page, `list ${size}`)

    // The acceptance: the date of the delivery, worked out from today; the second size chooses another one.
    await row.getByRole('button', { name: /Aceitar Oferta/ }).click()
    const accept = page.getByRole('dialog', { name: 'Tem certeza que deseja aceitar a oferta?' })
    const delivery = accept.getByLabel('Prazo de entrega', { exact: true })
    assert.equal(await delivery.inputValue(), inDays(10))
    assert.match(await accept.locator('.offer-accept-delivery').innerText(), /Prazo de execução: 10 dias corridos a partir de hoje, dia do aceite/)
    const chosen = size === 820 ? inDays(12) : inDays(10)
    if (size === 820) { await delivery.fill(chosen); await accept.getByText(`que dariam ${br(inDays(10))}`).waitFor() }
    await delivery.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/execution-term-accept-${size}.png` })
    await accept.getByRole('button', { name: 'Gerar OS com informações pendentes', exact: true }).click()
    await accept.waitFor({ state: 'detached' })
    const order = ok(await fixture.adminRequest('/orders')).items.find((item) => item.offerId === offer.id)
    assert.deepEqual([order.deadline, order.proposal.deadline, order.executionDays], [chosen, chosen, 10])

    // Ver OS: one date, with the days it came from.
    await row.getByRole('button', { name: 'Ver OS', exact: true }).click()
    const fact = (label) => page.locator('.os-facts > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}`) }) }).first().locator('dd')
    await fact('Prazo de entrega').waitFor()
    assert.match(await fact('Prazo de entrega').innerText(), new RegExp(`^${br(chosen)}\\s+Prazo de execução: 10 dias após o aceite$`))
    assert.equal(await fact('Prazo de execução').innerText(), '10 dias')
    assert.equal(await page.getByText('Prazo solicitado', { exact: true }).count() + await page.getByText('Prazo acordado', { exact: true }).count(), 0)
    await page.screenshot({ path: `test-results/execution-term-order-${size}.png` })
    if (size === 1440) {
      // Editar OS: one field for the date, with the reason of the change; both deadlines of the OS follow it.
      await page.getByRole('button', { name: 'Editar OS', exact: true }).click()
      const edit = page.getByRole('dialog').filter({ has: page.locator('.os-edit-form') })
      await edit.getByLabel('Prazo de entrega', { exact: true }).fill(inDays(16))
      await edit.getByLabel(/Justificativa/).fill('Cliente pediu mais prazo')
      await page.screenshot({ path: 'test-results/execution-term-edit-order.png' })
      await edit.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
      await edit.waitFor({ state: 'detached' })
      const edited = ok(await fixture.adminRequest('/orders')).items.find((item) => item.code === order.code)
      assert.deepEqual([edited.deadline, edited.proposal.deadline, (await offers()).find((item) => item.id === offer.id).deadline], [inDays(16), inDays(16), '10 dias'])
      await fact('Prazo de entrega').getByText('Prazo alterado por Gustavo').waitFor()
    }
    await page.close()
  }

  // Without the term, the window before the PDF asks for it; the options take it and each one may have its own days.
  const page = await open({ width: 1440, height: 900 })
  const asked = ok(await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo sem prazo', deadline: '' })).item
  ok(await fixture.adminRequest(`/offers/${asked.id}/resources`, 'PUT', plan))
  await go(page, 'Ofertas e serviços')
  await rowOf(page, 'EIXO SEM PRAZO').locator('.offer-creating-badge').click()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Informe o prazo de execução', exact: true })
  await modal.getByRole('button', { name: '15 dias', exact: true }).click()
  await page.screenshot({ path: 'test-results/execution-term-asked.png' })
  await modal.getByRole('button', { name: 'Salvar e continuar', exact: true }).click()
  const models = page.getByRole('dialog', { name: 'Escolha o modelo da proposta', exact: true })
  await models.waitFor()
  await page.keyboard.press('Escape')
  await models.waitFor({ state: 'detached' })
  const card = page.locator('.proposal-card').first()
  await card.getByText('15 dias', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Editar deadline', exact: true }).click()
  const days = card.getByLabel('Prazo de entrega da opção A, em dias', { exact: true })
  assert.equal(await days.inputValue(), '15')
  await days.fill('7')
  await page.screenshot({ path: 'test-results/execution-term-card.png' })
  await days.press('Enter')
  await card.getByText('7 dias', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  await models.getByRole('button', { name: /^Modelo A/ }).click()
  assert.equal(await page.getByLabel('Prazo de entrega', { exact: true }).last().inputValue(), '7 dias após o pedido de compra')
  await page.keyboard.press('Escape')

  // An offer from before keeps its date, and may go on to days in Editar informações; one of the site shows what the client asked.
  const old = ok(await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo antigo', deadline: inDays(40) })).item
  const site = ok(await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo do site', deadline: '' })).item
  await fixture.mutateStore((store) => { Object.assign(store.offers.find((item) => item.id === site.id), { origin: 'Site', desiredDate: inDays(25) }) })
  await page.reload()
  await go(page, 'Ofertas e serviços')
  await rowOf(page, 'EIXO ANTIGO').locator('[data-label="Prazo"]').getByText(br(inDays(40)), { exact: true }).waitFor()
  assert.match(await rowOf(page, 'EIXO DO SITE').locator('[data-label="Prazo"]').innerText(), new RegExp(`Data desejada pelo cliente: ${br(inDays(25))}`))
  await page.screenshot({ path: 'test-results/execution-term-old-and-site.png' })
  await rowOf(page, 'EIXO ANTIGO').locator('.offer-creating-badge').click()
  await page.locator('.offer-detail-facts').getByText('Prazo solicitado pelo cliente').waitFor()
  await page.getByRole('button', { name: 'Editar', exact: true }).first().click()
  const info = page.getByRole('dialog', { name: 'Editar informações do serviço' })
  assert.equal(await info.getByLabel('Prazo solicitado', { exact: true }).inputValue(), inDays(40))
  await info.getByRole('button', { name: 'Definir em dias', exact: true }).click()
  await info.getByRole('button', { name: `Voltar para a data ${br(inDays(40))}`, exact: true }).waitFor()
  await info.getByLabel('Prazo de execução', { exact: true }).fill('45')
  await page.screenshot({ path: 'test-results/execution-term-old-to-days.png' })
  await info.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await info.waitFor({ state: 'detached' })
  await page.locator('.offer-detail-facts').getByText('45 dias', { exact: true }).waitFor()
  assert.equal((await offers()).find((item) => item.id === old.id).deadline, '45 dias')

  assert.deepEqual(errors, [])
  console.log('OK: prazo de execução em dias na oferta, na proposta, no aceite e na OS.')
} finally {
  await browser.close()
  await fixture.close()
}
