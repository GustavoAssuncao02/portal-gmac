import { useEffect, useRef, useState } from 'react'
import { REACTIONS, eventRunning, playEvent } from './factoryMotion.js'
import { HEIGHT, hitArea } from './factoryMapData.js'
import { reactionReach } from './FactoryWorker.jsx'

// O mouse parado em cima de quem está trabalhando: o funcionário xinga e empurra o mouse para o lado do posto; na terceira vez,
// dá um chute e ele vai parar do outro lado da planta. O navegador não permite mover o cursor de verdade. Enquanto o mouse está
// fora do lugar, o cursor some e um igual é desenhado onde ele foi parar; quando a pessoa volta a mexer, ele corre até o lugar
// de verdade. Um clique nesse meio tempo vale onde o mouse aparece.
const WAIT = 1500, PATIENCE = 2, INSULT = 1000
const INSULTS = ['#@$%&!', '@#%!&*!', '$#!%@&!', '&%#@*!!']
// O centro da seta, em pixels, a partir da ponta.
const ARROW = { x: 6, y: 10 }
const clamp = (number, low, high) => Math.min(high, Math.max(low, number))
const at = ({ x, y }, turn = 0) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${turn.toFixed(0)}deg)`
const steps = (count, draw) => Array.from({ length: count + 1 }, (_, index) => ({ transform: draw(index / count) }))

// Desliza para o lado, freando, e balança até parar.
const pushed = (from, to, way) => steps(16, (t) => { const gone = 1 - (1 - t) ** 3; return at({ x: from.x + (to.x - from.x) * gone, y: from.y + (to.y - from.y) * gone - 12 * Math.sin(Math.PI * gone) }, way * 34 * (1 - t) * Math.sin(t * 10)) })
// Voa girando até o outro lado, sem passar do alto da planta, quica duas vezes e para.
function kicked(from, to, way, height) {
  const landing = { x: from.x + (to.x - from.x) * 0.92, y: to.y }, top = Math.max(6, Math.min(from.y, to.y) - height * 0.24), rise = Math.max(0, (from.y + landing.y) / 2 - top)
  return steps(48, (t) => {
    if (t < 0.7) { const s = t / 0.7; return at({ x: from.x + (landing.x - from.x) * s, y: from.y + (landing.y - from.y) * s - rise * 4 * s * (1 - s) }, way * 1080 * s) }
    const s = (t - 0.7) / 0.3, hop = s < 0.65 ? 30 * Math.sin(Math.PI * s / 0.65) : 10 * Math.sin(Math.PI * (s - 0.65) / 0.35)
    return at({ x: landing.x + (to.x - landing.x) * s, y: to.y - hop }, t === 1 ? 0 : way * 18 * (1 - s) * Math.sin(s * 12))
  })
}

// `stations`: os postos do mapa; `width`: a largura da planta, para converter a posição do mouse.
export default function FactoryMouse({ stations, width }) {
  const arrow = useRef(null), latest = useRef(null), [insult, setInsult] = useState(null)
  latest.current = { stations, width }
  useEffect(() => {
    const pointer = arrow.current, canvas = pointer.parentElement, annoyed = new Map()
    // `real`: onde o mouse está; `seen`: onde ele aparece; `away`: o quanto um está longe do outro, depois de um empurrão.
    let real = null, seen = null, away = null, over = null, timer = null, acting = null, flight = null, quiet = null
    const place = (point) => { seen = point; pointer.style.transform = at(point) }
    const release = () => { flight?.cancel(); flight = away = seen = null; canvas.removeAttribute('data-pushed') }
    function calm() { clearTimeout(timer); timer = over = null }

    function bother() {
      timer = null
      if (!over || document.querySelector('dialog[open]')) return calm()
      if (eventRunning(over)) { timer = setTimeout(bother, 500); return undefined }
      const { stations: posts, width: plan } = latest.current, station = posts.find((item) => item.key === over)
      if (!station?.work.length) return calm()
      const unit = canvas.getBoundingClientRect().width / plan, area = hitArea(station), session = station.work[0].id, name = (annoyed.get(session) || 0) >= PATIENCE ? 'punt' : 'push'
      const x = ((real.x + ARROW.x) / unit - station.x) / station.scale, y = ((real.y + ARROW.y) / unit - station.y) / station.scale
      // O empurrão vai para a borda mais perto, se couber na planta; o chute, para o lado mais longe.
      const edge = (way) => station.x + (way > 0 ? area.x + area.width + 24 : area.x - 34) * station.scale
      const nearest = area.x + area.width - x < x - area.x ? 1 : -1, fits = edge(nearest) > 20 && edge(nearest) < plan - 40
      const way = name === 'punt' ? (station.x < plan / 2 ? 1 : -1) : fits ? nearest : -nearest
      if (!playEvent(name, over, { way, x, y })) { timer = setTimeout(bother, 500); return undefined }
      acting = { name, way, station, session, x, edge: edge(way) }
      timer = setTimeout(contact, REACTIONS[name].hit * 1000)
      return undefined
    }
    function contact() {
      timer = null
      const { name, way, station, session, x, edge } = acting, { width: plan } = latest.current, rect = canvas.getBoundingClientRect(), unit = rect.width / plan, caught = over === station.key
      acting = null
      const text = INSULTS[Math.floor(Math.random() * INSULTS.length)]
      setInsult({ text, left: clamp((station.x + (x - way * reactionReach(name)) * station.scale) / plan * 100, 4, 96), top: Math.max(4.5, (station.y - (name === 'punt' ? 92 : 80) * station.scale) / HEIGHT * 100) })
      clearTimeout(quiet)
      quiet = setTimeout(() => setInsult(null), INSULT)
      // O mouse já tinha saído de cima: ele empurra o ar.
      if (!caught) return calm()
      annoyed.set(session, name === 'punt' ? 0 : (annoyed.get(session) || 0) + 1)
      calm()
      const from = { ...real }, to = name === 'punt' ? { x: rect.width * (way > 0 ? 0.95 : 0.03), y: rect.height * (0.45 + 0.4 * Math.random()) } : { x: edge * unit, y: from.y }
      place(from)
      canvas.setAttribute('data-pushed', '')
      flight = pointer.animate(name === 'punt' ? kicked(from, to, way, rect.height) : pushed(from, to, way), { duration: name === 'punt' ? 1500 : 450 })
      place(to)
      flight.onfinish = () => {
        flight = null
        const dx = to.x - real.x, dy = to.y - real.y
        away = { dx, dy, moved: 0, reach: clamp(Math.hypot(dx, dy), 60, 260) }
      }
      return undefined
    }

    function move(event) {
      if (event.pointerType !== 'mouse') return
      const rect = canvas.getBoundingClientRect(), before = real
      real = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      if (flight) return
      if (away) {
        away.moved += Math.hypot(real.x - before.x, real.y - before.y)
        const left = 1 - away.moved / away.reach
        if (left > 0) return place({ x: real.x + away.dx * left, y: real.y + away.dy * left })
        release()
      }
      const post = event.target.closest?.('.factory-station--working')?.dataset.station || null
      if (post === over) return
      over = post
      if (acting) return
      clearTimeout(timer)
      timer = post && setTimeout(bother, WAIT)
    }
    function leave(event) {
      if (event.pointerType !== 'mouse') return
      if (!acting) clearTimeout(timer)
      over = null
      release()
    }
    // Quem clica quer abrir o posto: ele não reage até o mouse sair e voltar.
    function click(event) {
      if (!event.isTrusted) return
      if (!acting) clearTimeout(timer)
      if (!canvas.hasAttribute('data-pushed')) return
      event.preventDefault(); event.stopPropagation()
      if (flight) return
      const rect = canvas.getBoundingClientRect()
      canvas.removeAttribute('data-pushed')
      const target = document.elementFromPoint(rect.left + seen.x, rect.top + seen.y)?.closest('button, [role="button"]')
      canvas.setAttribute('data-pushed', '')
      if (target && canvas.contains(target)) target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('click', click, true)
    return () => {
      canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave); canvas.removeEventListener('click', click, true)
      clearTimeout(timer); clearTimeout(quiet); release()
    }
  }, [])
  return <>
    {insult && <span className="factory-insult" style={{ left: `${insult.left}%`, top: `${insult.top}%` }} aria-hidden="true">{insult.text}</span>}
    <svg className="factory-mouse" ref={arrow} viewBox="0 0 17 25" aria-hidden="true"><path d="M1 1V19.4L5.3 15.3L8.2 22.4L11.4 21L8.5 14.1H14.4Z" fill="#fff" stroke="#111" strokeWidth={1.3} strokeLinejoin="round" /></svg>
  </>
}
