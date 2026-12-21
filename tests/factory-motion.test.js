// Os eventos do mapa da fábrica: o sorteio (de 1 a 3 minutos, 1% do mortal), quais cada posto tem, o trabalho que para e
// continua do mesmo ponto, os movimentos de cada um, sem salto no começo nem no fim, e a reação ao mouse parado no posto.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { EVENTS, QUALITIES, RARE_CHANCE, REACTIONS, createDirector, drawEvent, drawPause, eventSeconds, eventsFor, qualityOf } from '../src/factoryMotion.js'
import { externalPosts, machinePosts, paintBooths } from '../src/factoryMapData.js'

const posts = [...machinePosts, ...paintBooths, ...externalPosts], scripts = [...new Set(posts.map((post) => post.script))]
// Números sempre na mesma ordem, para o teste dar o mesmo resultado em toda rodada.
function numbers(seed = 7) { let state = seed; return () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296 } }
const FRAME = 1000 / 12
// Os gestos de todos os funcionários; só o mortal é raro.
const usual = ['sweat', 'water', 'stretch', 'scratchHead', 'scratchArm', 'neck', 'armStretch', 'rubEyes', 'cough', 'sneeze', 'coffee', 'think', 'notes', 'gear'], everyone = [...usual, 'backflip']

test('the next event comes after 1 to 3 minutes', () => {
  assert.equal(drawPause(() => 0), 60000)
  assert.equal(drawPause(() => 1), 180000)
  const random = numbers(), drawn = Array.from({ length: 20000 }, () => drawPause(random)), mean = drawn.reduce((sum, item) => sum + item, 0) / drawn.length
  assert.ok(drawn.every((item) => item >= 60000 && item <= 180000))
  assert.ok(Math.abs(mean - 120000) < 2000, `${mean}`)
})

test('each post has the events of everyone and its own', () => {
  const own = (key) => eventsFor(posts.find((post) => post.key === key).script).filter((name) => !everyone.includes(name))
  for (const post of posts) for (const name of everyone) assert.ok(eventsFor(post.script).includes(name), `${post.key}: ${name}`)
  for (const key of ['externo-1', 'externo-4']) assert.deepEqual(own(key), ['cement'])
  for (const key of ['externo-2', 'externo-5']) assert.deepEqual(own(key), ['kick'])
  for (const key of ['externo-3', 'externo-6']) assert.deepEqual(own(key), ['roller'])
  for (const post of posts.filter((item) => item.label === 'Bancada')) assert.deepEqual(own(post.key), ['strongHit'], post.key)
  assert.deepEqual(own('tempera'), ['burn'])
  assert.deepEqual(own('solda'), ['visor'])
  for (const key of ['torno-1', 'prensa', 'pintura-1', 'serra']) assert.deepEqual(own(key), [])
})

test('the backflip is 1% of the draws and the others have the same chance', () => {
  const random = numbers(11), count = {}, total = 200000
  for (let index = 0; index < total; index++) { const name = drawEvent('bricks', random); count[name] = (count[name] || 0) + 1 }
  assert.deepEqual(Object.keys(count).sort(), [...everyone, 'cement'].sort())
  assert.ok(Math.abs(count.backflip / total - RARE_CHANCE) < 0.0015, `${count.backflip / total}`)
  for (const name of [...usual, 'cement']) assert.ok(Math.abs(count[name] / total - 0.99 / 15) < 0.003, `${name}: ${count[name] / total}`)
})

test('the work stops during an event and goes on from the same point', () => {
  const random = numbers(3), director = createDirector({ script: 'lathe', random }), starts = []
  let event = null, frozen = null, previous = director.snapshot()
  for (let frame = 1; frame * FRAME < 60 * 60000; frame++) {
    const now = frame * FRAME, moment = director.tick(now)
    if (moment.event && !event) {
      starts.push(now); frozen = moment.work
      assert.ok(Math.abs(frozen / 1.5 - Math.round(frozen / 1.5)) < 1e-6, `starts with the hands at the first position: ${frozen}`)
    }
    if (moment.event) assert.equal(moment.work, frozen)
    else assert.ok(moment.work >= previous.work - 1e-9 && moment.work - previous.work < 0.1, `no jump in the work: ${previous.work} → ${moment.work}`)
    assert.ok(moment.clock > previous.clock, 'the machine does not stop')
    event = moment.event; previous = moment
  }
  assert.ok(starts.length > 20 && starts.length < 60, `${starts.length} events in one hour`)
  for (const [index, at] of starts.entries()) {
    const gap = at - (starts[index - 1] ?? 0)
    assert.ok(gap >= 60000 - FRAME && gap < 180000 + 1500 + Math.max(...everyone.map((name) => EVENTS[name].seconds)) * 1000 + FRAME, `${gap}`)
  }
})

