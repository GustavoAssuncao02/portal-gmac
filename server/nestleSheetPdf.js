import PDFDocument from 'pdfkit'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { upperText } from './workText.js'
import { dayText, earlierNumbers, lineText, nestleMarks, wholeValue } from './nestleSheet.js'
import { purchaseOrderNumbers } from './purchaseOrderNumbers.js'

// Orçamentos Nestlé in PDF (2026-12-14): the same paper sheet as the Excel (nestleQuotes.js): title, nine columns and, in
// orange, the rows whose PDC arrived. On top of it, the day and the filters the screen had. The PNG is this same PDF drawn by
// the browser (src/nestleExport.js), so the two are always alike. `picture`: the last page ends where the sheet ends, so the
// picture has no empty half.
const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets')
const fonts = { regular: 'Inter-Regular.ttf', medium: 'Inter-Medium.ttf', semibold: 'Inter-SemiBold.ttf', bold: 'Inter-Bold.ttf' }
const fontData = Object.fromEntries(Object.entries(fonts).map(([weight, file]) => [weight, readFileSync(path.join(assets, 'fonts', file))]))

const MARGIN = 20, WIDTH = 841.89 - MARGIN * 2, TITLE = 30, HEADING = 20, FOOTER = 16, PAD = { x: 5, y: 5 }
const columns = [['DATA', 62], ['SOLICITANTE', 96], ['COTAÇÃO', 60], ['DESCRIÇÃO', 0], ['SERVIÇO', 116], ['MATERIAL', 84], ['R$', 50], ['PDC', 74], ['STATUS', 76]]
columns[3][1] = WIDTH - columns.reduce((total, [, width]) => total + width, 0)
// "(11) 9 H" is never split between two lines.
const sheetText = (lines) => !lines ? '' : lines.map((line) => lineText(line).toUpperCase().replace(/ /g, '\u00a0')).join(' + ') || '—'
const colors = { title: '#4472c4', heading: '#d6dce4', line: '#404040', ink: '#111111', muted: '#595959', pdc: '#f8cbad' }

