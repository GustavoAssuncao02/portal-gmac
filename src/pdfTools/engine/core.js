// Ferramentas PDF (2026-12-10): the PDF engine. PDFium (the PDF engine of Chrome, compiled to WebAssembly by
// @embedpdf/pdfium, MIT + Apache 2.0) does the real work: it opens, draws, edits the objects of a page, removes text for
// good (redaction), encrypts and saves. Everything happens on the person's computer: the files never go to the server.
// The same code runs in the browser (engine.worker.js) and in the tests (Node).
import { apply, contains, displayMatrix, intersects, invert, multiply } from './geometry.js'
import { charactersOf, fontKey, fontStyleOf } from './fonts.js'

export class PdfError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

const OBJ = { 1: 'text', 2: 'path', 3: 'image', 4: 'shading', 5: 'form' }
// Characters every PDF viewer has for a font that is not embedded (WinAnsi): Latin-1 and the usual punctuation.
const WIN_ANSI_EXTRA = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'])
const winAnsi = (char) => { const code = char.codePointAt(0); return (code >= 32 && code < 127) || (code >= 160 && code < 256) || WIN_ANSI_EXTRA.has(char) }
// PDF permission bits (ISO 32000, table 22). The high bits must be set.
const PERMISSION_BASE = 0xFFFFF0C0

