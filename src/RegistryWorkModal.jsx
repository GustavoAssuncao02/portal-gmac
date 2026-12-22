import { useEffect, useState } from 'react'
import RegistryHistoryModal from './RegistryHistoryModal.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { upper } from './displayCase.js'
import { clientWork, contactWork, offerRows, orderRows, valueTotal } from './registryWork.js'

// Cadastros › the "i" of Clientes, Solicitantes and Compradores (2026-12-22): a larger window with the tabs Histórico, OS
// and OF (src/registryWork.js finds them). The lists are the ones of Ofertas e serviços, read again when the window opens so
// what other people did meanwhile is there; until then the ones already read are shown. A line opens the OS (Ver OS) or the
// offer (Ver oferta), and their Voltar comes back to the registration.

export const workMoney = (value) => value == null ? '' : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const workDate = (day) => day ? day.split('-').reverse().join('/') : ''
const statusCell = (row) => <span className={`registry-work-status registry-work-status--${row.status.tone}`}>{row.status.label}</span>
const codeCell = (row) => <strong className="registry-work-code">{row.code}</strong>
const people = (key) => (row) => upper(row[key])

const orderColumns = [
  { key: 'code', label: 'OS', value: (row) => row.code, numeric: true, cell: codeCell },
  { key: 'title', label: 'Título', value: (row) => row.title, cell: people('title'), wide: true },
  { key: 'status', label: 'Status', value: (row) => row.status.label, cell: statusCell },
  { key: 'created', label: 'Data da OS', value: (row) => row.created, numeric: true, cell: (row) => workDate(row.created) },
  { key: 'delivery', label: 'Prazo de entrega', value: (row) => row.delivery, numeric: true, cell: (row) => workDate(row.delivery) },
  { key: 'completed', label: 'Conclusão', value: (row) => row.completed, numeric: true, cell: (row) => workDate(row.completed) },
  { key: 'value', label: 'Valor da OS', value: (row) => row.value, numeric: true, cell: (row) => workMoney(row.value), money: true },
  { key: 'requesters', label: 'Solicitante', value: (row) => row.requesters, cell: people('requesters') },
  { key: 'buyer', label: 'Comprador', value: (row) => row.buyer, cell: people('buyer') },
]
const offerColumns = [
  { key: 'code', label: 'OF', value: (row) => row.code, numeric: true, cell: codeCell },
  { key: 'title', label: 'Título', value: (row) => row.title, cell: people('title'), wide: true },
  { key: 'status', label: 'Status', value: (row) => row.status.label, cell: statusCell },
  { key: 'requested', label: 'Solicitação', value: (row) => row.requested, numeric: true, cell: (row) => workDate(row.requested) },
  { key: 'quoted', label: 'Data da proposta', value: (row) => row.quoted, numeric: true, cell: (row) => workDate(row.quoted) },
  { key: 'value', label: 'Valor da proposta', value: (row) => row.value, numeric: true, cell: (row) => workMoney(row.value), money: true },
  { key: 'requesters', label: 'Solicitante', value: (row) => row.requesters, cell: people('requesters') },
  { key: 'buyer', label: 'Comprador', value: (row) => row.buyer, cell: people('buyer') },
  { key: 'orders', label: 'OS gerada', value: (row) => row.orders },
]

