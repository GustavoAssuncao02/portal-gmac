import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { invoiceFor } from './orderInvoiceSteps.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'

// Uma oferta, várias OS e faturamento em partes (2026-12-05) in the browser: the client approves two of three items (two OS);
// "Ver OS (2)" asks which OS, and Ver OS shows "OF-… · item N de 3" with the other OS; the third item is accepted later and
// "Desfazer aceite" undoes only the OS checked (Ver OS checks its own). An OS in progress with 5 of 10 pieces ready bills
// them with "Faturar peças prontas" ("Faturada 5 de 10" on the panel), is concluded with the last note and, the first
// note received, Faturado says "1ª nota recebida". Items "a definir": typed in Inserir oferta and asked together in
// "Fazer proposta".
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  const admin = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const api = (route, method, body) => fixture.request(route, method, body, admin)
  const plan = (materials) => ({ materials, laborEntries: [], kind: 'service', stages: ['turning'] })

  // An offer of three items with the proposal generated (option A, R$ 1.000,00).
  const offer = (await api('/offers', 'POST', { ...offerDraft, service: 'Eixo do redutor', items: [{ service: 'Flange', quantity: 2, description: 'Flange de 200 mm' }, { service: 'Bucha', quantity: 4, description: 'Bucha de bronze' }] })).data.item
  const [flange, bucha] = offer.extraItems
  await api(`/offers/${offer.id}/resources`, 'PUT', plan([{ id: 'm-eixo', name: 'Aço 1045', quantity: 1, unitPrice: 300 }]))
  await api(`/offers/${offer.id}/resources?item=${flange.id}`, 'PUT', plan([{ id: 'm-flange', name: 'Chapa', quantity: 1, unitPrice: 100 }]))
  await api(`/offers/${offer.id}/resources?item=${bucha.id}`, 'PUT', plan([{ id: 'm-bucha', name: 'Bronze', quantity: 1, unitPrice: 100 }]))
  const { documentProposal, withItemShares } = await fixture.serverModule('proposalDocuments.js')
  const propose = () => fixture.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
    item.status = 'proposed'
  })
  await propose()

  // An OS of one item (R$ 1.000,00, 10 pieces) in production with 5 pieces through its only stage.
  const single = (await api('/offers', 'POST', { ...offerDraft, service: 'Pino guia' })).data.item
  await api(`/offers/${single.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
  await api(`/offers/${single.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 1000 } })
  const pinOs = (await api(`/offers/${single.id}/accept`, 'POST')).data.item
  const worker = (await api('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' })).data.item
  const operator = { Authorization: `Bearer ${fixture.operatorToken}` }
  const started = await fixture.request(`/operations/orders/${pinOs.code}/start`, 'POST', { employeeId: worker.id }, operator)
  await fixture.request(`/operations/orders/${pinOs.code}/stages/${started.data.operation.stages[0].key}`, 'POST', { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken, quantity: 5 }, operator)
  await api('/clients', 'POST', { name: 'Teste de fluxo', document: offerDraft.cnpj, documentType: 'cnpj' })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Bahia' })
  page.on('pageerror', (error) => errors.push(error.message))
  if (process.env.DEBUG_REQUESTS) page.on('request', (request) => { if (request.method() !== 'GET') console.log(request.method(), request.url().replace(fixture.url, ''), (request.postData() || '').slice(0, 400)) })
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // --- The list: one row for the offer, its items below the first.
  await openSidebarItem(page, 'Ofertas e serviços')
  const row = page.locator('.offers-table-row').filter({ hasText: offer.code })
  await row.waitFor()
  assert.match(plain(await row.innerText()), /e mais 2 itens/i)
  assert.match(plain(await row.innerText()), /3 itens/i)
  const whole = `${Number(offerDraft.quantity) + 6} peças`
  assert.equal(plain(await row.locator('.offer-items-total').innerText()).toLowerCase(), whole, 'the whole quantity below the number of items')

  // --- Details: "Itens da oferta" above the information; each item on its own.
  await row.locator('.offer-review-button, .offer-creating-badge').click()
  await page.getByRole('heading', { name: `Detalhes da oferta ${offer.code}` }).waitFor()
  await page.locator('.offer-items-strip').waitFor()
  assert.equal(await page.locator('.offer-item-tab').count(), 3)
  assert.equal(plain(await page.locator('.offer-items-strip-total').innerText()), `3 itens · ${whole}`)
  assert.equal(plain(await page.locator('.offer-item-badge').innerText()), 'Item 1 de 3')
  await page.screenshot({ path: 'test-results/offer-items-details.png' })
  await page.locator('.offer-item-tab-main').nth(1).click()
  await page.locator('.offer-item-badge', { hasText: 'Item 2 de 3' }).waitFor()
  assert.match(plain(await page.locator('.offer-information-card h2').innerText()), /^FLANGE/i)
  // Fazer proposta: the options sum the items; "Valor de cada item" shows each one.
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('heading', { name: 'Valor de cada item' }).waitFor()
  assert.equal(await page.locator('.proposal-item-values-table > div').count(), 5, 'header, three items and the total')
  assert.ok(plain(await page.locator('.proposal-item-values-total').innerText()).includes(whole))
  assert.equal(plain(await page.locator('.proposal-service-fact .offer-items-total').innerText()), whole)
  await page.screenshot({ path: 'test-results/offer-items-proposal.png', fullPage: true })
  // "Fazer proposta" saved the materials with their stock (as it always does), which counts as a change for the material
  // made here by the API: the proposal is generated again.
  await propose()
  await page.reload()
  await page.locator('.sidebar').waitFor()
  await openSidebarItem(page, 'Ofertas e serviços')

  // --- Acceptance: the client approved items 1 and 3.
  await row.getByRole('button', { name: /Aceitar Oferta/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Tem certeza que deseja aceitar a oferta?', exact: true })
  await dialog.getByRole('heading', { name: 'Quais itens o cliente aprovou?' }).waitFor()
  assert.deepEqual(await dialog.locator('.offer-approved-table input[type="checkbox"]').evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label'))), ['Item 1 aprovado', 'Item 2 aprovado', 'Item 3 aprovado'])
  await dialog.getByLabel('Item 2 aprovado', { exact: true }).uncheck()
  assert.ok(plain(await dialog.locator('.offer-approved-total').innerText()).includes(`Aprovado: 2 de 3 itens ${Number(offerDraft.quantity) + 4} peças`), 'only the items marked')
  await dialog.getByLabel('Nº do pedido de compra').fill('4500123456')
  await dialog.getByLabel('Nota de entrada', { exact: true }).fill('3321')
  await page.screenshot({ path: 'test-results/offer-items-accept.png' })
  await dialog.getByRole('button', { name: 'Sim, aceitar e gerar 2 OS', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })

  // The list: accepted in part, the OS and the item to accept later.
  await row.getByRole('button', { name: 'Ver OS (2)', exact: true }).waitFor()
  assert.match(plain(await row.innerText()), /Aceita em parte/i)
  assert.match(plain(await row.innerText()), /2 de 3 itens · 2 OS/i)
  await page.screenshot({ path: 'test-results/offer-items-list.png' })

  // Ver OS (2) asks which OS ("Qual OS deseja ver?"), with the item not approved listed without a link; the first one opens
  // with "Oferta OF-… · item 1 de 3", the other OS and the item not approved.
  const store = await fixture.mutateStore((data) => structuredClone(data))
  const [eixoOs, buchaOs] = ['main', bucha.id].map((id) => store.orders.find((entry) => entry.offerId === offer.id && entry.offerItem.id === id))
  await row.getByRole('button', { name: 'Ver OS (2)', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Qual OS deseja ver?', exact: true })
  await chooser.waitFor()
  assert.deepEqual((await chooser.locator('.offer-orders-choice-row').allInnerTexts()).map((text) => plain(text).toLowerCase()), [`${eixoOs.code} item 1 · eixo do redutor · 10 un ver os`, 'sem os item 2 · flange · 2 un não aprovado', `${buchaOs.code} item 3 · bucha · 4 un ver os`].map((text) => text.toLowerCase()), 'the OS of each item, the item not approved without a link')
  assert.equal(await chooser.locator('button.offer-orders-choice-row').count(), 2)
  await page.screenshot({ path: 'test-results/offer-items-choose-os.png' })
  await chooser.locator('button.offer-orders-choice-row').filter({ hasText: eixoOs.code }).click()
  await chooser.waitFor({ state: 'hidden' })
  const offerFact = page.locator('.os-order-summary div').filter({ has: page.locator('dt', { hasText: /^Oferta$/ }) })
  await offerFact.waitFor()
  const offerText = plain(await offerFact.locator('dd').innerText())
  assert.ok(offerText.startsWith(`${offer.code} · item 1 de 3`), offerText)
  assert.ok(offerText.endsWith(`Outras OS desta oferta: ${buchaOs.code} · Item 2 não aprovado`), offerText)
  await page.screenshot({ path: 'test-results/offer-items-ver-os.png' })
  // "Desfazer aceite" in Ver OS: which items, this OS checked; cancelled here.
  await page.locator('.os-detail-actions').getByRole('button', { name: 'Desfazer aceite', exact: true }).click()
  const undo = page.getByRole('dialog', { name: 'Tem certeza que deseja desfazer o aceite?', exact: true })
  await undo.getByRole('heading', { name: 'Quais itens terão o aceite desfeito?' }).waitFor()
  assert.deepEqual(await undo.locator('.offer-approved-table input[type="checkbox"]').evaluateAll((boxes) => boxes.map((box) => [box.getAttribute('aria-label'), box.checked])), [[`Desfazer o aceite do item 1 (${eixoOs.code})`, true], [`Desfazer o aceite do item 3 (${buchaOs.code})`, false]])
  await undo.getByRole('button', { name: 'Sim, desfazer o aceite de 1 OS', exact: true }).waitFor()
  await undo.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await undo.waitFor({ state: 'hidden' })

  // Back to the list: item 2 accepted later.
  await openSidebarItem(page, 'Ofertas e serviços')
  await row.getByRole('button', { name: 'Aceitar item 2', exact: true }).click()
  await dialog.getByLabel('Nº do pedido de compra').fill('4500123456')
  await dialog.getByLabel('Nota de entrada', { exact: true }).fill('3321')
  await dialog.getByRole('button', { name: 'Sim, aceitar e gerar 1 OS', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await openSidebarItem(page, 'Ofertas e serviços')
  await row.getByRole('button', { name: 'Ver OS (3)', exact: true }).waitFor()
  assert.match(plain(await row.innerText()), /3 itens · 3 OS/i)
  // "Desfazer aceite" from the list: nothing checked at first; only item 2 undone, the other two OS stay.
  const flangeOs = (await fixture.mutateStore((data) => structuredClone(data.orders.find((entry) => entry.offerId === offer.id && entry.offerItem.id === flange.id))))
  await row.getByRole('button', { name: 'Desfazer aceite', exact: true }).click()
  await undo.getByRole('heading', { name: 'Quais itens terão o aceite desfeito?' }).waitFor()
  assert.deepEqual(await undo.locator('.offer-approved-table input[type="checkbox"]').evaluateAll((boxes) => boxes.map((box) => box.checked)), [false, false, false])
  assert.equal(await undo.getByRole('button', { name: 'Sim, desfazer o aceite', exact: true }).isDisabled(), true, 'nothing checked, nothing undone')
  await undo.getByLabel(`Desfazer o aceite do item 2 (${flangeOs.code})`, { exact: true }).check()
  await page.screenshot({ path: 'test-results/offer-items-undo.png' })
  await undo.getByRole('button', { name: 'Sim, desfazer o aceite de 1 OS', exact: true }).click()
  await undo.waitFor({ state: 'hidden' })
  await row.getByRole('button', { name: 'Ver OS (2)', exact: true }).waitFor()
  await row.getByRole('button', { name: 'Aceitar item 2', exact: true }).waitFor()
  const afterUndo = await fixture.mutateStore((data) => structuredClone(data))
  assert.deepEqual(afterUndo.orders.filter((entry) => entry.offerId === offer.id).map((entry) => entry.code).sort(), [eixoOs.code, buchaOs.code].sort())
  assert.ok(afterUndo.cancelledOrders.some((entry) => entry.code === flangeOs.code), 'the OS of item 2 is cancelled')

  // --- The panel: each OS says which item of the offer it is.
  await openSidebarItem(page, 'Serviços em andamento')
  const panelRow = (code) => page.locator('tr').filter({ hasText: code }).first()
  await panelRow(eixoOs.code).waitFor()
  assert.match(plain(await panelRow(eixoOs.code).innerText()), new RegExp(`Oferta: ${offer.code} · item 1 de 3`, "i"))
  assert.match(plain(await panelRow(buchaOs.code).innerText()), new RegExp(`Oferta: ${offer.code} · item 3 de 3`, "i"))

  // --- Faturar peças prontas: 5 of 10 pieces of the OS in production, R$ 500,00.
  await panelRow(pinOs.code).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const readyFact = page.locator('.os-operation-facts div').filter({ has: page.locator('dt', { hasText: 'Peças prontas' }) })
  await readyFact.waitFor()
  assert.match(plain(await readyFact.locator('dd').innerText()), /^5 de 10\s?0 faturadas$/i)
  await page.getByRole('button', { name: 'Faturar peças prontas (5)', exact: true }).click()
  const billing = page.getByRole('dialog', { name: `Faturar peças prontas · ${pinOs.code}`, exact: true })
  await billing.getByLabel('Peças nesta nota').waitFor()
  assert.equal(await billing.getByLabel('Peças nesta nota').inputValue(), '5')
  assert.equal(plain(await billing.getByLabel('Valor proporcional').innerText()), 'R$ 500,00')
  const today = todayBahia()
  await billing.locator('input[type="file"][aria-label="PDF da NF-e"]').setInputFiles({ name: 'nota.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await invoiceFor({ cnpj: offerDraft.cnpj, company: 'Teste de fluxo', valueCents: 50000, issued: today, due: shiftMonth(today, 1) })) })
  const card = billing.getByRole('article', { name: 'NFS-e 2026000000777', exact: true })
  await card.waitFor()
  await card.getByLabel('Classificação de NFS-e 2026000000777', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await billing.getByText('Confere com o valor das 5 peças').waitFor()
  await page.screenshot({ path: 'test-results/offer-items-partial-billing.png' })
  await billing.getByRole('button', { name: 'Lançar faturamento parcial', exact: true }).click()
  await billing.waitFor({ state: 'detached' })
  await page.getByText('Faturamento parcial: 5 peças', { exact: false }).waitFor()
  const billed = await fixture.mutateStore((data) => structuredClone(data.orders.find((entry) => entry.code === pinOs.code)))
  assert.deepEqual(billed.invoices.map((file) => [file.number, file.partial, file.pieces]), [['2026000000777', true, 5]])
  assert.equal(billed.invoices[0].receivableIds.length, 1, 'the account receivable of the 5 pieces')

  // The panel: the note with its pieces and the mark of the billing in parts; the OS is still in production.
  await openSidebarItem(page, 'Serviços em andamento')
  await panelRow(pinOs.code).getByText('Faturada 5 de 10', { exact: true }).waitFor()
  assert.match(plain(await panelRow(pinOs.code).innerText()), /NFS-e: 2026000000777 \(5 peças\)/i)
  await page.screenshot({ path: 'test-results/offer-items-panel.png' })

  // --- The rest produced, the OS concluded with the last note; the first note received: Faturado says which one.
  const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
  await fixture.request(`/operations/orders/${pinOs.code}/stages/${started.data.operation.stages[0].key}`, 'POST', { ...session, quantity: 5 }, operator)
  assert.equal((await fixture.request(`/operations/orders/${pinOs.code}/complete`, 'POST', session, operator)).data.operation.status, 'completed')
  const base = `/orders/${pinOs.code}/invoices`
  const info = (await api(base, 'GET')).data
  const pdf = await invoiceFor({ cnpj: offerDraft.cnpj, company: 'Teste de fluxo', number: '2026000000778', valueCents: 50000, issued: today, due: shiftMonth(today, 2) })
  const read = await (await fetch(`${fixture.url}/api${base}/read?name=nota-final.pdf`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/octet-stream' }, body: pdf })).json()
  const [note] = read.items
  const clientId = (await api('/clients', 'GET')).data.items.find((entry) => String(entry.document).replace(/\D/g, '') === offerDraft.cnpj.replace(/\D/g, '')).id
  const classificationId = info.classifications.find((entry) => /Receita de teste/.test(entry.name)).id
  const final = await api(base, 'POST', { notes: [{ fileId: note.file.id, clientId, documentNumber: note.documentNumber, issueDate: note.issueDate, description: note.description, value: (note.valueCents / 100).toFixed(2), iss: (note.issCents / 100).toFixed(2), classificationId, installments: note.installments.map((entry) => ({ dueDate: entry.dueDate, value: (entry.valueCents / 100).toFixed(2) })), mode: 'post' }] })
  assert.equal(final.status, 201, JSON.stringify(final.data))
  // "Concluir OS", as the window does right after attaching the last note.
  assert.equal((await api(`/operations/orders/${pinOs.code}/acknowledge-completion`, 'POST', {})).status, 200)
  await fixture.mutateStore((data) => { data.receivables.find((entry) => entry.id === billed.invoices[0].receivableIds[0]).receipt = { date: today } })
  await page.reload()
  await page.locator('.sidebar').waitFor()
  await openSidebarItem(page, 'Serviços em andamento')
  const invoicedRow = page.locator('.admin-invoice-block--invoiced tbody tr').filter({ hasText: pinOs.code })
  await invoicedRow.locator('.admin-invoiced-notes-received').waitFor()
  assert.equal(plain(await invoicedRow.locator('[data-label="Recebimento"]').innerText()), 'Parcial 1ª nota recebida')
  assert.match(plain(await invoicedRow.locator('[data-label="Faturada em"]').innerText()), /2 notas · 5 \+ 5 peças/i)
  await invoicedRow.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/offer-items-invoiced.png' })

  // --- "Sem quantidade definida" in two of three items: "A definir" on the list and on the items; "Fazer proposta" asks both.
  const pending = (await api('/offers', 'POST', { ...offerDraft, service: 'Rolo', quantity: undefined, quantityPending: true, items: [{ service: 'Mancal', quantityPending: true, description: 'Mancal bipartido' }, { service: 'Anel', quantity: 3, description: 'Anel de vedação' }] })).data.item
  for (const id of ['main', ...pending.extraItems.map((entry) => entry.id)]) await api(`/offers/${pending.id}/resources${id === 'main' ? '' : `?item=${id}`}`, 'PUT', plan([]))
  await openSidebarItem(page, 'Ofertas e serviços')
  const pendingRow = page.locator('.offers-table-row').filter({ hasText: pending.code })
  await pendingRow.waitFor()
  // The items stay off the row (2026-12-15): only "3 itens" in Quantidade; "A definir" shows in the offer.
  assert.equal(await pendingRow.locator('.offer-item-lines').count(), 0)
  assert.match(plain(await pendingRow.locator('[data-label="Quantidade"]').innerText()), /^3 itens/i)
  await pendingRow.locator('.offer-review-button, .offer-creating-badge').click()
  await page.getByRole('heading', { name: `Detalhes da oferta ${pending.code}` }).waitFor()
  assert.match(plain(await page.locator('.offer-item-tab').nth(1).innerText()), /A definir/i)
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  const quantityDialog = page.getByRole('dialog', { name: 'Quantidade de peças', exact: true })
  await quantityDialog.waitFor()
  assert.deepEqual(await quantityDialog.locator('input[type="number"]').evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label'))), ['Quantidade do item 1', 'Quantidade do item 2'])
  await quantityDialog.getByLabel('Quantidade do item 1', { exact: true }).fill('6')
  await quantityDialog.getByLabel('Quantidade do item 2', { exact: true }).fill('8')
  await page.screenshot({ path: 'test-results/offer-items-quantity.png' })
  await quantityDialog.getByRole('button', { name: 'Confirmar quantidade', exact: true }).click()
  await page.getByRole('heading', { name: 'Valor de cada item' }).waitFor()
  assert.deepEqual((await page.locator('.proposal-item-values-table > div:not(.proposal-item-values-head):not(.proposal-item-values-total) > :nth-child(2)').allInnerTexts()).map(plain), ['6 un', '8 un', '3 un'])
  const defined = (await fixture.mutateStore((data) => structuredClone(data.offers.find((entry) => entry.id === pending.id))))
  assert.deepEqual([defined.quantity, defined.quantityPending, defined.extraItems.map((entry) => [entry.quantity, entry.quantityPending])], [6, undefined, [[8, undefined], [3, undefined]]])

  // "Inserir oferta": the other item typed with "Sem quantidade definida" of its own; item 1 keeps its quantity.
  await openSidebarItem(page, 'Ofertas e serviços')
  await page.getByRole('button', { name: 'Inserir oferta', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Inserir oferta' })
  await form.getByLabel('CNPJ/CPF *', { exact: true }).fill(offerDraft.cnpj)
  await form.getByLabel('Empresa *', { exact: true }).fill('Teste de fluxo')
  await form.getByLabel('Peça/Serviço *', { exact: true }).fill('Polia')
  await form.getByLabel('Quantidade *', { exact: true }).fill('5')
  // Título da oferta (2026-12-16): the name of the whole request, not the first item.
  await form.getByLabel('Título da oferta *', { exact: true }).fill('Transmissão da esteira')
  await form.getByLabel('Descrição da oferta *', { exact: true }).fill('Polia em V')
  await form.getByRole('button', { name: /Adicionar outro item/ }).click()
  await form.getByLabel('Peça/Serviço do item 2', { exact: true }).fill('Correia')
  await form.getByLabel('Peça/Serviço do item 2', { exact: true }).press('Tab')
  await form.getByRole('checkbox', { name: 'Item 2 sem quantidade definida', exact: true }).check()
  assert.equal(await form.getByLabel('Quantidade do item 2', { exact: true }).isDisabled(), true)
  assert.equal(await form.getByLabel('Quantidade do item 2', { exact: true }).getAttribute('placeholder'), 'A definir')
  await form.getByLabel('Descrição do item 2', { exact: true }).fill('Correia dentada')
  await page.screenshot({ path: 'test-results/offer-items-form-pending.png' })
  await form.getByRole('button', { name: 'Adicionar solicitação', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  const typed = (await api('/offers', 'GET')).data.items.find((entry) => entry.service === 'POLIA')
  assert.deepEqual([typed.quantity, typed.quantityPending, typed.extraItems.map((entry) => [entry.service, entry.quantity, entry.quantityPending])], [5, undefined, [['CORREIA', 1, true]]])
  // On the list: the title, with its items below it.
  assert.equal(typed.title, 'TRANSMISSÃO DA ESTEIRA')
  await openSidebarItem(page, 'Ofertas e serviços')
  const titledRow = page.locator('.offers-table-row').filter({ hasText: typed.code })
  assert.equal(await titledRow.locator('.offer-piece-name').innerText(), 'TRANSMISSÃO DA ESTEIRA')
  assert.equal(await titledRow.locator('.offer-piece-items').innerText(), 'POLIA · CORREIA')
  await page.screenshot({ path: 'test-results/offer-items-title.png' })

  assert.deepEqual(errors, [])
  console.log('Offer items and partial billing passed: two of three items approved (two OS), Ver OS asks which OS, the third accepted later and undone alone from the list (Ver OS checks its own OS), the panel line of each item, ready pieces billed in parts with the account receivable and the mark on the panel, Faturado with "1ª nota recebida", two items "a definir" asked together before the proposal, and an item typed "a definir" in Inserir oferta.')
} catch (error) {
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: 'test-results/offer-items-failure.png' }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