export function nestleSheetPdf(rows, { filters = '', generatedAt = new Date(), picture = false } = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, bufferPages: true, info: { Title: 'Pedidos de orçamento - Nestlé', Author: 'GMAC Metalúrgica' } })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)))
    for (const [weight, data] of Object.entries(fontData)) doc.registerFont(weight, data)
    const bottom = doc.page.height - MARGIN - FOOTER
    const font = (weight, size) => doc.font(weight).fontSize(size)
    let y = MARGIN

    // The text of a cell, in blocks of one style: [{ text, weight, size, color }]. Measured first: the row is as tall as its
    // tallest cell.
    const height = (blocks, width) => blocks.reduce((total, block) => total + font(block.weight, block.size).heightOfString(block.text, { width, lineGap: 0.8 }), 0)
    function drawCell(blocks, x, top, width, rowHeight, align) {
      let line = top + (rowHeight - height(blocks, width - PAD.x * 2)) / 2
      for (const block of blocks) {
        font(block.weight, block.size).fillColor(block.color || colors.ink).text(block.text, x + PAD.x, line, { width: width - PAD.x * 2, align, lineGap: 0.8 })
        line = doc.y
      }
    }
    // A box with an X or empty, and its name; the ✓ is drawn (the font may not have it).
    function drawMarks(mark, x, top, width, rowHeight) {
      const box = 8, middle = top + rowHeight / 2, at = { pa: x + 7, done: x + width - 29 }
      for (const key of Object.keys(nestleMarks)) {
        const left = at[key]
        doc.lineWidth(0.8).strokeColor(colors.ink).rect(left, middle - box / 2, box, box).stroke()
        if (mark === key) doc.lineWidth(1.3).moveTo(left + 1.8, middle - 2.2).lineTo(left + box - 1.8, middle + 2.2).moveTo(left + box - 1.8, middle - 2.2).lineTo(left + 1.8, middle + 2.2).stroke()
        if (key === 'pa') font('semibold', 8).fillColor(colors.ink).text(nestleMarks.pa, left + box + 3, middle - 4.8, { lineBreak: false })
        else doc.lineWidth(1.4).moveTo(left + box + 4, middle + 0.4).lineTo(left + box + 6.6, middle + 3).lineTo(left + box + 11.4, middle - 3.4).stroke()
      }
    }
    function drawFrame(top, rowHeight, fill) {
      if (fill) doc.rect(MARGIN, top, WIDTH, rowHeight).fill(fill)
      let x = MARGIN
      doc.lineWidth(0.6).strokeColor(colors.line)
      for (const [, width] of columns) { doc.rect(x, top, width, rowHeight).stroke(); x += width }
    }
    function drawHeading() {
      drawFrame(y, HEADING, colors.heading)
      let x = MARGIN
      for (const [name, width] of columns) { drawCell([{ text: name, weight: 'bold', size: 8 }], x, y, width, HEADING, 'center'); x += width }
      y += HEADING
    }

    doc.rect(MARGIN, y, WIDTH, TITLE).fill(colors.title)
    font('bold', 15).fillColor('#ffffff').text('PEDIDOS DE ORÇAMENTO - NESTLÉ', MARGIN, y + 7, { width: WIDTH, align: 'center' })
    y += TITLE + 5
    const issued = `${generatedAt.toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })} · ${rows.length} ${rows.length === 1 ? 'orçamento' : 'orçamentos'}`
    const about = `Filtros: ${filters || 'nenhum (todos os orçamentos)'}`
    const aboutHeight = font('medium', 8.5).fillColor(colors.muted).heightOfString(about, { width: WIDTH - 190 })
    doc.text(about, MARGIN, y, { width: WIDTH - 190 })
    doc.text(issued, MARGIN + WIDTH - 180, y, { width: 180, align: 'right' })
    y += aboutHeight + 6
    drawHeading()

    for (const row of rows) {
      const [quote] = row.quotes, earlier = earlierNumbers(row)
      const plain = (text) => [{ text: String(text || ' '), weight: 'regular', size: 8.5 }]
      const cells = [
        plain(dayText(quote.day)), (row.requesters.length ? row.requesters : ['']).flatMap((name, index, names) => plain(`${upperText(name)}${index < names.length - 1 ? ',' : ''}`)),
        [{ text: quote.number || 'S/N', weight: 'bold', size: 10 }, ...earlier.map((text) => ({ text, weight: 'regular', size: 7.5, color: colors.muted }))],
        [{ text: row.service || ' ', weight: 'medium', size: 8.5 }], plain(sheetText(quote.labor)), plain(sheetText(quote.materials)),
        [{ text: wholeValue(quote.total) || ' ', weight: 'semibold', size: 9 }], [{ text: purchaseOrderNumbers(row.purchaseOrderNumber).join('\n') || ' ', weight: 'semibold', size: 8.5 }], plain(''),
      ]
      const rowHeight = Math.max(24, ...cells.map((blocks, index) => height(blocks, columns[index][1] - PAD.x * 2) + PAD.y * 2))
      if (y + rowHeight > bottom) { doc.addPage(); y = MARGIN; drawHeading() }
      drawFrame(y, rowHeight, row.purchaseOrderNumber ? colors.pdc : null)
      let x = MARGIN
      cells.forEach((blocks, index) => {
        const [, width] = columns[index]
        if (index === 8) drawMarks(row.mark?.value, x, y, width, rowHeight)
        else drawCell(blocks, x, y, width, rowHeight, index === 3 ? 'left' : 'center')
        x += width
      })
      y += rowHeight
    }

    const pages = doc.bufferedPageRange().count
    for (let page = 0; page < pages; page++) {
      doc.switchToPage(page)
      const cut = picture && page === pages - 1, end = cut ? y + MARGIN + (pages > 1 ? FOOTER : 0) : doc.page.height
      // The page is measured from its bottom: what is left out is the part below the last row.
      if (cut) doc.page.dictionary.data.MediaBox = [0, doc.page.height - end, doc.page.width, doc.page.height]
      if (!picture || pages > 1) font('medium', 8).fillColor(colors.muted).text(`Página ${page + 1} de ${pages}`, MARGIN, end - MARGIN - 9, { width: WIDTH, align: 'right' })
    }
    doc.end()
  })
}
