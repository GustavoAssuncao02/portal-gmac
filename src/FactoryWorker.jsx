import { memo, useEffect, useState, useSyncExternalStore } from 'react'
import { Bucket, File, Hammer, MachineArt, MachinePart, Roller, Spark, Trowel, beatOf, clamp01, footOf, path, smooth, workScripts } from './FactoryMapArt.jsx'
import { ASIDE_SECONDS, EVENTS, REACTIONS, clockNow, createDirector, followClock, registerDirector } from './factoryMotion.js'

// O funcionário do mapa da fábrica: o corpo, o trabalho e os eventos sorteados (limpar o suor, beber água…). Há um desenho só
// por pessoa, e a cada quadro do relógio (factoryMotion.js) ele é refeito na posição do momento.
const uniform = { shirt: '#1b3f7a', far: '#15315f', stripe: '#f28c1e', pants: '#17263c', farPants: '#101b2c', skin: '#c98d62', farSkin: '#ad7751', hair: '#2b211c', boot: '#101820', glove: '#d9dee4' }

// ---------- O corpo ----------
// Medidas a partir dos pés (0, 0): quadril em -24, ombros em -47 e cabeça em -60. Em `pose`:
// - `view`: de costas ("back"), de frente ("front") ou de perfil ("right", "left"); `look`: só a cabeça, se for diferente;
// - `x` e `y`: quanto saiu do lugar; `lift`: altura do pulo; `rot`: giro do corpo; `lean`: tronco inclinado; `drop`: agachado;
// - `hands`: [esquerda, direita]; `feet`: [esquerdo, direito]; de perfil, [o de lá, o de cá], com a frente para a direita;
// - `tilt`, `eyes` ("angry": com a sobrancelha de bravo; "down" e "up": para onde olha), `mouth`, `visor` (máscara de solda levantada, 0 a 1) e `unmask` (máscara de pintura abaixada, 0 a 1);
// - `hat`: o quanto o capacete subiu; `hatTilt`: o quanto está torto; `goggles`: os óculos de proteção no rosto (0 a 1).
const FEET = [[-7, 0], [7, 0]], SIDE_FEET = [[-3, 0], [3, 0]]
const isSide = (view) => view === 'right' || view === 'left'
function rotate([x, y], degrees, cx = 0, cy = -24) {
  const angle = degrees * Math.PI / 180, dx = x - cx, dy = y - cy
  return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)]
}
// Cotovelo entre o ombro e a mão: cai para baixo e para fora do corpo, sem passar na frente do rosto.
function elbow(sx, sy, hx, hy, side) {
  const dx = hx - sx, dy = hy - sy, length = Math.hypot(dx, dy) || 1, reach = Math.max(0, 19 - length / 2) * 0.9
  const way = dx - 0.6 * side * dy < 0 ? -1 : 1
  return [(sx + hx) / 2 - way * dy / length * reach, (sy + hy) / 2 + way * dx / length * reach]
}
function Arm({ from: [sx, sy], to: [hx, hy], side, far }) {
  const [ex, ey] = elbow(sx, sy, hx, hy, side)
  return <g><polyline points={`${sx},${sy} ${ex},${ey}`} fill="none" stroke={far ? uniform.far : uniform.shirt} strokeWidth={6.4} strokeLinecap="round" /><polyline points={`${ex},${ey} ${hx},${hy}`} fill="none" stroke={far ? uniform.farSkin : uniform.skin} strokeWidth={5} strokeLinecap="round" /><circle cx={hx} cy={hy} r={3.2} fill={uniform.glove} /></g>
}
// Perna com joelho: dobra para a frente de perfil e para fora de frente ou de costas.
function Leg({ hip: [hx, hy], foot: [fx, fy], side, far, toe }) {
  const dx = fx - hx, dy = fy - hy, length = Math.hypot(dx, dy) || 1, reach = Math.sqrt(Math.max(0, 12.05 ** 2 - (length / 2) ** 2))
  const kx = (hx + fx) / 2 + side * dy / length * reach, ky = (hy + fy) / 2 - side * dx / length * reach
  return <g><polyline points={`${hx},${hy} ${kx},${ky} ${fx},${fy}`} fill="none" stroke={far ? uniform.farPants : uniform.pants} strokeWidth={7.5} strokeLinecap="round" strokeLinejoin="round" /><path d={`M${fx - (toe ? 2.5 : 4)} ${fy + 2}h${toe ? 8.5 : 8}`} stroke={uniform.boot} strokeWidth={4.4} strokeLinecap="round" /></g>
}
function Face({ side, eyes = 'open', mouth = 'flat' }) {
  const at = side ? [[4.4, -60.6]] : [[-3.1, -58.8], [3.1, -58.8]], mx = side ? 5 : 0
  return <g>
    {side && <circle cx={8.3} cy={-58.6} r={1.7} fill={uniform.skin} />}
    {at.map(([x, high]) => [x, high + (eyes === 'down' ? 1.3 : eyes === 'up' ? -1.3 : 0)]).map(([x, y]) => eyes === 'closed' ? <path key={x} d={`M${x - 1.5} ${y}h3`} stroke={uniform.hair} strokeWidth={1.1} /> : <circle key={x} cx={x} cy={y} r={eyes === 'wide' ? 1.8 : 1.2} fill={uniform.hair} />)}
    {eyes === 'angry' && at.map(([x, y]) => { const inner = x < 0 || side ? 1 : -1; return <path key={x} d={`M${x - 2.2 * inner} ${y - 3.4}L${x + 2 * inner} ${y - 1.7}`} stroke={uniform.hair} strokeWidth={1.3} strokeLinecap="round" /> })}
    {mouth === 'open' ? <ellipse cx={mx} cy={-54.6} rx={2} ry={2.3} fill="#6d2319" /> : mouth === 'o' ? <circle cx={mx} cy={-54.8} r={1.3} fill="#6d2319" /> : <path d={`M${mx - 2} -55q2 ${mouth === 'smile' ? 2.4 : 0} 4 0`} fill="none" stroke="#7c4a2c" strokeWidth={1.1} strokeLinecap="round" />}
  </g>
}
function Head({ look, tilt = 0, eyes, mouth, visor = 0, unmask = 0, hat = 0, hatTilt = 0, goggles = 0, gear: { cap, mask, shield, helmet } }) {
  const side = isSide(look)
  return <g transform={tilt ? `rotate(${tilt} 0 -51)` : undefined}>
    <circle cx={0} cy={-60} r={8.2} fill={uniform.skin} />
    {side ? <path d="M6.2 -65.4A8.2 8.2 0 0 0 -7.6 -57L-4 -56.4L-2.4 -61.5L2 -62.6Z" fill={cap || uniform.hair} /> : <path d="M-8.2 -61a8.2 8.2 0 0 1 16.4 0z" fill={cap || uniform.hair} />}
    {look !== 'back' && (!shield || visor > 0.5) && <Face side={side} eyes={eyes} mouth={mouth} />}
    {goggles > 0 && look !== 'back' && <Goggles x={side ? 4 : 0} y={-59.4} side={side} opacity={goggles} />}
    {helmet && <g transform={hat || hatTilt ? `translate(0 ${-hat}) rotate(${hatTilt} 0 -62)` : undefined}><path d="M-9 -61a9 9.6 0 0 1 18 0z" fill="#f2b705" /><rect x={-10.5} y={-62} width={side ? 24 : 21} height={2.4} rx={1.2} fill="#d99f00" /></g>}
    {mask && <rect x={side ? 2.5 : -5} y={-59 + unmask * 8} width={side ? 7 : 10} height={5} rx={2} fill="#4b8a5a" />}
    {shield && <rect x={side ? -5 + visor * 2 : -9} y={-68 - visor * 7.5} width={side ? 15.5 : 18} height={15 - visor * 4} rx={4} fill="#2b3440" stroke={visor ? '#566374' : 'none'} strokeWidth={visor} />}
  </g>
}
const Goggles = ({ x, y, side, opacity = 1 }) => <g transform={`translate(${x} ${y})`} opacity={opacity}>{!side && <path d="M-8 0H8" stroke="#2f3a46" strokeWidth={1.2} />}{(side ? [0] : [-3.4, 3.4]).map((dx) => <rect key={dx} x={dx - 3} y={-2.6} width={6} height={5.2} rx={2} fill="#bfe6f7" fillOpacity={0.75} stroke="#2f3a46" strokeWidth={1} />)}</g>
const TORSO = { wide: 'M-9 -22L-11 -50Q0 -54 11 -50L9 -22Z', side: 'M-6.5 -22L-7.5 -49Q0 -53.5 7 -49L6.5 -22Z' }
// `part`: "body" (sem os braços), "arms" (só eles) ou tudo. Quem opera por trás da máquina fica atrás dela, com os braços na
// frente.
function Figure({ pose, gear, part = 'all' }) {
  const { view = 'back', look = view, x = 0, y = 0, lift = 0, rot = 0, lean = 0, drop = 0 } = pose
  const side = isSide(view), mirror = view === 'left' ? -1 : 1, body = part !== 'arms', arms = part !== 'body'
  const hands = pose.hands.map(([hx, hy]) => [hx * mirror, hy]), feet = pose.feet || (side ? SIDE_FEET : FEET), near = view === 'left' ? 0 : 1
  const shoulder = (from) => { const [sx, sy] = rotate(from, lean); return [sx, sy + drop] }
  return <g transform={`translate(${x} ${y})`}>
    {body && <ellipse cx={0} cy={3} rx={Math.max(9, 18 - lift * 0.2)} ry={Math.max(2.6, 5 - lift * 0.05)} fill="#000" opacity={0.16} />}
    <g transform={`translate(0 ${-lift})${rot ? ` rotate(${rot} 0 -32)` : ''}${mirror < 0 ? ' scale(-1 1)' : ''}`}>
      {side && arms && <Arm from={shoulder([-1, -46])} to={hands[1 - near]} side={1} far />}
      {body && (side ? <><Leg hip={[-1, -24 + drop]} foot={feet[0]} side={1} far toe /><Leg hip={[1, -24 + drop]} foot={feet[1]} side={1} toe /></> : feet.map((foot, index) => <Leg key={index} hip={[index ? 5 : -5, -24 + drop]} foot={foot} side={index ? 1 : -1} />))}
      {body && <g transform={`translate(0 ${drop}) rotate(${lean} 0 -24)`}>
        <path d={side ? TORSO.side : TORSO.wide} fill={uniform.shirt} /><path d={side ? 'M-7 -30H6.6' : 'M-9 -30H9'} stroke={uniform.stripe} strokeWidth={2.4} />
        {!side && <text x={0} y={-37} textAnchor="middle" className="factory-worker-mark">GMAC</text>}
        {view === 'front' && <path d="M-4 -51.4L0 -46.6L4 -51.4Z" fill={uniform.skin} />}
        {side && <path d="M0 -54V-50" stroke={uniform.skin} strokeWidth={7} />}
        <Head look={look} tilt={pose.tilt} eyes={pose.eyes} mouth={pose.mouth} visor={pose.visor} unmask={pose.unmask} hat={pose.hat} hatTilt={pose.hatTilt} goggles={pose.goggles} gear={gear} />
      </g>}
      {arms && (side ? <Arm from={shoulder([0, -46])} to={hands[near]} side={1} /> : hands.map((hand, index) => <Arm key={index} from={shoulder([index ? 10 : -10, -47])} to={hand} side={index ? 1 : -1} />))}
    </g>
  </g>
}