// The table of a tab. Its titles sort it as the lists of Cadastros do: text from A to Z, numbers and dates from the largest,
// a second click reverses. It starts from the latest code. `onOpen`: the line opens what it is (`openLabel` says it).
export function RecordsTable({ rows, columns, label, empty, onOpen, openLabel }) {
  const list = useTableSort(rows, columns, columns[0].key, null, -1)
  const open = (row) => onOpen?.(row)
  return <div className="payable-table-scroll registry-work-scroll"><table className="payable-table registry-work-table" aria-label={label}>
    <thead><tr>{columns.map((column) => <SortHeader key={column.key} column={column} list={list} className={`registry-work-col-${column.key}`} />)}</tr></thead>
    <tbody>{list.rows.map((row) => <tr key={row.key} tabIndex={onOpen ? 0 : undefined} title={onOpen ? openLabel?.(row) : undefined} className={onOpen ? 'registry-work-row--open' : undefined} onClick={onOpen ? () => open(row) : undefined} onKeyDown={onOpen ? (event) => { if (event.key === 'Enter' && event.target === event.currentTarget) open(row) } : undefined}>
      {columns.map((column) => { const shown = column.cell ? column.cell(row) : column.value(row); return <td key={column.key} data-label={column.label} className={[`registry-work-col-${column.key}`, column.wide && 'registry-work-wide', column.money && 'registry-work-money'].filter(Boolean).join(' ')}>{shown === '' || shown == null ? <span className="registry-empty">—</span> : shown}</td> })}
    </tr>)}
    {!rows.length && <tr><td colSpan={columns.length} className="payable-empty">{empty}</td></tr>}</tbody>
  </table></div>
}

// The line above a table: how many and, when it says so, their total.
export function RecordsSummary({ children, notice }) {
  return <div className="registry-work-summary"><p>{children}</p>{notice && <p className="registry-work-notice" role="status">{notice}</p>}</div>
}

// `registry`: 'clients', 'requesters' or 'buyers'. `clientDocument`: the CPF/CNPJ of the client of a requester or a buyer.
// `label`: what the registration is ("Cliente"), before its name in the title.
export default function RegistryWorkModal({ registry, record, label, clientDocument = '', offers = [], orders = [], onRefresh, onSelectOrder, onViewOffer, onClose }) {
  const [reading, setReading] = useState(Boolean(onRefresh)), [readError, setReadError] = useState('')
  useEffect(() => {
    if (!onRefresh) return undefined
    let active = true
    Promise.resolve().then(onRefresh).then(() => { if (active) setReading(false) }).catch((caught) => { if (active) { setReading(false); setReadError(caught.message) } })
    return () => { active = false }
  }, [])
  const work = registry === 'clients' ? clientWork(record, offers, orders) : contactWork(registry, record, clientDocument, offers, orders)
  const orderList = orderRows(work.orders, offers), offerList = offerRows(work.offers, orders)
  const waiting = reading && !offers.length && !orders.length
  const notice = readError ? `Não foi possível atualizar a lista: ${readError}. Os dados mostrados são os da última leitura.` : ''
  const count = (total, one, many) => `${total} ${total === 1 ? one : many}`
  const tabs = [
    { key: 'orders', label: 'OS', count: waiting ? null : orderList.length, render: () => waiting ? <p role="status">Carregando as OS...</p> : <>
      <RecordsSummary notice={notice}>{count(orderList.length, 'OS', 'OS')}{orderList.length > 0 && <> · Valor total: <strong>{workMoney(valueTotal(orderList))}</strong></>}</RecordsSummary>
      <RecordsTable rows={orderList} columns={orderColumns} label={`OS de ${record.name}`} empty="Nenhuma OS encontrada." onOpen={onSelectOrder && ((row) => onSelectOrder(row.code))} openLabel={(row) => `Abrir a ${row.code}`} />
    </> },
    { key: 'offers', label: 'OF', count: waiting ? null : offerList.length, render: () => waiting ? <p role="status">Carregando as ofertas...</p> : <>
      <RecordsSummary notice={notice}>{count(offerList.length, 'oferta', 'ofertas')}</RecordsSummary>
      <RecordsTable rows={offerList} columns={offerColumns} label={`Ofertas de ${record.name}`} empty="Nenhuma oferta encontrada." onOpen={onViewOffer && ((row) => onViewOffer(row.id))} openLabel={(row) => `Abrir a oferta ${row.code}`} />
    </> },
  ]
  return <RegistryHistoryModal registry={registry} record={record} title={`${label} · ${record.name}`} tabs={tabs} onClose={onClose} />
}
