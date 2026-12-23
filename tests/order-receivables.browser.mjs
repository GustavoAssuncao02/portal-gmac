import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'

// "Lançar conta a receber" in Ver OS › NF-e, by an administrative employee (no finance screens): the window comes filled in
// with the data of the OS, a down payment and the rest in two installments are posted and stay listed below the notes.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/order-receivables'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: 'America/Bahia' })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const today = todayBahia(), next = shiftMonth(today, 1), after = shiftMonth(today, 2)
const br = (day) => day.split('-').reverse().join('/'), plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const admin = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  await fixture.request('/employees', 'POST', { name: 'Funcionária Escritório', birthDate: '1990-01-01', cpf: '00000000004', email: 'escritorio@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  await fixture.request('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' }, admin)
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, deadline: next, service: 'Eixo com entrada' })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: next, serviceValue: 18000 } })
  const order = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill('00000000004')
  await page.getByLabel('Senha', { exact: true }).fill('senha123')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').waitFor()
  assert.equal(await page.locator('.sidebar').getByText('Contas a Receber', { exact: true }).count(), 0, 'no finance screens')
  await openSidebarItem(page, 'Serviços em andamento')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: order.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const section = page.locator('.os-invoices'), button = section.getByRole('button', { name: 'Lançar conta a receber', exact: true })
  await button.scrollIntoViewIfNeeded()
  const beside = async () => { const [a, b] = [await section.getByRole('button', { name: 'Importar NF-e', exact: true }).boundingBox(), await button.boundingBox()]; assert.ok(Math.abs(a.y - b.y) < 2, 'beside "Importar NF-e"') }
  await beside()

  // The down payment: client, description and value come from the OS; the user types what is his to decide.
  await button.click()
  const modal = page.getByRole('dialog', { name: `Nova conta a receber · ${order.code}`, exact: true })
  const client = modal.getByLabel('Cliente cadastrado', { exact: true })
  await client.waitFor()
  assert.match(await client.locator('option:checked').innerText(), /^Teste de fluxo/i)
  assert.equal(await modal.getByLabel('Descrição', { exact: true }).inputValue(), `${order.code} · ${order.service}`)
  const value = modal.getByLabel('Valor', { exact: true })
  assert.match(plain(await value.inputValue()), /18\.000,00/)
  assert.equal(await modal.getByText('Contrato recorrente', { exact: true }).count(), 0)
  assert.equal(plain(await modal.locator('.receivable-order-total').innerText()), 'Valor da OS R$ 18.000,00 Já lançado R$ 0,00 Falta lançar R$ 18.000,00')
  await page.screenshot({ path: `${shots}/janela-1366.png` })
  await value.fill('19000,00')
  await modal.getByText('Com esta conta, o total lançado passa do Valor da OS em R$ 1.000,00.').waitFor()
  await value.fill('6000,00')
  await modal.locator('.receivable-order-total p').waitFor({ state: 'detached' })
  await modal.getByLabel('Classificação', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByLabel('Data prevista de recebimento', { exact: true }).fill(today)
  await modal.locator('input[type="file"]').setInputFiles({ name: 'comprovante.txt', mimeType: 'text/plain', buffer: Buffer.from('pix') })
  await modal.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  const list = section.locator('.os-receivables > ul > li')
  await list.first().waitFor()
  assert.match(plain(await list.first().innerText()), new RegExp(`^REC-\\d+ R\\$ 6\\.000,00 Excluir Funcionária Escritório · ${br(today)} Previsto para ${br(today)} Pendente$`))

  // The rest: the window suggests what is left and splits it.
  await button.click()
  await client.waitFor()
  assert.match(plain(await value.inputValue()), /12\.000,00/)
  assert.match(plain(await modal.locator('.receivable-order-total').innerText()), /Já lançado R\$ 6\.000,00 Falta lançar R\$ 12\.000,00$/)
  await modal.getByLabel('Classificação', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByText('Recebimento parcelado', { exact: true }).click()
  await modal.getByLabel('Data da 1ª parcela', { exact: true }).fill(next)
  await modal.getByLabel('Valor da parcela 2', { exact: true }).waitFor()
  await modal.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await list.nth(1).waitFor()
  assert.match(plain(await list.nth(1).innerText()), new RegExp(`^2 parcelas R\\$ 12\\.000,00 Excluir Funcionária Escritório · ${br(today)} 1/2 · REC-\\d+ R\\$ 6\\.000,00 · ${br(next)} Pendente 2/2 · REC-\\d+ R\\$ 6\\.000,00 · ${br(after)} Pendente$`))
  await section.scrollIntoViewIfNeeded()
  await section.screenshot({ path: `${shots}/secao-1366.png` })

  // The same data again: a possible duplicate, posted only after the confirmation; here the user goes back.
  await button.click()
  await client.waitFor()
  await value.fill('6000,00')
  await modal.getByLabel('Classificação', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByLabel('Data prevista de recebimento', { exact: true }).fill(today)
  await modal.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await modal.getByRole('button', { name: 'Lançar mesmo assim', exact: true }).waitFor()
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  assert.equal(await list.count(), 2)

  // Posted by mistake: who posted it deletes it, after confirming; the rest of the list stays.
  await button.click()
  await client.waitFor()
  await value.fill('123,45')
  await modal.getByLabel('Classificação', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByLabel('Data prevista de recebimento', { exact: true }).fill(after)
  await modal.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  const wrong = list.filter({ hasText: '123,45' }), confirm = page.getByRole('dialog', { name: 'Excluir conta a receber', exact: true })
  await wrong.getByRole('button', { name: /^Excluir a conta REC-/ }).click()
  assert.match(plain(await confirm.innerText()), new RegExp(`A conta REC-\\d+, de R\\$ 123,45, será excluída da ${order.code} e de Contas a Receber\\.`))
  await page.screenshot({ path: `${shots}/excluir-1366.png` })
  await confirm.getByRole('button', { name: 'Voltar', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  assert.equal(await list.count(), 3)
  await wrong.getByRole('button', { name: /^Excluir a conta REC-/ }).click()
  await confirm.getByRole('button', { name: 'Excluir', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  await wrong.waitFor({ state: 'detached' })
  assert.equal(await list.count(), 2)
  await list.nth(1).getByRole('button', { name: /^Excluir as 2 parcelas de/ }).click()
  await page.getByRole('dialog', { name: 'Excluir contas a receber', exact: true }).getByRole('button', { name: 'Voltar', exact: true }).click()

  // The history of the OS and the screen reopened keep them; phone and dark theme without anything cut.
  await page.reload()
  await list.nth(1).waitFor()
  for (const [name, width, height, theme] of [['celular', 390, 844, 'light'], ['tablet', 820, 1180, 'light'], ['escuro', 1366, 768, 'dark']]) {
    await page.setViewportSize({ width, height })
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    await page.waitForTimeout(250)
    await section.scrollIntoViewIfNeeded()
    await beside()
    const cut = await section.evaluate((node) => { const box = node.getBoundingClientRect(); return [...node.querySelectorAll('*')].filter((item) => { const own = item.getBoundingClientRect(); return own.width && (own.right > box.right + 1 || own.left < box.left - 1) }).map((item) => `${item.tagName}.${item.className}`) })
    assert.deepEqual(cut, [], `${name}: nothing outside the section`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name}: no sideways scroll`)
    await section.screenshot({ path: `${shots}/secao-${name}.png` })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await button.click()
  await client.waitFor()
  assert.ok(await modal.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), 'the window fits the phone')
  await page.screenshot({ path: `${shots}/janela-celular.png` })

  // An OS from before every client was registered with its offer: the client comes chosen all the same.
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  const own = (await fixture.adminRequest('/clients')).data.items.find((row) => row.document === '12345678000190')
  assert.equal((await fixture.adminRequest(`/clients/${own.id}`, 'DELETE')).status, 200)
  await button.click()
  await client.waitFor()
  assert.match(await client.locator('option:checked').innerText(), /^Teste de fluxo/i)
  assert.equal(await modal.getByLabel('Nome do pagador', { exact: true }).count(), 0)
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.screenshot({ path: `${shots}/janela-cliente-antigo.png` })
  assert.deepEqual(errors, [])
  console.log('order-receivables ok')
} catch (error) {
  await page.screenshot({ path: `${shots}/falha.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
