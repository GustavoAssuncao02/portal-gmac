import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// "Ver oferta" (2026-12-12): the button on the offers accepted and refused, the screen with the details, the quotes and the
// history, and "Histórico da oferta" inside an offer still being worked on. Computer, tablet and phone, light and dark.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
fixture.finishCreatedOffers = false
const folder = 'test-results/offer-overview'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const errors = []
const plain = (value) => value.replace(/\s+/g, ' ').trim()
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }

const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
const { issueAdminToken } = await fixture.serverModule('accounts.js')
const nilsonToken = await issueAdminToken({ id: 'n1', name: 'Carlos Souza', role: 'admin' })
const as = (value) => (route, method, body) => fixture.adminRequest(route, method, body, { Authorization: `Bearer ${value}` })
const lola = as(token), nilson = as(nilsonToken)
const materials = [{ id: 'm1', name: 'Tubo 110mm', detail: 'Parede 6 mm', unit: 'm', quantity: 4, unitPrice: 35 }, { id: 'm2', name: 'Aço SAE 1045', unit: 'kg', quantity: 12.5, unitPrice: 18 }]
const plan = (fields) => ({ materials, laborEntries: [], kind: 'service', stages: ['cut-bend', 'turning'], stageTimes: { 'cut-bend': 90, turning: 240 }, ...fields })
async function makeOffer(service, fields = {}) {
  const offer = (await lola('/offers', 'POST', { ...offerDraft, company: 'Seara Alimentos Ltda - Aves', service, quantity: 4, requesters: ['Marcelo Carvalho'], buyer: 'Daiane Ferreira', ...fields })).data.item
  await lola(`/offers/${offer.id}/resources`, 'PUT', plan())
  return offer
}
async function generate(offer, unitPrice, model = 'model-a') {
  const { draft } = (await lola(`/offers/${offer.id}/proposal-draft?model=${model}`)).data
  const result = await lola(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice }] }, option: { key: 'A', deadline: offerDraft.deadline, margin: 20 } })
  assert.equal(result.status, 200, JSON.stringify(result.data))
}
async function signIn(page) {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
}

