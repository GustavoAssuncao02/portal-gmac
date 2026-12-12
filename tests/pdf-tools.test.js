import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts, rgb, beginText, endText, setFontAndSize, setTextMatrix, showText } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import PDFKit from 'pdfkit'
import sharp from 'sharp'
import { unzipSync, strFromU8 } from 'fflate'
import { init } from '@embedpdf/pdfium'
import { createEngine } from '../src/pdfTools/engine/core.js'
import { createSubsetter, FONT_FILES } from '../src/pdfTools/engine/fonts.js'
import { buildLines, looksScanned, hasOcrLayer } from '../src/pdfTools/edit/lines.js'
import { DETECTORS, findIn, searchPattern } from '../src/pdfTools/redact/findText.js'
import { pdfToWord } from '../src/pdfTools/convert/pdfToWord.js'

// Ferramentas PDF (2026-12-10): the engine that runs in the browser's worker (PDFium + the free fonts), here in Node with
// the same files. Unir/Separar/Editar páginas, editing a line keeping the PDF's font, a letter no font has, Ocultar
// informações (the text is gone, not only covered), Proteger, Numerar/Marca d'água, images to PDF with the OCR layer,
// Word to PDF's page builder and PDF to Word (a real .docx: text, columns on tabs, page sizes, the drawing behind).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const P = await init({ wasmBinary: await readFile(path.join(root, 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm')) })
P.PDFiumExt_Init()
const { instance } = await WebAssembly.instantiate(await readFile(path.join(root, 'node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm')))
const fonts = new Map()
const E = createEngine(P, {
  subset: createSubsetter(instance.exports),
  fontBytes: async (key) => { if (!fonts.has(key)) fonts.set(key, new Uint8Array(await readFile(new URL(FONT_FILES[key])))); return fonts.get(key) },
})

// The text of each page as another reader (pdf.js) sees it.
async function textOf(bytes, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 })
  const doc = await task.promise
  const pages = []
  for (let number = 1; number <= doc.numPages; number++) pages.push((await (await doc.getPage(number)).getTextContent()).items.map((item) => item.str).join(''))
  await task.destroy()
  return pages
}
const flat = (text) => text.replace(/\s+/g, ' ')

async function pagesPdf(count, label = 'Página') {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let number = 1; number <= count; number++) doc.addPage([595, 842]).drawText(`${label} ${number}`, { x: 50, y: 780, size: 20, font })
  return doc.save()
}

test('Unir e Separar: páginas de dois PDFs na ordem escolhida, girada quando pedido', async () => {
  const a = E.open(await pagesPdf(3, 'Proposta')), b = E.open(await pagesPdf(2, 'Anexo'))
  const merged = E.compose([{ id: b, index: 1 }, { id: a, index: 0 }, { id: a, index: 2, rotate: 1 }])
  const bytes = E.save(merged)
  assert.deepEqual((await textOf(bytes)).map(flat), ['Anexo 2', 'Proposta 1', 'Proposta 3'])
  assert.deepEqual(E.info(merged).pages.map((page) => page.rotation), [0, 0, 1])
  // Separar: só as páginas escolhidas.
  const part = E.compose([{ id: a, index: 1 }])
  assert.deepEqual((await textOf(E.save(part))).map(flat), ['Proposta 2'])
  E.closeAll()
})

test('Editar › Páginas: reordenar e excluir sem perder o resto do documento', async () => {
  const id = E.open(await pagesPdf(4))
  const arranged = E.arrange(id, [{ id, index: 3 }, { id, index: 0 }, { id, index: 1, rotate: 2 }])
  assert.deepEqual((await textOf(E.save(arranged))).map(flat), ['Página 4', 'Página 1', 'Página 2'])
  assert.deepEqual(E.info(arranged).pages.map((page) => page.rotation), [0, 0, 2])
  E.closeAll()
})

