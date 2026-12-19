import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { invoicePdf, sampleNfe } from './invoiceSample.js'
import { invoiceFor } from './orderInvoiceSteps.js'

// NF-e da OS in the browser, by an administrative employee (no finance screens): "Não faturado" asks for the PDF, the
// note is checked (another company, a value different from the OS), "Concluir OS" posts the account receivable and
// concludes the OS; in Ver OS › NF-e the same note is a possible duplicate (only attached), removing asks with two boxes,
// an OS still in production refuses the import, and an OS concluded without NF-e shows "Sem NF-e".
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results/order-invoice', { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const today = todayBahia(), due = shiftMonth(today, 1)
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const login = async (cpf, password) => ({ Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf, password })).data.token}` })
  const admin = await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  await fixture.request('/employees', 'POST', { name: 'Funcionária Escritório', birthDate: '1990-01-01', cpf: '00000000004', email: 'escritorio@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  async function order(service, { completed = true } = {}) {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 1000 } })
    const item = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
    if (completed) {
      const current = (await fixture.request('/operations/orders', 'GET', undefined, fixture.admin)).data.items.find((row) => row.code === item.code)
      await fixture.mutateStore((store) => { store.orders.find((row) => row.code === item.code).operation = { ...current.operation, status: 'completed', startedAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-21T10:00:00Z', completionAcknowledgedAt: null } })
    }
    return item
  }
  const waiting = await order('Eixo com NF-e')
  const running = await order('Eixo em producao', { completed: false })
  const skipped = await order('Eixo sem NF-e')
  const unreadOrder = await order('Eixo com NF-e fora do padrão')
  await fixture.request('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' }, admin)
  await fixture.request('/clients', 'POST', { name: 'Outra Empresa Ltda', document: '11222333000181', documentType: 'cnpj' }, admin)
  assert.equal((await fixture.request(`/operations/orders/${skipped.code}/acknowledge-completion`, 'POST', { withoutInvoice: true }, admin)).status, 200)
  const note = { name: 'nota.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoiceFor({ cnpj: '11222333000181', company: 'Outra Empresa Ltda', valueCents: 150000, issued: today, due })) }
  const title = 'NFS-e 2026000000777'

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill('00000000004')
  await page.getByLabel('Senha', { exact: true }).fill('senha123')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').waitFor()
  await openSidebarItem(page, 'Serviços em andamento')
  const row = page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: waiting.code })
  assert.equal(plain(await page.locator('.admin-invoice-block--waiting .admin-invoice-heading small').innerText()), 'Produção concluída: anexe a NF-e para concluir a OS e gerar o contas a receber.')
  await row.getByRole('button', { name: 'Não faturado', exact: true }).click()
  const modal = page.getByRole('dialog', { name: `NF-e · ${waiting.code}`, exact: true })
  await modal.getByRole('button', { name: 'Selecionar PDF da NF-e', exact: true }).waitFor()
  assert.equal(await modal.getByRole('button', { name: 'Concluir OS', exact: true }).isDisabled(), true, 'nothing to attach yet')
  await modal.getByRole('button', { name: 'Concluir sem NF-e', exact: true }).waitFor()
  assert.equal(await modal.getByText(/Ainda vai receber|Já recebido|Concluir sem lançar/).count(), 0, 'the old options are gone')
  const input = modal.locator('input[type="file"]')

  // A PDF the portal cannot read is not refused (2026-11-30): it waits to be attached without an account; taken out here.
  const unreadPdf = { name: 'planilha.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoicePdf([{ kind: 'other' }])) }
  await input.setInputFiles(unreadPdf)
  const unreadCard = modal.getByRole('article', { name: 'PDF não reconhecido: planilha.pdf', exact: true })
  await unreadCard.getByText(/^Não foi possível ler uma nota fiscal neste PDF\./).waitFor()
  assert.match(plain(await unreadCard.innerText()), /Será anexado na OS sem gerar conta a receber\./)
  assert.equal(await modal.getByRole('alert').count(), 0, 'no error')
  await unreadCard.getByRole('button', { name: 'Tirar da lista', exact: true }).click()
  await unreadCard.waitFor({ state: 'detached' })

  // The note of another company and a value different from the OS: warned; the note's value wins.
  await input.setInputFiles(note)
  const card = modal.getByRole('article', { name: title, exact: true })
  await card.waitFor()
  assert.match(plain(await card.innerText()), /A nota é de 11\.222\.333\/0001-81, e a OS é de Teste de fluxo \(12\.345\.678\/0001-90\)\./)
  assert.match(plain(await modal.locator('.bank-warning').innerText()), /O total da nota \(R\$ 1\.500,00\) é diferente do valor da OS \(R\$ 1\.000,00\)\. Vale o valor da nota\./)
  await card.getByLabel(`Classificação de ${title}`, { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  assert.equal(await modal.getByRole('button', { name: 'Concluir sem NF-e', exact: true }).count(), 0, 'with a note, it is concluded with it')
  await page.screenshot({ path: 'test-results/order-invoice/modal-1440.png' })
  await modal.getByRole('button', { name: 'Concluir OS', exact: true }).click()
  const other = page.getByRole('dialog', { name: 'NF-e de outra empresa', exact: true })
  await other.getByRole('button', { name: 'Continuar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await row.waitFor({ state: 'detached' })
  const accounts = async () => (await fixture.request('/receivables', 'GET', undefined, admin)).data.items.filter((item) => item.orderCode === waiting.code)
  const [account] = await accounts()
  assert.deepEqual([account.origin, account.valueCents, account.dueDate, account.customerDocument, account.documentNumber], ['invoice', 150000, due, '11222333000181', '2026000000777'])
  assert.ok((await fixture.request('/operations/orders', 'GET', undefined, fixture.admin)).data.items.find((item) => item.code === waiting.code).operation.completionAcknowledgedAt, 'the OS is concluded')

  // Serviços concluídos: "Sem NF-e" only on the OS concluded without one.
  await openSidebarItem(page, 'Serviços concluídos')
  const done = page.locator('.admin-os-table tbody tr')
  await done.filter({ hasText: skipped.code }).locator('.admin-os-no-invoice').waitFor()
  assert.equal(await done.filter({ hasText: waiting.code }).locator('.admin-os-no-invoice').count(), 0)
  await done.filter({ hasText: skipped.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  assert.match(plain(await page.locator('.os-invoices').innerText()), /Concluída sem NF-e por Gustavo em \d{2}\/\d{2}\/\d{4}: nenhuma conta a receber foi gerada\./)
  await page.getByRole('button', { name: 'Voltar para a tela anterior', exact: true }).click()

  // Ver OS › NF-e: the same note again is a possible duplicate; "Só anexar na OS" keeps it without a second account.
  await done.filter({ hasText: waiting.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const section = page.locator('.os-invoices')
  await section.getByText(title, { exact: true }).waitFor()
  await section.getByRole('button', { name: 'Importar NF-e', exact: true }).click()
  await modal.getByText('NF-e já anexada', { exact: true }).waitFor()
  await modal.locator('input[type="file"]').setInputFiles(note)
  await modal.getByRole('article', { name: title, exact: true }).getByText(/Possível lançamento duplicado: esta nota pode já estar em REC-/).waitFor()
  await modal.getByRole('article', { name: title, exact: true }).getByLabel(`Classificação de ${title}`, { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await modal.getByRole('button', { name: 'Anexar NF-e', exact: true }).click()
  await other.getByRole('button', { name: 'Continuar', exact: true }).click()
  // The OS already has an account receivable: asked before generating another one (2026-12-05).
  const again = page.getByRole('dialog', { name: 'Esta OS já tem conta a receber', exact: true })
  await again.getByText(new RegExp(account.id)).waitFor()
  assert.match(plain(await again.innerText()), /Deseja gerar outra conta a receber para a NFS-e 2026000000777 \(R\$\s?1\.500,00\)\?/)
  assert.deepEqual(await again.locator('footer button').allInnerTexts(), ['Cancelar', 'Só anexar na OS', 'Gerar conta a receber'])
  await page.screenshot({ path: 'test-results/order-invoice/again-1440.png' })
  await again.getByRole('button', { name: 'Gerar conta a receber', exact: true }).click()
  const duplicate = page.getByRole('dialog', { name: 'Possível lançamento duplicado', exact: true })
  await duplicate.getByText(new RegExp(account.id)).waitFor()
  assert.deepEqual(await duplicate.locator('footer button').allInnerTexts(), ['Cancelar', 'Só anexar na OS', 'Lançar mesmo assim'])
  await page.screenshot({ path: 'test-results/order-invoice/duplicate-1440.png' })
  await duplicate.getByRole('button', { name: 'Só anexar na OS', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await section.locator('li').nth(1).waitFor()
  assert.equal((await accounts()).length, 1)

  // Cancelar (2026-12-18): the window asks whether the account is deleted; the note stays in the list, struck through, with
  // "Reativar" in the place of "Cancelar", and can still be downloaded.
  const heading = section.locator('.os-section-heading > span'), firstNote = section.locator('li').first()
  const cancelling = page.getByRole('dialog', { name: `Cancelar ${title}`, exact: true })
  const ask = async () => { await section.getByRole('button', { name: `Cancelar ${title}`, exact: true }).first().click(); await cancelling.getByRole('button', { name: 'Voltar', exact: true }).waitFor() }
  assert.equal(await heading.innerText(), '2 notas')
  assert.equal(await section.getByRole('button', { name: /^Remover/ }).count(), 0)
  await ask()
  await cancelling.getByText('Deseja apagar a conta a receber vinculada a esta NF-e?', { exact: true }).waitFor()
  await cancelling.getByText(new RegExp(account.id)).waitFor()
  assert.deepEqual(await cancelling.locator('footer button').allInnerTexts(), ['Voltar', 'Não apagar', 'Apagar'])
  await page.screenshot({ path: 'test-results/order-invoice/cancel-1440.png' })
  await cancelling.getByRole('button', { name: 'Voltar', exact: true }).click()
  await cancelling.waitFor({ state: 'detached' })
  assert.equal(await heading.innerText(), '2 notas', 'Voltar changes nothing')
  // Não apagar: cancelled, the account stays; Reativar brings the note back with it.
  await ask()
  await cancelling.getByRole('button', { name: 'Não apagar', exact: true }).click()
  await cancelling.waitFor({ state: 'detached' })
  await firstNote.getByText('Cancelada', { exact: true }).waitFor()
  assert.match(plain(await firstNote.innerText()), /Cancelada por .+ em \d{2}\/\d{2}\/\d{4}/)
  assert.equal(await heading.innerText(), '1 nota · 1 cancelada')
  assert.equal(await firstNote.getByText('Conta a receber pendente').count(), 0)
  assert.equal((await accounts()).length, 1)
  const [file] = await Promise.all([page.waitForEvent('download'), firstNote.locator('.os-purchase-file').click()])
  assert.match(file.suggestedFilename(), /\.pdf$/)
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await section.scrollIntoViewIfNeeded()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}: no sideways scroll`)
    await section.screenshot({ path: `test-results/order-invoice/cancelled-${width}.png` })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await firstNote.getByRole('button', { name: `Reativar ${title}`, exact: true }).click()
  await firstNote.getByRole('button', { name: `Cancelar ${title}`, exact: true }).waitFor()
  assert.equal(await heading.innerText(), '2 notas')
  assert.equal(await firstNote.getByText('Conta a receber pendente').count(), 0, 'the account came back with the note')
  // Apagar: the account leaves; reactivated, the note asks for a new one.
  await ask()
  await cancelling.getByRole('button', { name: 'Apagar', exact: true }).click()
  await cancelling.waitFor({ state: 'detached' })
  await firstNote.getByText('Cancelada', { exact: true }).waitFor()
  assert.equal((await accounts()).length, 0)
  await firstNote.getByRole('button', { name: `Reativar ${title}`, exact: true }).click()
  await firstNote.getByText('Conta a receber pendente', { exact: true }).waitFor()
  await firstNote.getByRole('button', { name: `Gerar conta a receber de ${title}`, exact: true }).waitFor()
  // Without an account there is no question. Every note cancelled: the panels say it.
  for (let left = 2; left > 0; left--) {
    await ask()
    assert.equal(await cancelling.getByText('Deseja apagar', { exact: false }).count(), 0)
    // The last valid note: the window says where the OS goes.
    assert.equal(await cancelling.getByText(`A ${waiting.code} volta para “Não faturado”, para receber a nova NF-e.`, { exact: true }).count(), left === 1 ? 1 : 0)
    if (left === 1) await page.screenshot({ path: 'test-results/order-invoice/cancel-last-1440.png' })
    await cancelling.getByRole('button', { name: 'Cancelar NF-e', exact: true }).click()
    await cancelling.waitFor({ state: 'detached' })
    await section.locator('li').nth(left - 1).waitFor()
    await page.waitForFunction((count) => document.querySelectorAll('.os-invoice--cancelled').length === count, 3 - left)
  }
  assert.equal(await heading.innerText(), '0 notas · 2 canceladas')
  // Its only notes cancelled: the OS leaves Serviços concluídos and waits for the new note in "Não faturado".
  await openSidebarItem(page, 'Serviços em andamento')
  const backRow = page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: waiting.code })
  await backRow.getByText('NF-e cancelada', { exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/order-invoice/back-to-billing-1440.png' })
  await openSidebarItem(page, 'Serviços concluídos')
  await page.locator('.admin-os-table, .admin-os-empty').first().waitFor()
  assert.equal(await page.locator('.admin-os-table tbody tr').filter({ hasText: waiting.code }).count(), 0)

  // An OS still in production: the import is refused.
  await openSidebarItem(page, 'Serviços em andamento')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: running.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-invoices').getByRole('button', { name: 'Importar NF-e', exact: true }).click()
  await page.locator('.os-invoices').getByRole('alert').filter({ hasText: 'A OS não está concluída, não é possível importar a NF-e.' }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: `NF-e · ${running.code}` }).count(), 0)

  // Nota de retorno (2026-12-04), at any moment of the OS: the number is read from the DANFE and kept with the file; it shows
  // below the code of the OS on the panel.
  const returns = page.locator('.os-return-notes')
  await returns.getByText('Nenhuma nota de retorno.', { exact: true }).waitFor()
  await returns.getByRole('button', { name: 'Anexar nota de retorno', exact: true }).click()
  const returnModal = page.getByRole('dialog', { name: 'Nota de retorno', exact: true })
  // The number comes first and cannot be empty (2026-12-12); then the file.
  const returnNumber = returnModal.getByLabel('Número da nota de retorno (obrigatório)', { exact: true }), returnFile = returnModal.getByLabel('Arquivo da nota de retorno (obrigatório)', { exact: true })
  assert.ok((await returnNumber.boundingBox()).y < (await returnFile.boundingBox()).y, 'the number is above the file')
  await page.screenshot({ path: `test-results/order-invoice/retorno-vazio.png` })
  const saveReturn = returnModal.getByRole('button', { name: 'Salvar', exact: true })
  await saveReturn.click()
  await returnModal.getByRole('alert').filter({ hasText: 'Informe o número da nota de retorno.' }).waitFor()
  assert.equal(await returnNumber.getAttribute('aria-invalid'), 'true')
  await page.screenshot({ path: `test-results/order-invoice/retorno-sem-numero.png` })
  // A file the portal cannot read: the number has to be typed; spaces are not a number.
  await returnFile.setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('foto') })
  await returnNumber.fill('   ')
  await saveReturn.click()
  await returnModal.getByRole('alert').filter({ hasText: 'Informe o número da nota de retorno.' }).waitFor()
  await returnNumber.fill('77')
  await returnFile.setInputFiles([])
  await saveReturn.click()
  await returnModal.getByRole('alert').filter({ hasText: 'Selecione o arquivo da nota de retorno.' }).waitFor()
  assert.equal(await returnNumber.inputValue(), '77', 'the typed number stays')
  await returnNumber.fill('')
  await returnFile.setInputFiles({ name: 'retorno.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoicePdf([sampleNfe])) })
  for (let tries = 0; tries < 50 && await returnNumber.inputValue() !== '915'; tries++) await page.waitForTimeout(200)
  assert.equal(await returnNumber.inputValue(), '915', 'read from the DANFE')
  await returnModal.getByText('Número lido do arquivo. Confira antes de salvar.', { exact: true }).waitFor()
  await page.screenshot({ path: `test-results/order-invoice/retorno-lido.png` })
  // Another file does not keep the number read from the first one.
  await returnFile.setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('foto') })
  for (let tries = 0; tries < 50 && await returnNumber.inputValue() !== ''; tries++) await page.waitForTimeout(100)
  assert.equal(await returnNumber.inputValue(), '')
  await returnFile.setInputFiles({ name: 'retorno.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoicePdf([sampleNfe])) })
  await returnNumber.fill('0.915')
  await returnModal.getByRole('button', { name: 'Salvar', exact: true }).click()
  await returnModal.waitFor({ state: 'detached' })
  // The fields at the top of Ver OS in the order of the office (2026-12-12), a row each: who and what, the numbers, the dates.
  const facts = await page.locator('.os-order-summary > div').evaluateAll((items) => items.map((item) => [item.querySelector('dt').innerText.trim(), item.querySelector('dd').innerText.trim(), Math.round(item.getBoundingClientRect().top)]))
  assert.deepEqual(facts.map(([label]) => label), ['Cliente', 'Solicitante', 'Comprador', 'Quantidade', 'Prazo solicitado', 'Nº da cotação', 'Nº do pedido de compra', 'Nota de entrada', 'Número da etiqueta', 'Nota de retorno', 'Solicitação', 'OS criada em'])
  assert.deepEqual([facts.slice(0, 5), facts.slice(5, 10), facts.slice(10)].map((row) => new Set(row.map(([, , top]) => top)).size), [1, 1, 1], 'five, five and two on their rows')
  assert.equal(facts[9][1], '915')
  await page.locator('.os-order-summary').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-invoice/ver-os-topo.png' })
  assert.match(plain(await returns.locator('li').innerText()), /^Nota de retorno 915 retorno\.pdf · Funcionária Escritório · \d{2}\/\d{2}\/\d{4}/)
  await openSidebarItem(page, 'Serviços em andamento')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: running.code }).locator('.work-number').filter({ hasText: 'Nota de retorno: 915' }).waitFor()

  // On a phone the window with a note fits the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  const menu = page.getByRole('button', { name: 'Abrir menu de navegação', exact: true })
  if (await menu.isVisible()) await menu.click()
  await openSidebarItem(page, 'Serviços em andamento')
  await backRow.getByRole('button', { name: 'Ver OS', exact: true }).click()
  await section.getByRole('button', { name: 'Importar NF-e', exact: true }).click()
  await modal.locator('input[type="file"]').setInputFiles(note)
  await modal.getByRole('article', { name: title, exact: true }).waitFor()
  assert.ok(await modal.evaluate((element) => element.scrollWidth <= element.clientWidth), 'no sideways scroll in the window')
  const frame = await modal.boundingBox()
  assert.ok(frame.x >= 0 && frame.x + frame.width <= 390, 'the window is inside the screen')
  await page.screenshot({ path: 'test-results/order-invoice/modal-390.png' })
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  const uploads = () => fixture.mutateStore((store) => store.orderInvoiceUploads.length)
  for (let tries = 0; tries < 20 && await uploads(); tries++) await page.waitForTimeout(100)
  assert.equal(await uploads(), 0, 'a note read and not attached is let go')

  // A PDF the portal cannot read (2026-11-30): asked first, attached and the OS concluded without an account; the account
  // is generated later in Ver OS › NF-e, with the data of the OS.
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSidebarItem(page, 'Serviços em andamento')
  await page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: unreadOrder.code }).getByRole('button', { name: 'Não faturado', exact: true }).click()
  const unreadModal = page.getByRole('dialog', { name: `NF-e · ${unreadOrder.code}`, exact: true })
  await unreadModal.locator('input[type="file"]').setInputFiles({ ...unreadPdf, name: 'NF fora do padrão.pdf' })
  await unreadModal.getByRole('article', { name: 'PDF não reconhecido: NF fora do padrão.pdf', exact: true }).waitFor()
  assert.equal(await unreadModal.locator('.bank-warning').count(), 0, 'no value to compare yet')
  await page.screenshot({ path: 'test-results/order-invoice/unread-1440.png' })
  await unreadModal.getByRole('button', { name: 'Concluir OS', exact: true }).click()
  const confirmUnread = page.getByRole('dialog', { name: 'Anexar sem gerar conta a receber', exact: true })
  await confirmUnread.waitFor()
  const confirmText = plain(await confirmUnread.innerText())
  assert.match(confirmText, /Nenhuma conta a receber será gerada para este PDF\./)
  assert.match(confirmText, /NF fora do padrão\.pdf/)
  assert.ok(confirmText.includes(`Ele será anexado na ${unreadOrder.code} e a OS será concluída.`), confirmText)
  await page.screenshot({ path: 'test-results/order-invoice/unread-confirm-1440.png' })
  await confirmUnread.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await confirmUnread.waitFor({ state: 'detached' })
  assert.equal(await unreadModal.isVisible(), true, 'nothing done')
  await unreadModal.getByRole('button', { name: 'Concluir OS', exact: true }).click()
  await confirmUnread.getByRole('button', { name: 'Anexar e concluir OS', exact: true }).click()
  await unreadModal.waitFor({ state: 'detached' })
  const unreadAccounts = async () => (await fixture.request('/receivables', 'GET', undefined, admin)).data.items.filter((item) => item.orderCode === unreadOrder.code)
  assert.equal((await unreadAccounts()).length, 0)
  assert.ok((await fixture.request('/operations/orders', 'GET', undefined, fixture.admin)).data.items.find((item) => item.code === unreadOrder.code).operation.completionAcknowledgedAt, 'the OS is concluded')
  await openSidebarItem(page, 'Serviços concluídos')
  assert.equal(await done.filter({ hasText: unreadOrder.code }).locator('.admin-os-no-invoice').count(), 0, 'it has its NF-e')
  await done.filter({ hasText: unreadOrder.code }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const unreadSection = page.locator('.os-invoices')
  const unreadItem = unreadSection.locator('li').filter({ hasText: 'NF fora do padrão.pdf' })
  await unreadItem.getByText('Conta a receber pendente', { exact: true }).waitFor()
  await unreadSection.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/order-invoice/pending-1440.png' })
  await unreadItem.getByRole('button', { name: 'Gerar conta a receber de NF fora do padrão.pdf', exact: true }).click()
  const generate = page.getByRole('dialog', { name: 'Gerar conta a receber · NF fora do padrão.pdf', exact: true })
  const generated = generate.getByRole('article', { name: 'NF-e sem número', exact: true })
  await generated.waitFor()
  assert.match(plain(await generated.innerText()), /Cliente Teste de fluxo/)
  assert.equal(await generated.getByLabel('Valor de NF-e sem número', { exact: true }).inputValue(), '1.000,00')
  await page.screenshot({ path: 'test-results/order-invoice/generate-1440.png' })
  await generate.getByRole('button', { name: 'Gerar conta a receber', exact: true }).click()
  await generated.getByRole('alert').filter({ hasText: 'Informe o número da nota.' }).waitFor()
  await generated.getByLabel('Número da nota de NF-e sem número', { exact: true }).fill('4321')
  const filled = generate.getByRole('article', { name: 'NF-e 4321', exact: true })
  await filled.getByLabel('Classificação de NF-e 4321', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await filled.getByLabel('Vencimento de NF-e 4321', { exact: true }).fill(due)
  await generate.getByRole('button', { name: 'Gerar conta a receber', exact: true }).click()
  await generate.waitFor({ state: 'detached' })
  const [later] = await unreadAccounts()
  assert.deepEqual([later.origin, later.valueCents, later.dueDate, later.documentNumber, later.customerDocument], ['invoice', 100000, due, '4321', offerDraft.cnpj.replace(/\D/g, '')])
  await unreadSection.getByText('NF-e 4321', { exact: true }).waitFor()
  // The note's line and its tag come back in separate refreshes: the tag leaves right after.
  await unreadSection.getByText('Conta a receber pendente', { exact: true }).waitFor({ state: 'detached' })

  assert.deepEqual(errors, [])
  console.log('Order NF-e passed: Não faturado asks for the PDF, unreadable PDF attached without an account after a confirmation and its account generated later, other company and value warned, Concluir OS posts the receivable (administrative employee), Sem NF-e mark, duplicate only attached, removal with two boxes, OS in production refused, phone layout.')
} catch (error) {
  await page.screenshot({ path: 'test-results/order-invoice/failure.png', fullPage: true })
  throw error
} finally { await browser.close(); await fixture.close() }
