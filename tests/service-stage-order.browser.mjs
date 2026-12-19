import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { passagesOrderMessage } from '../server/serviceStages.js'

// Etapas do serviço (2026-12-07): the stages are checked by sector above and made in the "Ordem de execução" below, which is
// sorted from any sector to any place and where "Repetir" makes the piece go back to a stage ("Tornearia · 2ª vez").
// Without the fixture's filled times: the time of a new passage starts empty (marked as mandatory).
const fixture = await createWorkflowFixture({ fillStageTimes: false, accountsEnv: { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' } })
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, hasTouch: true })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const waitSaved = () => page.waitForFunction(() => !document.querySelector('.offer-proposal-button')?.disabled)
const handle = (label) => page.getByRole('button', { name: `Reordenar etapa ${label}`, exact: true })
const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
// Group names (sectors of Etapas) show in capital letters, as typed names do everywhere on screen.
const groups = () => page.locator('.offer-stage-heading h3').allTextContents()
const order = () => page.locator('.offer-stage-sequence > li').evaluateAll((items) => items.map((item) => item.dataset.stageId))
const savedStages = async (id) => (await fixture.adminRequest('/offers', 'GET', undefined, fixture.admin)).data.items.find((row) => row.id === id).resources
const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
async function drag(from, to, { save = true } = {}) {
  await from.scrollIntoViewIfNeeded()
  const a = await from.boundingBox(), b = await to.boundingBox()
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2, { steps: 2 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
  if (save) await waitSaved()
}
try {
  const offer = (await fixture.adminRequest('/offers', 'POST', offerDraft)).data.item
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill('12345678901')
  await page.getByLabel('Senha', { exact: true }).fill('teste123')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await page.locator('.offer-review-button, .offer-creating-badge').click()
  assert.equal(await page.locator('.offer-stage-empty').textContent(), 'Nenhuma etapa marcada.')
  // A checked stage enters at the end of the order, whatever its sector.
  for (const name of ['Tornearia', 'Montagem', 'Pintura', 'Corte a plasma']) await checkbox(name.toUpperCase()).check()
  await waitSaved()
  assert.deepEqual(await groups(), ['USINAGEM', 'PINTURA', 'CALDEIRARIA'])
  assert.deepEqual(await order(), ['turning', 'assembly', 'painting', 'plasma-cut'])
  assert.deepEqual(await page.locator('.offer-stage-sequence .offer-stage-sector').allTextContents(), ['USINAGEM', 'USINAGEM', 'PINTURA', 'CALDEIRARIA'])
  // Mouse: Pintura goes to the top, before the Usinagem stages.
  await drag(handle('Pintura'), handle('Tornearia'))
  assert.deepEqual(await order(), ['painting', 'turning', 'assembly', 'plasma-cut'])
  // Keyboard sorting uses the same handles and does not change checkbox state.
  await handle('Corte a plasma').scrollIntoViewIfNeeded()
  await handle('Corte a plasma').focus()
  await page.keyboard.press('Space')
  await page.locator('[data-stage-id="plasma-cut"].offer-stage-dragging').waitFor()
  await settle()
  await page.keyboard.press('ArrowUp')
  await page.waitForFunction(() => Number(/translate3d\(0px, (-?[\d.]+)px/.exec(document.querySelector('.offer-stage-sequence [data-stage-id="plasma-cut"]').style.transform)?.[1] || 0) < 0)
  await settle()
  await page.keyboard.press('Space')
  await waitSaved()
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly'])
  for (const name of ['Tornearia', 'Montagem', 'Pintura', 'Corte a plasma']) assert.equal(await checkbox(name.toUpperCase()).isChecked(), true)
  // Repetir: the piece goes back to Tornearia after Montagem, a passage with its own time and the machine of the stage.
  await page.getByRole('button', { name: 'Repetir TORNEARIA', exact: true }).click()
  await waitSaved()
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly', 'turning#2'])
  assert.match(await page.locator('[data-stage-id="turning#2"] .offer-stage-name').textContent(), /TORNEARIA · 2ª VEZ/)
  assert.equal(await page.getByLabel('Horas previstas de Tornearia · 2ª vez', { exact: true }).getAttribute('aria-invalid'), 'true')
  assert.equal(await page.locator('[data-stage-id="turning"] .offer-stage-count').textContent(), '2×')
  assert.equal(await page.getByRole('button', { name: 'Remover TORNEARIA', exact: true }).count(), 0, 'only the last passage is removed on its own')
  let saved = await savedStages(offer.id)
  assert.deepEqual(saved.stages, ['painting', 'turning', 'plasma-cut', 'assembly', 'turning#2'])
  assert.deepEqual(saved.stageResources['turning#2'], saved.stageResources.turning)
  // The 2ª vez cannot go before the 1ª: the order stays and the reason shows.
  await drag(handle('Tornearia · 2ª vez'), handle('Tornearia'), { save: false })
  await page.locator('.offer-stage-notice').waitFor()
  assert.equal(await page.locator('.offer-stage-notice').textContent(), passagesOrderMessage)
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly', 'turning#2'])
  // Its time is typed like the others and saved under the passage.
  await page.getByLabel('Horas previstas de Tornearia · 2ª vez', { exact: true }).fill('1')
  await page.getByLabel('Minutos previstos de Tornearia · 2ª vez', { exact: true }).fill('30')
  await page.getByLabel('Minutos previstos de Tornearia · 2ª vez', { exact: true }).press('Enter')
  await waitSaved()
  // The offer is "por peça" (10 pieces): 1h30 for one piece, 15 hours for the order.
  saved = await savedStages(offer.id)
  assert.deepEqual([saved.stageTimesPerPiece['turning#2'], saved.stageTimes['turning#2']], [90, 900])
  await page.reload()
  await handle('Tornearia · 2ª vez').waitFor()
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly', 'turning#2'])
  await page.locator('.offer-process-settings').screenshot({ path: 'test-results/stage-order-desktop.png' })
  // ✕ removes the last passage.
  await page.getByRole('button', { name: 'Remover TORNEARIA · 2ª VEZ', exact: true }).click()
  await waitSaved()
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly'])
  // Unchecking a repeated stage asks first (the box stays checked meanwhile), and takes out every passage.
  await page.getByRole('button', { name: 'Repetir TORNEARIA', exact: true }).click()
  await waitSaved()
  await checkbox('TORNEARIA 2×').click()
  await page.getByRole('dialog', { name: 'Desmarcar TORNEARIA?' }).waitFor()
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  assert.deepEqual(await order(), ['painting', 'turning', 'plasma-cut', 'assembly', 'turning#2'])
  await checkbox('TORNEARIA 2×').click()
  await page.getByRole('button', { name: 'Desmarcar todas', exact: true }).click()
  await waitSaved()
  assert.deepEqual(await order(), ['painting', 'plasma-cut', 'assembly'])
  assert.deepEqual((await savedStages(offer.id)).stages, ['painting', 'plasma-cut', 'assembly'])
  await checkbox('TORNEARIA').check()
  await waitSaved()
  // Phone: nothing leaves the screen and the finger drags as the mouse.
  await page.setViewportSize({ width: 390, height: 844 })
  await handle('Pintura').evaluate((element) => { element.scrollIntoView({ block: 'center', behavior: 'instant' }) })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const cdp = await context.newCDPSession(page)
  const start = await handle('Pintura').boundingBox(), end = await handle('Montagem').boundingBox()
  const x = start.x + start.width / 2, y = start.y + start.height / 2, target = end.y + end.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let step = 1; step <= 12; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (target - y) * step / 12 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await waitSaved()
  assert.deepEqual(await order(), ['plasma-cut', 'assembly', 'painting', 'turning'])
  await page.locator('.offer-process-settings').screenshot({ path: 'test-results/stage-order-mobile.png' })
  saved = await savedStages(offer.id)
  assert.deepEqual(saved.stages, ['plasma-cut', 'assembly', 'painting', 'turning'])
  // An older offer keeps the stages of the old registry (Corte, Soldagem): they show checked in their sector, marked
  // "desativada", and are reordered like any other (a new offer cannot check them).
  await fixture.mutateStore((store) => { store.offers.find((row) => row.id === offer.id).resources.stages.push('cutting', 'welding') })
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.reload()
  await handle('Soldagem').waitFor()
  assert.equal(await checkbox('SOLDAGEM desativada').isChecked(), true)
  assert.equal(await page.getByRole('button', { name: 'Repetir SOLDAGEM', exact: true }).count(), 0, 'a deactivated stage is not repeated')
  await drag(handle('Soldagem'), handle('Corte'))
  saved = await savedStages(offer.id)
  assert.deepEqual(saved.stages, ['plasma-cut', 'assembly', 'painting', 'turning', 'welding', 'cutting'])
  assert.deepEqual(errors, [])
  console.log('Stage ordering passed: check by sector, order of execution by mouse, keyboard and touch, repeated stage, removal, confirmation, deactivated stages, reload and mobile layout.')
} finally { await browser.close(); await fixture.close() }
