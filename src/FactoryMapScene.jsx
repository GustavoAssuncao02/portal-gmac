import { memo } from 'react'
import { HEIGHT, PILLAR, WALL } from './factoryMapData.js'
import { MachineArt, MachinePart, paletteFor } from './FactoryMapArt.jsx'

// O cenário do mapa da fábrica: piso de concreto, parede do fundo com as luminárias, colunas entre os setores e as sombras.
// Fica em uma camada própria, desenhada uma só vez, atrás dos postos: as animações não precisam redesenhar luz nem sombra.
// A divisão entre a pintura e os serviços externos, que têm outro piso: é o trabalho feito fora da fábrica.
const DIVIDER_Y = 328
const FLOOR_TOP = 78, FLOOR_HEIGHT = HEIGHT - 92, WALL_HEIGHT = HEIGHT - 166
// As medidas do cenário para a largura da planta.
function sceneOf({ width, column, sectorStart, sectorLayout }) {
  const [left, middle, right] = sectorStart, side = width - WALL - right
  const middleOf = (sector) => sectorLayout[sector].xs.reduce((sum, x) => sum + x, 0) / sectorLayout[sector].xs.length
  return {
    LEFT: left, MIDDLE: middle, RIGHT: right, SIDE: side, INSIDE: width - 2 * WALL, PILLARS: [middle - PILLAR, right - PILLAR],
    LAMPS: [left, middle, right].flatMap((x, index) => (index < 2 ? [0.9, 2.1] : [0.5, 1.5]).map((place) => x + place * column)),
    SIGNS: [['SETOR USINAGEM', middleOf('Usinagem')], ['SETOR CALDEIRARIA', middleOf('Caldeiraria')], ['SETOR PINTURA', middleOf('Pintura')], ['SERVIÇOS EXTERNOS', middleOf('Serviços externos'), DIVIDER_Y - 18]],
    // A área de cada setor: nenhuma sombra atravessa as paredes.
    SECTORS: [['Usinagem', left, 3 * column], ['Caldeiraria', middle, 3 * column], ['Pintura', right, side], ['Serviços externos', right, side, DIVIDER_Y]].map(([name, x, sectorWidth, top = FLOOR_TOP]) => ({ name, id: `factory-sector-${name.split(' ')[0]}`, x, width: sectorWidth, top, height: HEIGHT - 14 - top })),
  }
}

// Largura de cada desenho e a marcação no piso, conforme o lado de operação na planta.
const artWidth = { lathe: 150, planer: 120, saw: 106, cnc: 160, center: 166, mill: 124, bench: 138, drill: 66, cutoff: 96, bender: 96, brake: 140, torch: 176, press: 110, grinder: 110, furnace: 130, wall: 156, gate: 150, plasterWall: 156 }
export function floorMark({ art, side }) {
  const width = artWidth[art] || 146, x = -width / 2 - 8, full = width + 16
  if (side === 'bottom') return { x, y: -12, width: full, height: 44 }
  if (side === 'top') return { x, y: -44, width: full, height: 58 }
  if (side === 'right') return { x, y: -18, width: full + 66, height: 32 }
  return { x: x - 70, y: -18, width: full + 70, height: 32 }
}

const palette = paletteFor(false)

function SectorShadows({ name, id, posts }) {
  const inside = posts.filter((post) => post.sector === name)
  return <g clipPath={`url(#${id})`}>
    {inside.map((post) => <ellipse key={post.key} cx={post.x + 6} cy={post.y + 6} rx={(post.art === 'booth' ? 120 : floorMark(post).width) * 0.42 * (post.scale || 1)} ry={18} fill="#0a1423" opacity={0.42} filter="url(#factory-contact)" />)}
    <g filter="url(#factory-cast)">{inside.map((post) => <g key={post.key} transform={`translate(${post.x} ${post.y}) scale(${post.scale || 1})`}><MachineArt type={post.art} palette={palette} /><MachinePart script={post.script} palette={palette} /></g>)}</g>
  </g>
}

