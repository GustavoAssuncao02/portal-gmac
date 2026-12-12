// Ferramentas PDF: the worker that holds the PDF engine (core.js), so the screen never freezes while a big PDF is read,
// drawn or saved. The screens talk to it through client.js: { call, method, args } in, { call, result | error } out.
import { init } from '@embedpdf/pdfium'
import pdfiumUrl from '@embedpdf/pdfium/pdfium.wasm?url'
import harfbuzzUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url'
import { zipSync } from 'fflate'
import { createEngine } from './core.js'
import { createSubsetter, FONT_FILES } from './fonts.js'

const download = async (url) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Falha ao baixar ${url}`)
  return response.arrayBuffer()
}

let ready
function engine() {
  ready ||= (async () => {
    const [pdfiumBinary, harfbuzzBinary] = await Promise.all([download(pdfiumUrl), download(harfbuzzUrl)])
    const P = await init({ wasmBinary: pdfiumBinary })
    P.PDFiumExt_Init()
    const { instance } = await WebAssembly.instantiate(harfbuzzBinary)
    const fonts = new Map()
    const fontBytes = (key) => {
      if (!fonts.has(key)) fonts.set(key, download(FONT_FILES[key]).then((buffer) => new Uint8Array(buffer)))
      return fonts.get(key)
    }
    return createEngine(P, { subset: createSubsetter(instance.exports), fontBytes })
  })()
  ready.catch(() => { ready = null })
  return ready
}

// ---- pictures ----------------------------------------------------------------------------------------------------
function canvasOf(rgba, width, height) {
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d').putImageData(new ImageData(rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba.buffer), width, height), 0, 0)
  return canvas
}
// RGBA pixels → JPEG/PNG bytes, at `targetWidth` × `targetHeight` (smaller pictures are drawn with smoothing).
async function encode(rgba, width, height, targetWidth = width, targetHeight = height, quality = 0.85, type = 'image/jpeg') {
  let canvas = canvasOf(rgba, width, height)
  if (targetWidth !== width || targetHeight !== height) {
    const smaller = new OffscreenCanvas(targetWidth, targetHeight)
    const context = smaller.getContext('2d')
    context.imageSmoothingQuality = 'high'
    if (type === 'image/jpeg') { context.fillStyle = '#fff'; context.fillRect(0, 0, targetWidth, targetHeight) }
    context.drawImage(canvas, 0, 0, targetWidth, targetHeight)
    canvas = smaller
  } else if (type === 'image/jpeg') {
    const flat = new OffscreenCanvas(width, height)
    const context = flat.getContext('2d')
    context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); context.drawImage(canvas, 0, 0)
    canvas = flat
  }
  const blob = await canvas.convertToBlob({ type, quality })
  return new Uint8Array(await blob.arrayBuffer())
}

// The EXIF orientation of a JPEG (1 = as stored). Pictures from phones often come turned and rely on it.
function jpegOrientation(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(0) !== 0xFFD8) return 1
  let offset = 2
  while (offset + 4 < view.byteLength) {
    const marker = view.getUint16(offset), size = view.getUint16(offset + 2)
    if (marker === 0xFFE1 && view.getUint32(offset + 4) === 0x45786966) {
      const tiff = offset + 10
      const little = view.getUint16(tiff) === 0x4949
      const entries = view.getUint16(tiff + view.getUint32(tiff + 4, little), little)
      for (let entry = 0; entry < entries; entry++) {
        const at = tiff + view.getUint32(tiff + 4, little) + 2 + entry * 12
        if (at + 10 > view.byteLength) break
        if (view.getUint16(at, little) === 0x0112) return view.getUint16(at + 8, little)
      }
      return 1
    }
    if ((marker & 0xFF00) !== 0xFF00) return 1
    offset += 2 + size
  }
  return 1
}

// A picture file made ready for the PDF: JPEG as it is (no loss) when it is not turned, PNG as it is; any other picture
// (WebP, GIF, BMP, a turned JPEG) drawn again — JPEG for photos, PNG when it has transparency.
async function preparePicture(bytes, mime) {
  const data = new Uint8Array(bytes)
  const bitmap = await createImageBitmap(new Blob([data], { type: mime }), { imageOrientation: 'from-image' })
  const { width, height } = bitmap
  try {
    if (mime === 'image/jpeg' && jpegOrientation(data) === 1) return { bytes: data, mime, width, height }
    if (mime === 'image/png') return { bytes: data, mime, width, height }
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, width, height).data
    let transparent = false
    for (let offset = 3; offset < pixels.length && !transparent; offset += 4) transparent = pixels[offset] < 250
    const type = transparent ? 'image/png' : 'image/jpeg'
    const blob = await canvas.convertToBlob({ type, quality: 0.92 })
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: type, width, height }
  } finally { bitmap.close() }
}

// ---- the calls the screens make ----------------------------------------------------------------------------------
const extra = {
  // A page drawn, as an ImageBitmap the screen paints at once.
  async bitmap(E, id, index, options) {
    const { width, height, pixels } = E.render(id, index, options)
    return { width, height, bitmap: await createImageBitmap(new ImageData(pixels, width, height)) }
  },
  // A page as a picture file (PDF to images, OCR).
  async picture(E, id, index, { scale = 2, type = 'image/png', quality = 0.92 } = {}) {
    const { width, height, pixels } = E.render(id, index, { scale })
    return { width, height, bytes: await encode(pixels, width, height, width, height, quality, type) }
  },
  // The page without its letters, as a picture (PDF para Word), or null when it has no drawing.
  async background(E, id, index, { scale = 2 } = {}) {
    const drawn = E.background(id, index, { scale })
    if (!drawn) return null
    const type = drawn.photo ? 'image/jpeg' : 'image/png'
    return { width: drawn.width, height: drawn.height, mime: type, bytes: await encode(drawn.pixels, drawn.width, drawn.height, drawn.width, drawn.height, 0.85, type) }
  },
  async compressImages(E, id, { dpi, quality }) {
    return E.compressImages(id, { dpi, quality, encode: (rgba, width, height, targetWidth, targetHeight, jpegQuality) => encode(rgba, width, height, targetWidth, targetHeight, jpegQuality) })
  },
  async imagesToPdf(E, files, options) {
    const items = []
    for (const file of files) items.push(await preparePicture(file.bytes, file.mime))
    return E.imagesToPdf(items, options)
  },
  async preparePicture(E, bytes, mime) { return preparePicture(bytes, mime) },
  // The pictures of a page as JPEG/PNG files (PDF to Word), at most `maxSide` pixels on the longest side.
  async pageImages(E, id, index, { maxSide = 1600 } = {}) {
    const found = E.pageImages(id, index)
    const out = []
    for (const image of found) {
      const factor = Math.min(1, maxSide / Math.max(image.width, image.height))
      let opaque = true
      for (let offset = 3; offset < image.rgba.length && opaque; offset += 4) opaque = image.rgba[offset] >= 250
      const type = opaque ? 'image/jpeg' : 'image/png'
      out.push({ bounds: image.bounds, mime: type, bytes: await encode(image.rgba, image.width, image.height, Math.max(1, Math.round(image.width * factor)), Math.max(1, Math.round(image.height * factor)), 0.85, type) })
    }
    return out
  },
  // Several files in one .zip (PDFs and pictures are already compressed: stored as they are, which is much faster).
  zip(E, files) {
    const entries = {}
    for (const { name, bytes } of files) entries[name] = [new Uint8Array(bytes), { level: /\.(pdf|jpe?g|png)$/i.test(name) ? 0 : 6 }]
    return zipSync(entries)
  },
}

// What goes back to the screen without a copy (the big byte arrays and the pictures).
function transferables(value, list = []) {
  if (!value || typeof value !== 'object') return list
  if (value instanceof ImageBitmap) list.push(value)
  // Only a view that is its whole buffer goes (never a window into the engine's memory).
  else if (ArrayBuffer.isView(value)) { if (value.byteLength > 4096 && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && !list.includes(value.buffer)) list.push(value.buffer) }
  else if (Array.isArray(value)) value.forEach((item) => transferables(item, list))
  else if (value.constructor === Object) Object.values(value).forEach((item) => transferables(item, list))
  return list
}

// One call at a time, in the order they came: a page is never read while a change to it is half done.
let chain = Promise.resolve()
self.onmessage = (event) => { chain = chain.then(() => handle(event)) }
async function handle(event) {
  const { call, method, args = [] } = event.data
  try {
    const E = await engine()
    const result = extra[method] ? await extra[method](E, ...args) : await E[method](...args)
    let list = []
    try { list = transferables(result) } catch { list = [] }
    self.postMessage({ call, result }, list)
  } catch (error) {
    self.postMessage({ call, error: { code: error?.code || 'error', message: error?.code ? error.message : `Erro no processamento do PDF: ${error?.message || error}` } })
  }
}
