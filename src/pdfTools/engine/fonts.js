// Ferramentas PDF: the free fonts used when a text is written again (an edit that needs a letter the PDF's own font does
// not have, a new text, page numbers, Word converted to PDF). Each one has the same letter widths as the font people know:
// Liberation Sans = Arial/Helvetica, Liberation Serif = Times New Roman, Liberation Mono = Courier New, Carlito = Calibri.
// The files go with their licenses (fonts/LICENSE-*.txt) and are fetched only when a tool needs them.

export const FONT_FILES = {
  'sans-regular': new URL('../fonts/LiberationSans-Regular.ttf', import.meta.url).href,
  'sans-bold': new URL('../fonts/LiberationSans-Bold.ttf', import.meta.url).href,
  'sans-italic': new URL('../fonts/LiberationSans-Italic.ttf', import.meta.url).href,
  'sans-bolditalic': new URL('../fonts/LiberationSans-BoldItalic.ttf', import.meta.url).href,
  'serif-regular': new URL('../fonts/LiberationSerif-Regular.ttf', import.meta.url).href,
  'serif-bold': new URL('../fonts/LiberationSerif-Bold.ttf', import.meta.url).href,
  'serif-italic': new URL('../fonts/LiberationSerif-Italic.ttf', import.meta.url).href,
  'serif-bolditalic': new URL('../fonts/LiberationSerif-BoldItalic.ttf', import.meta.url).href,
  'mono-regular': new URL('../fonts/LiberationMono-Regular.ttf', import.meta.url).href,
  'mono-bold': new URL('../fonts/LiberationMono-Bold.ttf', import.meta.url).href,
  'mono-italic': new URL('../fonts/LiberationMono-Italic.ttf', import.meta.url).href,
  'mono-bolditalic': new URL('../fonts/LiberationMono-BoldItalic.ttf', import.meta.url).href,
  'calibri-regular': new URL('../fonts/Carlito-Regular.ttf', import.meta.url).href,
  'calibri-bold': new URL('../fonts/Carlito-Bold.ttf', import.meta.url).href,
  'calibri-italic': new URL('../fonts/Carlito-Italic.ttf', import.meta.url).href,
  'calibri-bolditalic': new URL('../fonts/Carlito-BoldItalic.ttf', import.meta.url).href,
}

// The choices shown in the editor, in this order.
export const FONT_FAMILIES = [
  { key: 'sans', label: 'Arial', css: 'GMAC PDF Sans' },
  { key: 'calibri', label: 'Calibri', css: 'GMAC PDF Calibri' },
  { key: 'serif', label: 'Times New Roman', css: 'GMAC PDF Serif' },
  { key: 'mono', label: 'Courier New', css: 'GMAC PDF Mono' },
]
export const familyCss = (key) => FONT_FAMILIES.find((item) => item.key === key)?.css || FONT_FAMILIES[0].css

export const fontKey = (family, bold, italic) => `${FONT_FAMILIES.some((item) => item.key === family) ? family : 'sans'}-${bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'regular'}`

// What a PDF font (or a font name of a Word document) looks like: the family that replaces it, bold and italic.
// `flags` are the PDF font descriptor flags (1 fixed pitch, 2 serif, 64 italic, 1 << 18 force bold).
export function fontStyleOf({ name = '', family = '', flags = 0, weight = 0, italicAngle = 0 } = {}) {
  const text = `${name} ${family}`.toLowerCase().replace(/^[a-z]{6}\+/, '')
  // The weight PDFium gives is often guessed from the stems (an italic Times comes as 610): it counts only when the name
  // says nothing about the style.
  const namedStyle = /[-,]\s*(regular|roman|book|normal|medium|light|italic|oblique|it\b)|italic|oblique/.test(text)
  const bold = /bold|black|heavy|semibold|demi/.test(text) || Boolean(flags & (1 << 18)) || (!namedStyle && weight >= 700)
  const italic = Math.abs(italicAngle) > 0.5 || /italic|oblique|-it\b|,it\b/.test(text) || Boolean(flags & 64)
  let key = 'sans'
  if (/calibri|carlito|aptos|candara|corbel|segoe/.test(text)) key = 'calibri'
  else if (/courier|mono|consol|lucida console|typewriter/.test(text) || (flags & 1)) key = 'mono'
  else if (/times|serif|georgia|garamond|cambria|book|roman|minion|palatino|century|caladea/.test(text) && !/sans/.test(text)) key = 'serif'
  else if ((flags & 2) && !/sans|arial|helvetica|verdana|tahoma/.test(text)) key = 'serif'
  return { family: key, bold, italic }
}

