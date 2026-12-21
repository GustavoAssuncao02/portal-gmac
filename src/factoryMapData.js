import { currentServiceLocation } from '../server/serviceLocation.js'

// Mapa da fábrica no Planejamento: só leitura. Liga os postos da planta da GMAC às máquinas cadastradas (pelo nome) e às
// sessões de trabalho em andamento das OS; nada aqui grava, reserva ou bloqueia.
export const plain = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

// Os postos ficam em colunas e linhas dentro de cada setor, na ordem da planta da GMAC, com lugar abaixo de cada um para o
// nome e o bloco de quem está trabalhando (2026-12-18). `xs` e `ys`: o centro da coluna e a base do equipamento em cada
// linha, nas coordenadas da planta; `scale`: tamanho do desenho; `block`: largura do bloco.
export const WIDTH = 1964, HEIGHT = 1060, WALL = 14, PILLAR = 24
const ROWS = [172, 408, 644, 880], MAX_WIDTH = 2700
// A largura da planta, com as oito colunas iguais: três na Usinagem, três na Caldeiraria e duas na Pintura e nos Serviços
// externos. A de sempre (perto de 16:9) dá ao bloco espaço para a OS e o tempo na mesma linha; no modo de exibição, as
// colunas se alargam até a proporção da tela, e a planta ocupa a tela de lado a lado.
export const planWidthFor = (width, height) => {
  const column = Math.floor((Math.min(MAX_WIDTH, Math.max(WIDTH, HEIGHT * width / height || 0)) - 2 * WALL - 2 * PILLAR) / 8)
  return 8 * column + 2 * WALL + 2 * PILLAR
}
function sectorsOf(width) {
  const column = (width - 2 * WALL - 2 * PILLAR) / 8, block = column - 12
  const start = [WALL, WALL + 3 * column + PILLAR, WALL + 6 * column + 2 * PILLAR]
  const columns = (from, count) => Array.from({ length: count }, (_, index) => from + column * (index + 0.5))
  return { column, sectorStart: start, sectorLayout: {
    Usinagem: { xs: columns(start[0], 3), ys: ROWS, scale: 0.78, block },
    Caldeiraria: { xs: columns(start[1], 3), ys: ROWS, scale: 0.7, block },
    Pintura: { xs: [start[2] + column], ys: [168], scale: 0.78, block },
    'Serviços externos': { xs: columns(start[2], 2), ys: [424, 652, 880], scale: 0.78, block },
  } }
}
// O lado de onde se opera (a seta da planta) desloca a marcação no piso: o posto inteiro é que fica no centro da coluna.
const sideShift = { right: 33, left: -35 }
const placed = (sectorLayout) => (post) => {
  const [column, row] = post.cell, { xs, ys, scale, block } = sectorLayout[post.sector], center = xs[column]
  return { ...post, center, block, scale, x: center - (sideShift[post.side] || 0) * scale, y: ys[row] }
}

// A área do posto que responde ao mouse, nas coordenadas do desenho (a base do equipamento é o zero).
export const hitArea = ({ side, art }) => ({ x: side === 'left' ? -130 : -92, y: -112, width: side === 'left' || side === 'right' ? 230 : 184, height: art === 'booth' ? 145 : 166 })