test('people do not all act at once when the map comes back after being hidden', () => {
  const random = numbers(5), directors = Array.from({ length: 30 }, () => createDirector({ script: 'mill', random }))
  for (const director of directors) director.tick(1000)
  const back = 40 * 60000
  let busiest = 0
  for (let frame = 0; frame < 12 * 50; frame++) busiest = Math.max(busiest, directors.filter((director) => director.tick(back + frame * FRAME).event).length)
  assert.equal(busiest, 0, 'the events due while it was hidden are drawn again')
})

test('the test screen plays an event right away, only where it exists', () => {
  const director = createDirector({ script: 'quench', random: () => 0.5 })
  assert.equal(director.play('cement'), false)
  assert.equal(director.play('burn'), true)
  let frame = 0
  while (!director.tick(++frame * FRAME).event) assert.ok(frame < 20)
  assert.equal(director.snapshot().event, 'burn')
  while (director.tick(++frame * FRAME).event) assert.ok(frame < 20 + EVENTS.burn.seconds * 12)
})

test('the quality is 15, 30 or 60 frames per second, and Média unless the person chose another', () => {
  assert.deepEqual(QUALITIES.map(({ label, detail, fps }) => [label, detail, fps]), [['Baixa', 'Melhor desempenho', 15], ['Média', 'Padrão', 30], ['Alta', 'Melhor qualidade', 60]])
  for (const saved of [null, undefined, '', 'ultra']) assert.equal(qualityOf(saved).fps, 30)
  assert.equal(qualityOf('high').fps, 60)
})

test('the reaction to the mouse is never drawn, starts at once and the work goes on from the same point', () => {
  for (const script of scripts) for (const name of Object.keys(REACTIONS)) assert.ok(!eventsFor(script).includes(name))
  const director = createDirector({ script: 'lathe', random: () => 0.5 }), aim = { way: 1, x: 10, y: -40 }
  const before = director.tick(5 * FRAME + 1)
  assert.equal(director.play('push', aim), true)
  const started = director.tick(6 * FRAME)
  assert.deepEqual([started.event, started.elapsed, started.aim], ['push', 0, aim])
  assert.ok(started.work - before.work < 0.1)
  assert.equal(director.play('punt', aim), false, 'only who is not in an event reacts')
  const after = director.tick(6 * FRAME + REACTIONS.push.seconds * 1000 + 10)
  assert.equal(after.event, null)
  assert.ok(after.work - started.work >= 0 && after.work - started.work < 0.02, `${after.work - started.work}`)
  // Quem está bebendo água não larga o copo: reage depois.
  director.play('water')
  let frame = 60
  while (!director.tick(++frame * FRAME).event) assert.ok(frame < 120)
  assert.equal(director.play('push', aim), false)
})

