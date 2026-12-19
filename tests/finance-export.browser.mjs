// Exportar em Tesouraria, Fluxo de caixa, Business Intelligence, Classificações e Grupos de contas: as três opções de Contas a
// Pagar, sempre com tudo o que o filtro da tela encontrou (todas as páginas) e na ordem da tela.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
const browser = await chromium.launch()
await mkdir('test-results/finance-export', { recursive: true })
try {
  await (await fixture.serverModule('accountPlan.js')).ensureAccountPlan()
  const api = async (route, method, body) => { const result = await fixture.adminRequest(route, method, body); assert.ok(result.status < 400, `${route}: ${result.data?.message}`); return result.data }
  const { items } = await api('/classifications'), id = (code) => items.find((item) => item.code === code).id, today = todayBahia()
  const supplier = (await api('/suppliers', 'POST', { name: 'Aço Bahia Distribuidora', document: '12345678000190' })).item
  await api('/payables', 'POST', { treasury: true, supplierId: supplier.id, classificationId: id('1.01'), date: today, method: 'pix', value: '100.00', description: 'Compra comum' })
  await api('/receivables', 'POST', { treasury: true, customerName: 'Nestlé Nordeste', classificationId: id('7.01'), date: today, method: 'pix', value: '90000.00', description: 'Serviço recebido' })
  // 500 saídas de hoje, 30 delas com outra descrição.
  await fixture.mutateStore((store) => { const [first] = store.payables; for (let number = 2; number <= 500; number++) store.payables.push({ ...structuredClone(first), id: `PAG-2026-${String(number + 9000)}`, description: number > 470 ? 'Frete da carga' : 'Compra comum' }) })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const sidebar = page.locator('.sidebar'), main = page.locator('.admin-tools-main')
  const open = async (name, group = 'Gestão Financeira') => {
    const item = sidebar.getByRole('button', { name, exact: true }), parent = sidebar.getByRole('button', { name: group, exact: true })
    if (!await item.isVisible()) await parent.click()
    await item.click()
    await main.getByRole('heading', { name, exact: true }).first().waitFor()
  }
  const button = main.getByRole('button', { name: 'Exportar', exact: true })
  const exported = async (option, file) => {
    await button.click()
    assert.deepEqual(await main.locator('.excel-menu-list .excel-menu-text').evaluateAll((texts) => texts.map((text) => text.innerText.replace(/\s+/g, ' '))), ['PDF', 'Excel completo Todas as colunas', 'Excel resumo Colunas principais e total'])
    const [download] = await Promise.all([page.waitForEvent('download'), main.getByRole('menuitem', { name: option }).click()])
    assert.equal(download.suggestedFilename(), file)
    const path = `test-results/finance-export/${file}`
    await download.saveAs(path)
    const content = await readFile(path)
    if (file.endsWith('.pdf')) { assert.equal(content.subarray(0, 5).toString(), '%PDF-'); return null }
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(content)
    return Object.fromEntries(workbook.worksheets.map((sheet) => [sheet.name.replace(/^\d+ /, ''), sheet.getSheetValues().slice(1).map((row) => row.slice(1))]))
  }

  await open('Tesouraria')
  await main.getByText('501 movimentações').waitFor()
  let sheets = await exported('Excel completo', 'gmac-tesouraria.xlsx')
  assert.equal(sheets.Movimentações.length, 502, 'the 501 movements, not only the 20 of the page')
  assert.equal(sheets.Movimentações.filter((row) => row[2] === 'Entrada').length, 1)
  await main.getByRole('textbox', { name: 'Busca rápida' }).fill('frete')
  await main.getByText('30 movimentações').waitFor()
  await main.getByRole('button', { name: 'ID', exact: true }).click()
  const listed = await main.locator('.treasury-table tbody .payable-id').allInnerTexts()
  sheets = await exported('Excel completo', 'gmac-tesouraria.xlsx')
  assert.equal(sheets.Movimentações.length, 31, 'the search of the screen')
  assert.deepEqual(sheets.Movimentações.slice(1, 21).map((row) => row[1]), listed, 'the order of the screen')
  assert.ok(sheets.Informações.some((row) => /Busca: frete/.test(row[1])))
  sheets = await exported('Excel resumo', 'gmac-tesouraria-resumo.xlsx')
  assert.deepEqual([sheets.Resumo.length, sheets.Resumo.at(-1)[0], sheets.Resumo.at(-1)[5]], [32, 'TOTAL', 3000])
  await exported('PDF', 'gmac-tesouraria.pdf')
  await button.click()
  await page.screenshot({ path: 'test-results/finance-export/tesouraria.png' })
  await page.keyboard.press('Escape')
  await main.getByRole('textbox', { name: 'Busca rápida' }).fill('nada disso existe')
  await main.getByText('0 movimentações').waitFor()
  assert.ok(await button.isDisabled(), 'nothing to export')

  await open('Fluxo de caixa')
  await main.getByText('501 movimentações').first().waitFor()
  sheets = await exported('Excel completo', 'gmac-fluxo-de-caixa.xlsx')
  assert.equal(sheets.Movimentações.length, 502)
  assert.deepEqual(sheets['Total do dia'][1].slice(1), [90000, 50000, 40000])
  assert.deepEqual(Object.keys(sheets), ['Movimentações', 'Total do dia', 'Custos por classificação', 'Receitas por classificação', 'Informações'])
  await main.getByRole('button', { name: /^Entradas/ }).click()
  sheets = await exported('Excel resumo', 'gmac-fluxo-de-caixa-resumo.xlsx')
  assert.deepEqual([sheets.Resumo.length, sheets.Resumo.at(-1)[4]], [3, 90000])
  await exported('PDF', 'gmac-fluxo-de-caixa.pdf')
  await page.screenshot({ path: 'test-results/finance-export/fluxo.png' })

  await open('Business Intelligence')
  await main.getByText('500 contas').first().waitFor()
  sheets = await exported('Excel completo', 'gmac-business-intelligence.xlsx')
  assert.equal(sheets.Contas.length, 501)
  assert.deepEqual(sheets['Gastos por fornecedor'][1], ['Aço Bahia Distribuidora', 500, 50000])
  sheets = await exported('Excel resumo', 'gmac-business-intelligence-resumo.xlsx')
  assert.deepEqual([sheets.Resumo.length, sheets.Resumo.at(-1)[6]], [502, 50000])
  await exported('PDF', 'gmac-business-intelligence.pdf')
  await page.screenshot({ path: 'test-results/finance-export/bi.png' })

  const registry = items.length
  await open('Classificações')
  await main.getByText(`${registry} classificações`).first().waitFor()
  sheets = await exported('Excel completo', 'gmac-classificacoes.xlsx')
  assert.equal(sheets.Classificações.length, registry + 1)
  const group = main.getByLabel('Filtrar por grupo de contas')
  await group.selectOption({ index: 1 })
  const codes = await main.locator('.account-plan-table tbody td.account-plan-code').allInnerTexts()
  sheets = await exported('Excel resumo', 'gmac-classificacoes-resumo.xlsx')
  assert.deepEqual(sheets.Resumo.slice(1, -1).map((row) => row[0]), codes, 'the group chosen on the screen')
  await exported('PDF', 'gmac-classificacoes.pdf')
  await page.screenshot({ path: 'test-results/finance-export/classificacoes.png' })

  await open('Grupos de contas')
  const groups = await main.locator('.account-plan-table tbody tr').count()
  sheets = await exported('Excel completo', 'gmac-grupos-de-contas.xlsx')
  assert.deepEqual([sheets['Grupos de contas'].length, sheets.Classificações.length], [groups + 1, registry + 1])
  await exported('Excel resumo', 'gmac-grupos-de-contas-resumo.xlsx')
  await exported('PDF', 'gmac-grupos-de-contas.pdf')
  await main.getByRole('button', { name: 'Código', exact: true }).click()
  assert.equal(await main.locator('.account-plan-table tbody tr').count(), groups, 'the titles still sort the groups')

  // Celular: o botão e a lista de opções cabem na tela.
  await page.setViewportSize({ width: 390, height: 800 })
  for (const name of ['Tesouraria', 'Fluxo de caixa', 'Business Intelligence', 'Classificações']) {
    await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
    await open(name)
    if (name === 'Tesouraria') await main.getByRole('button', { name: 'Limpar filtros' }).click()
    await button.click()
    const box = await main.locator('.excel-menu-list').boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `${name}: ${JSON.stringify(box)}`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: sem rolagem lateral`)
    await page.screenshot({ path: `test-results/finance-export/celular-${name.split(' ')[0].toLowerCase()}.png` })
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
  console.log('Exportar da Gestão Financeira: OK')
} finally {
  await browser.close()
  await fixture.close()
}
