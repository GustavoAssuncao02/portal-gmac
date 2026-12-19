// O movimento do mapa da fábrica: um relógio só para todos os postos e o sorteio dos eventos de cada funcionário. Os
// desenhos e as posições estão em FactoryMapArt.jsx (o trabalho em cada máquina) e em FactoryWorker.jsx (os eventos).
// A qualidade das animações: os quadros por segundo, à escolha de cada computador (FactoryQuality.jsx).
export const QUALITIES = [
  { key: 'low', label: 'Baixa', detail: 'Melhor desempenho', fps: 15 },
  { key: 'medium', label: 'Média', detail: 'Padrão', fps: 30 },
  { key: 'high', label: 'Alta', detail: 'Melhor qualidade', fps: 60 },
]
export const DEFAULT_QUALITY = 'medium'
export const qualityOf = (key) => QUALITIES.find((item) => item.key === key) || QUALITIES.find((item) => item.key === DEFAULT_QUALITY)

// Os eventos: `seconds`, a duração; `scripts`, os trabalhos em que acontece (sem ele, em todos); `rare`, o de 1%.
export const EVENTS = {
  sweat: { label: 'Limpar o suor', seconds: 3 },
  water: { label: 'Beber água', seconds: 4.5 },
  stretch: { label: 'Espreguiçar', seconds: 4.5 },
  scratchHead: { label: 'Coçar a cabeça', seconds: 3.5 },
  scratchArm: { label: 'Coçar o braço', seconds: 3.5 },
  neck: { label: 'Alongar o pescoço', seconds: 5 },
  armStretch: { label: 'Alongar os braços', seconds: 5 },
  rubEyes: { label: 'Esfregar os olhos', seconds: 4 },
  cough: { label: 'Tossir', seconds: 3.5 },
  sneeze: { label: 'Espirrar', seconds: 4.5 },
  coffee: { label: 'Beber café', seconds: 6 },
  think: { label: 'Parar para pensar', seconds: 5 },
  notes: { label: 'Conferir anotações', seconds: 5.5 },
  gear: { label: 'Ajustar o equipamento de proteção', seconds: 5 },
  cement: { label: 'Buscar cimento no balde', seconds: 7, scripts: ['bricks'] },
  roller: { label: 'Molhar o rolo na tinta', seconds: 7, scripts: ['plaster'] },
  kick: { label: 'Chutar a máquina de solda', seconds: 7.5, scripts: ['weldOut'] },
  strongHit: { label: 'Martelada forte', seconds: 3.5, scripts: ['hammer', 'bench', 'benchBack'] },
  burn: { label: 'Queimar a mão', seconds: 4, scripts: ['quench'] },
  visor: { label: 'Levantar a máscara e olhar a peça', seconds: 5, scripts: ['weld'] },
  backflip: { label: 'Mortal para trás', seconds: 3.5, rare: true },
}
// As reações ao mouse parado em cima do posto (FactoryMouse.jsx): fora do sorteio, começam na hora. `hit`: em quantos segundos
// a mão ou o pé chega ao mouse.
export const REACTIONS = {
  push: { label: 'Empurrar o mouse', seconds: 2.6, hit: 0.8 },
  punt: { label: 'Chutar o mouse', seconds: 3.2, hit: 1.1 },
}
export const RARE_CHANCE = 0.01
const MIN_PAUSE = 60000, MAX_PAUSE = 300000
// A janela ficou escondida ou o computador dormiu: o evento que venceu nesse tempo é sorteado de novo, para os funcionários
// não fazerem tudo ao mesmo tempo quando o mapa volta.
const OVERDUE = 5000

export const eventsFor = (script) => Object.keys(EVENTS).filter((name) => !EVENTS[name].scripts || EVENTS[name].scripts.includes(script))
// Quem trabalha dentro da máquina sai para o lado antes de um evento de todos, e depois volta (`aside` em workScripts).
export const ASIDE_SECONDS = 1.25
export const eventSeconds = (name, aside = false) => REACTIONS[name]?.seconds ?? EVENTS[name].seconds + (aside && !EVENTS[name].scripts ? 2 * ASIDE_SECONDS : 0)

// Entre 1 e 5 minutos até o próximo evento.
export const drawPause = (random = Math.random) => MIN_PAUSE + random() * (MAX_PAUSE - MIN_PAUSE)
// Primeiro a chance do raro; fora dela, qualquer um dos outros que o posto tem, com a mesma chance.
export function drawEvent(script, random = Math.random) {
  const names = eventsFor(script), rare = names.filter((name) => EVENTS[name].rare), usual = names.filter((name) => !EVENTS[name].rare)
  const list = rare.length && random() < RARE_CHANCE ? rare : usual
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))]
}

