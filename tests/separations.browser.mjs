// Almoxarifado › Separado: a mesa de cada OS. O material sai do estoque, fica na mesa, é entregue e pode voltar; o que
// sobra na mesa é avisado ao concluir a OS. As regras de saldo e de custo estão em separations.test.js.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Rafael Teste' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/separations'
await mkdir(shots, { recursive: true })
const errors = []

async function open(viewport, theme) {
  const page = await browser.newPage({ viewport, locale: 'pt-BR' })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  if (theme) await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
  return page
}
// Nada passa da largura da tela, e nenhum botão ou texto da OS aberta fica cortado.
const overflow = (page) => page.evaluate(() => {
  const found = [], width = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > width + 1) found.push(`página com ${document.documentElement.scrollWidth} de ${width}`)
  for (const element of document.querySelectorAll('.separation-screen button, .separation-screen strong, .separation-screen td, .separation-modal button, .separation-modal input, .separation-modal li')) {
    const box = element.getBoundingClientRect()
    if (box.width && (box.right > width + 1 || box.left < -1)) found.push(`${element.className || element.tagName} "${element.textContent.slice(0, 30)}" sai da tela`)
    if (element.tagName !== 'INPUT' && element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).display !== 'inline') found.push(`${element.className || element.tagName} "${element.textContent.slice(0, 30)}" cortado`)
  }
  return found
})