// The characters a TrueType font has (its cmap table, formats 4 and 12): a letter the editor's fonts do not have (a check
// mark, an emoji) is left out of the new text and the screen says so, instead of an empty box in the PDF.
export function charactersOf(font) {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength)
  const tables = view.getUint16(4)
  let cmap = -1
  for (let table = 0; table < tables; table++) {
    const record = 12 + table * 16
    if (String.fromCharCode(font[record], font[record + 1], font[record + 2], font[record + 3]) === 'cmap') cmap = view.getUint32(record + 8)
  }
  const codes = new Set()
  if (cmap < 0) return codes
  const subtables = []
  for (let item = 0; item < view.getUint16(cmap + 2); item++) {
    const record = cmap + 4 + item * 8
    subtables.push({ platform: view.getUint16(record), encoding: view.getUint16(record + 2), offset: cmap + view.getUint32(record + 4) })
  }
  const pick = subtables.find((item) => item.platform === 3 && item.encoding === 10 && view.getUint16(item.offset) === 12)
    || subtables.find((item) => item.platform === 0 && view.getUint16(item.offset) === 12)
    || subtables.find((item) => item.platform === 3 && item.encoding === 1 && view.getUint16(item.offset) === 4)
    || subtables.find((item) => item.platform === 0 && view.getUint16(item.offset) === 4)
  if (!pick) return codes
  const at = pick.offset
  if (view.getUint16(at) === 12) {
    const groups = view.getUint32(at + 12)
    for (let group = 0; group < groups; group++) {
      const record = at + 16 + group * 12
      const start = view.getUint32(record), end = view.getUint32(record + 4), glyph = view.getUint32(record + 8)
      for (let code = start; code <= end && code < 0x110000; code++) if (glyph + code - start) codes.add(code)
    }
    return codes
  }
  const segments = view.getUint16(at + 6) / 2
  const ends = at + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2
  for (let segment = 0; segment < segments; segment++) {
    const end = view.getUint16(ends + segment * 2), start = view.getUint16(starts + segment * 2)
    const delta = view.getInt16(deltas + segment * 2), rangeOffset = view.getUint16(ranges + segment * 2)
    for (let code = start; code <= end && code !== 0xFFFF; code++) {
      let glyph
      if (!rangeOffset) glyph = (code + delta) & 0xFFFF
      else {
        const address = ranges + segment * 2 + rangeOffset + (code - start) * 2
        glyph = address + 1 < view.byteLength ? view.getUint16(address) : 0
        if (glyph) glyph = (glyph + delta) & 0xFFFF
      }
      if (glyph) codes.add(code)
    }
  }
  return codes
}

// harfbuzz (hb-subset) cuts a font down to the letters a text uses, so a new text adds a few kilobytes to the PDF instead of
// the whole font. The cut keeps the letters' table (cmap), which the PDF needs to map each letter back to its character
// (search and copy keep working).
export function createSubsetter(wasmExports) {
  const hb = wasmExports
  hb._initialize?.()
  const heap = () => new Uint8Array(hb.memory.buffer)
  return function subset(font, text) {
    const input = hb.hb_subset_input_create_or_fail()
    if (!input) throw new Error('Não foi possível preparar a fonte.')
    const pointer = hb.malloc(font.byteLength)
    heap().set(font, pointer)
    const blob = hb.hb_blob_create(pointer, font.byteLength, 2, 0, 0)
    const face = hb.hb_face_create(blob, 0)
    hb.hb_blob_destroy(blob)
    const unicodes = hb.hb_subset_input_unicode_set(input)
    for (const char of new Set([...String(text), ' ', '?'])) hb.hb_set_add(unicodes, char.codePointAt(0))
    // No hinting: the PDF is drawn at any size, the hinting tables only make it bigger.
    hb.hb_subset_input_set_flags(input, hb.hb_subset_input_get_flags(input) | 0x1)
    const result = hb.hb_subset_or_fail(face, input)
    hb.hb_subset_input_destroy(input)
    if (!result) { hb.hb_face_destroy(face); hb.free(pointer); throw new Error('Não foi possível preparar a fonte.') }
    const out = hb.hb_face_reference_blob(result)
    const offset = hb.hb_blob_get_data(out, 0), length = hb.hb_blob_get_length(out)
    const bytes = heap().slice(offset, offset + length)
    hb.hb_blob_destroy(out); hb.hb_face_destroy(result); hb.hb_face_destroy(face); hb.free(pointer)
    return bytes
  }
}