// O roteiro de um funcionário: trabalha e, de tempos em tempos, faz um evento. O trabalho para durante o evento e continua do
// mesmo ponto. `beat`: de quanto em quanto tempo (ms) as mãos passam pela posição inicial, a única em que um evento sorteado
// começa.
// `work` e `clock` em segundos: o tempo do trabalho (parado no evento) e o da máquina (que segue sozinha).
export function createDirector({ script, beat = 1500, aside = false, offset = 0, now = 0, random = Math.random }) {
  const start = now - offset
  let paused = 0, event = null, eventAt = 0, length = 0, due = now + drawPause(random), wanted = null, aim = null, last = now
  let snapshot = { work: offset / 1000, clock: offset / 1000, event: null, elapsed: 0 }
  function tick(time) {
    if (event && time >= eventAt + length) { paused += length; last = eventAt + length; due = last + drawPause(random); event = null }
    if (!event) {
      if (!wanted && time - due > OVERDUE) due = time + drawPause(random)
      const at = (value) => value - start - paused
      if (REACTIONS[wanted]) { event = wanted; wanted = null; eventAt = time; length = eventSeconds(event) * 1000 }
      else if (wanted || time >= due) {
        const turn = Math.floor(at(time) / beat)
        if (turn > Math.floor(at(last) / beat) || at(time) % beat === 0) {
          event = wanted || drawEvent(script, random); wanted = null
          eventAt = start + paused + turn * beat; length = eventSeconds(event, aside) * 1000
        }
      }
    }
    last = time
    const work = (event ? eventAt : time) - start - paused
    snapshot = { work: work / 1000, clock: (time - start) / 1000, event, elapsed: event ? Math.max(0, time - eventAt) / 1000 : 0, aim }
    return snapshot
  }
  return {
    script, tick, snapshot: () => snapshot, busy: () => Boolean(event || wanted),
    // Um evento pedido pela tela de testes começa assim que as mãos voltarem à posição inicial; uma reação, na hora, e só de
    // quem não está em um evento. `aim`: onde está o mouse e para que lado ele vai.
    play: (name, target = null) => {
      if (REACTIONS[name] ? event || wanted : !eventsFor(script).includes(name)) return false
      if (event !== name) { wanted = name; aim = target }
      return true
    },
  }
}

// O relógio: todos os funcionários mudam de quadro no mesmo instante, para o navegador redesenhar o mapa uma vez só por
// quadro. Para com a janela escondida e quando o mapa sai da tela.
const followers = new Set()
let fps = qualityOf().fps, timer = null, frame = null, shown = true
// Com 60 por segundo, o quadro acompanha a tela (requestAnimationFrame); com menos, um temporizador, que não acorda o navegador
// nos intervalos.
const smoothest = () => fps >= 60
const time = () => smoothest() ? performance.now() : Math.floor(performance.now() * fps / 1000) * 1000 / fps
let lastFrame = 0
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
function step() {
  timer = frame = null
  const now = time()
  // Em uma tela de 120 ou 144 por segundo, desenha um quadro a cada dois.
  if (smoothest() && now - lastFrame < 12) return schedule()
  lastFrame = now
  for (const follow of [...followers]) follow(now)
  schedule()
}
function schedule() {
  if (timer !== null || frame !== null || !followers.size || !shown || hidden()) return
  if (smoothest()) frame = requestAnimationFrame(step)
  else timer = setTimeout(step, Math.max(1, time() + 1000 / fps - performance.now()))
}
function stop() { clearTimeout(timer); if (frame !== null) cancelAnimationFrame(frame); timer = frame = null }
const visibility = () => hidden() ? stop() : schedule()
export function followClock(follow) {
  if (!followers.size) document.addEventListener('visibilitychange', visibility)
  followers.add(follow)
  schedule()
  return () => { followers.delete(follow); if (!followers.size) { stop(); document.removeEventListener('visibilitychange', visibility) } }
}
export const clockNow = time
export function showClock(value) { shown = value; if (shown) schedule(); else stop() }
export function setFps(value) { fps = value; stop(); schedule() }

// Os funcionários que estão no mapa agora, pela chave do posto: a tela de testes e o mouse pedem um evento por aqui.
const directors = new Map()
export function registerDirector(key, director) { directors.set(key, director); return () => { if (directors.get(key) === director) directors.delete(key) } }
export const playEvent = (name, key, aim) => directors.get(key)?.play(name, aim) || false
export const eventRunning = (key) => directors.get(key)?.busy() || false