// `names`: como cada posto pode estar no cadastro. As bancadas com `service` não são máquinas: são os postos de quem está em
// um serviço de hora homem.
export const machinePosts = [
  // Setor Usinagem
  { key: 'torno-1', script: 'lathe', label: 'Torno 01 Convencional', sector: 'Usinagem', art: 'lathe', cell: [0, 0], side: 'bottom', names: ['torno convencional 1', 'torno convencional 01', 'torno 01 convencional', 'torno 1'] },
  { key: 'torno-2', script: 'lathe', label: 'Torno Convencional 02', sector: 'Usinagem', art: 'lathe', cell: [1, 0], side: 'bottom', names: ['torno convencional 2', 'torno convencional 02', 'torno 02 convencional', 'torno 2'] },
  { key: 'plaina', script: 'planer', label: 'Plaina', sector: 'Usinagem', art: 'planer', cell: [2, 0], side: 'bottom', names: ['plaina limadora', 'plaina'] },
  { key: 'torno-cnc', script: 'cnc', label: 'Torno CNC', sector: 'Usinagem', art: 'cnc', cell: [0, 1], side: 'bottom', names: ['torno cnc'] },
  { key: 'tempera', script: 'quench', label: 'Têmpera', sector: 'Usinagem', art: 'furnace', cell: [1, 1], side: 'bottom', names: ['tempera'] },
  { key: 'serra', script: 'saw', label: 'Serra', sector: 'Usinagem', art: 'saw', cell: [2, 1], side: 'bottom', names: ['serra'] },
  // Cadastrada em produção como "ELETROEROSÃO" (2026-12-21): era a única máquina sem posto na planta.
  { key: 'eletroerosao', script: 'edm', label: 'Eletroerosão', sector: 'Usinagem', art: 'edm', cell: [0, 2], side: 'bottom', names: ['eletroerosao', 'eletro erosao', 'maquina de eletroerosao', 'eletroerosao a fio', 'eletroerosao por penetracao'] },
  { key: 'ferramenteira', script: 'mill', label: 'Fresadora Ferramenteira', sector: 'Usinagem', art: 'mill', cell: [1, 2], side: 'bottom', names: ['fresadora convencional', 'fresadora ferramenteira'] },
  { key: 'universal', script: 'mill', label: 'Fresadora Universal', sector: 'Usinagem', art: 'mill', tone: 'green', cell: [2, 2], side: 'bottom', names: ['fresadora universal'] },
  { key: 'centro', script: 'center', label: 'Centro de Usinagem', sector: 'Usinagem', art: 'center', cell: [0, 3], side: 'bottom', names: ['centro de usinagem'] },
  { key: 'bancada-usinagem', script: 'bench', label: 'Bancada', sector: 'Usinagem', art: 'bench', cell: [1, 3], side: 'bottom', names: ['bancada', 'bancada usinagem'] },
  // Setor Caldeiraria
  { key: 'bancada-1', script: 'hammer', label: 'Bancada', sector: 'Caldeiraria', art: 'bench', cell: [0, 0], side: 'bottom', service: true, names: [] },
  { key: 'bancada-2', script: 'hammer', label: 'Bancada', sector: 'Caldeiraria', art: 'bench', cell: [1, 0], side: 'bottom', service: true, names: [] },
  { key: 'solda', script: 'weld', label: 'Bancada Solda', sector: 'Caldeiraria', art: 'bench', cell: [2, 0], side: 'bottom', names: ['solda', 'bancada solda', 'bancada de solda'] },
  { key: 'furadeira', script: 'drill', label: 'Furadeira de Coluna', sector: 'Caldeiraria', art: 'drill', cell: [0, 1], side: 'right', names: ['furadeira', 'furadeira de coluna'] },
  { key: 'bancada-3', script: 'benchBack', label: 'Bancada', sector: 'Caldeiraria', art: 'bench', cell: [1, 1], side: 'top', service: true, names: [] },
  { key: 'viradora', script: 'bender', label: 'Viradoura Tubo', sector: 'Caldeiraria', art: 'bender', cell: [2, 1], side: 'left', names: ['viradora de tubos', 'viradoura tubo', 'viradoura de tubo'] },
  { key: 'policorte', script: 'cutoff', label: 'Poli Corte', sector: 'Caldeiraria', art: 'cutoff', cell: [0, 2], side: 'right', names: ['policorte', 'poli corte'] },
  { key: 'lixadeira', script: 'grinder', label: 'Lixadeira', sector: 'Caldeiraria', art: 'grinder', cell: [1, 2], side: 'bottom', names: ['lixadeira'] },
  { key: 'dobradeira', script: 'brake', label: 'Dobradeira', sector: 'Caldeiraria', art: 'brake', cell: [2, 2], side: 'left', names: ['dobradeira'] },
  { key: 'macarico', script: 'torch', label: 'Mesa Corte Maçarico', sector: 'Caldeiraria', art: 'torch', cell: [0, 3], side: 'top', names: ['macarico', 'mesa corte macarico', 'mesa de corte a macarico'] },
  { key: 'bancada-4', script: 'hammer', label: 'Bancada', sector: 'Caldeiraria', art: 'bench', cell: [1, 3], side: 'bottom', service: true, names: [] },
  { key: 'prensa', script: 'press', label: 'Prensa Hidráulica', sector: 'Caldeiraria', art: 'press', cell: [2, 3], side: 'top', names: ['prensa', 'prensa hidraulica'] },
  // A bancada de serviços da Usinagem é a última a ser ocupada, menos para o serviço de usinagem (veja factoryStations).
  { key: 'bancada-5', script: 'hammer', label: 'Bancada', sector: 'Usinagem', art: 'bench', cell: [2, 3], side: 'bottom', service: true, names: [] },
]
// A GMAC costuma ter um pintor por vez: um posto só. Se houver outro, ele aparece em "Fora da planta agora".
export const paintBooths = [{ key: 'pintura-1', label: 'Pintura', sector: 'Pintura', art: 'booth', script: 'spray', cell: [0, 0], side: 'inside' }]
// Serviços externos: quem está em uma OS externa, seja qual for a máquina ou o serviço, por ordem de chegada.
export const externalPosts = [['bricks', 'wall'], ['weldOut', 'gate'], ['plaster', 'plasterWall'], ['bricks', 'wall'], ['weldOut', 'gate'], ['plaster', 'plasterWall']].map(([script, art], index) => ({ key: `externo-${index + 1}`, label: `Externo ${index + 1}`, sector: 'Serviços externos', art, script, cell: [index % 2, Math.floor(index / 2)], side: 'bottom' }))
// A planta pronta para desenhar em uma largura: os setores e cada posto no seu lugar.
export function factoryPlan(width = WIDTH) {
  const sectors = sectorsOf(width), place = placed(sectors.sectorLayout)
  return { width, ...sectors, machinePosts: machinePosts.map(place), paintBooths: paintBooths.map(place), externalPosts: externalPosts.map(place) }
}
const defaultPlan = factoryPlan()

