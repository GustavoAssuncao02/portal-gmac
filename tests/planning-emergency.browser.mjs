import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { ALL_DAY, SLOT_MS, addDays, blockStart, clockTime, dayStart, localDay } from '../server/planningRules.js'

// Planejar OS of an emergency OS (2026-12-19): it is on top of Serviços para planejar, the suggestion passes in front of
// the other OS of each machine, the window shows which ones and where they go, and the arrows of each stage change the
// order. The machines are used at any time here, so the test runs on any day and at any time.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await mkdir('test-results/planning', { recursive: true })
try {
  await fixture.mutateStore((store) => { store.machines = [['torno', 'Torno 01'], ['freza', 'Freza 01']].map(([id, name]) => ({ id, name, sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 })); store.planningWorkHours = ALL_DAY })
  const create = async (service, stageTimes, { urgency = 'normal', deadline = offerDraft.deadline } = {}) => {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, deadline })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', urgency, stages: Object.keys(stageTimes), stageTimes, stageResources: { turning: { type: 'machine', id: 'torno' }, milling: { type: 'machine', id: 'freza' } } })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  // The Torno is busy with A (padlock, as if in use) for the next 2 hours, then B and C, one hour each; the Freza has D
  // right when the emergency arrives. E is a normal OS still to plan, with the nearest deadline.
  const [a, b, c, d, e, urgent] = [await create('Serviço A', { turning: 120 }), await create('Serviço B', { turning: 60 }), await create('Serviço C', { turning: 60 }), await create('Serviço D', { milling: 60 }), await create('Serviço E', { turning: 60 }), await create('Eixo urgente', { turning: 60, milling: 30 }, { urgency: 'emergency' })]
  const base = Math.ceil(Date.now() / SLOT_MS) * SLOT_MS + SLOT_MS, hour = 3600000
  const plan = async (order, stageCode, start, minutes) => { const response = await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: order.code, stageCode, resourceType: 'machine', resourceId: stageCode === 'turning' ? 'torno' : 'freza', start: new Date(start).toISOString(), minutes }); assert.equal(response.status, 201, response.data?.message); return response.data.item }
  const first = await plan(a, 'turning', base, 120)
  await fixture.adminRequest(`/planning/blocks/${first.id}`, 'PUT', { ...first, locked: true })
  await plan(b, 'turning', base + 2 * hour, 60)
  await plan(c, 'turning', base + 3 * hour, 60)
  await plan(d, 'milling', base + 3 * hour, 60)
  const time = (hours) => clockTime(base + hours * hour)

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  const backlog = page.getByRole('region', { name: 'Serviços para planejar' })
  await backlog.locator('tbody tr').nth(1).waitFor()
  const codes = async () => (await backlog.locator('tbody tr td:first-child small b').allInnerTexts())
  assert.deepEqual(await codes(), [urgent.code, e.code])
  // Ordering by a title keeps the emergency on top.
  for (let click = 0; click < 2; click += 1) { await backlog.getByRole('button', { name: 'OS', exact: true }).click(); assert.deepEqual(await codes(), [urgent.code, e.code]) }
  assert.equal(await backlog.locator('.planning-backlog-emergency').count(), 1)
  await backlog.screenshot({ path: 'test-results/planning/emergencia-lista.png' })

  await backlog.locator('tr').filter({ hasText: urgent.code }).getByRole('button', { name: 'Planejar' }).click()
  const modal = page.getByRole('dialog', { name: 'Planejar OS' })
  const turning = modal.getByRole('region', { name: 'Fila da máquina Torno 01 na etapa Tornearia' }), milling = modal.getByRole('region', { name: /^Fila da máquina Freza 01/ })
  const start = modal.getByLabel('Início da etapa Tornearia'), starts = async () => [await start.inputValue(), await modal.getByLabel(/^Início da etapa Fre/).inputValue()]
  const summary = modal.getByRole('region', { name: 'OS emergencial' })

  // Right after A, in front of B and, on the Freza, of D.
  await turning.getByText('Passa na frente de 1 OS').waitFor()
  assert.deepEqual(await starts(), [time(2), time(3)])
  assert.match(await turning.innerText(), new RegExp(`Continua na frente\\s+${a.code}[\\s\\S]*Cadeado[\\s\\S]*Esta etapa[\\s\\S]*Vai para depois\\s+${b.code}`))
  await turning.getByText(`${time(3)}–${time(4)}`).first().waitFor()
  await milling.getByText('Passa na frente de 1 OS').waitFor()
  assert.match(await summary.innerText(), new RegExp(`passa na frente de 2 OS\\. ${b.code} e ${d.code} vão para depois dela`))
  // C goes along: B now ends when C would start.
  await summary.getByText('Com isso, também muda de horário:').waitFor()
  assert.match(await summary.locator('li').innerText(), new RegExp(`${c.code} · TORNEARIA · TORNO 01: ${time(3)}–${time(4)}.* ${time(4)}–${time(5)}`))
  assert.equal(await modal.locator('.planning-warning--clash').count(), 0)
  await modal.getByRole('button', { name: 'Planejar 2 etapas na frente de 2 OS', exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/planning/emergencia-sugestao.png' })
  assert.equal(await modal.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true)

  // The right arrow: after B, in front of C; the Freza follows (the stage before ends later), in front of nothing.
  await turning.getByRole('button', { name: `Deixar depois da ${b.code}` }).click()
  await turning.getByRole('button', { name: `Deixar depois da ${c.code}` }).waitFor()
  assert.deepEqual(await starts(), [time(3), time(4)])
  assert.match(await summary.innerText(), new RegExp(`passa na frente de 1 OS\\. ${c.code} vai para depois dela`))
  // Once more: after C, in front of no OS; the left arrow brings it back, one at a time.
  await turning.getByRole('button', { name: `Deixar depois da ${c.code}` }).click()
  await turning.getByText('Não passa na frente de nenhuma OS').waitFor()
  assert.deepEqual(await starts(), [time(4), time(5)])
  await modal.getByRole('button', { name: 'Planejar 2 etapas', exact: true }).waitFor()
  await page.screenshot({ path: 'test-results/planning/emergencia-depois.png' })
  await turning.getByRole('button', { name: `Passar na frente da ${c.code}` }).click()
  await turning.getByRole('button', { name: `Passar na frente da ${b.code}` }).click()
  await turning.getByRole('button', { name: `Deixar depois da ${b.code}` }).waitFor()
  assert.deepEqual(await starts(), [time(2), time(3)])
  // The arrow of the second stage changes only that stage.
  await milling.getByRole('button', { name: `Deixar depois da ${d.code}` }).click()
  await milling.getByText('Não passa na frente de nenhuma OS').waitFor()
  assert.deepEqual(await starts(), [time(2), time(4)])
  assert.match(await summary.innerText(), new RegExp(`passa na frente de 1 OS\\. ${b.code} vai`))
  // A time chosen by hand on B also passes it; on A (padlock) it is refused as before.
  await start.selectOption(clockTime(base + 2.5 * hour)); await modal.getByLabel('Dia da etapa Tornearia').fill(localDay(base + 2.5 * hour))
  await turning.getByText('Passa na frente de 2 OS').waitFor()
  await start.selectOption(clockTime(base + hour)); await modal.getByLabel('Dia da etapa Tornearia').fill(localDay(base + hour))
  await modal.locator('.planning-warning--clash').getByText('Horário indisponível.').waitFor()
  await modal.getByRole('button', { name: /^Usar o primeiro horário livre/ }).click()
  await turning.getByText('Passa na frente de 1 OS').waitFor()
  assert.equal(await start.inputValue(), time(2))

  // Phone and dark, then the plan is saved as shown.
  await page.setViewportSize({ width: 390, height: 844 })
  await turning.scrollIntoViewIfNeeded()
  assert.equal(await modal.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true, 'nothing is cut on the phone')
  await page.screenshot({ path: 'test-results/planning/emergencia-celular.png' })
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await summary.scrollIntoViewIfNeeded()
  await summary.getByText('Com isso, também muda de horário:').waitFor()
  await page.screenshot({ path: 'test-results/planning/emergencia-escuro.png' })
  await modal.getByRole('button', { name: 'Planejar 2 etapas na frente de 1 OS', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await fixture.planningSweep()
  const saved = (await fixture.adminRequest(`/planning?from=${localDay(base)}&to=${addDays(localDay(base), 1)}`)).data.blocks
  const startOf = (order, stageCode) => clockTime(blockStart(saved.find((item) => item.orderCode === order.code && item.stageCode === stageCode)))
  assert.deepEqual([startOf(a, 'turning'), startOf(urgent, 'turning'), startOf(b, 'turning'), startOf(c, 'turning'), startOf(d, 'milling'), startOf(urgent, 'milling')], [0, 2, 3, 4, 3, 4].map(time))

  // A normal OS goes after everything, as before, without the queue.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await backlog.locator('tr').filter({ hasText: e.code }).getByRole('button', { name: 'Planejar' }).click()
  await page.waitForFunction((expected) => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value === expected, time(5))
  assert.equal(await modal.locator('.planning-queue, .planning-passing').count(), 0)
  assert.ok(dayStart(localDay(base)) <= base)
  await modal.getByRole('button', { name: 'Cancelar' }).click()
  await modal.waitFor({ state: 'detached' })

  // The example of the request: out of the working hours, the Torno is in use by A for 2 more hours and B comes right after.
  // The emergency goes when A ends, in front of B, and the arrow puts it right after B, still out of the hours.
  const worker = (await fixture.adminRequest('/employees', 'POST', { name: 'Ataildo Teste', cpf: '00000000001' })).data.item
  const hourNow = Math.floor((Date.now() - dayStart(localDay(Date.now()))) / 3600000)
  await fixture.mutateStore((store) => { store.planningBlocks = []; store.planningWorkHours = { ...(hourNow < 12 ? { start: 18 * 60, end: 22 * 60 } : { start: 60, end: 5 * 60 }), days: [0, 1, 2, 3, 4, 5, 6] } })
  const until = Math.ceil(Date.now() / SLOT_MS) * SLOT_MS + 2 * hour
  await plan(a, 'turning', until - 3 * hour, 180)
  const started = await fixture.request(`/operations/orders/${a.code}/start`, 'POST', { employeeId: worker.id, machineId: 'torno' }, { Authorization: `Bearer ${fixture.operatorToken}` })
  assert.equal(started.status, 200, started.data?.message)
  await plan(b, 'turning', until, 60)
  await backlog.locator('tr').filter({ hasText: urgent.code }).getByRole('button', { name: 'Planejar' }).click()
  await turning.getByText('Em uso').waitFor()
  assert.match(await turning.innerText(), new RegExp(`Em uso\\s+${a.code}\\s+TORNEARIA\\s+até ${clockTime(until)}[\\s\\S]*Vai para depois\\s+${b.code}`))
  assert.equal(await start.inputValue(), clockTime(until))
  await turning.getByText('Calculando...').waitFor({ state: 'detached' })
  await page.screenshot({ path: 'test-results/planning/emergencia-em-uso.png' })
  await turning.getByRole('button', { name: `Deixar depois da ${b.code}` }).click()
  await turning.getByText('Não passa na frente de nenhuma OS').waitFor()
  assert.equal(await start.inputValue(), clockTime(until + hour))
  await page.screenshot({ path: 'test-results/planning/emergencia-em-uso-depois.png' })
  assert.deepEqual(errors, [])
  console.log('Emergency planning passed: on top of the list, in front of the other OS of each machine, with the arrows of each stage, the consequences shown and saved as shown.')
} finally {
  await browser.close()
  await fixture.close()
}