// ---------- Os eventos ----------
// Cada evento devolve a pose no quadro `k` (12 por segundo, em qualquer taxa de quadros). Posições a partir de onde a pessoa
// pisa; mão em branco fica onde estava no trabalho. `grip`: quanto as mãos já saíram do trabalho (0 a 1). `machine`: o que
// muda na máquina. `tool`: a ferramenta que ele leva (sem isso, ela fica largada no posto). `under`: o que fica entre o corpo e
// os braços; `extra`: o resto do desenho.
// Os três recebem os pés e as mãos já nas coordenadas da máquina.
const clamp = (number, low, high) => Math.min(high, Math.max(low, number))
const during = (k, start, full, end, gone) => smooth((k - start) / (full - start)) * (1 - smooth((k - end) / (gone - end)))
const between = (k, from, to) => k >= from && k < to
const value = (k, points) => path(k, points.map(([at, number]) => [at, [number]]))[0]
// Andando de perfil de um ponto a outro, com um passo a cada 14 de distância. Os braços balançam com `swing`.
function stroll(k, start, end, from, to) {
  const t = clamp01((k - start) / (end - start)), phase = t * Math.max(2, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 14)) * Math.PI
  const ahead = Math.sin(phase), raised = Math.cos(phase)
  return {
    x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, view: to[0] < from[0] ? 'left' : 'right', swing: ahead,
    feet: t > 0 && t < 1 ? [[-9 * ahead, -5 * Math.max(0, -raised)], [9 * ahead, -5 * Math.max(0, raised)]] : undefined,
  }
}
const Sweat = ({ x, y, r = 1.5 }) => <path d={`M${x} ${y - r * 2}q${r * 1.6} ${r * 2} 0 ${r * 3}q${-r * 1.6} ${-r} 0 ${-r * 3}`} fill="#4fb9ff" stroke="#fff" strokeWidth={0.4} />
const Puff = ({ x, y, r, opacity }) => opacity > 0 ? <circle cx={x} cy={y} r={r} fill="#eef1f4" opacity={opacity} /> : null
const Glass = ({ x, y, angle, level }) => <g transform={`translate(${x} ${y}) rotate(${angle})`}><path d="M-4.2 -6H4.2L3.2 6H-3.2Z" fill="#fff" opacity={0.9} /><path d={`M${-3.2 - level} ${6 - 11 * level}H${3.2 + level}L3.2 6H-3.2Z`} fill="#3aa5ee" /><path d="M-4.2 -6H4.2L3.2 6H-3.2Z" fill="none" stroke="#2f6fb0" strokeWidth={0.9} /></g>
const Burst = ({ x, y, from, to, count = 7, color = '#fff', start = 0 }) => <path d={Array.from({ length: count }, (_, index) => { const angle = start + index * 2 * Math.PI / count, dx = Math.cos(angle), dy = Math.sin(angle); return `M${x + dx * from} ${y + dy * from}L${x + dx * to} ${y + dy * to}` }).join('')} stroke={color} strokeWidth={1.6} strokeLinecap="round" />
const Smoke = ({ x, y, k, opacity = 1 }) => [0, 1, 2].map((index) => { const t = (k / 14 + index / 3) % 1; return <Puff key={index} x={x + Math.sin(t * 6 + index) * 2} y={y - t * 20} r={1.4 + t * 2.8} opacity={opacity * 0.65 * (1 - t)} /> })
// Caneca de café, com o vapor subindo.
const Mug = ({ x, y, angle = 0, steam = 0, k }) => <g transform={`translate(${x} ${y})`}>
  {steam > 0 && [-1.6, 1.8].map((dx, index) => { const t = (k / 16 + index / 2) % 1; return <path key={dx} d={`M${dx} ${-7 - t * 7}q${index ? 2 : -2} -2 0 -4t0 -4`} fill="none" stroke="#fff" strokeWidth={1.3} strokeLinecap="round" opacity={steam * Math.sin(Math.PI * t)} /> })}
  <g transform={`rotate(${angle})`}><path d="M3.6 -2.6h1.6q2.6 0 2.6 2.6t-2.6 2.6h-1.6" fill="none" stroke="#f28c1e" strokeWidth={1.6} /><rect x={-4.2} y={-5} width={8.4} height={10} rx={1.6} fill="#f28c1e" /><ellipse cx={0} cy={-4.8} rx={3.6} ry={1.1} fill="#4a2a18" /></g>
