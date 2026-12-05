import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { attachOrderInvoice } from './orderInvoiceSteps.js'
import { todayBahia } from '../server/payableRules.js'
import { stageLabel } from '../server/serviceStages.js'
import { openSidebarItem } from './sidebarNavigation.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results/treasury', { recursive: true })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
const errors = []
const today = todayBahia()
const plain = (text) => text.replace(/\s+/g, ' ').trim()
page.on('pageerror', (error) => errors.push(error.message))
page.on('dialog', async (dialog) => { errors.push(`Unexpected browser dialog: ${dialog.type()}`); await dialog.dismiss() })
try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = (route, method, body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const fuel = (await api('/classifications', 'POST', { name: 'Combustível' })).data.item
  const energy = (await api('/classifications', 'POST', { name: 'Energia elétrica' })).data.item
  const station = (await api('/suppliers', 'POST', { name: 'Posto Avenida', document: '12345678000190' })).data.item
  const utility = (await api('/suppliers', 'POST', { name: 'Companhia de Eletricidade do Estado da Bahia', document: '15139629000194' })).data.item
  // Ordinary accounts settled the usual way also belong to the cash book.
  const bill = (await api('/payables', 'POST', { supplierId: utility.id, classificationId: energy.id, description: 'Conta de energia da fábrica', issueDate: today, value: '1840.37', dueDate: today, kind: 'normal' })).data.items[0]
  await api(`/payables/${bill.id}/pay`, 'POST', { date: today, method: 'boleto' })
  const invoice = (await api('/receivables', 'POST', { customerName: 'Nestlé Nordeste Alimentos e Bebidas Ltda', customerDocument: '08334818000152', description: 'Manutenção de esteira', value: '5200', dueDate: today, kind: 'single' })).data.item
  await api(`/receivables/${invoice.id}/receive`, 'POST', { date: today, method: 'transfer' })
  await api('/payables', 'POST', { supplierId: utility.id, classificationId: energy.id, description: 'Conta ainda em aberto', issueDate: today, value: '900', dueDate: today, kind: 'normal' })
  for (const [index, value] of ['85.50', '120', '64.90', '310', '45'].entries()) await api('/payables', 'POST', { treasury: true, supplierId: station.id, classificationId: fuel.id, description: `Abastecimento do veículo ${index + 1}`, value, date: today, method: index % 2 ? 'card' : 'pix' })
  for (const [index, value] of ['450', '1280.40', '95'].entries()) await api('/receivables', 'POST', { treasury: true, customerName: ['Sucata Bahia', 'Oficina do Vale', 'Cliente de balcão'][index], description: ['Venda de sucata', 'Usinagem avulsa', 'Corte de chapa'][index], value, date: today, method: 'pix' })
  // A finished OS waiting for the administrator.
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo recebido na entrega' })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { stages: ['painting'], materials: [], laborEntries: [], kind: 'service' })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offer.deadline, serviceValue: 2400 } })
  const order = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).operation = { status: 'completed', completedAt: new Date().toISOString(), completionAcknowledgedAt: null, accumulatedMs: 3600000, activeSessions: [], stages: [{ key: 'stage-0', name: stageLabel('painting') }], stageCounts: { 'stage-0': 10 } } })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const sidebar = page.locator('.sidebar')
  const navigate = (name) => openSidebarItem(page, name)
  const group = sidebar.getByRole('button', { name: 'Gestão Financeira', exact: true })
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  const finance = await sidebar.locator('#sidebar-finance-menu .nav-item').allTextContents()
  assert.deepEqual(finance.slice(0, 3), ['Contas a Pagar', 'Contas a Receber', 'Tesouraria'])

  await navigate('Tesouraria')
  await page.getByRole('heading', { name: 'Tesouraria', exact: true }).waitFor()
  const rows = page.locator('.treasury-table tbody tr')
  const summary = page.locator('.treasury-summary')
  await rows.filter({ hasText: 'Conta de energia da fábrica' }).waitFor()
  assert.equal(await rows.count(), 10, 'settled accounts and Tesouraria entries; the open account is not money moved')
  const metric = async (label) => summary.locator('.payable-metric').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) }).locator('strong').innerText()
  assert.equal((await metric('Entradas')).replace(/\s/g, ' '), 'R$ 7.025,40')
  assert.equal((await metric('Saídas')).replace(/\s/g, ' '), 'R$ 2.465,77')
  assert.equal((await metric('Saldo do período')).replace(/\s/g, ' '), 'R$ 4.559,63')

  // Money out, with the form of Contas a Pagar: payment date and way of paying instead of due date and type.
  await page.getByRole('button', { name: 'Nova saída', exact: true }).click()
  const exit = page.getByRole('dialog', { name: 'Nova saída', exact: true })
  assert.equal(await exit.getByLabel('Vencimento', { exact: true }).count(), 0)
  assert.equal(await exit.getByText('Tipo da conta', { exact: true }).count(), 0)
  assert.equal(await exit.getByLabel('Data do pagamento', { exact: true }).inputValue(), today)
  assert.deepEqual(await exit.getByLabel('Forma de pagamento', { exact: true }).locator('option').allTextContents(), ['Pix', 'Boleto', 'Transferência', 'Cartão', 'Dinheiro'])
  await exit.getByLabel('Fornecedor', { exact: true }).selectOption({ label: 'Posto Avenida' })
  await exit.getByLabel('Classificação', { exact: true }).selectOption({ label: '99.01 · Combustível' })
  await exit.getByLabel('Descrição', { exact: true }).fill('Diesel do caminhão')
  await exit.getByLabel('Valor', { exact: true }).fill('200')
  await exit.getByLabel('Forma de pagamento', { exact: true }).selectOption({ label: 'Dinheiro' })
  await page.screenshot({ path: 'test-results/treasury/form-saida-1920x1080.png' })
  await exit.getByRole('button', { name: 'Salvar saída', exact: true }).click()
  await exit.waitFor({ state: 'detached' })
  const notice = page.locator('.treasury-notice')
  assert.match((await notice.innerText()).replace(/\s/g, ' '), /^Saída PAG-\d{6} de R\$ 200,00 registrada\.$/)
  const diesel = rows.filter({ hasText: 'Diesel do caminhão' })
  assert.match((await diesel.innerText()).replace(/\s+/g, ' '), /Saída Posto Avenida Diesel do caminhão Combustível Tesouraria − R\$ 200,00/)

  // Money in, with the form of Contas a Receber.
  await page.getByRole('button', { name: 'Nova entrada', exact: true }).click()
  const entry = page.getByRole('dialog', { name: 'Nova entrada', exact: true })
  assert.equal(await entry.getByLabel('Data prevista de recebimento', { exact: true }).count(), 0)
  assert.equal(await entry.getByText('Tipo do recebimento', { exact: true }).count(), 0)
  await entry.getByLabel('Nome do pagador', { exact: true }).fill('Ferro Velho Central')
  await entry.getByLabel('Descrição', { exact: true }).fill('Venda de cavaco')
  await entry.getByLabel('Classificação', { exact: true }).selectOption({ label: '98.01 · Receita de teste' })
  await entry.getByLabel('Valor', { exact: true }).fill('300')
  await entry.getByLabel('Forma de recebimento', { exact: true }).selectOption({ label: 'Dinheiro' })
  await entry.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
  await entry.waitFor({ state: 'detached' })
  assert.match((await notice.innerText()).replace(/\s/g, ' '), /^Entrada REC-\d{6} de R\$ 300,00 registrada\.$/)
  assert.match((await rows.filter({ hasText: 'Venda de cavaco' }).innerText()).replace(/\s+/g, ' '), /Entrada Ferro Velho Central Venda de cavaco Receita de teste Tesouraria \+ R\$ 300,00/)
  assert.equal((await metric('Saldo do período')).replace(/\s/g, ' '), 'R$ 4.659,63')

  // Filters.
  const type = page.getByRole('group', { name: 'Tipo', exact: true })
  await type.getByRole('button', { name: /^Saídas/ }).click()
  assert.equal(await rows.count(), 7)
  assert.equal(await rows.filter({ hasText: '+ R$' }).count(), 0)
  await type.getByRole('button', { name: 'Só lançadas aqui', exact: true }).click()
  assert.equal(await rows.count(), 6)
  assert.equal(await rows.filter({ hasText: 'Conta de energia' }).count(), 0)
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click()
  assert.equal(await rows.count(), 12)
  await page.getByLabel('Busca rápida', { exact: true }).fill('cavaco')
  assert.equal(await rows.count(), 1)
  await page.getByLabel('Busca rápida', { exact: true }).fill('')
  await page.getByRole('group', { name: 'Período', exact: true }).getByRole('button', { name: 'Mês passado', exact: true }).click()
  await page.getByText('Nenhuma movimentação neste período.', { exact: false }).waitFor()
  await page.getByRole('group', { name: 'Período', exact: true }).getByRole('button', { name: 'Este mês', exact: true }).click()

  // An entry is corrected without reversing it, and stays paid.
  await diesel.click()
  const dieselId = (await diesel.locator('.payable-id').innerText()).trim()
  const details = page.getByRole('dialog', { name: dieselId, exact: true })
  await details.getByText('Tesouraria · lançada já paga', { exact: true }).waitFor()
  await details.getByRole('button', { name: 'Editar', exact: true }).click()
  const editing = page.getByRole('dialog', { name: `Editar ${dieselId}`, exact: true })
  assert.equal(await editing.getByLabel('Forma de pagamento', { exact: true }).inputValue(), 'cash')
  await editing.getByLabel('Valor', { exact: true }).fill('210,50')
  await editing.getByRole('button', { name: 'Salvar saída', exact: true }).click()
  await editing.waitFor({ state: 'detached' })
  assert.match((await notice.innerText()).replace(/\s/g, ' '), /de R\$ 210,50 atualizada\.$/)
  await rows.filter({ hasText: 'Diesel do caminhão' }).getByText('− R$ 210,50').waitFor()
  // The receivable side, from its own details window.
  await rows.filter({ hasText: 'Venda de cavaco' }).click()
  const cavaco = page.getByRole('dialog').filter({ hasText: 'Ferro Velho Central' })
  await cavaco.getByText('Tesouraria · lançada já recebida', { exact: true }).waitFor()
  await cavaco.getByRole('button', { name: 'Excluir', exact: true }).click()
  await page.getByRole('dialog', { name: 'Excluir lançamento', exact: true }).getByRole('button', { name: 'Excluir', exact: true }).click()
  await rows.filter({ hasText: 'Venda de cavaco' }).waitFor({ state: 'detached' })
  assert.equal(await rows.count(), 11)

  // The screen in Full HD, Quad HD and 4K: no horizontal scroll, and the whole table in view.
  for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160]]) {
    await page.setViewportSize({ width, height })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: no page overflow`)
    assert.ok(await page.locator('.payable-table-scroll').evaluate((element) => element.scrollWidth <= element.clientWidth), `${width}: table fits`)
    const table = await page.locator('.treasury-table').boundingBox(), main = await page.locator('.admin-tools-main').boundingBox()
    assert.ok(table.x >= main.x && table.x + table.width <= main.x + main.width, `${width}: table inside the content area`)
    await page.screenshot({ path: `test-results/treasury/tela-${width}x${height}.png` })
    await page.getByRole('button', { name: 'Nova entrada', exact: true }).click()
    const box = await entry.boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `${width}: form inside the window`)
    await page.screenshot({ path: `test-results/treasury/form-entrada-${width}x${height}.png` })
    await entry.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await entry.waitFor({ state: 'detached' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile: no page overflow')
  for (const label of ['Data inicial', 'Data final']) assert.ok((await page.getByLabel(label, { exact: true }).boundingBox()).width >= 120, `mobile: ${label} shows the whole date`)
  await page.screenshot({ path: 'test-results/treasury/tela-mobile.png' })
  await page.setViewportSize({ width: 1920, height: 1080 })

  // Entries posted here show up settled in the account screens.
  await navigate('Contas a Receber')
  await page.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: /^Recebidas/ }).click()
  assert.match((await page.locator('.receivable-table tbody tr').filter({ hasText: 'Sucata Bahia' }).innerText()).replace(/\s+/g, ' '), /Tesouraria.*Recebido/)

  // Stock: "Dar entrada" of a purchase already paid becomes a settled exit here.
  await navigate('Estoque')
  await page.locator('.inventory-header').getByRole('button', { name: 'Adicionar material', exact: true }).click()
  const purchase = page.getByRole('dialog', { name: 'Dar entrada', exact: true })
  await purchase.getByLabel('Fornecedor', { exact: true }).selectOption({ label: 'Posto Avenida' })
  const line = purchase.getByRole('article', { name: 'Material 1', exact: true })
  await line.getByRole('combobox', { name: 'Material', exact: true }).fill('Aço 1020 para teste')
  await line.getByRole('button', { name: 'Categoria do material 1', exact: true }).click()
  await line.getByRole('group', { name: 'Categoria do material 1', exact: true }).getByRole('button', { name: 'Chapas', exact: true }).click()
  await line.getByLabel('Unidade do material 1').selectOption('kg')
  await line.getByLabel('Quantidade do material 1').fill('10')
  await line.getByLabel('Valor unitário do material 1').fill('12,50')
  await line.getByLabel('Classificação do material 1').selectOption({ label: '99.01 · Combustível' })
  await purchase.getByRole('button', { name: /^Já foi paga/ }).click()
  await page.screenshot({ path: 'test-results/treasury/estoque-entrada.png' })
  await purchase.getByRole('button', { name: 'Salvar entrada', exact: true }).click()
  await purchase.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('dialog').count(), 0)
  // Editing a material is not a purchase.
  await page.locator('.inventory-row').filter({ hasText: 'Aço 1020 para teste' }).getByRole('button', { name: /Editar/ }).click()
  const editMaterial = page.getByRole('dialog', { name: 'Editar material', exact: true })
  await editMaterial.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await editMaterial.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('dialog').count(), 0)

  // Finishing an OS: its NF-e becomes the account receivable of the OS, open in Contas a Receber (the receipt is a baixa).
  await navigate('Serviços em andamento')
  const service = page.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: order.code })
  await attachOrderInvoice({ fixture, page, open: () => service.getByRole('button', { name: 'Não faturado', exact: true }).click(), code: order.code, cnpj: offerDraft.cnpj, company: offerDraft.company, valueCents: 240000, issued: today, due: today, classification: '98.01 · Receita de teste', headers: { Authorization: `Bearer ${token}` } })
  await service.waitFor({ state: 'detached' })
  const posted = (await api('/receivables')).data.items.find((item) => item.orderCode === order.code)
  assert.deepEqual([posted.origin, posted.valueCents, posted.receipt, posted.treasury || false], ['invoice', 240000, null, false])
  await navigate('Tesouraria')
  // The stock entry already paid is a settled exit here (the list may still be loading).
  await rows.filter({ hasText: /Aço 1020 para teste/i }).filter({ hasText: '125,00' }).waitFor()
  assert.equal(await rows.filter({ hasText: order.code }).count(), 0, 'not received yet: not in the cash book')
  assert.equal(await rows.filter({ hasText: /Aço 1020 para teste/i }).filter({ hasText: '125,00' }).count(), 1)
  assert.deepEqual(errors, [])
  console.log('Treasury passed: menu entry, cash book with settled accounts, money in/out with the account forms, filters, in-place edit, direct removal, Full HD/Quad HD/4K/mobile layout, stock entry already paid and the NF-e of an OS posted as an open receivable.')
} catch (error) {
  await page.screenshot({ path: 'test-results/treasury/failure.png' })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
