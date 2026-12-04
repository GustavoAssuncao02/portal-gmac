import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { minutesLabel } from './PieceTrack.jsx'
import { stageTimes } from './stageWork.js'
import { upper } from './displayCase.js'

const label = (ms) => minutesLabel(ms / 60000)
function Balance({ row }) {
  if (!row.plannedMs) return <span className="planned-time-none">—</span>
  const left = row.plannedMs - row.workedMs
  return left >= 0 ? <span className="planned-time-left">Restam {label(left)}</span> : <span className="planned-time-over">Passou {label(-left)}</span>
}

// Below "Tempo ativo": the planned time of the stage of the moment, small. With the mouse over it (or a touch), the planned
// and the worked time of every stage, the totals and how much is left or went over.
export default function PlannedTime({ order, now, children }) {
  const anchor = useRef(null)
  const [place, setPlace] = useState(null)
  const times = stageTimes(order, now)
  if (!times.plannedMs) return children
  const show = () => {
    const box = anchor.current.getBoundingClientRect()
    const below = box.bottom + 8 + 60 + times.rows.length * 30 < window.innerHeight
    setPlace({ left: Math.max(8, Math.min(box.left, window.innerWidth - 448)), ...(below ? { top: box.bottom + 8 } : { bottom: Math.max(8, window.innerHeight - box.top + 8) }) })
  }
  const total = { plannedMs: times.plannedMs, workedMs: times.workedMs }
  return <span className="planned-time" ref={anchor} tabIndex={0} onMouseEnter={show} onMouseLeave={() => setPlace(null)} onFocus={show} onBlur={() => setPlace(null)}>
    {children}
    {times.current?.plannedMs > 0 && <small className="planned-time-label">Previsto {label(times.current.plannedMs)}</small>}
    {/* In full screen only what is inside the full screen element is drawn. */}
    {place && createPortal(<div className="planned-time-popup" role="tooltip" style={place}>
      <table><thead><tr><th>Etapa</th><th>Previsto</th><th>Trabalhado</th><th>Saldo</th></tr></thead>
        <tbody>{times.rows.map((row) => <tr key={row.key} className={row.key === times.current?.key ? 'planned-time-current' : undefined}><td>{upper(row.name)}</td><td>{row.plannedMs ? label(row.plannedMs) : '—'}</td><td>{label(row.workedMs)}</td><td><Balance row={row} /></td></tr>)}</tbody>
        <tfoot><tr><td>Total</td><td>{label(total.plannedMs)}</td><td>{label(total.workedMs)}</td><td><Balance row={total} /></td></tr></tfoot></table>
      <p>O tempo trabalhado soma o de cada pessoa.</p>
    </div>, document.fullscreenElement || document.body)}
  </span>
}
