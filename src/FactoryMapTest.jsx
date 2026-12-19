import { useEffect, useRef, useState } from 'react'
import { EVENTS, eventRunning, eventsFor, playEvent } from './factoryMotion.js'
import { paletteFor } from './FactoryMapArt.jsx'
import WorkingPost from './FactoryWorker.jsx'
import { externalPosts, machinePosts, paintBooths } from './factoryMapData.js'
import './factoryMapTest.css'

// Tela de testes das animações do mapa, só no ambiente de desenvolvimento: FactoryMap.jsx não a inclui na versão publicada.
// Ocupa todos os postos com funcionários fictícios, sem gravar nada, e mostra cada evento na hora, sem esperar o sorteio.
const posts = [...machinePosts, ...paintBooths, ...externalPosts]
const names = Object.keys(EVENTS), shared = names.filter((name) => !EVENTS[name].scripts), own = names.filter((name) => EVENTS[name].scripts)
const placesOf = (name) => {
  const labels = posts.filter((post) => EVENTS[name].scripts.includes(post.script)).map((post) => post.label)
  return [...new Set(labels)].map((label) => { const count = labels.filter((item) => item === label).length; return count > 1 ? `${label} (${count})` : label }).join(' e ')
}
const PAUSE = 2000
const playAll = (name) => posts.forEach((post) => playEvent(name, post.key))
// Repete `play` enquanto nenhum dos postos estiver em um evento, com 2 segundos de trabalho normal entre um e outro.
function repeat(keys, play) {
  let wait = null
  const timer = setInterval(() => { if (!wait && !keys.some(eventRunning)) wait = setTimeout(() => { wait = null; play() }, PAUSE) }, 150)
  play()
  return () => { clearInterval(timer); clearTimeout(wait) }
}

// Cada animação de perto, em um posto em que ela acontece, repetindo sozinha.
const closeUps = { sweat: 'torno-1', water: 'bancada-1', stretch: 'universal', scratchHead: 'torno-2', scratchArm: 'serra', neck: 'prensa', armStretch: 'torno-cnc', rubEyes: 'bancada-3', cough: 'universal', sneeze: 'torno-1', coffee: 'bancada-1', think: 'lixadeira', notes: 'torno-2', gear: 'externo-1', backflip: 'lixadeira', cement: 'externo-1', roller: 'externo-3', kick: 'externo-2', strongHit: 'bancada-2', burn: 'tempera', visor: 'solda' }
function CloseUp({ name }) {
  const post = posts.find((item) => item.key === closeUps[name]), key = `perto-${name}`
  useEffect(() => repeat([key], () => playEvent(name, key)), [key, name])
  return <figure data-close-up={name}>
    <svg viewBox="-104 -124 208 156" aria-hidden="true"><WorkingPost post={key} script={post.script} art={post.art} palette={paletteFor(true, post.tone)} /></svg>
    <figcaption>{EVENTS[name].label}<small>{EVENTS[name].scripts ? placesOf(name) : EVENTS[name].rare ? 'Todos, raro: 1% de chance' : 'Todos'}</small></figcaption>
  </figure>
}

// Um funcionário em cada posto, no mesmo formato que o servidor manda.
function fullFactory() {
  const now = Date.now()
  const orders = posts.map((post, index) => {
    const outside = externalPosts.includes(post), resource = outside || post.service ? { laborServiceId: 1, laborServiceName: 'Montagem' } : paintBooths.includes(post) ? { laborServiceId: 2, laborServiceName: 'Pintura' } : { machineId: post.key }
    const number = String(index + 1).padStart(2, '0')
    return { code: `TESTE-${number}`, service: 'Teste das animações', resources: { serviceLocation: outside ? 'external' : 'internal' }, operation: { activeSessions: [{ id: `teste-${number}`, employeeName: `Funcionário ${number}`, startedAt: new Date(now - (posts.length - index) * 60000).toISOString(), ...resource }] } }
  })
  return { orders, machines: machinePosts.filter((post) => !post.service).map((post) => ({ id: post.key, name: post.names[0] })) }
}

// `onDemo`: entrega ao mapa os funcionários fictícios e o que fazer no clique de um posto; nada quando a tela fecha.
export default function FactoryMapTest({ onDemo }) {
  const [close, setClose] = useState(true), [auto, setAuto] = useState(false), [playing, setPlaying] = useState('')
  const turns = useRef(new Map())
  useEffect(() => {
    const open = (station) => {
      const list = eventsFor(station.script), turn = turns.current.get(station.key) ?? 0
      turns.current.set(station.key, turn + 1)
      playEvent(list[turn % list.length], station.key)
      setAuto(false); setPlaying(`${EVENTS[list[turn % list.length]].label}: ${station.label}`)
    }
    onDemo({ ...fullFactory(), open })
    return () => onDemo(null)
  }, [onDemo])
  // A sequência: um evento depois do outro, com 2 segundos de trabalho normal entre eles.
  useEffect(() => {
    if (!auto) return undefined
    let index = 0
    return repeat(posts.map((post) => post.key), () => { const name = names[index++ % names.length]; playAll(name); setPlaying(EVENTS[name].label) })
  }, [auto])
  const play = (name) => { setAuto(false); playAll(name); setPlaying(EVENTS[name].label) }
  const button = (name, places) => <button key={name} type="button" className={playing === EVENTS[name].label ? 'is-playing' : ''} data-play={name} onClick={() => play(name)}>{EVENTS[name].label}{EVENTS[name].rare ? <small>Raro: 1% de chance</small> : places && <small>{places}</small>}</button>
  return <div className="factory-test">
    <p><strong>Teste das animações.</strong> Só aparece no ambiente de testes. Os funcionários são fictícios e nada é gravado. No mapa, o clique em um posto mostra as animações dele, uma por vez. Com o mouse parado em cima de um funcionário, ele empurra o mouse; na terceira vez, chuta.</p>
    {close && <section>{names.map((name) => <CloseUp key={name} name={name} />)}</section>}
    <div><span>No mapa</span>{shared.map((name) => button(name))}</div>
    <div><span>Específicas</span>{own.map((name) => button(name, placesOf(name)))}</div>
    <div>
      <span>Ver</span><button type="button" className={close ? 'is-playing' : ''} aria-pressed={close} onClick={() => setClose(!close)}>{close ? 'Ocultar animações de perto' : 'Animações de perto'}</button><button type="button" className={auto ? 'is-playing' : ''} aria-pressed={auto} onClick={() => { setAuto(!auto); if (auto) setPlaying('') }}>{auto ? 'Parar a sequência' : 'Mostrar todas no mapa, uma a cada 2 segundos'}</button>
      <output>{playing && `Agora: ${playing}`}</output>
    </div>
  </div>
}