test('Editar › Texto: a linha muda com a fonte do PDF e o resto da linha acompanha', async () => {
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const page = doc.addPage([595, 842])
  let x = 50
  for (const [text, font] of [['Cliente: ', regular], ['ARMAC', bold], [' — CNPJ 12.345.678/0001-90', regular]]) {
    page.drawText(text, { x, y: 700, size: 12, font })
    x += font.widthOfTextAtSize(text, 12)
  }
  const id = E.open(await doc.save())
  const lines = buildLines(E.pageObjects(id, 0))
  assert.equal(lines.length, 1)
  assert.equal(lines[0].text.replace(/\s+/g, ' '), 'Cliente: ARMAC — CNPJ 12.345.678/0001-90')
  const runs = lines[0].runs
  assert.equal(runs.length, 3)
  // The space between the edited word and the rest of the line, as seen.
  const gapOf = (objects, word) => objects.find((object) => object.text?.includes('CNPJ')).bounds[0] - objects.find((object) => object.text?.includes(word)).bounds[2]
  const gap = gapOf(E.pageObjects(id, 0).objects, 'ARMAC')
  const result = await E.editLine(id, 0, runs.map((run, index) => ({ indices: run.indices, text: index === 1 ? 'GMAC METALÚRGICA' : run.text, changed: index === 1 })))
  assert.deepEqual(result, { fonts: ['original'], missing: [] })
  const after = E.pageObjects(id, 0).objects
  const edited = after.find((object) => object.text?.includes('GMAC'))
  assert.equal(edited.font.name.replace(/^.*\+/, ''), 'Helvetica-Bold', 'a fonte do PDF fica')
  assert.ok(Math.abs(gapOf(after, 'GMAC') - gap) < 0.1, `o resto da linha não acompanhou: espaço de ${gap.toFixed(1)} pt virou ${gapOf(after, 'GMAC').toFixed(1)} pt`)
  assert.equal(flat((await textOf(E.save(id)))[0]), 'Cliente: GMAC METALÚRGICA — CNPJ 12.345.678/0001-90')
  E.closeAll()
})

test('Editar › Texto: fonte embutida e cortada, letra nova e símbolo que nenhuma fonte tem', async () => {
  const kit = new PDFKit({ size: 'A4' })
  const chunks = []
  kit.on('data', (chunk) => chunks.push(chunk))
  const done = new Promise((resolve) => kit.on('end', resolve))
  kit.font(path.join(root, 'src/pdfTools/fonts/LiberationSans-Regular.ttf')).fontSize(11).text('Quantidade: 10 peças', 50, 90)
  kit.end()
  await done
  const id = E.open(Buffer.concat(chunks))
  const find = () => E.pageObjects(id, 0).objects.find((object) => object.text?.includes('Quantidade'))
  // Only letters the cut-down font already has: the PDF's font is kept.
  assert.equal((await E.editText(id, 0, [find().index], 'Quantidade: 01 peças')).font, 'original')
  // New letters: the free font with the same widths (Liberation Sans for Arial), nothing left out.
  assert.deepEqual(await E.editText(id, 0, [find().index], 'Quantidade: 12 peças (urgente)'), { font: 'sans-regular', missing: [] })
  // A symbol no font of the editor has: written without it, and the screen is told which one.
  const result = await E.editText(id, 0, [find().index], 'Quantidade: 12 peças 😀')
  assert.deepEqual(result.missing, ['😀'])
  assert.equal(flat((await textOf(E.save(id)))[0]).trim(), 'Quantidade: 12 peças')
  E.closeAll()
})

