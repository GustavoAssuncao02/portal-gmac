import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Ver OS (2026-12-11): the "i" beside the Nº da cotação opens every quote of the offer; a click on a previous one shows its
// PDF, without downloading. On the computer and on the phone, in the light and the dark look.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const folder = 'test-results/quote-history'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const errors = []

async function offerWithQuotes(service, quotes) {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, quantity: 1 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  for (const [model, unitPrice] of quotes) {
    const { draft } = (await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=${model}`)).data
    const result = await fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice }] }, option: { key: 'A', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
  }
  return { offer, order: (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item }
}
async function signIn(page) {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
}

try {
  const changed = await offerWithQuotes('Carrinho transportador', [['model-a', 5000], ['model-b', 5500], ['model-a', 6000]])
  const single = await offerWithQuotes('Eixo da bomba', [['model-a', 800]])
  // An older quote, erased before the history existed, whose PDF went by e-mail.
  await fixture.mutateStore((store) => { store.offers.find((item) => item.id === changed.offer.id).proposalEmails = [{ id: 'old', sentAt: '2026-11-27T14:20:00.000Z', sentByName: 'CARLOS', to: ['comprador@example.invalid'], subject: 'Proposta', attachments: [{ id: 'old-file', name: 'Proposta-13400.pdf', contentType: 'application/pdf', size: 10, proposal: true }] }] })

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await signIn(page)
  const openFromPanel = async (view, order) => {
    await view.locator('.sidebar').getByRole('button', { name: 'Serviços em andamento', exact: true }).click()
    await view.locator('.admin-os-table tbody tr').filter({ hasText: order.service }).getByRole('button', { name: 'Ver OS', exact: true }).click()
    await view.locator('.os-detail').waitFor()
  }
  await openFromPanel(page, changed.order)
  const fact = page.locator('.os-order-summary > div').filter({ has: page.locator('dt', { hasText: /^Nº da cotação$/ }) })
  assert.match(await fact.innerText(), /13485\s+Modelo A/)
  const info = fact.getByRole('button', { name: 'Ver as cotações anteriores', exact: true })
  // The button sits beside the name and does not push the fields of the line out of place.
  const tops = await page.locator('.os-order-summary > div').evaluateAll((items) => items.slice(5, 10).map((item) => Math.round(item.querySelector('dd').getBoundingClientRect().top)))
  assert.ok(new Set(tops).size === 1, `fields aligned: ${tops}`)
  await page.screenshot({ path: `${folder}/order-1440.png` })
  await info.click()
  const modal = page.getByRole('dialog', { name: `Cotações · ${changed.order.code}`, exact: true })
  await modal.getByText('Cotação principal', { exact: true }).waitFor()
  const rows = async () => (await modal.locator('.quote-row').allInnerTexts()).map((text) => text.replace(/\s+/g, ' '))
  const listed = await rows()
  assert.equal(listed.length, 4)
  assert.match(listed[0], /Nº 13485 Modelo A Gerada em .* R\$ 6\.000,00 Ver PDF/)
  assert.match(listed[1], /Nº 13484 Modelo B Gerada em .* R\$ 5\.500,00 Ver PDF/)
  assert.match(listed[2], /Nº 13483 Modelo A Gerada em .* R\$ 5\.000,00 Ver PDF/)
  assert.match(listed[3], /Nº 13400 Enviada por e-mail em 27\/11\/2026, 11:20 por CARLOS Ver PDF/)
  await page.screenshot({ path: `${folder}/modal-1440.png` })

  // The previous quote opens on the screen, over the list, and closing it goes back to the list.
  const [pdf] = await Promise.all([page.waitForResponse((response) => /\/quotes\/[^/]+\/pdf$/.test(response.url())), modal.getByRole('button', { name: 'Ver o PDF da cotação 13483', exact: true }).click()])
  assert.deepEqual([pdf.status(), pdf.headers()['content-type']], [200, 'application/pdf'])
  const preview = page.getByRole('dialog', { name: 'Proposta-13483.pdf', exact: true })
  await preview.locator('iframe').waitFor()
  assert.equal((await pdf.body()).subarray(0, 4).toString(), '%PDF')
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })
  assert.equal(await modal.isVisible(), true, 'Esc closes only the PDF')
  // The current one too.
  await modal.getByRole('button', { name: 'Ver o PDF da cotação 13485', exact: true }).click()
  await page.getByRole('dialog', { name: 'Proposta-13485.pdf', exact: true }).getByRole('button', { name: 'Fechar', exact: true }).click()
  await modal.getByRole('button', { name: 'Fechar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })

  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await info.click()
  await modal.locator('.quote-row').first().waitFor()
  await page.screenshot({ path: `${folder}/modal-dark.png` })
  await modal.getByRole('button', { name: 'Fechar', exact: true }).click()
  await context.close()

  // A single quote says so; on the phone nothing goes out of the screen.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage()
  phone.on('pageerror', (error) => errors.push(error.message))
  for (const [order, name] of [[single.order, 'single'], [changed.order, 'changed']]) {
    await signIn(phone)
    await phone.getByRole('button', { name: /menu/i }).first().click()
    await openFromPanel(phone, order)
    await phone.getByRole('button', { name: 'Ver as cotações anteriores', exact: true }).click()
    const window = phone.getByRole('dialog', { name: `Cotações · ${order.code}`, exact: true })
    await window.locator('.quote-row').first().waitFor()
    if (order === single.order) await window.getByText('Nenhuma cotação anterior.', { exact: true }).waitFor()
    assert.ok(await window.locator('.payable-modal-body').evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'no sideways scroll')
    await phone.screenshot({ path: `${folder}/phone-${name}.png` })
    await phone.evaluate(() => sessionStorage.clear())
  }
  assert.deepEqual(errors, [])
  console.log('Quote history passed: the "i" beside Nº da cotação, every quote with its PDF, the one sent by e-mail before the history, dark look and phone.')
} finally {
  await browser.close()
  await fixture.close()
}
