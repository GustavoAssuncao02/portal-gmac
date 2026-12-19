import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { invoiceFor } from './orderInvoiceSteps.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'

// The wrong note of an OS swapped for the right one (2026-12-11, OS-2026-0061). Reabrir OS: marking "Cancelar a NF-e" marks
// "Excluir a conta a receber" too; unmarked on purpose (as Lola did), the account stays. The right note, the same sale, asks
// "A NFS-e … substitui a nota …?" and Substituir hands it the account (number and PDF), with no second account. The × of an
// NF-e opens with both boxes marked.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results/invoice-replace', { recursive: true })
const shot = (page, name) => page.screenshot({ path: `test-results/invoice-replace/${name}.png` })
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
const today = todayBahia(), due = shiftMonth(today, 1)
try {
  const admin = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const api = (route, method, body) => fixture.request(route, method, body, admin)
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const worker = (await api('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' })).data.item
  // An OS of 10 pieces made and concluded on the tablet, with the wrong note (NFS-e 2026000000451) and its account.
  const offer = (await api('/offers', 'POST', { ...offerDraft, service: 'Chumbador' })).data.item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
  await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 1000 } })
  const os = (await api(`/offers/${offer.id}/accept`, 'POST')).data.item
  const route = `/operations/orders/${os.code}`
  const started = await fixture.request(`${route}/start`, 'POST', { employeeId: worker.id }, operator)
  const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
  await fixture.request(`${route}/stages/${started.data.operation.stages[0].key}`, 'POST', { ...session, quantity: os.quantity }, operator)
  await fixture.request(`${route}/complete`, 'POST', session, operator)
  const client = (await api('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' })).data.item
  const base = `/orders/${os.code}/invoices`
  const pdf = (number) => invoiceFor({ cnpj: offerDraft.cnpj, company: 'Teste de fluxo', number, valueCents: 100000, issued: today, due })
  const readResponse = await fetch(`${fixture.url}/api${base}/read?name=${encodeURIComponent('NFS 451.pdf')}`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/octet-stream' }, body: await pdf('2026000000451') })
  const [wrong] = (await readResponse.json()).items
  const classificationId = (await api(base, 'GET')).data.classifications.find((item) => item.code === '98.01').id
  const first = await api(base, 'POST', { notes: [{ fileId: wrong.file.id, clientId: client.id, documentNumber: wrong.documentNumber, issueDate: wrong.issueDate, description: wrong.description, value: '1000.00', iss: '0.00', classificationId, installments: [{ dueDate: due, value: '1000.00' }], mode: 'post' }] })
  assert.equal(first.status, 201, JSON.stringify(first.data))
  const accountId = first.data.items[0].receivableIds[0]
  await api(`${route}/acknowledge-completion`, 'POST', {})

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').waitFor()

  // --- Reabrir OS: the account box is marked with the NF-e box; Lola's choice keeps the account.
  await openSidebarItem(page, 'Serviços concluídos')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: os.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-detail').getByRole('button', { name: 'Reabrir OS', exact: true }).click()
  const reopen = page.getByRole('dialog')
  const invoiceBox = reopen.getByRole('checkbox', { name: /^Cancelar a NF-e da OS/ }), accountBox = reopen.getByRole('checkbox', { name: /^Excluir a conta a receber/ })
  await accountBox.waitFor()
  assert.deepEqual([await invoiceBox.isChecked(), await accountBox.isChecked()], [false, false], 'nothing marked when it opens')
  await invoiceBox.check()
  assert.equal(await accountBox.isChecked(), true, 'the account goes with its note')
  await shot(page, '1-reopen')
  await accountBox.uncheck()
  await reopen.getByRole('button', { name: 'Reabrir OS', exact: true }).click()
  await reopen.waitFor({ state: 'detached' })
  let data = await fixture.mutateStore((store) => structuredClone(store))
  assert.deepEqual([data.orders.find((row) => row.code === os.code).invoices.filter((file) => !file.cancelledAt).length, data.receivables.filter((row) => !row.inactive).map((row) => row.id)], [0, [accountId]])

  // --- Concluded again: the right note, the same sale, asks whether it replaces the wrong one.
  await api(`${route}/admin-complete`, 'POST', {})
  await page.reload()
  await page.locator('.sidebar').waitFor()
  await openSidebarItem(page, 'Serviços em andamento')
  await page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: os.code }).getByRole('button', { name: 'Não faturado', exact: true }).click()
  const modal = page.getByRole('dialog', { name: `NF-e · ${os.code}`, exact: true })
  await modal.locator('input[type="file"]').setInputFiles({ name: 'NFS 452.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf('2026000000452')) })
  const card = modal.getByRole('article', { name: 'NFS-e 2026000000452', exact: true })
  await card.waitFor()
  assert.match(plain(await card.innerText()), new RegExp(`Parece substituir a nota 2026000000451, que não vale mais nesta OS \\(conta ${accountId}\\)\\. Ao concluir, você escolhe o que fazer\\.`))
  assert.doesNotMatch(plain(await card.innerText()), /Possível lançamento duplicado/)
  await card.getByLabel('Classificação de NFS-e 2026000000452', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByRole('button', { name: 'Concluir OS', exact: true }).click()
  const ask = page.getByRole('dialog', { name: 'A NFS-e 2026000000452 substitui a nota 2026000000451?', exact: true })
  await ask.waitFor()
  const text = plain(await ask.innerText())
  assert.match(text, /A nota 2026000000451 não vale mais nesta OS, mas a conta a receber dela continua aberta:/)
  assert.match(text, new RegExp(`${accountId} · R\\$ 1\\.000,00 · vence em \\d{2}/\\d{2}/\\d{4}`))
  assert.match(text, /Ao substituir, a conta passa a ser da NFS-e 2026000000452, com o número, o PDF e a classificação desta nota\./)
  for (const name of ['Cancelar', 'Criar outra conta', 'Substituir']) await ask.getByRole('button', { name, exact: true }).waitFor()
  await shot(page, '2-replace')
  await ask.getByRole('button', { name: 'Substituir', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  data = await fixture.mutateStore((store) => structuredClone(store))
  const account = data.receivables.find((row) => row.id === accountId)
  assert.deepEqual([data.receivables.filter((row) => !row.inactive).length, account.documentNumber, account.attachments.map((file) => file.name)], [1, '2026000000452', ['NFS 452.pdf']], 'no second account: the same one, with the right note')
  const order = data.orders.find((row) => row.code === os.code)
  assert.deepEqual(order.invoices.map((file) => [file.number, Boolean(file.cancelledAt), file.receivableIds]), [['2026000000451', true, []], ['2026000000452', false, [accountId]]])
  const operation = (await api('/operations/orders', 'GET')).data.items.find((item) => item.code === os.code).operation
  assert.ok(operation.completionAcknowledgedAt, 'the OS is concluded')

  // --- Cancelar in Ver OS › NF-e: the window asks about the account of the note; Voltar changes nothing.
  await openSidebarItem(page, 'Serviços concluídos')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: os.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const notes = page.locator('.os-invoices')
  await notes.getByRole('button', { name: 'Reativar NFS-e 2026000000451', exact: true }).waitFor()
  await notes.getByRole('button', { name: 'Cancelar NFS-e 2026000000452', exact: true }).click()
  const cancel = page.getByRole('dialog', { name: 'Cancelar NFS-e 2026000000452', exact: true })
  await cancel.getByText('Deseja apagar a conta a receber vinculada a esta NF-e?', { exact: true }).waitFor()
  await cancel.getByText(new RegExp(`${accountId} · R\\$\\s1\\.000,00`)).waitFor()
  await shot(page, '3-cancel')
  await cancel.getByRole('button', { name: 'Voltar', exact: true }).click()
  await cancel.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('Invoice replace passed: Reabrir OS marks the account with the NF-e and cancels the note; the right note asks "substitui a nota?" and Substituir hands it the account (number and PDF), no second account. Screens in test-results/invoice-replace')
} finally {
  await browser.close()
  await fixture.close()
}
