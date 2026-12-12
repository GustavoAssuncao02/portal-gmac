import ocrPaths from 'virtual:pdf-tools-ocr'
import { call } from './engine/client.js'

// Ferramentas PDF: the text of a scanned page, read by tesseract.js (Apache 2.0) with the Portuguese model, all in the
// browser (the files come from the portal itself: scripts/pdf-tools-assets.mjs). One recognizer for the whole page
// session, started the first time it is needed.
let recognizer = null
let progress = null

async function start() {
  if (!recognizer) {
    recognizer = import('tesseract.js').then(({ createWorker }) => createWorker('por', 1, {
      ...ocrPaths,
      gzip: true,
      logger: (message) => progress?.(message),
    }))
    recognizer.catch(() => { recognizer = null })
  }
  return recognizer
}

// The letters' size from how tall the words stand above the line: capitals, digits and tall letters reach about 0.73 of
// the size, a word of short letters (a, c, e, m…) about 0.53. Accented capitals are left out (the accent goes higher).
function sizeOfLine(words, baselineAt) {
  const sizes = []
  for (const word of words) {
    const text = word.text.replace(/[^\p{L}\p{N}]/gu, '')
    if (!text || /[ÀÁÂÃÄÉÊÍÓÔÕÖÚÇ]/.test(text)) continue
    const height = baselineAt(word.bbox.x0) - word.bbox.y0
    if (height <= 0) continue
    sizes.push(/^[acemnorsuvwxzç]+$/.test(text) ? height / 0.53 : height / 0.73)
  }
  sizes.sort((a, b) => a - b)
  return sizes[Math.floor(sizes.length / 2)] || 0
}

// Reads a page of an open document: the words with where they are, in display points (left, right, baseline) and the size
// of their line, as engine addTextLayer takes them. `onProgress(0..1)`.
export async function recognizePage(docId, index, page, onProgress) {
  // About 220 dpi: sharp enough for small letters, and a page of A4 stays under 2 600 × 1 800 pixels.
  const scale = Math.min(220 / 72, 5000 / Math.max(page.width, page.height))
  onProgress?.(0.05)
  const picture = await call('picture', [docId, index, { scale, type: 'image/jpeg', quality: 0.9 }])
  const worker = await start()
  progress = (message) => { if (message.status === 'recognizing text') onProgress?.(0.1 + message.progress * 0.9) }
  try {
    const { data } = await worker.recognize(new Blob([picture.bytes], { type: 'image/jpeg' }), {}, { blocks: true, text: false })
    const words = []
    for (const block of data.blocks || []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
      const { x0, y0, x1, y1 } = line.baseline
      const baselineAt = (x) => y0 + ((x - x0) * (y1 - y0)) / Math.max(1, x1 - x0)
      const size = sizeOfLine(line.words, baselineAt) || line.rowAttributes?.rowHeight || (line.bbox.y1 - line.bbox.y0)
      for (const word of line.words) {
        if (!word.text.trim() || word.confidence < 20) continue
        words.push({ text: word.text, left: word.bbox.x0 / scale, right: word.bbox.x1 / scale, baseline: baselineAt((word.bbox.x0 + word.bbox.x1) / 2) / scale, size: size / scale })
      }
    }
    return words
  } finally { progress = null }
}
