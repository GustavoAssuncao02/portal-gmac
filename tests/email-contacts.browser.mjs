import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { EMAIL_CONTACTS_TYPE } from '../src/emailContacts.js'

// Contatos sugeridos (2026-12-16): typing "gus" in Para or Cc of the proposal e-mail lists the contacts that start with
// it; the arrows choose, Enter, Tab or a click adds, Esc closes only the list. An address typed for the first time is
// suggested from the next e-mail on. The Outlook CSV is imported once in Desenvolvedor (the demo administrator has a
// developer CPF); Modelos de e-mail has no list of contacts.
const env = { DEMO_ADMIN_CPF: '02427847550', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env, developerRoutes: true })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })).status, 200)
  const contacts = [
    { email: 'gustavo.teste@fornecedor.example.invalid', name: 'Gustavo Teste', count: 40 },
    { email: 'gusmao@cliente.example.invalid', name: 'Paulo Gusmão', count: 12 },
    { email: 'ana.souza@cliente.example.invalid', name: 'Ana Souza', count: 30 },
    { email: 'bruno.lima@cliente.example.invalid', name: 'Bruno Lima', count: 5 },
    { email: 'joao@empresa.example.com.br', name: 'João', count: 3 },
  ]
  assert.equal((await fixture.request('/email-contacts/import', 'POST', { contacts }, { ...fixture.admin, 'Content-Type': EMAIL_CONTACTS_TYPE })).status, 200)

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // Desenvolvedor: the CSV of Outlook (in the Windows code page, as older Outlook writes it).
  await page.locator('.sidebar').getByRole('button', { name: 'Desenvolvedor', exact: true }).click()
  const csv = ['"Assunto","Corpo","De: (Nome)","Para: (Endereço)","De: (Tipo)","Para: (Nome)","Para: (Endereço)","Para: (Tipo)","CC: (Nome)","CC: (Endereço)","CC: (Tipo)"',
    '"Proposta","Olá!","Comercial","/o=ExchangeLabs/cn=comercial","EX","Gustavo Teste;Conceição Araújo","gustavo.teste@fornecedor.example.invalid;conceicao@usina.example.invalid","SMTP;SMTP",,,'].join('\r\n')
  await page.getByLabel('CSV de contatos do Outlook', { exact: true }).setInputFiles({ name: 'contatos.CSV', mimeType: 'text/csv', buffer: Buffer.from(csv, 'latin1') })
  await page.getByText('2 contatos de e-mail importados: 1 novo e 1 atualizado. Eles já aparecem como sugestão em Para e Cc no envio da proposta.', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/email-contacts-developer.png' })
  // Modelos de e-mail stays without a list of contacts.
  await openSidebarItem(page, 'Modelos de e-mail')
  await page.getByRole('heading', { name: 'Destinatários da etiqueta', exact: true }).waitFor()
  assert.equal(await page.getByText(/Contatos sugeridos|Importar do Outlook/).count(), 0)

  const openEmail = async () => {
    await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
    await page.locator('.offers-table-row').filter({ hasText: offer.code }).locator('.offer-review-button, .offer-creating-badge').first().click()
    await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
    await page.getByRole('button', { name: 'Enviar E-mail', exact: true }).click()
  }
  await openEmail()
  const email = page.getByRole('dialog', { name: 'Enviar proposta por e-mail', exact: true })
  const to = email.getByRole('combobox', { name: 'Para', exact: true }), cc = email.getByRole('combobox', { name: 'Cc', exact: true })
  await to.waitFor()
  const chips = (label) => email.locator('.proposal-email-row', { has: page.getByLabel(label, { exact: true }) }).locator('.proposal-email-chip').evaluateAll((items) => items.map((item) => item.firstChild.textContent))
  const list = (label) => email.getByRole('listbox', { name: `Contatos para ${label}`, exact: true })
  const options = (label) => list(label).getByRole('option').evaluateAll((items) => items.map((item) => [item.querySelector('strong').textContent, item.getAttribute('aria-selected')]))
  const before = await chips('Para')

  // "gus": the addresses that start with it first, the most used among them; the first comes highlighted.
  await to.pressSequentially('gus')
  assert.deepEqual(await options('Para'), [['Gustavo Teste', 'true'], ['Paulo Gusmão', 'false']])
  assert.match(await list('Para').innerText(), /gustavo\.teste@fornecedor\.example\.invalid/)
  await page.screenshot({ path: 'test-results/email-contacts-suggestions.png' })
  // The arrow chooses another, Enter adds it and clears the text.
  await to.press('ArrowDown')
  assert.deepEqual(await options('Para'), [['Gustavo Teste', 'false'], ['Paulo Gusmão', 'true']])
  await to.press('Enter')
  assert.deepEqual(await chips('Para'), [...before, 'gusmao@cliente.example.invalid'])
  assert.equal(await to.inputValue(), '')
  assert.equal(await list('Para').count(), 0)

  // Tab adds the highlighted one; an address already chosen is not suggested again, in Para nor in Cc.
  await to.pressSequentially('Gus')
  assert.deepEqual(await options('Para'), [['Gustavo Teste', 'true']])
  await to.press('Tab')
  assert.deepEqual(await chips('Para'), [...before, 'gusmao@cliente.example.invalid', 'gustavo.teste@fornecedor.example.invalid'])
  await cc.pressSequentially('gus')
  assert.equal(await list('Cc').count(), 0, 'both are already in Para')

  // A click adds it; by a word of the name too ("souza").
  await cc.fill('')
  await cc.pressSequentially('souza')
  await list('Cc').getByRole('option').first().click()
  assert.deepEqual(await chips('Cc'), ['ana.souza@cliente.example.invalid'])
  assert.equal(await cc.evaluate((input) => input === document.activeElement), true, 'the cursor stays in the field')

  // Esc closes only the list; the window stays open with what was typed.
  await cc.pressSequentially('bru')
  await list('Cc').waitFor()
  await cc.press('Escape')
  assert.equal(await list('Cc').count(), 0)
  assert.ok(await email.isVisible())
  assert.equal(await cc.inputValue(), 'bru')
  await cc.fill('')

  // A whole address typed is kept as it is, even when a longer one starts with it.
  await cc.pressSequentially('joao@empresa.example.com')
  assert.deepEqual(await options('Cc'), [['João', 'false']])
  await cc.press('Enter')
  assert.deepEqual(await chips('Cc'), ['ana.souza@cliente.example.invalid', 'joao@empresa.example.com'])

  // Addresses pasted before a comma become chips together with the chosen contact.
  await cc.fill('outro@cliente.example.invalid, bru')
  assert.deepEqual(await options('Cc'), [['Bruno Lima', 'true']])
  await cc.press('Enter')
  assert.deepEqual(await chips('Cc'), ['ana.souza@cliente.example.invalid', 'joao@empresa.example.com', 'outro@cliente.example.invalid', 'bruno.lima@cliente.example.invalid'])
  // The contact imported in Desenvolvedor.
  await cc.pressSequentially('conce')
  assert.deepEqual(await options('Cc'), [['Conceição Araújo', 'true']])
  await cc.fill('')

  // An address typed for the first time is suggested from the next e-mail on.
  await to.pressSequentially('novo.contato@cliente.example.invalid')
  await to.press('Enter')
  await email.getByRole('button', { name: 'Enviar e-mail', exact: true }).click()
  await email.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Enviar E-mail', exact: true }).click()
  await page.getByRole('dialog', { name: 'Proposta já enviada por e-mail', exact: true }).getByRole('button', { name: 'Enviar outro e-mail', exact: true }).click()
  await to.waitFor()
  await to.pressSequentially('novo.c')
  await list('Para').waitFor()
  assert.deepEqual(await options('Para'), [['novo.contato@cliente.example.invalid', 'true']])
  await email.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await email.waitFor({ state: 'hidden' })

  assert.deepEqual(errors, [])
  console.log('email contacts browser test passed')
} finally {
  await browser.close()
  await fixture.close()
}