// Os desenhos são JSX: o esbuild (o mesmo do Vite) os prepara para o Node.
const bundle = await build({
  stdin: { contents: "export { postLayers } from './src/FactoryWorker.jsx'; export { beatOf, paletteFor, workScripts } from './src/FactoryMapArt.jsx'; export { renderToStaticMarkup } from 'react-dom/server'; export { createElement } from 'react'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'js' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'error',
})
const drawings = { exports: {} }
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(drawings, drawings.exports, createRequire(import.meta.url))
const { beatOf, createElement, paletteFor, postLayers, renderToStaticMarkup, workScripts } = drawings.exports
const palette = paletteFor(true), markup = ({ back, front }) => renderToStaticMarkup(createElement('svg', null, back, front))
const far = (one, other) => Math.max(Math.hypot(one.x - other.x, one.y - other.y), ...one.hands.map(([x, y], index) => Math.hypot(x - other.hands[index][0], y - other.hands[index][1])))
const at = (script, work, event = null, elapsed = 0, aim = null) => postLayers({ script, palette, moment: { work, clock: work + elapsed, event, elapsed, aim } })

test('the work of every post is drawn in 12 different frames per second, with no jump', () => {
  for (const script of scripts) {
    const seconds = { bricks: 6, plaster: 4.5 }[script] || beatOf(script) / 1000, frames = Math.round(seconds * 12)
    const drawn = Array.from({ length: frames + 1 }, (_, frame) => at(script, seconds + frame / 12)), text = drawn.map(markup)
    assert.ok(text.every((item) => !/NaN|undefined|Infinity/.test(item)), `${script}: numbers`)
    // A prensa e a serra têm poucas partes que se movem; mesmo nelas, quase todo quadro é diferente.
    assert.ok(new Set(text).size >= frames * 0.5, `${script}: ${new Set(text).size} of ${frames}`)
    for (let frame = 1; frame <= frames; frame++) assert.ok(far(drawn[frame].person, drawn[frame - 1].person) < 21, `${script}, frame ${frame}: ${far(drawn[frame].person, drawn[frame - 1].person)}`)
  }
})

test('every event leaves the work and comes back to it without a jump', () => {
  for (const script of scripts) {
    // O muro e a pintura do muro começam o evento em lugares diferentes.
    const starts = { bricks: [0, 3, 6, 9], plaster: [0, 1.5, 3, 4.5] }[script] || [beatOf(script) / 1000]
    for (const name of eventsFor(script)) for (const start of starts) {
      const seconds = eventSeconds(name, Boolean(workScripts[script].aside)), frames = Math.round(seconds * 12), rest = at(script, start).person
      const drawn = Array.from({ length: frames + 1 }, (_, frame) => at(script, start, name, Math.min(frame / 12, seconds - 1e-6))), where = `${name} at ${script} (${start} s)`
      for (const [frame, item] of drawn.entries()) assert.ok(!/NaN|undefined|Infinity/.test(markup(item)), `${where}, frame ${frame}`)
      assert.ok(far(drawn[0].person, rest) < 1, `${where}: starts ${far(drawn[0].person, rest)} away`)
      assert.ok(far(drawn.at(-1).person, rest) < 1, `${where}: ends ${far(drawn.at(-1).person, rest)} away`)
      // O golpe forte e o mortal são os movimentos mais rápidos: a mão cruza o posto em dois ou três quadros.
      for (let frame = 1; frame < drawn.length; frame++) assert.ok(far(drawn[frame].person, drawn[frame - 1].person) < (['strongHit', 'backflip'].includes(name) ? 34 : 26), `${where}, frame ${frame}: ${far(drawn[frame].person, drawn[frame - 1].person).toFixed(1)}`)
    }
  }
})

test('the push and the kick reach the mouse anywhere in the post, with no jump', () => {
  const aims = [-85, 0, 85].flatMap((x) => [-105, -50, 10].flatMap((y) => [-1, 1].map((way) => ({ way, x, y }))))
  for (const script of scripts) for (const [name, { seconds, hit }] of Object.entries(REACTIONS)) for (const aim of aims) {
    const work = 0.7, rest = at(script, work).person, frames = Math.round(seconds * 30), where = `${name} at ${script} ${JSON.stringify(aim)}`
    const drawn = Array.from({ length: frames + 1 }, (_, frame) => at(script, work, name, Math.min(frame / 30, seconds - 1e-6), aim))
    for (const [frame, item] of drawn.entries()) assert.ok(!/NaN|undefined|Infinity/.test(markup(item)), `${where}, frame ${frame}`)
    assert.ok(far(drawn[0].person, rest) < 1 && far(drawn.at(-1).person, rest) < 1, `${where}: starts ${far(drawn[0].person, rest)} and ends ${far(drawn.at(-1).person, rest)} away`)
    for (let frame = 1; frame < drawn.length; frame++) assert.ok(far(drawn[frame].person, drawn[frame - 1].person) < 34, `${where}, frame ${frame}: ${far(drawn[frame].person, drawn[frame - 1].person).toFixed(1)}`)
    // Na hora do golpe, ele está do lado de trás do mouse, a um braço (ou a uma perna) dele.
    assert.ok(Math.abs((aim.x - at(script, work, name, hit, aim).person.x) * aim.way - 24) < 0.5, where)
  }
})
