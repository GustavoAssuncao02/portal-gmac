import test from 'node:test'
import assert from 'node:assert/strict'
import { readBody } from '../src/responseBody.js'

// A 200 whose body was cut in the middle is an error, never an empty answer (src/responseBody.js, 2026-12-29).
const cut = () => new Response('{"items":[{"id":"1","service":"EIX', { status: 200, headers: { 'Content-Type': 'application/json' } })

test('an answer cut in the middle is refused, and a change asks to check before repeating it', async () => {
  await assert.rejects(readBody(cut()), { message: 'A conexão foi interrompida antes de a resposta chegar por completo. Tente novamente.' })
  await assert.rejects(readBody(cut(), 'GET'), /Tente novamente\.$/)
  for (const method of ['POST', 'PUT', 'DELETE']) await assert.rejects(readBody(cut(), method), { message: 'A conexão foi interrompida antes da confirmação. Confira se a operação foi concluída antes de repetir.' })
})

test('whole answers, answers without content and refusals read as before', async () => {
  assert.deepEqual(await readBody(Response.json({ items: [1] })), { items: [1] })
  assert.deepEqual(await readBody(new Response(null, { status: 204 }), 'DELETE'), {})
  assert.deepEqual(await readBody(Response.json({ message: 'Não encontrado.' }, { status: 404 })), { message: 'Não encontrado.' })
  assert.deepEqual(await readBody(new Response('<html>502</html>', { status: 502 })), {}, 'the screen shows its own text')
})

test('a reading the screen itself cancelled stays a cancellation', async () => {
  const cancelled = { ok: true, status: 200, json: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } }
  await assert.rejects(readBody(cancelled), { name: 'AbortError' })
})
