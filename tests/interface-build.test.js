import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { dependenciesOutdated, interfaceOutdated, publishInterface } from '../scripts/ensure-build.mjs'
import { importedIcons, smallIndex } from '../scripts/icon-package.mjs'
import { interfaceVersion } from '../scripts/interface-version.mjs'

const write = (directory, text) => { mkdirSync(directory, { recursive: true }); writeFileSync(path.join(directory, 'index.html'), text) }

test('a build that fails keeps the published interface; a complete one takes its place', (t) => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'gmac-interface-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  t.mock.method(console, 'error', () => {})
  const published = () => readFileSync(path.join(base, 'dist', 'index.html'), 'utf8')
  // The first one, with nothing published, fails: the server starts all the same.
  assert.equal(publishInterface(base, () => { throw new Error('heap out of memory') }), false)
  assert.equal(publishInterface(base, (directory) => write(directory, 'um')), true)
  assert.equal(published(), 'um')
  // Fails halfway, or ends without the page: the published one is untouched.
  assert.equal(publishInterface(base, (directory) => { write(directory, 'dois'); throw new Error('killed') }), false)
  assert.equal(publishInterface(base, (directory) => mkdirSync(directory)), false)
  assert.equal(published(), 'um')
  assert.equal(publishInterface(base, (directory) => write(directory, 'três')), true)
  assert.equal(published(), 'três')
  assert.equal(existsSync(path.join(base, 'dist-next')) || existsSync(path.join(base, 'dist-previous')), false)
})

test('only a change of content rebuilds the interface or installs the dependencies, never the date of the files', (t) => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'gmac-interface-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const put = (file, value) => { mkdirSync(path.dirname(path.join(base, file)), { recursive: true }); writeFileSync(path.join(base, file), typeof value === 'string' ? value : JSON.stringify(value)) }
  const touch = (...list) => { const later = new Date(Date.now() + 3600000); for (const file of list) utimesSync(path.join(base, file), later, later) }
  put('src/main.jsx', 'um')
  put('package-lock.json', { packages: { '': {}, 'node_modules/a': { version: '1.0.0' }, 'node_modules/b': { version: '2.0.0', dev: true }, 'node_modules/c-linux': { version: '3.0.0', optional: true } } })
  assert.equal(dependenciesOutdated(base), true)
  assert.equal(interfaceOutdated(base), true)
  put('node_modules/.package-lock.json', { packages: { 'node_modules/a': { version: '1.0.0' } } })
  put('dist/index.html', 'página')
  assert.equal(interfaceOutdated(base), true, 'sem version.json')
  put('dist/version.json', { version: interfaceVersion(base) })
  touch('src/main.jsx', 'package-lock.json')
  assert.deepEqual([dependenciesOutdated(base), interfaceOutdated(base)], [false, false])
  put('src/main.jsx', 'dois')
  assert.equal(interfaceOutdated(base), true)
  for (const packages of [{ 'node_modules/a': { version: '0.9.0' } }, {}, { 'node_modules/a': { version: '1.0.0' }, 'node_modules/c-linux': { version: '2.9.0' } }]) {
    put('node_modules/.package-lock.json', { packages })
    assert.equal(dependenciesOutdated(base), true)
  }
})

test('the build reads only the icons in use', () => {
  const names = importedIcons(["import { Download, Edit as Pencil,\n  X } from 'lucide-react'", "import { useState } from 'react'"])
  assert.deepEqual([...names], ['Download', 'Edit', 'X'])
  const index = ["import * as index from './icons/index.mjs';", 'export { index as icons };', "export { default as Download, default as DownloadIcon } from './icons/download.mjs';",
    "export { default as Edit, default as SquarePen } from './icons/square-pen.mjs';", "export { default as Anchor } from './icons/anchor.mjs';", "export { default as X } from './icons/x.mjs';"].join('\n')
  assert.deepEqual(smallIndex(index, names).split('\n').map((line) => line.match(/icons\/(.*)\.mjs/)[1]), ['download', 'square-pen', 'x'])
  // Used in a way that is not a plain import: everything is kept.
  assert.equal(importedIcons(["import * as icons from 'lucide-react'"]), null)
})
