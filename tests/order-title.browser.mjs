import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { identifiedOperator } from './operatorEntry.js'
import { addDays, localDay } from '../server/planningRules.js'

// Título da oferta after the acceptance (2026-12-19): changed in Editar OS, for every OS of the offer; on the tablet and in
// Planejamento it comes on top, with the item of the OS a little smaller below it.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const folder = 'test-results/order-title'
await mkdir(folder, { recursive: true })
const errors = []
const plain = (text) => text.replace(/\s+/g, ' ').trim()
let page
try {
  const call = async (...args) => { const result = await fixture.adminRequest(...args); assert.ok(result.status < 300, `${args[0]}: ${JSON.stringify(result.data)}`); return result.data }
  await fixture.mutateStore((store) => {
    store.machines = [['cabine', 'Cabine de pintura'], ['torno', 'Torno 01']].map(([id, name]) => ({ id, name, sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }))
    store.planningHolidayAnswers = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [addDays(localDay(Date.now()), index), { work: true }]))
  })
  const { documentProposal, withItemShares } = await fixture.serverModule('proposalDocuments.js')
  const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['painting'], stageTimes: { painting: 120 }, stageResources: { painting: { type: 'machine', id: 'cabine' } } }
  const deadline = addDays(localDay(Date.now()), 12)
  const accepted = async (fields) => {
    const offer = (await call('/offers', 'POST', { ...offerDraft, quantity: 1, deadline, ...fields })).item
    for (const id of ['main', ...(offer.extraItems || []).map((item) => item.id)]) await call(`/offers/${offer.id}/resources?item=${id}`, 'PUT', plan)
    await fixture.mutateStore((store) => {
      const item = store.offers.find((entry) => entry.id === offer.id)
      item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['painting'] }))
      item.status = 'proposed'
    })
    await call(`/offers/${offer.id}/accept`, 'POST', {})
    return (await call('/operations/orders')).items.filter((order) => order.offerId === offer.id).sort((left, right) => left.code.localeCompare(right.code))
  }
  const [room, bedroom] = await accepted({ title: 'Pintura na Belgo', service: 'Pintura na sala', items: [{ service: 'Pintura no quarto', quantity: 1, quantityUnit: 'un' }] })
  const [old] = await accepted({ service: 'Eixo de transmissão' })
  const order = async (code) => (await call('/operations/orders')).items.find((item) => item.code === code)

  page = await browser.newPage({ viewport: { width: 1440, height: 950 }, timezoneId: 'America/Bahia' })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // Editar OS: the title first, said to be the one of every OS of the offer.
  const edit = async (code) => {
    await openSidebarItem(page, 'Serviços em andamento')
    await page.locator('tr').filter({ hasText: code }).getByRole('button', { name: /^Ver/ }).first().click()
    await page.getByRole('button', { name: 'Editar OS' }).first().click()
    return page.getByRole('dialog').filter({ hasText: 'Data da solicitação' })
  }
  let editing = await edit(room.code)
  const field = () => editing.getByLabel('Título da oferta', { exact: true })
  assert.equal(await field().inputValue(), 'PINTURA NA BELGO')
  await editing.getByText('O mesmo título vale para todas as OS desta oferta.').waitFor()
  await field().fill('')
  await editing.getByRole('button', { name: /^Salvar/ }).click()
  assert.equal(await field().evaluate((input) => input.checkValidity()), false, 'it cannot be left empty')
  await field().fill('Pintura na Belgo de Feira de Santana')
  await page.screenshot({ path: `${folder}/editar-os.png` })
  await editing.getByRole('button', { name: /^Salvar/ }).click()
  await editing.waitFor({ state: 'detached' })
  const title = 'PINTURA NA BELGO DE FEIRA DE SANTANA'
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
  assert.deepEqual([(await order(room.code)).title, (await order(bedroom.code)).title], [title, title])
  await page.getByRole('button', { name: 'Voltar para a tela anterior' }).click()
  // An OS from before the title may get one or go on without it.
  editing = await edit(old.code)
  assert.deepEqual([await field().inputValue(), await editing.getByText('O mesmo título vale').count()], ['', 0])
  await editing.getByRole('button', { name: /^Salvar/ }).click()
  await editing.waitFor({ state: 'detached' })
  assert.equal((await order(old.code)).title, undefined)

  // Planejamento: the list, Planejar OS, the agenda, the window of the block, the queue of the sector and Entregas.
  let day = addDays(localDay(Date.now()), 2)
  while ([0, 5, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) day = addDays(day, 1)
  await openSidebarItem(page, 'Planejamento')
  await page.getByLabel('Data', { exact: true }).fill(day)
  const backlog = page.getByRole('region', { name: 'Serviços para planejar' })
  const cell = (code) => backlog.locator('tr').filter({ hasText: code }).locator('td').first()
  await cell(room.code).waitFor()
  assert.equal(plain(await cell(room.code).innerText()), `${title} PINTURA NA SALA ${room.code} · Teste de fluxo`)
  assert.equal(plain(await cell(old.code).innerText()), `EIXO DE TRANSMISSÃO ${old.code} · Teste de fluxo`)
  await backlog.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/planejamento-lista.png` })
  await backlog.locator('tr').filter({ hasText: room.code }).getByRole('button', { name: 'Planejar' }).click()
  const modal = page.getByRole('dialog', { name: 'Planejar OS' })
  assert.equal(await modal.locator('select').first().locator('option:checked').innerText(), `${room.code} · ${title} · PINTURA NA SALA · Teste de fluxo`)
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  const iso = (time) => new Date(`${day}T${time}:00-03:00`).toISOString(), block = (code, time, minutes) => ({ orderCode: code, stageCode: 'painting', resourceType: 'machine', resourceId: 'cabine', start: iso(time), minutes })
  await call('/planning/blocks/batch', 'POST', { items: [block(room.code, '00:00', 120), block(old.code, '02:30', 120)] })
  await page.reload()
  await openSidebarItem(page, 'Planejamento')
  await page.getByLabel('Data', { exact: true }).fill(day)
  const blocks = page.locator('.planning-block')
  await blocks.nth(1).waitFor()
  assert.deepEqual((await blocks.allInnerTexts()).map(plain), [`${title} ${room.code} · PINTURA 00:00–02:00`, `EIXO DE TRANSMISSÃO ${old.code} · PINTURA 02:30–04:30`])
  // The three lines are whole inside the block, also with the letters of "Grande".
  for (const size of ['', 'large']) {
    await page.evaluate((value) => { if (value) document.documentElement.dataset.fontSize = value; else delete document.documentElement.dataset.fontSize }, size)
    assert.ok(await blocks.first().evaluate((item) => { const box = item.getBoundingClientRect(); return [...item.children].filter((child) => child.tagName !== 'I').every((child) => { const line = child.getBoundingClientRect(); return line.top >= box.top - 0.5 && line.bottom <= box.bottom + 0.5 }) }), `lines inside the block ${size}`)
  }
  await page.evaluate(() => { delete document.documentElement.dataset.fontSize })
  await blocks.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/planejamento-agenda.png` })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ path: `${folder}/planejamento-agenda-dark.png` })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await blocks.first().click()
  const window = page.getByRole('dialog', { name: 'Bloco do planejamento' })
  assert.equal(plain(await window.locator('.planning-order-name').innerText()), `${title} ${room.code} · PINTURA · PINTURA NA SALA`)
  await page.screenshot({ path: `${folder}/planejamento-bloco.png` })
  await window.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByLabel('Data', { exact: true }).fill(deadline)
  await page.getByRole('button', { name: 'Entregas', exact: true }).click()
  await page.locator(`.calendar-day[data-day="${deadline}"] .calendar-day-number`).click()
  const delivery = page.locator('.planning-delivery-list li').filter({ hasText: room.code })
  await delivery.waitFor()
  assert.match(plain(await delivery.innerText()), new RegExp(`^${room.code} · ${title} PINTURA NA SALA `))
  await delivery.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/planejamento-entregas.png` })

  // The tablet of the factory (1004x628) and a phone: the card, the OS, the stages and the information.
  const slot = Math.floor(Date.now() / 900000) * 900000
  await fixture.mutateStore((store) => { const [mine, other] = store.planningBlocks; Object.assign(mine, { start: new Date(slot).toISOString() }); Object.assign(other, { start: new Date(slot + 3 * 3600000).toISOString() }) })
  const usinagem = (await call('/sectors')).items.find((sector) => sector.name === 'Usinagem') || (await call('/sectors', 'POST', { name: 'Usinagem' })).item
  const ana = (await call('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', sectorIds: [usinagem.id] })).item
  const context = await browser.newContext({ viewport: { width: 1004, height: 628 }, timezoneId: 'America/Bahia' })
  await context.addInitScript(({ token, operator }) => { sessionStorage.setItem('gmac-operator-token', token); sessionStorage.setItem(...operator) }, { token: fixture.operatorToken, operator: identifiedOperator({ id: ana.id, name: ana.name, identification: ana.identification }) })
  const tablet = await context.newPage()
  tablet.setDefaultTimeout(10000)
  tablet.on('pageerror', (error) => errors.push(error.message))
  await tablet.goto(fixture.url)
  const card = tablet.locator('.operator-project').filter({ hasText: room.code })
  await card.waitFor()
  assert.equal(await card.locator('.operator-project-top strong').innerText(), title)
  assert.equal(await card.locator('.operator-project-item').innerText(), 'PINTURA NA SALA')
  assert.equal(await tablet.locator('.operator-project').filter({ hasText: old.code }).locator('.operator-project-item').count(), 0)
  const size = (locator) => locator.evaluate((item) => parseFloat(getComputedStyle(item).fontSize))
  const sizes = [await size(card.locator('.operator-project-top strong')), await size(card.locator('.operator-project-item'))]
  assert.ok(sizes[0] > sizes[1] && sizes[1] >= sizes[0] * 0.8, `the item a little smaller: ${sizes}`)
  assert.ok(await card.locator('.operator-project-top strong').evaluate((item) => item.scrollWidth <= item.clientWidth + 1 && getComputedStyle(item).whiteSpace === 'normal'), 'the title is whole')
  const queue = tablet.locator('.operator-plan-item')
  await queue.nth(1).waitFor()
  assert.deepEqual((await queue.locator('> span').allInnerTexts()).map(plain), [`${title} ${room.code} · PINTURA PINTURA NA SALA · Cabine de pintura`, `EIXO DE TRANSMISSÃO ${old.code} · PINTURA Cabine de pintura`])
  await tablet.screenshot({ path: `${folder}/tablet-lista.png`, fullPage: true })
  for (const theme of ['dark', 'black', 'light']) {
    await tablet.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    if (theme !== 'light') await tablet.screenshot({ path: `${folder}/tablet-lista-${theme}.png`, fullPage: true })
  }
  await tablet.getByPlaceholder('Buscar por projeto, cliente ou código...').fill('belgo')
  await tablet.waitForFunction(() => document.querySelectorAll('.operator-project').length === 2)
  await card.click()
  await tablet.locator('.operator-detail-heading').waitFor()
  assert.equal(plain(await tablet.locator('.operator-detail-heading > div').innerText()), `${title} PINTURA NA SALA ${room.code} · Teste de fluxo`)
  await tablet.screenshot({ path: `${folder}/tablet-os.png` })
  await tablet.getByRole('button', { name: 'Selecionar etapa' }).click()
  assert.equal(plain(await tablet.locator('.operator-picker-order').innerText()), `${title} ${room.code} · PINTURA NA SALA`)
  await tablet.screenshot({ path: `${folder}/tablet-etapas.png` })
  await tablet.getByRole('button', { name: '← Voltar para a OS' }).click()
  await tablet.getByRole('button', { name: 'Visualizar informações do projeto' }).click()
  assert.equal(plain(await tablet.locator('.operator-info-header h2').innerText()), title)
  assert.equal(await tablet.locator('.operator-info-header .operator-detail-item').innerText(), 'PINTURA NA SALA')
  await tablet.screenshot({ path: `${folder}/tablet-informacoes.png` })
  await tablet.setViewportSize({ width: 390, height: 844 })
  assert.ok(await tablet.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))

  assert.deepEqual(errors, [])
  console.log('Title of the OS passed: changed in Editar OS for every OS of the offer, required once there is one, and shown above the item in Planejamento (list, window, agenda, block, Entregas) and on the tablet (card, search, OS, stages, information).')
} catch (error) {
  await page?.screenshot({ path: `${folder}/erro.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
