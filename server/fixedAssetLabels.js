import PDFDocument from 'pdfkit'
import qrcode from 'qrcode-generator'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetLink, labelLayouts } from './fixedAssetRules.js'

// The labels of Patrimônio: the number and the name of the asset beside a QR code, which any phone reads with its own camera and
// opens the asset in the portal. `sheet`: A4 with 3 columns of 11, the adhesive sheet of 63,5 × 25,4 mm; `single`: one page of
// 60 × 30 mm for each label, for a label printer.
const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets')
const fonts = Object.fromEntries([['medium', 'Inter-Medium.ttf'], ['semibold', 'Inter-SemiBold.ttf'], ['bold', 'Inter-Bold.ttf']].map(([weight, file]) => [weight, readFileSync(path.join(assets, 'fonts', file))]))
const mm = (value) => value * 72 / 25.4
const A4 = [mm(210), mm(297)]
const sheet = { width: mm(63.5), height: mm(25.4), gapX: mm(2.54) }
const single = { width: mm(60), height: mm(30) }

// `label`: { number, name, detail }.
function drawLabel(doc, label, link, x, y, width, height) {
  const pad = mm(2.2), side = height - pad * 2, code = qrcode(0, 'M')
  code.addData(link); code.make()
  // The dark squares of each line joined, so the printer leaves no hair between them.
  const count = code.getModuleCount(), size = side / count
  doc.fillColor('#000000')
  for (let row = 0; row < count; row++) for (let column = 0; column < count; column++) {
    if (!code.isDark(row, column)) continue
    let length = 1
    while (column + length < count && code.isDark(row, column + length)) length++
    doc.rect(x + pad + column * size, y + pad + row * size, length * size, size + 0.05)
    column += length
  }
  doc.fill()
  const left = x + pad + side + mm(2.4), room = x + width - pad - left
  const fit = (text, weight, size, min) => { let current = size; while (current > min && doc.font(weight).fontSize(current).widthOfString(text) > room) current -= 0.25; return current }
  const shorten = (text, lines) => {
    const tall = doc.heightOfString('A', { width: room }) * lines + 0.5
    if (doc.heightOfString(text, { width: room }) <= tall) return text
    let cut = text
    while (cut.length > 1 && doc.heightOfString(`${cut.trimEnd()}…`, { width: room }) > tall) cut = cut.slice(0, -1)
    return `${cut.trimEnd()}…`
  }
  const write = (text, weight, size, color, lines = 1) => { doc.font(weight).fontSize(size).fillColor(color); const short = shorten(text, lines); doc.text(short, left, doc.y, { width: room }); return short }
  // Centered beside the code: measured first, then written.
  const number = fit(label.number, 'bold', 15, 7), nameLines = label.detail ? 2 : 3
  const heightOf = (text, weight, size, lines) => { doc.font(weight).fontSize(size); return doc.heightOfString(shorten(text, lines), { width: room }) }
  const heading = 'GMAC · PATRIMÔNIO', small = fit(heading, 'semibold', 6, 4)
  const total = heightOf(heading, 'semibold', small, 1) + heightOf(label.number, 'bold', number, 1) + heightOf(label.name, 'medium', 7, nameLines) + (label.detail ? heightOf(label.detail, 'medium', 6, 1) + 1 : 0) + 3
  doc.y = y + Math.max(pad, (height - total) / 2)
  write(heading, 'semibold', small, '#444444')
  doc.y += 1
  write(label.number, 'bold', number, '#000000')
  doc.y += 2
  write(label.name, 'medium', 7, '#000000', nameLines)
  if (label.detail) { doc.y += 1; write(label.detail, 'medium', 6, '#444444') }
}

export function assetLabelsPdf(labels, { layout = 'sheet', origin }) {
  return new Promise((resolve, reject) => {
    const onePerPage = layout === 'single', size = onePerPage ? [single.width, single.height] : A4
    const doc = new PDFDocument({ size, margin: 0, autoFirstPage: false, info: { Title: 'Etiquetas de patrimônio', Author: 'GMAC Metalúrgica' } })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)))
    for (const [weight, data] of Object.entries(fonts)) doc.registerFont(weight, data)
    const { columns, rows } = labelLayouts.sheet, perPage = columns * rows
    const left = (A4[0] - columns * sheet.width - (columns - 1) * sheet.gapX) / 2, top = (A4[1] - rows * sheet.height) / 2
    labels.forEach((label, index) => {
      const link = assetLink(origin, label.number)
      if (onePerPage) { doc.addPage(); return drawLabel(doc, label, link, 0, 0, single.width, single.height) }
      const place = index % perPage
      if (!place) doc.addPage()
      const x = left + (place % columns) * (sheet.width + sheet.gapX), y = top + Math.floor(place / columns) * sheet.height
      // A faint line where to cut, for who prints on common paper.
      doc.lineWidth(0.3).strokeColor('#d5d5d5').roundedRect(x, y, sheet.width, sheet.height, mm(1.5)).stroke()
      drawLabel(doc, label, link, x, y, sheet.width, sheet.height)
    })
    doc.end()
  })
}
