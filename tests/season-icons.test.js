import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { seasonPeriods } from '../src/loginThemes/calendar.js'
import { seasonIcons } from '../src/loginThemes/seasonIcons.js'
import express from 'express'
import { todayBahia } from '../server/payableRules.js'
import { seasonalManifest, serveInterface } from '../server/webServer.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.stringify({ name: 'Portal GMAC', display: 'fullscreen', icons: [{ src: '/images/app-icon-192.png', sizes: '192x192' }] })

test('every commemorative look of the login has its icons in public/images/seasonal-icons', () => {
  for (const { id } of seasonPeriods) {
    const icons = seasonIcons(id)
    for (const src of [icons.favicon, icons.touch, ...icons.manifest.map((icon) => icon.src)]) {
      assert.ok(existsSync(path.join(root, 'public', src)), `${id}: ${src}`)
    }
    assert.deepEqual(icons.manifest.map((icon) => `${icon.sizes} ${icon.purpose}`), ['192x192 any', '512x512 any', '512x512 maskable'])
  }
  assert.equal(seasonIcons(null), null)
  assert.equal(seasonIcons('birthday'), null)
})

test('the app manifest wears the icons of the day in Bahia and is untouched outside the seasons', () => {
  const christmas = JSON.parse(seasonalManifest(manifest, '2026-12-05'))
  assert.equal(christmas.name, 'Portal GMAC')
  assert.equal(christmas.display, 'fullscreen')
  assert.deepEqual(christmas.icons.map((icon) => icon.src), ['/images/seasonal-icons/christmas-192.png', '/images/seasonal-icons/christmas-512.png', '/images/seasonal-icons/christmas-maskable-512.png'])
  // New Year goes into January, until the end of the 4th.
  assert.equal(JSON.parse(seasonalManifest(manifest, '2027-01-04')).icons[0].src, '/images/seasonal-icons/new-year-192.png')
  assert.equal(seasonalManifest(manifest, '2027-01-05'), manifest)
  assert.equal(seasonalManifest(manifest, '2026-11-30'), manifest)
})

test('the portal serves the manifest of the day, never cached', async (t) => {
  await mkdir(path.join(root, 'test-results'), { recursive: true })
  const directory = await mkdtemp(path.join(root, 'test-results', 'season-icons-'))
  await writeFile(path.join(directory, 'index.html'), '<!doctype html><title>GMAC</title>')
  await writeFile(path.join(directory, 'manifest.webmanifest'), manifest)
  const app = express()
  assert.equal(serveInterface(app, directory), true)
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)) })
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await rm(directory, { recursive: true, force: true }) })
  const response = await fetch(`http://127.0.0.1:${server.address().port}/manifest.webmanifest`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-cache')
  assert.match(response.headers.get('content-type'), /application\/manifest\+json/)
  assert.equal(await response.text(), seasonalManifest(manifest, todayBahia()))
})
