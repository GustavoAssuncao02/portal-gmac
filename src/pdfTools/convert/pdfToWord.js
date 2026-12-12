import { call } from '../engine/client.js'
import { fontStyleOf } from '../engine/fonts.js'

// Converter › PDF para Word: a Word document that can be edited, not pictures of the pages. The letters of each page
// (with font, size, color and place) become lines, the lines become paragraphs (same left edge, normal spacing), each
// paragraph keeps its alignment and indent, and the pictures go where they were (floating, behind the text). One section
// per page, with the page's size, so the pages stay as they were.
const WORD_FONT = { sans: 'Arial', calibri: 'Calibri', serif: 'Times New Roman', mono: 'Courier New' }
const EMU = 12700 // per point
const hex = (color) => color.map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()

// A letter that is drawn: spaces (and the spaces PDFium adds between words, with an empty box and size 1) are not.
const drawn = (item) => item.box && item.char.trim() && !item.generated && (item.box[2] > item.box[0] || item.box[3] > item.box[1])

// The letters in lines: PDFium gives them in reading order and marks each line end with a generated line break.
function linesOf(chars) {
  const lines = []
  let current = []
  const flush = () => { if (current.some(drawn)) lines.push(current); current = [] }
  for (const item of chars) {
    if (item.char === '\r' || item.char === '\n') { if (item.char === '\n' || item.generated) flush(); continue }
    if (!item.box && !item.generated) continue
    const last = current.findLast(drawn)
    // A letter far below or above the line it would join starts another line (columns, labels).
    if (last && drawn(item) && Math.abs((item.box[1] + item.box[3]) / 2 - (last.box[1] + last.box[3]) / 2) > Math.max(4, Math.max(item.size || 10, last.size || 10) * 0.8)) flush()
    current.push(item)
  }
  flush()
  const measured = lines.map(measure)
  // Pieces on the same baseline side by side (the cells of a table row, two columns) make one line, left to right; the
  // lines go from the top of the page down.
  measured.sort((a, b) => b.baseline - a.baseline)
  const rows = []
  for (let start = 0; start < measured.length;) {
    let end = start + 1
    while (end < measured.length && measured[start].baseline - measured[end].baseline < Math.min(measured[start].size, measured[end].size) * 0.35) end++
    const pieces = measured.slice(start, end).sort((a, b) => a.left - b.left)
    let row = null
    for (const piece of pieces) {
      if (row && piece.left > row.right - 0.5) row.chars.push({ char: ' ', generated: true, box: null }, ...piece.chars)
      else { if (row) rows.push(measure(row.chars)); row = { chars: [...piece.chars], right: piece.right } }
      row.right = Math.max(row.right, piece.right)
    }
    if (row) rows.push(measure(row.chars))
    start = end
  }
  return rows
}
// Where a letter starts: its origin (Word places letters by it; the ink starts a little to the right).
const startOf = (item) => item.origin?.[0] ?? item.box[0]
function measure(chars) {
  const boxes = chars.filter(drawn)
  const left = Math.min(...boxes.map(startOf)), right = Math.max(...boxes.map((item) => item.box[2]))
  const top = Math.max(...boxes.map((item) => item.box[3])), bottom = Math.min(...boxes.map((item) => item.box[1]))
  const size = boxes.map((item) => item.size).sort((a, b) => a - b)[Math.floor(boxes.length / 2)] || 11
  return { chars, left, right, top, bottom, size, baseline: boxes[0].origin?.[1] ?? bottom }
}

