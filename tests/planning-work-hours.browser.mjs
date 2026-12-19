import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { addDays, localDay } from '../server/planningRules.js'
import { holidaysBetween } from '../server/holidays.js'

// Planejar OS keeps its suggestions in the working hours of the factory (2026-11-28): the Expediente of
// Produtividade, with the Friday until 16:30. On a Friday with the Torno busy until 15:30, the 3h20 of Tornearia of another OS are suggested 1 hour until
// 16:30 and the rest on Monday from 07:30, and saved that way. A time set by hand out of the hours is not refused.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
await mkdir('test-results/planning', { recursive: true })
const at = (day, time) => new Date(Date.parse(`${day}T${time}:00-03:00`)).toISOString()
const dayMonth = (day) => day.split('-').reverse().slice(0, 2).join('/')
try {
  await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01', sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }] })
  // A Friday at least a week from now with the Monday after it, neither a holiday (the window asks whether the factory works
  // on one). The deadline comes after both.
  let friday = addDays(localDay(Date.now()), 7)
  while (new Date(`${friday}T12:00:00Z`).getUTCDay() !== 5 || holidaysBetween({}, friday, addDays(friday, 3)).length) friday = addDays(friday, 1)
  const monday = addDays(friday, 3), deadline = addDays(monday, 7)
  const order = async (service, stageTimes) => {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, quantity: 10, deadline })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: Object.keys(stageTimes), stageTimes, stageResources: { turning: { type: 'machine', id: 'torno' } } })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item
  }
  // The Torno is busy on that Friday from 07:30 to 15:30 with another OS.
  const busy = await order('Eixo longo', { turning: 480 })
  assert.equal((await fixture.adminRequest('/planning/blocks', 'POST', { orderCode: busy.code, stageCode: 'turning', resourceType: 'machine', resourceId: 'torno', start: at(friday, '07:30'), minutes: 480 })).status, 201)
  const next = await order('Chaveta nova', { turning: 200 })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  await page.getByLabel('Data', { exact: true }).fill(friday)
  const backlog = page.getByRole('region', { name: 'Serviços para planejar' })
  await backlog.locator('tr').filter({ hasText: next.code }).getByRole('button', { name: 'Planejar' }).click()
  const modal = page.getByRole('dialog', { name: 'Planejar OS' })
  const turning = modal.locator('.planning-stage-row').first()
  const startField = modal.getByLabel('Início da etapa Tornearia')
  await startField.waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="Início da etapa Tornearia"]')?.value !== '00:00')

  // The suggestion: Friday from 15:30 (when the Torno is free) until 16:30, then Monday from 07:30 for the 2h20 left.
  assert.equal(await modal.getByLabel('Dia da etapa Tornearia').inputValue(), friday)
  assert.equal(await startField.inputValue(), '15:30')
  assert.match(await modal.innerText(), /As sugestões seguem o expediente definido em Produtividade \(segunda a quinta, das 07:30 às 12:00 e das 13:00 às 17:30; sexta, das 07:30 às 12:00 e das 13:00 às 16:30\)/)
  const summary = turning.locator('.planning-form-summary')
  assert.equal(await summary.innerText(), `Das 15:30 às 16:30 de ${dayMonth(friday)}, das 07:30 às 09:50 de ${dayMonth(monday)} · 3h20 · dividida no horário de trabalho`)
  assert.equal(await turning.locator('.planning-warning--clash').count(), 0)
  await page.screenshot({ path: 'test-results/planning/horario-de-trabalho.png' })

  // By hand, any time: 18:00 is one block until 21:20, with no warning.
  await startField.selectOption('18:00')
  assert.equal(await summary.innerText(), `Das 18:00 de ${dayMonth(friday)} às 21:20 de ${dayMonth(friday)} · 3h20`)
  assert.equal(await turning.locator('.planning-warning--clash').count(), 0)
  // By hand before the lunch, it stops for it: 10:00 to 12:00 and 13:00 to 14:20 (the torno is busy then: a warning).
  await startField.selectOption('10:00')
  assert.equal(await summary.innerText(), `Das 10:00 às 12:00 e das 13:00 às 14:20 de ${dayMonth(friday)} · 3h20 · com a pausa do almoço`)
  assert.equal(await turning.locator('.planning-warning--clash').count(), 1)
  // Back to the suggestion, and saved as suggested: two blocks.
  await modal.getByRole('button', { name: 'Encadear novamente' }).click()
  assert.equal(await startField.inputValue(), '15:30')
  await modal.getByRole('button', { name: 'Planejar etapa', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('status').filter({ hasText: 'A agenda mudou' }).count(), 0, 'saved as shown')
  const saved = (await fixture.adminRequest(`/planning?from=${friday}&to=${monday}`)).data.blocks.filter((item) => item.orderCode === next.code)
  assert.deepEqual(saved.map((item) => [item.start, item.minutes]), [[at(friday, '15:30'), 60], [at(monday, '07:30'), 140]])
  assert.deepEqual(errors, [])
  console.log('Planning in the working hours passed: on a Friday at 15:30 the 3h20 of Tornearia go 1 hour until 16:30 and the rest on Monday from 07:30, a time by hand is free, and the suggestion is saved as two blocks.')
} finally {
  await browser.close()
  await fixture.close()
}
