import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { shiftMonth, todayBahia } from '../server/payableRules.js'
import { invoiceDueDate, invoiceFor, invoiceLabel, shiftInvoice } from '../server/cardRules.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Cartões on the screens (2026-12-18): the cards, the field of Contas a Pagar, the invoices with their windows, the charts,
// "Pagar fatura" and Exportar, in the three themes and on the phone.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/credit-cards'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = [], today = todayBahia(), days = { closingDay: 5, paymentDay: 12 }, current = invoiceFor(days, today), day = (value) => value.split('-').reverse().join('/')
const shot = (name, fullPage = false) => page.screenshot({ path: `${shots}/${name}.png`, fullPage })
const dialog = (name) => page.getByRole('dialog', { name, exact: typeof name === 'string' })
const close = (modal) => modal.getByRole('button', { name: 'Fechar janela' }).click()
const spaces = (text) => text.replace(/\s+/g, ' ').trim()
const noSidewaysScroll = async (where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${where}: the page does not scroll sideways`)
page.setDefaultTimeout(9000)
page.on('pageerror', (error) => errors.push(error.message))
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const kinds = {}
  for (const name of ['Combustível', 'Ferramentas', 'Software e assinaturas', 'Hospedagem e viagens', 'Material de escritório', 'Manutenção de máquinas']) kinds[name] = (await api('/classifications', 'POST', { name })).data.item
  const suppliers = {}
  for (const [name, document] of [['POSTO CENTRAL DE CAMAÇARI', '12345678000190'], ['LOJA DE FERRAMENTAS DO POLO', '98765432000110'], ['SOFTWARE DE DESENHO LTDA', '15139629000194']]) suppliers[name] = (await api('/suppliers', 'POST', { name, document })).data.item
  const bank = (await api('/banks', 'POST', { name: 'Sicoob', agency: '3021', account: '1234-5' })).data.item

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // The first card, from the empty screen.
  await openSidebarItem(page, 'Cartões')
  await page.getByText('Nenhum cartão cadastrado').waitFor()
  await shot('01-sem-cartoes')
  await page.getByRole('button', { name: 'Cadastrar cartão' }).click()
  const form = dialog('Novo cartão')
  await form.getByLabel('Nome do cartão').fill('Nubank Gustavo')
  await form.getByLabel('4 últimos dígitos').fill('12a34')
  assert.equal(await form.getByLabel('4 últimos dígitos').inputValue(), '1234')
  await form.getByLabel('Limite').fill('8000')
  await form.getByLabel('Mês de expiração').selectOption('8')
  await form.getByLabel('Ano de expiração').selectOption(String(Number(today.slice(0, 4)) + 4))
  await form.getByLabel('Dia de fechamento').fill('5')
  await form.getByLabel('Dia de pagamento').fill('12')
  await form.getByLabel('Banco').selectOption(bank.id)
  await form.getByText(`Uma compra de hoje entra na fatura ${invoiceLabel(current)}, com pagamento em ${day(invoiceDueDate(days, current))}.`).waitFor()
  await shot('02-novo-cartao')
  await form.getByRole('button', { name: 'Salvar cartão' }).click()
  const manage = dialog('Gerenciar cartões')
  await manage.getByText('NUBANK GUSTAVO').waitFor()
  await close(manage)
  const nubank = (await api('/credit-cards')).data.cards[0]

  // Contas a Pagar: the card below the due date, which follows the payment day of the invoice; the limit only warns.
  await openSidebarItem(page, 'Contas a Pagar')
  await page.getByRole('button', { name: 'Nova conta a pagar', exact: true }).click()
  const account = dialog('Nova conta a pagar')
  await account.getByLabel('Fornecedor', { exact: true }).selectOption(suppliers['LOJA DE FERRAMENTAS DO POLO'].id)
  await account.getByLabel('Classificação', { exact: true }).selectOption(kinds.Ferramentas.id)
  await account.getByLabel('Descrição', { exact: true }).fill('Jogo de chaves')
  await account.getByLabel('Valor', { exact: true }).fill('9000')
  await account.getByLabel('Cartão de crédito', { exact: true }).selectOption(nubank.id)
  assert.equal(await account.getByLabel('Vencimento', { exact: true }).inputValue(), invoiceDueDate(days, current))
  assert.equal(await account.getByLabel('Vencimento', { exact: true }).isDisabled(), true)
  await account.getByText('Acima do limite do cartão em').waitFor()
  await account.getByLabel('Cartão de crédito', { exact: true }).scrollIntoViewIfNeeded()
  await shot('03-conta-com-cartao')
  await account.getByLabel('Valor', { exact: true }).fill('640')
  await account.getByText('Limite disponível após esta conta').waitFor()
  await account.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await account.waitFor({ state: 'detached' })
  const row = page.locator('.payable-table tbody tr', { hasText: 'LOJA DE FERRAMENTAS DO POLO' })
  await row.getByText(`NUBANK GUSTAVO · ${invoiceLabel(current)}`).waitFor()
  await row.click()
  const details = page.getByRole('dialog').last()
  await details.getByText('Cartão de crédito').first().waitFor()
  assert.equal(await details.getByRole('button', { name: 'Dar baixa', exact: true }).isDisabled(), true, 'it is paid with the invoice')
  await shot('04-detalhes-da-conta')
  await close(details)

  // A year of purchases, an installment purchase, a subscription and a second card.
  const visa = (await api('/credit-cards', 'POST', { name: 'Visa Sicoob', last4: '9876', expiryMonth: Number(today.slice(5, 7)), expiryYear: Number(today.slice(0, 4)), closingDay: 20, paymentDay: 28, limit: '3000', bankId: bank.id })).data.cardId
  const post = async (supplier, kind, description, value, issueDate, extra = {}) => { const answer = await api('/payables', 'POST', { supplierId: suppliers[supplier].id, classificationId: kinds[kind].id, description, value, issueDate, dueDate: issueDate, kind: 'normal', cardId: nubank.id, ...extra }); assert.equal(answer.status, 201, JSON.stringify(answer.data)); return answer.data.items }
  const names = Object.keys(kinds), values = ['820.40', '1290', '410.35', '1780.9', '960', '2210.15', '1430', '700.2', '1120']
  for (const [index, value] of values.entries()) { const back = values.length - index; await post('POSTO CENTRAL DE CAMAÇARI', names[index % names.length], `Compra ${index + 1}`, value, shiftMonth(`${today.slice(0, 8)}06`, -back)) }
  await post('POSTO CENTRAL DE CAMAÇARI', 'Combustível', 'Combustível da caminhonete', '312.75', today)
  await post('SOFTWARE DE DESENHO LTDA', 'Software e assinaturas', 'Licença do CAD', '189.9', today, { cardId: visa })
  const parts = Array.from({ length: 4 }, (_, index) => ({ dueDate: shiftMonth(today, index), value: '450' }))
  const bought = await post('LOJA DE FERRAMENTAS DO POLO', 'Ferramentas', 'Parafusadeira de impacto', '1800', today, { kind: 'installment', count: parts.length, installments: parts })
  assert.equal(bought.length, 4)
  const old = (await api('/credit-cards')).data.invoices.filter((invoice) => invoice.cardId === nubank.id && invoice.month < current && invoice.openCents)
  for (const invoice of old.slice(0, -1)) assert.equal((await api(`/credit-cards/${nubank.id}/invoices/${invoice.month}/pay`, 'POST', { date: invoice.dueDate < today ? invoice.dueDate : today, method: 'boleto', bankId: bank.id, totalCents: invoice.openCents })).status, 200)

  // The screen: the cards, the totals, the invoices and the charts.
  await openSidebarItem(page, 'Cartões')
  const tiles = page.locator('.card-tile')
  await page.waitForFunction(() => document.querySelectorAll('.card-tile').length === 3)
  assert.equal(await tiles.first().getAttribute('aria-pressed'), 'true', 'it starts on all the cards')
  await page.locator('.card-column path').first().waitFor()
  await shot('05-todos-os-cartoes', true)
  await tiles.filter({ hasText: 'NUBANK GUSTAVO' }).click()
  const invoices = page.locator('.card-table tbody tr'), line = (month) => invoices.filter({ hasText: invoiceLabel(month) })
  await page.waitForFunction(() => !document.querySelector('.card-table th:nth-child(2)')?.textContent.includes('Cartão'))
  assert.equal(await invoices.count(), 2, 'the one not paid yet and the one of the moment')
  assert.match(spaces(await line(current).innerText()), /R\$ 1\.402,75 Aberta/)
  // The columns answer to the mouse and to the keyboard, and choose the month of the classifications.
  const chart = page.getByRole('region', { name: 'Evolução dos gastos' }), shares = page.getByRole('region', { name: 'Principais classificações' })
  await chart.locator('.card-column').filter({ hasText: invoiceLabel(current).replace('/20', '/') }).hover()
  await chart.getByRole('status').getByText(`Fatura ${invoiceLabel(current)} · 3 compras`).waitFor()
  await shot('06-nubank-grafico', true)
  assert.equal(await shares.getByLabel('Período das classificações').inputValue(), current)
  assert.deepEqual((await shares.locator('.card-ranking li span').allInnerTexts()).length, 2)
  await chart.locator('svg').focus()
  await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter')
  assert.equal(await shares.getByLabel('Período das classificações').inputValue(), shiftInvoice(current, 1 - values.length))
  await shares.getByLabel('Período das classificações').selectOption('')
  await page.waitForFunction(() => document.querySelectorAll('.card-ranking li').length === 6)
  await chart.getByRole('button', { name: 'Ver tabela' }).click()
  await chart.getByRole('cell', { name: 'R$ 1.402,75' }).waitFor()
  // Its titles order the rows, as the ones of "Faturas" do: the smallest first, then the largest.
  const totalsShown = async () => (await chart.locator('tbody td[data-label="Total"]').allInnerTexts()).map((text) => Number(text.replace(/[^\d,]/g, '').replace(',', '.')))
  const totalTitle = chart.getByRole('columnheader', { name: 'Total' })
  for (const [order, direction] of [['ascending', 1], ['descending', -1]]) {
    await totalTitle.getByRole('button').click()
    assert.equal(await totalTitle.getAttribute('aria-sort'), order)
    const shown = await totalsShown()
    assert.deepEqual(shown, [...shown].sort((a, b) => direction * (a - b)))
  }
  assert.equal(await chart.locator('thead button').count(), 4)
  await shot('06-evolucao-tabela', true)
  await chart.getByRole('button', { name: 'Ver gráfico' }).click()

  // One invoice: its purchases, moving one of them and the closing date.
  await line(current).click()
  const invoice = dialog(`Fatura ${invoiceLabel(current)} · NUBANK GUSTAVO`)
  const bills = invoice.locator('.card-purchases-table tbody tr'), tools = invoice.getByRole('region', { name: 'Compras' })
  await invoice.getByRole('cell', { name: '1 de 4', exact: true }).waitFor()
  const frame = await invoice.boundingBox()
  assert.ok(frame.width >= 1380 && frame.height >= 750, `the window uses the screen: ${JSON.stringify(frame)}`)
  // "Filtros" is on the line of "Compras", at the right edge of the table.
  const heading = await tools.getByRole('heading', { name: 'Compras' }).boundingBox(), filterButton = await tools.getByRole('button', { name: 'Filtros' }).boundingBox(), grid = await tools.locator('table').boundingBox()
  assert.ok(Math.abs(heading.y + heading.height / 2 - filterButton.y - filterButton.height / 2) < 4 && Math.abs(filterButton.x + filterButton.width - grid.x - grid.width) < 3, 'on the same line, at the right')
  await shot('07-fatura')
  // The titles order the purchases, and the search and the filters find them.
  const suppliersShown = () => bills.locator('td[data-label="Fornecedor"]').allInnerTexts(), valuesShown = async () => (await bills.locator('td[data-label="Valor"]').allInnerTexts()).map((text) => spaces(text))
  await tools.getByRole('button', { name: 'Valor', exact: true }).click()
  assert.deepEqual(await valuesShown(), ['R$ 312,75', 'R$ 450,00', 'R$ 640,00'])
  await tools.getByRole('button', { name: 'Valor', exact: true }).click()
  assert.deepEqual(await valuesShown(), ['R$ 640,00', 'R$ 450,00', 'R$ 312,75'])
  await tools.getByRole('button', { name: 'Fornecedor', exact: true }).click()
  assert.deepEqual(await suppliersShown(), ['LOJA DE FERRAMENTAS DO POLO', 'LOJA DE FERRAMENTAS DO POLO', 'POSTO CENTRAL DE CAMAÇARI'])
  await tools.getByRole('button', { name: 'Parcela', exact: true }).click()
  assert.deepEqual(await bills.locator('td[data-label="Parcela"]').allInnerTexts(), ['1 de 4', '—', '—'])
  await tools.getByLabel('Buscar compras').fill('1 de 4')
  await tools.getByText('1 de 3 compras · R$ 450,00').waitFor()
  await tools.getByLabel('Buscar compras').fill('')
  await tools.getByRole('button', { name: 'Filtros' }).click()
  const window_ = dialog('Filtros avançados')
  await window_.getByRole('button', { name: /^Fornecedor/ }).click()
  await window_.getByRole('checkbox', { name: 'LOJA DE FERRAMENTAS DO POLO' }).check()
  await window_.getByRole('button', { name: 'Concluir' }).click()
  await window_.getByLabel('Valor mínimo (R$)').fill('500')
  await window_.getByText('Mostrando 1 de 3 compras').waitFor()
  await shot('07-fatura-filtros')
  await window_.getByRole('button', { name: 'Aplicar filtros' }).click()
  await window_.waitFor({ state: 'detached' })
  assert.deepEqual(await valuesShown(), ['R$ 640,00'])
  await tools.getByText('Fornecedor: LOJA DE FERRAMENTAS DO POLO').waitFor()
  await shot('07-fatura-filtrada')
  await tools.getByRole('button', { name: 'Limpar filtros' }).click()
  assert.equal(await bills.count(), 3)
  await invoice.getByLabel(`Mover ${bought[0].id} para outra fatura`).click()
  const move = dialog(`Mover ${bought[0].id}`)
  await move.getByText('Mover também as 3 parcelas seguintes').waitFor()
  await shot('08-mover-compra')
  await move.getByRole('button', { name: 'Mover compra' }).click()
  await invoice.getByText('4 compras mudaram de fatura.').waitFor()
  assert.equal(await bills.count(), 2)
  await invoice.getByRole('button', { name: 'Ajustar fechamento' }).click()
  const closing = dialog(`Fechamento da fatura ${invoiceLabel(current)}`), adjusted = `${current}-07`
  await closing.getByLabel('Data de fechamento').fill(adjusted)
  await shot('09-fechamento')
  await closing.getByRole('button', { name: 'Salvar' }).click()
  await invoice.getByText(`${day(adjusted)} (ajustado)`).waitFor()
  // A purchase opens the account payable above the invoice.
  await bills.filter({ hasText: 'POSTO CENTRAL' }).click()
  await page.getByText('Combustível da caminhonete').last().waitFor()
  await close(page.getByRole('dialog').last())

  // Pagar fatura, the lot it makes and the reversal.
  await invoice.getByRole('button', { name: 'Pagar fatura' }).click()
  const pay = dialog(`Pagar fatura ${invoiceLabel(current)}`)
  assert.equal(await pay.getByLabel('Banco').inputValue(), bank.id, 'the bank of the card')
  assert.deepEqual(await pay.getByLabel('Forma de pagamento').locator('option').allInnerTexts(), ['Boleto', 'Pix', 'Transferência'])
  await shot('10-pagar-fatura')
  await pay.getByRole('button', { name: 'Confirmar pagamento' }).click()
  await page.getByText(new RegExp(`Fatura ${invoiceLabel(current)} paga: 2 compras, R\\$\\s952,75, no Lote \\d+\\.`)).waitFor()
  await page.getByRole('group', { name: 'Situação das faturas' }).getByRole('button', { name: /^Pagas/ }).click()
  await line(current).click()
  await invoice.getByText(/Boleto · Lote \d+/).waitFor()
  assert.equal(await invoice.getByRole('button', { name: 'Ajustar fechamento' }).isDisabled(), true)
  await shot('11-fatura-paga')
  await invoice.getByRole('button', { name: 'Estornar' }).click()
  const undo = dialog('Estornar pagamento da fatura')
  await undo.getByLabel('Motivo').fill('Pagamento lançado na data errada')
  await undo.getByRole('button', { name: 'Confirmar' }).click()
  await invoice.getByText('Pagamento estornado: 2 compras em aberto novamente.').waitFor()
  await close(invoice)

  // Gerenciar cartões: a card with purchases is deactivated, never removed, and leaves the list of Contas a Pagar.
  await page.getByRole('button', { name: 'Gerenciar cartões' }).click()
  assert.equal(await manage.getByLabel('Remover Nubank Gustavo').isDisabled(), true)
  await shot('12-gerenciar')
  await manage.getByLabel('Histórico de Nubank Gustavo').click()
  const history = dialog('Histórico · NUBANK GUSTAVO')
  for (const text of ['Cartão cadastrado', 'Compra movida', 'Fechamento alterado', 'Pagamento estornado']) await history.getByText(text, { exact: true }).first().waitFor()
  await shot('13-historico')
  await close(history)
  await manage.getByLabel('Desativar Visa Sicoob').click()
  await dialog('Desativar cartão').getByText('As faturas em aberto (1 compra) continuam em Cartões até o pagamento.').waitFor()
  await dialog('Desativar cartão').getByRole('button', { name: 'Confirmar' }).click()
  await manage.getByText('Desativado').waitFor()
  await manage.getByLabel('Editar Nubank Gustavo').click()
  const edit = dialog('Editar NUBANK GUSTAVO')
  await edit.getByLabel('Dia de pagamento').fill('15')
  await edit.getByText('As compras em aberto deste cartão acompanham os novos dias.').waitFor()
  await edit.getByRole('button', { name: 'Salvar cartão' }).click()
  await edit.waitFor({ state: 'detached' })
  await close(manage)
  assert.equal((await api('/payables/cards')).data.items.find((card) => card.id === visa).inactive, true)

  // Exportar: the invoices and the purchases of the card chosen.
  const exported = async (option) => { await page.getByRole('button', { name: 'Exportar', exact: true }).click(); const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: option }).click()]); await file.saveAs(`${shots}/${file.suggestedFilename()}`); return file.suggestedFilename() }
  assert.equal(await exported('Excel completo'), 'gmac-cartoes.xlsx')
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(`${shots}/gmac-cartoes.xlsx`)
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['1 Faturas', '2 Compras', '3 Classificações', 'Informações'])
  assert.equal(workbook.worksheets[1].rowCount, 1 + values.length + 2 + 4)
  assert.equal(await exported('Excel resumo'), 'gmac-cartoes-resumo.xlsx')
  assert.equal(await exported('PDF'), 'gmac-cartoes.pdf')

  // Contas a Pagar: several open accounts go to the card together, and the filter finds them.
  const plain = []
  for (const [description, value] of [['Café da fábrica', '80'], ['Papel A4', '95']]) plain.push(...await post('POSTO CENTRAL DE CAMAÇARI', 'Material de escritório', description, value, today, { cardId: '' }))
  await openSidebarItem(page, 'Contas a Pagar')
  for (const item of plain) await page.locator('.payable-table tbody tr', { hasText: item.id }).getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Cartão de crédito', exact: true }).click()
  const bulk = page.locator('.bulk-action-modal[open]')
  assert.deepEqual(await bulk.getByLabel('Cartão', { exact: true }).locator('option').allInnerTexts(), ['Selecione', 'NUBANK GUSTAVO · final 1234', 'Retirar do cartão'], 'the deactivated card is not offered')
  await bulk.getByLabel('Cartão', { exact: true }).selectOption(nubank.id)
  await bulk.getByRole('checkbox').check()
  await shot('14-varias-contas')
  await bulk.locator('footer .admin-tool-button--primary').click()
  await bulk.waitFor({ state: 'detached' })
  for (const item of plain) await page.locator('.payable-table tbody tr', { hasText: item.id }).getByText(`NUBANK GUSTAVO · ${invoiceLabel(current)}`).waitFor()

  // The notice of the bell opens the invoice on the screen of the cards.
  const dueDay = invoiceDueDate({ ...days, paymentDay: 15 }, current)
  assert.ok((await fixture.cardNoticesSweep(Date.parse(`${dueDay}T08:00:00-03:00`))).length)
  await page.reload(); await page.locator('.sidebar').waitFor()
  await page.getByRole('button', { name: 'Notificações', exact: true }).click()
  await page.getByRole('button', { name: /Fatura do cartão vence hoje/ }).click()
  const noticed = dialog(`Fatura ${invoiceLabel(current)} · NUBANK GUSTAVO`)
  await noticed.waitFor()
  assert.equal(await noticed.locator('.card-purchases-table tbody tr').count(), 4)
  // Editing a purchase continues in Contas a Pagar, with the account open there.
  await noticed.locator('.card-purchases-table tbody tr', { hasText: plain[0].id }).click()
  const bought0 = dialog(plain[0].id)
  await bought0.getByRole('button', { name: 'Editar', exact: true }).click()
  await page.locator('.admin-tools-main h1', { hasText: 'Contas a Pagar' }).waitFor()
  await bought0.getByRole('button', { name: 'Editar', exact: true }).waitFor()
  await close(bought0)

  // A subscription paid with its invoice: the next account is offered, on the same day of the next month and in its invoice.
  const [subscription] = await post('SOFTWARE DE DESENHO LTDA', 'Software e assinaturas', 'Armazenamento na nuvem', '49.9', today, { kind: 'recurring', recurrence: 'monthly', ahead: 0 })
  await openSidebarItem(page, 'Cartões')
  await page.getByRole('group', { name: 'Situação das faturas' }).getByRole('button', { name: /^A pagar/ }).click()
  await line(current).getByRole('button', { name: 'Pagar fatura' }).click()
  await pay.getByRole('button', { name: 'Confirmar pagamento' }).click()
  const again = dialog('Criar próxima conta recorrente?')
  await again.getByText(subscription.id).waitFor()
  await shot('20-recorrente')
  await again.getByRole('button', { name: 'Confirmar' }).click()
  await account.waitFor()
  assert.deepEqual([await account.getByLabel('Data de emissão').inputValue(), await account.getByLabel('Cartão de crédito', { exact: true }).inputValue(), await account.getByLabel('Vencimento', { exact: true }).inputValue()], [shiftMonth(today, 1), nubank.id, invoiceDueDate({ ...days, paymentDay: 15 }, shiftInvoice(current, 1))])
  await account.getByRole('button', { name: 'Salvar conta', exact: true }).click()
  await account.waitFor({ state: 'detached' })
  const paidNow = (await api('/credit-cards')).data.invoices.find((item) => item.cardId === nubank.id && item.month === current)
  assert.equal((await api(`/credit-cards/${nubank.id}/invoices/${current}/reverse`, 'POST', { lotId: paidNow.payments[0].lot.id, reason: 'Volta para as imagens' })).status, 200)

  // The dark themes and the phone.
  await openSidebarItem(page, 'Cartões')
  await page.getByRole('group', { name: 'Situação das faturas' }).getByRole('button', { name: /^A pagar/ }).click()
  await page.locator('.card-column path').first().waitFor()
  for (const [theme, tone] of [['dark', ''], ['dark', 'black']]) {
    await page.evaluate(([value, black]) => { document.documentElement.dataset.theme = value; if (black) document.documentElement.dataset.tone = black; else delete document.documentElement.dataset.tone }, [theme, tone])
    await page.waitForTimeout(250)
    await shot(`15-${tone || theme}`, true)
    await line(current).click(); await invoice.waitFor(); await shot(`16-fatura-${tone || theme}`); await close(invoice)
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.tone })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await noSidewaysScroll('phone')
  await shot('17-celular', true)
  await line(current).click(); await invoice.waitFor(); await noSidewaysScroll('invoice on the phone'); await shot('18-fatura-celular'); await close(invoice)
  await page.setViewportSize({ width: 1004, height: 628 })
  await page.waitForTimeout(300); await noSidewaysScroll('tablet'); await shot('19-tablet', true)
  await line(current).click(); await invoice.waitFor()
  assert.equal(await invoice.locator('.payable-modal-body').evaluate((body) => body.scrollWidth <= body.clientWidth), true, 'the purchases fit the tablet')
  // On a lower window the list is longer than the space: its titles stay in sight.
  await page.setViewportSize({ width: 1004, height: 460 })
  const stuck = await invoice.locator('.payable-modal-body').evaluate((body) => { body.scrollTop = body.scrollHeight; return Math.round(body.querySelector('.card-purchases-table th').getBoundingClientRect().top - body.getBoundingClientRect().top) })
  assert.ok(stuck >= -1 && stuck <= 1, `the titles follow the scroll: ${stuck}`)
  await shot('21-fatura-baixa'); await close(invoice)
  assert.deepEqual(errors, [])
  console.log('Cartões: cadastro, conta com cartão, faturas, gráficos, pagamento, estorno, desativação e exportação aprovados.')
} catch (error) { await shot('falha').catch(() => {}); throw error } finally { await browser.close(); await fixture.close() }
