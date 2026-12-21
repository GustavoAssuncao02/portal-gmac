import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Minimize2, Monitor, Play } from 'lucide-react'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { keepScreenOn } from './keepScreenOn.js'
import { HEIGHT, WIDTH, factoryPlan, factoryStations, hitArea, planWidthFor, sessionStart, shortElapsed } from './factoryMapData.js'
import { HelmetWorker, MachineArt, MachinePart, paletteFor } from './FactoryMapArt.jsx'
import WorkingPost from './FactoryWorker.jsx'
import { showClock } from './factoryMotion.js'
import FactoryScene, { floorMark } from './FactoryMapScene.jsx'
import FactoryMouse from './FactoryMouse.jsx'
import FactoryQuality from './FactoryQuality.jsx'
import StationModal from './StationModal.jsx'
import { shortName } from './stageWork.js'
import { workTitle } from '../server/offerItems.js'
import './factoryMap.css'
import { upper } from './displayCase.js'

// Mapa da fábrica no Planejamento: mostra a situação de agora, seja qual for a data da agenda. Só lê as OS e as máquinas;
// não grava nada. Posto parado em preto e branco; posto com alguém trabalhando em cores, com o funcionário em movimento e,
// abaixo dele, o bloco com o nome, a OS, o tempo e o título. O clique abre o resumo da OS e as últimas atividades do posto.
const OPEN_KEY = 'gmac-factory-map-open'
// A tela de testes das animações: só existe no ambiente de desenvolvimento (npm run dev), nunca na versão publicada.
const AnimationTest = import.meta.env.DEV ? lazy(() => import('./FactoryMapTest.jsx')) : null

// O nome de cada posto, logo abaixo da marcação no piso, e o bloco de quem trabalha, abaixo do nome.
const labelY = (station) => station.y + 32 * station.scale + 17
const blockY = (station) => labelY(station) + 7
function statusOf(station) {
  if (station.work.length) return 'working'
  if (station.maintenance) return 'maintenance'
  return station.registered ? 'idle' : 'unregistered'
}
const statusText = { idle: 'Parado agora', maintenance: 'Em manutenção', unregistered: 'Ainda não cadastrada como máquina' }
const idleText = (station) => station.service ? 'Bancada de serviços livre' : station.area === 'external' ? 'Nenhuma OS externa neste posto' : statusText[statusOf(station)]

// Segundos que passam só no texto do tempo: o desenho da fábrica não é refeito a cada segundo.
function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  return now
}
const Elapsed = ({ since }) => <time>{shortElapsed(useNow() - since)}</time>
const Clock = () => <time className="factory-map-clock">{new Date(useNow()).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })}</time>

function Station({ station, active, onFocus, onLeave, onOpen }) {
  const status = statusOf(station), working = status === 'working'
  const palette = paletteFor(working, station.tone)
  // Um desencontro entre os postos, em segundos, para cada um trabalhar no seu ritmo.
  const seed = [...station.key].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 36 / 12
  const label = working ? `${station.machineName}: ${station.work.map((session) => session.employeeName).join(', ')} trabalhando. Ver detalhes.` : `${station.machineName}: ${idleText(station)}. Ver últimas atividades.`
  return <g className={`factory-station factory-station--${status}${active ? ' factory-station--active' : ''}`} data-station={station.key} transform={`translate(${station.x} ${station.y}) scale(${station.scale})`} role="button" tabIndex={0} aria-label={label}
    onMouseEnter={() => onFocus(station.key)} onMouseLeave={onLeave} onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) onFocus(station.key) }} onBlur={onLeave}
    onClick={() => onOpen(station)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(station) } }}>
    {station.art !== 'booth' && <rect className="factory-floor-mark" {...floorMark(station)} rx={3} style={{ stroke: palette.floor }} />}
    {working ? <WorkingPost key={station.work[0].id} post={station.key} script={station.script} art={station.art} palette={palette} seed={seed} />
      : <><MachineArt type={station.art} palette={palette} /><MachinePart script={station.script} palette={palette} /></>}
    <rect className="factory-hit" {...hitArea(station)} />
  </g>
}

