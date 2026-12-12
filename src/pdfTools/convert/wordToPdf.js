import { call } from '../engine/client.js'
import { familyCss, fontStyleOf } from '../engine/fonts.js'

// Converter › Word para PDF, in the browser (the hosting cannot run LibreOffice). docx-preview lays the .docx out as Word
// pages; every font is drawn with the free font of the same letter widths (Calibri → Carlito, Arial → Liberation Sans,
// Times → Liberation Serif, Courier → Liberation Mono), so the lines break where they break in Word. Then each word, box,
// line and picture is read from where it is on the page and written into a real PDF (text that can be selected and
// searched, not a picture of the page). Pages that Word did not mark (a document never opened in Word) are cut by line.
const PX = 0.75 // CSS pixel → point
const PRIVATE_BULLETS = { '': '•', '': '▪', '': '➢', '': '❖', '': '✓', '': '○', '': '•' }

const parseColor = (value) => {
  const match = String(value).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/)
  if (!match) return null
  const alpha = match[4] == null ? 1 : Number(match[4])
  return alpha < 0.05 ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}
const firstFamily = (value) => String(value).split(',')[0].replace(/["']/g, '').trim()

// ---- list numbers ---------------------------------------------------------------------------------------------------
// docx-preview draws list numbers with CSS counters in ::before, which cannot be measured. They are counted here the way
// the browser counts them and written as real text at the start of the paragraph.
function counterList(value) {
  const list = []
  if (!value || value === 'none') return list
  const tokens = value.trim().split(/\s+/)
  for (let index = 0; index < tokens.length; index++) {
    const number = Number(tokens[index + 1])
    if (Number.isFinite(number) && tokens[index + 1] !== undefined && /^-?\d+$/.test(tokens[index + 1])) { list.push([tokens[index], number]); index++ } else list.push([tokens[index], null])
  }
  return list
}
const roman = (number, upper) => {
  if (number <= 0 || number >= 4000) return String(number)
  const table = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let result = ''
  for (const [value, letters] of table) while (number >= value) { result += letters; number -= value }
  return upper ? result.toUpperCase() : result
}
const alpha = (number, upper) => {
  let result = ''
  while (number > 0) { number--; result = String.fromCharCode(97 + (number % 26)) + result; number = Math.floor(number / 26) }
  return upper ? result.toUpperCase() : result
}
function formatCounter(number, style = 'decimal') {
  switch (style) {
    case 'lower-alpha': case 'lower-latin': return alpha(number, false)
    case 'upper-alpha': case 'upper-latin': return alpha(number, true)
    case 'lower-roman': return roman(number, false)
    case 'upper-roman': return roman(number, true)
    case 'decimal-leading-zero': return String(number).padStart(2, '0')
    case 'disc': return '•'
    case 'circle': return '○'
    case 'square': return '▪'
    case 'none': return ''
    default: return String(number)
  }
}
function contentText(content, counters) {
  if (!content || content === 'none' || content === 'normal') return null
  let result = ''
  const pattern = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|counter\(\s*([\w-]+)\s*(?:,\s*([\w-]+))?\s*\)|counters\(\s*([\w-]+)\s*,\s*"([^"]*)"\s*(?:,\s*([\w-]+))?\s*\)/g
  for (const match of content.matchAll(pattern)) {
    if (match[1] != null || match[2] != null) result += (match[1] ?? match[2]).replace(/\\([0-9a-f]{1,6})\s?/gi, (_, code) => String.fromCodePoint(parseInt(code, 16))).replace(/\\(.)/g, '$1')
    else if (match[3]) result += formatCounter(counters.get(match[3]) ?? 0, match[4])
    else if (match[5]) result += formatCounter(counters.get(match[5]) ?? 0, match[7])
  }
  return result
}
function materializeMarkers(root) {
  const counters = new Map()
  const apply = (style) => {
    for (const [name, value] of counterList(style.counterReset)) counters.set(name, value ?? 0)
    for (const [name, value] of counterList(style.counterIncrement)) counters.set(name, (counters.get(name) ?? 0) + (value ?? 1))
    for (const [name, value] of counterList(style.counterSet)) counters.set(name, value ?? 0)
  }
  const markers = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  for (let element = walker.currentNode; element; element = walker.nextNode()) {
    apply(getComputedStyle(element))
    const before = getComputedStyle(element, '::before')
    if (before.content && before.content !== 'none' && before.content !== 'normal') {
      apply(before)
      let text = contentText(before.content, counters)
      if (text == null) continue
      text = [...text].map((char) => PRIVATE_BULLETS[char] || (/[-]/.test(char) ? '•' : char)).join('')
      const tab = text.includes('\t')
      markers.push({ element, text: text.replace(/\t/g, ''), tab, style: { fontSize: before.fontSize, fontWeight: before.fontWeight, fontStyle: before.fontStyle, color: before.color, family: /symbol|wingdings/i.test(before.fontFamily) ? 'Arial' : firstFamily(before.fontFamily) } })
    }
  }
  for (const { element, text, tab, style } of markers) {
    const span = document.createElement('span')
    span.textContent = tab ? text : `${text} `
    span.dataset.gmacFamily = style.family
    Object.assign(span.style, { fontSize: style.fontSize, fontWeight: style.fontWeight, fontStyle: style.fontStyle, color: style.color, display: tab ? 'inline-block' : 'inline' })
    if (tab) {
      // The tab after the number reaches the text's indent (the hanging indent of the list), at least half an inch.
      const indent = parseFloat(getComputedStyle(element).textIndent) || 0
      span.style.minWidth = `${Math.max(indent < 0 ? -indent : 48, 12)}px`
    }
    element.classList.add('gmac-pdf-marker')
    element.prepend(span)
  }
}

// ---- reading the laid-out pages --------------------------------------------------------------------------------------
const ascentCache = new Map()
function ascentOf(font, sizePx) {
  const key = `${font}|${sizePx}`
  if (!ascentCache.has(key)) {
    const context = document.createElement('canvas').getContext('2d')
    context.font = font
    const metrics = context.measureText('Hg')
    ascentCache.set(key, metrics.fontBoundingBoxAscent ?? sizePx * 0.9)
  }
  return ascentCache.get(key)
}

async function pictureOf(element) {
  try {
    let source = element.currentSrc || element.src
    if (element.tagName.toLowerCase() === 'svg') source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(element))}`
    const match = /^data:(image\/(jpeg|png));base64,/.exec(source)
    if (match) {
      const bytes = Uint8Array.from(atob(source.slice(match[0].length)), (char) => char.charCodeAt(0))
      return { bytes, mime: match[1] }
    }
    // Other pictures (GIF, BMP, SVG…) are drawn and kept as PNG.
    const image = new Image()
    image.src = source
    await image.decode()
    const box = element.getBoundingClientRect()
    const canvas = document.createElement('canvas')
    const ratio = 2
    canvas.width = Math.max(1, Math.round(box.width * ratio)); canvas.height = Math.max(1, Math.round(box.height * ratio))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' }
  } catch { return null }
}

function regionOf(node, section) {
  for (let element = node.nodeType === 1 ? node : node.parentElement; element && element !== section; element = element.parentElement) {
    const tag = element.tagName.toLowerCase()
    if (tag === 'header') return 'header'
    if (tag === 'footer') return 'footer'
  }
  return 'body'
}

async function readSection(section) {
  const origin = section.getBoundingClientRect()
  const style = getComputedStyle(section)
  const pageHeight = parseFloat(style.minHeight) || origin.height
  const items = []
  const add = (item, top, bottom, region) => items.push({ ...item, top, bottom, region })
  // Words.
  const texts = document.createTreeWalker(section, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const parent = node.parentElement
    if (!parent || !node.textContent.trim()) continue
    const css = getComputedStyle(parent)
    if (css.visibility === 'hidden' || css.display === 'none') continue
    const sizePx = parseFloat(css.fontSize) || 16
    const { family, bold, italic } = fontStyleOf({ name: parent.closest('[data-gmac-family]')?.dataset.gmacFamily || firstFamily(css.fontFamily), weight: Number(css.fontWeight) || 400, italicAngle: css.fontStyle === 'italic' ? -12 : 0 })
    const font = `${italic ? 'italic' : 'normal'} ${bold ? 700 : 400} ${sizePx}px "${familyCss(family)}"`
    const ascent = ascentOf(font, sizePx)
    const color = parseColor(css.color) || [0, 0, 0]
    const decoration = css.textDecorationLine || ''
    const upper = css.textTransform === 'uppercase'
    const region = regionOf(node, section)
    for (const match of node.textContent.matchAll(/\S+/g)) {
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      const rect = [...range.getClientRects()].find((box) => box.width > 0)
      if (!rect) continue
      const top = rect.top - origin.top
      add({ type: 'text', x: (rect.left - origin.left) * PX, baseline: (top + ascent) * PX, text: upper ? match[0].toUpperCase() : match[0], family, bold, italic, size: sizePx * PX, color, underline: decoration.includes('underline'), strike: decoration.includes('line-through'), width: rect.width * PX }, top, rect.bottom - origin.top, region)
    }
  }
  // Backgrounds, borders and pictures.
  const elements = document.createTreeWalker(section, NodeFilter.SHOW_ELEMENT)
  for (let element = elements.nextNode(); element; element = elements.nextNode()) {
    const css = getComputedStyle(element)
    if (css.display === 'none' || css.visibility === 'hidden') continue
    const region = regionOf(element, section)
    const tag = element.tagName.toLowerCase()
    const boxes = css.display === 'inline' ? [...element.getClientRects()] : [element.getBoundingClientRect()]
    const fill = parseColor(css.backgroundColor)
    if (fill && !(fill[0] > 250 && fill[1] > 250 && fill[2] > 250)) {
      for (const box of boxes) if (box.width > 0 && box.height > 0) add({ type: 'rect', x: (box.left - origin.left) * PX, y: (box.top - origin.top) * PX, w: box.width * PX, h: box.height * PX, fill }, box.top - origin.top, box.bottom - origin.top, region)
    }
    const box = element.getBoundingClientRect()
    if (box.width > 0 || box.height > 0) {
      const sides = [['Top', box.left, box.top, box.right, box.top], ['Bottom', box.left, box.bottom, box.right, box.bottom], ['Left', box.left, box.top, box.left, box.bottom], ['Right', box.right, box.top, box.right, box.bottom]]
      for (const [side, x1, y1, x2, y2] of sides) {
        const width = parseFloat(css[`border${side}Width`]) || 0
        const kind = css[`border${side}Style`]
        const color = parseColor(css[`border${side}Color`])
        if (width <= 0 || !color || kind === 'none' || kind === 'hidden') continue
        const inset = width / 2
        const dx = side === 'Left' ? inset : side === 'Right' ? -inset : 0, dy = side === 'Top' ? inset : side === 'Bottom' ? -inset : 0
        add({ type: 'line', x1: (x1 + dx - origin.left) * PX, y1: (y1 + dy - origin.top) * PX, x2: (x2 + dx - origin.left) * PX, y2: (y2 + dy - origin.top) * PX, color, width: width * PX }, Math.min(y1, y2) - origin.top, Math.max(y1, y2) - origin.top, region)
      }
    }
    if ((tag === 'img' || tag === 'svg') && box.width > 1 && box.height > 1 && !element.closest('svg')?.parentElement?.closest('svg')) {
      const picture = await pictureOf(element)
      if (picture) add({ type: 'image', ...picture, x: (box.left - origin.left) * PX, y: (box.top - origin.top) * PX, w: box.width * PX, h: box.height * PX }, box.top - origin.top, box.bottom - origin.top, region)
    }
  }
  return { width: origin.width * PX, pageHeight, paddingTop: parseFloat(style.paddingTop) || 0, paddingBottom: parseFloat(style.paddingBottom) || 0, items: mergeLines(items) }
}

// Two cells side by side (or one above the other) each draw their border on the line they share: one line is kept, where
// the two met, as Word draws it.
function mergeLines(items) {
  const kept = []
  for (const item of items) {
    if (item.type !== 'line' || (item.x1 !== item.x2 && item.y1 !== item.y2)) { kept.push(item); continue }
    const horizontal = item.y1 === item.y2
    const position = horizontal ? item.y1 : item.x1
    const [from, to] = horizontal ? [Math.min(item.x1, item.x2), Math.max(item.x1, item.x2)] : [Math.min(item.y1, item.y2), Math.max(item.y1, item.y2)]
    const twin = kept.find((other) => {
      if (other.type !== 'line' || other.region !== item.region || other.color.join() !== item.color.join()) return false
      const otherHorizontal = other.y1 === other.y2
      if (otherHorizontal !== horizontal || (!otherHorizontal && other.x1 !== other.x2)) return false
      const otherPosition = horizontal ? other.y1 : other.x1
      const [otherFrom, otherTo] = horizontal ? [Math.min(other.x1, other.x2), Math.max(other.x1, other.x2)] : [Math.min(other.y1, other.y2), Math.max(other.y1, other.y2)]
      return Math.abs(otherPosition - position) <= other.width + item.width + 0.3 && from <= otherTo + 0.5 && otherFrom <= to + 0.5
    })
    if (!twin) { kept.push({ ...item }); continue }
    const otherPosition = twin.y1 === twin.y2 ? twin.y1 : twin.x1
    const middle = Math.abs(otherPosition - position) > 0.01 ? (otherPosition + position) / 2 : position
    const [otherFrom, otherTo] = horizontal ? [Math.min(twin.x1, twin.x2), Math.max(twin.x1, twin.x2)] : [Math.min(twin.y1, twin.y2), Math.max(twin.y1, twin.y2)]
    const start = Math.min(from, otherFrom), end = Math.max(to, otherTo)
    if (horizontal) Object.assign(twin, { x1: start, x2: end, y1: middle, y2: middle })
    else Object.assign(twin, { y1: start, y2: end, x1: middle, x2: middle })
    Object.assign(twin, { width: Math.max(twin.width, item.width), top: Math.min(twin.top, item.top), bottom: Math.max(twin.bottom, item.bottom) })
  }
  return kept
}

// A section longer than its page (Word did not say where the pages end) is cut line by line into pages.
function paginate(section) {
  const height = section.pageHeight
  const contentTop = section.paddingTop, contentBottom = height - section.paddingBottom
  const body = section.items.filter((item) => item.region === 'body')
  const repeat = section.items.filter((item) => item.region !== 'body')
  const flowing = body.filter((item) => item.type === 'text' || item.type === 'image').sort((a, b) => a.top - b.top)
  const offsets = [0]
  for (const item of flowing) {
    const offset = offsets.at(-1)
    if (item.bottom - offset > contentBottom + 0.5 && item.top - offset > contentTop + 1) offsets.push(item.top - contentTop)
  }
  const pages = offsets.map(() => [])
  const pageOf = (top) => { let page = 0; while (page + 1 < offsets.length && top >= offsets[page + 1] + contentTop - 0.5) page++; return page }
  const shift = (item, offset) => {
    const dy = offset * PX
    if (item.type === 'text') return { ...item, baseline: item.baseline - dy }
    if (item.type === 'line') return { ...item, y1: item.y1 - dy, y2: item.y2 - dy }
    return { ...item, y: item.y - dy }
  }
  for (const item of body) {
    if (item.type === 'text' || item.type === 'image') { const page = pageOf(item.top); pages[page].push(shift(item, offsets[page])); continue }
    // Boxes and lines may cross a page end: each page gets its part.
    offsets.forEach((offset, page) => {
      const from = offset + (page ? contentTop : 0), to = page + 1 < offsets.length ? offsets[page + 1] + contentTop : Infinity
      const top = Math.max(item.top, from), bottom = Math.min(item.bottom, to)
      if (bottom - top < 0.5 && !(item.type === 'line' && item.top === item.bottom && item.top >= from && item.top < to)) return
      if (item.type === 'rect') pages[page].push({ ...item, y: (top - offset) * PX, h: (bottom - top) * PX })
      else if (item.type === 'line') {
        if (item.x1 === item.x2) pages[page].push({ ...item, y1: (top - offset) * PX, y2: (bottom - offset) * PX })
        else pages[page].push(shift(item, offset))
      }
    })
  }
  return pages.map((items) => ({ width: section.width, height: height * PX, items: [...repeat, ...items] }))
}

// Fonts of the editor loaded before measuring (otherwise the first words are measured with another font).
async function loadFonts(root) {
  const used = new Set()
  for (const element of root.querySelectorAll('*')) {
    const css = getComputedStyle(element)
    const { family, bold, italic } = fontStyleOf({ name: element.dataset.gmacFamily || firstFamily(css.fontFamily), weight: Number(css.fontWeight) || 400, italicAngle: css.fontStyle === 'italic' ? -12 : 0 })
    element.style.fontFamily = `"${familyCss(family)}"`
    used.add(`${italic ? 'italic' : 'normal'} ${bold ? 700 : 400} 16px "${familyCss(family)}"`)
  }
  await Promise.all([...used].map((font) => document.fonts.load(font)))
}

export async function wordToPdf(file, onProgress) {
  const { renderAsync } = await import('docx-preview')
  const host = document.createElement('div')
  host.className = 'gmac-word-render'
  host.setAttribute('aria-hidden', 'true')
  document.body.append(host)
  try {
    onProgress?.('Lendo o documento...')
    await renderAsync(await file.arrayBuffer(), host, host, { className: 'docx', inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true, useBase64URL: true, renderComments: false, renderChanges: false, ignoreWidth: false, ignoreHeight: false })
    onProgress?.('Montando as páginas...')
    // The original fonts' names are kept on each element before they are replaced (the list numbers need them too).
    for (const element of host.querySelectorAll('*')) if (!element.dataset.gmacFamily) element.dataset.gmacFamily = firstFamily(getComputedStyle(element).fontFamily)
    materializeMarkers(host)
    await loadFonts(host)
    const sections = [...host.querySelectorAll('section.docx')]
    if (!sections.length) throw new Error('O documento não tem páginas para converter.')
    const pages = []
    for (const section of sections) pages.push(...paginate(await readSection(section)))
    onProgress?.('Gerando o PDF...')
    const title = file.name.replace(/\.docx$/i, '')
    const built = await call('buildDocument', [pages.map((page) => ({ width: page.width, height: page.height, items: page.items.map(({ top, bottom, region, ...item }) => item) })), { title }])
    return built
  } finally { host.remove() }
}
