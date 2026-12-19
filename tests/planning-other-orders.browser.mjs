import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { addDays, blockStart, clockTime, localDay } from '../server/planningRules.js'

// Planejar OS (2026-12-19): a stage goes until the lunch and on after it, and the stages of the other OS on the same machine
// are moved in the same window (dragged, with the arrows, or by day and time), with what follows them shown before saving.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
page.setDefaultTimeout(10000)
const errors = [], folder = 'test-results/planning-other-orders'
page.on('pageerror', (error) => errors.push(error.message))
await mkdir(folder, { recursive: true })
const dayMonth = (day) => day.split('-').reverse().slice(0, 2).join('/')
const plain = (text) => text.replace(/\s+/g, ' ').trim()
try {
  let monday = addDays(localDay(Date.now()), 7)
  while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1)
  const tuesday = addDays(monday, 1), at = (time, day = monday) => new Date(`${day}T${time}:00-03:00`).toISOString()
  await fixture.mutateStore((store) => {
    store.machines = [['torno', 'Torno Convencional 2'], ['freza', 'Freza 01']].map(([id, name]) => ({ id, name, sectors: ['Usinagem'], sector: 'Usinagem', hourlyRate: 80 }))
    store.planningHolidayAnswers = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [addDays(monday, index), { work: true }]))
  })
  const torno = { type: 'machine', id: 'torno' }, freza = { type: 'machine', id: 'freza' }
  const order = async (service, stageTimes, stageResources, deadline = addDays(monday, 14)) => {
    const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, quantity: 1, deadline })).data.item
    await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', strictProcess: true, stages: Object.keys(stageTimes), stageTimes, stageResources })
    await fixture.adminRequest(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', serviceValue: 100, deadline } })
    return (await fixture.adminRequest(`/offers/${offer.id}/accept`, 'POST')).data.item.code
  }
  const other = await order('Bucha da prensa', { turning: 60, milling: 60 }, { turning: torno, milling: freza }, monday), mine = await order('Rolo novo', { turning: 300, milling: 300 }, { turning: torno, milling: torno })
  const put = await fixture.adminRequest('/planning/blocks/batch', 'POST', { items: [['turning', torno, '13:30'], ['milling', freza, '14:30']].map(([stageCode, resource, time]) => ({ orderCode: other, stageCode, resourceType: 'machine', resourceId: resource.id, start: at(time), minutes: 60 })) })
  assert.equal(put.status, 201, put.data?.message)

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  await page.getByLabel('Data', { exact: true }).fill(monday)
  const modal = page.getByRole('dialog', { name: 'Planejar OS' }), rows = modal.locator('.planning-stage-row'), summary = (index) => rows.nth(index).locator('.planning-form-summary')
  const open = async () => { await page.getByRole('region', { name: 'Serviços para planejar' }).locator('tr').filter({ hasText: mine }).getByRole('button', { name: 'Planejar' }).click(); await summary(1).waitFor() }
  const reads = async (index, text) => { const until = Date.now() + 8000; let seen; do { seen = plain(await summary(index).innerText()); if (seen === text) return; await page.waitForTimeout(60) } while (Date.now() < until); assert.equal(seen, text) }
  await open()

  // 5 hours: until the lunch and half an hour after it, up to the other OS; the next 5 hours go after that one.
  const first = `Das 07:30 às 12:00 e das 13:00 às 13:30 de ${dayMonth(monday)} · 5h · com a pausa do almoço`
  await reads(0, first)
  await reads(1, `Das 14:30 às 17:30 de ${dayMonth(monday)}, das 07:30 às 09:30 de ${dayMonth(tuesday)} · 5h · dividida no horário de trabalho`)
  const grip = (index) => rows.nth(index).getByRole('button', { name: new RegExp(`^${other}, etapa Tornearia`) })
  await page.screenshot({ path: `${folder}/1-antes.png` })

  // Dragged three hours to the right on the bar of stage 2: the stage of this OS takes the place left, until the other one.
  async function drag(index, minutes, shot = '') {
    const target = grip(index)
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox(), width = (await rows.nth(index).locator('.planning-strip').boundingBox()).width
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + width * minutes / 1440, box.y + box.height / 2, { steps: 8 })
    if (shot) await page.screenshot({ path: `${folder}/${shot}.png` })
    await page.mouse.up()
  }
  await drag(1, 180, '2-arrastando')
  const line = modal.getByRole('group', { name: `Horário da ${other}, etapa Tornearia` })
  assert.match(plain(await line.innerText()), new RegExp(`BUCHA DA PRENSA ${other} · TORNEARIA 13:30–14:30 16:30–17:30`))
  await reads(0, first)
  await reads(1, `Das 13:30 às 16:30 de ${dayMonth(monday)}, das 07:30 às 09:30 de ${dayMonth(tuesday)} · 5h · dividida no horário de trabalho`)
  // Set by its time: from 17:30 on, it leaves the whole afternoon free.
  await line.getByLabel(`Início da ${other}, etapa Tornearia`).selectOption('17:30')
  await reads(1, `Das 13:30 às 17:30 de ${dayMonth(monday)}, das 07:30 às 08:30 de ${dayMonth(tuesday)} · 5h · dividida no horário de trabalho`)
  // What follows: the next stage of the OS moved goes to the next day, and its OS past the delivery day.
  const changes = modal.getByRole('region', { name: 'Outras OS com mudança de horário' })
  await changes.getByText('ajuste automático').waitFor()
  assert.match(plain(await changes.innerText()), new RegExp(`${other} · TORNEARIA · TORNO CONVENCIONAL 2: .*17:30–18:30.*Desfazer ${other} · FREZA · FREZA 01: .*07:30–08:30 de ${dayMonth(tuesday)} ajuste automático .*Passa do prazo de entrega: ${other}`))
  assert.ok(await modal.getByRole('button', { name: 'Planejar 2 etapas e mover 1 OS', exact: true }).isVisible())
  await line.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/3-depois.png` })
  await changes.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${folder}/4-efeito.png` })

  // Undone, everything is as before; the arrows move it too, and it never goes over what is taken by hand.
  await line.getByRole('button', { name: 'Desfazer', exact: true }).click()
  await reads(1, `Das 14:30 às 17:30 de ${dayMonth(monday)}, das 07:30 às 09:30 de ${dayMonth(tuesday)} · 5h · dividida no horário de trabalho`)
  assert.equal(await changes.count(), 0)
  await grip(1).press('Shift+ArrowRight')
  assert.match(plain(await line.innerText()), /13:30–14:30 14:30–15:30/)
  await line.getByRole('button', { name: 'Desfazer', exact: true }).click()
  await line.getByRole('button', { name: 'Fechar o horário da outra OS' }).click()
  assert.equal(await line.count(), 0)
  // A click chooses it without moving; another one closes it.
  await grip(0).click()
  await line.waitFor()
  assert.equal(await line.getByRole('button', { name: 'Desfazer', exact: true }).count(), 0)
  await grip(0).click()
  assert.equal(await line.count(), 0)
  // This stage dragged by hand stops for the lunch, and the other OS dropped on it goes to the first free time after it.
  await rows.nth(0).getByLabel('Início da etapa Tornearia').selectOption('10:00')
  await reads(0, `Das 10:00 às 12:00 e das 13:00 às 16:00 de ${dayMonth(monday)} · 5h · com a pausa do almoço`)
  assert.match(plain(await rows.nth(0).innerText()), new RegExp(`Horário indisponível. A máquina Torno Convencional 2 está reservada para a ${other}`))
  await drag(0, -60)
  assert.match(plain(await line.innerText()), /16:00–17:00/)
  await reads(0, `Das 10:00 às 12:00 e das 13:00 às 16:00 de ${dayMonth(monday)} · 5h · com a pausa do almoço`)
  assert.equal(await rows.nth(0).locator('.planning-warning--clash').count(), 0)

  // Saved together, as shown; what depends on it was adjusted.
  const shown = await Promise.all([0, 1].map(async (index) => plain(await summary(index).innerText())))
  await modal.getByRole('button', { name: 'Planejar 2 etapas e mover 1 OS', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('status').filter({ hasText: 'A agenda mudou' }).count(), 0, 'saved as shown')
  const blocks = (await fixture.adminRequest(`/planning?from=${monday}&to=${tuesday}`)).data.blocks
  const times = (code, stage) => blocks.filter((block) => block.orderCode === code && block.stageCode === stage).sort((left, right) => blockStart(left) - blockStart(right)).map((block) => `${localDay(blockStart(block)) === monday ? '' : 'ter '}${clockTime(blockStart(block))}+${block.minutes}`).join(' ')
  assert.deepEqual([times(mine, 'turning'), times(other, 'turning')], ['10:00+120 13:00+180', '16:00+60'], shown.join(' / '))
  await page.screenshot({ path: `${folder}/5-agenda.png` })

  // Cancelled, nothing is moved. Dark, black and phone.
  const last = await order('Pino guia', { turning: 120 }, { turning: torno })
  await page.reload()
  await page.locator('.sidebar').getByRole('button', { name: 'Planejamento', exact: true }).click()
  await page.getByLabel('Data', { exact: true }).fill(monday)
  await page.getByRole('region', { name: 'Serviços para planejar' }).locator('tr').filter({ hasText: last }).getByRole('button', { name: 'Planejar' }).click()
  await summary(0).waitFor()
  await modal.getByLabel('Dia da etapa Tornearia').fill(monday)
  await grip(0).press('ArrowRight')
  await line.waitFor()
  for (const [theme, size] of [['dark', [1440, 950]], ['black', [1440, 950]], ['light', [390, 844]]]) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
    await page.setViewportSize({ width: size[0], height: size[1] })
    await line.scrollIntoViewIfNeeded()
    assert.ok(await modal.evaluate((item) => item.scrollWidth <= item.clientWidth + 1), `no sideways scroll at ${size[0]}`)
    await page.screenshot({ path: `${folder}/6-${theme}-${size[0]}.png` })
  }
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click()
  assert.equal((await fixture.adminRequest(`/planning?from=${monday}`)).data.blocks.find((block) => block.orderCode === other && block.stageCode === 'turning').start, at('16:00'))
  assert.deepEqual(errors, [])
  console.log('Planejar OS with the other OS passed: until the lunch and on after it, the other OS dragged, undone, set by day and time, what follows shown before saving, saved together, dark, black and phone.')
} catch (error) {
  await page.screenshot({ path: `${folder}/erro.png` }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
