// Almoxarifado › Separado › Novo grupo: a separação com nome próprio, para as OS escolhidas ou sem OS. As regras de saldo e de
// custo estão em separations.test.js.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Rafael Teste' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const shots = 'test-results/separation-groups'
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
  await api('/inventory', 'POST', { name: 'Parafuso M8', unit: 'un', quantity: 50, minimum: 0, unitPrice: 2, icon: 'sheet' })
  await api('/admin-inventory', 'POST', { name: 'Luva de raspa', unit: 'un', quantity: 10, minimum: 0, unitPrice: 7, icon: 'office' })
  await api('/employees', 'POST', { name: 'Marcos Teste', cpf: '11144477735', email: 'marcos@exemplo.com', birthDate: '1990-01-01', type: 'operator', sectorIds: [], identification: '' })
  async function order(service, materials = []) {
    const offer = (await api('/offers', 'POST', { ...offerDraft, service })).item
    await api(`/offers/${offer.id}/resources`, 'PUT', { materials, laborEntries: [], kind: 'service', stages: ['turning'] })
    await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 480, deadline: offerDraft.deadline } })
    return (await api(`/offers/${offer.id}/accept`, 'POST')).item.code
  }
  const shaft = await order('Eixo da envasadora da linha de achocolatado', [{ id: 'steel', inventoryId: steel, name: 'Barra de aço SAE 1045 retangular laminada 2"', unit: 'kg', quantity: 12, unitPrice: 10 }])
  const motor = await order('Suporte do motor')

  const page = await open({ width: 1366, height: 900 })
  await openSidebarItem(page, 'Separado')
  await page.getByRole('article', { name: shaft, exact: true }).waitFor()
  assert.equal(await page.getByRole('article', { name: motor, exact: true }).count(), 0, 'the OS without material planned does not come by itself')
  assert.deepEqual(await overflow(page), [])

  // A name, the OS found by number or by name, and any material of the two stocks.
  await page.getByRole('button', { name: 'Novo grupo', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Novo grupo de separação', exact: true }), save = form.getByRole('button', { name: 'Separar', exact: true })
  const choose = async (label, text, option) => { await form.getByRole('combobox', { name: label, exact: true }).fill(text); await form.getByRole('option').filter({ hasText: option }).click() }
  assert.equal(await save.isDisabled(), true)
  await form.getByLabel('Nome do grupo *').fill('Carga de quinta')
  await form.getByRole('combobox', { name: 'Adicionar OS ao grupo', exact: true }).click()
  assert.deepEqual((await form.getByRole('option').locator('strong').allTextContents()), [`${motor} · SUPORTE DO MOTOR`, `${shaft} · EIXO DA ENVASADORA DA LINHA DE ACHOCOLATADO`])
  await page.screenshot({ path: `${shots}/1-escolher-os.png` })
  await choose('Adicionar OS ao grupo', 'envasadora eixo', shaft)
  await choose('Adicionar material', 'barra', 'BARRA DE AÇO')
  const target = (name) => form.getByRole('combobox', { name: `OS de ${name}`, exact: true }), quantity = (name) => form.getByRole('spinbutton', { name: `Quantidade de ${name}`, exact: true })
  const bar = 'Barra de aço SAE 1045 retangular laminada 2"'
  assert.equal(await target(bar).inputValue(), shaft, 'with one OS, the material is for it')
  await choose('Adicionar OS ao grupo', motor.slice(-4), motor)
  assert.equal(await target(bar).inputValue(), '', 'with two, somebody says for which')
  await quantity(bar).fill('8')
  await form.getByText('Informe para qual OS é este material.', { exact: true }).waitFor()
  await target(bar).selectOption(shaft)
  await choose('Adicionar material', 'parafuso', 'PARAFUSO M8')
  await quantity('Parafuso M8').fill('51')
  await form.getByText('O estoque tem 50 un.', { exact: true }).waitFor()
  await quantity('Parafuso M8').fill('6')
  await target('Parafuso M8').selectOption(motor)
  await choose('Adicionar material', 'luva', 'LUVA DE RASPA')
  await quantity('Luva de raspa').fill('2')
  await target('Luva de raspa').selectOption('none')
  assert.deepEqual(await overflow(page), [], 'window')
  await page.screenshot({ path: `${shots}/2-novo-grupo.png` })
  await save.click()
  await page.getByText('Grupo CARGA DE QUINTA criado.', { exact: true }).waitFor()

  // It shows up open, with its materials and the OS of each; each OS has its part.
  const card = page.getByRole('article', { name: 'SEP-0001', exact: true }), row = (name) => card.getByRole('row').filter({ hasText: name }), cell = async (name, label) => (await row(name).locator(`td[data-label="${label}"]`).textContent()).trim()
  await card.getByText('CARGA DE QUINTA', { exact: true }).waitFor()
  assert.deepEqual([await cell('BARRA DE AÇO', 'Separado'), await cell('BARRA DE AÇO', 'OS'), await cell('PARAFUSO', 'OS'), await cell('LUVA', 'OS')], ['8 kg', `${shaft}EIXO DA ENVASADORA DA LINHA DE ACHOCOLATADO`, `${motor}SUPORTE DO MOTOR`, 'Sem OS'])
  assert.deepEqual(await overflow(page), [], 'card')
  await page.screenshot({ path: `${shots}/3-grupo.png` })
  const eixo = page.getByRole('article', { name: shaft, exact: true })
  await eixo.getByRole('button', { expanded: false }).click()
  await eixo.getByText('8 kg no grupo CARGA DE QUINTA', { exact: true }).waitFor()
  assert.equal((await eixo.locator('td[data-label="Falta separar"]').textContent()).trim(), '4 kg')
  await page.screenshot({ path: `${shots}/4-na-os.png` })
  await page.getByRole('article', { name: motor, exact: true }).waitFor()

  // One more material, delivered, and changed name.
  await card.getByRole('button', { expanded: false }).click()
  await card.getByRole('button', { name: 'Separar outro material', exact: true }).click()
  const more = page.getByRole('dialog', { name: 'Separar material', exact: true })
  await more.getByRole('combobox', { name: 'Adicionar outro material', exact: true }).fill('parafuso')
  await more.getByRole('option').first().click()
  await more.getByRole('spinbutton', { name: 'Quantidade de Parafuso M8', exact: true }).fill('4')
  await more.getByRole('combobox', { name: 'OS de Parafuso M8', exact: true }).selectOption('none')
  await more.getByRole('button', { name: 'Separar', exact: true }).click()
  await page.getByText('Material separado no grupo CARGA DE QUINTA.', { exact: true }).waitFor()
  assert.equal(await row('PARAFUSO').count(), 2, 'one for the OS and one for none')
  await card.getByRole('button', { name: 'Entregar o que está separado', exact: true }).click()
  const deliver = page.getByRole('dialog', { name: 'Entregar material', exact: true })
  await deliver.getByLabel('Entregue para *').selectOption({ label: 'MARCOS TESTE' })
  await page.screenshot({ path: `${shots}/5-entregar.png` })
  await deliver.getByRole('button', { name: 'Entregar', exact: true }).click()
  await page.getByText('Material do grupo CARGA DE QUINTA entregue.', { exact: true }).waitFor()
  // Everything delivered: it goes to Concluídas, and may still come back.
  await card.waitFor({ state: 'detached' })
  await page.getByRole('group', { name: 'Filtros' }).getByRole('button', { name: /^Concluídas/ }).click()
  await card.waitFor()
  assert.equal(await cell('BARRA DE AÇO', 'Usado'), '8 kg')
  await card.getByRole('button', { name: 'Editar grupo', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Editar grupo', exact: true })
  await edit.getByLabel('Nome do grupo *').fill('Carga de sexta')
  await edit.getByRole('button', { name: `Retirar ${motor} do grupo`, exact: true }).click()
  await edit.getByRole('button', { name: 'Salvar', exact: true }).click()
  await edit.getByRole('alert').filter({ hasText: 'Devolva o material antes de retirar a OS' }).waitFor()
  await edit.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await card.getByRole('button', { name: 'Editar grupo', exact: true }).click()
  await edit.getByLabel('Nome do grupo *').fill('Carga de sexta')
  await edit.getByRole('button', { name: 'Salvar', exact: true }).click()
  await card.getByText('CARGA DE SEXTA', { exact: true }).waitFor()
  await row('BARRA DE AÇO').getByRole('button', { name: /^Devolver/ }).click()
  const back = page.getByRole('dialog', { name: 'Devolver material', exact: true })
  await back.getByRole('spinbutton', { name: 'Quantidade devolvida', exact: true }).fill('3')
  await back.getByRole('button', { name: 'Devolver', exact: true }).click()
  await page.getByText('Devolução do grupo CARGA DE SEXTA registrada.', { exact: true }).waitFor()
  assert.equal(Number((await api('/inventory')).items.find((item) => item.id === steel).quantity), 95)
  await card.getByRole('button', { name: 'Histórico', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'Histórico do material', exact: true })
  await history.getByRole('listitem').first().waitFor()
  assert.equal(await history.getByRole('listitem').count(), 9)
  await page.screenshot({ path: `${shots}/6-historico.png` })
  await page.close()

  // Tablet, phone and the dark theme: nothing cut, nothing out of the screen.
  await api('/separations/groups', 'POST', { name: 'Manutenção preventiva da prensa excêntrica do galpão dois', orders: [shaft, motor], items: [{ stock: 'factory', materialId: steel, quantity: 2, orderCode: shaft }] })
  await Promise.all([['tablet', { width: 1004, height: 700 }, 'dark'], ['celular', { width: 390, height: 844 }, '']].map(async ([name, viewport, theme]) => {
    const small = await open(viewport, theme)
    const menu = small.getByRole('button', { name: 'Abrir menu de navegação', exact: true })
    if (await menu.isVisible()) await menu.click()
    await openSidebarItem(small, 'Separado')
    const item = small.getByRole('article', { name: 'SEP-0002', exact: true })
    await item.getByRole('button', { expanded: false }).click()
    await item.getByRole('list', { name: 'OS do grupo' }).waitFor()
    await small.waitForTimeout(300)
    assert.deepEqual(await overflow(small), [], name)
    await small.screenshot({ path: `${shots}/7-${name}.png` })
    await small.getByRole('button', { name: 'Novo grupo', exact: true }).click()
    const window = small.getByRole('dialog', { name: 'Novo grupo de separação', exact: true })
    for (const [label, text] of [['Adicionar OS ao grupo', 'eixo'], ['Adicionar material', 'barra']]) { await window.getByRole('combobox', { name: label, exact: true }).fill(text); await window.getByRole('option').first().click() }
    assert.deepEqual(await overflow(small), [], `${name}: window`)
    await small.screenshot({ path: `${shots}/8-${name}-novo.png` })
    await small.close()
  }))
  assert.deepEqual(errors, [])
  console.log('Separado: grupos com nome próprio, OS escolhidas ou sem OS, entrega, devolução e edição funcionando.')
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: `${shots}/erro.png` })
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