</g>
// Prancheta com as anotações; `turn`: a folha sendo virada, de 0 a 1.
const Clipboard = ({ x, y, angle, turn = 0 }) => <g transform={`translate(${x} ${y}) rotate(${angle})`}>
  <rect x={-9} y={-11} width={18} height={23} rx={1.5} fill="#7a5230" /><rect x={-7.5} y={-9} width={15} height={19.5} fill="#fff" /><path d="M-5.5 -5.5h11M-5.5 -2h8M-5.5 1.5h11M-5.5 5h6.5" stroke="#5b7389" strokeWidth={1.1} />
  {turn > 0 && turn < 1 && <path d={`M-7.5 -9h15v${19.5 * Math.cos(Math.PI * turn)}q-7.5 ${5 * Math.sin(Math.PI * turn)} -15 0z`} fill="#eef3f8" stroke="#b9c6d3" strokeWidth={0.6} />}
  <rect x={-3.5} y={-12.6} width={7} height={3.4} rx={1} fill="#8c9095" />
</g>
const mixed = (from, to, amount) => from.map((number, index) => number + (to[index] - number) * amount)

const moves = {
  // Passa a mão na testa, de um lado para o outro, e sacode o suor.
  sweat: (k) => ({
    view: between(k, 2, 33) ? 'front' : undefined, tilt: 5 * Math.sin(k / 3.2) * during(k, 6, 10, 22, 28), eyes: between(k, 8, 27) ? 'closed' : 'open', mouth: between(k, 5, 30) ? 'o' : 'flat', visor: during(k, 0, 4, 32, 36),
    hands: [null, path(k, [[0, [14, -44]], [6, [10, -65]], [8, [10, -65]], [13, [-7, -66]], [18, [8, -65]], [23, [-6, -66]], [26, [12, -56]], [28.5, [23, -34]], [36, [14, -34]]])], grip: [0, during(k, 0, 5, 30, 36)],
    extra: ({ x, y }) => <g>
      {between(k, 1, 14) && [[-9, 0], [9.5, 4], [-4, 8]].map(([dx, wait]) => <Sweat key={dx} x={x + dx} y={y - 64 + (k + wait) % 9 * 1.8} r={1.3} />)}
      {between(k, 27, 35) && [[1.9, -1.6], [2.6, -0.6], [1.2, -0.4], [2.2, 0.5]].map(([vx, vy], index) => { const t = k - 27; return <Sweat key={index} x={x + 22 + vx * t} y={y - 38 + vy * t + 0.22 * t * t} /> })}
    </g>,
  }),
  // Pega o copo, bebe com a cabeça para trás e respira aliviado.
  water: (k) => {
    const drinking = during(k, 15, 19, 37, 41), grip = during(k, 0, 5, 48, 54)
    return {
      view: between(k, 2, 51) ? 'right' : undefined, tilt: -24 * drinking, lean: -5 * drinking, eyes: between(k, 17, 45) ? 'closed' : 'open', mouth: between(k, 40, 48) ? 'open' : 'smile', visor: during(k, 2, 7, 48, 53), unmask: during(k, 4, 10, 46, 51),
      hands: [[-3, -25], path(k, [[0, [10, -32]], [5, [9, -23]], [8, [9, -23]], [15, [15, -50]], [19, [12.5, -57]], [27, [12.5, -58]], [37, [12, -60]], [42, [16, -44]], [48, [9, -24]], [54, [12, -30]]])], grip: [grip, grip],
      extra: ({ hands: [, [hx, hy]] }) => between(k, 5, 49) && <Glass x={hx + 2} y={hy - 2} angle={-value(k, [[14, 0], [19, 40], [37, 98], [42, 10]])} level={value(k, [[18, 1], [37, 0.04]])} />,
    }
  },
  // Braços para cima, inclina para um lado e para o outro, bocejando, e abre os braços.
  stretch: (k) => {
    const lean = value(k, [[12, 0], [18, -10], [23, -10], [30, 10], [35, 10], [39, 0]]), grip = during(k, 0, 5, 47, 54)
    const [hx, hy] = path(k, [[0, [13, -38]], [6, [15, -56]], [12, [4.5, -86]], [36, [4.5, -87]], [41, [27, -70]], [46, [22, -42]], [54, [14, -30]]])
    return {
      view: between(k, 3, 50) ? 'front' : undefined, lean, lift: 2.5 * during(k, 8, 13, 36, 41), eyes: between(k, 9, 42) ? 'closed' : 'open', mouth: between(k, 13, 35) ? 'open' : 'smile', visor: during(k, 0, 5, 49, 54), unmask: during(k, 3, 8, 46, 51),
      hands: [rotate([-hx, hy], lean), rotate([hx, hy], lean)], grip: [grip, grip],
    }
  },
  // Levanta a mão e coça a cabeça, sem entender; com capacete, empurra ele um pouco para cima.
  scratchHead: (k, { gear }) => {
    const on = during(k, 5, 8, 31, 35), scratch = Math.sin(k * 2.1) * on, spot = gear.shield ? [11, -63] : [7.5, -68.5]
    return {
      view: between(k, 2, 39) ? 'front' : undefined, tilt: 9 * during(k, 4, 9, 31, 36), eyes: between(k, 10, 30) ? 'up' : 'open', mouth: between(k, 8, 32) ? 'o' : 'flat', visor: during(k, 0, 4, 37, 41), unmask: during(k, 2, 7, 34, 40), hat: 4.5 * on, hatTilt: -7 * on,
      hands: [null, path(k, [[0, [14, -44]], [7, spot], [33, spot], [38, [15, -42]], [42, [14, -38]]]).map((at, index) => at + scratch * [3, 1.2][index])], grip: [0, during(k, 0, 5, 36, 42)],
    }
  },
  // Dobra um braço na frente do corpo e coça com a outra mão.
  scratchArm: (k) => {
    const on = during(k, 6, 9, 31, 35), scratch = Math.sin(k * 2.1) * on, grip = during(k, 0, 5, 36, 42)
    return {
      view: between(k, 2, 39) ? 'front' : undefined, tilt: -8 * during(k, 4, 9, 31, 36), eyes: between(k, 6, 34) ? 'down' : 'open', visor: during(k, 0, 4, 37, 41),
      hands: [path(k, [[0, [-13, -32]], [7, [-5, -28]], [33, [-5, -28]], [42, [-13, -32]]]), path(k, [[0, [13, -34]], [8, [-12.5, -36]], [33, [-12.5, -36]], [42, [13, -34]]]).map((at, index) => at + scratch * [0.8, 3.6][index])], grip: [grip, grip],
      extra: ({ x, y }) => on > 0.5 && <path d={`M${x - 24} ${y - 41 + scratch}l-4 -1.5M${x - 24.5} ${y - 36 + scratch}h-4.4M${x - 24} ${y - 31 + scratch}l-4 1.5`} stroke="#fff" strokeWidth={1.3} strokeLinecap="round" />,
    }
  },
  // Puxa a cabeça para um lado com uma mão, depois para o outro com a outra.
  neck: (k) => {
    const first = during(k, 3, 9, 23, 29), second = during(k, 27, 33, 47, 53), tilt = 20 * during(k, 8, 14, 21, 27) - 20 * during(k, 32, 38, 45, 51), grip = during(k, 0, 5, 54, 60)
    return {
      view: between(k, 2, 57) ? 'front' : undefined, tilt, eyes: between(k, 9, 50) ? 'closed' : 'open', mouth: between(k, 13, 22) || between(k, 37, 46) ? 'o' : 'smile', visor: during(k, 0, 5, 54, 59), unmask: during(k, 2, 7, 52, 58),
      hands: [mixed([-13, -30], rotate([5, -68.5], tilt, 0, -51), second), mixed([13, -30], rotate([-5, -68.5], tilt, 0, -51), first)], grip: [grip, grip],
    }
  },
  // Um braço esticado na frente do peito, puxado pelo outro; depois troca.
  armStretch: (k) => {
    const first = during(k, 4, 10, 24, 30), second = during(k, 28, 34, 48, 54), pull = 1.6 * Math.sin(k / 2.4), grip = during(k, 0, 5, 54, 60)
    const left = mixed(mixed([-14, -28], [1, -43], first), [23 + pull, -48], second), right = mixed(mixed([14, -28], [-23 - pull, -48], first), [-1, -43], second)
    return {
      view: between(k, 2, 57) ? 'front' : undefined, lean: -5 * first + 5 * second, tilt: -5 * first + 5 * second, eyes: between(k, 11, 24) || between(k, 35, 48) ? 'closed' : 'open', mouth: 'smile', visor: during(k, 0, 5, 54, 59),
      hands: [left, right], grip: [grip, grip],
    }
  },
  // As duas mãos nos olhos, em círculos, e depois pisca para enxergar melhor.
  rubEyes: (k) => {
    const on = during(k, 4, 9, 30, 35), turn = k * 1.25, grip = during(k, 0, 5, 42, 48), [hx, hy] = path(k, [[0, [13, -38]], [4, [14, -52]], [8, [4.8, -59.5]], [31, [4.8, -59.5]], [35, [14, -52]], [48, [13, -34]]])
    const dx = Math.cos(turn) * on, dy = 1.4 * Math.sin(turn) * on
    return {
      view: between(k, 2, 45) ? 'front' : undefined, tilt: 4 * Math.sin(k / 4) * on, eyes: k < 34 || between(k, 37, 39) || between(k, 41, 43) ? 'closed' : 'wide', mouth: between(k, 8, 31) ? 'flat' : 'o', visor: during(k, 0, 5, 43, 47), unmask: during(k, 2, 7, 40, 46),
      hands: [[-hx - dx, hy + dy], [hx + dx, hy + dy]], grip: [grip, grip],
    }
  },
  // Três tossidas com o punho na frente da boca.
  cough: (k) => {
    const jolt = [11, 17, 24].reduce((sum, at) => sum + (k < at ? 0 : Math.exp(-(k - at) / 2.2) * smooth((k - at + 0.4) / 1)), 0), bent = during(k, 5, 10, 29, 35), lean = 6 * bent + 10 * jolt, grip = during(k, 0, 5, 36, 42)
    return {
      view: between(k, 2, 39) ? 'right' : undefined, lean, drop: 1.5 * jolt, tilt: 5 * jolt, eyes: between(k, 9, 31) ? 'closed' : 'open', mouth: jolt > 0.3 ? 'open' : 'flat', visor: during(k, 0, 5, 37, 41), unmask: during(k, 2, 7, 34, 40),
      hands: [[-3, -25], mixed([11, -32], rotate([9.5, -53.5], lean), during(k, 3, 9, 29, 36))], grip: [grip, grip],
      extra: ({ x, y }) => [11, 17, 24].map((at) => { const t = (k - at) / 6; return t > 0 && t < 1 && [0, 1].map((index) => <Puff key={`${at}${index}`} x={x + 25 + t * (12 + index * 5)} y={y - 49 - index * 4 - t * 3} r={1.6 + t * 2.6} opacity={0.75 * (1 - t)} />) }),
    }
  },
  // Enche o peito duas vezes, espirra com o corpo inteiro e esfrega o nariz.
  sneeze: (k) => {
    const breath = value(k, [[5, 0], [10, 0.6], [13, 0.35], [20, 1], [22, 1], [24, 0]]), blow = value(k, [[22, 0], [24, 1], [29, 1], [35, 0]]), lean = -11 * breath + 27 * blow, grip = during(k, 0, 5, 48, 54), t = (k - 23.5) / 9, wiping = during(k, 35, 38, 43, 46)
    return {
      view: between(k, 2, 51) ? 'right' : undefined, lean, drop: 4 * blow, lift: 5 * during(k, 22, 23.5, 24, 26), tilt: -13 * breath + 9 * blow, eyes: between(k, 7, 34) ? 'closed' : 'open', mouth: between(k, 6, 31) ? 'open' : k > 43 ? 'smile' : 'flat', visor: during(k, 0, 5, 49, 53), unmask: during(k, 2, 6, 46, 52),
      hands: [[-3 - 9 * blow, -25 - 5 * blow], mixed(mixed([11, -32], rotate([15, -47], lean), during(k, 7, 19, 30, 35)), [9.5, -56.5 + 1.6 * Math.sin(k * 1.9)], wiping)], grip: [grip, grip],
      extra: ({ x, y }) => t > 0 && t < 1 && <g>
        <Burst x={x + 25} y={y - 44} from={5 + t * 10} to={10 + t * 14} count={9} color="#dff3ff" start={0.2} />
        {[[5, -1.8], [6.4, -0.6], [5.6, 0.6], [4.2, 1.6], [7, 0.2], [3.6, -2.6]].map(([vx, vy], index) => <circle key={index} cx={x + 24 + vx * t * 7} cy={y - 45 + vy * t * 7 + 9 * t * t} r={1.5 - t * 0.6} fill="#7cc9f5" stroke="#fff" strokeWidth={0.4} />)}
      </g>,
    }
  },
  // Pega a caneca, assopra o café quente e toma dois goles.
  coffee: (k) => {
    const sip = during(k, 27, 31, 37, 41) + during(k, 47, 51, 58, 62), grip = during(k, 0, 5, 66, 72), blowing = between(k, 17, 26)
    return {
      view: between(k, 2, 69) ? 'right' : undefined, tilt: -10 * sip + (blowing ? 6 : 0) * during(k, 16, 18, 24, 26), eyes: sip > 0.4 ? 'closed' : blowing ? 'down' : 'open', mouth: blowing ? 'o' : 'smile', visor: during(k, 2, 7, 66, 71), unmask: during(k, 4, 10, 64, 70),
      hands: [[-3, -25], path(k, [[0, [10, -32]], [5, [9, -23]], [8, [9, -23]], [16, [15, -46]], [27, [15, -46]], [31, [14.5, -51.5]], [37, [14.5, -52]], [41, [15, -44]], [47, [15, -44]], [51, [14.5, -51.5]], [58, [14.5, -52.5]], [62, [15, -44]], [66, [9, -24]], [72, [12, -30]]])], grip: [grip, grip],
      extra: ({ x, y, hands: [, [hx, hy]] }) => between(k, 5, 67) && <g>
        <Mug x={hx + 1} y={hy - 3} angle={-44 * sip} steam={1 - sip} k={k} />
        {blowing && [0, 1].map((index) => { const t = ((k - 17) / 5 + index / 2) % 1; return <path key={index} d={`M${x + 9 + t * 4} ${y - 53 + index * 2}h3`} stroke="#fff" strokeWidth={1.1} opacity={1 - t} /> })}
      </g>,
    }
  },
  // Para, com a mão no queixo, olhando para cima; os três pontos aparecem um de cada vez e a ideia chega.
  think: (k, { behind }) => {
    const grip = during(k, 0, 5, 54, 60), on = during(k, 4, 10, 45, 51), idea = between(k, 43, 52), shown = during(k, 10, 14, 49, 53), tap = 0.8 * Math.sin(k * 1.1) * on
    return {
      view: between(k, 2, 57) ? 'front' : undefined, tilt: value(k, [[6, 0], [12, 8], [26, 8], [31, -6], [42, -6], [45, 0]]), eyes: idea ? 'wide' : between(k, 10, 43) ? 'up' : 'open', mouth: idea ? 'smile' : 'flat', visor: during(k, 0, 5, 54, 59), unmask: during(k, 2, 7, 52, 58),
      hands: [mixed([-13, -30], [5, -36], on), mixed([13, -32], [3.5, -51.5 + tap], on)], grip: [grip, grip],
      extra: ({ x, y }) => shown > 0 && <g transform={`translate(${x + (behind ? 27 : 25)} ${y - 80}) scale(${shown})`}>
        <circle cx={-13} cy={14} r={1.6} fill="#fff" /><circle cx={-9.5} cy={9.5} r={2.6} fill="#fff" /><rect x={-13} y={-8.5} width={27} height={16} rx={8} fill="#fff" stroke="#b9c6d3" strokeWidth={0.7} />
        {idea ? <path d="M0.5 -5.6V0.6M0.5 3.6V3.9" stroke="#f28c1e" strokeWidth={2.4} strokeLinecap="round" /> : [0, 1, 2].map((index) => k > 14 + index * 5 && <circle key={index} cx={-5.5 + index * 6} cy={-0.5} r={1.8} fill="#15315f" opacity={0.55 + 0.45 * Math.sin(k / 2.5 - index)} />)}
      </g>,
    }
  },
  // Pega a prancheta, segue as linhas com a caneta, vira a folha e confirma: está tudo certo.
  notes: (k) => {
    const on = during(k, 3, 9, 57, 62), grip = during(k, 0, 5, 60, 66), lines = path(k, [[9, [3, -39]], [17, [12, -38]], [19, [3, -35.5]], [26, [10, -34.5]], [29, [10, -44]], [35, [10, -44]], [38, [3, -39]], [46, [12, -38]], [56, [12, -38]]])
    const turn = clamp01((k - 29) / 6), board = mixed([-4, -24], [1, -36], on), right = clamp01((k - 47) / 4) * (1 - clamp01((k - 58) / 3))
    return {
      view: between(k, 2, 63) ? 'front' : undefined, tilt: 5 * on, eyes: between(k, 6, 47) ? 'down' : 'open', mouth: between(k, 47, 60) ? 'smile' : 'flat', visor: during(k, 0, 5, 60, 65),
      hands: [[board[0] - 9, board[1] + 7], mixed([13, -32], lines, during(k, 5, 9, 55, 60))], grip: [grip, grip],
      under: ({ x, y }) => between(k, 3, 63) && <Clipboard x={x + board[0]} y={y + board[1]} angle={-8} turn={turn} />,
      extra: ({ x, y, hands: [, [hx, hy]] }) => <g>
        {between(k, 7, 58) && <path d={`M${hx - 2.4} ${hy + 2}L${hx + 4} ${hy - 6}`} stroke="#0c4c91" strokeWidth={1.9} strokeLinecap="round" />}
        {right > 0 && <g transform={`translate(${x + 18} ${y - 70}) scale(${right})`}><circle r={7} fill="#fff" stroke="#1d9a5b" strokeWidth={1.4} /><path d="M-3.2 0.2L-0.9 2.7L3.6 -2.6" fill="none" stroke="#1d9a5b" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></g>}
      </g>,
    }
  },
  // Acerta a proteção da cabeça (capacete, máscara ou óculos) e depois puxa as luvas.
  gear: (k, { gear: { helmet, mask, shield } }) => {
    const end = 60, fixing = during(k, 9, 12, 25, 28), rock = Math.sin((k - 10) * 0.9) * fixing, bare = !helmet && !mask && !shield, grip = during(k, 0, 5, end - 6, end)
    const spot = helmet ? [10.5, -62.5] : shield ? [10, -61] : mask ? [6, -56.5] : [8.5, -59.5], lift = shield ? -2.6 * Math.abs(rock) : mask ? 2 * Math.abs(rock) : 0
    const head = [-1, 1].map((way) => helmet ? rotate([way * spot[0], spot[1] - 1.5 * fixing], 8 * rock, 0, -62) : [way * spot[0], spot[1] + lift + (bare ? rock * 0.7 : 0)])
    const first = during(k, 29, 33, 40, 43), second = during(k, 41, 45, 51, 55), pull = (at) => Math.abs(Math.sin((k - at) * 0.75))
    // Sem proteção na cabeça, tira os óculos do bolso antes de colocar.
    const raise = (way) => path(k, [[0, [way * 13, -32]], [5, [way * 17, -47]], [9, head[way < 0 ? 0 : 1]], [26, head[way < 0 ? 0 : 1]], [29, [way * 17, -47]], [33, [way * 12, -38]]])
    const up = bare ? path(k, [[0, [13, -32]], [5, [4, -41]], [7, [4, -41]], [12, [2, -58]], [14, head[1]], [26, head[1]], [31, [12, -38]]]) : raise(1), other = bare ? mixed([-13, -32], head[0], during(k, 7, 14, 26, 31)) : raise(-1)
    const gloves = (own, hand, way) => mixed(mixed(own, way < 0 ? [-3, -44] : [2 + 3 * pull(33), -41 + 3.4 * pull(33)], first), way < 0 ? [-2 - 3 * pull(45), -41 + 3.4 * pull(45)] : [3, -44], second)
    return {
      view: between(k, 2, end - 3) ? 'front' : undefined, tilt: 3 * rock, eyes: between(k, 31, 53) ? 'down' : 'open', mouth: k > 50 ? 'smile' : 'flat', hat: 1.5 * fixing, hatTilt: 8 * rock, visor: shield ? 0.35 * Math.abs(rock) : 0, unmask: mask ? 0.25 * Math.abs(rock) : 0,
      goggles: bare && k >= 12 ? 1 - clamp01((k - end + 6) / 5) : 0, hands: [gloves(other, 0, -1), gloves(up, 1, 1)], grip: [grip, grip],
      extra: ({ x, y, hands: [, [hx, hy]] }) => <g>
        {bare && between(k, 6, 12) && <Goggles x={hx - 2} y={hy - 1.4} />}
        {(first > 0.8 || second > 0.8) && <path d={`M${x - 8} ${y - 34}l-4 2.5M${x - 6} ${y - 30}l-3 3.5M${x + 8} ${y - 34}l4 2.5M${x + 6} ${y - 30}l3 3.5`} stroke="#fff" strokeWidth={1.4} strokeLinecap="round" opacity={0.85} />}
      </g>,
    }
  },
  // Raro: agacha, dá um mortal para trás e comemora antes de voltar.
  backflip: (k, { behind }) => {
    const air = clamp01((k - 11.5) / 11), flying = air > 0 && air < 1, tuck = Math.sin(Math.PI * air) ** 0.7, side = between(k, 2, 27), grip = during(k, 0, 5, 37, 42)
    const [ax, ay] = path(k, [[0, [6, -26]], [4, [6, -26]], [8.5, [-14, -34]], [10, [-14, -34]], [12, [8, -84]], [14.5, [13, -27]], [20.5, [13, -27]], [23, [18, -48]], [27, [8, -28]]])
    const [cx, cy] = path(k, [[27, [14, -40]], [30, [16, -82]], [36, [16, -82]], [42, [14, -36]]])
    return {
      view: side ? 'right' : between(k, 27, 39) ? 'front' : undefined, drop: value(k, [[3, 0], [8, 9], [10, 9], [12, 0], [22, 0], [24, 8], [28, 0]]), lean: side ? value(k, [[3, 0], [8, 28], [10, 28], [12, -8], [15, 16], [21, 16], [24, 24], [28, 0]]) : 0,
      lift: 46 * 4 * air * (1 - air), rot: flying ? -360 * (air - Math.sin(2 * Math.PI * air) / (2 * Math.PI) * 0.45) : 0, mouth: between(k, 26, 40) ? 'smile' : 'flat', visor: during(k, 25, 28, 37, 41),
      feet: flying ? [[-4 + 13 * tuck, -14 * tuck], [4 + 8 * tuck, -15 * tuck]] : undefined,
      hands: side ? [[ax, ay], [ax + 1, ay + 1]] : [[-cx, cy], [cx, cy]], grip: [grip, grip],
      extra: ({ x, y }) => !behind && between(k, 22.5, 30) && [-1, 1].map((way) => [0, 1].map((index) => <Puff key={`${way}${index}`} x={x + way * (9 + (k - 22) * (2 + index))} y={y + 2 - index * 3} r={2.4 + (k - 22) * 0.5} opacity={0.8 * (1 - (k - 22) / 8)} />)),
    }
  },
  // Muro: vai até o balde com a colher, mexe, enche e volta com o cimento.
  cement: (k, { foot: [fx, fy], place, p }) => {
    const there = [-32 - fx, 13 - fy], leaving = k < 45, walk = k < 36 ? stroll(k, 5, 25, [0, 0], there) : stroll(k, 46, 66, there, [0, 0])
    const bent = during(k, 25, 30, 40, 45), stir = between(k, 30, 40) ? [2.5 * Math.sin(k * 1.3), 1.5 * Math.cos(k * 1.3)] : [0, 0]
    const [hx, hy] = leaving ? path(k, [[0, [-14, -36]], [5, [-11, -35]], [30, [-11, -30]], [40, [-11, -29]], [45, [-13, -44]]]) : path(k, [[45, [12, -42]], [66, [12, -42]], [70, [place - 12 - fx, -50 - fy]], [73, [place - 2 - fx, -48 - fy]], [77, [place - 12 - fx, -48 - fy]], [84, [place - 8 - fx, -46 - fy]]])
    return {
      ...walk, view: between(k, 4, 67) ? (leaving ? 'left' : 'right') : undefined, lean: 30 * bent, drop: 5 * bent, tilt: 8 * bent, hands: [[hx + stir[0], hy + stir[1]], [walk.swing * (leaving ? 10 : -10) + (bent ? 4 : 0), -26]], grip: [during(k, 0, 5, 78, 84), during(k, 0, 5, 70, 80)],
      tool: ({ hands: [[tx, ty]] }) => <g><Trowel x={tx} y={ty} p={p} load={value(k, [[37, 0], [41, 1], [69, 1], [75, 0]])} flip={between(k, 3, 45) ? -1 : 1} />{bent > 0.5 && <Bucket x={-52} p={p} front />}{between(k, 69, 78) && <path d={`M${place - 9} -40.4q9 ${-5 * (1 - clamp01((k - 73) / 5))} 18 0z`} fill={p.mortar} />}</g>,
    }
  },
  // Pintura do muro: vai até o balde, molha o rolo duas vezes e volta pingando.
  roller: (k, { foot: [fx, fy], p }) => {
    const there = [52 - fx, 15 - fy], leaving = k < 46, walk = k < 36 ? stroll(k, 5, 25, [0, 0], there) : stroll(k, 47, 67, there, [0, 0]), bent = during(k, 25, 30, 41, 46)
    const [hx, hy] = leaving ? path(k, [[0, [13, -34]], [5, [11, -36]], [25, [12, -38]], [30, [11, -38]], [33, [11, -27]], [36, [11, -35]], [39, [11, -27]], [42, [12, -45]], [46, [13, -42]]]) : path(k, [[46, [-11, -40]], [67, [-11, -40]], [72, [13, -30]], [84, [14, -24]]])
    return {
      ...walk, view: between(k, 4, 68) ? (leaving ? 'right' : 'left') : undefined, lean: 26 * bent, drop: 4 * bent, tilt: 8 * bent, hands: [[walk.swing * (leaving ? -10 : 10) - (bent ? 4 : 0), -26], [hx, hy]], grip: [during(k, 0, 5, 72, 80), during(k, 0, 5, 72, 84)],
      tool: ({ hands: [, [tx, ty]] }) => <g><Roller x={tx} y={ty} p={p} angle={value(k, [[0, 0], [5, 18], [25, 18], [30, 96], [42, 96], [46, 10], [47, -18], [67, -18], [72, 0]])} />{bent > 0.5 && <Bucket x={72} p={p} front />}
        {between(k, 41, 60) && [0, 5, 10].map((wait) => { const t = k - 41 - wait; return t > 0 && t < 8 && <circle key={wait} cx={tx + (leaving ? 8 : -2)} cy={ty + (leaving ? 10 : -3) + t * t * 0.55} r={1.5} fill="#efe9dd" stroke={p.dark} strokeWidth={0.3} /> })}</g>,
    }
  },
  // Solda externa: o arco falha, ele levanta a máscara, vai até a máquina amarela e dá um chutinho; ela volta a funcionar.
  kick: (k, { work, p }) => {
    const there = [53, -9], leaving = k < 63, walk = k < 50 ? stroll(k, 19, 35, [0, 0], there) : stroll(k, 63, 79, there, [0, 0]), walking = between(k, 18, 80), near = between(k, 35, 63), after = k - 46.5
    const right = k < 50 ? path(k, [[9, [24, -58]], [12, [8, -60]], [13, [8, -60]], [16, [9, -74]], [19, [8, -28]], [40, [10, -32]], [44, [-8, -36]], [46.5, [-10, -42]], [50, [-6, -38]]]) : path(k, [[50, [-6, -38]], [54, [8, -28]], [79, [8, -28]], [82, [9, -74]], [83, [9, -74]], [85, [8, -61]], [90, [22, -58]]])
    const kicking = path(k, [[40, [3, 0]], [44, [-14, -9]], [45, [-14, -9]], [46.5, [19, -13]], [49, [19, -13]], [54, [3, 0]]])
    return {
      ...walk, feet: near ? [[-3, 0], kicking] : walk.feet, view: walking ? (leaving ? 'right' : 'left') : undefined, look: between(k, 15, 18) ? 'right' : undefined, visor: value(k, [[13, 0], [16, 1], [82.5, 1], [85, 0]]),
      lean: near ? value(k, [[36, 0], [38, 14], [41, 14], [44, -6], [46.5, -10], [50, -4], [54, 0]]) : 0, tilt: near ? value(k, [[35, 0], [38, 12], [42, 0], [55, 0], [57, 12], [59, 0], [61, 12], [63, 0]]) : 0, mouth: k > 50 ? 'smile' : 'flat',
      hands: [near ? path(k, [[35, [-3, -26]], [44, [10, -42]], [46.5, [14, -46]], [54, [-3, -26]]]) : walking ? [(leaving ? -9 : 9) * walk.swing, -27] : [-13, -28], near ? right : mixed(right, [(leaving ? 9 : -9) * walk.swing, -27], during(k, 18, 23, 75, 80))], grip: [during(k, 10, 15, 82, 90), during(k, 9, 12, 85, 90)],
      machine: { fault: between(k, 4, 48), jolt: after > 0 ? 13 * Math.exp(-after / 3.6) * Math.cos(after * 1.7) : 0 },
      tool: () => workScripts.weldOut.tool(p, work, k < 3 ? 1 : k < 9 ? [0.9, 0, 0.6, 0][Math.floor(k) % 4] : 0),
      extra: () => <g>{between(k, 5, 47) && <Smoke x={68} y={-26} k={k} />}{between(k, 46.5, 51) && <Burst x={53} y={-7} from={4 + after} to={8 + after * 2.6} color="#fff4c2" />}{between(k, 48, 54) && <Spark x={72} y={-26} seed={k} size={1.2} />}</g>,
    }
  },
  // Bancadas: leva o martelo bem para trás, firma e bate com força. Na de lima, troca a lima pelo martelo e depois volta.
  strongHit: (k, { script, foot: [fx, fy] }) => {
    const behind = script === 'benchBack', swap = script !== 'hammer', flip = behind ? -1 : 1, after = k - 22.3
    const hit = [(behind ? 22 : -5) - fx, (swap ? -53 : -51) - fy], table = [24 - fx, -47 - fy], back = behind ? [21, -78] : [-11, -82], lifted = behind ? [26, -56] : [18, -68]
    const blow = [[9, lifted], [14.5, back], [20, back], [22.3, hit], [24, hit], [26, [hit[0], hit[1] - 6]], [29, hit], [31, hit]]
    const [hx, hy] = path(k, swap ? [[0, table], [6, table], ...blow, [36, table], [42, table]] : [[0, hit], ...blow, [42, hit]])
    return {
      lean: value(k, [[6, 0], [14, behind ? 10 : -13], [20, behind ? 11 : -15], [22.3, behind ? -6 : 9], [27, 0]]), drop: value(k, [[20, 0], [22.3, 3], [27, 0]]), eyes: between(k, 21, 25) ? 'closed' : 'open', mouth: between(k, 12, 25) ? 'open' : 'flat', armsFront: true,
      hands: [null, [hx + (between(k, 14, 20) ? Math.sin(k * 4) * 0.9 : 0), hy]], grip: [0, swap ? during(k, 0, 4, 38, 42) : during(k, 0, 4, 34, 42)], machine: { bounce: after > 0 ? 7 * Math.exp(-after / 3) * Math.abs(Math.cos(after * 1.1)) : 0 },
      tool: ({ hands: [, [tx, ty]] }) => <g>
        {swap && <File x={-50} y={-44} />}
        {!swap || between(k, 5, 37) ? <Hammer x={tx} y={ty} flip={flip} angle={value(k, [[0, 0], [6, 0], [9, -70], [14.5, -160], [20, -168], [22.3, 0], [24, 0], [26, -24], [29, 0]])} /> : <Hammer x={24} y={-47} flip={flip} />}
      </g>,
      extra: () => between(k, 22.3, 28) && <g><Spark x={behind ? 6 : 10} y={-47} seed={k * 1.9} size={2.6 - after * 0.3} /><Burst x={behind ? 6 : 10} y={-47} from={6 + after * 2} to={11 + after * 3} count={9} color="#fff4c2" start={0.3} /></g>,
    }
  },
  // Têmpera: encosta no quente, dá um pulo de susto, sacode a mão, assopra e volta.
  burn: (k) => {
    const hop = clamp01((k - 1) / 6), lift = 40 * hop * (1 - hop), shaking = between(k, 8, 22), hot = 1 - clamp01((k - 14) / 22), grip = during(k, 0, 1.5, 41, 48)
    const [hx, hy] = path(k, [[0, [22, -46]], [2, [12, -70]], [7, [17, -58]], [22, [17, -54]], [25, [8, -51]], [36, [8, -51]], [40, [15, -40]], [48, [20, -44]]])
    return {
      view: between(k, 1, 42) ? 'front' : undefined, x: value(k, [[0.5, 0], [4, -11], [34, -11], [43, 0]]), lift, lean: value(k, [[0, 0], [2, -12], [8, 0]]), tilt: shaking ? 5 * Math.sin(k * 1.4) : between(k, 24, 37) ? 8 : 0,
      eyes: k < 22 ? 'wide' : 'open', mouth: k < 16 ? 'open' : k < 37 ? 'o' : 'flat', grip: [grip, grip],
      hands: [path(k, [[0, [10, -46]], [2, [-16, -62]], [9, [-13, -32]], [22, [-13, -32]], [25, [4, -43]], [36, [4, -43]], [48, [8, -44]]]), shaking ? [hx + 6 * Math.sin(k * 2.3), hy + 2 * Math.cos(k * 2.3)] : [hx, hy]],
      extra: ({ x, y, hands: [, [gx, gy]] }) => <g>
        {k < 5 && <Burst x={-40} y={-36} from={3 + k} to={7 + k * 2} color="#ff5a1e" />}
        {between(k, 1, 13) && <path d={`M${x - 9} ${y - 74 - lift}l-4 -6M${x} ${y - 77 - lift}v-8M${x + 9} ${y - 74 - lift}l4 -6`} stroke="#e02424" strokeWidth={2.2} strokeLinecap="round" />}
        {hot > 0 && <circle cx={gx} cy={gy - lift} r={5.4} fill="#ff3b1e" opacity={0.6 * hot} />}
        {between(k, 8, 36) && <Smoke x={gx + 2} y={gy - 4} k={k} opacity={hot} />}
        {between(k, 25, 36) && [0, 1].map((index) => { const t = ((k - 25) / 5 + index / 2) % 1; return <path key={index} d={`M${x + 1 + t * 5} ${y - 53 + index * 2}h3`} stroke="#fff" strokeWidth={1.1} opacity={1 - t} /> })}
      </g>,
    }
  },
  // Solda: apaga a tocha, levanta a máscara, chega perto e confere a peça, que esfria; abaixa a máscara e volta.
  visor: (k) => ({
    look: between(k, 12, 51) ? 'right' : undefined, visor: value(k, [[9, 0], [13, 1], [49.5, 1], [52, 0]]), lean: 13 * during(k, 16, 21, 41, 46), tilt: between(k, 20, 41) ? 9 + 5 * Math.sin((k - 20) / 2.6) : 0, mouth: between(k, 36, 50) ? 'smile' : 'flat',
    hands: [null, path(k, [[0, [32, -58]], [3, [58, -56]], [4, [58, -56]], [8, [8, -60]], [9, [8, -60]], [13, [9, -75]], [19, [28, -50]], [25, [47, -54]], [30, [30, -54]], [36, [46, -54]], [42, [24, -48]], [47, [9, -75]], [49.5, [9, -75]], [52, [8, -61]], [56, [40, -56]], [60, [34, -58]]])], grip: [0, during(k, 0, 2, 56, 60)],
    machine: { heat: 1 - clamp01(k / 42) }, extra: () => k < 46 && <Smoke x={10} y={-48} k={k} opacity={1 - k / 46} />,
  }),
}