export default memo(function FactoryScene({ plan }) {
  const WIDTH = plan.width, COLUMN = plan.column, posts = [...plan.machinePosts, ...plan.paintBooths, ...plan.externalPosts]
  const { LEFT, MIDDLE, RIGHT, SIDE, INSIDE, PILLARS, LAMPS, SIGNS, SECTORS } = sceneOf(plan)
  const pools = LAMPS.flatMap((x) => [260, 640].map((y) => <ellipse key={`${x}-${y}`} cx={x} cy={y} rx={260 + y * 0.12} ry={130 + y * 0.12} fill="url(#factory-pool)" />))
  return <svg className="factory-map-scene" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
    <defs>
      <radialGradient id="factory-pool"><stop offset="0" stopColor="#fff" stopOpacity=".36" /><stop offset=".55" stopColor="#fff" stopOpacity=".095" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      <linearGradient id="factory-wall" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#979da4" /><stop offset=".72" stopColor="#c0c4c9" /><stop offset="1" stopColor="#adb1b7" /></linearGradient>
      <linearGradient id="factory-ground" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#a3a29e" /><stop offset=".3" stopColor="#bdbbb7" /><stop offset="1" stopColor="#d0cec9" /></linearGradient>
      <linearGradient id="factory-wall-shadow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#0a1423" stopOpacity=".38" /><stop offset="1" stopColor="#0a1423" stopOpacity="0" /></linearGradient>
      <linearGradient id="factory-column-shadow" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#0a1423" stopOpacity=".32" /><stop offset="1" stopColor="#0a1423" stopOpacity="0" /></linearGradient>
      <linearGradient id="factory-column" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#8d9299" /><stop offset=".4" stopColor="#6c7178" /><stop offset="1" stopColor="#43474d" /></linearGradient>
      <filter id="factory-contact" x="-40%" y="-80%" width="180%" height="260%"><feGaussianBlur stdDeviation="9" /></filter>
      <filter id="factory-lamp" x="-60%" y="-200%" width="220%" height="500%"><feGaussianBlur stdDeviation="7" /></filter>
      <filter id="factory-cast" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur in="SourceAlpha" stdDeviation="5" /><feOffset dx="5" dy="9" /><feComponentTransfer><feFuncA type="linear" slope=".34" /></feComponentTransfer></filter>
      <filter id="factory-mottle" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".012 .018" numOctaves="3" seed="7" /><feColorMatrix values="0 0 0 0 .25  0 0 0 0 .24  0 0 0 0 .22  .8 .8 0 0 -.55" /></filter>
      <filter id="factory-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="2" seed="3" /><feColorMatrix values="0 0 0 0 .2  0 0 0 0 .2  0 0 0 0 .19  .9 .9 0 0 -.72" /></filter>
      <clipPath id="factory-floor"><rect x={14} y={FLOOR_TOP} width={INSIDE} height={FLOOR_HEIGHT} /></clipPath>
      {SECTORS.map(({ id, x, width, top, height }) => <clipPath key={id} id={id}><rect x={x} y={top} width={width} height={height} /></clipPath>)}
      <pattern id="factory-pavers" width="64" height="36" patternUnits="userSpaceOnUse" patternTransform={`translate(${RIGHT} ${DIVIDER_Y})`}><path d="M0 0H64M0 18H64M0 0V18M32 18V36" fill="none" stroke="#6d5f4a" strokeOpacity=".3" strokeWidth="1.6" /></pattern>
    </defs>
    {/* Piso: o concreto, as juntas de dilatação e as poças de luz das luminárias. */}
    <rect x={14} y={FLOOR_TOP} width={INSIDE} height={FLOOR_HEIGHT} fill="url(#factory-ground)" />
    <g clipPath="url(#factory-floor)">
      <rect x={14} y={FLOOR_TOP} width={INSIDE} height={FLOOR_HEIGHT} filter="url(#factory-mottle)" opacity={0.26} />
      <rect x={14} y={FLOOR_TOP} width={INSIDE} height={FLOOR_HEIGHT} filter="url(#factory-grain)" opacity={0.3} />
      <path d={[320, 556, 792].map((y) => `M14 ${y}H${PILLARS[1]}`).join('') + [LEFT, MIDDLE].flatMap((x) => [1, 2].map((column) => `M${x + column * COLUMN} 78V${HEIGHT}`)).join('')} stroke="#5f5d59" strokeOpacity={0.2} strokeWidth={2} />
      <rect x={RIGHT} y={DIVIDER_Y} width={SIDE} height={HEIGHT - DIVIDER_Y} fill="#b79f74" opacity={0.4} /><rect x={RIGHT} y={DIVIDER_Y} width={SIDE} height={HEIGHT - DIVIDER_Y} fill="url(#factory-pavers)" />
      {pools}
    </g>
    {/* Parede do fundo, com rodapé e a sombra dela no chão, e as luminárias. */}
    <rect x={14} y={14} width={INSIDE} height={64} fill="url(#factory-wall)" />
    <rect x={14} y={72} width={INSIDE} height={6} fill="#4d5259" />
    <rect x={14} y={FLOOR_TOP} width={INSIDE} height={30} fill="url(#factory-wall-shadow)" />
    {LAMPS.map((x) => <g key={x}><rect x={x - 62} y={14} width={124} height={9} fill="#fff" filter="url(#factory-lamp)" /><rect x={x - 56} y={14} width={112} height={6} fill="#fffef4" /></g>)}
    {/* Colunas entre os setores (abertas embaixo, como na planta), com um lado iluminado e a sombra no piso. */}
    {PILLARS.map((x) => <rect key={x} x={x + PILLAR} y={FLOOR_TOP} width={56} height={WALL_HEIGHT - 64} fill="url(#factory-column-shadow)" />)}
    {PILLARS.map((x) => <rect key={x} x={x} y={14} width={PILLAR} height={WALL_HEIGHT} fill="url(#factory-column)" />)}
    {PILLARS.map((x) => <polygon key={x} points={`${x},${WALL_HEIGHT + 14} ${x + 24},${WALL_HEIGHT + 14} ${x + 40},${WALL_HEIGHT + 28} ${x + 16},${WALL_HEIGHT + 28}`} fill="#3a3e44" />)}
    <path d={`M14 ${HEIGHT - 34}H${WIDTH - 14}`} stroke="#54585e" strokeWidth={4} />
    <rect x={14} y={14} width={WIDTH - 28} height={HEIGHT - 28} fill="none" stroke="#54585e" strokeWidth={7} />
    <path d={`M${RIGHT} ${DIVIDER_Y}H${WIDTH - WALL}`} stroke="#54585e" strokeWidth={4} />
    {SIGNS.map(([name, x, y = 26]) => <g className="factory-sign" key={name}><rect x={x - 104} y={y} width={208} height={36} rx={5} /><text x={x} y={y + 24} textAnchor="middle">{name}</text></g>)}
    {SECTORS.map(({ name, id }) => <SectorShadows key={id} name={name} id={id} posts={posts} />)}
  </svg>
})
