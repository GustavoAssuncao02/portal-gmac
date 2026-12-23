import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit, devices } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'
import { addDays, weekdayOf } from '../server/productivityRules.js'

// Máquinas and Serviços: the painel de análise opened by the name and the "i" with Resumo, Uso and Histórico. The use is
// made up from today backwards: the lathe works every morning and hardly ever in the afternoon.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const directory = 'test-results/resource-analysis'
await mkdir(directory, { recursive: true })
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const at = (date, time) => new Date(`${date}T${time}:00-03:00`).toISOString()
// The machines, from the most used to the least: 14 in all, two never used.
const machines = ['Torno CNC', 'Centro de usinagem', 'Fresadora', 'Plaina', 'Retífica', 'Mandrilhadora', 'Serra fita', 'Prensa', 'Calandra', 'Guilhotina', 'Dobradeira', 'Furadeira de bancada', 'Rosqueadeira', 'Esmeril'].map((name, index) => ({ id: `m${index + 1}`, name, type: 'Usinagem', sector: 'Usinagem', hourlyRate: 100 }))
let sequence = 0
function use(resource, person, date, from, to, { type = 'paused', reason = 'Almoço', pieces = 0, stage = 'Tornearia' } = {}) {
  const base = { sessionId: `s${++sequence}`, employeeId: person, employeeName: person, ...resource }
  return [{ ...base, type: 'started', workStageName: stage, at: at(date, from) }, ...(pieces ? [{ ...base, type: 'stage_progress', stageName: stage, quantity: pieces, at: at(date, to) }] : []), { ...base, type, reason: type === 'paused' ? reason : null, at: at(date, to) }]
}
const machine = (index) => ({ machineId: machines[index].id, machineName: machines[index].name })
const service = { laborServiceId: 'solda', laborServiceName: 'Soldagem' }
const days = Array.from({ length: 75 }, (_, index) => addDays(today, -1 - index)).filter((date) => ![0, 6].includes(weekdayOf(date)))
const lathe = [], others = [], welding = []
for (const [index, date] of days.entries()) {
  lathe.push(...use(machine(0), 'Ana Teste', date, '07:40', '11:50', { pieces: 2 }))
  if (index % 5 === 0) lathe.push(...use(machine(0), 'Bruno Teste', date, '13:10', '14:20', { type: 'stage_completed' }))
  for (let position = 1; position < 12; position++) others.push(...use(machine(position), 'Carlos Teste', date, '08:00', `${String(8 + Math.floor((190 - position * 15) / 60)).padStart(2, '0')}:${String((190 - position * 15) % 60).padStart(2, '0')}`))
  welding.push(...use(service, 'Ana Teste', date, '13:00', '16:00', { stage: 'Solda' }), ...use(service, 'Bruno Teste', date, '14:00', '17:00', { stage: 'Solda', type: 'completed' }))
}
const order = (code, service, events, fields = {}) => ({ code, service, quantity: 10, company: 'Cliente Teste', operation: { status: 'paused', stages: [{ key: 'turning', name: 'Tornearia' }], stageCounts: { turning: 0 }, accumulatedMs: 0, activeSession: null }, operationEvents: events, ...fields })
// The last working day, also when the month has just begun.
const lastDay = days[0], dayTitle = lastDay === addDays(today, -1) ? /^Ontem, / : new RegExp(lastDay.split('-').reverse().join('/'))
const since = new Date(Date.now() - 25 * 60000).toISOString()
let browser
try {
  await fixture.mutateStore((store) => {
    store.machines = structuredClone(machines)
    store.laborServices = [{ id: 'solda', name: 'Soldagem', type: 'Hora homem', sectors: ['Caldeiraria'], sector: 'Caldeiraria', hourlyRate: 75 }, { id: 'pintura', name: 'Pintura', type: 'Hora homem', sectors: ['Pintura'], sector: 'Pintura', hourlyRate: 60 }]
    store.orders = [
      order('OS-2026-0001', 'Eixo do redutor', lathe, { resources: { stages: ['turning'], stageTimes: { turning: 6000 }, stageResources: { turning: { type: 'machine', id: 'm1', name: 'Torno CNC' } }, materials: [], laborEntries: [] } }),
      // Somebody at the machine now.
      order('OS-2026-0004', 'Suporte', [{ type: 'started', sessionId: 'live', ...machine(12), employeeId: 'Daniel', employeeName: 'Daniel Teste', workStageName: 'Rosca', at: since }], { operation: { status: 'in_progress', stages: [{ key: 'thread', name: 'Rosca' }], stageCounts: { thread: 0 }, accumulatedMs: 0, activeSession: { id: 'live', ...machine(12), employeeId: 'Daniel', employeeName: 'Daniel Teste', startedAt: since } } }),
      order('OS-2026-0002', 'Base da bomba', others), order('OS-2026-0003', 'Estrutura soldada', welding),
    ]
  })
  const errors = []
  async function enter(engine, options) {
    browser = await engine.launch()
    const context = await browser.newContext({ acceptDownloads: true, ...options })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()) })
    await page.goto(fixture.url)
    await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
    await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.locator('.admin-home-main').waitFor()
    return page
  }
  const go = async (page, name) => { const opener = page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }); if (await opener.isVisible()) await opener.click(); await openSidebarItem(page, name) }
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)

  // ——— computer ———
  let page = await enter(chromium, { viewport: { width: 1366, height: 900 } })
  await go(page, 'Máquinas')
  await page.getByRole('button', { name: 'TORNO CNC', exact: true }).waitFor()
  // The row of a machine is no longer cut off: the last action is inside the table.
  assert.deepEqual(await page.locator('.machine-row').evaluateAll((rows) => rows.filter((row) => row.scrollWidth > row.clientWidth + 1).length), 0)
  const scroll = await page.locator('.machine-table-scroll').evaluate((element) => ({ inside: element.scrollWidth, width: element.clientWidth }))
  assert.ok(scroll.inside <= scroll.width + 1, `a tabela de máquinas cabe na tela (${scroll.inside} de ${scroll.width})`)
  assert.equal(await page.getByRole('button', { name: /^Ver histórico de uso/ }).count(), 0)
  // Every label whole, the longest status too.
  assert.equal(await page.locator('.machine-status--working').count(), 1)
  assert.deepEqual(await page.locator('.machine-row > *').evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.innerText)), [])
  await page.locator('.machine-list-card').screenshot({ path: `${directory}/lista.png` })

  // The "i": Resumo first, then Uso and Histórico.
  await page.getByRole('button', { name: 'Ver informações de Furadeira de bancada', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Máquina · FURADEIRA DE BANCADA', exact: true })
  assert.deepEqual(await modal.getByRole('tab').allTextContents(), ['Resumo', 'Uso', 'Histórico'])
  await modal.getByRole('heading', { name: 'Quem mais utiliza' }).waitFor()
  await modal.getByText('CARLOS TESTE').first().waitFor()
  await modal.screenshot({ path: `${directory}/i-resumo.png` })
  await modal.getByRole('tab', { name: 'Uso', exact: true }).click()
  await modal.getByRole('button', { name: 'OS-2026-0002', exact: true }).first().waitFor()
  assert.equal(await modal.getByLabel('Período').inputValue(), 'all')
  await modal.screenshot({ path: `${directory}/i-uso.png` })
  await modal.getByRole('tab', { name: 'Histórico', exact: true }).click()
  await modal.getByText('Nenhuma alteração registrada.').waitFor()
  await modal.getByRole('tab', { name: 'Resumo', exact: true }).click()
  await modal.getByRole('button', { name: 'Abrir painel de análise' }).click()

  // The panel, on the current month: the ranking with five, the three dots and the 12th place.
  await page.getByRole('heading', { name: 'FURADEIRA DE BANCADA', exact: true }).waitFor()
  // On the first days of a month there may be nothing yet: the month before has everything.
  const back = async () => { await page.getByRole('button', { name: 'Mês anterior', exact: true }).click(); await page.locator('.ra-content[aria-busy="false"]').waitFor() }
  await back()
  const ranking = page.getByRole('list', { name: 'Máquinas mais utilizadas' })
  await ranking.locator('.ra-bar-gap').waitFor()
  assert.deepEqual(await ranking.locator('.ra-bar-text b').allTextContents(), ['1º', '2º', '3º', '4º', '5º', '12º'])
  assert.match(await ranking.locator('.ra-bar-row--self').innerText(), /FURADEIRA DE BANCADA/)
  assert.match(await ranking.locator('.ra-bar-gap').innerText(), /6 máquinas entre o 5º e o 12º lugar/)
  // Another machine of the ranking opens its own analysis, again on the current month.
  await ranking.getByRole('button', { name: 'TORNO CNC', exact: true }).click()
  await page.getByRole('heading', { name: 'TORNO CNC', exact: true }).waitFor()
  await back()
  const insights = await page.locator('.ra-insight strong').allTextContents()
  assert.ok(insights.some((text) => /^Costuma ficar parada (à tarde, )?das 1[34]h(30)? às 17h30\.$/.test(text)), insights.join('\n'))
  assert.ok(insights.some((text) => /^Ficou parada a tarde inteira em \d+ de \d+ dias\.$/.test(text)), insights.join('\n'))
  assert.equal(await page.locator('.ra-column').count(), new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).getUTCDate())
  assert.ok(await fits(page))
  await page.screenshot({ path: `${directory}/maquina-mes.png`, fullPage: true })
  await page.getByRole('button', { name: 'Últimos 90 dias', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Últimos 90 dias', exact: true }).getAttribute('aria-pressed'), 'true')

  // Back to the present, the week of the last day of work and that day.
  await page.getByRole('button', { name: 'Mês atual', exact: true }).click()
  await page.locator('.ra-content[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: 'Semana', exact: true }).first().click()
  await page.locator('.ra-content[aria-busy="false"]').waitFor()
  assert.equal(await page.locator('.ra-column').count(), 7)
  if (weekdayOf(today) - weekdayOf(lastDay) < 0 || addDays(today, -weekdayOf(today)) > lastDay) { await page.getByRole('button', { name: 'Semana anterior', exact: true }).click(); await page.locator('.ra-content[aria-busy="false"]').waitFor() }
  await page.locator('.ra-column').nth(weekdayOf(lastDay)).click()
  const day = page.locator('.ra-day')
  await day.getByRole('heading', { name: dayTitle }).waitFor()
  const records = day.getByRole('table', { name: 'Registros do dia' })
  await records.getByText('ANA TESTE').waitFor()
  assert.deepEqual(await records.locator('tbody tr').first().locator('td').evaluateAll((cells) => cells.slice(1, 4).map((cell) => cell.innerText)), ['07:40', '11:50', '4h 10min'])
  assert.match(await day.locator('.ra-facts').innerText(), /07:40 às 14:20/)
  assert.match(await day.locator('.ra-stops').innerText(), /Etapa concluída/)
  await page.screenshot({ path: `${directory}/maquina-semana-dia.png`, fullPage: true })
  assert.ok(await fits(page))

  // PDF and Excel.
  for (const [format, extension] of [['PDF', 'pdf'], ['Excel', 'xlsx']]) {
    await page.getByRole('button', { name: 'Exportar', exact: true }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: new RegExp(`^${format}`) }).click()])
    assert.match(download.suggestedFilename(), new RegExp(`^Análise Torno CNC .*\\.${extension}$`))
    await download.saveAs(`${directory}/analise.${extension}`)
  }

  // The OS opens and its Voltar comes back to the same week and day; the panel closes on the list.
  await records.getByRole('button', { name: 'OS-2026-0001', exact: true }).first().click()
  await page.getByRole('heading', { level: 1, name: 'Ordem de serviço', exact: true }).waitFor()
  await page.getByText('OS-2026-0001', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: /^Voltar/ }).first().click()
  await page.getByRole('heading', { name: 'TORNO CNC', exact: true }).waitFor()
  await page.locator('.ra-day').getByRole('heading', { name: dayTitle }).waitFor()
  await page.getByRole('button', { name: 'Voltar para Máquinas', exact: true }).click()
  await page.getByRole('heading', { name: 'Lista de máquinas' }).waitFor()

  // In use now.
  await page.getByRole('button', { name: 'ROSQUEADEIRA', exact: true }).click()
  await page.getByText('Em uso agora por DANIEL TESTE (OS-2026-0004)', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Voltar para Máquinas', exact: true }).click()

  // A machine without any use.
  await page.getByRole('button', { name: 'ESMERIL', exact: true }).click()
  await page.getByRole('heading', { name: 'ESMERIL', exact: true }).waitFor()
  await page.getByRole('list', { name: 'Máquinas mais utilizadas' }).getByText('Sem uso no período').waitFor()
  await page.screenshot({ path: `${directory}/maquina-sem-uso.png`, fullPage: true })
  await page.getByRole('button', { name: 'Voltar para Máquinas', exact: true }).click()

  // The change of a registration goes to the history of the "i".
  await page.getByRole('button', { name: 'Editar Esmeril', exact: true }).click()
  const edit = page.getByRole('dialog')
  await edit.locator('input[type="number"]').fill('120')
  await edit.getByRole('button', { name: /^Salvar/ }).click()
  await edit.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Ver informações de Esmeril', exact: true }).click()
  await page.getByRole('tab', { name: 'Histórico', exact: true }).click()
  await page.getByText(/^Valor\/hora: R\$\s100,00 → R\$\s120,00$/).waitFor()
  await page.keyboard.press('Escape')

  // ——— Serviços: the same, in its own words ———
  await go(page, 'Serviços')
  await page.getByRole('button', { name: 'Ver informações de Soldagem', exact: true }).click()
  await page.getByRole('dialog', { name: 'Serviço · SOLDAGEM', exact: true }).getByRole('button', { name: 'Abrir painel de análise' }).click()
  await page.getByRole('heading', { name: 'SOLDAGEM', exact: true }).waitFor()
  await back()
  const words = await page.locator('.ra-insight strong').allTextContents()
  assert.ok(words.some((text) => /^Costuma ficar sem uso de manhã, das 7h30 às 12h\.$/.test(text)), words.join('\n'))
  assert.equal(await page.getByRole('heading', { name: 'Manutenções' }).count(), 0)
  assert.equal(await page.getByRole('list', { name: 'Serviços mais utilizados' }).locator('.ra-bar-gap').count(), 0)
  await page.screenshot({ path: `${directory}/servico-mes.png`, fullPage: true })
  await page.getByRole('button', { name: 'Voltar para Serviços', exact: true }).click()
  await page.getByRole('button', { name: 'SOLDAGEM', exact: true }).waitFor()

  // The dark theme and the black tone.
  for (const tone of ['', 'black']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = 'dark'; if (value) document.documentElement.dataset.tone = value }, tone)
    if (!tone) { await page.getByRole('button', { name: 'SOLDAGEM', exact: true }).click(); await page.getByRole('heading', { name: 'SOLDAGEM', exact: true }).waitFor(); await back(); await page.locator('.ra-column:not(:disabled)').nth(12).click(); await page.locator('.ra-day .ra-facts').waitFor() }
    await page.screenshot({ path: `${directory}/servico-${tone || 'escuro'}.png`, fullPage: true })
  }
  await browser.close()

  // ——— phone ———
  page = await enter(webkit, devices['iPhone 15'])
  await go(page, 'Máquinas')
  await page.getByRole('button', { name: 'TORNO CNC', exact: true }).click()
  await page.getByRole('heading', { name: 'TORNO CNC', exact: true }).waitFor()
  await back()
  assert.ok(await fits(page))
  await page.locator('.ra-column:not(:disabled)').nth(9).click()
  await page.locator('.ra-day .ra-facts').waitFor()
  assert.ok(await fits(page))
  await page.screenshot({ path: `${directory}/celular.png`, fullPage: true })
  await page.getByRole('button', { name: 'Voltar para Máquinas', exact: true }).click()
  await page.getByRole('button', { name: 'Ver informações de Torno CNC', exact: true }).click()
  await page.getByRole('dialog').getByRole('heading', { name: 'Quem mais utiliza' }).waitFor()
  assert.ok(await fits(page))
  await page.screenshot({ path: `${directory}/celular-i.png` })
  assert.deepEqual(errors, [])
  console.log('resource-analysis: ok')
} finally {
  await browser?.close()
  await fixture.close()
}