// ---------- As reações ao mouse parado em cima do posto ----------
// `aim`: onde está o mouse, nas coordenadas da máquina, e o lado para onde ele vai (`way`: -1 ou 1). Ele vai até o lado de trás
// do mouse, faz o movimento, xinga de punho fechado (o balão está em FactoryMouse.jsx) e volta ao trabalho.
const both = (way, near, far) => way > 0 ? [[far[0], far[1]], near] : [[-near[0], near[1]], [-far[0], far[1]]]
const PUSH_REACH = 24, PUNT_REACH = 24
// A distância do mouse em que ele fica na hora do empurrão ou do chute.
export const reactionReach = (name) => name === 'punt' ? PUNT_REACH : PUSH_REACH
function fist(k, start) { const shake = Math.sin((k - start) * 1.5) * 4; return [15 + shake * 0.4, -66 + shake] }
Object.assign(moves, {
  // Vai até o mouse, leva as mãos para trás e empurra com força.
  push: (k, { foot: [fx, fy], aim: { way, x, y } }) => {
    const end = REACTIONS.push.seconds * 12, hit = REACTIONS.push.hit * 12, there = [x - way * PUSH_REACH - fx, 0]
    const high = y - fy, lift = clamp(-high - 72, 0, 40) * during(k, hit - 2.5, hit - 0.3, hit + 1.5, hit + 4), hand = clamp(high + clamp(-high - 72, 0, 40), -72, -14), low = clamp((high + 22) / 8, 0, 1)
    const walk = k < 14 ? stroll(k, 0.5, 6, [0, 0], there) : stroll(k, end - 9, end - 4, there, [0, 0]), swing = 8 * walk.swing, moving = !between(k, 6, end - 9)
    const near = path(k, [[0, [12, -34]], [6, [11, -36]], [hit - 1.4, [3, hand + 3]], [hit, [26, hand]], [hit + 2.5, [27, hand]], [hit + 5, [15, -66]], [end - 10.5, [15, -66]], [end - 8, [11, -34]], [end, [12, -34]]])
    const far = path(k, [[0, [8, -32]], [6, [8, -38]], [hit - 1.4, [0, hand]], [hit, [23, hand + 4]], [hit + 2.5, [24, hand + 4]], [hit + 5, [3, -29]], [end, [8, -32]]])
    const shaking = between(k, hit + 5, end - 10.5) ? fist(k, hit + 5) : null, grip = during(k, 0, 3, end - 4, end)
    return {
      ...walk, view: moving && Math.abs(there[0]) > 5 ? walk.view : way > 0 ? 'right' : 'left', lift, drop: 5 * low * during(k, hit - 3, hit - 1, hit + 2, hit + 5), lean: value(k, [[5, 0], [hit - 1.4, -11], [hit, 15], [hit + 2.5, 15], [hit + 5, 5], [end - 10, 5], [end - 8, 0]]),
      eyes: 'angry', mouth: between(k, hit - 1, end - 9) ? 'open' : 'flat', visor: during(k, 0, 3, end - 4, end - 1), unmask: during(k, 0, 3, end - 4, end - 1), armsFront: true,
      hands: both(way, shaking || [near[0] + (moving ? swing : 0), near[1]], [far[0] - (moving ? swing : 0), far[1]]), grip: [grip, grip],
      extra: ({ hands }) => between(k, hit, hit + 2.2) && <Burst x={hands[way > 0 ? 1 : 0][0] + way * 5} y={hands[way > 0 ? 1 : 0][1] - lift} from={4 + (k - hit) * 2} to={9 + (k - hit) * 4} count={8} color="#ffb020" />,
    }
  },
  // Perdeu a paciência: toma distância, corre e acerta o mouse com um chute no ar.
  punt: (k, { foot: [fx, fy], aim: { way, x, y }, behind }) => {
    const end = REACTIONS.punt.seconds * 12, hit = REACTIONS.punt.hit * 12, there = [x - way * PUNT_REACH - fx, 0], back = [there[0] - way * 22, 0]
    const lift = clamp(fy - y - 19, behind ? 24 : 9, 52) * during(k, hit - 3.4, hit - 0.3, hit + 2.2, hit + 5)
    const walk = k < 8 ? stroll(k, 0.5, 7, [0, 0], back) : k < 20 ? stroll(k, 8.4, hit, back, there) : stroll(k, end - 10, end - 4, there, [0, 0]), moving = k < 11 || k > end - 10
    const kick = path(k, [[hit - 3, [-4, 0]], [hit - 1.6, [-13, -9]], [hit, [25, -19]], [hit + 2.6, [25, -19]], [hit + 5, [4, 0]]]), other = path(k, [[hit - 3, [4, 0]], [hit, [3, -7]], [hit + 2.6, [3, -7]], [hit + 5, [-3, 0]]])
    const near = path(k, [[0, [12, -34]], [hit - 3, [12, -36]], [hit, [-14, -50]], [hit + 2.6, [-14, -50]], [hit + 6, [15, -66]], [end - 12, [15, -66]], [end - 9, [11, -34]], [end, [12, -34]]])
    const far = path(k, [[0, [8, -32]], [hit - 3, [-9, -36]], [hit, [17, -56]], [hit + 2.6, [17, -56]], [hit + 6, [3, -29]], [end, [8, -32]]])
    const shaking = between(k, hit + 6, end - 12) ? fist(k, hit + 6) : null, grip = during(k, 0, 3, end - 4, end), swing = moving ? 9 * walk.swing : 0
    return {
      ...walk, view: between(k, 7.5, end - 10) ? (way > 0 ? 'right' : 'left') : walk.view, feet: between(k, hit - 3, hit + 5) ? [other, kick] : walk.feet, lift, lean: value(k, [[7, 0], [9, 12], [hit - 2, 10], [hit, -20], [hit + 2.6, -20], [hit + 5, 4], [end - 11, 4], [end - 9, 0]]),
      eyes: 'angry', mouth: between(k, hit - 3, end - 10) ? 'open' : 'flat', visor: during(k, 0, 3, end - 4, end - 1), unmask: during(k, 0, 3, end - 4, end - 1),
      hands: both(way, shaking || [near[0] + swing, near[1]], [far[0] - swing, far[1]]), grip: [grip, grip],
      extra: ({ x: px, y: py }) => between(k, hit, hit + 3) && <Burst x={px + way * 29} y={py - lift - 19} from={5 + (k - hit) * 3} to={13 + (k - hit) * 5} count={10} color="#ffb020" />,
    }
  },
})

