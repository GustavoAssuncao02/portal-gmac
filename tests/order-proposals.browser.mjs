import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Propostas da OS (2026-12-22): below the Nota de retorno of Ver OS, the quotes of the offer, "Gerar nova proposta" (from zero
// or with the one of now as the model, with the same number or a new one), the Desconto e juros at the end of the letter, the
// "i" of who did what and the e-mail of the proposal.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
await mkdir('test-results', { recursive: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const plain = (text) => text.replace(/\s+/g, ' ').trim()
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = async (route, method, body) => { const result = await fixture.request(route, method, body, { Authorization: `Bearer ${token}` }); assert.ok(result.status < 300, `${route} ${result.status} ${JSON.stringify(result.data)}`); return result.data }
  // 10 kg at R$ 8,00 and 5 h of Torno CNC at R$ 90,00: cost R$ 530,00; 20% of gross profit, R$ 636,00; R$ 36,00 of discount.
  await api('/machines/import', 'POST', { items: [{ id: 'm-torno', name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 }] })
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 1, service: 'Eixo com nova proposta' })).data.item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'm1', name: 'Chapa', detail: '1/4', unit: 'kg', quantity: 10, unitPrice: 8 }], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: 'm-torno' } } })
  const { draft } = await api(`/offers/${offer.id}/proposal-draft?model=model-a&value=636&discount=36`, 'GET')
  await api(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal }, option: { key: 'A', margin: 20, discount: 5.66, discountValue: 36, deadline: offer.deadline } })
  const order = (await api(`/offers/${offer.id}/accept`, 'POST', {})).item

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Serviços em andamento', exact: true }).click()
  await page.locator('.admin-os-table tbody tr').filter({ hasText: 'EIXO COM NOVA PROPOSTA' }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const detail = page.locator('.os-detail')
  await detail.waitFor()
  const fact = async (label) => plain(await detail.locator('.os-proposal .os-facts > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd').innerText())
  assert.deepEqual([await fact('Valor da OS'), await fact('Desconto')], ['R$ 600,00', 'R$ 36,00 (5,66%)'])

  // The section comes right after the Nota de retorno, with the quote that is valid for the OS.
  const section = detail.locator('.os-proposals')
  await section.locator('.quote-row').first().waitFor()
  assert.deepEqual(await detail.locator('.os-detail-secondary > section h3').evaluateAll((titles) => titles.slice(-2).map((title) => title.textContent)), ['Nota de retorno', 'Propostas'])
  assert.equal(plain(await section.locator('.order-proposal-badge').innerText()), 'Vale para a OS')
  assert.match(plain(await section.locator('.quote-row').first().innerText()), /Nº 13483 Modelo A .* R\$ 600,00/)
  await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-proposals-section.png', fullPage: true })

  // Gerar nova proposta: how it starts and which number it has.
  await section.getByRole('button', { name: 'Gerar nova proposta', exact: true }).click()
  const asking = page.getByRole('dialog', { name: 'Gerar nova proposta', exact: true })
  await asking.waitFor()
  const next = asking.getByRole('button', { name: 'Continuar', exact: true })
  assert.equal(await next.isDisabled(), true)
  await asking.getByText('Usar a proposta atual como modelo', { exact: true }).click()
  await asking.getByText('Manter o nº 13483', { exact: true }).click()
  await page.screenshot({ path: 'test-results/order-proposals-choice.png' })
  await next.click()
  const form = page.getByRole('dialog', { name: 'Nova proposta · Modelo A', exact: true })
  await form.getByLabel('Juros', { exact: true }).waitFor()
  assert.equal(await form.getByLabel('Valor unitário do item 1', { exact: true }).inputValue(), '636,00')
  assert.deepEqual([await form.getByLabel('Desconto', { exact: true }).inputValue(), await form.getByLabel('Juros', { exact: true }).inputValue()], ['', ''], 'zeroed')
  assert.equal(await form.locator('.proposal-adjust-summary').count(), 0)
  assert.match(plain(await form.locator('.proposal-own-number').innerText()), /mesmo número da anterior: 13483/)
  const marks = [form.getByLabel('Mostrar o desconto no PDF', { exact: true }), form.getByLabel('Mostrar os juros no PDF', { exact: true })]
  assert.deepEqual([await marks[0].isChecked(), await marks[1].isChecked()], [false, false], 'unmarked by default')
  await form.getByLabel('Juros', { exact: true }).fill('64,00')
  await marks[1].check()
  const summary = form.locator('.proposal-adjust-summary')
  await summary.waitFor()
  assert.equal(plain(await summary.innerText()), 'Valor original R$ 636,00 Juros + R$ 64,00 (10,06%) Valor final R$ 700,00')
  await form.getByLabel('Desconto', { exact: true }).fill('700,00')
  await form.getByRole('alert').filter({ hasText: 'O desconto deve ser menor que o valor original da proposta.' }).waitFor()
  await form.getByLabel('Desconto', { exact: true }).fill('')
  await summary.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-proposals-form.png' })
  await form.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  await section.locator('.quote-history-notice').filter({ hasText: 'Nova proposta gerada.' }).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.os-proposals .quote-row').length === 2)
  assert.deepEqual([await fact('Valor da OS'), await fact('Desconto'), await fact('Juros')], ['R$ 700,00', 'Sem desconto', 'R$ 64,00 (10,06%)'])
  assert.match(plain(await section.locator('.order-proposal-entry--current .quote-row').innerText()), /Nº 13483 .* R\$ 700,00/)

  // The "i": who did what with the proposal, and when.
  await section.getByRole('button', { name: 'Ver o histórico das propostas', exact: true }).click()
  const history = page.getByRole('dialog', { name: `Histórico das propostas · ${order.code}`, exact: true })
  await history.locator('tbody tr').first().waitFor()
  const rows = await history.locator('tbody tr').evaluateAll((list) => list.map((row) => [...row.cells].map((cell) => cell.innerText).join(' ').replace(/\s+/g, ' ').trim()))
  assert.equal(rows.length, 2)
  assert.match(rows[0], /Gustavo Nova proposta gerada na OS Modelo A nº 13483 · Valor original R\$ 636,00 · Juros R\$ 64,00 \(10,06%\) · Valor final R\$ 700,00 Nova proposta gerada na OS com a anterior como modelo\./)
  assert.match(rows[1], /Proposta gerada Modelo A nº 13483 · Valor original R\$ 636,00 · Desconto R\$ 36,00 \(5,66%\), não exibido no PDF · Valor final R\$ 600,00/)
  await page.screenshot({ path: 'test-results/order-proposals-history.png' })
  await history.getByRole('button', { name: 'Fechar', exact: true }).click()
  await history.waitFor({ state: 'detached' })

  // The e-mail of the proposal, the same window of Fazer proposta.
  await section.getByRole('button', { name: 'Enviar por e-mail', exact: true }).click()
  const email = page.locator('.payable-modal').filter({ has: page.getByRole('button', { name: /Enviar/ }) }).last()
  await email.waitFor()
  await page.screenshot({ path: 'test-results/order-proposals-email.png' })
  await page.keyboard.press('Escape')
  await email.waitFor({ state: 'detached' })

  // Editar OS: the discount in R$, with its % beside.
  await detail.getByRole('button', { name: 'Editar OS', exact: true }).click()
  const editing = page.getByRole('dialog')
  await editing.getByRole('tab', { name: 'Proposta e anexos', exact: true }).click()
  const discount = editing.getByLabel('Desconto (R$)', { exact: true })
  assert.equal(await discount.inputValue(), '0')
  // The Valor da OS typed here is the one charged, also with the PDF of a proposal (until 2026-12-22 it was kept and ignored).
  await editing.getByLabel('Valor da OS (R$)', { exact: true }).fill('680')
  await discount.fill('20')
  assert.match(plain(await editing.locator('.os-edit-field').filter({ hasText: 'Desconto (R$)' }).innerText()), /3,14% do valor antes do desconto/)
  await editing.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await editing.waitFor({ state: 'detached' })
  await page.waitForFunction(() => [...document.querySelectorAll('.os-proposal .os-facts dt')].some((dt) => dt.textContent === 'Desconto' && /20,00/.test(dt.nextElementSibling?.textContent || '')))
  assert.deepEqual([await fact('Valor da OS'), await fact('Desconto')], ['R$ 680,00', 'R$ 20,00 (3,14%)'])
  // The quote itself is still the one of the PDF.
  assert.match(plain(await section.locator('.order-proposal-entry--current .quote-row').innerText()), /Nº 13483 .* R\$ 700,00/)
  // The real cost of the OS follows the value of the new proposal.
  await page.waitForFunction(() => /680,00/.test(document.querySelector('.os-costs .os-facts dd')?.textContent || ''))
  // The "i" of the proposals says the change of Editar OS.
  await section.getByRole('button', { name: 'Ver o histórico das propostas', exact: true }).click()
  const changes = page.getByRole('dialog', { name: `Histórico das propostas · ${order.code}`, exact: true })
  await changes.locator('tbody tr').first().waitFor()
  assert.match(plain(await changes.locator('tbody tr').first().innerText()), /Proposta alterada em Editar OS Valor da OS: R\$ 700,00 → R\$ 680,00/)
  await changes.getByRole('button', { name: 'Fechar', exact: true }).click()

  // Phone: the section fits.
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no page overflow')
  await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-proposals-mobile.png' })
  assert.deepEqual(errors, [])
  console.log('Order proposals passed: Propostas below the Nota de retorno, new proposal as the model with the same number, Desconto e juros in the letter, the history of the proposal, the e-mail and the discount in R$ in Editar OS.')
} catch (error) {
  await page.screenshot({ path: 'test-results/order-proposals-failure.png', fullPage: true })
  console.error('Erros da página:', errors)
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
