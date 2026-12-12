import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import sharp from 'sharp'
import { unzipSync, strFromU8 } from 'fflate'
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType } from 'docx'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Ferramentas PDF (2026-12-10), below Configurações: each tool on the screen with files made here, and what was
// downloaded checked (pages, order, text, password, .zip, .docx). Unir with a page dragged, Editar (a line typed over,
// a page deleted), Separar (with a page dragged first), Ocultar, Proteger, Numerar, Marca d'água, Comprimir, OCR and the four conversions.
// Screens in test-results/pdf-tools. Needs npm run build.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const shots = 'test-results/pdf-tools'
const files = path.resolve(shots, 'files'), downloads = path.resolve(shots, 'downloads')
await rm(shots, { recursive: true, force: true })
await mkdir(files, { recursive: true })
await mkdir(downloads, { recursive: true })

// ---- the files the person picks -----------------------------------------------------------------------------------
async function samplePdf(name, pages, color) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold)
  for (let number = 1; number <= pages; number++) {
    const page = doc.addPage([595.28, 841.89])
    page.drawRectangle({ x: 40, y: 760, width: 515, height: 50, color })
    page.drawText(`Documento ${name} — página ${number}`, { x: 56, y: 778, size: 20, font: bold, color: rgb(1, 1, 1) })
    page.drawText('GMAC Metalúrgica Ltda — Relatório de serviços', { x: 56, y: 720, size: 14, font })
    page.drawText(`Cliente: João da Silva   CPF: 123.456.789-0${number}`, { x: 56, y: 690, size: 12, font })
    page.drawText('Valor total: R$ 12.345,67   Banco: Itaú  Ag. 1234  C/C 56789-0', { x: 56, y: 668, size: 12, font })
    for (let line = 0; line < 12; line++) page.drawText(`Linha ${line + 1}: corte, dobra e solda das peças da ordem de serviço ${number}.`, { x: 56, y: 620 - line * 22, size: 11, font })
  }
  await writeFile(path.join(files, `${name}.pdf`), await doc.save())
}
await samplePdf('A', 3, rgb(0.05, 0.3, 0.57))
await samplePdf('B', 2, rgb(0.76, 0.25, 0.05))
await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 30, g: 120, b: 90 } } })
  .composite([{ input: Buffer.from('<svg width="1200" height="800"><text x="80" y="420" font-size="120" font-family="Arial" fill="white">Foto de teste</text></svg>') }]).jpeg().toFile(path.join(files, 'foto.jpg'))
// A scan: the page is only a picture of the letters.
const scanSvg = `<svg width="1700" height="2200" xmlns="http://www.w3.org/2000/svg"><rect width="1700" height="2200" fill="#f7f5ef"/>
<text x="150" y="300" font-size="70" font-family="Arial" font-weight="bold">ORDEM DE SERVIÇO 2026</text>
<text x="150" y="450" font-size="48" font-family="Arial">Cliente: Metalúrgica Bahia</text>
<text x="150" y="560" font-size="48" font-family="Arial">Peças cortadas e dobradas</text></svg>`
const scanDoc = await PDFDocument.create()
const scanImage = await scanDoc.embedJpg(await sharp(Buffer.from(scanSvg)).jpeg({ quality: 90 }).toBuffer())
scanDoc.addPage([612, 792]).drawImage(scanImage, { x: 0, y: 0, width: 612, height: 792 })
await writeFile(path.join(files, 'digitalizado.pdf'), await scanDoc.save())
const word = new Document({ sections: [{ children: [
  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Proposta comercial GMAC')] }),
  new Paragraph({ children: [new TextRun('Apresentamos a proposta para o '), new TextRun({ text: 'corte a laser', bold: true }), new TextRun(' e a '), new TextRun({ text: 'dobra', italics: true }), new TextRun(' das peças.')] }),
  new Paragraph({ text: 'Chapas de aço carbono', bullet: { level: 0 } }),
  new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [
    new TableRow({ children: [new TableCell({ children: [new Paragraph('Descrição')] }), new TableCell({ children: [new Paragraph('Valor')] })] }),
    new TableRow({ children: [new TableCell({ children: [new Paragraph('Corte e dobra')] }), new TableCell({ children: [new Paragraph('R$ 4.500,00')] })] }),
  ] }),
  new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun('Feira de Santana, 10 de dezembro de 2026.')] }),
] }] })
await writeFile(path.join(files, 'proposta.docx'), await Packer.toBuffer(word))