// Quando a pessoa começou neste recurso: a mesma origem da tela de Máquinas, somada à troca de máquina ou serviço na sessão.
export const sessionStart = (session) => Date.parse(session.resourceStartedAt || session.machineStartedAt || session.startedAt)

// `orders`: GET /operations/orders; `machines`: GET /machines. Cada posto recebe `work` (a sessão em andamento) ou nada.
// Quem não tem posto (algo que não existe na planta, ou mais gente do que postos) fica em `outside`, com os mesmos dados de
// um posto: o mapa mostra essas pessoas em cartões, logo abaixo da planta.
export function factoryStations(orders = [], machines = [], plan = defaultPlan) {
  const sessions = orders.flatMap((order) => (order.operation?.activeSessions || []).map((session) => ({ ...session, orderCode: order.code, order, external: currentServiceLocation(order) === 'external' }))).sort((a, b) => (sessionStart(a) || 0) - (sessionStart(b) || 0))
  const byId = new Map(machines.map((machine) => [String(machine.id), machine]))
  const posts = plan.machinePosts.map((post) => {
    const machine = machines.find((item) => post.names.includes(plain(item.name))) || null
    return { ...post, machine, machineName: machine?.name || post.label, registered: Boolean(machine) || Boolean(post.service), maintenance: machine?.maintenance || null, work: [] }
  })
  const resourceOf = (session) => (session.machineId != null ? byId.get(String(session.machineId))?.name ?? session.machineName : session.laborServiceName) || 'Sem máquina ou serviço informado'
  const paint = [], services = [], external = [], outside = []
  for (const session of sessions) {
    const post = session.machineId != null && posts.find((item) => item.machine && String(item.machine.id) === String(session.machineId))
    if (session.external) external.push(session)
    else if (post) post.work.push(session)
    else if (session.machineId == null && plain(session.laborServiceName).includes('pintura')) paint.push(session)
    else if (session.machineId == null && session.laborServiceName) services.push(session)
    // Uma bancada cadastrada como máquina que não tem posto próprio na planta ("bancada da usinagem", 2026-12-21) é uma
    // bancada como as de serviço: ocupa uma delas, em vez de ir para "Fora da planta agora".
    else if (session.machineId != null && plain(resourceOf(session)).includes('bancada')) services.push(session)
    else outside.push(session)
  }
  // As bancadas de serviço se preenchem por ordem de chegada; o serviço (ou a bancada) de usinagem procura primeiro a do seu
  // setor.
  const benches = posts.filter((post) => post.service)
  for (const session of services) {
    const name = session.machineId != null ? resourceOf(session) : session.laborServiceName
    const free = benches.filter((bench) => !bench.work.length)
    const bench = plain(name).includes('usinagem') && free.find((item) => item.sector === 'Usinagem') || free[0]
    if (!bench) { outside.push(session); continue }
    bench.work.push(session)
    bench.machineName = name
  }
  const filled = (places, people, area) => {
    outside.push(...people.slice(places.length))
    return places.map((place, index) => ({ ...place, area, machineName: people[index] ? resourceOf(people[index]) : place.label, registered: true, work: people[index] ? [people[index]] : [] }))
  }
  const stations = [...posts, ...filled(plan.paintBooths, paint, 'painting'), ...filled(plan.externalPosts, external, 'external')]
  const aside = (session) => ({ key: `fora-${session.id}`, machineName: resourceOf(session), machine: session.machineId != null ? byId.get(String(session.machineId)) || null : null, service: session.machineId == null, ...(session.external ? { area: 'external' } : paint.includes(session) ? { area: 'painting' } : {}), maintenance: null, registered: true, work: [session] })
  return { stations, outside: outside.map(aside), working: sessions.length }
}

// De onde vêm as últimas atividades do posto (GET /operations/station-activities); nada para uma máquina fora do cadastro.
export function stationSource(station) {
  if (station.area) return { area: station.area }
  // Uma bancada de serviço ocupada por uma bancada cadastrada como máquina mostra as atividades dessa máquina.
  if (station.service) return station.work[0]?.machineId != null ? { machine: station.work[0].machineId } : station.work[0]?.laborServiceId != null ? { service: station.work[0].laborServiceId } : { area: 'services' }
  return station.machine ? { machine: station.machine.id } : null
}

export function elapsedLabel(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60)
  return `${hours ? `${hours} h ` : ''}${String(minutes).padStart(hours ? 2 : 1, '0')} min ${String(seconds % 60).padStart(2, '0')} s`
}
// O mesmo tempo no bloco do mapa, curto: 01:23:05 e, de 100 horas em diante, só as horas.
export function shortElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(seconds / 3600)
  return hours >= 100 ? `${hours} h` : [hours, Math.floor(seconds % 3600 / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')
}