export function createEngine(P, { fontBytes, subset } = {}) {
  const M = P.pdfium
  const malloc = (size) => M.wasmExports.malloc(Math.max(1, size))
  const free = (pointer) => { if (pointer) M.wasmExports.free(pointer) }
  const docs = new Map()
  let nextId = 1

  // ---- memory helpers -------------------------------------------------------------------------------------------
  function scratch(size, task) { const pointer = malloc(size); try { return task(pointer) } finally { free(pointer) } }
  const f32 = (pointer, index = 0) => M.getValue(pointer + index * 4, 'float')
  const u32 = (pointer, index = 0) => M.getValue(pointer + index * 4, 'i32') >>> 0
  function bytesIn(data) {
    const pointer = malloc(data.byteLength)
    M.HEAPU8.set(data instanceof Uint8Array ? data : new Uint8Array(data), pointer)
    return pointer
  }
  function wide(text) {
    const size = (String(text).length + 1) * 2
    const pointer = malloc(size)
    M.stringToUTF16(String(text), pointer, size)
    return pointer
  }
  // PDFium functions that answer "how many bytes" when called with no buffer, then fill it.
  function readWide(call) {
    const size = call(0, 0)
    if (!size || size <= 2) return ''
    return scratch(size, (pointer) => { call(pointer, size); return M.UTF16ToString(pointer) })
  }
  function readUtf8(call) {
    const size = call(0, 0)
    if (!size || size <= 1) return ''
    return scratch(size, (pointer) => { call(pointer, size); return M.UTF8ToString(pointer) })
  }
  function readMatrix(object) {
    return scratch(24, (pointer) => P.FPDFPageObj_GetMatrix(object, pointer) ? [0, 1, 2, 3, 4, 5].map((index) => f32(pointer, index)) : [1, 0, 0, 1, 0, 0])
  }
  function setMatrix(object, matrix) {
    scratch(24, (pointer) => { matrix.forEach((value, index) => M.setValue(pointer + index * 4, value, 'float')); P.FPDFPageObj_SetMatrix(object, pointer) })
  }
  function readBounds(object) {
    return scratch(16, (pointer) => P.FPDFPageObj_GetBounds(object, pointer, pointer + 4, pointer + 8, pointer + 12) ? [f32(pointer), f32(pointer, 1), f32(pointer, 2), f32(pointer, 3)] : null)
  }
  function readColor(object, stroke = false) {
    return scratch(16, (pointer) => (stroke ? P.FPDFPageObj_GetStrokeColor : P.FPDFPageObj_GetFillColor)(object, pointer, pointer + 4, pointer + 8, pointer + 12) ? [u32(pointer), u32(pointer, 1), u32(pointer, 2), u32(pointer, 3)] : [0, 0, 0, 255])
  }

  // What the editor inserts (texts, images, boxes) carries a mark, so it can still be moved, resized or removed later.
  const ADDED = 'GMACEdit'
  function markAdded(object) { P.FPDFPageObj_AddMark(object, ADDED); return object }
  function isAdded(object) {
    const count = P.FPDFPageObj_CountMarks(object)
    for (let markIndex = 0; markIndex < count; markIndex++) {
      const mark = P.FPDFPageObj_GetMark(object, markIndex)
      if (mark && readWideBytes((buffer, size, out) => P.FPDFPageObjMark_GetName(mark, buffer, size, out)) === ADDED) return true
    }
    return false
  }
  // Like readWide, for the PDFium functions that answer the length through a pointer.
  function readWideBytes(call) {
    return scratch(4, (lengthPointer) => {
      if (!call(0, 0, lengthPointer)) return ''
      const size = u32(lengthPointer)
      if (size <= 2) return ''
      return scratch(size, (pointer) => { call(pointer, size, lengthPointer); return M.UTF16ToString(pointer) })
    })
  }

  // ---- documents ------------------------------------------------------------------------------------------------
  function entry(id) {
    const found = docs.get(id)
    if (!found) throw new PdfError('closed', 'O documento foi fechado.')
    return found
  }
  function open(bytes, password = '') {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const memory = bytesIn(data)
    const doc = P.FPDF_LoadMemDocument(memory, data.byteLength, password || '')
    if (!doc) {
      const code = P.FPDF_GetLastError()
      free(memory)
      if (code === 4) throw new PdfError('password', password ? 'Senha incorreta.' : 'Este PDF está protegido por senha.')
      throw new PdfError('format', 'Não foi possível abrir este arquivo como PDF. Ele pode estar corrompido.')
    }
    const id = nextId++
    docs.set(id, { doc, memory, keep: [], fontChars: new Map(), password: password || '' })
    return id
  }
  function create() {
    const id = nextId++
    docs.set(id, { doc: P.FPDF_CreateNewDocument(), memory: 0, keep: [], fontChars: new Map(), password: '' })
    return id
  }
  function close(id) {
    const found = docs.get(id)
    if (!found) return
    P.FPDF_CloseDocument(found.doc)
    free(found.memory)
    found.keep.forEach(free)
    docs.delete(id)
  }
  // Leaving a tool closes everything it opened (only one tool is open at a time).
  function closeAll() { for (const id of [...docs.keys()]) close(id) }
  function save(id) {
    const { doc } = entry(id)
    const writer = P.PDFiumExt_OpenFileWriter()
    try {
      if (!P.PDFiumExt_SaveAsCopy(doc, writer)) throw new PdfError('save', 'Não foi possível gravar o PDF.')
      const size = P.PDFiumExt_GetFileWriterSize(writer)
      return scratch(size, (pointer) => { P.PDFiumExt_GetFileWriterData(writer, pointer, size); return M.HEAPU8.slice(pointer, pointer + size) })
    } finally { P.PDFiumExt_CloseFileWriter(writer) }
  }
  function withPage(id, index, task, { write = false } = {}) {
    const { doc } = entry(id)
    const page = P.FPDF_LoadPage(doc, index)
    if (!page) throw new PdfError('page', `Não foi possível abrir a página ${index + 1}.`)
    try {
      const result = task(page, doc)
      if (write) P.FPDFPage_GenerateContent(page)
      return result
    } finally { P.FPDF_ClosePage(page) }
  }
  async function withPageAsync(id, index, task) {
    const { doc } = entry(id)
    const page = P.FPDF_LoadPage(doc, index)
    if (!page) throw new PdfError('page', `Não foi possível abrir a página ${index + 1}.`)
    try {
      const result = await task(page, doc)
      P.FPDFPage_GenerateContent(page)
      return result
    } finally { P.FPDF_ClosePage(page) }
  }

  // Page size as seen and the matrix from the page's own space to it (geometry.js), asked to PDFium itself so the crop
  // box and the rotation are exactly the ones it draws with.
  function geometryOf(page) {
    const width = P.FPDF_GetPageWidthF(page), height = P.FPDF_GetPageHeightF(page)
    const rotation = P.FPDFPage_GetRotation(page)
    const W = Math.max(1, Math.round(width * 1000)), H = Math.max(1, Math.round(height * 1000))
    const device = (x, y) => scratch(8, (pointer) => { P.FPDF_PageToDevice(page, 0, 0, W, H, 0, x, y, pointer, pointer + 4); return [M.getValue(pointer, 'i32') / 1000, M.getValue(pointer + 4, 'i32') / 1000] })
    const origin = device(0, 0), ux = device(1000, 0), uy = device(0, 1000)
    const tidy = (value) => Math.abs(value - Math.round(value)) < 0.01 ? Math.round(value) : value
    const matrix = [tidy((ux[0] - origin[0]) / 1000), tidy((ux[1] - origin[1]) / 1000), tidy((uy[0] - origin[0]) / 1000), tidy((uy[1] - origin[1]) / 1000), origin[0], origin[1]]
    return { width, height, rotation, matrix }
  }
  function info(id) {
    const { doc } = entry(id)
    const count = P.FPDF_GetPageCount(doc)
    const pages = []
    for (let index = 0; index < count; index++) pages.push(withPage(id, index, (page) => geometryOf(page)))
    return { pageCount: count, pages, encrypted: Boolean(P.EPDF_IsEncrypted(doc)), title: readWide((buffer, size) => P.FPDF_GetMetaText(doc, 'Title', buffer, size)) }
  }

  // ---- drawing --------------------------------------------------------------------------------------------------
  // RGBA pixels of a page at `scale` (1 = one point per pixel). `hide`: objects left out of this drawing only (the text
  // being edited, so the person sees the page without it while typing).
  function render(id, index, { scale = 1, hide = [] } = {}) {
    return withPage(id, index, (page) => {
      const removed = []
      for (const objectIndex of [...hide].sort((a, b) => b - a)) {
        const object = P.FPDFPage_GetObject(page, objectIndex)
        if (object && P.FPDFPage_RemoveObject(page, object)) removed.unshift([objectIndex, object])
      }
      try { return drawPage(page, scale) } finally {
        // Put the hidden objects back where they were: nothing changed in the document.
        for (const [objectIndex, object] of removed) P.FPDFPage_InsertObjectAtIndex(page, object, objectIndex)
      }
    })
  }
  function drawPage(page, scale) {
    const width = Math.max(1, Math.round(P.FPDF_GetPageWidthF(page) * scale)), height = Math.max(1, Math.round(P.FPDF_GetPageHeightF(page) * scale))
    const bitmap = P.FPDFBitmap_Create(width, height, 1)
    try {
      P.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF)
      // 0x01 annotations, 0x10 RGBA byte order.
      P.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0x01 | 0x10)
      const buffer = P.FPDFBitmap_GetBuffer(bitmap), stride = P.FPDFBitmap_GetStride(bitmap)
      const pixels = new Uint8ClampedArray(width * height * 4)
      for (let row = 0; row < height; row++) pixels.set(M.HEAPU8.subarray(buffer + row * stride, buffer + row * stride + width * 4), row * width * 4)
      return { width, height, pixels }
    } finally { P.FPDFBitmap_Destroy(bitmap) }
  }

  // The page drawn without its letters: lines, boxes, colored bands and pictures stay (PDF para Word puts it behind the
  // text, which stays editable). Null when the page has no drawing (only text, or text and pictures). `photo`: it has
  // pictures (JPEG suits it better than PNG). The letters are made invisible only while drawing, also inside forms.
  function background(id, index, { scale = 2 } = {}) {
    return withPage(id, index, (page) => {
      const hidden = []
      let drawings = 0, pictures = 0
      const walk = (count, get) => {
        for (let objectIndex = 0; objectIndex < count; objectIndex++) {
          const object = get(objectIndex)
          const type = OBJ[P.FPDFPageObj_GetType(object)]
          if (type === 'text') {
            const mode = P.FPDFTextObj_GetTextRenderMode(object)
            if (mode !== 3) { hidden.push([object, mode]); P.FPDFTextObj_SetTextRenderMode(object, 3) }
          } else if (type === 'form') walk(P.FPDFFormObj_CountObjects(object), (inner) => P.FPDFFormObj_GetObject(object, inner))
          else if (type === 'image') pictures++
          else drawings++
        }
      }
      try {
        walk(P.FPDFPage_CountObjects(page), (objectIndex) => P.FPDFPage_GetObject(page, objectIndex))
        if (!drawings) return null
        return { ...drawPage(page, scale), photo: pictures > 0 }
      } finally { for (const [object, mode] of hidden) P.FPDFTextObj_SetTextRenderMode(object, mode) }
    })
  }

  // ---- reading a page -------------------------------------------------------------------------------------------
  function fontInfo(font) {
    const name = readUtf8((buffer, size) => P.FPDFFont_GetBaseFontName(font, buffer, size))
    const family = readUtf8((buffer, size) => P.FPDFFont_GetFamilyName(font, buffer, size))
    const flags = P.FPDFFont_GetFlags(font)
    const weight = P.FPDFFont_GetWeight(font)
    const italicAngle = scratch(4, (pointer) => P.FPDFFont_GetItalicAngle(font, pointer) ? M.getValue(pointer, 'i32') : 0)
    const embedded = P.FPDFFont_GetIsEmbedded(font) === 1
    const key = `${name}|${embedded ? 1 : 0}|${flags}`
    return { name, family, flags, weight, italicAngle, embedded, key, ...fontStyleOf({ name, family, flags, weight, italicAngle }) }
  }
  function textOf(object, textPage) {
    return readWide((buffer, size) => P.FPDFTextObj_GetText(object, textPage, buffer, size))
  }
  function fontSize(object) { return scratch(4, (pointer) => P.FPDFTextObj_GetFontSize(object, pointer) ? f32(pointer) : 12) }

  // The objects of a page as the editor needs them: texts (with font, size, color and position), images, the rest only
  // by their box. Also learns which letters each embedded font of the document has (the ones already drawn with it).
  function pageObjects(id, index) {
    const state = entry(id)
    return withPage(id, index, (page) => {
      const geometry = geometryOf(page)
      const textPage = P.FPDFText_LoadPage(page)
      const objects = []
      try {
        const count = P.FPDFPage_CountObjects(page)
        for (let objectIndex = 0; objectIndex < count; objectIndex++) {
          const object = P.FPDFPage_GetObject(page, objectIndex)
          const type = OBJ[P.FPDFPageObj_GetType(object)] || 'other'
          const bounds = readBounds(object)
          if (!bounds) continue
          if (type === 'text') {
            const text = textOf(object, textPage)
            const font = fontInfo(P.FPDFTextObj_GetFont(object))
            const chars = state.fontChars.get(font.key) || new Set()
            for (const char of text) chars.add(char)
            state.fontChars.set(font.key, chars)
            objects.push({ index: objectIndex, type, text, bounds, matrix: readMatrix(object), size: fontSize(object), font, color: readColor(object), mode: P.FPDFTextObj_GetTextRenderMode(object), added: isAdded(object) })
          } else if (type === 'image') {
            const pixels = scratch(8, (pointer) => P.FPDFImageObj_GetImagePixelSize(object, pointer, pointer + 4) ? [u32(pointer), u32(pointer, 1)] : [0, 0])
            objects.push({ index: objectIndex, type, bounds, matrix: readMatrix(object), pixels, added: isAdded(object) })
          } else objects.push({ index: objectIndex, type, bounds, added: type === 'path' && isAdded(object) })
        }
      } finally { P.FPDFText_ClosePage(textPage) }
      return { geometry, objects }
    })
  }

  // Every character of the page with its box (page space) and style: search, redaction of words, PDF to Word.
  function pageChars(id, index, { style = false } = {}) {
    return withPage(id, index, (page) => {
      const geometry = geometryOf(page)
      const textPage = P.FPDFText_LoadPage(page)
      try {
        const count = P.FPDFText_CountChars(textPage)
        const chars = []
        scratch(32, (pointer) => {
          for (let charIndex = 0; charIndex < count; charIndex++) {
            const code = P.FPDFText_GetUnicode(textPage, charIndex)
            const char = code ? String.fromCodePoint(code) : ''
            const box = P.FPDFText_GetCharBox(textPage, charIndex, pointer, pointer + 8, pointer + 16, pointer + 24)
              ? [M.getValue(pointer, 'double'), M.getValue(pointer + 16, 'double'), M.getValue(pointer + 8, 'double'), M.getValue(pointer + 24, 'double')] : null
            const item = { char, box, generated: P.FPDFText_IsGenerated(textPage, charIndex) === 1 }
            if (style) {
              // The size as seen: the font size times the scale of the letter's matrix (Chrome writes 32 px fonts in a
              // page scaled by 0.75; other programs write size 1 scaled by 12).
              const scaleOf = P.FPDFText_GetMatrix(textPage, charIndex, pointer) ? Math.hypot(M.getValue(pointer + 8, 'float'), M.getValue(pointer + 12, 'float')) : 1
              item.size = P.FPDFText_GetFontSize(textPage, charIndex) * (scaleOf > 0.01 ? scaleOf : 1)
              item.weight = P.FPDFText_GetFontWeight(textPage, charIndex)
              item.font = readUtf8((buffer, size) => P.FPDFText_GetFontInfo(textPage, charIndex, buffer, size, pointer + 28))
              item.flags = M.getValue(pointer + 28, 'i32')
              item.color = P.FPDFText_GetFillColor(textPage, charIndex, pointer, pointer + 4, pointer + 8, pointer + 12) ? [u32(pointer), u32(pointer, 1), u32(pointer, 2)] : [0, 0, 0]
              item.origin = P.FPDFText_GetCharOrigin(textPage, charIndex, pointer, pointer + 8) ? [M.getValue(pointer, 'double'), M.getValue(pointer + 8, 'double')] : null
            }
            chars.push(item)
          }
        })
        return { geometry, chars }
      } finally { P.FPDFText_ClosePage(textPage) }
    })
  }

  // ---- fonts for new texts --------------------------------------------------------------------------------------
  const coverage = new Map()
  // The text as the editor's font `key` can write it: letters the font does not have are left out and listed (`missing`).
  async function writable(key, text) {
    if (!fontBytes || !subset) throw new PdfError('font', 'As fontes do editor não foram carregadas.')
    const bytes = await fontBytes(key)
    if (!coverage.has(key)) coverage.set(key, charactersOf(bytes))
    const has = coverage.get(key)
    const missing = new Set()
    const kept = [...String(text).replace(/\t/g, ' ')].filter((char) => {
      if (char === '\n' || has.has(char.codePointAt(0))) return true
      missing.add(char)
      return false
    }).join('')
    return { bytes, text: kept, missing: [...missing] }
  }
  function loadFont(doc, bytes, text) {
    const data = subset(bytes, text)
    const pointer = bytesIn(data)
    try {
      const font = P.FPDFText_LoadFont(doc, pointer, data.byteLength, 2, true)
      if (!font) throw new PdfError('font', 'Não foi possível usar a fonte escolhida.')
      return font
    } finally { free(pointer) }
  }
  // The PDF's own font draws the new text only when it surely has every letter: a font that is not embedded has the
  // WinAnsi ones; an embedded one (usually cut down to the letters the document uses) only the letters already drawn with it.
  function originalCovers(state, font, text) {
    const letters = [...text].filter((char) => char.trim())
    if (!font.embedded) return letters.every(winAnsi)
    const known = state.fontChars.get(font.key)
    return Boolean(known) && letters.every((char) => known.has(char))
  }
  function setText(object, text) {
    const pointer = wide(text)
    try { return P.FPDFText_SetText(object, pointer) } finally { free(pointer) }
  }
  function newTextObject(doc, font, size, text) {
    const object = P.FPDFPageObj_CreateTextObj(doc, font, size)
    if (!object) throw new PdfError('text', 'Não foi possível escrever o texto.')
    setText(object, text)
    return object
  }
  const sameText = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

  // ---- editing --------------------------------------------------------------------------------------------------
  function indexOfObject(page, object) {
    const count = P.FPDFPage_CountObjects(page)
    for (let objectIndex = 0; objectIndex < count; objectIndex++) if (P.FPDFPage_GetObject(page, objectIndex) === object) return objectIndex
    return count
  }
  // Replaces a run of text objects (same style, in reading order) by `text`, inside an open page. Lines of `text` after the
  // first go below it. `style`: family ('original' keeps the PDF's font when it can), bold, italic, size (points, as seen),
  // color [r, g, b], cover [r, g, b] (a box of that color under the new text, over what was there). Answers the objects now
  // on the page, the font used and the letters left out.
  // The invisible words the OCR put over a scanned page (render mode 3) become visible text: the box `cover` hides the
  // letters of the picture and the new text is written where they were.
  async function replaceRun(state, page, doc, objects, text, style = {}) {
    const first = objects[0]
    const scanned = P.FPDFTextObj_GetTextRenderMode(first) === 3
    const read = readMatrix(first)
    // The OCR words are stretched to the width of each word in the picture: the new text keeps only their height.
    const matrix = scanned ? [read[3], -read[2], read[2], read[3], read[4], read[5]] : read
    const scaleY = Math.hypot(matrix[2], matrix[3]) || 1
    const baseSize = fontSize(first)
    const size = style.size ? style.size / scaleY : baseSize
    const original = fontInfo(P.FPDFTextObj_GetFont(first))
    const color = style.color ? [...style.color.slice(0, 3), scanned ? 255 : readColor(first)[3]] : scanned ? [0, 0, 0, 255] : readColor(first)
    const mode = scanned ? 0 : P.FPDFTextObj_GetTextRenderMode(first)
    const family = !style.family || style.family === 'original' ? (scanned ? 'sans' : original.family) : style.family
    const bold = style.bold ?? (scanned ? false : original.bold), italic = style.italic ?? (scanned ? false : original.italic)
    let lines = String(text).replace(/\r/g, '').replace(/\t/g, ' ').split('\n')
    const keepFont = !scanned && (!style.family || style.family === 'original') && bold === original.bold && italic === original.italic && originalCovers(state, original, lines.join(''))
    let insertAt = indexOfObject(page, first)
    if (style.cover) {
      const boxes = objects.map(readBounds).filter(Boolean)
      if (boxes.length) {
        const pad = baseSize * scaleY * 0.18
        const l = Math.min(...boxes.map((box) => box[0])) - pad, b = Math.min(...boxes.map((box) => box[1])) - pad
        const r = Math.max(...boxes.map((box) => box[2])) + pad, t = Math.max(...boxes.map((box) => box[3])) + pad
        const box = P.FPDFPageObj_CreateNewRect(l, b, r - l, t - b)
        P.FPDFPageObj_SetFillColor(box, style.cover[0], style.cover[1], style.cover[2], 255)
        P.FPDFPath_SetDrawMode(box, 1, false)
        P.FPDFPage_InsertObjectAtIndex(page, box, insertAt)
        insertAt++
      }
    }
    // Simplest and most faithful case: one line, same font and size: the object keeps everything (spacing, clipping,
    // color space) and only its text changes.
    if (keepFont && lines.length === 1 && Math.abs(size - baseSize) < 0.01) {
      const reader = P.FPDFText_LoadPage(page)
      const before = textOf(first, reader)
      P.FPDFText_ClosePage(reader)
      setText(first, lines[0])
      const probe = P.FPDFText_LoadPage(page)
      const back = textOf(first, probe)
      P.FPDFText_ClosePage(probe)
      if (sameText(back, lines[0])) {
        if (style.color) P.FPDFPageObj_SetFillColor(first, color[0], color[1], color[2], color[3])
        for (const object of objects.slice(1).reverse()) { P.FPDFPage_RemoveObject(page, object); P.FPDFPageObj_Destroy(object) }
        return { objects: [first], font: 'original', missing: [] }
      }
      setText(first, before)
    }
    const place = (font) => lines.map((line, lineIndex) => {
      if (line === '') return null
      const object = newTextObject(doc, font, size, line)
      const gap = lineIndex * size * 1.2
      setMatrix(object, [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - matrix[2] * gap, matrix[5] - matrix[3] * gap])
      P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], color[3])
      if (mode > 0) P.FPDFTextObj_SetTextRenderMode(object, mode)
      return object
    }).filter(Boolean)
    const insert = (created) => created.forEach((object, offset) => P.FPDFPage_InsertObjectAtIndex(page, object, insertAt + offset))
    for (const object of [...objects].reverse()) P.FPDFPage_RemoveObject(page, object)
    const destroyOld = () => objects.forEach((object) => P.FPDFPageObj_Destroy(object))
    if (keepFont) {
      // A font that was kept may still fail for a letter: the text read back (with the objects on the page) tells.
      const created = place(P.FPDFTextObj_GetFont(first))
      insert(created)
      const probe = P.FPDFText_LoadPage(page)
      const ok = created.every((object, offset) => sameText(textOf(object, probe), lines.filter((line) => line !== '')[offset]))
      P.FPDFText_ClosePage(probe)
      if (ok) { destroyOld(); return { objects: created, font: 'original', missing: [] } }
      for (const object of created) { P.FPDFPage_RemoveObject(page, object); P.FPDFPageObj_Destroy(object) }
    }
    destroyOld()
    const key = fontKey(family, bold, italic)
    const usable = await writable(key, lines.join('\n'))
    lines = usable.text.split('\n')
    const created = place(loadFont(doc, usable.bytes, usable.text))
    insert(created)
    return { objects: created, font: key, missing: usable.missing }
  }

  // Edits a line of the page: `runs` = [{ indices, text, style }] from left to right (each run = text objects of one style).
  // Runs whose text or style changed are written again; when a run gets longer or shorter, the runs after it on the line
  // move along, so the line does not overlap or open a hole. Indices are the page's object order before the edit.
  async function editLine(id, index, runs, { reflow = true } = {}) {
    const state = entry(id)
    return withPageAsync(id, index, async (page, doc) => {
      const handles = runs.map((run) => run.indices.map((objectIndex) => P.FPDFPage_GetObject(page, objectIndex)).filter(Boolean))
      if (!handles.length || !handles[0].length) throw new PdfError('text', 'O texto não foi encontrado na página.')
      const lead = readMatrix(handles[0][0])
      const length = Math.hypot(lead[0], lead[1]) || 1
      const dir = [lead[0] / length, lead[1] / length]
      const endOf = (objects) => Math.max(...objects.map(readBounds).filter(Boolean).flatMap(([l, b, r, t]) => [[l, b], [r, b], [l, t], [r, t]]).map(([x, y]) => x * dir[0] + y * dir[1]))
      const fonts = [], missing = new Set()
      let shift = 0
      for (let runIndex = 0; runIndex < runs.length; runIndex++) {
        let objects = handles[runIndex]
        if (!objects.length) continue
        if (shift) for (const object of objects) P.FPDFPageObj_Transform(object, 1, 0, 0, 1, dir[0] * shift, dir[1] * shift)
        const run = runs[runIndex]
        if (!run.changed) continue
        const before = endOf(objects)
        const result = await replaceRun(state, page, doc, objects, run.text, run.style)
        objects = result.objects
        fonts.push(result.font)
        result.missing.forEach((char) => missing.add(char))
        // The first line's end decides how much the rest of the line moves.
        if (reflow && objects.length) shift += endOf(objects.slice(0, 1)) - before
      }
      return { fonts, missing: [...missing] }
    })
  }
  // One run (all of `indices`) replaced by `text`.
  async function editText(id, index, indices, text, style = {}) {
    const result = await editLine(id, index, [{ indices, text, style, changed: true }], { reflow: false })
    return { font: result.fonts[0], missing: result.missing }
  }

  // A new text at a place of the page seen on the screen: `left`, `top` in display points (top of the first line).
  // `baseline` (display points) instead of `top` places the first line exactly where the editor on the screen showed it.
  async function addText(id, index, { left, top = 0, baseline: firstBaseline, text, family = 'sans', bold = false, italic = false, size = 12, color = [0, 0, 0], opacity = 1, angle = 0, lineHeight = 1.2 }) {
    return withPageAsync(id, index, async (page, doc) => {
      const geometry = geometryOf(page)
      const toPage = invert(geometry.matrix)
      const usable = await writable(fontKey(family, bold, italic), String(text).replace(/\r/g, ''))
      const lines = usable.text.split('\n')
      const font = loadFont(doc, usable.bytes, usable.text)
      const ascent = scratch(4, (pointer) => P.FPDFFont_GetAscent(font, size, pointer) ? f32(pointer) : size * 0.9)
      const radians = (angle * Math.PI) / 180, cos = Math.cos(radians), sin = Math.sin(radians)
      lines.forEach((line, lineIndex) => {
        if (!line) return
        const object = newTextObject(doc, font, size, line)
        const baseline = (firstBaseline ?? top + ascent) + lineIndex * size * lineHeight
        // Text space (y up) to display space (y down), turned by `angle` around the start of the line.
        const toDisplay = [cos, sin, sin, -cos, left, baseline]
        setMatrix(object, multiply(toDisplay, toPage))
        P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], Math.round(255 * opacity))
        P.FPDFPage_InsertObject(page, markAdded(object))
      })
      return { missing: usable.missing }
    })
  }

  // An image (JPEG or PNG bytes) in a box of the page seen on the screen (display points).
  function addImage(id, index, { bytes, mime, left, top, width, height }) {
    return withPage(id, index, (page, doc) => {
      const geometry = geometryOf(page)
      const object = P.FPDFPageObj_NewImageObj(doc)
      const pointer = bytesIn(bytes)
      try {
        const loaded = mime === 'image/png' ? P.EPDFImageObj_SetPng(0, 0, object, pointer, bytes.byteLength) : P.EPDFImageObj_SetJpeg(0, 0, object, pointer, bytes.byteLength)
        if (!loaded) { P.FPDFPageObj_Destroy(object); throw new PdfError('image', 'Não foi possível usar esta imagem.') }
      } finally { free(pointer) }
      const toPage = invert(geometry.matrix)
      const m = multiply([width, 0, 0, -height, left, top + height], toPage)
      P.FPDFImageObj_SetMatrix(object, m[0], m[1], m[2], m[3], m[4], m[5])
      P.FPDFPage_InsertObject(page, markAdded(object))
      return true
    }, { write: true })
  }

  function removeObjects(id, index, indices) {
    return withPage(id, index, (page) => {
      for (const objectIndex of [...indices].sort((a, b) => b - a)) {
        const object = P.FPDFPage_GetObject(page, objectIndex)
        if (object && P.FPDFPage_RemoveObject(page, object)) P.FPDFPageObj_Destroy(object)
      }
      return true
    }, { write: true })
  }

  // Moves / resizes objects as seen on the screen: `dx`, `dy` in display points; `sx`, `sy` scale around (`ax`, `ay`).
  function transformObjects(id, index, indices, { dx = 0, dy = 0, sx = 1, sy = 1, ax = 0, ay = 0 }) {
    return withPage(id, index, (page) => {
      const display = geometryOf(page).matrix
      const change = [sx, 0, 0, sy, ax - sx * ax + dx, ay - sy * ay + dy]
      const t = multiply(multiply(display, change), invert(display))
      for (const objectIndex of indices) {
        const object = P.FPDFPage_GetObject(page, objectIndex)
        if (object) P.FPDFPageObj_Transform(object, t[0], t[1], t[2], t[3], t[4], t[5])
      }
      return true
    }, { write: true })
  }

  // A filled rectangle (display points): the "corretivo" over something, or a colored box.
  function addRect(id, index, { left, top, width, height, color = [255, 255, 255], opacity = 1 }) {
    return withPage(id, index, (page) => {
      const toPage = invert(geometryOf(page).matrix)
      const corners = [apply(toPage, left, top), apply(toPage, left + width, top + height)]
      const l = Math.min(corners[0][0], corners[1][0]), b = Math.min(corners[0][1], corners[1][1])
      const object = P.FPDFPageObj_CreateNewRect(l, b, Math.abs(corners[1][0] - corners[0][0]), Math.abs(corners[1][1] - corners[0][1]))
      P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], Math.round(255 * opacity))
      P.FPDFPath_SetDrawMode(object, 1, false)
      P.FPDFPage_InsertObject(page, markAdded(object))
      return true
    }, { write: true })
  }

  // ---- pages ----------------------------------------------------------------------------------------------------
  // A new document with pages of open documents, in order: `items` = [{ id, index, rotate }] (`rotate`: quarter turns added
  // to the page's own rotation). Answers the new document's id.
  function compose(items) {
    const target = create()
    const out = entry(target).doc
    let position = 0
    try {
      for (let start = 0; start < items.length;) {
        // Consecutive pages of the same document go in one call.
        let end = start + 1
        while (end < items.length && items[end].id === items[start].id) end++
        const run = items.slice(start, end)
        const pointer = malloc(run.length * 4)
        run.forEach((item, offset) => M.setValue(pointer + offset * 4, item.index, 'i32'))
        const ok = P.FPDF_ImportPagesByIndex(out, entry(run[0].id).doc, pointer, run.length, position)
        free(pointer)
        if (!ok) throw new PdfError('compose', 'Não foi possível juntar as páginas.')
        run.forEach((item, offset) => {
          if (!item.rotate) return
          const page = P.FPDF_LoadPage(out, position + offset)
          P.FPDFPage_SetRotation(page, (((P.FPDFPage_GetRotation(page) + item.rotate) % 4) + 4) % 4)
          P.FPDFPage_GenerateContent(page)
          P.FPDF_ClosePage(page)
        })
        position += run.length
        start = end
      }
      return target
    } catch (error) { close(target); throw error }
  }

  // The document `id` with its pages as `plan` says, keeping what is the document's own (form fields, bookmarks, the
  // document's properties): `plan` = [{ id, index, rotate } | { blank: { width, height } }]; pages of `id` that are not in
  // it are removed; pages of other documents are brought in. Answers a new document (the one of `id` stays as it was).
  function arrange(id, plan) {
    const saved = save(id)
    // A protected PDF is saved still protected: it opens again with the same password.
    const target = open(saved, entry(id).password)
    const doc = entry(target).doc
    let copy = 0
    try {
      // Pages from other documents and blank pages go to the end first; then the order is set in one move.
      const order = []
      for (const item of plan) {
        if (item.blank) {
          const at = P.FPDF_GetPageCount(doc)
          const page = P.FPDFPage_New(doc, at, item.blank.width || 595.28, item.blank.height || 841.89)
          if (!page) throw new PdfError('arrange', 'Não foi possível incluir a página em branco.')
          P.FPDFPage_GenerateContent(page); P.FPDF_ClosePage(page)
          order.push({ at, rotate: item.rotate || 0 })
        } else if (item.id === id) order.push({ at: item.index, rotate: item.rotate || 0, own: true })
        else {
          const at = P.FPDF_GetPageCount(doc)
          const pointer = malloc(4)
          M.setValue(pointer, item.index, 'i32')
          const ok = P.FPDF_ImportPagesByIndex(doc, entry(item.id).doc, pointer, 1, at)
          free(pointer)
          if (!ok) throw new PdfError('arrange', 'Não foi possível incluir a página do outro PDF.')
          order.push({ at, rotate: item.rotate || 0 })
        }
      }
      // A page of the document used twice: the second time it is a copy (imported from the saved original).
      const used = new Set()
      for (const item of order) {
        if (!item.own) continue
        if (!used.has(item.at)) { used.add(item.at); continue }
        if (!copy) copy = open(saved, entry(id).password)
        // The copy's form fields become part of its drawing: two pages with the same field crash PDFium when saving.
        withPage(copy, item.at, (page) => P.FPDFPage_Flatten(page, 1))
        const at = P.FPDF_GetPageCount(doc)
        const pointer = malloc(4)
        M.setValue(pointer, item.at, 'i32')
        const ok = P.FPDF_ImportPagesByIndex(doc, entry(copy).doc, pointer, 1, at)
        free(pointer)
        if (!ok) throw new PdfError('arrange', 'Não foi possível repetir a página.')
        item.at = at
      }
      const total = P.FPDF_GetPageCount(doc)
      const keep = new Set(order.map((item) => item.at))
      // Removing pages shifts the ones after them: each place in `order` follows.
      for (let pageIndex = total - 1; pageIndex >= 0; pageIndex--) {
        if (keep.has(pageIndex)) continue
        P.FPDFPage_Delete(doc, pageIndex)
        for (const item of order) if (item.at > pageIndex) item.at--
      }
      if (order.length) {
        const pointer = malloc(order.length * 4)
        order.forEach((item, offset) => M.setValue(pointer + offset * 4, item.at, 'i32'))
        const moved = P.FPDF_MovePages(doc, pointer, order.length, 0)
        free(pointer)
        if (!moved) throw new PdfError('arrange', 'Não foi possível pôr as páginas na nova ordem.')
      }
      order.forEach((item, pageIndex) => {
        if (!item.rotate) return
        const page = P.FPDF_LoadPage(doc, pageIndex)
        P.FPDFPage_SetRotation(page, (((P.FPDFPage_GetRotation(page) + item.rotate) % 4) + 4) % 4)
        P.FPDFPage_GenerateContent(page)
        P.FPDF_ClosePage(page)
      })
      return target
    } catch (error) { close(target); throw error } finally { if (copy) close(copy) }
  }

  // Turns a page by quarter turns (clockwise as seen).
  function rotatePage(id, index, quarters = 1) {
    return withPage(id, index, (page) => { P.FPDFPage_SetRotation(page, (((P.FPDFPage_GetRotation(page) + quarters) % 4) + 4) % 4); return geometryOf(page) }, { write: true })
  }

  function insertBlankPage(id, at, width = 595.28, height = 841.89) {
    const page = P.FPDFPage_New(entry(id).doc, at, width, height)
    if (page) { P.FPDFPage_GenerateContent(page); P.FPDF_ClosePage(page) }
    return Boolean(page)
  }

  // ---- security -------------------------------------------------------------------------------------------------
  // AES-256. `allow`: print, copy, edit. The owner password guards the permissions; when none is given a random one is
  // used, so the restrictions cannot be lifted with the opening password.
  function protect(id, { password, ownerPassword, allow = {} }) {
    const { doc } = entry(id)
    let permissions = PERMISSION_BASE
    if (allow.print !== false) permissions |= 4 | 2048
    if (allow.copy !== false) permissions |= 16 | 512
    if (allow.edit !== false) permissions |= 8 | 32 | 256 | 1024
    const owner = ownerPassword || Array.from({ length: 24 }, () => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 56)]).join('')
    if (!P.EPDF_SetEncryption(doc, String(password || ''), owner, permissions | 0)) throw new PdfError('protect', 'Não foi possível proteger este PDF.')
    return save(id)
  }
  function unprotect(id) {
    const { doc } = entry(id)
    P.EPDF_RemoveEncryption(doc)
    return save(id)
  }

  // ---- redaction ------------------------------------------------------------------------------------------------
  // Removes for good what is under each mark: the letters (also inside forms), the pixels of the images, the drawings
  // entirely inside; then paints the black box. `marks` = [{ page, rects: [[l, b, r, t] page space] }].
  function blackenImage(object, rects) {
    const bitmap = P.FPDFImageObj_GetBitmap(object)
    if (!bitmap) return false
    try {
      const width = P.FPDFBitmap_GetWidth(bitmap), height = P.FPDFBitmap_GetHeight(bitmap), stride = P.FPDFBitmap_GetStride(bitmap)
      const format = P.FPDFBitmap_GetFormat(bitmap)
      const bytesPerPixel = format === 1 ? 1 : format === 2 ? 3 : 4
      const matrix = readMatrix(object)
      const buffer = P.FPDFBitmap_GetBuffer(bitmap)
      const heap = M.HEAPU8
      let changed = false
      // Each pixel's center, taken to the page: inside a mark, it turns black. Only the pixels in the marks' reach are visited.
      const toImage = invert(matrix)
      for (const rect of rects) {
        const corners = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[0], rect[3]], [rect[2], rect[3]]].map(([x, y]) => apply(toImage, x, y))
        const us = corners.map((c) => c[0]), vs = corners.map((c) => c[1])
        const x0 = Math.max(0, Math.floor(Math.min(...us) * width) - 1), x1 = Math.min(width, Math.ceil(Math.max(...us) * width) + 1)
        const y0 = Math.max(0, Math.floor((1 - Math.max(...vs)) * height) - 1), y1 = Math.min(height, Math.ceil((1 - Math.min(...vs)) * height) + 1)
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const [px, py] = apply(matrix, (x + 0.5) / width, 1 - (y + 0.5) / height)
            if (px < rect[0] || px > rect[2] || py < rect[1] || py > rect[3]) continue
            const offset = buffer + y * stride + x * bytesPerPixel
            heap[offset] = 0
            if (bytesPerPixel > 1) { heap[offset + 1] = 0; heap[offset + 2] = 0 }
            if (bytesPerPixel === 4) heap[offset + 3] = 255
            changed = true
          }
        }
      }
      if (changed) scratch(4, () => P.FPDFImageObj_SetBitmap(0, 0, object, bitmap))
      return changed
    } finally { P.FPDFBitmap_Destroy(bitmap) }
  }
  function redactObjects(holder, count, get, rects, removeFrom) {
    for (let objectIndex = count - 1; objectIndex >= 0; objectIndex--) {
      const object = get(objectIndex)
      const type = OBJ[P.FPDFPageObj_GetType(object)]
      const bounds = readBounds(object)
      if (!bounds || !rects.some((rect) => intersects(rect, bounds))) continue
      if (type === 'image') blackenImage(object, rects.filter((rect) => intersects(rect, bounds)))
      else if (type === 'form') redactObjects(object, P.FPDFFormObj_CountObjects(object), (inner) => P.FPDFFormObj_GetObject(object, inner), rects, (inner) => P.FPDFFormObj_RemoveObject(object, inner))
      else if ((type === 'path' || type === 'shading') && rects.some((rect) => contains(rect, bounds))) { if (removeFrom(object)) P.FPDFPageObj_Destroy(object) }
    }
  }
  function redact(id, marks, { metadata = true } = {}) {
    const { doc } = entry(id)
    for (const { page: index, rects } of marks) {
      if (!rects.length) continue
      withPage(id, index, (page) => {
        // Comments and form fields over a mark: made part of the page first, so their content is cut like the rest.
        const annotations = P.FPDFPage_GetAnnotCount(page)
        let touches = false
        for (let annotIndex = 0; annotIndex < annotations && !touches; annotIndex++) {
          const annotation = P.FPDFPage_GetAnnot(page, annotIndex)
          const rect = scratch(16, (pointer) => P.FPDFAnnot_GetRect(annotation, pointer) ? [f32(pointer), f32(pointer, 3), f32(pointer, 2), f32(pointer, 1)] : null)
          if (rect) touches = rects.some((mark) => intersects(mark, [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])]))
          P.FPDFPage_CloseAnnot(annotation)
        }
        if (touches) P.FPDFPage_Flatten(page, 1)
      })
      withPage(id, index, (page) => {
        const quads = malloc(rects.length * 32)
        rects.forEach(([l, b, r, t], offset) => [l, t, r, t, l, b, r, b].forEach((value, slot) => M.setValue(quads + offset * 32 + slot * 4, value, 'float')))
        P.EPDFText_RedactInQuads(page, quads, rects.length, true, false)
        free(quads)
        redactObjects(page, P.FPDFPage_CountObjects(page), (objectIndex) => P.FPDFPage_GetObject(page, objectIndex), rects, (object) => P.FPDFPage_RemoveObject(page, object))
        for (const [l, b, r, t] of rects) {
          const box = P.FPDFPageObj_CreateNewRect(l, b, r - l, t - b)
          P.FPDFPageObj_SetFillColor(box, 0, 0, 0, 255)
          P.FPDFPath_SetDrawMode(box, 1, false)
          P.FPDFPage_InsertObject(page, box)
        }
      }, { write: true })
    }
    if (metadata) for (const tag of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']) { const pointer = wide(''); P.EPDF_SetMetaText(doc, tag, pointer); free(pointer) }
    return true
  }
  // The text still found under each mark of a saved PDF (should be nothing): the redaction is checked before the download.
  function textInRects(id, marks) {
    const left = []
    for (const { page: index, rects } of marks) {
      withPage(id, index, (page) => {
        const textPage = P.FPDFText_LoadPage(page)
        for (const [l, b, r, t] of rects) {
          // This one counts characters, not bytes.
          const chars = P.FPDFText_GetBoundedText(textPage, l + 0.5, t - 0.5, r - 0.5, b + 0.5, 0, 0)
          const text = chars > 0 ? scratch((chars + 1) * 2, (pointer) => { P.FPDFText_GetBoundedText(textPage, l + 0.5, t - 0.5, r - 0.5, b + 0.5, pointer, chars + 1); return M.UTF16ToString(pointer) }) : ''
          if (text.trim()) left.push({ page: index, text: text.trim() })
        }
        P.FPDFText_ClosePage(textPage)
      })
    }
    return left
  }

  // ---- stamps ---------------------------------------------------------------------------------------------------
  // Page numbers: `format` with {n} and {total}; `position` 'bottom-center' etc.; `from` first page that gets a number;
  // `start` number of that page.
  function pageNumbers(id, { format = '{n}', position = 'bottom-center', size = 10, margin = 28, from = 0, start = 1, color = [40, 40, 40] }) {
    const { doc } = entry(id)
    const count = P.FPDF_GetPageCount(doc)
    const font = P.FPDFText_LoadStandardFont(doc, 'Helvetica')
    const [vertical, horizontal] = position.split('-')
    for (let index = from; index < count; index++) {
      withPage(id, index, (page) => {
        const geometry = geometryOf(page)
        const text = format.replace('{n}', String(start + index - from)).replace('{total}', String(start + count - 1 - from))
        const object = newTextObject(doc, font, size, text)
        const bounds = readBounds(object)
        const width = bounds ? bounds[2] - bounds[0] : text.length * size * 0.5
        const left = horizontal === 'left' ? margin : horizontal === 'right' ? geometry.width - margin - width : (geometry.width - width) / 2
        const baseline = vertical === 'top' ? margin + size * 0.8 : geometry.height - margin
        setMatrix(object, multiply([1, 0, 0, -1, left, baseline], invert(geometry.matrix)))
        P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], 255)
        P.FPDFPage_InsertObject(page, object)
      }, { write: true })
    }
    return true
  }
  // A watermark across each page: text, opacity 0–1, angle in degrees (counter-clockwise as seen), size (0 = fit the page).
  function watermark(id, { text, size = 0, opacity = 0.18, angle = 45, color = [200, 30, 30], bold = true, pages = null }) {
    const { doc } = entry(id)
    const count = P.FPDF_GetPageCount(doc)
    const font = P.FPDFText_LoadStandardFont(doc, bold ? 'Helvetica-Bold' : 'Helvetica')
    for (let index = 0; index < count; index++) {
      if (pages && !pages.includes(index)) continue
      withPage(id, index, (page) => {
        const geometry = geometryOf(page)
        const probe = newTextObject(doc, font, 100, text)
        const bounds = readBounds(probe)
        P.FPDFPageObj_Destroy(probe)
        const unitWidth = bounds ? (bounds[2] - bounds[0]) / 100 : 0.6 * text.length
        const radians = (angle * Math.PI) / 180, cos = Math.cos(radians), sin = Math.sin(radians)
        // The text takes 70% of the longest line through the page's middle in its direction (the preview uses the same rule).
        const reach = Math.min(geometry.width / Math.max(Math.abs(cos), 1e-6), geometry.height / Math.max(Math.abs(sin), 1e-6))
        const fontSizeUsed = size || Math.max(12, Math.min(160, (reach * 0.7) / Math.max(unitWidth, 0.1)))
        const object = newTextObject(doc, font, fontSizeUsed, text)
        const w = unitWidth * fontSizeUsed, capHeight = fontSizeUsed * 0.7
        const cx = geometry.width / 2, cy = geometry.height / 2
        // Text space → display: start so the text's middle sits on the page's middle, turned by `angle` (y down on screen).
        const toDisplay = [cos, -sin, -sin, -cos, cx - (w / 2) * cos - (capHeight / 2) * sin, cy + (w / 2) * sin - (capHeight / 2) * cos]
        setMatrix(object, multiply(toDisplay, invert(geometry.matrix)))
        P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], Math.round(255 * opacity))
        P.FPDFPage_InsertObject(page, object)
      }, { write: true })
    }
    return true
  }

  // ---- OCR text layer -------------------------------------------------------------------------------------------
  // Invisible words over a scanned page, where the picture shows them: the page can be searched, its text copied, and the
  // editor can write over a line. `words` = [{ text, left, right, baseline, size }] in display points (the line's
  // baseline and the size of its letters, from the OCR).
  function addTextLayer(id, index, words) {
    const { doc } = entry(id)
    const font = P.FPDFText_LoadStandardFont(doc, 'Helvetica')
    return withPage(id, index, (page) => {
      const toPage = invert(geometryOf(page).matrix)
      let added = 0
      for (const { text, left, right, baseline, size } of words) {
        const clean = [...String(text)].filter(winAnsi).join('')
        if (!clean.trim() || !(size > 0) || !(right > left)) continue
        const object = newTextObject(doc, font, size, clean)
        const bounds = readBounds(object)
        const natural = bounds ? bounds[2] - bounds[0] : clean.length * size * 0.5
        const stretch = natural > 0 ? (right - left) / natural : 1
        setMatrix(object, multiply([stretch, 0, 0, -1, left, baseline], toPage))
        P.FPDFTextObj_SetTextRenderMode(object, 3)
        P.FPDFPage_InsertObject(page, object)
        added++
      }
      return added
    }, { write: true })
  }

  // ---- images ---------------------------------------------------------------------------------------------------
  // One page per picture: `items` = [{ bytes, mime: image/jpeg|image/png, width, height (pixels) }]; `layout`: page 'a4' |
  // 'letter' | 'image'; orientation 'auto' | 'portrait' | 'landscape'; margin in points.
  function imagesToPdf(items, { page: pageKind = 'a4', orientation = 'auto', margin = 0 } = {}) {
    const id = create()
    const { doc } = entry(id)
    try {
      items.forEach((item, index) => {
        const ratio = item.width / item.height
        let width, height
        if (pageKind === 'image') { width = item.width * 0.75 + margin * 2; height = item.height * 0.75 + margin * 2 } else {
          const [short, long] = pageKind === 'letter' ? [612, 792] : [595.28, 841.89]
          const landscape = orientation === 'landscape' || (orientation === 'auto' && ratio > 1)
          width = landscape ? long : short; height = landscape ? short : long
        }
        const boxW = width - margin * 2, boxH = height - margin * 2
        const scale = Math.min(boxW / item.width, boxH / item.height)
        const w = pageKind === 'image' ? boxW : item.width * scale, h = pageKind === 'image' ? boxH : item.height * scale
        const page = P.FPDFPage_New(doc, index, width, height)
        const object = P.FPDFPageObj_NewImageObj(doc)
        const pointer = bytesIn(item.bytes)
        const ok = item.mime === 'image/png' ? P.EPDFImageObj_SetPng(0, 0, object, pointer, item.bytes.byteLength) : P.EPDFImageObj_SetJpeg(0, 0, object, pointer, item.bytes.byteLength)
        free(pointer)
        if (!ok) throw new PdfError('image', `Não foi possível usar a imagem ${index + 1}.`)
        P.FPDFImageObj_SetMatrix(object, w, 0, 0, h, (width - w) / 2, (height - h) / 2)
        P.FPDFPage_InsertObject(page, object)
        P.FPDFPage_GenerateContent(page)
        P.FPDF_ClosePage(page)
      })
      return id
    } catch (error) { close(id); throw error }
  }

  // ---- building a document (Word to PDF) -----------------------------------------------------------------------------
  // A new PDF from pages described on the screen (display points, y down): `pages` = [{ width, height, items }], items
  // { type: 'text', x, baseline, text, family, bold, italic, size, color, underline?, strike? } | { type: 'rect', x, y, w, h,
  // fill?, stroke?, width? } | { type: 'line', x1, y1, x2, y2, color, width } | { type: 'image', bytes, mime, x, y, w, h }.
  // Each font is cut once, with every letter the document uses.
  async function buildDocument(pages, { title = '' } = {}) {
    const id = create()
    const { doc } = entry(id)
    try {
      const texts = new Map()
      for (const page of pages) for (const item of page.items) if (item.type === 'text') { const key = fontKey(item.family, item.bold, item.italic); texts.set(key, `${texts.get(key) || ''}${item.text}`) }
      const fonts = new Map(), missing = new Set()
      for (const [key, text] of texts) {
        const usable = await writable(key, [...new Set(text)].join(''))
        usable.missing.forEach((char) => missing.add(char))
        fonts.set(key, { font: loadFont(doc, usable.bytes, usable.text), has: new Set(usable.text) })
      }
      const stroke = (object, color = [0, 0, 0], width = 1) => { P.FPDFPageObj_SetStrokeColor(object, color[0], color[1], color[2], 255); P.FPDFPageObj_SetStrokeWidth(object, width) }
      pages.forEach((spec, pageIndex) => {
        const page = P.FPDFPage_New(doc, pageIndex, spec.width, spec.height)
        if (!page) throw new PdfError('build', 'Não foi possível criar a página.')
        const H = spec.height
        const line = (x1, y1, x2, y2, color, width) => {
          const object = P.FPDFPageObj_CreateNewPath(x1, H - y1)
          P.FPDFPath_LineTo(object, x2, H - y2)
          stroke(object, color, width)
          P.FPDFPath_SetDrawMode(object, 0, true)
          P.FPDFPage_InsertObject(page, object)
        }
        try {
          for (const item of spec.items) {
            if (item.type === 'rect') {
              const object = P.FPDFPageObj_CreateNewRect(item.x, H - item.y - item.h, item.w, item.h)
              if (item.fill) P.FPDFPageObj_SetFillColor(object, item.fill[0], item.fill[1], item.fill[2], 255)
              if (item.stroke) stroke(object, item.stroke, item.width || 0.75)
              P.FPDFPath_SetDrawMode(object, item.fill ? 1 : 0, Boolean(item.stroke))
              P.FPDFPage_InsertObject(page, object)
            } else if (item.type === 'line') line(item.x1, item.y1, item.x2, item.y2, item.color, item.width || 0.75)
            else if (item.type === 'text') {
              const font = fonts.get(fontKey(item.family, item.bold, item.italic))
              const text = [...item.text].filter((char) => font.has.has(char)).join('')
              if (!text.trim()) continue
              const object = newTextObject(doc, font.font, item.size, text)
              setMatrix(object, [item.scaleX || 1, 0, 0, 1, item.x, H - item.baseline])
              const color = item.color || [0, 0, 0]
              P.FPDFPageObj_SetFillColor(object, color[0], color[1], color[2], 255)
              P.FPDFPage_InsertObject(page, object)
              const bounds = readBounds(object)
              const right = bounds ? bounds[2] : item.x + (item.width || 0)
              if (item.underline) line(item.x, item.baseline + item.size * 0.12, right, item.baseline + item.size * 0.12, color, Math.max(0.5, item.size * 0.06))
              if (item.strike) line(item.x, item.baseline - item.size * 0.3, right, item.baseline - item.size * 0.3, color, Math.max(0.5, item.size * 0.06))
            } else if (item.type === 'image') {
              const object = P.FPDFPageObj_NewImageObj(doc)
              const pointer = bytesIn(item.bytes)
              const ok = item.mime === 'image/png' ? P.EPDFImageObj_SetPng(0, 0, object, pointer, item.bytes.byteLength) : P.EPDFImageObj_SetJpeg(0, 0, object, pointer, item.bytes.byteLength)
              free(pointer)
              if (!ok) { P.FPDFPageObj_Destroy(object); continue }
              P.FPDFImageObj_SetMatrix(object, item.w, 0, 0, item.h, item.x, H - item.y - item.h)
              P.FPDFPage_InsertObject(page, object)
            }
          }
          P.FPDFPage_GenerateContent(page)
        } finally { P.FPDF_ClosePage(page) }
      })
      if (title) { const pointer = wide(title); P.EPDF_SetMetaText(doc, 'Title', pointer); free(pointer) }
      return { id, missing: [...missing] }
    } catch (error) { close(id); throw error }
  }

  // The pictures of a page (PDF to Word): where each one is (page space) and its pixels (RGBA).
  function pageImages(id, index) {
    return withPage(id, index, (page) => {
      const found = []
      for (const object of imageObjects(page)) {
        const bounds = readBounds(object)
        const bitmap = P.FPDFImageObj_GetBitmap(object)
        if (!bounds || !bitmap) { if (bitmap) P.FPDFBitmap_Destroy(bitmap); continue }
        try {
          const width = P.FPDFBitmap_GetWidth(bitmap), height = P.FPDFBitmap_GetHeight(bitmap)
          if (width * height > 40e6 || width < 2 || height < 2) continue
          found.push({ bounds, width, height, rgba: bitmapRgba(bitmap, width, height) })
        } finally { P.FPDFBitmap_Destroy(bitmap) }
      }
      return found
    })
  }
  // The pixels of a PDFium bitmap (gray, BGR, BGRx or BGRA) as RGBA.
  function bitmapRgba(bitmap, width, height) {
    const stride = P.FPDFBitmap_GetStride(bitmap), format = P.FPDFBitmap_GetFormat(bitmap), buffer = P.FPDFBitmap_GetBuffer(bitmap)
    const bpp = format === 1 ? 1 : format === 2 ? 3 : 4
    const rgba = new Uint8ClampedArray(width * height * 4)
    const heap = M.HEAPU8
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const source = buffer + y * stride + x * bpp, target = (y * width + x) * 4
        if (bpp === 1) { rgba[target] = rgba[target + 1] = rgba[target + 2] = heap[source]; rgba[target + 3] = 255 } else {
          rgba[target] = heap[source + 2]; rgba[target + 1] = heap[source + 1]; rgba[target + 2] = heap[source]
          rgba[target + 3] = format === 4 ? heap[source + 3] : 255
        }
      }
    }
    return rgba
  }

  // The images of the document (each object once, with how it is drawn), for the compression.
  function* imageObjects(page) {
    function* walk(count, get) {
      for (let objectIndex = 0; objectIndex < count; objectIndex++) {
        const object = get(objectIndex)
        const type = OBJ[P.FPDFPageObj_GetType(object)]
        if (type === 'image') yield object
        else if (type === 'form') yield* walk(P.FPDFFormObj_CountObjects(object), (inner) => P.FPDFFormObj_GetObject(object, inner))
      }
    }
    yield* walk(P.FPDFPage_CountObjects(page), (objectIndex) => P.FPDFPage_GetObject(page, objectIndex))
  }
  function rawImageSize(object) { return P.FPDFImageObj_GetImageDataRaw(object, 0, 0) }
  function imageFilters(object) {
    const count = P.FPDFImageObj_GetImageFilterCount(object)
    const list = []
    for (let filter = 0; filter < count; filter++) list.push(readUtf8((buffer, size) => P.FPDFImageObj_GetImageFilter(object, filter, buffer, size)))
    return list
  }
  // Pictures drawn bigger than needed are made smaller and saved again as JPEG (`encode` turns RGBA pixels into JPEG bytes,
  // given by the worker). `dpi`: the most the picture keeps for its size on the page; `quality` 0–1. An image used on
  // several pages, with transparency or already small is left as it is.
  async function compressImages(id, { dpi = 150, quality = 0.75, encode }) {
    const { doc } = entry(id)
    const count = P.FPDF_GetPageCount(doc)
    const seen = new Map()
    // First pass: how many times each picture appears (same bytes).
    for (let index = 0; index < count; index++) {
      withPage(id, index, (page) => {
        for (const object of imageObjects(page)) {
          const key = `${rawImageSize(object)}:${scratch(8, (pointer) => P.FPDFImageObj_GetImagePixelSize(object, pointer, pointer + 4) ? `${u32(pointer)}x${u32(pointer, 1)}` : '')}`
          seen.set(key, (seen.get(key) || 0) + 1)
        }
      })
    }
    let changed = 0
    for (let index = 0; index < count; index++) {
      await withPageAsync(id, index, async (page) => {
        for (const object of [...imageObjects(page)]) {
          const raw = rawImageSize(object)
          const pixels = scratch(8, (pointer) => P.FPDFImageObj_GetImagePixelSize(object, pointer, pointer + 4) ? [u32(pointer), u32(pointer, 1)] : [0, 0])
          if (seen.get(`${raw}:${pixels[0]}x${pixels[1]}`) > 1 || raw < 20000 || !pixels[0]) continue
          if (P.FPDFPageObj_HasTransparency(object)) continue
          const filters = imageFilters(object)
          if (filters.some((name) => /JBIG2|CCITT/.test(name))) continue
          const matrix = readMatrix(object)
          const shownW = Math.hypot(matrix[0], matrix[1]) / 72, shownH = Math.hypot(matrix[2], matrix[3]) / 72
          const factor = Math.min(1, (dpi * shownW) / pixels[0], (dpi * shownH) / pixels[1])
          const bitmap = P.FPDFImageObj_GetBitmap(object)
          if (!bitmap) continue
          let rgba, width, height
          try {
            width = P.FPDFBitmap_GetWidth(bitmap); height = P.FPDFBitmap_GetHeight(bitmap)
            rgba = bitmapRgba(bitmap, width, height)
            for (let offset = 3; offset < rgba.length; offset += 4) rgba[offset] = 255
          } finally { P.FPDFBitmap_Destroy(bitmap) }
          const jpeg = await encode(rgba, width, height, Math.max(1, Math.round(width * factor)), Math.max(1, Math.round(height * factor)), quality)
          if (!jpeg || jpeg.byteLength > raw * 0.9) continue
          const pointer = bytesIn(jpeg)
          const ok = P.EPDFImageObj_SetJpeg(0, 0, object, pointer, jpeg.byteLength)
          free(pointer)
          if (ok) changed++
        }
      })
    }
    return changed
  }

  return {
    open, create, close, closeAll, save, info, render, background, pageObjects, pageChars, editText, editLine, addText, addImage, removeObjects,
    transformObjects, addRect, compose, arrange, rotatePage, insertBlankPage, protect, unprotect, redact, textInRects, pageNumbers, watermark,
    addTextLayer, imagesToPdf, compressImages, buildDocument, pageImages, count: (id) => P.FPDF_GetPageCount(entry(id).doc),
  }
}