test('Editar: texto novo e imagem', async () => {
  const id = E.open(await pagesPdf(1))
  await E.addText(id, 0, { left: 100, baseline: 200, text: 'Aprovado — ação', family: 'serif', bold: true, size: 16, color: [0, 100, 0] })
  const logo = await sharp({ create: { width: 40, height: 20, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer()
  E.addImage(id, 0, { bytes: new Uint8Array(logo), mime: 'image/png', left: 300, top: 300, width: 100, height: 50 })
  const objects = E.pageObjects(id, 0).objects
  const added = objects.find((object) => object.text === 'Aprovado — ação')
  assert.ok(added?.added && added.font.bold && added.font.family === 'serif')
  assert.ok(objects.some((object) => object.type === 'image' && object.added))
  assert.match(flat((await textOf(E.save(id)))[0]), /Aprovado — ação/)
  E.closeAll()
})

test('Ocultar informações: o CPF sai do arquivo e fica a tarja preta; o resto da linha fica', async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([595, 842])
  page.drawText('Nome: Fulano de Tal   CPF: 123.456.789-01', { x: 50, y: 700, size: 12, font })
  page.drawText('Agência: 1234-5  Conta corrente: 98765-0  Total R$ 1.234,56', { x: 50, y: 680, size: 12, font })
  const id = E.open(await doc.save())
  const { chars } = E.pageChars(id, 0)
  const pattern = (key) => DETECTORS.find((item) => item.key === key).pattern
  const found = ['cpf', 'bank', 'money'].flatMap((key) => findIn(chars, pattern(key)))
  assert.deepEqual(found.map((item) => item.text), ['123.456.789-01', '1234-5', '98765-0', 'R$ 1.234,56'])
  const rects = found.flatMap((item) => item.rects)
  E.redact(id, [{ page: 0, rects }])
  const bytes = E.save(id)
  const text = flat((await textOf(bytes))[0])
  for (const gone of ['123.456.789-01', '1234-5', '98765-0', '1.234,56']) assert.ok(!text.includes(gone), `${gone} ainda está no texto`)
  assert.match(text, /Nome: Fulano de Tal/)
  assert.match(text, /Agência:/)
  const check = E.open(bytes)
  assert.deepEqual(E.textInRects(check, [{ page: 0, rects }]), [])
  const shot = E.render(check, 0, { scale: 1 })
  const [l, b, r, t] = rects[0]
  const offset = (Math.round(842 - (b + t) / 2) * shot.width + Math.round((l + r) / 2)) * 4
  assert.deepEqual([...shot.pixels.slice(offset, offset + 3)], [0, 0, 0], 'tarja preta')
  E.closeAll()
})

test('Ocultar informações: a busca digitada acha com ou sem acento', () => {
  const pattern = searchPattern('acao concluida')
  assert.ok(pattern.test('AÇÃO CONCLUÍDA'))
})

test('Proteger PDF: pede a senha, recusa a errada e tira a senha conhecida', async () => {
  const id = E.open(await pagesPdf(1))
  const locked = E.protect(id, { password: 'gmac2026' })
  assert.throws(() => E.open(locked), (error) => error.code === 'password' && error.message === 'Este PDF está protegido por senha.')
  assert.throws(() => E.open(locked, 'errada'), (error) => error.code === 'password' && error.message === 'Senha incorreta.')
  await assert.rejects(textOf(locked))
  assert.deepEqual((await textOf(locked, 'gmac2026')).map(flat), ['Página 1'])
  const opened = E.open(locked, 'gmac2026')
  const free = E.unprotect(opened)
  assert.deepEqual((await textOf(free)).map(flat), ['Página 1'])
  E.closeAll()
})

test("Numerar páginas e Marca d'água", async () => {
  const id = E.open(await pagesPdf(3))
  E.pageNumbers(id, { format: 'Página {n} de {total}', position: 'bottom-right' })
  E.watermark(id, { text: 'CONFIDENCIAL', angle: 45 })
  const pages = (await textOf(E.save(id))).map(flat)
  pages.forEach((text, index) => {
    assert.match(text, new RegExp(`Página ${index + 1} de 3`))
    assert.match(text, /CONFIDENCIAL/)
  })
  // The watermark fits the page (the preview on the screen uses the same rule).
  const mark = E.pageObjects(id, 0).objects.find((object) => object.text === 'CONFIDENCIAL')
  const [l, b, r, t] = mark.bounds
  assert.ok(l >= 0 && b >= 0 && r <= 595 && t <= 842, `marca fora da página: ${mark.bounds.map(Math.round)}`)
  assert.ok(r - l > 595 * 0.5, 'marca grande o bastante')
  E.closeAll()
})

test('Converter › Imagens em PDF, com a camada de texto do OCR', async () => {
  const photo = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 230, g: 230, b: 230 } } }).jpeg({ quality: 80 }).toBuffer()
  const id = E.imagesToPdf([{ bytes: new Uint8Array(photo), mime: 'image/jpeg', width: 1200, height: 800 }], { page: 'a4', margin: 20 })
  const [page] = E.info(id).pages
  assert.deepEqual([Math.round(page.width), Math.round(page.height)], [842, 595], 'foto deitada, página deitada')
  assert.ok(looksScanned(E.pageObjects(id, 0)))
  assert.equal(E.addTextLayer(id, 0, [{ text: 'ORDEM', left: 100, right: 180, baseline: 120, size: 14 }, { text: 'SERVIÇO', left: 190, right: 280, baseline: 120, size: 14 }]), 2)
  const objects = E.pageObjects(id, 0)
  assert.ok(hasOcrLayer(objects))
  assert.match(flat((await textOf(E.save(id)))[0]), /ORDEM\s?SERVIÇO/)
  E.closeAll()
})

