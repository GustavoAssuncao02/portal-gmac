import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown } from 'lucide-react'
import { useSavedState } from './savedListState.js'
import { payableRequest } from './payablesApi.js'
import { invoicedAt } from './invoiceWaiting.js'
import { upper } from './displayCase.js'
import WorkNumbers from './WorkNumbers.jsx'
import { activeInvoices, billedInParts, billedPieces, isPartialInvoice, onlyCancelledInvoices, partialInvoices, receivedNotesText } from '../server/partialBilling.js'
import './partialBilling.css'
import { hasOwnTitle, workTitle } from '../server/offerItems.js'

const moment = (value) => Number.isFinite(value) ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : '—'
const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const valueOf = (order) => activeInvoices(order).reduce((total, file) => total + (Number(file.valueCents) || 0), 0)
const withoutInvoice = (order) => Boolean(order.invoiceSkipped) && !activeInvoices(order).length
const receiptLabels = { open: 'Em aberto', overdue: 'Vencido', partial: 'Parcial', received: 'Recebido' }
// Billed in parts (server/partialBilling.js): the days of the notes ("04/12 e 18/12/2026") and their pieces ("2 notas · 5 + 5
// peças"); the last note has what the notes in parts left.
const dayOf = (value) => new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })
function billedDays(order) {
  const days = [...new Set(activeInvoices(order).map((file) => Date.parse(file.uploadedAt)).filter(Number.isFinite).sort((left, right) => left - right).map(dayOf))]
  if (days.length < 2) return null
  const year = days[days.length - 1].slice(6)
  const shown = days.map((day, index) => index < days.length - 1 && day.slice(6) === year ? day.slice(0, 5) : day)
  return `${shown.slice(0, -1).join(', ')} e ${shown[shown.length - 1]}`
}
function billedParts(order) {
  const parts = partialInvoices(order).map((file) => Number(file.pieces) || 0)
  const left = Math.max(0, (Number(order.quantity) || 0) - billedPieces(order))
  const finals = activeInvoices(order).filter((file) => !isPartialInvoice(file, order)).length
  const pieces = finals && left ? [...parts, left] : parts
  return `${parts.length + finals} ${parts.length + finals === 1 ? 'nota' : 'notas'} · ${pieces.join(' + ')} ${pieces.length === 1 && pieces[0] === 1 ? 'peça' : 'peças'}`
}

