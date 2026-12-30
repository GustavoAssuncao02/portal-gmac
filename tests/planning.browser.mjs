import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { enterOperatorCode } from './operatorEntry.js'
import { SLOT_MS, clockTime, dayStart, localDay } from '../server/planningRules.js'

// Planejamento: the day of each machine, the moment clicked on the ruler, planning from the list (with the clash of a
// machine), moving a block, the week and the month, and the queue of the operator's sector on the tablet.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const tabletContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, hasTouch: true })
const tablet = await tabletContext.newPage()
const errors = []
for (const target of [page, tablet]) target.on('pageerror', (error) => errors.push(error.message))
await mkdir('test-results/planning', { recursive: true })
try {
  const sectors = {}
  for (const name of ['Usinagem', 'Caldeiraria', 'Construção Civil', 'Pintura']) sectors[name] = (await fixture.adminRequest('/sectors', 'POST', { name })).data.item
  await fixture.mutateStore((store) => {
    // The suggestions keep to the working hours; the test, which runs on any day and at any time, uses the whole day.
    store.planningWorkHours = { start: 0, end: 1440, days: [0, 1, 2, 3, 4, 5, 6] }
    store.machines = [
      { id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 },
      { id: 'fresa', name: 'Fresa 02', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 90, maintenance: { since: new Date().toISOString(), reason: 'Troca de correia', startedBy: 'Gustavo' } },
      { id: 'plasma', name: 'Plasma 01', sectors: ['Caldeiraria'], sector: 'Caldeiraria', hourlyRate: 95 },
    ]
  })
  const ana = (await fixture.adminRequest('/employees', 'POST', { name: 'Ana Teste', cpf: '00000000001', sectorIds: [sectors.Usinagem.id] })).data.item
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo planejado', quantity: 10 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning', 'plasma-cut'], stageTimes: { turning: 240, 'plasma-cut': 90 }, stageResources: { turning: { type: 'machine', id: 'torno' } } })
  await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offerDraft.deadline } })
  const order = (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  // Two hours of the Torno from the current quarter: nobody started it, so it is late.
  const slot = Math.floor(Date.now() / SLOT_MS) * SLOT_MS, today = localDay(slot)
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: new Date(slot).toISOString(), minutes: 120 })).status, 201)

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  await page.getByRole('heading', { name: 'Planejamento', exact: true }).waitFor()
  const agenda = page.getByRole('region', { name: 'Agenda por máquina' })
  const torno = agenda.getByLabel('Agenda de Torno 01')
  const block = torno.locator('.planning-block').first()
  await block.waitFor()
  assert.match(await block.innerText(), new RegExp(`${order.code} · Tornearia`, 'i'))
  assert.match(await block.getAttribute('class'), /planning-block--late/)
  assert.match(await agenda.locator('.planning-label').filter({ hasText: 'Fresa 02' }).innerText(), /Em manutenção/)
  assert.match(await page.locator('.planning-indicators').innerText(), /1 atrasado/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow: the day scrolls inside the agenda')

  // The moment now, then one chosen on the clock: busy, idle (with the free time) and in maintenance.
  const snapshot = page.getByRole('region', { name: /Agora|às/ })
  assert.match(await snapshot.innerText(), /Ocupadas \(1 de 3\)[\s\S]*Torno 01[\s\S]*Ociosas \(1 de 3\)[\s\S]*Plasma 01[\s\S]*Em manutenção \(1 de 3\)[\s\S]*Troca de correia/i)
  assert.match(await snapshot.innerText(), /Real: parada/, 'up to now it tells what really happened')
  const later = clockTime(slot + 3 * 3600000)
  if (localDay(slot + 3 * 3600000) === today) {
    await page.locator('#planning-snapshot-time').selectOption(later)
    await page.getByRole('heading', { name: `Previsão às ${later}` }).waitFor()
    assert.match(await page.locator('.planning-snapshot').innerText(), /Ociosas \(2 de 3\)/)
  }
  await page.screenshot({ path: 'test-results/planning/dia.png', fullPage: true })

  // Planning from the list: one row per OS with its stages; Planejar OS brings all of them, each with its machine.
  const backlog = page.getByRole('region', { name: 'Serviços para planejar' })
  const row = backlog.locator('tr').filter({ hasText: order.code })
  assert.match(await row.innerText(), /Tornearia · Torno 01[\s\S]*2h a planejar[\s\S]*Corte a plasma · Sem máquina definida[\s\S]*1h30 a planejar/i, 'two of the four hours of turning are still to plan')
  await row.getByRole('button', { name: 'Planejar' }).click()
  const modal = page.getByRole('dialog', { name: 'Planejar OS' })
  const stages = modal.locator('.planning-stage-row')
  await modal.getByLabel('Início da etapa Tornearia').waitFor()
  // The Tornearia stays on the Torno (no choice) and starts right after the block already planned on it. That block is
  // late (nobody started it): it holds the Torno from now for its 2 hours, so the next free time is the quarter after.
  const heldUntil = slot + 2 * 3600000 + SLOT_MS
  assert.match(await stages.nth(0).innerText(), /Tornearia[\s\S]*Torno 01[\s\S]*falta planejar 2h/i)
  assert.equal(await modal.getByLabel('Máquina ou serviço da etapa Tornearia').count(), 0, 'the machine of a planned stage is not chosen again')
  assert.equal(await modal.getByLabel('Início da etapa Tornearia').inputValue(), clockTime(heldUntil))
  // The strip shows the day of the suggested start: late at night that is already tomorrow, where the block shows from 00:00.
  const stripFrom = localDay(heldUntil) === localDay(slot) ? clockTime(slot) : '00:00'
  assert.match(await stages.nth(0).locator('.planning-strip-wrap').innerText(), new RegExp(`Torno 01 em .*: ocupada ${stripFrom}`))
  // While the modal is open the agenda is read again: a block planned meanwhile on that time pushes the suggestion of a
  // stage not changed by hand, and taking it out brings it back (2026-11-28).
  const startIs = (time) => page.waitForFunction((value) => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value === value, time, { timeout: 45000 })
  const meanwhile = (await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: new Date(heldUntil).toISOString(), minutes: 60 })).data.item
  await startIs(clockTime(heldUntil + 3600000))
  assert.equal((await fixture.adminRequest(`/planning/blocks/${meanwhile.id}`, 'DELETE')).status, 204)
  await startIs(clockTime(heldUntil))
  // The Corte a plasma has no machine in this older OS: it is chosen here, and on the same Torno it follows the Tornearia.
  await modal.getByLabel('Máquina ou serviço da etapa Corte a plasma').selectOption('machine:torno')
  assert.equal(await modal.getByLabel('Início da etapa Corte a plasma').inputValue(), clockTime(heldUntil + 2 * 3600000))
  await modal.getByLabel('Planejar a etapa Tornearia').uncheck()
  assert.equal(await modal.getByLabel('Início da etapa Corte a plasma').inputValue(), clockTime(heldUntil), 'without the Tornearia it takes the first free time of the Torno')
  // Put over the late block of the Torno, the clash shows at once and the server refuses it too.
  await modal.getByLabel('Dia da etapa Corte a plasma').fill(today)
  await modal.getByLabel('Início da etapa Corte a plasma').selectOption(clockTime(slot))
  await stages.nth(1).getByText(/Horário indisponível\. A máquina Torno 01 estava reservada para a .*, mas ninguém começou\. Contando o que falta, ela só fica livre às/).waitFor()
  assert.equal(await stages.nth(1).locator('.planning-strip-new--clash').count(), 1)
  assert.match(await stages.nth(1).locator('.planning-strip').getAttribute('aria-label'), /em atraso/)
  await page.screenshot({ path: 'test-results/planning/planejar.png' })
  await modal.getByRole('button', { name: 'Planejar etapa', exact: true }).click()
  await modal.getByRole('alert').getByText(/Horário indisponível para a etapa Corte a plasma da .* A máquina Torno 01 estava reservada .* Primeiro horário livre da máquina Torno 01 para essa etapa/).waitFor()
  // The blue bar moves with the arrow keys (15 minutes): onto a time the Torno is busy, it jumps to the next free time.
  await stages.nth(1).getByRole('button', { name: /Horário da etapa Corte a plasma/ }).press('ArrowRight')
  assert.equal(await modal.getByLabel('Início da etapa Corte a plasma').inputValue(), clockTime(heldUntil))
  assert.equal(await modal.getByLabel('Dia da etapa Corte a plasma').inputValue(), localDay(heldUntil))
  assert.equal(await stages.nth(1).locator('.planning-strip-new--clash').count(), 0)
  await modal.getByLabel('Dia da etapa Corte a plasma').fill(today)
  await modal.getByLabel('Início da etapa Corte a plasma').selectOption(clockTime(slot))
  await modal.getByLabel('Máquina ou serviço da etapa Corte a plasma').selectOption('machine:plasma')
  assert.equal(await stages.nth(1).locator('.planning-strip-new--clash').count(), 0)
  // Dragged with the mouse, it follows in 15-minute steps within the day; on a free machine it stays where dropped.
  if (localDay(slot + 2 * 3600000) === today) {
    const width = (await stages.nth(1).locator('.planning-strip').boundingBox()).width
    const dragBar = async (minutes) => {
      const box = await stages.nth(1).locator('.planning-strip-drag').boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + width * minutes / 1440, box.y + box.height / 2, { steps: 6 })
      await page.mouse.up()
    }
    await dragBar(60)
    assert.equal(await modal.getByLabel('Início da etapa Corte a plasma').inputValue(), clockTime(slot + 3600000))
    await dragBar(-60)
    assert.equal(await modal.getByLabel('Início da etapa Corte a plasma').inputValue(), clockTime(slot))
  }
  await modal.getByRole('button', { name: 'Planejar etapa', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await agenda.getByLabel('Agenda de Plasma 01').locator('.planning-block').filter({ hasText: 'Corte a plasma' }).waitFor()
  assert.doesNotMatch(await backlog.locator('tr').filter({ hasText: order.code }).innerText(), /Corte a plasma/i, 'only the Tornearia is left to plan')

  // Late in the evening one hour later is already tomorrow, out of the agenda of today: the drag is checked only when the
  // block still ends today.
  const dragged = localDay(slot + 3 * 3600000) === today
  if (dragged) {
    // Dragging the Torno block one hour later: it stays there at once, while the server has not answered yet, and the
    // server keeps it.
    const dragBy = async (pixels) => {
      const box = await torno.locator('.planning-block').first().boundingBox()
      await page.mouse.move(box.x + 20, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 })
      await page.mouse.move(box.x + 20 + pixels, box.y + box.height / 2, { steps: 4 })
      await page.mouse.up()
    }
    const blockTime = (start) => page.waitForFunction((value) => document.querySelector('[aria-label="Agenda de Torno 01"] .planning-block span')?.textContent.startsWith(value), start)
    const blockRoute = '**/api/planning/blocks/*'
    let release
    const answer = new Promise((resolve) => { release = resolve })
    await page.route(blockRoute, async (route) => { await answer; await route.continue() })
    await dragBy(88)
    await blockTime(clockTime(slot + 3600000))
    const saved = page.waitForResponse((response) => response.url().includes('/api/planning/blocks/') && response.request().method() === 'PUT')
    release()
    assert.equal((await saved).status(), 200)
    await page.unroute(blockRoute)
    const moved = (await fixture.adminRequest(`/planning?from=${today}`)).data.blocks.find((item) => item.resourceId === 'torno')
    assert.equal(moved.start, new Date(slot + 3600000).toISOString())
    // Refused by the server, the block goes back to where it was and the reason shows.
    await page.route(blockRoute, (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'Recusado pelo servidor de teste.' }) }))
    await dragBy(88)
    await page.getByRole('alert').getByText('Recusado pelo servidor de teste.').waitFor()
    await blockTime(clockTime(slot + 3600000))
    await page.unroute(blockRoute)
    // Over another block of the same machine, the clash is told at once and nothing goes to the server.
    if (localDay(slot + 4 * 3600000) === today) {
      const other = (await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: order.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: new Date(slot + 3 * 3600000).toISOString(), minutes: 60 })).data.item
      await torno.locator('.planning-block').nth(1).waitFor()
      let sent = 0
      const count = (request) => { if (request.url().includes('/api/planning/blocks/') && request.method() === 'PUT') sent += 1 }
      page.on('request', count)
      await dragBy(88)
      await page.getByRole('alert').getByText(new RegExp(`A máquina Torno 01 está reservada para a ${order.code} \\(etapa Tornearia\\) das ${clockTime(slot + 3 * 3600000)}`)).waitFor()
      await blockTime(clockTime(slot + 3600000))
      page.off('request', count)
      assert.equal(sent, 0, 'a clash seen on the screen does not reach the server')
      assert.equal((await fixture.adminRequest(`/planning/blocks/${other.id}`, 'DELETE')).status, 204)
      await torno.locator('.planning-block').nth(1).waitFor({ state: 'detached' })
    }
  }

  // A click on the block opens it.
  await torno.locator('.planning-block').first().click()
  // Ver OS: the block gives way to a large window with the whole OS; Voltar ao bloco returns to the block.
  const blockDialog = page.getByRole('dialog', { name: 'Bloco do planejamento' })
  const narrow = (await blockDialog.boundingBox()).width
  await blockDialog.getByRole('button', { name: 'Ver OS', exact: true }).click()
  const orderDialog = page.getByRole('dialog', { name: `Ordem de serviço ${order.code}`, exact: true })
  await orderDialog.locator('.os-detail').getByText('Proposta aceita', { exact: true }).waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 1, 'the OS takes the place of the block window')
  assert.ok((await orderDialog.boundingBox()).width > narrow + 300, 'the window grows to show the OS')
  await page.screenshot({ path: 'test-results/planning/ver-os.png' })
  await orderDialog.getByRole('button', { name: 'Voltar ao bloco', exact: true }).click()
  await blockDialog.getByRole('button', { name: 'Cancelar' }).click()

  // Week and month.
  await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Semana' }).click()
  await page.getByRole('heading', { name: 'Semana por máquina' }).waitFor()
  // The block runs two hours, from one hour from now when it was moved (from now if not): late in the evening part of it
  // falls on the next day.
  const blockStart = slot + (dragged ? 3600000 : 0)
  const todayMinutes = Math.max(0, Math.min(blockStart + 2 * 3600000, dayStart(today) + 86400000) - blockStart) / 60000
  const weekText = `${Math.floor(todayMinutes / 60) ? `${Math.floor(todayMinutes / 60)}h${todayMinutes % 60 ? String(todayMinutes % 60).padStart(2, '0') : ''}` : `${todayMinutes}min`} · ${Math.round(todayMinutes / 1440 * 100)}%`
  if (todayMinutes) assert.match(await page.locator('.planning-week tbody tr').filter({ hasText: 'Torno 01' }).innerText(), new RegExp(weekText))
  await page.screenshot({ path: 'test-results/planning/semana.png', fullPage: true })
  await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Mês' }).click()
  await page.getByRole('heading', { name: 'Calendário do mês' }).waitFor()
  const day = page.locator('.planning-day--today')
  assert.deepEqual(await day.locator('.planning-day-sector em').allTextContents(), ['Caldeiraria', 'Construção Civil', 'Pintura', 'Usinagem'], 'every sector has its line, also with more than three')
  assert.ok(await day.evaluate((element) => element.scrollHeight <= element.clientHeight + 1), 'the day grows with its sectors')
  for (const name of ['Usinagem', 'Caldeiraria', 'atraso']) assert.match(await day.innerText(), new RegExp(name))
  await page.screenshot({ path: 'test-results/planning/mes.png', fullPage: true })
  await day.click()
  await page.getByRole('heading', { name: 'Agenda por máquina' }).waitFor()

  // Dark modes and the phone width.
  for (const tone of ['dark', 'black']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = 'dark'; if (value === 'black') document.documentElement.dataset.tone = 'black' }, tone)
    await page.screenshot({ path: `test-results/planning/dia-${tone}.png`, fullPage: true })
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.tone })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: no page overflow')
  await page.screenshot({ path: 'test-results/planning/celular.png', fullPage: true })

  // The tablet: Ana (Usinagem) sees the Torno block first; a tap opens the OS with the stage and the machine chosen.
  await tabletContext.addInitScript((token) => sessionStorage.setItem('gmac-operator-token', token), fixture.operatorToken)
  await tablet.goto(fixture.url)
  await enterOperatorCode(tablet, ana.accessCode)
  const plan = tablet.getByRole('region', { name: /Planejado para você/ })
  await plan.getByText(`${order.code} · Tornearia`).waitFor()
  assert.match(await plan.innerText(), /Usinagem/)
  assert.doesNotMatch(await plan.innerText(), /Corte a plasma/i, 'the Plasma is Caldeiraria')
  await tablet.screenshot({ path: 'test-results/planning/tablet.png' })
  await plan.getByRole('button', { name: new RegExp(`${order.code} · Tornearia`, 'i') }).click()
  await tablet.locator('.operator-steps').getByText('Máquina: Torno 01').waitFor()
  assert.match(await tablet.locator('.operator-step--resource').innerText(), /Tornearia/i)
  assert.deepEqual(errors, [])
  console.log('Planning passed: day agenda with live status and maintenance, snapshot of a moment, planning from the list with the machine clash, drag to move, week, month, dark modes, phone, and the sector queue on the tablet.')
} catch (error) {
  await page.screenshot({ path: 'test-results/planning/falha.png', fullPage: true }).catch(() => {})
  await tablet.screenshot({ path: 'test-results/planning/falha-tablet.png' }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
