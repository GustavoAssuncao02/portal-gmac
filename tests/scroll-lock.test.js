import assert from 'node:assert/strict'
import test from 'node:test'
import { lockPageScroll } from '../src/scrollLock.js'

const style = { overflow: '' }
globalThis.document = { body: { style } }

test('the page scrolls again only when the last modal closes, in any order', () => {
  const confirmation = lockPageScroll()
  assert.equal(style.overflow, 'hidden')
  // "Sim, editar OS": the edit opens over the confirmation, and the confirmation closes first.
  const edit = lockPageScroll()
  confirmation()
  assert.equal(style.overflow, 'hidden')
  edit()
  assert.equal(style.overflow, '')
})

test('closing in the opening order also gives the scroll back', () => {
  const first = lockPageScroll(), second = lockPageScroll()
  second()
  assert.equal(style.overflow, 'hidden')
  first()
  assert.equal(style.overflow, '')
})

test('a release called twice does not free the page under another open modal', () => {
  const below = lockPageScroll(), above = lockPageScroll()
  above()
  above()
  assert.equal(style.overflow, 'hidden')
  below()
  assert.equal(style.overflow, '')
})

test('a value set by the page itself comes back; a stuck "hidden" does not', () => {
  style.overflow = 'auto'
  lockPageScroll()()
  assert.equal(style.overflow, 'auto')
  style.overflow = 'hidden'
  lockPageScroll()()
  assert.equal(style.overflow, '')
})
