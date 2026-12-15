import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'

// Ofertas de serviços (2026-12-15): the field Data left (a day is found by the search, 11/10/2026); "Exportar" opens
// PDF completo, PDF simplificado and PNG, with no line below them, and exports the list with its tab, search and order;
// the title of the offer and each of its items take one line, cut with "...", the whole text on the mouse. Fictitious data.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const folder = 'test-results/offer-list-export'
await mkdir(folder, { recursive: true })
const today = todayBahia()
const shiftDay = (day, days) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
const br = (day) => day.split('-').reverse().join('/')
const create = async (fields) => {
  const result = await fixture.adminRequest('/offers', 'POST', { ...offerDraft, deadline: shiftDay(today, 30), ...fields })
  assert.equal(result.status, 201, JSON.stringify(result.data))
  return result.data.item
}
const pdfText = async (path) => {
  const document = await getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true }).promise
  let text = ''
  for (let number = 1; number <= document.numPages; number++) text += ` ${(await (await document.getPage(number)).getTextContent()).items.map((item) => item.str).join(' ')}`
  return text
}
const longTitle = 'Recuperação de um rolo de laminação com troca de mancais, usinagem completa das pontas e balanceamento dinâmico'

try {
  const long = await create({ service: longTitle, requestedAt: shiftDay(today, -40), items: [{ service: 'Mancal bipartido do lado acionado com bucha de bronze e retentor novo', quantity: 2 }, { service: 'Eixo intermediário do redutor com chaveta e rolamentos', quantity: 1 }] })
  const proposed = await create({ service: 'Eixo de exportação', company: 'Cliente da proposta', requestedAt: shiftDay(today, -10) })
  const review = await create({ service: 'Bucha de exportação', company: 'Alfa cliente', requestedAt: shiftDay(today, -5) })
  await fixture.mutateStore((store) => { store.offers.find((item) => item.id === proposed.id).status = 'proposed' })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  const rows = page.locator('.offers-table-row:not(.offers-table-header)')
  await rows.first().waitFor()
  const codes = async () => (await rows.locator('.offer-piece > span:not(.work-number)').allInnerTexts()).map((text) => text.trim()).filter((text) => /^OF-/.test(text))

  // No field Data: the toolbar has the filters, Exportar and Inserir oferta.
  assert.equal(await page.locator('.offers-board-toolbar input[type="date"]').count(), 0)
  assert.equal(await page.locator('.offers-board-toolbar').getByText('Data', { exact: true }).count(), 0)
  await page.locator('.offers-board-toolbar').getByRole('button', { name: 'Inserir oferta' }).waitFor()

  // The title in one line, cut with "...", the whole text on the mouse. The items stay off the row (2026-12-15):
  // only "3 itens" in Quantidade.
  const longRow = rows.filter({ hasText: long.code })
  const name = longRow.locator('.offer-piece-name')
  assert.equal(await longRow.locator('.offer-piece-title').getAttribute('title'), longTitle.toLocaleUpperCase('pt-BR'))
  const line = async (locator) => locator.evaluate((element) => {
    const style = getComputedStyle(element)
    return { cut: element.scrollWidth > element.clientWidth, ellipsis: style.textOverflow, wrap: style.whiteSpace, height: element.getBoundingClientRect().height, size: parseFloat(style.fontSize) }
  })
  const title = await line(name)
  assert.deepEqual([title.cut, title.ellipsis, title.wrap], [true, 'ellipsis', 'nowrap'], JSON.stringify(title))
  assert.ok(title.height < title.size * 2, `one line: ${JSON.stringify(title)}`)
  assert.equal(await longRow.locator('.offer-item-lines, .offer-item-text').count(), 0, 'no item list on the row')
  assert.match(await longRow.locator('[data-label="Quantidade"]').innerText(), /^3 itens/i)
  await page.screenshot({ path: `${folder}/lista-claro.png` })

  // A day in the search, in the place of the field Data.
  const search = page.getByLabel('Buscar ofertas', { exact: true })
  await search.fill(br(shiftDay(today, -40)))
  await page.waitForFunction(() => document.querySelectorAll('.offers-table-row:not(.offers-table-header)').length === 1)
  assert.deepEqual(await codes(), [long.code])
  await search.fill('')
  await page.waitForFunction(() => document.querySelectorAll('.offers-table-row:not(.offers-table-header)').length >= 3)

  // Exportar: three options, no line below them.
  const exportButton = page.locator('.offers-export').getByRole('button', { name: 'Exportar' })
  await exportButton.click()
  const menu = page.getByRole('menu', { name: 'Exportar' })
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['PDF completo', 'PDF simplificado', 'PNG'])
  assert.equal(await menu.locator('small').count(), 0)
  await page.screenshot({ path: `${folder}/menu-exportar.png` })
  await page.keyboard.press('Escape')
  const exported = async (option) => {
    await exportButton.click()
    const [download] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: option, exact: true }).click()])
    await page.locator('.offers-export').getByRole('button', { name: 'Exportar' }).waitFor()
    return download
  }

  // With the tab Propostas, only the proposals.
  await page.locator('.offer-filters').getByRole('button', { name: /^Propostas/ }).click()
  assert.deepEqual(await codes(), [proposed.code])
  const simple = await exported('PDF simplificado')
  assert.equal(simple.suggestedFilename(), 'Ofertas de serviços (simplificado).pdf')
  await simple.saveAs(`${folder}/simplificado.pdf`)
  const simpleText = await pdfText(`${folder}/simplificado.pdf`)
  assert.ok(simpleText.includes(proposed.code) && !simpleText.includes(review.code) && !simpleText.includes(long.code), simpleText)
  assert.match(simpleText, /Filtro: Propostas/)
  await page.locator('.offer-filters').getByRole('button', { name: /^Propostas/ }).click()

  // In the order of the column chosen (Cliente, then reversed), with the search.
  const header = page.locator('.offers-table-header').getByRole('button', { name: 'Cliente' })
  await header.click()
  await header.click()
  const shown = await codes()
  assert.ok(shown.length >= 3)
  const full = await exported('PDF completo')
  assert.equal(full.suggestedFilename(), 'Ofertas de serviços.pdf')
  await full.saveAs(`${folder}/completo.pdf`)
  const fullText = await pdfText(`${folder}/completo.pdf`)
  const positions = shown.map((code) => fullText.indexOf(code))
  assert.ok(positions.every((at) => at >= 0), 'every offer of the list')
  assert.deepEqual([...positions].sort((left, right) => left - right), positions, 'in the order of the screen')
  assert.match(fullText, /Ordem: Cliente \(decrescente\)/)
  for (const value of ['MANCAL BIPARTIDO', 'Descrição da oferta', 'CLIENTE DA PROPOSTA']) assert.ok(fullText.includes(value), value)

  const started = Date.now(), picture = await exported('PNG')
  console.log(`PNG em 4K: ${Date.now() - started} ms`)
  assert.equal(picture.suggestedFilename(), 'Ofertas de serviços.png')
  await picture.saveAs(`${folder}/lista.png`)
  assert.equal((await readFile(`${folder}/lista.png`)).readUInt32BE(16), 3840, 'the picture is 4K wide')

  // Nothing on the list: nothing to export.
  await search.fill('nenhuma oferta tem isto')
  await page.waitForFunction(() => document.querySelectorAll('.offers-table-row:not(.offers-table-header)').length === 0)
  assert.equal(await exportButton.isDisabled(), true)
  await search.fill('')

  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await exportButton.click()
  await page.screenshot({ path: `${folder}/lista-escuro.png` })
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  for (const [label, size] of [['largo', { width: 1920, height: 1080 }], ['tablet', { width: 1004, height: 628 }], ['celular', { width: 390, height: 844 }]]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(200)
    const box = await rows.filter({ hasText: long.code }).locator('.offer-piece-name').boundingBox()
    assert.ok(box.height < 40, `${label}: the title in one line (${box.height})`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1) || label === 'tablet', `${label}: nothing past the right edge`)
    await page.screenshot({ path: `${folder}/lista-${label}.png` })
    // The accents of the capitals (Ã, Ç) inside the cut line, seen up close.
    await rows.filter({ hasText: long.code }).locator('.offer-piece').screenshot({ path: `${folder}/titulo-${label}.png`, scale: 'device' })
  }
  await page.locator('.offers-export').scrollIntoViewIfNeeded()
  await exportButton.click()
  await page.screenshot({ path: `${folder}/menu-celular.png` })
  const menuBox = await menu.boundingBox()
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 391, 'the menu inside the phone screen')
  assert.deepEqual(errors, [])
  console.log('offer-list-export: ok')
} finally {
  await browser.close()
  await fixture.close()
}