// The order of the block (also for Exportar): the title chosen, or the last one invoiced first.
export function invoicedRows(orders, sort) {
  const values = { code: (order) => order.code, company: (order) => order.company || '', completion: (order) => Date.parse(order.operation.completedAt) || 0, invoiced: (order) => invoicedAt(order) || 0, value: valueOf }
  return sort ? [...orders].sort((left, right) => { const a = values[sort.key](left), b = values[sort.key](right); return sort.direction * (typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'pt-BR', { numeric: true })) || left.code.localeCompare(right.code, 'pt-BR', { numeric: true }) }) : orders
}
// The block "Faturado" (2026-12-04) below "Não faturado" in Serviços em andamento: the OS concluded in the last 30 days
// (src/invoiceWaiting.js recentlyInvoiced), on purpose also in Serviços concluídos, so the billing is seen on one screen:
// the numbers of the notes below the code (NFS-e, NF-e, nota de retorno), when it was invoiced, the value of its notes
// and how its accounts receivable are going. An OS concluded without NF-e is marked "Sem NF-e". `orders` already comes in
// its order, the last one invoiced first; `open` and `onToggle`: the block can be collapsed.
export default function InvoicedBlock({ orders, open, cityOf, onToggle, onSelectOrder }) {
  const [sort, setSort] = useSavedState('services-panel', 'invoiced-sort', null)
  const [receipts, setReceipts] = useState({}), [noteReceipts, setNoteReceipts] = useState({})
  // The accounts are asked again when the list or the accounts of its notes change.
  const stamp = orders.map((order) => `${order.code}:${activeInvoices(order).flatMap((file) => file.receivableIds || []).join('.')}`).join('|')
  useEffect(() => {
    if (!open || !orders.length) return undefined
    let alive = true
    payableRequest(`/invoiced-orders/receipts?codes=${encodeURIComponent(orders.map((order) => order.code).join(','))}`).then((result) => { if (alive) { setReceipts(result.orders || {}); setNoteReceipts(result.notes || {}) } }).catch(() => {})
    return () => { alive = false }
  }, [stamp, open])
  const sortBy = (key) => setSort((current) => ({ key, direction: current?.key === key ? -current.direction : key === 'company' ? 1 : -1 }))
  const rows = invoicedRows(orders, sort)
  const header = (label, key) => <th key={label} aria-sort={sort?.key === key ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button className="admin-os-sort" type="button" onClick={() => sortBy(key)}>{label}{sort?.key !== key ? <ArrowUpDown size={13} aria-hidden="true" /> : sort.direction === 1 ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}</button></th>
  return <section className={`admin-invoice-block admin-invoice-block--invoiced${open ? '' : ' admin-invoice-block--closed'}`} aria-labelledby="admin-invoiced-title">
    <button className="admin-invoice-heading" type="button" aria-expanded={open} aria-controls="admin-invoiced-list" onClick={onToggle}>
      <ChevronDown className="admin-invoice-chevron" size={18} aria-hidden="true" />
      <span className="admin-invoice-title" id="admin-invoiced-title">Faturado</span><strong>{orders.length}</strong>
      <small>Últimos 30 dias</small>
      <span className="admin-invoice-toggle-text">{open ? 'Recolher' : 'Mostrar'}</span>
    </button>
    {open && <div className="admin-invoice-wrap" id="admin-invoiced-list">{rows.length ? <table className="admin-invoice-table admin-invoiced-table"><thead><tr>{header('OS / Serviço', 'code')}{header('Cliente', 'company')}{header('Concluída em', 'completion')}{header('Faturada em', 'invoiced')}{header('Valor das notas', 'value')}<th>Recebimento</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>{rows.map((order) => {
      const value = valueOf(order), receipt = receipts[order.code]
      return <tr key={order.code}>
        <td><strong>{upper(workTitle(order))}</strong>{hasOwnTitle(order) && <small className="os-title-item">{upper(order.service)}</small>}<small>{order.code}</small><WorkNumbers record={order} invoices /></td>
        <td data-label="Cliente">{order.company}{cityOf(order.cnpj) && <small className="client-city">{upper(cityOf(order.cnpj))}</small>}</td>
        <td data-label="Concluída em">{moment(Date.parse(order.operation.completedAt))}</td>
        <td data-label="Faturada em">{billedInParts(order) ? <span className="admin-invoiced-parts">{billedDays(order) || moment(invoicedAt(order))}<em>{billedParts(order)}</em></span> : moment(invoicedAt(order))}{withoutInvoice(order) && <span className="admin-invoiced-skipped" title="OS concluída sem NF-e: anexe a nota em Ver OS quando for emitida.">Sem NF-e</span>}{!withoutInvoice(order) && onlyCancelledInvoices(order) && <span className="admin-invoiced-skipped" title="A NF-e desta OS foi cancelada: importe a nova nota em Ver OS quando for emitida.">NF-e cancelada</span>}</td>
        <td data-label="Valor das notas">{value ? money(value) : '—'}</td>
        <td data-label="Recebimento">{receiptLabels[receipt] ? <span className={`admin-invoiced-receipt admin-invoiced-receipt--${receipt}`}>{receiptLabels[receipt]}</span> : '—'}{receivedNotesText(noteReceipts[order.code]) && <small className="admin-invoiced-notes-received">{receivedNotesText(noteReceipts[order.code])}</small>}</td>
        <td className="admin-invoice-actions"><button type="button" className="admin-invoice-open" onClick={() => onSelectOrder(order.code)}>Ver OS</button></td>
      </tr>
    })}</tbody></table> : <p className="admin-os-empty">Nenhuma OS faturada nos últimos 30 dias.</p>}</div>}
  </section>
}
