import { useLayoutEffect, useRef, useState } from 'react'
import { money } from './payablesApi.js'
import { niceTicks } from './FinanceTrendChart.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { invoiceLabel } from '../server/cardRules.js'

const compact = (cents) => { const value = cents / 100, short = (number, unit) => `${number.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${unit}`; return `R$ ${value >= 1e6 ? short(value / 1e6, 'mi') : value >= 1e4 ? short(value / 1e3, 'mil') : value.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}` }
const purchases = (count) => `${count} ${count === 1 ? 'compra' : 'compras'}`
// A column with the top corners rounded, standing on the axis.
const column = (x, y, width, height) => { const r = Math.min(4, height, width / 2); return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z` }

// The same titles with arrows of the list "Faturas", above.
const tableColumns = [{ key: 'month', label: 'Fatura', value: (row) => row.month }, { key: 'count', label: 'Compras', value: (row) => row.count }, { key: 'total', label: 'Total', value: (row) => row.totalCents }, { key: 'paid', label: 'Pago', value: (row) => row.paidCents }]

// Evolução dos gastos: one column per invoice; the ones after the invoice of the moment only have installments already posted.
// A click (or Enter) on a column chooses the month of "Principais classificações".
export function SpendingChart({ rows, selected, onSelect }) {
  const [table, setTable] = useState(false), [active, setActive] = useState(null), [width, setWidth] = useState(640), box = useRef(null), list = useTableSort(rows, tableColumns)
  useLayoutEffect(() => {
    if (!box.current) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [table])
  const height = 250, pad = { top: 24, right: 8, bottom: 30, left: 68 }, ticks = niceTicks(Math.max(...rows.map((row) => row.totalCents))), top = ticks.at(-1)
  const plotWidth = width - pad.left - pad.right, plotHeight = height - pad.top - pad.bottom, slot = plotWidth / rows.length, bar = Math.min(24, slot - 4)
  const center = (index) => pad.left + slot * (index + .5), y = (cents) => pad.top + plotHeight - cents / top * plotHeight
  const every = Math.ceil(rows.length / Math.max(2, Math.floor(plotWidth / 58))), currentIndex = rows.findLastIndex((row) => !row.future), future = rows.some((row) => row.future && row.totalCents)
  const move = (event) => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(event.key)) return; event.preventDefault(); if (event.key === 'Enter') { if (active !== null) onSelect(rows[active].month); return } setActive((value) => event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, (value ?? currentIndex) + (event.key === 'ArrowLeft' ? -1 : 1)))) }
  const point = active === null ? null : rows[active]
  return <section className="card-panel card-chart" aria-label="Evolução dos gastos">
    <header><div><h2>Evolução dos gastos</h2><p className="payable-muted">Total de cada fatura, pelo mês de pagamento.</p></div><button type="button" className="admin-tool-button" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Ver gráfico' : 'Ver tabela'}</button></header>
    {future && !table && <ul className="card-legend"><li><i className="card-key" aria-hidden="true" />Faturas até a atual</li><li><i className="card-key card-key--future" aria-hidden="true" />Parcelas futuras já lançadas</li></ul>}
    {table ? <div className="card-chart-table"><table className="payable-table"><thead><tr>{tableColumns.map((column) => <SortHeader key={column.key} column={column} list={list} />)}</tr></thead><tbody>{list.rows.map((row) => <tr key={row.month}><td data-label="Fatura">{invoiceLabel(row.month)}</td><td data-label="Compras">{row.count}</td><td data-label="Total">{money(row.totalCents)}</td><td data-label="Pago">{money(row.paidCents)}</td></tr>)}</tbody></table></div>
      : <div className="card-chart-plot" ref={box}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Total das faturas de ${invoiceLabel(rows[0].month)} a ${invoiceLabel(rows.at(-1).month)}. Use as setas para percorrer os meses.`} tabIndex={0} onPointerLeave={() => setActive(null)} onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setActive((value) => value ?? currentIndex) }} onBlur={() => setActive(null)} onKeyDown={move}>
          {ticks.map((tick) => <g key={tick}><line className="card-grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} /><text className="card-axis" x={pad.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{compact(tick)}</text></g>)}
          {rows.map((row, index) => <g key={row.month} className={`card-column${row.future ? ' card-column--future' : ''}${active === index ? ' card-column--active' : ''}${selected === row.month ? ' card-column--selected' : ''}`} onPointerEnter={() => setActive(index)} onClick={() => onSelect(row.month)}>
            <rect className="card-column-area" x={center(index) - slot / 2} y={pad.top} width={slot} height={plotHeight + pad.bottom} />
            {row.totalCents > 0 && <path d={column(center(index) - bar / 2, y(row.totalCents), bar, pad.top + plotHeight - y(row.totalCents))} />}
            {index === currentIndex && row.totalCents > 0 && slot >= 40 && <text className="card-column-value" x={center(index)} y={y(row.totalCents) - 8} textAnchor="middle">{compact(row.totalCents)}</text>}
            {(index === currentIndex || (currentIndex - index) % every === 0) && <text className={`card-axis${index === currentIndex ? ' card-axis--current' : ''}`} x={center(index)} y={height - 9} textAnchor="middle">{invoiceLabel(row.month).replace('/20', '/')}</text>}
          </g>)}
        </svg>
        {point && <div className="card-tooltip" role="status" style={{ left: Math.min(Math.max(0, width - 190), Math.max(0, center(active) - 90)), top: Math.max(0, y(point.totalCents) - 78) }}><strong>{money(point.totalCents)}</strong><span>Fatura {invoiceLabel(point.month)} · {purchases(point.count)}</span>{point.paidCents > 0 && point.paidCents < point.totalCents && <span>{money(point.paidCents)} já pagos</span>}</div>}
      </div>}
  </section>
}

export function ClassificationChart({ rows, months, month, onMonth }) {
  const max = Math.max(1, ...rows.map((row) => row.totalCents)), total = rows.reduce((sum, row) => sum + row.totalCents, 0)
  return <section className="card-panel" aria-label="Principais classificações">
    <header><div><h2>Principais classificações</h2><p className="payable-muted">{money(total)} no período escolhido.</p></div><label className="card-period">Período<select aria-label="Período das classificações" value={month} onChange={(event) => onMonth(event.target.value)}><option value="">Todo o período</option>{months.map((item) => <option key={item} value={item}>Fatura {invoiceLabel(item)}</option>)}</select></label></header>
    {!rows.length ? <p className="payable-muted">Nenhuma compra no período.</p> : <ol className="card-ranking">{rows.map((row) => <li key={row.id} title={`${row.name}: ${money(row.totalCents)}`}><span>{row.name}</span><strong>{money(row.totalCents)}</strong><small>{(row.totalCents / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</small><div aria-hidden="true"><i className={row.others ? 'card-ranking-others' : undefined} style={{ width: `${Math.max(1, row.totalCents / max * 100)}%` }} /></div></li>)}</ol>}
  </section>
}

// How much of the limit is taken: the color changes near the limit and past it, and the text always says the numbers.
export function LimitMeter({ usedCents, limitCents }) {
  const share = limitCents ? usedCents / limitCents : 0, state = share > 1 ? ' card-meter--over' : share >= .8 ? ' card-meter--high' : ''
  return <span className={`card-meter${state}`} role="img" aria-label={`${Math.round(share * 100)}% do limite utilizado`}><i style={{ width: `${Math.min(100, Math.max(usedCents ? 2 : 0, share * 100))}%` }} /></span>
}