try {
  // Accepted: filled in by Lola, changed by Carlos, quoted twice, sent by e-mail, accepted.
  const accepted = await makeOffer('Ponta de rosca')
  await nilson(`/offers/${accepted.id}/resources`, 'PUT', plan({ materials: [{ ...materials[0], quantity: 6 }, materials[1]], stages: ['cut-bend', 'turning', 'painting'], stageTimes: { 'cut-bend': 60, turning: 240, painting: 30 } }))
  await nilson(`/offers/${accepted.id}/finish`, 'POST')
  await generate(accepted, 320)
  await generate(accepted, 295.5, 'model-b')
  await fixture.serverModule('store.js').then(({ mutateStore }) => mutateStore((store) => {
    const offer = store.offers.find((item) => item.id === accepted.id)
    offer.proposalEmails = [{ id: 'e1', sentAt: new Date().toISOString(), sentByName: 'Lola Marilia', to: ['compras@cliente.invalid'], cc: [], subject: 'Proposta comercial · Ponta de rosca', attachments: [{ id: 'f1', name: 'Proposta-13484.pdf', contentType: 'application/pdf', proposal: true }] }]
    offer.history.push({ id: 'mail', type: 'email', at: new Date().toISOString(), byName: 'Lola Marilia', title: 'Proposta enviada por e-mail', lines: [{ label: 'Para', to: 'compras@cliente.invalid' }, { label: 'Assunto', to: 'Proposta comercial · Ponta de rosca' }] })
    offer.attachments = [{ id: 'a1', name: 'desenho-ponta-de-rosca.pdf', size: 1000, contentType: 'application/pdf' }]
  }))
  const order = (await lola(`/offers/${accepted.id}/accept`, 'POST', { purchaseOrderNumber: '4500123', entryInvoiceNumber: '889' })).data.item
  assert.ok(order?.code, 'accepted')
  // Refused, and still in negotiation.
  const refused = await makeOffer('Rolo da esteira')
  await lola(`/offers/${refused.id}/finish`, 'POST')
  await lola(`/offers/${refused.id}/reject`, 'POST', { justification: 'Peça acima da capacidade do torno.' })
  const open = await makeOffer('Eixo da bomba')
  await lola(`/offers/${open.id}/finish`, 'POST')
  await generate(open, 800)
  await generate(open, 760)

  const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await signIn(page)
  await openSidebarItem(page, 'Ofertas e serviços')
  const row = (view, name) => view.locator('.offers-table-row:not(.offers-table-header)').filter({ hasText: name })
  const buttons = async (name) => (await row(page, name).locator('.offer-table-actions button').allInnerTexts()).map(plain)
  await row(page, 'PONTA DE ROSCA').waitFor()
  assert.deepEqual(await buttons('PONTA DE ROSCA'), ['Ver oferta', 'Ver OS', 'Desfazer aceite'])
  assert.deepEqual(await buttons('ROLO DA ESTEIRA'), ['Ver oferta', 'Desfazer recusa', 'Ver motivo'])
  assert.ok(!(await buttons('EIXO DA BOMBA')).includes('Ver oferta'))
  // "Ver oferta" takes the whole line, the two others below it with the same width.
  const boxes = await row(page, 'PONTA DE ROSCA').locator('.offer-table-actions button').evaluateAll((items) => items.map((item) => { const box = item.getBoundingClientRect(); return [Math.round(box.width), Math.round(box.top)] }))
  assert.ok(boxes[0][0] > boxes[1][0] * 1.8 && boxes[1][0] === boxes[2][0] && boxes[0][1] < boxes[1][1] && boxes[1][1] === boxes[2][1], JSON.stringify(boxes))
  await page.screenshot({ path: `${folder}/1-lista-1600.png` })

  // The screen: details at the left, history at the right.
  await row(page, 'PONTA DE ROSCA').getByRole('button', { name: 'Ver oferta', exact: true }).click()
  const screen = page.locator('.offer-overview')
  await screen.locator('.offer-event').first().waitFor()
  assert.equal(plain(await screen.locator('.offer-overview-situation').innerText()), 'Aceita')
  const fact = (name) => screen.locator('.os-order-summary > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}`) }) })
  assert.match(plain(await fact('Nº da cotação').innerText()), /13484 Modelo B/)
  assert.match(plain(await fact('Solicitante').innerText()), /MARCELO CARVALHO/)
  assert.match(plain(await fact('Nº do pedido de compra').innerText()), /4500123/)
  const titles = async () => (await screen.locator('.offer-event strong').allInnerTexts()).map(plain)
  assert.deepEqual(await titles(), ['Oferta aceita', 'Proposta enviada por e-mail', 'Cotação nº 13484 gerada', 'Cotação nº 13483 gerada', 'Cadastro da oferta concluído', 'Oferta alterada: materiais e etapas', 'Oferta alterada: materiais, etapas e características do serviço', 'Oferta inserida'])
  const changed = plain(await screen.locator('.offer-event').nth(5).innerText())
  assert.match(changed, /CARLOS SOUZA/)
  assert.match(changed, /Material alterado: TUBO 110MM \(PAREDE 6 MM\) · 4 m · R\$ 35,00\/m → TUBO 110MM \(PAREDE 6 MM\) · 6 m/)
  assert.match(changed, /Etapa incluída: PINTURA/)
  assert.equal(await screen.locator('.offer-history-partial').count(), 0)
  await page.screenshot({ path: `${folder}/2-ver-oferta-1600.png`, fullPage: true })

  // The "i" of the quotes and the PDF of the first quote, straight from its line of the history.
  await fact('Nº da cotação').getByRole('button', { name: 'Ver as cotações anteriores', exact: true }).click()
  const quotes = page.getByRole('dialog', { name: `Cotações · ${accepted.code}`, exact: true })
  await quotes.locator('.quote-row').nth(1).waitFor()
  assert.equal(await quotes.locator('.quote-row').count(), 2)
  await quotes.getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await screen.getByRole('button', { name: 'Ver o PDF: Cotação nº 13483 gerada', exact: true }).click()
  await page.locator('.payable-preview-frame').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.payable-preview-frame').waitFor({ state: 'detached' })

  // To the OS and back to the offer, then back to the list; a reload keeps the screen.
  await screen.locator('.os-detail-actions').getByRole('button', { name: `Ver ${order.code}`, exact: true }).click()
  await page.locator('.os-detail:not(.offer-overview)').waitFor()
  await page.getByRole('button', { name: 'Voltar para a tela anterior', exact: true }).click()
  await screen.locator('.offer-event').first().waitFor()
  await page.reload()
  await screen.locator('.offer-event').first().waitFor()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ path: `${folder}/3-ver-oferta-escuro.png`, fullPage: true })
  await page.evaluate(() => { delete document.documentElement.dataset.theme })
  await page.getByRole('button', { name: 'Voltar para a tela anterior', exact: true }).click()
  await row(page, 'ROLO DA ESTEIRA').getByRole('button', { name: 'Ver oferta', exact: true }).click()
  await screen.getByText('Oferta recusada', { exact: true }).waitFor()
  assert.match(plain(await screen.locator('.offer-event').first().innerText()), /Justificativa: Peça acima da capacidade do torno\./)
  await page.getByRole('button', { name: 'Voltar para a tela anterior', exact: true }).click()

  // In negotiation: the button inside the offer opens the same screen and comes back to the details.
  await row(page, 'EIXO DA BOMBA').getByRole('button', { name: 'Ver proposta', exact: true }).click()
  await page.getByRole('heading', { name: `Detalhes da oferta ${open.code}`, exact: true }).waitFor()
  await page.screenshot({ path: `${folder}/4-detalhes-com-botao.png` })
  await page.getByRole('button', { name: 'Histórico da oferta', exact: true }).click()
  await screen.locator('.offer-event').first().waitFor()
  assert.equal(plain(await screen.locator('.offer-overview-situation').innerText()), 'Proposta gerada')
  assert.ok((await titles()).includes('Cotação nº 13485 gerada'))
  await page.getByRole('button', { name: 'Voltar para a tela anterior', exact: true }).click()
  await page.getByRole('heading', { name: `Detalhes da oferta ${open.code}`, exact: true }).waitFor()

  // Narrower screens: nothing wider than the window; "Histórico da oferta" goes straight to the history on the phone.
  for (const [name, width, height] of [['notebook', 1366, 768], ['tablet', 1004, 628], ['ipad', 820, 1100], ['celular', 390, 844]]) {
    const small = await (await browser.newContext({ viewport: { width, height }, hasTouch: width < 900 })).newPage()
    small.on('pageerror', (error) => errors.push(error.message))
    await signIn(small)
    if (width < 700) await small.getByRole('button', { name: /menu/i }).first().click()
    await openSidebarItem(small, 'Ofertas e serviços')
    const line = row(small, 'PONTA DE ROSCA')
    await line.scrollIntoViewIfNeeded()
    await line.screenshot({ path: `${folder}/5-linha-${name}.png` })
    const cut = await line.locator('.offer-table-actions button').evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth + 1).map((item) => item.innerText))
    assert.deepEqual(cut, [], `${name}: every label fits its button`)
    await line.getByRole('button', { name: 'Ver oferta', exact: true }).click()
    await small.locator('.offer-event').first().waitFor()
    assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name}: no sideways scroll`)
    await small.screenshot({ path: `${folder}/6-ver-oferta-${name}.png`, fullPage: true })
    await small.context().close()
  }
  assert.deepEqual(errors, [])
  console.log('Ver oferta: buttons of the list, details, quotes, history with who did what, OS and back, refused, in negotiation, four widths passed.')
} finally {
  await browser.close()
  await fixture.close()
}
