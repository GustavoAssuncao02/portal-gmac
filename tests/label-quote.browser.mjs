import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createTestDatabase, createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { yearsOfExperience } from '../server/emailSignature.js'

// An etiqueta (server/labelQuotes.js): its OS opens without proposal, "Não faturado" opens the hours and the material
// really used, the material is corrected (back to the stock), the quote is generated and only then the OS is concluded with
// the quote value. Also the e-mail with the "Medição de etiqueta" template and the signature, and Cadastros › Modelos de e-mail.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const stock = await createTestDatabase('gmac_test_label_browser')
const fixture = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method = 'GET', body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const balance = async (id) => Number((await api('/inventory')).data.items.find((item) => item.id === id).quantity)
  const steel = (await api('/inventory', 'POST', { name: 'Aço SAE 1045', unit: 'kg', quantity: 10, unitPrice: 20 })).data
  const offer = (await api('/offers', 'POST', { ...offerDraft, company: 'Belgo Bekaert', service: 'Eixo do redutor', labelNumber: '4521', quantity: 1 })).data.item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20, inventoryId: steel.id, stockAvailable: 10, stockStatus: 'available', purchaseQuantity: 0 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await api(`/offers/${offer.id}/finish`, 'POST', {})
  await api('/account/email-signature', 'PATCH', { jobTitle: 'Assistente Comercial' })
  // FAI and FAC of Cadastros › Modelos de e-mail (2026-12-15).
  await api('/email-recipient-groups/fai', 'PUT', { to: 'Souza, Lukas Teste <lukas.teste@example.invalid>' })
  await api('/email-recipient-groups/fac', 'PUT', { to: 'Sousa, Marcio Teste <marcio.teste@example.invalid>; Brito, Vitor Teste <vitor.teste@example.invalid>', cc: 'Carvalho, Francisco Teste <francisco.teste@example.invalid>' })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // The offer list marks it and opens the OS straight away, without proposal.
  await openSidebarItem(page, 'Ofertas e serviços')
  const offerRow = page.locator('.offers-table-row').filter({ hasText: 'Etiqueta: 4521' })
  await offerRow.locator('.offer-review-button, .offer-creating-badge').click()
  await page.getByRole('button', { name: 'Abrir OS da etiqueta', exact: true }).click()
  const opening = page.getByRole('dialog', { name: 'Abrir a OS da etiqueta?', exact: true })
  await opening.getByText('Orçamento pendente').first().waitFor()
  // The client has no price yet, so usually no purchase order either: the OS opens without it.
  await opening.getByLabel('Nº do pedido de compra').waitFor()
  await opening.getByRole('button', { name: 'Abrir OS com informações pendentes', exact: true }).click()
  await opening.waitFor({ state: 'hidden' })
  const order = (await api('/operations/orders')).data.items.find((item) => item.offerId === offer.id)
  assert.ok(order, 'the OS was opened')
  assert.equal(await balance(steel.id), 10, 'nothing leaves the stock by itself')

  // The operators finish every piece (1 h estimated, 1,5 h real).
  await fixture.mutateStore((store) => { const row = store.orders.find((item) => item.code === order.code); row.operation = { ...order.operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T12:00:00Z', completionAcknowledgedAt: null, activeSession: null, stageTimeMs: { [order.operation.stages[0].key]: 90 * 60000 } } })
  // Written straight into the store, so no live event: the page is loaded again.
  await page.reload()
  await page.locator('.sidebar').waitFor()

  await openSidebarItem(page, 'Serviços em andamento')
  const row = page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: order.code })
  await row.getByRole('button', { name: 'Não faturado', exact: true }).waitFor()
  await row.screenshot({ path: 'test-results/label-quote-row.png' })
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  const modal = page.getByRole('dialog', { name: `Não faturado · ${order.code}`, exact: true })
  await modal.getByText('Orçamento pendente: gere o orçamento').waitFor()
  assert.match(await modal.locator('.label-quote-table').first().innerText(), /1 h[\s\S]*1,5 h/)
  assert.equal(await modal.getByRole('button', { name: 'Concluir OS', exact: true }).isDisabled(), true, 'blocked until the quote exists')
  assert.equal(await modal.getByRole('button', { name: 'Enviar por e-mail', exact: true }).isDisabled(), true)

  // Less material than estimated: the quote follows what was really used.
  await modal.getByLabel('Quantidade usada de Aço SAE 1045', { exact: true }).fill('2')
  assert.equal(await modal.getByRole('button', { name: 'Gerar orçamento', exact: true }).isDisabled(), true, 'save the material first')
  await modal.getByRole('button', { name: 'Salvar material', exact: true }).click()
  await modal.getByText('Material salvo.', { exact: true }).waitFor()
  assert.equal(await balance(steel.id), 10, 'nothing had left it')

  // The quote: the model is chosen (2026-12-07: A, B or Etiqueta; Nestlé only for a Nestlé client), with the real hours.
  await modal.getByRole('button', { name: 'Gerar orçamento', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Escolha o modelo do orçamento', exact: true })
  await chooser.locator('.proposal-model-card').first().waitFor()
  assert.deepEqual(await chooser.locator('.proposal-model-card strong').allInnerTexts(), ['Modelo A', 'Modelo B', 'Etiqueta'])
  await chooser.locator('.proposal-model-card--etiqueta').click()
  const quote = page.getByRole('dialog', { name: 'Orçamento da etiqueta · Etiqueta', exact: true })
  await quote.waitFor()
  assert.equal(await quote.getByLabel('Etiqueta', { exact: true }).inputValue(), '4521')
  // This OS has no machine on its stage, so the user picks the sheet line of the real hours (the portal remembers it).
  const line = quote.getByLabel(/^Linha da planilha para/).first()
  const option = (await line.locator('option').allInnerTexts()).find((text) => /Torno CNC/.test(text))
  await line.selectOption({ label: option })
  assert.equal(await quote.getByLabel('Horas de Serv Usinagem em Torno CNC', { exact: true }).inputValue(), '1,5')
  await quote.getByLabel('Requisitante', { exact: true }).fill('Joaci')
  await page.screenshot({ path: 'test-results/label-quote-form.png' })
  // An e-mail of this offer was already sent (2026-12-04: the next one asks first).
  await fixture.mutateStore((store) => { store.offers.find((item) => item.id === offer.id).proposalEmails = [{ id: 'sent-before', sentAt: '2026-11-30T17:08:00.000Z', sentBy: 'employee-26', sentByName: 'MARIA DA SILVA', to: ['comprador@example.invalid'], subject: 'MEDIÇÃO ETIQUETA Nº 4521', attachments: [] }] })
  const download = page.waitForEvent('download')
  await quote.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  assert.equal((await download).suggestedFilename(), 'Etiqueta-4521.pdf')
  await quote.waitFor({ state: 'hidden' })
  await modal.getByText('Orçamento gerado. Envie por e-mail e conclua a OS.').waitFor()
  const generated = (await api(`/orders/${order.code}/label-quote`)).data.quote
  assert.equal(generated.pending, false)
  assert.ok(generated.total > 0)
  await page.screenshot({ path: 'test-results/label-quote-modal.png' })

  // 2026-12-04: a quote already generated, or an e-mail already sent, is confirmed first; Cancelar opens nothing.
  await modal.getByRole('button', { name: 'Gerar orçamento novamente', exact: true }).click()
  const again = page.getByRole('dialog', { name: 'Já existe um orçamento gerado', exact: true })
  assert.match(await again.innerText(), /Esta OS já tem um orçamento em PDF/)
  assert.match(await again.innerText(), /Ele já foi enviado por e-mail: 30\/11\/2026 às 14:08 · por MARIA DA SILVA/)
  await again.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await again.waitFor({ state: 'detached' })
  assert.equal(await quote.count(), 0, 'Cancelar does not open the quote')
  await modal.getByRole('button', { name: 'Enviar por e-mail', exact: true }).click()
  const sentBefore = page.getByRole('dialog', { name: 'Orçamento já enviado por e-mail', exact: true })
  assert.match(await sentBefore.innerText(), /Já foi enviado um e-mail com o orçamento desta OS/)
  await page.screenshot({ path: 'test-results/email-again-confirm.png' })
  await sentBefore.getByRole('button', { name: 'Enviar outro e-mail', exact: true }).click()
  // The e-mail comes with the etiqueta template and the signature with name and role.
  const email = page.locator('.proposal-email-modal, [role="dialog"]').filter({ has: page.getByLabel('Modelo', { exact: true }) }).last()
  const picker = email.getByLabel('Modelo', { exact: true })
  await picker.waitFor()
  assert.equal(await picker.locator('option:checked').innerText(), 'Medição de etiqueta')
  assert.equal(await email.getByLabel('Assunto', { exact: true }).inputValue(), 'MEDIÇÃO ETIQUETA Nº 4521')
  const signature = email.getByLabel('Assinatura do e-mail', { exact: true })
  const signed = await signature.innerText()
  for (const part of [new RegExp(`${yearsOfExperience()} anos de experiência`), /Lola Marilia\s+Assistente Comercial/, /comercial@gmacmetalurgica\.com\.br/]) assert.match(signed, part)
  // With a label number: FAI, FAC or "Escolher manualmente" (the default, with the suggested recipients and a list of
  // the people of both groups under Para and Cc).
  const chips = (label) => email.locator('.proposal-email-row', { has: page.getByLabel(label, { exact: true }) }).locator('.proposal-email-chip').evaluateAll((items) => items.map((item) => item.firstChild.textContent))
  const manual = email.getByRole('radio', { name: 'Escolher manualmente', exact: true })
  assert.ok(await manual.isChecked())
  const suggested = await chips('Para')
  const pick = email.getByLabel('Adicionar em Para da lista FAI e FAC', { exact: true })
  assert.deepEqual(await pick.locator('optgroup').evaluateAll((items) => items.map((item) => item.label)), ['FAI', 'FAC'])
  await pick.selectOption('lukas.teste@example.invalid')
  assert.deepEqual(await chips('Para'), [...suggested, 'lukas.teste@example.invalid'])
  await email.getByLabel('Adicionar em Cc da lista FAI e FAC', { exact: true }).selectOption('francisco.teste@example.invalid')
  assert.deepEqual(await chips('Cc'), ['francisco.teste@example.invalid'])
  await email.getByRole('radio', { name: 'FAC', exact: true }).check()
  assert.deepEqual(await chips('Para'), ['marcio.teste@example.invalid', 'vitor.teste@example.invalid'])
  assert.deepEqual(await chips('Cc'), ['francisco.teste@example.invalid'])
  assert.equal(await pick.count(), 0, 'the list is only for the manual choice')
  await page.screenshot({ path: 'test-results/email-label-groups.png' })
  await manual.check()
  assert.deepEqual(await chips('Para'), suggested)
  assert.deepEqual(await chips('Cc'), [])
  await picker.selectOption({ label: 'Proposta comercial' })
  assert.match(await email.getByLabel('Assunto', { exact: true }).inputValue(), /^Proposta comercial nº/)
  await page.keyboard.press('Escape')
  await email.waitFor({ state: 'hidden' }).catch(async () => { await email.getByRole('button', { name: 'Fechar janela', exact: true }).first().click() })

  // Concluir OS asks for the NF-e, with the quote value as the value of the OS.
  await modal.getByRole('button', { name: 'Concluir OS', exact: true }).click()
  const schedule = page.getByRole('dialog', { name: `NF-e · ${order.code}`, exact: true })
  await schedule.getByRole('button', { name: 'Selecionar PDF da NF-e', exact: true }).waitFor()
  const spaces = (text) => text.replace(/\s/g, ' ')
  assert.equal(spaces(await schedule.locator('.receivable-order-facts div').filter({ hasText: 'Valor da OS' }).locator('dd').innerText()), spaces(generated.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })), 'the quote value')
  await schedule.getByRole('button', { name: 'Fechar janela', exact: true }).click()

  // Cadastros › Modelos de e-mail: the two templates of the portal and a new one.
  await openSidebarItem(page, 'Modelos de e-mail')
  const table = page.locator('.email-templates-table tbody')
  await table.getByText('Medição de etiqueta', { exact: true }).waitFor()
  assert.equal(await table.getByText('Padrão do portal').count(), 2)
  await page.getByRole('button', { name: 'Novo modelo', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Novo modelo de e-mail', exact: true })
  await form.getByLabel('Nome do modelo', { exact: true }).fill('Medição Belgo FAI')
  await form.getByLabel('Assunto', { exact: true }).fill('MEDIÇÃO FAI ')
  await form.getByRole('button', { name: '{etiqueta}', exact: true }).click()
  assert.equal(await form.getByLabel('Assunto', { exact: true }).inputValue(), 'MEDIÇÃO FAI {etiqueta}', 'the field goes where the cursor was')
  await form.getByLabel('Texto do e-mail', { exact: true }).fill('{saudacao},\n\nSegue a medição.')
  await form.getByRole('button', { name: 'Salvar modelo', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await table.getByText('Medição Belgo FAI', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/email-templates.png' })

  assert.deepEqual(errors, [])
  console.log('Etiqueta: OS without proposal, real hours, real material, quote before concluding, e-mail template and signature, Modelos de e-mail passed.')
} finally {
  await browser.close()
  await fixture.close()
  await stock.drop()
}
