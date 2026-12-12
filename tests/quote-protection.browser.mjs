import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// 2026-12-12 (OF-2026-0117): a quote already sent was erased by a correction in the descrição and the screens said nothing.
// The descrição, an attachment and "Fazer proposta" keep it; a change of price asks first, and "Manter a cotação" puts the
// screen back as it was; confirmed, the quote stays in sight as no longer valid, with its PDF.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const folder = 'test-results/quote-protection'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const errors = []

try {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, company: 'Cliente de teste', service: 'Tampa do recipiente', description: 'Fabricarão de tampa de nylon', quantity: 1 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'm1', name: 'Nylon', detail: '', unit: 'kg', quantity: 2, unitPrice: 170 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  const { draft } = (await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a`)).data
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice: 1684.32 }] }, option: { key: 'C', deadline: offerDraft.deadline } })).status, 200)
  await fixture.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    Object.assign(item.proposal, { generatedAt: '2026-12-04T10:59:35.419Z', generatedBy: 'CARLOS MODELO' })
    item.proposalEmails = [{ id: 'e1', sentAt: '2026-12-04T11:01:58.706Z', sentByName: 'CARLOS MODELO', from: 'a@example.invalid', to: ['comprador@example.invalid'], cc: [], subject: 'Proposta comercial nº 13483', message: 'Segue', signature: '', attachments: [{ id: 'f1', name: 'Proposta-13483.pdf', contentType: 'application/pdf', size: 10, proposal: true }] }]
    item.proposalDraft = { selectedKey: 'C', options: [{ key: 'C', margin: 30, discount: 0, deadline: offerDraft.deadline }], savedAt: '2026-12-04T10:57:03.000Z', savedByName: 'CARLOS MODELO' }
  })
  const stored = async () => (await fixture.adminRequest('/offers')).data.items.find((item) => item.id === offer.id)

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const nav = (name) => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
  const row = page.locator('.offers-table-row').filter({ hasText: offer.code })
  const note = page.locator('.quote-status')
  const saved = () => page.waitForResponse((response) => response.url().includes(`/offers/${offer.id}/resources`) && response.request().method() === 'PUT')

  // The list says it was sent; the details and Fazer proposta, which quote it is and by whom.
  await nav('Ofertas e serviços')
  assert.match(await row.locator('.offer-sent-since').innerText(), /^Enviada há/)
  await row.getByRole('button', { name: 'Ver proposta', exact: true }).click()
  await note.waitFor()
  const sentText = /Cotação nº 13483 · gerada em 04\/12\/2026 às 07:59 por CARLOS MODELO · enviada em 04\/12\/2026 às 08:01 por CARLOS MODELO/
  assert.match(await note.innerText(), sentText)

  // The descrição is corrected: the quote stays.
  const description = page.getByLabel('Descrição do serviço', { exact: true })
  await description.fill('Fabricação de tampa de nylon')
  let [answer] = await Promise.all([saved(), description.blur()])
  assert.equal(answer.status(), 200)
  assert.deepEqual([(await stored()).status, (await stored()).description], ['proposed', 'FABRICAÇÃO DE TAMPA DE NYLON'])
  await page.screenshot({ path: `${folder}/details-sent.png` })

  // A change of price asks first; "Manter a cotação" puts the material back.
  const dialog = page.getByRole('dialog', { name: 'Esta oferta já tem uma cotação enviada', exact: true })
  const material = page.locator('.offer-materials-list').first().locator('.offer-material-row').filter({ hasText: 'NYLON' })
  await material.getByRole('button', { name: /excluir|remover/i }).click()
  await dialog.waitFor()
  const asked = (await dialog.innerText()).replace(/\s+/g, ' ')
  assert.match(asked, /Nº 13483 · R\$ 1\.684,32 Gerada 04\/12\/2026 às 07:59 por CARLOS MODELO Enviada 04\/12\/2026 às 08:01 por CARLOS MODELO para comprador@example\.invalid/)
  assert.match(asked, /ela deixa de valer/)
  assert.equal(await dialog.getByRole('button', { name: 'Manter a cotação', exact: true }).evaluate((button) => button === document.activeElement), true, 'Enter keeps the quote')
  await page.screenshot({ path: `${folder}/ask-1440.png` })
  await dialog.getByRole('button', { name: 'Manter a cotação', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.getByText('Nada foi mudado: a cotação nº 13483 continua valendo.', { exact: true }).waitFor()
  await material.waitFor()
  assert.equal(await page.locator('.offer-details-shell .workflow-error').count(), 0, 'kept on purpose: not an error')
  assert.deepEqual([(await stored()).status, (await stored()).resources.materials.length], ['proposed', 1])
  // Esc does the same.
  await material.getByRole('button', { name: /excluir|remover/i }).click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await material.waitFor()

  // Editar: the label of the field printed on the quote asks too, over the form, which stays open with what was typed.
  await page.locator('.offer-information-edit').click()
  const form = page.getByRole('dialog', { name: 'Editar informações do serviço', exact: true })
  await form.getByRole('textbox', { name: /Descrição do serviço/ }).fill('Tampa de nylon conforme amostra')
  assert.equal(await form.locator('.offer-info-edit-notes').count(), 0, 'the descrição does not touch the quote')
  await form.getByLabel('Quantidade *', { exact: true }).fill('2')
  assert.match(await form.locator('.offer-info-edit-notes').innerText(), /A cotação nº 13483, já enviada, deixa de valer com esta mudança\./)
  await form.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await dialog.waitFor()
  await page.screenshot({ path: `${folder}/ask-over-form-1440.png` })
  await dialog.getByRole('button', { name: 'Manter a cotação', exact: true }).click()
  await form.getByText('Nada foi mudado: a cotação nº 13483 continua valendo.', { exact: true }).waitFor()
  assert.equal(await form.getByLabel('Quantidade *', { exact: true }).inputValue(), '2')
  await form.getByRole('button', { name: 'Cancelar', exact: true }).click()

  // "Fazer proposta" saves the details and goes on without asking anything: nobody changed the offer.
  await page.locator('.offer-details-footer .offer-proposal-button').click()
  await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()
  assert.match(await note.innerText(), sentText)
  assert.equal((await stored()).status, 'proposed')
  await page.screenshot({ path: `${folder}/proposal-sent.png` })
  await page.getByRole('button', { name: 'Voltar para detalhes', exact: true }).click()

  // Another item: the same question.
  await page.getByRole('button', { name: /Adicionar item/ }).click()
  const adding = page.getByRole('dialog').filter({ hasText: /Adicionar item/ }).last()
  await adding.getByLabel(/Peça\/Serviço/).fill('Anel de vedação')
  await adding.getByLabel(/Quantidade \*/).fill('2')
  const text = adding.getByLabel(/Descrição/)
  if (await text.count()) await text.first().fill('Anel')
  await adding.getByRole('button', { name: /^Adicionar/ }).last().click()
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Manter a cotação', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  assert.equal((await stored()).extraItems, undefined)

  // Confirmed: the change is made, and the screens keep saying that the client has that quote.
  await page.reload()
  await nav('Ofertas e serviços')
  await row.getByRole('button', { name: 'Ver proposta', exact: true }).click()
  await material.getByRole('button', { name: /excluir|remover/i }).click()
  await dialog.waitFor()
  ;[answer] = await Promise.all([saved(), dialog.getByRole('button', { name: 'Mudar mesmo assim', exact: true }).click()])
  assert.equal(answer.status(), 200)
  await page.locator('.quote-status--lost').waitFor()
  assert.match(await note.innerText(), /Cotação nº 13483 não vale mais desde \d\d\/\d\d\/\d{4} às \d\d:\d\d \(LOLA MARILIA mudou a oferta\)\. Ela foi enviada em 04\/12\/2026 às 08:01 por CARLOS MODELO\. Gere outra para aceitar a oferta\./)
  await page.screenshot({ path: `${folder}/details-lost.png` })
  await note.getByRole('button', { name: 'Ver cotações', exact: true }).click()
  const quotes = page.getByRole('dialog', { name: `Cotações · ${offer.code}`, exact: true })
  const line = (await quotes.locator('.quote-row').innerText()).replace(/\s+/g, ' ')
  assert.match(line, /Nº 13483 Modelo A Gerada em 04\/12\/2026, 07:59 por CARLOS MODELO Enviada por e-mail em 04\/12\/2026, 08:01 por CARLOS MODELO Deixou de valer em .* por Lola Marilia R\$ 1\.684,32 Ver PDF/i)
  const [pdf] = await Promise.all([page.waitForResponse((response) => /\/quotes\/[^/]+\/pdf$/.test(response.url())), quotes.locator('.quote-row').click()])
  assert.equal(pdf.status(), 200)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await nav('Ofertas e serviços')
  assert.match(await row.locator('.offer-status-cell').innerText(), /Proposta salva[\s\S]*Enviada em 04\/12, não vale mais/)
  await page.screenshot({ path: `${folder}/list-lost.png` })
  await row.getByRole('button', { name: 'Proposta salva', exact: true }).click()
  await page.locator('.quote-status--lost').waitFor()

  // On the phone and in the dark look.
  await fixture.mutateStore((store) => { const item = store.offers.find((entry) => entry.id === offer.id); const [quote] = item.quoteHistory; Object.assign(item, { status: 'proposed', proposal: { key: 'C', title: 'Opção C', deadline: offerDraft.deadline, serviceValue: 1240, osValue: 1684.32, margin: 30, discount: 0, generatedAt: quote.generatedAt, generatedBy: quote.generatedByName, document: quote.document }, quoteHistory: [] }); item.resources.materials = [{ id: 'm1', name: 'NYLON', detail: '', unit: 'kg', quantity: 2, unitPrice: 170 }] })
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
    await page.getByRole('button', { name: /menu/i }).first().click()
    await nav('Ofertas e serviços')
    await row.getByRole('button', { name: 'Ver proposta', exact: true }).click()
    await note.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing overflows')
    await note.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${folder}/details-390-${theme}.png` })
    await material.getByRole('button', { name: /excluir|remover/i }).click()
    await dialog.waitFor()
    await page.screenshot({ path: `${folder}/ask-390-${theme}.png` })
    await dialog.getByRole('button', { name: 'Manter a cotação', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  assert.deepEqual(errors, [])
  console.log('quote-protection.browser: ok')
} finally {
  await browser.close()
  await fixture.close()
}
