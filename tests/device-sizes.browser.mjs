import assert from 'node:assert/strict'
import { webkit } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'
import { MENU_GROUPS, MENU_TOP, pageLabel } from '../server/menuOrder.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Every screen of the side menu, Detalhes da oferta and Fazer proposta on the phones and tablets of the team: nothing leaves the
// screen nor is hidden behind its right edge, the lists have no sideways scroll, the buttons of each row stay inside it and a
// search box has one frame only. `--dark` runs it on the dark theme and `--only=Tela A|Tela B` runs only these screens. The
// usage table of Máquinas has a column per machine and scrolls on purpose.
const sizes = { 'iPhone 15': [393, 659], 'iPhone 15 Pro Max': [430, 739], 'iPhone 18 Pro Max': [440, 763], 'iPad 2020 em pé': [810, 1010], 'iPad 2020 deitado': [1080, 740], 'iPad Pro 11 em pé': [834, 1140], 'iPad Pro 11 deitado': [1210, 764] }
const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split('|')
const offerScreens = ['Detalhes da oferta', 'Fazer proposta'].filter((name) => !only || only.includes(name))
const screens = [...Object.values(MENU_GROUPS).flatMap((group) => group.pages), ...MENU_TOP.filter((name) => !name.startsWith('group:') && name !== 'Desenvolvedor')].map(pageLabel).filter((name) => !only || only.includes(name))
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await webkit.launch()
const problems = [], errors = []

