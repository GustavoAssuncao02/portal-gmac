import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import ExcelJS from 'exceljs'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { shiftMonth, todayBahia } from '../server/payableRules.js'
import { openSidebarItem } from './sidebarNavigation.js'

// "Lançado por" and "Alterado por" in every window "Filtros avançados" (2026-12-23), more than one person at once, and "Proposta
// gerada por" and "Enviado por" in Ofertas e serviços. Three people: Gustavo, Ana and Bruno (fictitious).
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/author-filters'
await mkdir(shots, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, timezoneId: 'America/Bahia', acceptDownloads: true })
page.setDefaultTimeout(10000)
const errors = [], today = todayBahia(), next = shiftMonth(today, 1)
page.on('pageerror', (error) => errors.push(error.message))
try {
  const auth = { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const api = async (route, method, body) => { const { status, data } = await fixture.request(route, method, body, auth); assert.ok(status < 300, `${method} ${route}: ${data.message}`); return data.item || data.items?.[0] || data }
  const offers = []
  for (const service of ['Eixo', 'Bucha', 'Polia']) {
    const offer = await api('/offers', 'POST', { ...offerDraft, deadline: next, service })
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: next, serviceValue: 100 } })
    offers.push(offer)
  }
  const orders = [await api(`/offers/${offers[0].id}/accept`, 'POST'), await api(`/offers/${offers[1].id}/accept`, 'POST')]
  await api(`/orders/${orders[1].code}/location`, 'PUT', { location: 'external' })
  const supplier = await api('/suppliers', 'POST', { name: 'Fornecedor Teste', document: '11222333000181' }), energy = await api('/classifications', 'POST', { name: 'Energia' })
  const bills = [], accounts = []
  for (const value of ['10', '20', '30']) {
    bills.push(await api('/payables', 'POST', { supplierId: supplier.id, classificationId: energy.id, description: `Conta ${value}`, issueDate: today, value, dueDate: next, kind: 'normal' }))
    accounts.push(await api('/receivables', 'POST', { customerName: 'Cliente Teste', description: `Serviço ${value}`, value, issueDate: today, dueDate: next, kind: 'single' }))
  }
  for (const { id } of bills) await api(`/payables/${id}/pay`, 'POST', { date: today, method: 'pix' })
  const { categories } = (await fixture.request('/fixed-assets', 'GET', undefined, auth)).data
  for (const name of ['Furadeira', 'Notebook']) await api('/fixed-assets', 'POST', { name, category: categories[0].key, situation: 'in_use', quantity: 1 })
  // The first of each list was posted by Ana, the second one changed by Bruno; the first proposal was generated and sent by Ana.
  await fixture.mutateStore((store) => {
    const at = new Date().toISOString(), post = (events, key, id, name) => { for (const event of events) if (event[key] === id && event.type === 'created') event.userName = name }
    post(store.payableEvents, 'accountId', bills[0].id, 'Ana Lima'); post(store.receivableEvents, 'accountId', accounts[0].id, 'Ana Lima'); post(store.fixedAssetEvents, 'assetId', store.fixedAssets[0].id, 'Ana Lima')
    store.payableEvents.push({ id: 'e1', at, type: 'edited', accountId: bills[1].id, userName: 'Bruno Reis' }); store.receivableEvents.push({ id: 'e2', at, type: 'edited', accountId: accounts[1].id, userName: 'Bruno Reis' }); store.fixedAssetEvents.push({ id: 'e3', at, type: 'edited', assetId: store.fixedAssets[1].id, userName: 'Bruno Reis' })
    const [first, second] = offers.map((offer) => store.offers.find((item) => item.id === offer.id))
    Object.assign(first, { createdByName: 'Ana Lima', history: [], proposalEmails: [{ id: 'm1', sentAt: at, sentByName: 'Ana Lima', to: ['compras@example.invalid'], subject: 'Proposta', attachments: [] }] }); first.proposal.generatedBy = 'Ana Lima'
    for (const { id } of offers.slice(1)) store.offers.find((item) => item.id === id).proposal.generatedBy = 'Gustavo'
    Object.assign(second, { history: [{ type: 'edited', at, byName: 'Bruno Reis' }] })
    store.orders.find((item) => item.code === orders[0].code).auditEvents.find((event) => event.type === 'order_created').employeeName = 'Ana Lima'
  })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const dialog = page.getByRole('dialog', { name: 'Filtros avançados' }), chips = page.locator('.work-filter-chip')
  const open = async () => { await page.getByRole('button', { name: /^Filtros/ }).click(); await dialog.waitFor() }
  const options = (label) => dialog.getByRole('group', { name: `Opções de ${label}` })
  const choose = async (label, names) => {
    await dialog.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    for (const name of names) await options(label).getByRole('checkbox', { name, exact: true }).check()
    await options(label).getByRole('button', { name: 'Concluir' }).click()
  }
  const namesOf = async (label) => { await dialog.getByRole('button', { name: new RegExp(`^${label}`) }).click(); const names = await options(label).locator('.multi-choice-option').allInnerTexts(); await options(label).getByRole('button', { name: 'Concluir' }).click(); return names }
  const apply = async () => { await dialog.getByRole('button', { name: 'Aplicar filtros' }).click(); await dialog.waitFor({ state: 'detached' }) }
  const clear = () => page.getByRole('button', { name: 'Limpar filtros', exact: true }).click()

  // The same check on each screen: `texts()` reads the records listed, in any order.
  async function check(name, texts, [byAna, changedByBruno, all], before) {
    await texts.first().waitFor()
    if (before) await before()
    const shown = async () => (await texts.allInnerTexts()).map((text) => text.trim()).sort()
    await open()
    assert.deepEqual(await namesOf('Lançado por'), ['ANA LIMA', 'GUSTAVO'], `${name}: who posted`)
    assert.ok((await namesOf('Alterado por')).includes('BRUNO REIS'), `${name}: who changed`)
    await choose('Lançado por', ['ANA LIMA'])
    await dialog.getByRole('button', { name: /^Lançado por/ }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${shots}/${name}.png` })
    await apply()
    assert.deepEqual(await shown(), byAna, `${name}: posted by Ana`)
    assert.deepEqual(await chips.allInnerTexts(), ['Lançado por: ANA LIMA'])
    await open(); await choose('Lançado por', ['GUSTAVO']); await apply()
    assert.deepEqual(await shown(), all, `${name}: posted by any of the two`)
    await open(); await choose('Alterado por', ['BRUNO REIS']); await apply()
    assert.deepEqual(await shown(), changedByBruno, `${name}: and changed by Bruno`)
    assert.deepEqual(await chips.allInnerTexts(), ['Lançado por: ANA LIMA e GUSTAVO', 'Alterado por: BRUNO REIS'])
  }

  const codes = offers.map((offer) => offer.code), pieces = page.locator('.offers-table-row:not(.offers-table-header) .offer-piece > span:not(.work-number)').filter({ hasText: /^OF-/ })
  await openSidebarItem(page, 'Ofertas e serviços')
  await check('ofertas', pieces, [[codes[0]], [codes[1]], codes])
  await clear()
  await open()
  assert.deepEqual(await namesOf('Proposta gerada por'), ['ANA LIMA', 'GUSTAVO'])
  await choose('Proposta gerada por', ['ANA LIMA']); await choose('Enviado por', ['ANA LIMA'])
  await dialog.getByRole('button', { name: /^Enviado por/ }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shots}/ofertas-proposta.png` })
  await apply()
  assert.deepEqual((await pieces.allInnerTexts()).map((text) => text.trim()), [codes[0]])
  assert.deepEqual(await chips.allInnerTexts(), ['Proposta gerada por: ANA LIMA', 'Enviado por: ANA LIMA'])
  // Kept when coming back, and each "×" takes one back.
  await openSidebarItem(page, 'Serviços em andamento'); await openSidebarItem(page, 'Ofertas e serviços')
  await page.getByRole('button', { name: 'Tirar o filtro Proposta gerada por: ANA LIMA' }).click()
  assert.deepEqual(await chips.allInnerTexts(), ['Enviado por: ANA LIMA'])

  await openSidebarItem(page, 'Serviços em andamento')
  const rows = page.locator('.admin-os-table tbody tr'), listed = async () => (await rows.locator('td:first-child small').allInnerTexts()).map((text) => text.match(/OS-\d{4}-\d{4}/)?.[0]).filter(Boolean)
  await rows.first().waitFor()
  await open()
  assert.deepEqual([await namesOf('Lançado por'), await namesOf('Alterado por'), await dialog.getByRole('button', { name: /^Enviado por/ }).count()], [['ANA LIMA', 'GUSTAVO'], ['GUSTAVO'], 0])
  await choose('Lançado por', ['ANA LIMA']); await apply()
  assert.deepEqual(await listed(), [orders[0].code])
  await clear(); await open(); await choose('Alterado por', ['GUSTAVO']); await apply()
  assert.deepEqual(await listed(), [orders[1].code])

  const ids = page.locator('.payable-table tbody .payable-id')
  await openSidebarItem(page, 'Contas a Pagar')
  await page.getByRole('button', { name: /^Pagas/ }).click()
  await check('pagar', ids, [[bills[0].id], [bills[1].id], bills.map((row) => row.id)])
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('.payable-toolbar').getByRole('button', { name: 'Exportar', exact: true }).click(); await page.getByRole('menuitem', { name: /^Excel completo/ }).click() })()])
  await download.saveAs(`${shots}/pagar.xlsx`)
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(`${shots}/pagar.xlsx`)
  const texts = book.worksheets.flatMap((sheet) => Array.from({ length: sheet.rowCount }, (_, index) => sheet.getRow(index + 1).values.join('|')))
  assert.equal(texts.filter((text) => /PAG-\d{6}/.test(text)).length, 1, 'the file has the rows of the screen')
  for (const note of ['Lançado por: ANA LIMA e GUSTAVO', 'Alterado por: BRUNO REIS']) assert.ok(texts.some((text) => text.includes(note)), note)
  await openSidebarItem(page, 'Contas a Receber')
  await check('receber', ids, [[accounts[0].id], [accounts[1].id], accounts.map((row) => row.id)])
  await openSidebarItem(page, 'Tesouraria')
  await check('tesouraria', ids, [[bills[0].id], [bills[1].id], bills.map((row) => row.id)])
  await openSidebarItem(page, 'Patrimônio')
  await check('patrimonio', ids, [['PAT-0001'], ['PAT-0002'], ['PAT-0001', 'PAT-0002']])

  // The phone and the dark theme, with the list open.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await open()
  await dialog.getByRole('button', { name: /^Alterado por/ }).click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${shots}/celular-escuro.png` })
  assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), 'the window fits the phone')
  assert.deepEqual(errors, [])
  console.log('author-filters ok')
} catch (error) {
  await page.screenshot({ path: `${shots}/falha.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
