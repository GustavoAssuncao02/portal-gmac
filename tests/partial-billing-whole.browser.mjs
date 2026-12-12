import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { invoiceFor } from './orderInvoiceSteps.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'

// "Faturar peças prontas" with every piece of the OS (2026-12-11, OS-2026-0061: 4 de 4): the window says it is the NF-e of
// the whole OS and that the OS is concluded (naming whoever is still working on it), "Lançar NF-e e concluir OS" concludes
// it and Ver OS shows the note without "Faturamento parcial". A note already saved like that (as in production) reads the
// same way: no "Faturamento parcial", nothing left to bill, no "Faturada 4 de 4" on the panel.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results/partial-billing-whole', { recursive: true })
const shot = (page, name) => page.screenshot({ path: `test-results/partial-billing-whole/${name}.png` })
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const admin = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const api = (route, method, body) => fixture.request(route, method, body, admin)
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const worker = (await api('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' })).data.item
  // An OS of 4 pieces (R$ 1.000,00) with every piece through its only stage, not concluded: the operator is still in it.
  const orderOf = async (service) => {
    const offer = (await api('/offers', 'POST', { ...offerDraft, service, quantity: 4 })).data.item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 1000 } })
    return (await api(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  const os = await orderOf('Chumbador')
  const started = await fixture.request(`/operations/orders/${os.code}/start`, 'POST', { employeeId: worker.id }, operator)
  await fixture.request(`/operations/orders/${os.code}/stages/${started.data.operation.stages[0].key}`, 'POST', { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken, quantity: 4 }, operator)
  await api('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' })
  // As OS-2026-0061 in production: reopened with its 4 pieces done and the note of 4 de 4 saved by the old window.
  const saved = await orderOf('Chumbador antigo')
  await fixture.mutateStore((store) => {
    const order = store.orders.find((item) => item.code === saved.code), worked = store.orders.find((item) => item.code === os.code).operation
    order.operation = { ...structuredClone(worked), status: 'paused', activeSessions: [], activeSession: null, activeSince: null, reopenedAt: new Date().toISOString() }
    order.invoices = [{ id: 'nota-antiga', name: 'NFM 969.pdf', size: 1, contentType: 'application/pdf', kind: 'nfe', label: 'NF-e', number: '969', valueCents: 100000, uploadedAt: new Date().toISOString(), uploadedBy: 'Gustavo', receivableIds: [], existingReceivableIds: [], partial: true, pieces: 4 }]
  })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await openSidebarItem(page, 'Serviços em andamento')
  const panelRow = (code) => page.locator('tr').filter({ hasText: code }).first()

  // --- The note already saved as 4 de 4: the NF-e of the whole OS.
  await panelRow(saved.code).waitFor()
  assert.doesNotMatch(plain(await panelRow(saved.code).innerText()), /Faturada 4 de 4/i, 'not billed in parts')
  await panelRow(saved.code).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const invoices = page.locator('.os-invoices')
  await invoices.getByText('NF-e 969', { exact: true }).waitFor()
  assert.doesNotMatch(plain(await invoices.innerText()), /Faturamento parcial/i)
  assert.equal(await page.getByRole('button', { name: /^Faturar peças prontas/ }).count(), 0, 'nothing left to bill')
  await shot(page, '1-saved-note')
  await openSidebarItem(page, 'Serviços em andamento')

  // --- Faturar peças prontas with the 4 pieces: the window says the OS is concluded with the note.
  await panelRow(os.code).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.getByRole('button', { name: 'Faturar peças prontas (4)', exact: true }).click()
  const billing = page.getByRole('dialog', { name: `Faturar peças prontas · ${os.code}`, exact: true })
  await billing.getByLabel('Peças nesta nota').waitFor()
  assert.equal(await billing.getByLabel('Peças nesta nota').inputValue(), '4')
  const today = todayBahia()
  await billing.locator('input[type="file"][aria-label="PDF da NF-e"]').setInputFiles({ name: 'nota.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoiceFor({ cnpj: offerDraft.cnpj, company: 'Teste de fluxo', valueCents: 100000, issued: today, due: shiftMonth(today, 1) })) })
  const card = billing.getByRole('article', { name: 'NFS-e 2026000000777', exact: true })
  await card.waitFor()
  await card.getByLabel('Classificação de NFS-e 2026000000777', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await billing.getByText('Confere com o valor das 4 peças').waitFor()
  const text = plain(await billing.innerText())
  assert.match(text, /São todas as peças da OS: esta é a NF-e da OS inteira, e a OS é concluída e vai para Faturado\./)
  assert.match(text, /Com a OS concluída, a sessão de operador ficticio é encerrada\./i)
  assert.doesNotMatch(text, /continua em andamento/)
  // Fewer pieces: the part of always.
  await billing.getByLabel('Peças nesta nota').fill('3')
  await billing.getByRole('button', { name: 'Lançar faturamento parcial', exact: true }).waitFor()
  assert.match(plain(await billing.innerText()), /A OS continua em andamento com as outras 1/)
  await billing.getByLabel('Peças nesta nota').fill('4')
  await shot(page, '2-window')
  // Nota de retorno of the pieces (2026-12-12): the number comes before the file, and neither is saved without the other.
  const returnNumber = billing.getByLabel('Número da nota de retorno', { exact: true }), returnFile = billing.getByLabel('Arquivo da nota de retorno', { exact: true })
  const launch = billing.getByRole('button', { name: 'Lançar NF-e e concluir OS', exact: true })
  await returnNumber.fill('3301')
  await launch.click()
  await billing.getByRole('alert').filter({ hasText: 'Selecione o arquivo da nota de retorno, ou apague o número.' }).waitFor()
  await returnFile.setInputFiles({ name: 'retorno.png', mimeType: 'image/png', buffer: Buffer.from('foto') })
  await returnNumber.fill('')
  await launch.click()
  await billing.getByRole('alert').filter({ hasText: 'Informe o número da nota de retorno, ou tire o arquivo.' }).waitFor()
  await returnNumber.scrollIntoViewIfNeeded()
  await shot(page, '2-window-return')
  await returnNumber.fill('3301')
  await billing.getByRole('button', { name: 'Lançar NF-e e concluir OS', exact: true }).click()
  await billing.waitFor({ state: 'detached' })

  const order = await fixture.mutateStore((data) => structuredClone(data.orders.find((entry) => entry.code === os.code)))
  assert.deepEqual(order.invoices.map((file) => [file.number, file.partial, file.pieces, file.receivableIds.length]), [['2026000000777', true, 4, 1]])
  const operation = (await api('/operations/orders', 'GET')).data.items.find((item) => item.code === os.code).operation
  assert.deepEqual(order.returnNotes.map((note) => [note.number, note.name]), [['3301', 'retorno.png']])
  assert.equal(operation.status, 'completed')
  assert.ok(operation.completionAcknowledgedAt, 'concluded with the note: it goes to Faturado')
  assert.equal((operation.activeSessions || []).length, 0, 'the open session ended')
  await invoices.getByText('NFS-e 2026000000777', { exact: true }).waitFor()
  assert.doesNotMatch(plain(await invoices.innerText()), /Faturamento parcial/i)
  await shot(page, '3-concluded')
  assert.deepEqual(errors, [])
  console.log('Partial billing with every piece passed: the window says the OS is concluded (and whose session ends), "Lançar NF-e e concluir OS" concludes it, Ver OS shows the NF-e without "Faturamento parcial"; a note of 4 de 4 already saved reads the same way. Screens in test-results/partial-billing-whole')
} finally {
  await browser.close()
  await fixture.close()
}
