// Desenhos do mapa da fábrica, em SVG. Cada equipamento é montado com caixas em perspectiva e recebe uma paleta: em cores
// quando alguém trabalha nele, em preto e branco quando está parado. O equipamento (`art`) fica fixo; as partes que se movem
// e as mãos de quem trabalha estão em workScripts, e o funcionário, com os seus eventos, em FactoryWorker.jsx.
const clamp = (value) => Math.max(0, Math.min(255, Math.round(value)))
const shade = (hex, amount) => {
  const number = parseInt(hex.slice(1), 16)
  const channel = (shift) => clamp(((number >> shift) & 255) + 255 * amount)
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`
}
const colors = {
  blue: { body: '#1f5aa8', dark: '#22354d', accent: '#f2b705', metal: '#b9c3cf', light: '#eef2f6', glass: '#7fc4ee', floor: '#f2b705', brick: '#b65a36', mortar: '#dcd5c8' },
  green: { body: '#4f8a45', dark: '#2c3b2c', accent: '#f2b705', metal: '#b9c3cf', light: '#eef2f6', glass: '#7fc4ee', floor: '#f2b705', brick: '#b65a36', mortar: '#dcd5c8' },
}
const gray = { body: '#8c9095', dark: '#54575b', accent: '#bdbfc2', metal: '#b5b7ba', light: '#dcdddf', glass: '#a9acb0', floor: '#d3d5d8', brick: '#8f9296', mortar: '#c6c8cb' }
export const paletteFor = (working, tone = 'blue') => working ? colors[tone] || colors.blue : gray

// Caixa em perspectiva: frente (x, y do canto inferior esquerdo), topo e lado direito, com profundidade `d`.
export function Box({ x, y, w, h, d = 14, fill }) {
  const dx = d * 0.55, dy = d * 0.5
  return <g>
    <polygon points={`${x},${y - h} ${x + w},${y - h} ${x + w + dx},${y - h - dy} ${x + dx},${y - h - dy}`} fill={shade(fill, 0.14)} />
    <polygon points={`${x + w},${y} ${x + w + dx},${y - dy} ${x + w + dx},${y - h - dy} ${x + w},${y - h}`} fill={shade(fill, -0.13)} />
    <rect x={x} y={y - h} width={w} height={h} fill={fill} />
  </g>
}
// Parede de tijolos: `rows` fiadas de baixo para cima a partir do canto (x, 0), cada fiada com meia peça de desencontro.
const BRICK = { w: 18, h: 8 }
function Bricks({ x, rows, columns, p, d = 8 }) {
  const width = columns * BRICK.w, height = rows * BRICK.h
  return <g>
    <Box x={x} y={0} w={width} h={height} d={d} fill={p.brick} />
    <path d={Array.from({ length: rows }, (_, row) => { const y = -row * BRICK.h, half = row % 2 ? BRICK.w / 2 : 0; return `M${x} ${y - BRICK.h}h${width}` + Array.from({ length: columns }, (_, column) => { const at = x + column * BRICK.w + half; return at > x ? `M${at} ${y}v${-BRICK.h}` : '' }).join('') }).join('')} fill="none" stroke={p.mortar} strokeWidth={1.2} />
  </g>
}
export const Brick = ({ x, y, p }) => <rect x={x - 8.5} y={y - BRICK.h} width={17} height={7.4} fill={p.brick} stroke={p.mortar} strokeWidth={0.8} />
// `front`: só a frente do balde, para cobrir a ferramenta que está dentro dele.
export const Bucket = ({ x, p, front = false }) => front ? <path d={`M${x - 8} -12.4q8 4.6 16 0l-2.4 12.4h-11.2z`} fill={p.dark} /> : <g><path d={`M${x - 8} -13h16l-2.4 13h-11.2z`} fill={p.dark} /><ellipse cx={x} cy={-13} rx={8} ry={2.6} fill={p.mortar} /><path d={`M${x - 8} -13q8 -11 16 0`} fill="none" stroke={p.metal} strokeWidth={1.2} /></g>
const Wheel = ({ x, y, r = 6, color }) => <g><circle cx={x} cy={y} r={r} fill="none" stroke={color} strokeWidth={2.2} /><path d={`M${x - r} ${y}H${x + r}M${x} ${y - r}V${y + r}`} stroke={color} strokeWidth={1.2} /></g>

const art = {
  // Barramento, cabeçote, placa e contraponto.
  lathe: (p) => <g>
    <Box x={-66} y={0} w={14} h={22} fill={p.dark} /><Box x={44} y={0} w={14} h={22} fill={p.dark} />
    <Box x={-72} y={-20} w={138} h={12} d={22} fill={p.body} />
    <Box x={-72} y={-32} w={40} h={34} d={22} fill={p.body} />
    <circle cx={-27} cy={-46} r={11} fill={p.metal} stroke={p.dark} strokeWidth={2} />
    <rect x={-22} y={-49} width={62} height={5} fill={p.light} stroke={p.dark} strokeWidth={0.8} />
    <Box x={38} y={-32} w={22} h={20} d={16} fill={p.metal} />
    <Box x={-6} y={-32} w={24} h={8} d={18} fill={p.dark} />
    <Wheel x={-52} y={-48} color={p.accent} /><Wheel x={6} y={-24} r={5} color={p.accent} />
  </g>,
  planer: (p) => <g>
    <Box x={-44} y={0} w={88} h={46} d={24} fill={p.body} />
    <Box x={-54} y={-46} w={108} h={14} d={30} fill={p.dark} />
    <rect x={-54} y={-14} width={108} height={7} fill={p.accent} />
    <Wheel x={40} y={-26} color={p.accent} />
  </g>,
  saw: (p) => <g>
    <Box x={-44} y={0} w={88} h={24} d={20} fill={p.body} />
    <Box x={-48} y={-24} w={96} h={6} d={24} fill={p.dark} />
  </g>,
  cnc: (p) => <g>
    <Box x={-70} y={0} w={126} h={72} d={30} fill={p.light} />
    <rect x={-70} y={-16} width={126} height={16} fill={p.body} />
    <rect x={-56} y={-60} width={66} height={36} fill={p.glass} stroke={p.dark} strokeWidth={2} />
    <circle cx={-34} cy={-42} r={9} fill={p.metal} stroke={p.dark} strokeWidth={1.4} />
    <Box x={56} y={-14} w={18} h={56} d={6} fill={p.dark} />
    <rect x={59} y={-66} width={12} height={12} fill={p.glass} /><path d="M60-49h10M60-44h10M60-39h10" stroke={p.accent} strokeWidth={2} />
  </g>,
  center: (p) => <g>
    <Box x={-74} y={0} w={132} h={92} d={36} fill={p.light} />
    <rect x={-74} y={-18} width={132} height={18} fill={p.body} />
    <rect x={-60} y={-80} width={48} height={58} fill={p.glass} stroke={p.dark} strokeWidth={2} /><rect x={-8} y={-80} width={48} height={58} fill={p.glass} stroke={p.dark} strokeWidth={2} />
    <Box x={-34} y={-92} w={46} h={14} d={12} fill={p.dark} />
    <Box x={58} y={-20} w={18} h={62} d={6} fill={p.dark} />
    <rect x={61} y={-78} width={12} height={14} fill={p.glass} /><path d="M62-59h10M62-54h10M62-49h10" stroke={p.accent} strokeWidth={2} />
  </g>,
  // Eletroerosão: gabinete, tanque com o fluido dielétrico (vidro), coluna com o braço do cabeçote e o painel de comando.
  edm: (p) => <g>
    <Box x={-70} y={0} w={118} h={26} d={30} fill={p.light} />
    <rect x={-70} y={-10} width={118} height={10} fill={p.body} />
    <Box x={-4} y={-54} w={14} h={38} d={10} fill={p.body} />
    <Box x={-62} y={-26} w={94} h={28} d={22} fill={p.metal} />
    <rect x={-58} y={-50} width={86} height={20} fill={p.glass} stroke={p.dark} strokeWidth={2} />
    <Box x={-30} y={-82} w={44} h={10} d={12} fill={p.body} />
    <Box x={56} y={-14} w={18} h={56} d={6} fill={p.dark} />
    <rect x={59} y={-66} width={12} height={12} fill={p.glass} /><path d="M60-49h10M60-44h10M60-39h10" stroke={p.accent} strokeWidth={2} />
  </g>,
  // Coluna, mesa em cruz, cabeçote e volantes.
  mill: (p) => <g>
    <Box x={-26} y={0} w={52} h={10} d={30} fill={p.dark} />
    <Box x={-17} y={-10} w={34} h={70} d={22} fill={p.body} />
    <Box x={-48} y={-36} w={96} h={8} d={24} fill={p.metal} />
    <Box x={-20} y={-80} w={40} h={22} d={26} fill={p.body} />
    <rect x={-5} y={-58} width={10} height={14} fill={p.dark} />
    <Wheel x={-52} y={-34} color={p.accent} /><Wheel x={52} y={-34} color={p.accent} /><Wheel x={0} y={-20} r={5} color={p.accent} />
  </g>,
  bench: (p) => <g>
    <Box x={-60} y={0} w={8} h={34} d={10} fill={p.body} /><Box x={50} y={0} w={8} h={34} d={10} fill={p.body} />
    <rect x={-54} y={-14} width={106} height={4} fill={p.body} />
    <Box x={-68} y={-34} w={134} h={7} d={30} fill={p.dark} />
    <Box x={-12} y={-41} w={26} h={7} d={12} fill={p.metal} />
  </g>,
  drill: (p) => <g>
    <Box x={-22} y={0} w={44} h={7} d={22} fill={p.dark} />
    <rect x={-5} y={-92} width={10} height={86} fill={p.metal} stroke={p.dark} strokeWidth={0.7} />
    <Box x={-16} y={-36} w={32} h={5} d={16} fill={p.body} />
    <Box x={-20} y={-92} w={40} h={22} d={20} fill={p.body} />
  </g>,
  cutoff: (p) => <g>
    <Box x={-40} y={0} w={80} h={14} d={22} fill={p.dark} />
    <Box x={-40} y={-14} w={40} h={6} d={20} fill={p.metal} />
  </g>,
  bender: (p) => <g>
    <Box x={-20} y={0} w={40} h={46} d={18} fill={p.body} />
    <circle cx={0} cy={-58} r={13} fill={p.metal} stroke={p.dark} strokeWidth={2} /><circle cx={-20} cy={-44} r={8} fill={p.metal} stroke={p.dark} strokeWidth={1.4} />
    
  </g>,
  brake: (p) => <g>
    <Box x={-64} y={0} w={16} h={62} d={22} fill={p.body} /><Box x={48} y={0} w={16} h={62} d={22} fill={p.body} />
    <Box x={-54} y={-4} w={108} h={14} d={18} fill={p.body} /><rect x={-54} y={-18} width={108} height={4} fill={p.accent} />
  </g>,
  // Mesa grande, pórtico e painel.
  torch: (p) => <g>
    <Box x={-82} y={0} w={150} h={26} d={46} fill={p.dark} />
    <polygon points="-74,-30 62,-30 80,-48 -56,-48" fill={p.metal} />
    <path d="M-56-37H70M-40-42H74M-66-33H62" stroke={p.dark} strokeWidth={0.8} />
    <Box x={-76} y={-26} w={12} h={38} d={8} fill={p.accent} /><Box x={58} y={-26} w={12} h={38} d={8} fill={p.accent} />
    <Box x={-70} y={-62} w={136} h={9} d={8} fill={p.accent} />
    <Box x={72} y={0} w={13} h={56} d={6} fill={p.dark} /><rect x={74} y={-52} width={9} height={11} fill={p.glass} />
  </g>,
  furnace: (p) => <g>
    <Box x={-44} y={0} w={88} h={66} d={30} fill={p.body} />
    <rect x={-30} y={-54} width={60} height={42} fill={p.dark} /><rect x={-22} y={-46} width={44} height={22} fill={p.accent} />
    <rect x={-12} y={-20} width={24} height={4} fill={p.metal} />
  </g>,
  press: (p) => <g>
    <Box x={-44} y={0} w={13} h={84} d={18} fill={p.body} /><Box x={31} y={0} w={13} h={84} d={18} fill={p.body} />
    <Box x={-46} y={-84} w={92} h={13} d={18} fill={p.body} />
    <Box x={-34} y={-22} w={68} h={8} d={18} fill={p.dark} /><rect x={-44} y={-10} width={88} height={8} fill={p.accent} />
    <Box x={-10} y={-102} w={20} h={18} d={10} fill={p.metal} />
  </g>,
  grinder: (p) => <g>
    <rect x={-6} y={-46} width={12} height={46} fill={p.dark} /><Box x={-20} y={0} w={40} h={6} d={18} fill={p.dark} />
    <Box x={-18} y={-46} w={36} h={18} d={14} fill={p.body} />
    <circle cx={-26} cy={-54} r={12} fill={p.metal} stroke={p.dark} strokeWidth={2} /><circle cx={26} cy={-54} r={12} fill={p.metal} stroke={p.dark} strokeWidth={2} />
  </g>,
  // ---------- Serviços externos ----------
  // Muro em construção: as fiadas prontas, a última pela metade, a pilha de tijolos e o balde de massa.
  wall: (p) => <g>
    <Bricks x={-66} rows={5} columns={6} p={p} />
    <Box x={-66} y={-40} w={54} h={8} d={8} fill={p.brick} /><path d="M-48 -40v-8M-30 -40v-8" stroke={p.mortar} strokeWidth={1.2} />
    {[[58, 0], [76, 0], [67, -8]].map(([x, y]) => <Brick key={`${x}${y}`} x={x} y={y} p={p} />)}
    <Bucket x={-52} p={p} />
  </g>,
  // Estrutura metálica sendo soldada no local; a máquina de solda ao lado está em workScripts.weldOut.
  gate: (p) => <g>
    <Box x={-58} y={0} w={9} h={74} d={8} fill={p.body} /><Box x={34} y={0} w={9} h={74} d={8} fill={p.body} />
    <Box x={-62} y={-74} w={110} h={9} d={10} fill={p.body} />
    <path d="M-49 -70L-18 -42M34 -70L3 -42" stroke={p.metal} strokeWidth={4} />
    <Box x={-49} y={-34} w={83} h={7} d={6} fill={p.metal} />
  </g>,
  // Muro recebendo a tinta: a parte já pintada, a que falta e o balde.
  plasterWall: (p) => <g>
    <Bricks x={-66} rows={8} columns={7} p={p} />
    <path d="M-66 0V-64H-6Q2 -54 -4 -42Q4 -30 -3 -18Q3 -8 -4 0Z" fill={p.mortar} />
    <Bucket x={72} p={p} />
  </g>,
  // Posto de pintura: a grade no piso e a peça no cavalete.
  booth: (p) => <g>
    <polygon points="-62,0 62,0 62,-8 -62,-8" fill={p.dark} />
    <path d="M-52-4H52M-44-8V0M-22-8V0M0-8V0M22-8V0M44-8V0" stroke={p.metal} strokeWidth={1} />
    <Box x={-12} y={-8} w={5} h={30} d={4} fill={p.dark} /><Box x={8} y={-8} w={5} h={30} d={4} fill={p.dark} />
    <Box x={-20} y={-38} w={40} h={4} d={12} fill={p.dark} />
    <circle cx={1} cy={-50} r={12} fill={p.body} stroke={p.dark} strokeWidth={1.4} strokeDasharray="4 2.4" /><circle cx={1} cy={-50} r={4} fill={p.light} />
  </g>,
}
export const MachineArt = ({ type, palette }) => (art[type] || art.bench)(palette)

export const Spark = ({ x, y, seed, size = 1 }) => <g stroke="#ffb020" strokeWidth={1.4}>{[0, 1, 2, 3, 4].map((index) => { const angle = seed + index * 1.25, reach = (5 + (index * 3 + seed * 2) % 5) * size; return <line key={index} x1={x} y1={y} x2={x + Math.cos(angle) * reach} y2={y + Math.sin(angle) * reach} /> })}<circle cx={x} cy={y} r={2.2 * size} fill="#fff4c2" stroke="none" /></g>
// Martelo na mão em (x, y): deitado para a direita em 0 grau, com a cabeça batendo para baixo; `flip` o vira para a esquerda.
export const Hammer = ({ x, y, angle = 0, flip = 1 }) => <g transform={`translate(${x} ${y}) scale(${flip} 1) rotate(${angle})`}><rect x={-2} y={-1.4} width={17} height={2.8} fill="#7a5230" /><rect x={11.5} y={-6} width={6.4} height={12} rx={1} fill="#3a4654" /></g>
export const File = ({ x, y }) => <g><rect x={x} y={y} width={22} height={3} fill="#4a525c" /><rect x={x + 22} y={y - 0.6} width={8} height={4.2} rx={1.6} fill="#f28c1e" /></g>
export const Torch = ({ x, y }) => <path d={`M${x} ${y}l3 6`} stroke="#39424e" strokeWidth={3} strokeLinecap="round" />
// Colher de pedreiro com o cabo na mão; `load`: o cimento que ela leva, de 0 a 1; `flip` a vira para a esquerda.
export const Trowel = ({ x, y, p, load = 0, flip = 1 }) => <g transform={`translate(${x} ${y}) scale(${flip} 1)`}><path d="M0 0l5 4" stroke="#7a5230" strokeWidth={2.6} /><path d="M5 4l10 -1l-5.5 6.4z" fill={p.metal} stroke={p.dark} strokeWidth={0.5} />{load > 0 && <path d={`M4 4q5.5 ${-10 * load} 11 -1z`} fill="#efe9dd" stroke={p.dark} strokeWidth={0.4} />}</g>
// Rolo de pintura: o cilindro em cima, a armação e o cabo, que termina na mão em (x, y). `angle` o inclina em volta da mão.
export const Roller = ({ x, y, angle = 0, p, wet = 1 }) => <g transform={`translate(${x} ${y}) rotate(${angle})`}><path d="M0 1V-4H12.5V-9H9" fill="none" stroke={p.dark} strokeWidth={1.4} /><rect x={-1.5} y={-4} width={3} height={9} rx={1.2} fill="#f28c1e" /><rect x={-10.5} y={-12.5} width={21} height={6.6} rx={2.6} fill={wet ? '#efe9dd' : '#cfd6dd'} stroke={p.dark} strokeWidth={0.8} /></g>

// ---------- O trabalho em cada máquina ----------
// Tudo nas coordenadas da máquina e em movimento contínuo: o tempo do trabalho é medido em passos de 1/4 de segundo, e uma
// volta tem 6 (1,5 s). Cada trabalho diz onde o funcionário pisa (`foot`), onde estão as mãos (`hands`), a parte da máquina
// que se move (`part`), a ferramenta na mão (`tool`) e onde ela fica quando ele a larga para fazer um evento (`rest`).
// `beat`: de quantos em quantos passos as mãos voltam à posição inicial. `aside`: para onde ir antes de um evento, quando o
// lugar de trabalho é dentro da máquina.
const TURN = 6
const around = (x, y, r, step) => { const angle = step * Math.PI / 3 - Math.PI / 2; return [x + Math.cos(angle) * r, y + Math.sin(angle) * r] }
const spokes = (x, y, r, step, color) => { const angle = step * Math.PI / 3; const dx = Math.cos(angle) * r, dy = Math.sin(angle) * r; return <path d={`M${x - dx} ${y - dy}L${x + dx} ${y + dy}M${x + dy} ${y - dx}L${x - dy} ${y + dx}`} stroke={color} strokeWidth={1.8} /> }
const chips = (x, y, step) => <g fill="#e8b84a">{[0, 1, 2].map((index) => { const at = (step + index * 2) % TURN; return <circle key={index} cx={x + at * 2.2 - index} cy={y - at * 1.6 + at * at * 0.32} r={1.3} /> })}</g>
// Vai e volta, de 0 a 3, parando de leve nas pontas.
const sweep = (step, turn = TURN) => 1.5 - 1.5 * Math.cos(2 * Math.PI * step / turn)
export const clamp01 = (value) => Math.max(0, Math.min(1, value))
export const smooth = (value) => { const t = clamp01(value); return t * t * (3 - 2 * t) }
// Um caminho por pontos marcados no tempo: [[quando, [x, y]], …], com partida e chegada suaves em cada trecho.
export function path(step, points) {
  const next = points.findIndex(([at]) => at > step)
  if (next < 0) return points.at(-1)[1]
  if (next === 0) return points[0][1]
  const [from, start] = points[next - 1], [to, end] = points[next], t = smooth((step - from) / (to - from))
  return start.map((value, index) => value + (end[index] - value) * t)
}
// Digitação no painel: a mão vai de uma tecla para a outra e aperta.
const keyboard = (step, x, y) => path(step % TURN, [[0, [0, 0]], [0.6, [0, 0]], [1, [6, 0]], [1.6, [6, 0]], [2, [3, 4]], [2.6, [3, 4]], [3, [8, 4]], [3.6, [8, 4]], [4, [0, 8]], [4.6, [0, 8]], [5, [4, 8]], [5.5, [4, 8]], [6, [0, 0]]]).map((value, index) => value + [x, y][index])
// Martelada: sobe devagar, para no alto e cai depressa. A mão, o ângulo do martelo e o quanto falta para bater (0 = batida).
const strike = (step) => { const at = step % TURN, up = at < 4.6 ? smooth((at - 0.5) / 3.6) : 1 - clamp01((at - 4.6) / 1.2) ** 2; return { up, hand: [-5 - 3 * up, -51 - 8 * up], angle: -82 * up, hit: at < 0.7 } }

// Muro: dois tijolos por volta, cada um em 3 segundos. O funcionário acompanha o lugar do tijolo.
const LAY = 12, SLOTS = [-3, 15]
function laying(step) {
  const cycle = step % (LAY * SLOTS.length), index = Math.floor(cycle / LAY), at = cycle % LAY, slot = SLOTS[index]
  const before = SLOTS[(index + SLOTS.length - 1) % SLOTS.length], place = before + (slot - before) * smooth(at / 1.5)
  return { index, at, slot, place, foot: [place + 24, 16] }
}
const brickHand = ({ at, slot }) => path(at, [[0, [70, -25]], [1, [70, -27]], [3.6, [44, -54]], [5, [slot + 4, -56]], [6, [slot + 4, -49]], [8, [slot + 4, -49]], [9, [slot + 14, -50]], [11.4, [70, -27]], [12, [70, -25]]])
const trowelHand = ({ at, slot, place }) => path(at, [[0, [place - 8, -46]], [1.5, [slot - 14, -46]], [3.4, [slot - 1, -46]], [4.4, [slot - 12, -50]], [6, [slot - 12, -54]], [6.5, [slot - 9, -48]], [7, [slot - 10, -56]], [7.5, [slot - 9, -48]], [8.4, [slot - 10, -54]], [10, [slot - 8, -46]], [12, [slot - 8, -46]]])
// Pintura do muro: três faixas por volta, cada uma em 1,5 segundo, com o rolo subindo e descendo.
const STRIPES = [7, 28, 49], STRIPE = 21.4
function rolling(step) {
  const cycle = step % (TURN * STRIPES.length), index = Math.floor(cycle / TURN), at = cycle % TURN, stripe = STRIPES[index], before = STRIPES[(index + STRIPES.length - 1) % STRIPES.length]
  return { index, at, stripe, foot: [stripe - 15 + (before - stripe) * (1 - smooth(at / 1.8)), 18], hand: [stripe + (before - stripe) * (1 - smooth(at / 1.5)), -5 - sweep(at) * 14.7], top: at < 3 ? -13 - sweep(at) * 14.7 : -64 }
}
const IDLE = { work: 0, clock: 0, on: false, away: false }
const panelLight = (p, x, y, w, clock, gap) => <rect x={x} y={y + Math.floor(clock % 3) * gap} width={w} height={2} fill="#fff" />
export const workScripts = {
  // Torno: em pé ao lado do carro, a mão esquerda gira o volante e a direita firma a alavanca; a placa gira e o bedame corre pela peça.
  lathe: { foot: [26, 20], hands: (w) => [...around(6, -24, 5, w), 40, -29], part: (p, { work, clock, on, away }) => <g>
    {spokes(-27, -46, 9, clock, p.dark)}
    <rect x={2 + sweep(work) * 3} y={-43} width={4} height={8} fill={p.dark} />
    {on && !away && chips(5 + sweep(work) * 3, -45, clock)}
    {spokes(6, -24, 5, work, p.accent)}
  </g> },
  // Plaina: o cabeçote vai e volta sobre a peça; a mão direita avança a mesa pelo volante.
  planer: { foot: [26, 20], hands: (w) => [14, -30, ...around(40, -26, 5, w)], part: (p, { work, clock, on }) => { const shift = on ? (sweep(clock) - 1.5) * 9 : 0; return <g>
    <Box x={-14 + shift} y={-60} w={28} h={24} d={20} fill={p.metal} />
    <rect x={-3 + shift} y={-50} width={6} height={10} fill={p.dark} />
    <rect x={-16} y={-54} width={32} height={6} fill={p.light} stroke={p.dark} strokeWidth={0.6} />
    {on && chips(shift + 3, -52, clock)}
    {spokes(40, -26, 6, work, p.accent)}
  </g> } },
  // Serra: o arco desce devagar e corta; as mãos seguram a barra sobre a mesa.
  saw: { foot: [-22, 20], hands: (w) => [-32, -29, -14 + sweep(w) * 0.5, -29], part: (p, { clock, on }) => <g>
    <rect x={-48} y={-31} width={62} height={5} fill={p.light} stroke={p.dark} strokeWidth={0.7} />
    <g transform={`rotate(${sweep(clock, 18) * 1.3} -40 -30)`}><polygon points="-40,-34 32,-62 40,-52 -32,-24" fill={p.accent} stroke={p.dark} strokeWidth={1.4} /><rect x={-22 + (on ? (clock * 4) % 4 : 0)} y={-40} width={40} height={8} fill={p.metal} transform="rotate(-21 0 -36)" /></g>
    {on && chips(8, -30, clock)}
  </g> },
  // Torno CNC: a direita digita no painel, a esquerda apoia na máquina; dentro da janela, a placa gira e a ferramenta corta.
  cnc: { foot: [46, 6], hands: (w) => [30, -18, ...keyboard(w, 62, -46)], part: (p, { clock, on }) => <g>
    {spokes(-34, -42, 8, clock * 1.5, p.dark)}
    <rect x={-25} y={-44} width={26} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} />
    <rect x={-22 + sweep(clock, 9) * 4} y={-38} width={4} height={8} fill={p.dark} />
    {on && chips(-20 + sweep(clock, 9) * 4, -41, clock)}
    <rect x={59} y={-66} width={12} height={12} fill={p.glass} />
    {on && panelLight(p, 60, -65, 10, clock, 3)}
  </g> },
  // Centro de usinagem: painel na mão direita; dentro das portas, o cabeçote desce e passa sobre a peça.
  center: { foot: [48, 2], hands: (w) => [34, -18, ...keyboard(w, 64, -58)], part: (p, { clock, on }) => { const x = on ? -30 + sweep(clock, 12) * 15 : -14, down = on ? Math.abs(Math.sin(clock * Math.PI / 6)) * 2 : 0; return <g>
    <rect x={-52} y={-34} width={84} height={8} fill={p.metal} /><rect x={-26} y={-40} width={36} height={6} fill={p.light} stroke={p.dark} strokeWidth={0.5} />
    <rect x={x} y={-76 + down} width={14} height={24} fill={p.dark} /><rect x={x + 5} y={-52 + down} width={4} height={10} fill={p.metal} stroke={p.dark} strokeWidth={0.5} />
    {on && x > -26 && x < 6 && chips(x + 7, -41, clock)}
    <rect x={61} y={-78} width={12} height={14} fill={p.glass} />
    {on && panelLight(p, 62, -77, 10, clock, 4)}
  </g> } },
  // Eletroerosão: o mesmo painel do Torno CNC; o cabeçote desce devagar com o eletrodo de cobre dentro do fluido, que solta
  // faíscas azuladas e bolhas.
  edm: { foot: [46, 6], hands: (w) => [30, -18, ...keyboard(w, 62, -46)], part: (p, { clock, on }) => { const down = on ? sweep(clock, 16) * 2.5 : 0, flash = 0.35 + 0.65 * Math.abs(Math.sin(clock * 7.3)); return <g>
    <rect x={-27} y={-82 + down} width={14} height={14} fill={p.dark} />
    <rect x={-22} y={-68 + down} width={4} height={18} fill={on ? '#c87533' : p.metal} stroke={p.dark} strokeWidth={0.5} />
    {on && <g stroke="#d8f1ff" strokeWidth={1.2} opacity={flash}>{[0, 1, 2, 3].map((index) => { const angle = clock * 3 + index * 1.6; return <line key={index} x1={-20} y1={-49 + down} x2={-20 + Math.cos(angle) * 5} y2={-49 + down + Math.abs(Math.sin(angle)) * 4} /> })}<circle cx={-20} cy={-49 + down} r={1.8} fill="#ffffff" stroke="none" /></g>}
    {on && [0, 1].map((index) => { const rise = (clock * 0.9 + index * 0.5) % 1; return <circle key={index} cx={-12 + index * 9} cy={-32 - rise * 16} r={1.3} fill="none" stroke="#ffffff" strokeWidth={0.6} opacity={1 - rise} /> })}
    <rect x={59} y={-66} width={12} height={12} fill={p.glass} />
    {on && panelLight(p, 60, -65, 10, clock, 3)}
  </g> } },
  // Fresadora: a esquerda gira o volante da mesa, a direita o volante da frente; a fresa gira e a peça corre sob ela.
  mill: { foot: [-22, 14], hands: (w) => [...around(-52, -34, 6, w), ...around(0, -20, 4, 5 - w)], part: (p, { work, clock, on, away }) => <g>
    {spokes(0, -46, 5, clock * 1.5, p.metal)}
    <rect x={-14 + (on ? sweep(work) - 1.5 : 0) * 4} y={-43} width={28} height={6} fill={p.light} stroke={p.dark} strokeWidth={0.6} />
    {on && !away && chips(2, -44, clock)}
    {spokes(-52, -34, 6, work, p.accent)}{spokes(52, -34, 6, work, p.accent)}{spokes(0, -20, 5, 5 - work, p.accent)}
  </g> },
  // Bancada: as duas mãos na lima, que vai e volta sobre a peça presa na morsa.
  bench: { foot: [-30, 8], hands: (w) => { const x = (sweep(w) - 1.5) * 7; return [x - 12, -40, x + 18, -42] }, part: (p, { on, bounce = 0 }) => on ? <rect x={-7} y={-46 - bounce} width={16} height={5} fill={p.light} stroke={p.dark} strokeWidth={0.5} /> : null,
    tool: (p, w) => { const x = (sweep(w) - 1.5) * 7; return <g><File x={x - 12} y={-45} />{w % TURN > 1 && w % TURN < 3 && chips(x + 10, -46, w)}</g> }, rest: () => <File x={24} y={-47} /> },
  // ---------- Caldeiraria ----------
  // Bancada: a esquerda firma a chapa na morsa, a direita desce o martelo sobre ela; na batida, a fagulha.
  hammer: { foot: [-30, 8], hands: (w) => [-14, -42, ...strike(w).hand], part: (p, { bounce = 0 }) => <rect x={-10} y={-45 - bounce} width={24} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} />,
    tool: (p, w) => { const { hand: [x, y], angle, hit } = strike(w); return <g><Hammer x={x} y={y} angle={angle} />{hit && <Spark x={10} y={-46} seed={1.2 + w} />}</g> }, rest: () => <Hammer x={24} y={-47} angle={8} /> },
  // Bancada de trás (a planta a opera pelo outro lado): as duas mãos na lima, sobre a peça.
  benchBack: { behind: true, foot: [2, -24], hands: (w) => { const x = (sweep(w) - 1.5) * 7; return [x - 14, -42, x + 14, -44] }, part: (p, { on, bounce = 0 }) => on ? <rect x={-7} y={-46 - bounce} width={16} height={5} fill={p.light} stroke={p.dark} strokeWidth={0.5} /> : null,
    tool: (p, w) => { const x = (sweep(w) - 1.5) * 7; return <g><File x={x - 14} y={-46} />{w % TURN > 1 && w % TURN < 3 && chips(x + 6, -46, w)}</g> }, rest: () => <File x={24} y={-47} /> },
  // Solda: máscara abaixada; a esquerda segura a peça, a direita corre a tocha pela emenda, com o arco aceso.
  weld: { foot: [-30, 8], beat: 12, shield: true, hands: (w) => [-14, -42, 2 + sweep(w, 12) * 4, -50], part: (p, { work, on, away, heat = 0 }) => <g><rect x={-10} y={-45} width={32} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} />{on && <path d={`M5 -45.4H${away ? 17 : 5 + sweep(work, 12) * 4}`} stroke={away ? `rgb(255,${Math.round(120 + 60 * heat)},40)` : '#ff9a2e'} strokeWidth={2} opacity={away ? heat : 1} />}</g>,
    tool: (p, w) => { const x = 2 + sweep(w, 12) * 4; return <g><Torch x={x} y={-50} /><circle cx={x + 3} cy={-44} r={4 + (Math.floor(w * 3) % 2) * 2} fill="#fff4c2" opacity={0.8} /><Spark x={x + 3} y={-44} seed={w * 1.7} /></g> }, rest: () => <Torch x={30} y={-49} /> },
  // Furadeira: a mão no braço desce o mandril, a outra firma a peça na mesa.
  drill: { foot: [46, 8], hands: (w) => [33 + sweep(w) * 0.7, -68 + sweep(w) * 3, 20, -40], part: (p, { work, clock, on, away }) => { const down = sweep(work) * 3; return <g>
    <rect x={-2} y={-70} width={4} height={13 + down} fill={p.dark} />{on && <rect x={-2 + (clock * 2) % 3} y={-66 + down} width={1.2} height={9} fill={p.metal} />}<path d={`M18 -74L33 ${-68 + down}`} stroke={p.accent} strokeWidth={3} />
    <rect x={-10} y={-44} width={22} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} />{on && !away && down > 5 && chips(0, -46, clock)}
  </g> } },
  // Poli corte: a mão puxa o cabo e o disco desce sobre a barra; quando encosta, sai fagulha.
  cutoff: { foot: [50, 8], hands: (w) => [30 - sweep(w), -56 + sweep(w) * 4.2, 26, -14], part: (p, { work, clock, on, away }) => { const down = sweep(work) * 3.4; return <g>
    <rect x={-44} y={-22} width={62} height={5} fill={p.light} stroke={p.dark} strokeWidth={0.6} />
    <g transform={`rotate(${-down} -30 -12)`}><path d="M-30 -12L-4 -46" stroke={p.body} strokeWidth={6} /><circle cx={-4} cy={-46} r={24} fill={p.accent} stroke={p.dark} strokeWidth={2} />{spokes(-4, -46, 20, clock * 1.6, p.dark)}<circle cx={-4} cy={-46} r={5} fill={p.dark} /><path d="M-4 -46L30 -56" stroke={p.body} strokeWidth={4} /></g>
    {on && !away && down > 5 && <Spark x={-6} y={-22} seed={clock * 2.1} />}
  </g> } },
  // Viradoura: as duas mãos empurram o tubo para dentro dos rolos, que giram.
  bender: { foot: [-68, 8], hands: (w) => [-52 + sweep(w) * 3, -40, -36 + sweep(w) * 3, -40], part: (p, { work }) => <g>
    <path d={`M${-60 + sweep(work) * 3} -40H-10`} stroke={p.dark} strokeWidth={4} /><path d="M-10 -40Q0 -40 8 -30" fill="none" stroke={p.dark} strokeWidth={4} />
    {spokes(0, -58, 10, work, p.dark)}{spokes(-20, -44, 6, -work, p.dark)}
  </g> },
  // Dobradeira: as mãos seguram a chapa, a lâmina desce e a ponta da chapa sobe com a dobra.
  brake: { foot: [-84, 8], hands: (w) => [-66, -24 - sweep(w) * 2.4, -52, -22 - sweep(w) * 1.8], part: (p, { work }) => { const down = sweep(work) * 2.4, fold = sweep(work) * 3.5; return <g>
    <Box x={-54} y={-48 + down} w={108} h={18} d={18} fill={p.dark} /><polygon points={`-48,${-30 + down} 48,${-30 + down} 44,${-22 + down} -44,${-22 + down}`} fill={p.metal} />
    <g transform={`rotate(${fold} -30 -19)`}><rect x={-74} y={-21} width={84} height={3} fill={p.light} stroke={p.dark} strokeWidth={0.5} /></g>
  </g> } },
  // Mesa de corte a maçarico: por trás da mesa, as mãos conduzem o carro pelo pórtico; a chama corta a chapa.
  torch: { behind: true, foot: [0, -44], beat: 12, hands: (w) => { const x = -6 + (sweep(w, 12) - 1.5) * 12; return [x - 8, -64, x + 12, -64] }, part: (p, { work, clock, on, away }) => { const x = -6 + (on ? (sweep(work, 12) - 1.5) * 12 : 0); return <g>
    {on && <path d={`M-40 -38H${x + 2}`} stroke="#3a4654" strokeWidth={1.2} />}
    <Box x={x - 6} y={-54} w={14} h={18} d={6} fill={p.body} />
    {on && !away && <g><path d={`M${x + 1} -36l-2 5h4z`} fill="#7fc4ee" /><Spark x={x + 1} y={-32} seed={clock * 1.3} /></g>}
  </g> } },
  // Prensa: pelo vão da prensa, as mãos firmam a peça e o cilindro desce o prato sobre ela.
  press: { behind: true, aside: [-70, 2], foot: [-15, -14], hands: () => [-16, -28, 16, -28], part: (p, { work }) => { const down = sweep(work) * 3.4; return <g>
    <rect x={-5} y={-72} width={10} height={26 + down} fill={p.metal} /><Box x={-16} y={-46 + down} w={32} h={7} d={12} fill={p.dark} />
    <rect x={-12} y={-30} width={24} height={8} fill={p.light} stroke={p.dark} strokeWidth={0.5} />
  </g> } },
  // Têmpera: com a tenaz, as duas mãos levam a peça para dentro do forno, com o fogo aceso.
  quench: { foot: [-62, 10], hands: (w) => { const x = sweep(w) * 2; return [-52 + x, -36, -40 + x, -36] }, part: (p, { clock, on }) => on ? <g><rect x={-22} y={-46} width={44} height={22} fill="#ff8a1e" opacity={0.7 + 0.2 * Math.sin(clock * 2.4)} />{[-14, -2, 10].map((x, index) => { const high = 7 + 4 * Math.sin(clock * 2.1 + index * 2); return <path key={x} d={`M${x - 5} -24q1 ${-high} 5 ${-high - 4}q4 ${high * 0.6} 5 ${high + 4}z`} fill="#ffd27a" opacity={0.85} /> })}</g> : null,
    tool: (p, w) => { const x = sweep(w) * 2; return <g><path d={`M${-52 + x} -36H${-12 + x}`} stroke="#39424e" strokeWidth={2.4} /><rect x={-12 + x} y={-39} width={13} height={6} fill="#ffd27a" stroke="#c8551a" strokeWidth={0.7} /></g> }, rest: (p) => workScripts.quench.tool(p, 0) },
  // Lixadeira: as duas mãos encostam a peça no disco, que gira e solta fagulha no ponto de contato.
  grinder: { foot: [-46, 10], hands: (w) => { const x = sweep(w) * 0.5; return [-44 + x, -45, -33 + x, -45] }, part: (p, { clock }) => <g>{spokes(-26, -54, 10, clock * 1.6, p.dark)}{spokes(26, -54, 10, clock * 1.6, p.dark)}</g>,
    tool: (p, w) => { const x = sweep(w) * 0.5; return <g><rect x={-46 + x} y={-47} width={15} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} /><Spark x={-31 + x} y={-44} seed={w * 1.9} /></g> }, rest: (p) => <rect x={-6} y={-70} width={15} height={4} fill={p.light} stroke={p.dark} strokeWidth={0.5} /> },
  // ---------- Pintura ----------
  // Pintura: de máscara, a mão direita passa a pistola em volta da peça e a tinta vai cobrindo; a esquerda segura a mangueira.
  spray: { foot: [-38, -4], beat: 12, cap: '#e4e8ec', mask: true, hands: (w) => [-50, -32, -22, -60 + sweep(w) * 7], part: (p, { work, on }) => { const turn = Math.min(359, 10 + (work % 12) * 32), angle = turn * Math.PI / 180; return on ? <path d={`M1 -62A12 12 0 ${turn > 180 ? 1 : 0} 1 ${1 + 12 * Math.sin(angle)} ${-50 - 12 * Math.cos(angle)}`} fill="none" stroke="#f28c1e" strokeWidth={4} /> : null },
    tool: (p, w) => { const y = -60 + sweep(w) * 7, f = w % TURN; return <g><path d="M-50 -32Q-52 -10 -40 -8" fill="none" stroke="#39424e" strokeWidth={1.6} /><rect x={-24} y={y - 4} width={13} height={4.5} fill="#39424e" /><rect x={-21} y={y} width={3} height={7} fill="#2f6fb0" /><polygon points={`-11,${y - 2} 12,${-62 + f} 12,${-38 - f}`} fill="#f28c1e" opacity={0.3} />{[0, 1, 2, 3].map((index) => <circle key={index} cx={-6 + ((index * 5 + w * 9) % 18)} cy={y - 2 + ((index * 7 + w * 5) % 13) - 6} r={1} fill="#f28c1e" opacity={0.7} />)}</g> },
    rest: () => <g><path d="M-52 -2Q-60 -14 -46 -11" fill="none" stroke="#39424e" strokeWidth={1.6} /><rect x={-46} y={-13} width={13} height={4.5} fill="#39424e" /><rect x={-43} y={-9} width={3} height={7} fill="#2f6fb0" /></g> },
  // ---------- Serviços externos ----------
  // Muro: a esquerda espalha a massa com a colher, a direita pega o tijolo na pilha, leva até a fiada e assenta, e a colher
  // bate nele. Depois de dois tijolos, o trecho recomeça.
  bricks: { beat: LAY, helmet: true, foot: (w) => laying(w).foot, hands: (w) => [...trowelHand(laying(w)), ...brickHand(laying(w))], part: (p, { work, on }) => {
    if (!on) return null
    const { index, at, slot } = laying(work), gone = 1 - smooth(at / 2)
    return <g>{index === 1 && <Brick x={SLOTS[0]} y={-40} p={p} />}{index === 0 && work > LAY && gone > 0 && <g opacity={gone}>{SLOTS.map((x) => <Brick key={x} x={x} y={-40} p={p} />)}</g>}{at > 1 && <path d={`M${slot - 9} -40.8h${18 * clamp01((at - 1) / 2.4)}`} stroke={p.mortar} strokeWidth={2.6} />}</g>
  }, tool: (p, w) => { const now = laying(w), [tx, ty] = trowelHand(now), [bx, by] = brickHand(now); return <g>
    {now.at < 8 ? <Brick x={bx - 4} y={by + 9} p={p} /> : <><Brick x={now.slot} y={-40} p={p} />{now.at > 11 && <Brick x={66} y={-16} p={p} />}</>}
    <Trowel x={tx} y={ty} p={p} />
  </g> }, rest: (p, w) => <g><Brick x={66} y={-16} p={p} /><Trowel x={laying(w).place - 10} y={-48} p={p} /></g> },
  // Solda na estrutura: de máscara, a direita corre a tocha pela travessa com o arco aceso e a esquerda firma a peça. A máquina
  // de solda, ao lado, balança com o chute (`jolt`) e tem a luz de ligada (`fault`: vermelha).
  weldOut: { foot: [-22, 18], beat: 12, shield: true, hands: (w) => [-38, -36, 2 + sweep(w, 12) * 5, -41], part: (p, { on, jolt = 0, fault = false }) => <g transform={`rotate(${jolt} 76 0)`}>
    <Box x={54} y={0} w={22} h={20} d={12} fill={p.accent} /><circle cx={60.5} cy={-13.5} r={3} fill={p.dark} /><circle cx={69.5} cy={-13.5} r={3} fill={p.dark} /><path d="M58 -5h9" stroke={p.dark} strokeWidth={1.4} />{on && <circle cx={72} cy={-5} r={2} fill={fault ? '#e02424' : '#22c55e'} />}
  </g>, tool: (p, w, dim = 1) => { const x = 2 + sweep(w, 12) * 5; return <g>
    <path d={`M${x} -41Q40 -8 58 -8`} fill="none" stroke="#2b3440" strokeWidth={1.6} /><Torch x={x} y={-41} />
    {dim > 0 && <><path d={`M0 -31H${x + 3}`} stroke="#ffb020" strokeWidth={1.4} opacity={0.75} /><circle cx={x + 3} cy={-34} r={(4 + (Math.floor(w * 3) % 2) * 2) * dim} fill="#fff4c2" opacity={0.85} /><Spark x={x + 3} y={-34} seed={w * 1.7} size={dim} /></>}
  </g> }, rest: (p) => workScripts.weldOut.tool(p, 0, 0) },
  // Pintura do muro: a direita sobe e desce o rolo, faixa por faixa, cobrindo o tijolo; a esquerda fica na cintura.
  plaster: { helmet: true, foot: (w) => rolling(w).foot, hands: (w) => { const { foot: [x, y], hand } = rolling(w); return [x - 14, y - 27, ...hand] }, part: (p, { work, on }) => {
    if (!on) return null
    const { index, at, stripe, top } = rolling(work), dry = index === 0 && work > TURN ? 1 - smooth(at / 2.4) : 0
    return <g fill="#efe9dd">
      {dry > 0 && <rect x={-4} y={-64} width={64} height={64} opacity={dry} />}
      {index > 0 && <rect x={-4} y={-64} width={index * STRIPE} height={64} />}
      <path d={`M${stripe - STRIPE / 2} 0V${top}q5 -2.4 ${STRIPE / 2} 0t${STRIPE / 2} 0V0z`} />
    </g>
  }, tool: (p, w) => { const [x, y] = rolling(w).hand; return <Roller x={x} y={y} p={p} /> }, rest: (p, w) => <Roller x={rolling(w).hand[0] + 12} y={1} angle={8} p={p} /> },
}
export const beatOf = (script) => (workScripts[script].beat || TURN) * 250
export const footOf = (script, work = 0) => { const { foot } = workScripts[script]; return typeof foot === 'function' ? foot(work) : foot }
// `state`: o que a parte da máquina mostra agora; sem ele, a máquina parada.
export const MachinePart = ({ script, palette, state = IDLE }) => workScripts[script].part(palette, state)

// O funcionário de "Fora da planta agora": de frente, com o capacete laranja e o uniforme azul da GMAC.
export const HelmetWorker = () => <svg className="factory-helmet-worker" viewBox="0 0 44 48" aria-hidden="true">
  <path d="M4 48V40Q4 32 13 31H31Q40 32 40 40V48Z" fill="#0c4c91" /><path d="M17 31L22 37L27 31Z" fill="#083a70" />
  <path d="M10 33V48M34 33V48" stroke="#f5821f" strokeWidth="3" /><path d="M4 43H40" stroke="#f5821f" strokeWidth="2.4" />
  <path d="M18 26H26V32Q22 35 18 32Z" fill="#b97f55" /><path d="M13.5 17V21Q13.5 29.5 22 29.5Q30.5 29.5 30.5 21V17Z" fill="#d29a6e" />
  <circle cx="18.6" cy="21" r="1.2" fill="#2b211c" /><circle cx="25.4" cy="21" r="1.2" fill="#2b211c" /><path d="M19 25.2Q22 27.2 25 25.2" fill="none" stroke="#8a5635" strokeWidth="1.1" strokeLinecap="round" />
  <path d="M11.5 17V15Q11.5 4 22 4Q32.5 4 32.5 15V17Z" fill="#f5821f" /><path d="M19.4 4.3H24.6V13H19.4Z" fill="#0c4c91" /><path d="M13.6 13Q14 7.4 17.6 5.8" fill="none" stroke="#ffb673" strokeWidth="1.5" strokeLinecap="round" />
  <rect x="8.5" y="15.4" width="27" height="3.2" rx="1.6" fill="#d96a0c" />
</svg>