try {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const api = async (route, method, body) => { const result = await fixture.request(route, method, body, { Authorization: `Bearer ${token}` }); assert.ok(result.status < 300, `${route}: ${JSON.stringify(result.data)}`); return result.data }
  const steel = (await api('/inventory', 'POST', { name: 'Barra de aço SAE 1045 retangular laminada 2"', unit: 'kg', quantity: 100, minimum: 5, unitPrice: 10, icon: 'sheet' })).id
  const screws = (await api('/inventory', 'POST', { name: 'Parafuso M8', unit: 'un', quantity: 50, minimum: 0, unitPrice: 2, icon: 'sheet' })).id
  await api('/admin-inventory', 'POST', { name: 'Luva de raspa', unit: 'un', quantity: 10, minimum: 0, unitPrice: 7, icon: 'office' })
  await api('/employees', 'POST', { name: 'Marcos Teste', cpf: '11144477735', email: 'marcos@exemplo.com', birthDate: '1990-01-01', type: 'operator', sectorIds: [], identification: '' })
  async function order(service, materials) {
    const offer = (await api('/offers', 'POST', { ...offerDraft, service })).item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials, laborEntries: [], kind: 'service', stages: ['turning'] })
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 480, deadline: offerDraft.deadline } })
    return (await api(`/offers/${offer.id}/accept`, 'POST')).item.code
  }
  const code = await order('Eixo da envasadora da linha de achocolatado', [
    { id: 'steel', inventoryId: steel, name: 'Barra de aço SAE 1045 retangular laminada 2"', unit: 'kg', quantity: 12, unitPrice: 10, detail: 'Comprimento 300 mm' },
    { id: 'screw', inventoryId: screws, name: 'Parafuso M8', unit: 'un', quantity: 60, unitPrice: 2 },
    { id: 'free', inventoryId: null, name: 'Chapa de inox 3 mm', unit: 'kg', quantity: 3, unitPrice: 40 },
  ])
  await order('Suporte do motor', [{ id: 'steel', inventoryId: steel, name: 'Barra de aço SAE 1045 retangular laminada 2"', unit: 'kg', quantity: 4, unitPrice: 10 }])
  // Uma OS externa: fica no bloco de baixo, que vem fechado.
  const outsideCode = await order('Pintura externa do tanque', [{ id: 'paint', inventoryId: null, name: 'Lata de tinta epóxi', unit: 'un', quantity: 2, unitPrice: 30 }])
  assert.equal((await fixture.adminRequest(`/orders/${outsideCode}/location`, 'PUT', { location: 'external' })).status, 200)

  const page = await open({ width: 1366, height: 900 })
  await openSidebarItem(page, 'Separado')
  await page.getByRole('heading', { name: 'Separado', exact: true }).waitFor()
  // Internas em cima; o bloco das externas vem fechado e abre com um clique (ou sozinho com a busca, mais abaixo).
  const blocks = page.locator('.separation-block'), outsideCard = page.getByRole('article', { name: outsideCode, exact: true })
  const externalToggle = page.getByRole('button', { name: /^Serviços externos/i })
  await blocks.first().getByRole('article').first().waitFor()
  assert.equal(await externalToggle.getAttribute('aria-expanded'), 'false')
  assert.match(await externalToggle.innerText(), /serviços externos\s*1/i)
  assert.equal(await blocks.first().getByRole('article').count(), 2)
  assert.equal(await outsideCard.count(), 0)
  await externalToggle.click()
  await blocks.last().getByRole('article', { name: outsideCode, exact: true }).waitFor()
  await page.screenshot({ path: `${shots}/0-blocos.png` })
  await externalToggle.click()
  assert.equal(await outsideCard.count(), 0)
  const card = page.getByRole('article', { name: code, exact: true })
  await card.getByRole('button', { expanded: false }).click()
  const row = (name) => card.getByRole('row').filter({ hasText: name })
  const cell = (name, label) => row(name).locator(`td[data-label="${label}"]`)
  assert.equal((await cell('BARRA DE AÇO', 'Falta separar').textContent()).trim(), '12 kg')
  assert.equal((await cell('BARRA DE AÇO', 'No estoque').textContent()).trim(), '100 kg', 'nothing left the stock by itself')
  await page.screenshot({ path: `${shots}/1-aberta.png` })

  // Separar o que falta: only what the stock has, limited to its balance.
  await card.getByRole('button', { name: 'Separar o que falta', exact: true }).click()
  const separate = page.getByRole('dialog', { name: 'Separar material', exact: true })
  await separate.waitFor()
  assert.equal(await separate.getByRole('list', { name: 'Materiais a separar' }).getByRole('listitem').count(), 2, 'the material without a stock item waits for its choice')
  assert.equal(await separate.getByLabel(/^Quantidade de Barra/).inputValue(), '12')
  assert.equal(await separate.getByLabel('Quantidade de Parafuso M8').inputValue(), '50', 'what the stock has')
  await separate.getByLabel('Quantidade de Parafuso M8').fill('51')
  await separate.getByText('O estoque tem 50 un.', { exact: true }).waitFor()
  assert.equal(await separate.getByRole('button', { name: 'Separar', exact: true }).isDisabled(), true)
  await separate.getByLabel('Quantidade de Parafuso M8').fill('20')
  // A material of the other stock, not planned for this OS.
  await separate.getByRole('combobox', { name: 'Adicionar outro material' }).fill('raspa')
  await separate.getByRole('option', { name: /LUVA DE RASPA/ }).click()
  await separate.getByText('Fora do previsto', { exact: true }).waitFor()
  await separate.getByLabel('Quantidade de Luva de raspa').fill('2')
  await page.screenshot({ path: `${shots}/2-separar.png` })
  assert.deepEqual(await overflow(page), [])
  await separate.getByRole('button', { name: 'Separar', exact: true }).click()
  await separate.waitFor({ state: 'detached' })
  await page.getByText(`Material separado para a ${code}.`, { exact: true }).waitFor()
  assert.equal((await cell('BARRA DE AÇO', 'Na mesa').textContent()).trim(), '12 kg')
  assert.equal((await cell('BARRA DE AÇO', 'No estoque').textContent()).trim(), '88 kg')
  assert.equal((await cell('PARAFUSO M8', 'Falta separar').textContent()).trim(), '40 un')
  await row('LUVA DE RASPA').getByText('Fora do previsto', { exact: true }).waitFor()

  // Entregar: who receives it is required.
  await card.getByRole('button', { name: 'Entregar o que está na mesa', exact: true }).click()
  const deliver = page.getByRole('dialog', { name: 'Entregar material', exact: true })
  await deliver.waitFor()
  assert.equal(await deliver.getByRole('button', { name: 'Entregar', exact: true }).isDisabled(), true)
  await deliver.getByLabel(/^Entregue para/).selectOption({ label: 'MARCOS TESTE' })
  await deliver.getByLabel(/^Quantidade de Barra/).fill('10')
  await deliver.getByRole('checkbox').nth(1).uncheck()
  await page.screenshot({ path: `${shots}/3-entregar.png` })
  await deliver.getByRole('button', { name: 'Entregar', exact: true }).click()
  await deliver.waitFor({ state: 'detached' })
  assert.deepEqual([(await cell('BARRA DE AÇO', 'Na mesa').textContent()).trim(), (await cell('BARRA DE AÇO', 'Usado').textContent()).trim(), (await cell('PARAFUSO M8', 'Na mesa').textContent()).trim()], ['2 kg', '10 kg', '20 un'])

  // Devolver: what comes back from the service.
  await card.getByRole('button', { name: /^Devolver Barra/ }).click()
  const back = page.getByRole('dialog', { name: 'Devolver material', exact: true })
  await back.getByRole('radio', { name: /Sobrou: do serviço para o estoque/ }).check()
  await back.getByLabel('Quantidade devolvida').fill('3')
  await page.screenshot({ path: `${shots}/4-devolver.png` })
  await back.getByRole('button', { name: 'Devolver', exact: true }).click()
  await back.waitFor({ state: 'detached' })
  assert.deepEqual([(await cell('BARRA DE AÇO', 'No estoque').textContent()).trim(), (await cell('BARRA DE AÇO', 'Usado').innerText()).replace(/\s+/g, ' ').trim()], ['91 kg', '7 kg Sobra devolvida: 3 kg'])
  await page.screenshot({ path: `${shots}/5-depois.png` })
  assert.deepEqual(await overflow(page), [])

  await card.getByRole('button', { name: 'Histórico', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'Histórico do material', exact: true })
  await history.getByText('Para MARCOS TESTE', { exact: true }).first().waitFor()
  await page.screenshot({ path: `${shots}/6-historico.png` })
  await history.getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await history.waitFor({ state: 'detached' })

  // Filters and search.
  const filters = page.getByRole('group', { name: 'Filtros', exact: true })
  await filters.getByRole('button', { name: /^Na mesa/ }).click()
  assert.equal(await page.locator('.separation-card').count(), 1)
  await filters.getByRole('button', { name: /^Todas/ }).click()
  await page.getByLabel('Buscar em Separado').fill('motor suporte')
  assert.deepEqual(await page.locator('.separation-card-work strong').allTextContents(), ['SUPORTE DO MOTOR'])
  await page.getByLabel('Buscar em Separado').fill('tanque')
  await outsideCard.waitFor()
  assert.equal(await externalToggle.getAttribute('aria-expanded'), 'true')
  await page.getByLabel('Buscar em Separado').fill('')
  assert.equal(await outsideCard.count(), 0, 'without the search the external block closes again')

  // Estoque shows what is on the tables; Ver OS, where the material of the OS is.
  await openSidebarItem(page, 'Estoque')
  await page.locator('.inventory-row').filter({ hasText: 'PARAFUSO M8' }).getByText('Separado: 20 un', { exact: true }).waitFor()
  await page.screenshot({ path: `${shots}/7-estoque.png` })
  await openSidebarItem(page, 'Separado')
  await page.getByRole('article', { name: code, exact: true }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  const summary = page.getByRole('region', { name: 'Separação do material', exact: true })
  await summary.getByText(/Na mesa:.*PARAFUSO M8 \(20 un\)/).waitFor()
  await summary.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shots}/8-ver-os.png` })
  await page.close()

  // The OS finished with material on the table: the warning of the screen, and the answer.
  const current = (await api('/operations/orders')).items.find((item) => item.code === code)
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === code).operation = { ...current.operation, status: 'completed', startedAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-21T10:00:00Z', completionAcknowledgedAt: null } })
  const later = await open({ width: 1366, height: 900 }, 'dark')
  await openSidebarItem(later, 'Separado')
  const done = later.getByRole('article', { name: code, exact: true })
  // The card is closed in a new session; counting before the list arrives would leave it closed.
  await done.waitFor()
  if (await done.getByRole('button', { expanded: false }).count()) await done.getByRole('button', { expanded: false }).click()
  await done.getByText('A OS foi concluída com material na mesa', { exact: true }).waitFor()
  await later.screenshot({ path: `${shots}/9-sobra-escuro.png` })
  // Where the OS is concluded, the same question.
  await openSidebarItem(later, 'Serviços em andamento')
  await later.locator('.admin-invoice-block--waiting tbody tr').filter({ hasText: code }).getByRole('button', { name: 'Não faturado', exact: true }).click()
  const invoice = later.getByRole('dialog', { name: `NF-e · ${code}`, exact: true })
  await invoice.getByText('Ainda há material na mesa desta OS', { exact: true }).waitFor()
  await later.screenshot({ path: `${shots}/10-concluir-os.png` })
  await invoice.getByRole('button', { name: 'Devolver ao estoque', exact: true }).click()
  await invoice.getByText('Ainda há material na mesa desta OS', { exact: true }).waitFor({ state: 'detached' })
  await later.close()
  const stock = (await api('/inventory')).items
  assert.deepEqual([Number(stock.find((item) => item.id === steel).quantity), Number(stock.find((item) => item.id === screws).quantity)], [93, 50])

  // Tablet, phone and the dark theme: nothing cut, nothing out of the screen.
  const second = await order('Flange da bomba', [{ id: 'steel', inventoryId: steel, name: 'Barra de aço SAE 1045 retangular laminada 2"', unit: 'kg', quantity: 4, unitPrice: 10 }])
  await Promise.all([['tablet', { width: 1004, height: 700 }, 'dark'], ['celular', { width: 390, height: 844 }, '']].map(async ([name, viewport, theme]) => {
    const small = await open(viewport, theme)
    const menu = small.getByRole('button', { name: 'Abrir menu de navegação', exact: true })
    if (await menu.isVisible()) await menu.click()
    await openSidebarItem(small, 'Separado')
    const item = small.getByRole('article', { name: second, exact: true })
    await item.getByRole('button', { expanded: false }).click()
    await small.waitForTimeout(300)
    assert.deepEqual(await overflow(small), [], name)
    await small.screenshot({ path: `${shots}/11-${name}.png` })
    await item.getByRole('button', { name: 'Separar o que falta', exact: true }).click()
    await small.getByRole('dialog', { name: 'Separar material', exact: true }).waitFor()
    assert.deepEqual(await overflow(small), [], `${name}: window`)
    await small.screenshot({ path: `${shots}/12-${name}-separar.png` })
    await small.close()
  }))
  assert.deepEqual(errors, [])
  console.log('Separado: separar, entregar, devolver, histórico, filtros, Estoque, Ver OS e sobra ao concluir funcionando.')
} finally {
  await browser.close()
  await fixture.close()
}