try {
  const headers = { Authorization: `Bearer ${fixture.adminToken}` }
  const request = async (path, body, method = 'POST') => {
    const response = await fixture.request(path, method, body, headers)
    assert.ok(response.status < 300, `${path}: ${JSON.stringify(response.data)}`)
    return response.data
  }
  if (process.argv.includes('--dark')) await request('/account/appearance', { theme: 'dark' }, 'PATCH')
  await request('/employees', { name: 'Ana Operadora Teste', identification: '001', cpf: '00000000001', birthDate: '1990-01-01', email: 'ana.operadora@example.invalid' })
  await request('/clients', { name: 'Indústria de Estruturas Metálicas e Manutenção Industrial Teste Ltda.', documentType: 'cnpj', document: offerDraft.cnpj, email: 'compras.manutencao.industrial@example.invalid' })
  await request('/machines', { name: 'Centro de Usinagem CNC 01', type: 'Centro de Usinagem', sector: 'Usinagem', hourlyRate: 80 })
  const supplier = (await request('/suppliers', { name: 'Fornecedor de Materiais Metalúrgicos Teste', document: offerDraft.cnpj, email: 'financeiro.materiais@example.invalid', phone: '71999999999' })).item
  const classification = (await request('/classifications', { name: 'Materiais e insumos de produção' })).item
  await request('/fixed-assets', { name: 'Furadeira de impacto industrial', category: 'ferramentas', situation: 'maintenance', quantity: 1, brand: 'Bosch', model: 'GSB 16 RE', place: 'Almoxarifado central' })
  await request('/payables', { supplierId: supplier.id, classificationId: classification.id, description: 'Compra de chapas de aço para estrutura metálica', documentNumber: 'NF-001', issueDate: todayBahia(), dueDate: todayBahia(), value: '1234567.89', kind: 'normal' })
  const offer = (await request('/offers', { ...offerDraft, service: 'Reforma de conjunto mecânico com troca de rolamentos', company: 'Indústria de Estruturas Metálicas e Manutenção Industrial Teste Ltda.' })).item
  const machine = (await fixture.request('/machines', 'GET', undefined, headers)).data.items[0]
  await request(`/offers/${offer.id}/resources`, { materials: [{ id: 'material-1', name: 'Barra redonda de aço inoxidável AISI 316L polida', detail: 'Ø 2.1/2"', quantity: 1250, unitPrice: 62, icon: '▰' }], laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 240 }, stageResources: { turning: { type: 'machine', id: machine.id } }, urgency: 'normal', serviceLocation: 'internal', description: 'Reforma completa do conjunto' }, 'PUT')

  const context = await browser.newContext({ viewport: { width: 393, height: 659 }, isMobile: true, hasTouch: true, locale: 'pt-BR', timezoneId: 'America/Bahia', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  const measure = async (screen) => {
    for (const [device, [width, height]] of Object.entries(sizes)) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(60)
      const look = () => page.evaluate(() => {
        const list = [], main = document.querySelector('.dashboard-shell > main'), name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${el.textContent.trim().slice(0, 30)}"`
        if (document.documentElement.scrollWidth > innerWidth) list.push(`página com ${document.documentElement.scrollWidth}px`)
        for (const table of main.querySelectorAll('.payable-table, .registry-table, .ticket-table, .labor-services-list table, .material-orders-table table')) {
          const box = table.closest('.payable-table-scroll, .ticket-table-scroll, .labor-services-list, .material-orders-table')
          if (box?.clientWidth && table.scrollWidth > box.clientWidth + 1) list.push(`lista com ${table.scrollWidth}px em ${box.clientWidth}px: ${table.className}`)
        }
        for (const row of main.querySelectorAll('tbody tr, .machine-row, .inventory-row')) {
          if (row.closest('.usage-table')) continue
          const edge = row.getBoundingClientRect().right
          for (const button of row.querySelectorAll('button')) { const box = button.getBoundingClientRect(); if (box.width && (box.right > innerWidth || box.right > edge + 1)) list.push(`botão fora da linha: ${name(button)}`) }
        }
        for (const input of main.querySelectorAll('.payable-search input, .labor-services-search input, .money-input input')) if (parseFloat(getComputedStyle(input).borderTopWidth)) list.push(`moldura dupla na busca: ${name(input.parentElement)}`)
        // A screen that hides what does not fit gives no scroll bar: look for fields, buttons and titles behind its right edge.
        const end = main.getBoundingClientRect().left + main.clientWidth
        // Inside a box that scrolls, or in the titles of a list kept only for screen readers, it is not hidden by mistake.
        const scrolls = (el) => { for (let box = el.parentElement; box && box !== main; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowX) || (box.offsetWidth <= 1 && getComputedStyle(box).position === 'absolute')) return true; return false }
        for (const el of main.querySelectorAll('button, input, select, textarea, h1, h2, h3, strong')) { const box = el.getBoundingClientRect(); if (box.width && box.right > end + 1 && !scrolls(el)) list.push(`cortado na borda: ${name(el)}`) }
        return [...new Set(list)]
      })
      // On a busy computer the layout may still be settling after the change of size: a problem has to be there half a second later.
      let found = await look()
      if (found.length) { await page.waitForTimeout(500); found = await look() }
      problems.push(...found.map((text) => `${device} › ${screen}: ${text}`))
    }
  }
  for (const screen of screens) {
    await page.setViewportSize({ width: 393, height: 659 })
    await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
    await openSidebarItem(page, screen)
    await page.waitForTimeout(350)
    await measure(screen)
  }
  if (offerScreens.length) {
    await page.setViewportSize({ width: 393, height: 659 })
    await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
    await openSidebarItem(page, 'Ofertas e serviços')
    await page.locator('.offer-creating-badge').first().click()
    await page.locator('.offer-material-row--labor').waitFor()
    await measure('Detalhes da oferta')
    await page.setViewportSize({ width: 393, height: 659 })
    await page.locator('.offer-details-actions').getByRole('button', { name: 'Fazer proposta', exact: true }).click()
    await page.locator('.proposal-service-summary').waitFor()
    await measure('Fazer proposta')
  }
  assert.deepEqual(problems, [])
  assert.deepEqual(errors, [])
  console.log(`${screens.length + offerScreens.length} screens fit ${Object.keys(sizes).length} phone and tablet sizes`)
} finally {
  await browser.close()
  await fixture.close()
}