// ---- reading what was downloaded ----------------------------------------------------------------------------------
async function pdfText(bytes, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 })
  const doc = await task.promise
  const pages = []
  for (let number = 1; number <= doc.numPages; number++) pages.push((await (await doc.getPage(number)).getTextContent()).items.map((item) => item.str).join(' ').replace(/\s+/g, ' '))
  await task.destroy()
  return pages
}

const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const shot = (name) => page.screenshot({ path: `${shots}/${name}.png` })
async function choose(trigger, names) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), trigger()])
  await chooser.setFiles(names.map((name) => path.isAbsolute(name) ? name : path.join(files, name)))
}
async function download(trigger) {
  const [item] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), trigger()])
  const target = path.join(downloads, item.suggestedFilename())
  await item.saveAs(target)
  return { name: item.suggestedFilename(), path: target, bytes: await readFile(target) }
}
// One click, several files: every download that starts, until there are `count` of them and no other one comes.
async function downloadMany(trigger, count) {
  const items = [], onDownload = (item) => items.push(item)
  page.on('download', onDownload)
  await trigger()
  for (let waited = 0; items.length < count && waited < 90000; waited += 100) await page.waitForTimeout(100)
  await page.waitForTimeout(900)
  page.off('download', onDownload)
  assert.equal(items.length, count)
  const saved = {}
  for (const item of items) { const target = path.join(downloads, item.suggestedFilename()); await item.saveAs(target); saved[item.suggestedFilename()] = await readFile(target) }
  return saved
}
const tool = (name) => page.getByRole('button', { name: new RegExp(name) })
// Drags the thumbnail at `from` onto the one at `to` with the mouse (as a person does).
async function dragThumb(thumbs, from, to) {
  const start = await thumbs.nth(from).boundingBox(), end = await thumbs.nth(to).boundingBox()
  await page.mouse.move(start.x + start.width * 0.3, start.y + start.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(start.x + start.width * 0.3 + 20, start.y + start.height * 0.4, { steps: 4 })
  await page.mouse.move(end.x + end.width * 0.7, end.y + end.height * 0.4, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(400)
}
const home = () => page.getByRole('button', { name: 'Ferramentas', exact: true }).click()

try {
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  // Right below Configurações in the side menu.
  const menu = await page.locator('.sidebar').innerText()
  assert.ok(menu.indexOf('Ferramentas PDF') > menu.indexOf('Configurações'), 'Ferramentas PDF logo abaixo de Configurações')
  await openSidebarItem(page, 'Ferramentas PDF')
  await page.getByRole('heading', { name: 'Ferramentas PDF', level: 1 }).waitFor()
  for (const name of ['Unir PDF', 'Separar PDF', 'Editar PDF', 'Ocultar informações', 'Proteger PDF', 'Converter arquivos', 'Comprimir PDF', 'Numerar páginas', "Marca d'água", 'Reconhecer texto']) await tool(name).waitFor()
  await shot('01-inicio')

  // ---- Unir: three files, the first page dragged to the third place ----
  await choose(() => tool('Unir PDF').click(), ['A.pdf', 'B.pdf', 'foto.jpg'])
  await page.getByText('6 páginas no PDF final').waitFor({ timeout: 30000 })
  const thumbs = page.locator('.pdf-grid .pdf-thumb')
  await thumbs.nth(5).locator('canvas, img').first().waitFor()
  await dragThumb(thumbs, 0, 2)
  await shot('02-unir-arrastado')
  const merged = await download(() => page.getByRole('button', { name: 'Baixar PDF unido' }).click())
  const mergedPages = await pdfText(merged.bytes)
  assert.equal(mergedPages.length, 6)
  assert.deepEqual(mergedPages.slice(0, 5).map((text) => text.match(/Documento . — página \d/)[0]), ['Documento A — página 2', 'Documento A — página 3', 'Documento A — página 1', 'Documento B — página 1', 'Documento B — página 2'])
  assert.equal(mergedPages[5].trim(), '', 'a foto vira a última página')
  await home()

  // ---- Editar: a line typed over (same font), a page deleted ----
  await choose(() => tool('Editar PDF').click(), ['A.pdf'])
  await page.locator('.pdf-edit-line[aria-label^="Editar: GMAC"]').first().click()
  await page.locator('.pdf-line-editable').waitFor()
  await page.keyboard.press('End')
  await page.keyboard.type(' (revisado)')
  await shot('03-editar-linha')
  await page.keyboard.press('Enter')
  await page.locator('.pdf-line-editable').waitFor({ state: 'detached' })
  await page.locator('.pdf-editor-pages .pdf-thumb').nth(1).getByRole('button', { name: 'Excluir a página' }).click()
  await page.locator('.pdf-editor-pages .pdf-thumb').nth(2).waitFor({ state: 'detached' })
  await shot('04-editar-pagina-excluida')
  const edited = await download(() => page.getByRole('button', { name: 'Baixar PDF', exact: true }).click())
  const editedPages = await pdfText(edited.bytes)
  assert.equal(editedPages.length, 2)
  assert.match(editedPages[0], /GMAC Metalúrgica Ltda — Relatório de serviços \(revisado\)/)
  assert.match(editedPages[0], /página 1/)
  assert.match(editedPages[1], /página 3/)
  await home()

  // ---- Separar: page 1 dragged to the end before cutting (it joins the part it is dropped in), then chosen pages ----
  await choose(() => tool('Separar PDF').click(), ['A.pdf'])
  await page.locator('.pdf-parts li').nth(1).waitFor({ timeout: 30000 })
  const splitThumbs = page.locator('.pdf-grid .pdf-thumb')
  await splitThumbs.nth(2).locator('canvas, img').first().waitFor()
  await dragThumb(splitThumbs, 0, 2)
  assert.deepEqual(await page.locator('.pdf-grid .pdf-thumb-source').allInnerTexts(), ['p. 2', 'p. 3', 'p. 1'])
  assert.deepEqual(await page.locator('.pdf-parts li span').allInnerTexts(), ['página 1 · 1 página', 'páginas 2 a 3 · 2 páginas'])
  await page.getByRole('button', { name: 'Voltar à ordem original' }).waitFor()
  await shot('05-separar-ordem')
  // One click, the two PDFs, no .zip; "Em um .zip" has the same two files.
  const partPages = async (parts, suffix) => (await pdfText(parts[Object.keys(parts).find((name) => name.endsWith(suffix))])).map((text) => text.match(/página \d/)[0])
  const direct = await downloadMany(() => page.getByRole('button', { name: 'Baixar as 2 partes', exact: true }).click(), 2)
  await page.locator('.pdf-done').filter({ hasText: 'Baixado: 2 arquivos.' }).waitFor()
  await shot('05-separar-baixado')
  const zip = await download(() => page.getByRole('button', { name: 'Em um .zip' }).click())
  assert.match(zip.name, /\(separado\)\.zip$/)
  const zipped = unzipSync(new Uint8Array(zip.bytes))
  assert.deepEqual(Object.keys(zipped).sort(), Object.keys(direct).sort())
  for (const parts of [direct, zipped]) {
    assert.deepEqual(await partPages(parts, '(página 1).pdf'), ['página 2'])
    assert.deepEqual(await partPages(parts, '(páginas 2-3).pdf'), ['página 3', 'página 1'])
  }
  // Extrair keeps the order on the screen: the 1st and 3rd thumbnails are pages 2 and 1.
  await page.getByRole('tab', { name: 'Extrair páginas' }).click()
  await page.locator('.pdf-thumb-page').nth(0).click()
  await page.getByRole('button', { name: /Baixar 1 página em um PDF/ }).waitFor()
  assert.equal(await page.getByRole('button', { name: /Um PDF por página|\.zip/ }).count(), 0)
  await page.locator('.pdf-thumb-page').nth(2).click()
  await shot('06-separar-extrair')
  const picked = await download(() => page.getByRole('button', { name: /Baixar 2 páginas em um PDF/ }).click())
  assert.deepEqual((await pdfText(picked.bytes)).map((text) => text.match(/página \d/)[0]), ['página 2', 'página 1'])
  const singles = await downloadMany(() => page.getByRole('button', { name: 'Um PDF por página' }).click(), 2)
  assert.deepEqual(Object.keys(singles).map((name) => name.match(/\(.*\)/)[0]), ['(página 1)', '(página 3)'])
  await home()

  // ---- Ocultar informações: CPF, values and bank data out of the file ----
  await choose(() => tool('Ocultar informações').click(), ['A.pdf'])
  await page.getByRole('button', { name: 'Procurar e marcar' }).click()
  await page.locator('.pdf-mark').first().waitFor({ timeout: 30000 })
  await shot('06-ocultar-marcas')
  await page.getByRole('button', { name: /Aplicar \d+ tarjas e baixar/ }).click()
  const redacted = await download(() => page.getByRole('button', { name: 'Aplicar e baixar' }).click())
  const redactedText = (await pdfText(redacted.bytes)).join(' ')
  for (const gone of ['123.456.789-01', '12.345,67', '1234', '56789-0']) assert.ok(!redactedText.includes(gone), `${gone} ainda está no PDF`)
  assert.match(redactedText, /Cliente: João da Silva/)
  await home()

  // ---- Proteger: password, then the protected file opened and the password removed ----
  await choose(() => tool('Proteger PDF').click(), ['B.pdf'])
  await page.getByLabel('Senha', { exact: true }).fill('gmac2026')
  await page.getByLabel('Repita a senha').fill('gmac2026')
  const locked = await download(() => page.getByRole('button', { name: 'Proteger e baixar' }).click())
  await assert.rejects(pdfText(locked.bytes))
  assert.equal((await pdfText(locked.bytes, 'gmac2026')).length, 2)
  await home()
  await choose(() => tool('Proteger PDF').click(), [locked.path])
  const ask = page.getByRole('dialog', { name: 'PDF protegido por senha' })
  await ask.getByLabel('Senha').fill('errada')
  await ask.getByRole('button', { name: 'Abrir' }).click()
  await ask.getByText('Senha incorreta').waitFor()
  await ask.getByLabel('Senha').fill('gmac2026')
  await ask.getByRole('button', { name: 'Abrir' }).click()
  const unlocked = await download(() => page.getByRole('button', { name: 'Baixar sem senha' }).click())
  assert.equal((await pdfText(unlocked.bytes)).length, 2)
  await home()

  // ---- Numerar páginas and Marca d'água ----
  await choose(() => tool('Numerar páginas').click(), ['A.pdf'])
  await page.locator('.pdf-stamp-preview canvas').waitFor()
  const numbered = await download(() => page.getByRole('button', { name: 'Aplicar e baixar' }).click())
  assert.equal((await pdfText(numbered.bytes)).filter((text, index) => new RegExp(`\\b${index + 1}\\b`).test(text.slice(-12))).length, 3, 'número em cada página')
  await home()
  await choose(() => tool("Marca d'água").click(), ['A.pdf'])
  await page.locator('.pdf-stamp-preview canvas').waitFor()
  await shot('07-marca-dagua')
  const watermarked = await download(() => page.getByRole('button', { name: 'Aplicar e baixar' }).click())
  assert.ok((await pdfText(watermarked.bytes)).every((text) => /CONFIDENCIAL/.test(text)))
  await home()

  // ---- Comprimir and Reconhecer texto (OCR) on the scan ----
  await choose(() => tool('Comprimir PDF').click(), ['digitalizado.pdf'])
  const compressed = await download(() => page.getByRole('button', { name: 'Comprimir e baixar' }).click())
  assert.ok(compressed.bytes.length < (await readFile(path.join(files, 'digitalizado.pdf'))).length, 'arquivo menor')
  await home()
  await choose(() => tool('Reconhecer texto').click(), ['digitalizado.pdf'])
  const searchable = await download(() => page.getByRole('button', { name: 'Reconhecer e baixar' }).click())
  assert.match((await pdfText(searchable.bytes))[0], /ORDEM DE SERVI[ÇC]O 2026/)
  await shot('08-ocr')
  await home()

  // ---- Converter ----
  const back = () => page.getByRole('button', { name: 'Converter', exact: true }).click()
  await tool('Converter arquivos').click()
  await tool('Word para PDF').waitFor()
  await shot('09-converter')
  const fromWord = await download(() => choose(() => tool('Word para PDF').click(), ['proposta.docx']))
  const fromWordText = (await pdfText(fromWord.bytes)).join(' ')
  for (const expected of ['Proposta comercial GMAC', 'corte a laser', 'Corte e dobra', 'R$ 4.500,00', 'Feira de Santana']) assert.ok(fromWordText.includes(expected), `falta "${expected}" no PDF`)
  await page.locator('.pdf-grid canvas').first().waitFor()
  await shot('10-word-para-pdf')
  await back()
  const toWord = await download(() => choose(() => tool('PDF para Word').click(), ['A.pdf']))
  assert.match(toWord.name, /\.docx$/)
  const documentXml = strFromU8(unzipSync(new Uint8Array(toWord.bytes))['word/document.xml'])
  for (const expected of ['GMAC Metalúrgica Ltda — Relatório de serviços', 'CPF: 123.456.789-01', 'Documento A — página 3']) assert.ok(documentXml.includes(expected), `falta "${expected}" no Word`)
  assert.equal(documentXml.match(/<w:sectPr/g).length, 3, 'uma seção por página')
  await back()
  await choose(() => tool('PDF para Word').click(), ['digitalizado.pdf'])
  const scanToWord = await download(() => page.getByRole('button', { name: 'Reconhecer o texto e converter' }).click())
  assert.match(strFromU8(unzipSync(new Uint8Array(scanToWord.bytes))['word/document.xml']), /ORDEM DE SERVI[ÇC]O/)
  await back()
  await choose(() => tool('Imagens para PDF').click(), ['foto.jpg'])
  const fromImages = await download(() => page.getByRole('button', { name: 'Baixar PDF' }).click())
  const [imagePage] = (await PDFDocument.load(fromImages.bytes)).getPages()
  assert.ok(imagePage.getWidth() > imagePage.getHeight(), 'foto deitada, página deitada')
  await back()
  await choose(() => tool('PDF para imagens').click(), ['B.pdf'])
  await page.locator('.pdf-grid canvas').first().waitFor()
  const pictures = await downloadMany(() => page.getByRole('button', { name: /Baixar as imagens/ }).click(), 2)
  assert.deepEqual(Object.keys(pictures).map((name) => path.extname(name)), ['.png', '.png'])
  const picturesZip = await download(() => page.getByRole('button', { name: 'Em um .zip' }).click())
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(picturesZip.bytes))).sort(), Object.keys(pictures).sort())

  assert.deepEqual(errors, [])
  console.log('Ferramentas PDF: telas em test-results/pdf-tools')
} catch (error) {
  await shot('zz-falha').catch(() => {})
  throw error
} finally {
  await browser.close()
  await fixture.close?.()
}