// O que o bloco diz de quem está trabalhando: nome, OS, tempo neste posto e título da OS.
const workText = ([session]) => `${upper(session.employeeName)} · ${session.orderCode} · ${upper(workTitle(session.order))}`
function WorkLines({ work: [session] }) {
  const title = upper(workTitle(session.order))
  return <>
    <strong>{upper(shortName(session.employeeName)) || 'OPERADOR NÃO IDENTIFICADO'}</strong>
    <span><b>{session.orderCode}</b><Elapsed since={sessionStart(session)} /></span>
    {title && <small>{title}</small>}
  </>
}
function WorkBlock({ station, width, onOpen }) {
  return <button type="button" className="factory-block" data-block={station.key} style={{ left: `${station.center / width * 100}%`, top: `${blockY(station) / HEIGHT * 100}%`, width: `${station.block / width * 100}%` }} title={workText(station.work)} onClick={() => onOpen(station)}><WorkLines work={station.work} /></button>
}
// Quem está trabalhando e não tem posto na planta: o mesmo bloco, ao lado do funcionário de capacete.
function OutsideCard({ station, onOpen }) {
  return <button type="button" className="factory-outside-card" data-block={station.key} title={`${upper(station.machineName)} · ${workText(station.work)}`} onClick={() => onOpen(station)}>
    <HelmetWorker /><span className="factory-outside-text"><em>{upper(station.machineName)}</em><WorkLines work={station.work} /></span>
  </button>
}

// Ao passar o mouse em um posto parado: por que ele está parado.
function IdleDetails({ station, width }) {
  const left = Math.min(88, Math.max(12, station.center / width * 100))
  return <div className="factory-details" style={{ left: `${left}%`, top: `${blockY(station) / HEIGHT * 100}%` }} role="status">
    <strong>{upper(station.machineName)}</strong><span>{idleText(station)}</span>{station.maintenance?.reason && <small>{station.maintenance.reason}</small>}
  </div>
}