// The runs of a line: letters of the same look together. The spaces are the PDF's own and the ones PDFium adds between
// words. PDFium gives a row of spaces as one ("Bahia   CPF"): from where the next letter starts, the spaces that were
// there are written back (up to four). A wider gap (a column further on) becomes a tab; on a line of its own
// (`columns`) a smaller one does too, and `stops` says where the text after each tab starts (columns of a table stay
// where they were). A gap with no space of the PDF (words placed one by one, the OCR's words) is a column only when it
// is much wider than a space.
function runsOf(line, { columns = false } = {}) {
  const runs = [], stops = []
  let previous = null, space = null // the last letter drawn; the PDF's own space after it
  for (const item of line.chars) {
    if (!item.char) continue
    if (!item.char.trim()) {
      const run = runs.at(-1)
      if (!item.generated) space = item
      if (run && !/\s$/.test(run.text)) run.text += ' '
      continue
    }
    const style = fontStyleOf({ name: item.font || '', flags: item.flags || 0, weight: item.weight || 400 })
    const color = item.color || [0, 0, 0]
    const size = item.size || 11
    const key = `${style.family}|${style.bold}|${style.italic}|${Math.round(size * 2)}|${color.join()}`
    let text = item.char
    if (previous && drawn(item)) {
      const gap = item.box[0] - previous.box[2]
      let tab = false
      if (space) {
        const step = space.box && space.box[2] > space.box[0] ? space.box[2] - space.box[0] : size * 0.28
        const ratio = space.origin && item.origin ? (item.origin[0] - space.origin[0]) / step : 1
        const count = Math.round(ratio)
        if (count >= 2 && count <= 4 && Math.abs(ratio - count) < 0.3) text = `${' '.repeat(count - 1)}${text}`
        else tab = gap - step > size * (columns ? 0.45 : 1.5)
      } else tab = gap > size * (columns ? 0.8 : 1.5)
      if (tab) {
        const run = runs.at(-1)
        if (run) run.text = run.text.replace(/ +$/, '')
        text = `\t${item.char}`
        stops.push(startOf(item))
      }
    }
    const run = runs.at(-1)
    if (run && run.key === key) run.text += text
    else runs.push({ key, text, family: style.family, bold: style.bold, italic: style.italic, size, color })
    if (drawn(item)) { previous = item; space = null }
  }
  if (runs.length) runs.at(-1).text = runs.at(-1).text.replace(/ +$/, '')
  return { runs, stops }
}

// Lines into paragraphs: the next line continues the paragraph when it starts at the same left edge (or the paragraph's
// first line was indented), its size is the same and the space between them is a normal line spacing. A line with
// columns (a row of a table) is a paragraph of its own, so its tab stops keep the columns where they were.
function paragraphsOf(lines, pageWidth) {
  const paragraphs = []
  const columns = (line) => (line.columns ??= runsOf(line).stops.length > 0)
  for (const line of lines) {
    const last = paragraphs.at(-1)
    const previous = last?.lines.at(-1)
    const spacing = previous ? previous.baseline - line.baseline : 0
    const continues = previous && !columns(line) && !columns(previous) && Math.abs(line.size - previous.size) < 0.6 && spacing > 0 && spacing < line.size * 1.75 &&
      (Math.abs(line.left - previous.left) < line.size * 0.6 || (last.lines.length === 1 && line.left < previous.left && previous.left - line.left < line.size * 4)) &&
      previous.right > pageWidth * 0.55
    if (continues) last.lines.push(line)
    else paragraphs.push({ lines: [line] })
  }
  return paragraphs
}

