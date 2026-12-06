// Icons of the commemorative looks of the login screen (calendar.js): the app icon with the same accessory the login
// logo wears in that season (the Santa hat at Christmas, the party hat at New Year...). The accessories come from the
// login code itself (SeasonLogoBehind/SeasonLogoFront), so an icon never drifts from its login look.
// Writes public/images/seasonal-icons/<season>-{192,512,maskable-512,favicon}.png; src/seasonIcons.js picks them by date.
// Run again after changing an accessory: npm run seasonal-icons
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.join(root, 'public', 'images', 'seasonal-icons')

// The accessories are React components and markup strings: render them to SVG markup with the login code.
const bundle = path.join(os.tmpdir(), `gmac-seasonal-icons-${process.pid}.cjs`)
await build({
  stdin: {
    contents: `
      import { createElement as h } from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { SeasonLogoBehind, SeasonLogoFront } from './src/loginThemes/LoginSeason.jsx'
      import { seasonPeriods } from './src/loginThemes/calendar.js'
      export const pieces = seasonPeriods.map(({ id }) => ({
        id,
        behind: renderToStaticMarkup(h('g', null, h(SeasonLogoBehind, { season: id }))),
        front: renderToStaticMarkup(h('g', null, h(SeasonLogoFront, { season: id }))),
      }))`,
    resolveDir: root,
    loader: 'jsx',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  loader: { '.css': 'empty', '.js': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'error',
  outfile: bundle,
})
const { pieces } = createRequire(import.meta.url)(bundle)
await rm(bundle, { force: true })

// The blue logo of the app icon is the light login logo moved by (64, 45): both have the drawing in a 1313x1002 box,
// so the accessories, drawn for the 1329x1018 login viewBox, land on the same spot of the symbol.
const logo = await readFile(path.join(root, 'public', 'images', 'gmac-logo-transparent.png'))
const logoImage = `<image xlink:href="data:image/png;base64,${logo.toString('base64')}" x="-64" y="-45" width="1439" height="1093"/>`
const LOGO = { x: 8, y: 8, width: 1313, height: 1002 }
// A soft edge keeps the white parts of an accessory (the fur of the Santa hat) visible on the white tile.
const shadow = '<filter id="season-icon-edge" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#0b2f5c" flood-opacity=".28"/></filter>'
const svg = (piece, viewBox, size, background) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="${viewBox.join(' ')}">
  <defs>${shadow}</defs>
  ${background ? `<rect x="${viewBox[0]}" y="${viewBox[1]}" width="${viewBox[2]}" height="${viewBox[3]}" fill="${background}"/>` : ''}
  <g filter="url(#season-icon-edge)">${piece.behind}</g>
  ${logoImage}
  <g filter="url(#season-icon-edge)">${piece.front}</g>
</svg>`

// Box of logo + accessory, in viewBox units: drawn on a wide canvas and measured by its opaque pixels.
async function drawingBox(piece) {
  const area = [-600, -600, 2529, 2218]
  const { data, info } = await sharp(Buffer.from(svg(piece, area, area[2]))).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] < 24) continue
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
  }
  const unit = area[2] / info.width
  return { x: area[0] + left * unit, y: area[1] + top * unit, width: (right - left + 1) * unit, height: (bottom - top + 1) * unit }
}

// Same logo size as the normal icons (public/images/app-icon-*.png) unless the accessory needs room: then the whole
// drawing shrinks to fit the free area, and it is centered as one piece.
const formats = [
  { file: '512', size: 512, logoWidth: 299, room: 0.84, background: '#ffffff' },
  { file: '192', size: 192, logoWidth: 112, room: 0.84, background: '#ffffff' },
  // Maskable: launchers cut the icon into a circle or a rounded square, so everything stays inside the safe circle.
  { file: 'maskable-512', size: 512, logoWidth: 226, room: 0.56, background: '#ffffff' },
  { file: 'favicon', size: 256, logoWidth: 256, room: 0.96, background: null },
]
const RENDER = 4

await mkdir(target, { recursive: true })
for (const piece of pieces) {
  const box = await drawingBox(piece)
  for (const format of formats) {
    const scale = Math.min(format.logoWidth / LOGO.width, (format.size * format.room) / box.width, (format.size * format.room) / box.height)
    const side = format.size / scale
    const viewBox = [box.x + box.width / 2 - side / 2, box.y + box.height / 2 - side / 2, side, side].map((value) => Number(value.toFixed(2)))
    const image = await sharp(Buffer.from(svg(piece, viewBox, format.size * RENDER, format.background)))
      .resize(format.size, format.size, { kernel: 'lanczos3' })
      .png({ compressionLevel: 9 })
      .toBuffer()
    await writeFile(path.join(target, `${piece.id}-${format.file}.png`), image)
  }
  console.log(`${piece.id}: ok`)
}