// Para quem trabalha dentro da máquina: sai andando para o lado, faz o evento de braços livres e volta.
const FREE_HANDS = [[-13, -26], [13, -26]]
function stepAside(name, elapsed, context) {
  const there = [context.aside[0] - context.foot[0], context.aside[1] - context.foot[1]], end = ASIDE_SECONDS + EVENTS[name].seconds
  const walk = elapsed < ASIDE_SECONDS ? stroll(elapsed, 0, ASIDE_SECONDS, [0, 0], there) : elapsed > end ? stroll(elapsed, end, end + ASIDE_SECONDS, there, [0, 0]) : null
  if (walk) { const grip = clamp01(elapsed * 5) * clamp01((end + ASIDE_SECONDS - elapsed) * 5); return { ...walk, hands: [[-9 * walk.swing, -27], [9 * walk.swing, -27]], grip: [grip, grip] } }
  const move = moves[name]((elapsed - ASIDE_SECONDS) * 12, context)
  return { ...move, x: there[0] + (move.x || 0), y: there[1] + (move.y || 0), from: FREE_HANDS }
}

// A pessoa e a máquina em um instante: o que fica atrás da máquina, o que fica na frente e onde estão os pés e as mãos.
// `moment`: o que diz o roteiro (createDirector), em segundos.
export function postLayers({ script, palette: p, moment }) {
  const job = workScripts[script], work = moment.work * 4, { event } = moment, foot = footOf(script, work), base = job.behind ? 'front' : 'back'
  const [lx, ly, rx, ry] = job.hands(work), anchor = [[lx - foot[0], ly - foot[1]], [rx - foot[0], ry - foot[1]]]
  const context = { script, foot, p, work, gear: job, aside: job.aside, behind: job.behind, place: lx + 8, aim: moment.aim }
  const move = !event ? {} : job.aside && !REACTIONS[event] && !EVENTS[event].scripts ? stepAside(event, moment.elapsed, context) : moves[event](moment.elapsed * 12, context)
  // De dentro da máquina, ele reage na frente dela.
  const outside = job.aside && REACTIONS[event] ? during(moment.elapsed, 0.1, 0.5, REACTIONS[event].seconds - 0.8, REACTIONS[event].seconds - 0.3) : 0, behind = job.behind && outside < 0.2
  const x = move.x || 0, y = (move.y || 0) + outside * (job.aside?.[1] - foot[1] || 0)
  const hands = anchor.map(([hx, hy], index) => { const from = move.from?.[index] || [hx - x, hy - y], to = move.hands?.[index]; return to ? mixed(from, to, move.grip[index]) : from })
  const pose = { ...move, y, view: move.view || base, look: move.look || move.view || base, hands }
  const placed = { x: foot[0] + x, y: foot[1] + y, hands: hands.map(([hx, hy]) => [foot[0] + x + hx, foot[1] + y + hy]) }
  const at = `translate(${foot[0]} ${foot[1]})`, state = { work, clock: moment.clock * 4, on: true, away: Boolean(event), ...move.machine }
  // Por trás da máquina: os braços na frente dela no trabalho e na martelada; nos outros eventos, junto do corpo.
  const split = behind && (!event || move.armsFront)
  return {
    person: placed,
    back: behind && <g transform={at}>{move.under && !split ? <><Figure pose={pose} gear={job} part="body" /><g transform={`translate(${-foot[0]} ${-foot[1]})`}>{move.under(placed)}</g><Figure pose={pose} gear={job} part="arms" /></> : <Figure pose={pose} gear={job} part={split ? 'body' : 'all'} />}</g>,
    front: <>
      <MachinePart script={script} palette={p} state={state} />
      {event && !move.tool && job.rest?.(p, work)}
      {(!behind || split) && <g transform={at}>{move.under && !behind ? <><Figure pose={pose} gear={job} part="body" /><g transform={`translate(${-foot[0]} ${-foot[1]})`}>{move.under(placed)}</g><Figure pose={pose} gear={job} part="arms" /></> : <Figure pose={pose} gear={job} part={behind ? 'arms' : 'all'} />}</g>}
      {event ? move.tool?.(placed) : job.tool?.(p, work)}
      {event && move.extra?.(placed)}
    </>,
  }
}

const Equipment = memo(MachineArt)
// Um posto com alguém trabalhando. `seed`: o desencontro entre os postos, em segundos, para cada um ter o seu ritmo.
export default function WorkingPost({ post, script, art, palette, seed = 0 }) {
  const [director] = useState(() => createDirector({ script, beat: beatOf(script), aside: Boolean(workScripts[script].aside), offset: seed * 1000, now: clockNow() }))
  useEffect(() => registerDirector(post, director), [post, director])
  const [follow] = useState(() => (changed) => followClock((now) => { director.tick(now); changed() }))
  const moment = useSyncExternalStore(follow, director.snapshot), { back, front } = postLayers({ script, palette, moment })
  return <>
    {back && <g className="factory-worker">{back}</g>}
    <Equipment type={art} palette={palette} />
    <g className="factory-worker" data-event={moment.event || undefined}>{front}</g>
  </>
}
