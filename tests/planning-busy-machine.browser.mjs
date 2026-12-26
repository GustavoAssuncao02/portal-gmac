import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { DAY_MS, SLOT_MS, clockTime, localDay } from '../server/planningRules.js'

// Planejar OS with a machine in use (2026-11-28): an OS was started on the Torno a month ago and nobody stopped it, so
// the Torno is in use now, until what is left of it is done. Its block is older than what the screen reads around the
// day, and still the suggestion of another OS on the Torno comes after that time, the bar shows the Torno busy, and a
// time forced on it tells why in plain words; the suggestion is accepted by the server.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await mkdir('test-results/planning', { recursive: true })
try {
  // The suggestions keep to the working hours; the test, which runs on any day and at any time, uses the whole day.
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }]; store.planningWorkHours = { start: 0, end: 1440, days: [0, 1, 2, 3, 4, 5, 6] } })
  const worker = (await fixture.adminRequest('/employees', 'POST', { name: 'Ataildo Teste', cpf: '00000000001' })).data.item
  const order = async (service, stageTimes) => {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, quantity: 10 })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: Object.keys(stageTimes), stageTimes, stageResources: { turning: { type: 'machine', id: 'torno' } } })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline: offerDraft.deadline } })
    return (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  // The old OS: 4 hours of Tornearia planned a month ago and started only now (late, in use).
  const old = await order('Bucha antiga', { turning: 240 })
  const monthAgo = Math.floor((Date.now() - 30 * DAY_MS) / SLOT_MS) * SLOT_MS
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: old.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: new Date(monthAgo).toISOString(), minutes: 240 })).status, 201)
  const started = await fixture.request(`/operations/orders/${old.code}/start`, 'POST', { employeeId: worker.id, machineId: 'torno' }, { Authorization: `Bearer ${fixture.operatorToken}` })
  assert.equal(started.status, 200, started.data?.message)
  // The new OS to plan: 3h20 of Tornearia on the Torno.
  const next = await order('Chaveta nova', { turning: 200 })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  const backlog = page.getByRole('region', { name: 'Serviços para planejar' })
  await backlog.locator('tr').filter({ hasText: next.code }).getByRole('button', { name: 'Planejar' }).click()
  const modal = page.getByRole('dialog', { name: 'Planejar OS' })
  const turning = modal.locator('.planning-stage-row').first()
  const startField = modal.getByLabel('Início da etapa Tornearia')
  await startField.waitFor()

  // The Torno is in use until now plus the 4 hours left (nothing made yet), up to the next quarter: the suggestion is then.
  const freeAt = () => Math.ceil((Date.now() + 240 * 60000) / SLOT_MS) * SLOT_MS
  const before = freeAt()
  await page.waitForFunction(() => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value !== '00:00')
  const suggested = await startField.inputValue(), day = await modal.getByLabel('Dia da etapa Tornearia').inputValue()
  const expected = [before, freeAt()]
  assert.ok(expected.some((time) => clockTime(time) === suggested && localDay(time) === day), `suggested ${day} ${suggested}, the Torno is free at ${clockTime(before)}`)
  if (day === localDay(Date.now())) assert.match(await turning.locator('.planning-strip-wrap').innerText(), new RegExp(`Torno 01 em .*: ocupada 00:00–${suggested} \\(${old.code}, em uso por Ataildo Teste\\)`))
  assert.equal(await turning.locator('.planning-strip-new--clash').count(), 0, 'the suggested time is free')

  // A time forced while the Torno is in use: the reason under the stage, in plain words.
  await modal.getByLabel('Dia da etapa Tornearia').fill(localDay(Date.now()))
  await startField.selectOption(clockTime(Math.ceil(Date.now() / SLOT_MS) * SLOT_MS))
  await turning.getByText(new RegExp(`Horário indisponível\\. A máquina Torno 01 está em uso pela ${old.code} \\(etapa Tornearia\\): Ataildo Teste está trabalhando nela desde ${localDay(Date.now()).split('-').reverse().slice(0, 2).join('/')} às \\d\\d:\\d\\d, com 0 de 10 peças prontas\\. Pelo que falta, ela só fica livre às ${suggested}`)).waitFor()
  await page.screenshot({ path: 'test-results/planning/maquina-em-uso.png' })
  // One click goes to the first free time again.
  // The free time moves on with the clock: crossing a quarter during the test, it is the next one.
  const free = () => [suggested, clockTime(freeAt())]
  const freeText = () => `(?:${free().join('|')})`
  await turning.getByRole('button', { name: new RegExp(`^Usar o primeiro horário livre \\(${freeText()}(?: de \\d\\d/\\d\\d)?\\)$`) }).click()
  assert.ok(free().includes(await startField.inputValue()))
  assert.equal(await turning.locator('.planning-warning--clash').count(), 0)
  await modal.getByRole('button', { name: 'Cancelar' }).click()
  await modal.waitFor({ state: 'detached' })

  // The day of the agenda shows the Torno held from now until it is free; a click on the Torno row at a time it is in
  // use opens Planejar OS already on the first free time, and the server takes it.
  const tornoRow = page.getByRole('region', { name: 'Agenda por máquina' }).getByLabel('Agenda de Torno 01')
  if (localDay(before) === localDay(Date.now())) assert.match(await tornoRow.locator('.planning-held').innerText(), new RegExp(`Em uso · ${old.code} · livre às ${freeText()}`))
  // The panel of the moment says the same: the Torno is busy (in use) and when it is free.
  if (localDay(before) === localDay(Date.now())) assert.match(await page.locator('.planning-snapshot').innerText(), new RegExp(`Ocupadas \\(1 de 1\\)[\\s\\S]*TORNO 01[\\s\\S]*${old.code} · Tornearia · em uso, livre às ${freeText()}`))
  // And who is on it: "Agora" said "Real: parada" for a machine in use (2026-12-24).
  assert.match(await page.locator('.planning-snapshot').innerText(), new RegExp(`Real: Ataildo Teste · ${old.code}`))
  assert.doesNotMatch(await page.locator('.planning-snapshot').innerText(), /Real: parada/)
  await page.screenshot({ path: 'test-results/planning/agenda-em-uso.png' })
  // The band opens the stage that holds the Torno (to move it, or see who is on it).
  await tornoRow.locator('.planning-held').click()
  const opened = page.getByRole('dialog').filter({ hasText: old.code })
  await opened.waitFor()
  await opened.getByRole('button', { name: 'Fechar janela' }).click()
  await opened.waitFor({ state: 'detached' })
  // A click on the Torno row a little before now (it is held there too): the first free time is suggested.
  const band = await tornoRow.locator('.planning-held').boundingBox(), row = await tornoRow.boundingBox()
  await tornoRow.click({ position: { x: band.x - row.x - 20, y: band.y - row.y + band.height / 2 } })
  await startField.waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value !== '00:00')
  assert.ok(free().includes(await startField.inputValue()), 'picked at a time the Torno is in use: the first free time')
  assert.equal(await turning.locator('.planning-warning--clash').count(), 0)
  await modal.getByRole('button', { name: 'Cancelar' }).click()
  await modal.waitFor({ state: 'detached' })

  // A window whose agenda missed what holds the Torno (it changed while the window was open, or the server was being
  // restarted): it shows the Torno free and suggests a busy time. Accepting the suggestion still works: the server puts
  // the stage at the first free time, and the screen says where it went.
  const plan = (url) => url.pathname === '/api/planning'
  const stale = async (route) => {
    const response = await route.fetch(), body = await response.json()
    await route.fulfill({ response, json: { ...body, blocks: body.blocks.filter((item) => item.orderCode !== old.code), holding: [] } })
  }
  await page.route(plan, stale)
  await backlog.locator('tr').filter({ hasText: next.code }).getByRole('button', { name: 'Planejar' }).click()
  await startField.waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value !== '00:00')
  assert.notEqual(await startField.inputValue(), suggested, 'the window without the hold suggests a busy time')
  await modal.getByRole('button', { name: 'Planejar etapa', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await page.unroute(plan, stale)
  const saved = page.getByRole('status').filter({ hasText: `${next.code} planejada` })
  assert.match(await saved.innerText(), new RegExp(`A agenda mudou enquanto a janela estava aberta, então o sistema pôs no primeiro horário livre: Tornearia às ${[before, freeAt()].map(clockTime).join('|')}`))
  assert.equal(await backlog.locator('tr').filter({ hasText: next.code }).count(), 0, 'the Tornearia is planned')
  await page.screenshot({ path: 'test-results/planning/sugestao-aceita.png' })
  assert.deepEqual(errors, [])
  console.log('Planning with a machine in use passed: the suggestion comes after the time the Torno is in use, the agenda and the bar show it, a forced time tells why, and a suggestion accepted from a stale window goes to the first free time.')
} finally {
  await browser.close()
  await fixture.close()
}