// `onOpenOrder(code)`: abre a OS inteira, por cima do mapa.
export default function FactoryMap({ onOpenOrder }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(OPEN_KEY) !== 'false' } catch { return true } })
  const [data, setData] = useState(null), [failed, setFailed] = useState(false)
  const [hovered, setHovered] = useState(null), [selected, setSelected] = useState(null)
  const [testing, setTesting] = useState(false), [demo, setDemo] = useState(null)
  const latest = useRef(0)
  // Modo de exibição: só o mapa, na tela toda. Onde o navegador não tem tela cheia (iPhone), ele cobre a página.
  const [display, setDisplay] = useState(false)
  const panel = useRef(null), space = useRef(null), [width, setWidth] = useState(WIDTH)
  const shown = open || display
  useEffect(() => {
    if (!shown) return undefined
    let active = true
    const load = async () => {
      const id = ++latest.current
      try {
        const [orders, machines] = await Promise.all([payableRequest('/operations/orders'), payableRequest('/machines')])
        if (active && id === latest.current) { setData({ orders: orders.items || [], machines: machines.items || [] }); setFailed(false) }
      } catch { if (active && id === latest.current) setFailed(true) }
    }
    load()
    const stop = pollWhileVisible(load, 10000)
    return () => { active = false; stop() }
  }, [shown])
  useEffect(() => {
    if (!display) return undefined
    const element = panel.current
    let entered = document.fullscreenElement === element
    const sync = () => { if (document.fullscreenElement === element) entered = true; else if (entered) setDisplay(false) }
    const escape = (event) => { if (event.key === 'Escape' && !document.fullscreenElement && !document.querySelector('dialog[open]')) setDisplay(false) }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('keydown', escape)
    const screenOff = keepScreenOn()
    return () => {
      document.removeEventListener('fullscreenchange', sync); document.removeEventListener('keydown', escape); screenOff()
      if (document.fullscreenElement === element) document.exitFullscreen().catch(() => {})
    }
  }, [display])
  // No modo de exibição, a planta toma a proporção do espaço livre. Onde ela rola de lado (celular), continua como é.
  useEffect(() => {
    const element = space.current
    if (!display || !element) return undefined
    const measure = () => setWidth(getComputedStyle(element).overflowX === 'auto' ? WIDTH : planWidthFor(element.clientWidth, element.clientHeight))
    const observer = new ResizeObserver(measure)
    observer.observe(element); measure()
    return () => { observer.disconnect(); setWidth(WIDTH) }
  }, [display])
  // Com o mapa fora da tela (a página rolada até a agenda), o movimento para.
  useEffect(() => {
    if (!shown) return undefined
    const observer = new IntersectionObserver((entries) => showClock(entries.at(-1).isIntersecting))
    observer.observe(panel.current)
    return () => { observer.disconnect(); showClock(true) }
  }, [shown])
  const plan = useMemo(() => factoryPlan(width), [width])
  const toggle = () => { const value = !open; setOpen(value); try { localStorage.setItem(OPEN_KEY, String(value)) } catch { /* só não lembra a escolha */ } }
  async function toggleDisplay() {
    setHovered(null)
    if (display) return setDisplay(false)
    setDisplay(true)
    try { await panel.current.requestFullscreen?.() } catch { /* Sem tela cheia: o mapa cobre a página. */ }
  }

  const { stations, outside, working } = factoryStations((demo || data)?.orders, (demo || data)?.machines, plan)
  const ordered = [...stations].sort((left, right) => left.y - right.y)
  const idle = stations.find((station) => station.key === hovered && !station.work.length)
  const openStation = demo?.open || ((station) => { setHovered(null); setSelected({ key: station.key, sessionId: station.work[0]?.id ?? null }) })
  return <section ref={panel} className={`factory-map${shown ? '' : ' factory-map--closed'}${display ? ' factory-map--display' : ''}`} aria-label="Mapa da fábrica">
    <header className="factory-map-heading">
      <div><h2>Área de trabalho</h2><p>Situação de agora, independente da data da agenda.</p></div>
      <div className="factory-map-summary">
        {shown && data && <span className={working ? 'factory-map-count factory-map-count--on' : 'factory-map-count'} role="status"><i />{working === 0 ? 'Ninguém trabalhando agora' : `${working} ${working === 1 ? 'pessoa trabalhando' : 'pessoas trabalhando'}`}</span>}
        {display && <Clock />}
        {/* O texto de cada botão fica no seu próprio <span>. Extensões de tradução e de dicionário embrulham o texto da página
            (21/12/2026, no Modo de exibição): com o texto solto ao lado do ícone, trocar o ícone derrubava a tela. */}
        {AnimationTest && shown && <button className="admin-tool-button" type="button" aria-expanded={testing} onClick={() => setTesting(!testing)}><Play size={16} aria-hidden="true" /><span>{testing ? 'Encerrar teste' : 'Testar animações'}</span></button>}
        {shown && <FactoryQuality />}
        <button className="admin-tool-button" type="button" onClick={toggleDisplay}>{display ? <Minimize2 size={16} aria-hidden="true" /> : <Monitor size={16} aria-hidden="true" />}<span>{display ? 'Sair do modo de exibição' : 'Modo de exibição'}</span></button>
        {!display && <button className="admin-tool-button" type="button" aria-expanded={open} onClick={toggle}>{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}<span>{open ? 'Recolher' : 'Mostrar mapa'}</span></button>}
      </div>
    </header>
    {shown && <>
      {AnimationTest && testing && <Suspense fallback={null}><AnimationTest onDemo={setDemo} /></Suspense>}
      {failed && <p className="factory-map-warning" role="status">Não foi possível atualizar o mapa agora. Uma nova tentativa será feita automaticamente.</p>}
      <div className="factory-map-scroll" ref={space}><div className="factory-map-canvas" style={{ '--plan-width': width }}>
        <FactoryScene plan={plan} />
        <svg className="factory-map-stations" viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label="Postos de trabalho da fábrica">
          {ordered.map((station) => <Station key={station.key} station={station} active={hovered === station.key} onFocus={setHovered} onLeave={() => setHovered(null)} onOpen={openStation} />)}
          {/* Os nomes por cima de tudo: um equipamento alto não cobre o nome do posto de trás. */}
          <g className="factory-labels">{ordered.map((station) => <text key={station.key} className={`factory-station-label factory-station-label--${statusOf(station)}${hovered === station.key ? ' factory-station-label--active' : ''}`} x={station.center} y={labelY(station)} textAnchor="middle">{upper(station.label)}</text>)}</g>
        </svg>
        <div className="factory-map-vignette" />
        {ordered.filter((station) => station.work.length).map((station) => <WorkBlock key={station.key} station={station} width={width} onOpen={openStation} />)}
        {idle && <IdleDetails station={idle} width={width} />}
        <FactoryMouse stations={stations} width={width} />
      </div></div>
      {outside.length > 0 && <section className="factory-map-outside" aria-label="Fora da planta agora"><h3>Fora da planta agora</h3><div>{outside.map((station) => <OutsideCard key={station.key} station={station} onOpen={openStation} />)}</div></section>}
    </>}
    {selected && <StationModal stations={[...stations, ...outside]} selected={selected} idleText={idleText} onOpenOrder={onOpenOrder} onClose={() => setSelected(null)} />}
  </section>
}