test('Converter › Word em PDF: a página montada vira texto de verdade, com as fontes de mesma largura', async () => {
  const built = await E.buildDocument([{
    width: 595, height: 842, items: [
      { type: 'rect', x: 40, y: 40, w: 515, h: 40, fill: [18, 58, 122] },
      { type: 'text', x: 50, baseline: 66, text: 'Proposta comercial — ação', family: 'sans', bold: true, size: 16, color: [255, 255, 255] },
      { type: 'text', x: 50, baseline: 120, text: 'Texto em Calibri 😀', family: 'calibri', size: 11 },
      { type: 'line', x1: 50, y1: 130, x2: 545, y2: 130, color: [0, 0, 0], width: 0.75 },
    ],
  }], { title: 'Proposta' })
  assert.deepEqual(built.missing, ['😀'])
  const text = flat((await textOf(E.save(built.id)))[0])
  assert.match(text, /Proposta comercial — ação/)
  assert.match(text, /Texto em Calibri/)
  const objects = E.pageObjects(built.id, 0).objects
  assert.equal(objects.find((object) => object.text?.startsWith('Proposta')).font.bold, true)
  assert.equal(objects.find((object) => object.text?.startsWith('Texto')).font.family, 'calibri')
  assert.equal(E.info(built.id).title, 'Proposta')
  E.closeAll()
})

test('Tamanho das letras como se vê (fonte 1 com escala 12, como alguns programas gravam)', async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([595, 842])
  const name = page.node.newFontDictionary(font.name, font.ref)
  page.pushOperators(beginText(), setFontAndSize(name, 1), setTextMatrix(12, 0, 0, 12, 50, 700), showText(font.encodeText('Escala')), endText())
  const id = E.open(await doc.save())
  const letter = E.pageChars(id, 0, { style: true }).chars.find((item) => item.char === 'E')
  assert.ok(Math.abs(letter.size - 12) < 0.01, `tamanho ${letter.size}`)
  E.closeAll()
})

// What the worker answers PDF para Word, with sharp in place of the browser's canvas.
async function encode(rgba, width, height, type) {
  const image = sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width, height, channels: 4 } })
  return new Uint8Array(await (type === 'image/png' ? image.png() : image.flatten({ background: '#ffffff' }).jpeg({ quality: 85 })).toBuffer())
}
async function request(method, args) {
  if (method === 'pageChars') return E.pageChars(...args)
  if (method === 'pageImages') {
    const out = []
    for (const image of E.pageImages(args[0], args[1])) out.push({ bounds: image.bounds, mime: 'image/png', bytes: await encode(image.rgba, image.width, image.height, 'image/png') })
    return out
  }
  if (method === 'background') {
    const drawn = E.background(...args)
    if (!drawn) return null
    const type = drawn.photo ? 'image/jpeg' : 'image/png'
    return { width: drawn.width, height: drawn.height, mime: type, bytes: await encode(drawn.pixels, drawn.width, drawn.height, type) }
  }
  throw new Error(`chamada inesperada ${method}`)
}
async function wordOf(id) {
  const blob = await pdfToWord(id, E.info(id).pages, null, request)
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  return { xml: strFromU8(files['word/document.xml']), media: Object.keys(files).filter((name) => name.startsWith('word/media/')) }
}
// The text of the .docx: tabs as \t, one paragraph per line.
const wordText = (xml) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<\/w:p>/g)].map((match) => match[1] ?? (match[0] === '<w:tab/>' ? '\t' : '\n')).join('')

