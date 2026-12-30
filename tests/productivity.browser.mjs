import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Gestão Operacional › Produtividade (2026-12-15): opens on the week, the chart and the totals as in the "Tempo de Uso" of
// the iPhone, the ranking, a day (with the reason of who had no record), one person and the record of the day, the schedule
// and the PDF. The week of 06/12/2026 (a past week, so the test does not depend on today); people and OS are made up.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Pessoa do Escritório' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const folder = 'test-results/productivity'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const errors = []

const at = (day, hour, minute = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-03:00`
const ana = { employeeId: 1, employeeName: 'Ana Teste' }, bruno = { employeeId: 2, employeeName: 'Bruno Teste' }, ze = { employeeId: 9, employeeName: 'Zé Antigo' }
const torno = { machineId: 'torno', machineName: 'Torno CNC' }, fresa = { machineId: 'fresa', machineName: 'Fresadora' }, montagem = { laborServiceId: 'mont', laborServiceName: 'Serviço de montagem' }
// Concluded OS with only what the screens of OS need besides the events.
const session = (code, service, events) => ({ code, service, company: 'Cliente de teste', quantity: 1, operation: { status: 'completed', stages: [], stageCounts: {}, accumulatedMs: 0, activeSessions: [], activeSince: null, completedAt: at(11, 17) }, operationEvents: events })

try {
  await fixture.mutateStore((store) => {
    store.sectors = [{ id: 's1', name: 'Usinagem' }, { id: 's2', name: 'Montagem' }]
    store.planningHolidays = [{ date: '2026-12-10', name: 'Feriado de teste' }]
    store.employees = [
      { id: 1, name: 'Ana Teste', identification: '0001', type: 'operator', active: true, sectorIds: ['s1'] },
      { id: 2, name: 'Bruno Teste', identification: '0002', type: 'both', active: true, sectorIds: ['s2'] },
      { id: 4, name: 'Dani Sem Registro', identification: '0004', type: 'operator', active: true, sectorIds: ['s1'] },
    ]
    store.orders = [...(store.orders || []),
      session('OS-1', 'Eixo', [
        { type: 'started', sessionId: 'a1', ...ana, ...torno, workStageName: 'Tornearia', at: at(7, 7, 40) },
        { type: 'paused', sessionId: 'a1', ...ana, ...torno, reason: 'Troca de atividade', at: at(7, 10) },
        { type: 'resumed', sessionId: 'a2', ...ana, ...torno, workStageName: 'Tornearia', at: at(7, 10, 30) },
        { type: 'paused', sessionId: 'a2', ...ana, ...torno, reason: 'Horário de almoço', at: at(7, 12) },
        { type: 'started', sessionId: 'z1', ...ze, ...torno, at: at(9, 8) },
        { type: 'stage_completed', sessionId: 'z1', ...ze, ...torno, at: at(9, 9) },
      ]),
      session('OS-2', 'Montagem final', [
        { type: 'started', sessionId: 'a3', ...ana, ...montagem, workStageName: 'Montagem', at: at(7, 13) },
        { type: 'stage_progress', sessionId: 'a3', ...ana, stageName: 'Montagem', quantity: 2, at: at(7, 15) },
        { type: 'stage_completed', sessionId: 'a3', ...ana, ...montagem, at: at(7, 17, 30) },
        { type: 'started', sessionId: 'a4', ...ana, ...montagem, at: at(7, 18) },
        { type: 'paused', sessionId: 'a4', ...ana, ...montagem, reason: 'Fim', at: at(7, 19) },
      ]),
      session('OS-3', 'Polia', [
        { type: 'started', sessionId: 'b1', ...bruno, ...fresa, at: at(8, 7, 30) },
        { type: 'paused', sessionId: 'b1', ...bruno, ...fresa, reason: 'Fim do expediente', at: at(8, 17, 30) },
        { type: 'started', sessionId: 'b2', ...bruno, ...fresa, at: at(9, 16) },
        { type: 'paused', sessionId: 'b2', ...bruno, ...fresa, reason: 'Fim', at: at(10, 2) },
        { type: 'started', sessionId: 'b3', ...bruno, ...montagem, manual: { adminId: 0, adminName: 'Gerente' }, at: at(11, 7, 30) },
        { type: 'paused', sessionId: 'b3', ...bruno, ...montagem, reason: 'Fim', at: at(11, 16, 30) },
      ]),
    ]
  })

  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()) })
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  // A past week, so the numbers do not depend on today; the mode is not saved: it opens on Semana by itself.
  await page.evaluate(() => sessionStorage.setItem('gmac-list:productivity:anchor', JSON.stringify('2026-12-09')))
  await openSidebarItem(page, 'Produtividade')
  await page.getByRole('heading', { name: 'Produtividade', exact: true }).waitFor()
  const screen = page.locator('.prod-screen')
  await screen.locator('.prod-overview').waitFor()
  assert.equal(await screen.getByRole('button', { name: 'Semana', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await screen.locator('.prod-period-title').innerText(), '6 a 12 de dezembro de 2026')

  // The numbers on top: 37h20 productive (27h50 within the schedule and 9h30 outside it) and 16h10 idle (70%), the four
  // parts and the 4 days without record of Ana and Bruno plus the 4 of Dani (no record at all; Thursday is a holiday).
  const figures = await screen.locator('.prod-figure strong').allInnerTexts()
  assert.deepEqual(figures, ['37h 20min', '70%'])
  assert.deepEqual(await screen.locator('.prod-legend li').allInnerTexts().then((items) => items.map((text) => text.replace(/\s+/g, ''))), ['Produtivasnoexpediente27h50min', 'Produtivasforadoexpediente9h30min', 'Ociosas16h10min', 'Refeição5h00min', 'Semregistro8dias'])
  assert.equal(await screen.locator('.prod-column').count(), 7)
  assert.match(await screen.locator('.prod-axis > span').nth(4).innerText(), /Feriado/)
  // The session left open through the night stands out.
  const alert = screen.locator('.prod-alert')
  assert.match(await alert.innerText(), /Uma sessão pode ter ficado aberta[\s\S]*BRUNO TESTE[\s\S]*OS-3/)

  // Ranking by productive hours, then by aproveitamento; Dani without any record folded at the end.
  const ranking = screen.locator('.prod-ranking')
  const names = () => ranking.locator('.prod-ranking-name strong').allInnerTexts()
  assert.equal(await ranking.locator('.prod-sort > span').innerText(), 'Ordenar por')
  assert.deepEqual(await names(), ['BRUNO TESTE', 'ANA TESTE', 'ZÉ ANTIGO'])
  await ranking.getByRole('button', { name: 'Aproveitamento', exact: true }).click()
  assert.deepEqual(await names(), ['ANA TESTE', 'BRUNO TESTE', 'ZÉ ANTIGO'])
  assert.match(await ranking.locator('.prod-ranking-title').nth(2).innerText(), /Removido/)
  await ranking.getByRole('button', { name: /Sem nenhum registro no período \(1\)/ }).click()
  assert.match(await ranking.locator('.prod-hidden').innerText(), /DANI SEM REGISTRO/)
  assert.match(await screen.locator('#prod-absences').innerText(), /Seg, 07\/12[\s\S]*BRUNO TESTE/)
  const tops = screen.locator('.prod-pair .prod-card')
  assert.match(await tops.nth(0).innerText(), /Fresadora[\s\S]*19h 00min[\s\S]*Serviço de montagem[\s\S]*13h 30min/)
  assert.match(await tops.nth(1).innerText(), /Sem motivo[\s\S]*Etapa concluída[\s\S]*Troca de atividade/)
  await page.screenshot({ path: `${folder}/week.png`, fullPage: true })

  // Monday: the hours of the day, and the reason of who had no record.
  await screen.locator('.prod-column').nth(1).click()
  assert.equal(await screen.getByRole('button', { name: 'Dia', exact: true }).getAttribute('aria-pressed'), 'true')
  await screen.locator('.prod-period-title', { hasText: 'Segunda-feira, 07/12/2026' }).waitFor()
  const absent = screen.locator('#prod-absences')
  await absent.getByText('Sem registro neste dia').waitFor()
  await absent.getByLabel('Motivo de BRUNO TESTE').selectOption('Atestado')
  await page.waitForFunction(() => document.querySelector('[aria-label="Motivo de BRUNO TESTE"]')?.value === 'Atestado' && !document.querySelector('[aria-label="Motivo de BRUNO TESTE"]').disabled)
  assert.deepEqual(await screen.locator('.prod-ranking-name strong').allInnerTexts(), ['ANA TESTE'])
  await page.screenshot({ path: `${folder}/day.png`, fullPage: true })

  // Ana on that day: her record, in order, with the reasons and the lunch.
  await screen.locator('.prod-ranking-row').first().click()
  await screen.locator('.prod-person h2', { hasText: 'ANA TESTE' }).waitFor()
  const log = screen.locator('.prod-log-item')
  await log.first().waitFor()
  assert.equal(await log.count(), 7)
  assert.deepEqual((await log.locator('.prod-log-time').allInnerTexts()), ['07:30–07:40', '07:40–10:00', '10:00–10:30', '10:30–12:00', '12:00–13:00', '13:00–17:30', '18:00–19:00'])
  assert.match(await log.nth(1).innerText(), /OS-1 · EIXO[\s\S]*Torno CNC · Pausa: Troca de atividade/)
  assert.match(await log.nth(5).innerText(), /2 peças · Etapa concluída/)
  assert.match(await log.nth(6).innerText(), /1h 00min fora do expediente/)
  // All she worked on the day, also after 17:30.
  assert.equal(await screen.locator('.prod-figure strong').first().innerText(), '9h 20min')
  assert.equal(await screen.locator('.prod-strip-part').count() >= 7, true)
  await page.screenshot({ path: `${folder}/person-day.png`, fullPage: true })

  // Her week: one line per day.
  await screen.getByRole('button', { name: 'Semana', exact: true }).click()
  const days = screen.locator('.prod-day-row')
  await days.first().waitFor()
  assert.deepEqual(await screen.locator('.prod-day-status').allInnerTexts(), ['Sem expediente', '07:40–19:00', 'Sem registro', 'Sem registro', 'Sem expediente', 'Sem registro', 'Sem expediente'])
  await page.screenshot({ path: `${folder}/person-week.png`, fullPage: true })
  await screen.getByRole('button', { name: 'Equipe toda', exact: true }).click()
  await screen.locator('.prod-ranking').waitFor()

  // Expediente: the week as it is, closed with a click outside like every window.
  await page.getByRole('button', { name: 'Expediente', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Expediente', exact: true })
  await dialog.waitFor()
  assert.equal(await dialog.getByLabel('Sexta-feira: saída', { exact: true }).inputValue(), '16:30')
  assert.equal(await dialog.getByLabel('Sábado: trabalha', { exact: true }).isChecked(), false)
  await page.screenshot({ path: `${folder}/schedule.png` })
  await page.mouse.click(5, 5)
  await dialog.waitFor({ state: 'detached' })

  // The PDFs and the Excel.
  for (const [label, name] of [[/^PDF completo/, 'Produtividade 2026-12-06 a 2026-12-12.pdf'], [/^PDF simplificado/, 'Produtividade 2026-12-06 a 2026-12-12 (simplificado).pdf'], [/^Excel/, 'Produtividade 2026-12-06 a 2026-12-12.xlsx']]) {
    await page.getByRole('button', { name: 'Exportar', exact: true }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: label }).click()])
    assert.equal(download.suggestedFilename(), name)
  }

  // Férias, informed for days already past (Ana, 08 and 09/12): they leave "Sem registro" and show as "De férias".
  const vacations = screen.locator('#prod-vacations')
  assert.match(await vacations.innerText(), /Ninguém de férias neste período/)
  await vacations.getByRole('button', { name: 'Informar férias', exact: true }).click()
  const vacationDialog = page.getByRole('dialog', { name: 'Informar férias', exact: true })
  await vacationDialog.waitFor()
  await vacationDialog.getByRole('combobox', { name: /^Colaborador/ }).selectOption({ label: 'ANA TESTE' })
  await vacationDialog.getByLabel(/^Primeiro dia/).fill('2026-12-08')
  await vacationDialog.getByLabel(/^Último dia/).fill('2026-12-09')
  await vacationDialog.getByText(/^2 dias corridos\./).waitFor()
  await vacationDialog.getByLabel(/^Observação/).fill('Férias de teste')
  await page.screenshot({ path: `${folder}/vacation-form.png` })
  await vacationDialog.getByRole('button', { name: 'Informar férias', exact: true }).click()
  await vacationDialog.waitFor({ state: 'detached' })
  await vacations.getByText('ANA TESTE').waitFor()
  assert.match(await vacations.innerText(), /ANA TESTE[\s\S]*08\/12\/2026 a 09\/12\/2026 · 2 dias · Férias de teste[\s\S]*Informado por/)
  const legend = async () => (await screen.locator('.prod-legend li').allInnerTexts()).map((text) => text.replace(/\s+/g, ''))
  assert.deepEqual((await legend()).slice(4), ['Semregistro6dias', 'Férias2dias'])
  assert.doesNotMatch(await screen.locator('#prod-absences').innerText(), /Ter, 08\/12[^\n]*\n[^\n]*ANA TESTE/)
  await page.screenshot({ path: `${folder}/vacation-week.png`, fullPage: true })
  // Her week, edited (until Friday) and then removed: the days without record come back.
  await ranking.locator('.prod-ranking-row', { hasText: 'ANA TESTE' }).click()
  await screen.locator('.prod-person h2', { hasText: 'ANA TESTE' }).waitFor()
  const statuses = () => screen.locator('.prod-day-status').allInnerTexts()
  await page.waitForFunction(() => [...document.querySelectorAll('.prod-day-status')].filter((item) => item.textContent === 'De férias').length === 2)
  assert.deepEqual(await statuses(), ['Sem expediente', '07:40–19:00', 'De férias', 'De férias', 'Sem expediente', 'Sem registro', 'Sem expediente'])
  await vacations.getByRole('button', { name: 'Editar férias de ANA TESTE' }).click()
  const editDialog = page.getByRole('dialog', { name: 'Editar férias', exact: true })
  await editDialog.getByLabel(/^Último dia/).fill('2026-12-11')
  await editDialog.getByRole('button', { name: 'Salvar férias', exact: true }).click()
  await editDialog.waitFor({ state: 'detached' })
  await page.waitForFunction(() => [...document.querySelectorAll('.prod-day-status')].filter((item) => item.textContent === 'De férias').length === 3)
  assert.deepEqual(await statuses(), ['Sem expediente', '07:40–19:00', 'De férias', 'De férias', 'Sem expediente', 'De férias', 'Sem expediente'])
  await page.screenshot({ path: `${folder}/vacation-person.png`, fullPage: true })
  await vacations.getByRole('button', { name: 'Remover férias de ANA TESTE' }).click()
  const removeDialog = page.getByRole('dialog', { name: 'Remover férias?', exact: true })
  await removeDialog.waitFor()
  await page.mouse.click(5, 5)
  await removeDialog.waitFor({ state: 'detached' })
  await vacations.getByRole('button', { name: 'Remover férias de ANA TESTE' }).click()
  await removeDialog.getByRole('button', { name: 'Remover férias', exact: true }).click()
  await removeDialog.waitFor({ state: 'detached' })
  await page.waitForFunction(() => ![...document.querySelectorAll('.prod-day-status')].some((item) => item.textContent === 'De férias'))
  assert.deepEqual(await statuses(), ['Sem expediente', '07:40–19:00', 'Sem registro', 'Sem registro', 'Sem expediente', 'Sem registro', 'Sem expediente'])
  await screen.getByRole('button', { name: 'Equipe toda', exact: true }).click()
  await screen.locator('.prod-ranking').waitFor()

  // Month and a narrow window.
  await screen.getByRole('button', { name: 'Mês', exact: true }).click()
  await screen.locator('.prod-period-title', { hasText: 'Dezembro de 2026' }).waitFor()
  assert.ok(await screen.locator('.prod-column').count() === 31)
  await page.setViewportSize({ width: 820, height: 1100 })
  await screen.getByRole('button', { name: 'Semana', exact: true }).click()
  await screen.locator('.prod-period-title', { hasText: '6 a 12 de dezembro de 2026' }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll')
  await page.screenshot({ path: `${folder}/narrow.png`, fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await screen.locator('.prod-overview').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on a phone')
  await page.screenshot({ path: `${folder}/phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ path: `${folder}/dark.png`, fullPage: true })

  // The widget of the Início (this week, whatever was chosen on the screen) opens the screen on the week.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  const saved = await page.evaluate(async () => (await fetch('/api/account/home-layout', { method: 'PUT', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ layout: [{ id: 'team-productivity', w: 2, h: 2 }, { id: 'quick-access', w: 2, h: 1 }] }) })).status)
  assert.equal(saved, 200)
  await page.reload()
  await page.locator('.sidebar').getByRole('button', { name: 'Início', exact: true }).click()
  const widget = page.locator('.home-card', { has: page.getByRole('heading', { name: 'Produtividade da semana', exact: true }) })
  await widget.locator('.home-productivity-day').first().waitFor()
  assert.equal(await widget.locator('.home-productivity-day').count(), 7)
  assert.match(await widget.innerText(), /Horas produtivas[\s\S]*Aproveitamento/)
  await widget.screenshot({ path: `${folder}/widget.png` })
  await widget.getByRole('button', { name: /^Ver/ }).click()
  await screen.locator('.prod-period-title', { hasText: 'Esta semana' }).waitFor()
  assert.equal(await screen.getByRole('button', { name: 'Semana', exact: true }).getAttribute('aria-pressed'), 'true')
  // The current week on a phone: "Esta semana · 13 a 19 de dezembro de 2026" breaks in two lines instead of widening the
  // page (tests/full/modules.mjs caught it on 2026-12-15).
  await page.setViewportSize({ width: 390, height: 844 })
  await screen.locator('.prod-overview').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone in the current week')
  await page.screenshot({ path: `${folder}/phone-this-week.png`, fullPage: true })
  // The week that crosses the year has the longest title: it widened the page and cut "Hoje" on an iPad (2026-12-30).
  for (const [width, height] of [[390, 844], [810, 1010], [1080, 740]]) {
    await page.setViewportSize({ width, height })
    const fits = await page.evaluate(() => {
      const title = document.querySelector('.prod-period-title'), before = title.firstChild.data
      title.firstChild.data = 'Esta semana · 27 de dezembro de 2026 a 2 de janeiro de 2027'
      const edge = document.querySelector('.prod-screen').getBoundingClientRect().right, result = document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('.prod-today').getBoundingClientRect().right <= edge + 1
      title.firstChild.data = before
      return result
    })
    assert.ok(fits, `the longest week fits at ${width}px`)
  }

  assert.deepEqual(errors, [])
  console.log('Produtividade passed: opens on the week, totals and chart, open session, ranking, day with reason, person day and week, schedule, PDFs, month, narrow window, widget of the Início.')
} catch (error) {
  if (errors.length) console.error(errors)
  for (const page of browser.contexts().flatMap((context) => context.pages())) await page.screenshot({ path: `${folder}/failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close()
}