// `request`: how the engine is asked (the worker in the browser; the engine itself in the tests).
export async function pdfToWord(docId, pages, onProgress, request = call) {
  const docx = await import('docx')
  const { AlignmentType, Document, HorizontalPositionRelativeFrom, ImageRun, Packer, Paragraph, Tab, TabStopType, TextRun, TextWrappingType, VerticalPositionRelativeFrom } = docx
  const sections = []
  for (let index = 0; index < pages.length; index++) {
    onProgress?.(`Lendo a página ${index + 1} de ${pages.length}...`)
    const page = pages[index]
    // Page space with the rotation undone: Word pages are upright, as the page is seen.
    const { chars } = await request('pageChars', [docId, index, { style: true }])
    const m = page.matrix
    const seen = (box) => {
      const a = [m[0] * box[0] + m[2] * box[1] + m[4], m[1] * box[0] + m[3] * box[1] + m[5]], b = [m[0] * box[2] + m[2] * box[3] + m[4], m[1] * box[2] + m[3] * box[3] + m[5]]
      // Display (y down) back to "y up" from the bottom of the page as seen.
      return [Math.min(a[0], b[0]), page.height - Math.max(a[1], b[1]), Math.max(a[0], b[0]), page.height - Math.min(a[1], b[1])]
    }
    const upright = chars.map((item) => ({ ...item, box: item.box ? seen(item.box) : null, origin: item.origin ? (() => { const x = m[0] * item.origin[0] + m[2] * item.origin[1] + m[4], y = m[1] * item.origin[0] + m[3] * item.origin[1] + m[5]; return [x, page.height - y] })() : null }))
    const lines = linesOf(upright)
    const hasText = lines.length > 0
    // The margins of the page as written: the text's own edges (Word needs a little room on the right to not wrap a line).
    const marginLeft = Math.max(12, Math.min(page.width * 0.25, ...lines.map((line) => line.left)))
    const textRight = Math.max(page.width * 0.5, ...lines.map((line) => line.right))
    const marginRight = Math.max(6, Math.min(18, page.width - textRight - 2))
    let marginTop = Math.max(6, Math.min(page.height * 0.3, ...lines.map((line) => page.height - line.top)) - 2)
    const marginBottom = Math.max(0, Math.min(18, ...lines.map((line) => line.bottom - 4)))
    const textWidth = page.width - marginLeft - marginRight
    const children = []

    // What is drawn on the page goes behind the text, where it was: the page without its letters (bands, boxes, lines,
    // logos and pictures, as one picture) or, when nothing but pictures is drawn, each picture on its own. A scan with
    // recognized text stays out (the letters would show twice).
    const images = await request('pageImages', [docId, index, { maxSide: 1600 }])
    const scan = hasText && images.some((image) => { const box = seen(image.bounds); return (box[2] - box[0]) * (box[3] - box[1]) > page.width * page.height * 0.6 })
    const backdrop = scan ? null : await request('background', [docId, index, { scale: 2 }])
    const floating = (left, top) => ({ horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(left * EMU) }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(top * EMU) }, behindDocument: true, allowOverlap: true, wrap: { type: TextWrappingType.NONE } })
    const pictures = scan ? [] : backdrop
      ? [new ImageRun({ type: backdrop.mime === 'image/png' ? 'png' : 'jpg', data: backdrop.bytes, transformation: { width: (page.width * 96) / 72, height: (page.height * 96) / 72 }, floating: floating(0, 0) })]
      : images.map((image) => {
        const box = seen(image.bounds)
        return new ImageRun({ type: image.mime === 'image/png' ? 'png' : 'jpg', data: image.bytes, transformation: { width: Math.max(1, ((box[2] - box[0]) * 96) / 72), height: Math.max(1, ((box[3] - box[1]) * 96) / 72) }, floating: floating(box[0], page.height - box[3]) })
      })
    // Where Word is on the page, from the top: each paragraph is placed so that its first line falls on the line of the
    // PDF. With "exact" spacing L, Word puts the baseline at 80% of L below the top of the line (measured in Word, any
    // font and size).
    let cursor = marginTop, firstParagraph = true
    if (pictures.length) { children.push(new Paragraph({ children: pictures, spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' } })); cursor += 1 }
    for (const paragraph of paragraphsOf(lines, page.width)) {
      const first = paragraph.lines[0], last = paragraph.lines.at(-1)
      const runs = []
      const single = paragraph.lines.length === 1
      let stops = []
      paragraph.lines.forEach((line, lineIndex) => {
        const { runs: parts, stops: lineStops } = runsOf(line, { columns: single })
        if (single) stops = lineStops
        if (lineIndex > 0 && parts.length && !/[\s-]$/.test(runs.at(-1)?.text || '')) parts[0] = { ...parts[0], text: ` ${parts[0].text.replace(/^\s+/, '')}` }
        runs.push(...parts)
      })
      if (!runs.length) continue
      const right = Math.max(...paragraph.lines.map((line) => line.right)), left = Math.min(...paragraph.lines.map((line) => line.left))
      // Alignment: centered when both sides are free about the same; right when only the left one is.
      const leftGap = first.left - marginLeft, rightGap = textRight - right
      const centered = paragraph.lines.length <= 3 && leftGap > 24 && Math.abs(leftGap - rightGap) < Math.max(12, textWidth * 0.06) && right - left < textWidth * 0.85
      const toRight = !centered && leftGap > textWidth * 0.3 && rightGap < 12
      const justified = paragraph.lines.length > 2 && paragraph.lines.slice(0, -1).every((line) => textRight - line.right < first.size * 1.2)
      const size = first.size
      const lineHeight = Math.max(size * 0.95, paragraph.lines.length > 1 ? (first.baseline - last.baseline) / (paragraph.lines.length - 1) : size * 1.15)
      let before = (page.height - first.baseline) - cursor - lineHeight * 0.8
      // The page's first paragraph needs room above its letters: the top margin comes up instead of the text going down.
      if (before < 0 && firstParagraph) { marginTop = Math.max(0, marginTop + before); before = 0 }
      firstParagraph = false
      before = Math.max(0, before)
      cursor = (page.height - last.baseline) + lineHeight * 0.2
      // The paragraph's room: from its left edge; on the right, up to where its lines end when it has several (they wrap
      // there, as in the PDF), else the whole width.
      const areaRight = page.width - marginRight
      let indentLeft = 0, indentRight = 0, firstLine = 0
      if (centered) {
        const middle = (left + right) / 2
        if (middle * 2 >= marginLeft + areaRight) indentLeft = middle * 2 - marginLeft - areaRight
        else indentRight = marginLeft + areaRight - middle * 2
      } else if (toRight) indentRight = Math.max(0, areaRight - right)
      else {
        indentLeft = Math.max(0, Math.min(...paragraph.lines.slice(paragraph.lines.length > 1 ? 1 : 0).map((line) => line.left)) - marginLeft)
        firstLine = paragraph.lines.length > 1 ? first.left - marginLeft - indentLeft : 0
        if (paragraph.lines.length > 1) indentRight = Math.max(0, areaRight - right - size * 0.5)
      }
      children.push(new Paragraph({
        alignment: centered ? AlignmentType.CENTER : toRight ? AlignmentType.RIGHT : justified ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
        ...(stops.length && !centered && !toRight ? { tabStops: stops.map((x) => ({ type: TabStopType.LEFT, position: Math.max(1, Math.round((x - marginLeft) * 20)) })) } : {}),
        indent: { left: Math.round(indentLeft * 20), right: Math.round(indentRight * 20), ...(firstLine > 1 ? { firstLine: Math.round(firstLine * 20) } : firstLine < -1 ? { hanging: Math.round(-firstLine * 20) } : {}) },
        spacing: { before: Math.round(before * 20), after: 0, line: Math.round(lineHeight * 20), lineRule: 'exact' },
        children: runs.map((run) => new TextRun({ children: run.text.split('\t').flatMap((part, partIndex) => partIndex ? [new Tab(), part] : [part]), font: WORD_FONT[run.family] || 'Arial', size: Math.max(2, Math.round(run.size * 2)), bold: run.bold || undefined, italics: run.italic || undefined, color: hex(run.color) })),
      }))
    }
    if (!children.length) children.push(new Paragraph({ children: [] }))
    sections.push({
      properties: { page: { size: { width: Math.round(page.width * 20), height: Math.round(page.height * 20) }, margin: { top: Math.round(marginTop * 20), bottom: Math.round(marginBottom * 20), left: Math.round(marginLeft * 20), right: Math.round(marginRight * 20), header: 0, footer: 0 } } },
      children,
    })
  }
  onProgress?.('Gerando o arquivo do Word...')
  const document = new Document({ creator: 'Portal GMAC', sections, styles: { default: { document: { run: { font: 'Arial' } } } } })
  return Packer.toBlob(document)
}