test('Converter › PDF em Word: texto editável, colunas nas tabulações, tamanho de cada página e o desenho atrás', async () => {
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const first = doc.addPage([595, 842])
  first.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: rgb(0.07, 0.23, 0.48) })
  first.drawText('PROPOSTA COMERCIAL', { x: 50, y: 800, size: 20, font: bold, color: rgb(1, 1, 1) })
  first.drawText('Cliente: Metalúrgica Bahia   CPF: 123.456.789-01', { x: 50, y: 720, size: 11, font: regular })
  for (const [x, text] of [[50, 'Item'], [150, 'Descrição'], [430, 'Valor']]) first.drawText(text, { x, y: 690, size: 11, font: bold })
  for (const [x, text] of [[50, '1'], [150, 'Sacar da bomba'], [430, 'R$ 797,30']]) first.drawText(text, { x, y: 672, size: 11, font: regular })
  doc.addPage([842, 595]).drawText('Anexo deitado', { x: 50, y: 540, size: 14, font: regular })
  const id = E.open(await doc.save())
  const { xml, media } = await wordOf(id)
  // The cells of a row: one paragraph, each column on a tab stop where it was; the spaces of the PDF stay spaces.
  assert.deepEqual(wordText(xml).split('\n').filter(Boolean), ['PROPOSTA COMERCIAL', 'Cliente: Metalúrgica Bahia   CPF: 123.456.789-01', 'Item\tDescrição\tValor', '1\tSacar da bomba\tR$ 797,30', 'Anexo deitado'])
  const stops = [...xml.matchAll(/<w:tabs>(.*?)<\/w:tabs>/g)].map((match) => [...match[1].matchAll(/w:pos="(\d+)"/g)].map((pos) => Number(pos[1])))
  // Header row: Descrição at 150 pt and Valor at 430 pt, the text starting at 50 pt (in twips, within 2 pt).
  assert.equal(stops.length, 2, 'só as duas linhas da tabela têm tabulações')
  assert.ok(Math.abs(stops[0][0] - (150 - 50) * 20) <= 40 && Math.abs(stops[0][1] - (430 - 50) * 20) <= 40, `tabulações em ${stops[0]}`)
  assert.match(xml, /<w:pgSz w:w="11900" w:h="16840"/)
  assert.match(xml, /<w:pgSz w:w="16840" w:h="11900"/)
  assert.match(xml, /<w:b\/>/)
  assert.match(xml, /w:val="FFFFFF"/, 'título branco')
  // Where Word puts the title: top margin + the picture's line (1 pt) + space before + 80% of the exact line height
  // (Word's rule for "exact" spacing, measured) = the title's baseline in the PDF (842 - 800 = 42 pt from the top).
  const title = xml.slice(xml.lastIndexOf('<w:p>', xml.indexOf('PROPOSTA COMERCIAL')))
  const twips = (pattern, text) => Number(pattern.exec(text)[1]) / 20
  const baseline = twips(/<w:pgMar w:top="(\d+)"/, xml) + 1 + twips(/w:before="(\d+)"/, title) + 0.8 * twips(/w:line="(\d+)"/, title)
  assert.ok(Math.abs(baseline - 42) < 0.2, `título a ${baseline.toFixed(2)} pt do topo (esperado 42)`)
  // The blue band: one picture behind the text on the first page; the second page has no drawing.
  assert.equal(media.length, 1)
  assert.match(xml, /behindDoc="1"/)
  E.closeAll()
})

test('Converter › PDF em Word: página digitalizada com o texto reconhecido sai só com o texto', async () => {
  const scan = await sharp({ create: { width: 1240, height: 1754, channels: 3, background: { r: 250, g: 250, b: 250 } } }).jpeg({ quality: 70 }).toBuffer()
  const id = E.imagesToPdf([{ bytes: new Uint8Array(scan), mime: 'image/jpeg', width: 1240, height: 1754 }], { page: 'a4' })
  // The OCR's words one by one, a little more than a space apart (as the recognition measures them): words, not columns.
  E.addTextLayer(id, 0, [{ text: 'Ordem', left: 60, right: 112, baseline: 100, size: 14 }, { text: 'de', left: 120, right: 136, baseline: 100, size: 14 }, { text: 'serviço', left: 144, right: 196, baseline: 100, size: 14 }])
  const { xml, media } = await wordOf(id)
  assert.equal(wordText(xml).trim(), 'Ordem de serviço')
  assert.equal(media.length, 0, 'a foto da página não entra (as letras apareceriam duas vezes)')
  E.closeAll()
})
