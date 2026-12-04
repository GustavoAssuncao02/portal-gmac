import { useEffect, useState } from 'react'
import { Download, Eye, Link2, Search, Undo2, Unlink } from 'lucide-react'
import { PayableModal, FilePreview, previewable } from './PayableModal.jsx'
import StockPurchaseFinance from './StockPurchaseFinance.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { money, dateLabel, downloadFile, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { formatQuantity } from '../server/materialUnits.js'
import { normalizeSearch } from './offerResources.js'
import { upper } from './displayCase.js'
import './payables.css'

// The entries of a stock, each with its account ("Com conta (PAG-000001)") or without one ("Sem conta" + Vincular).
const stockNames = { factory: 'Estoque', admin: 'Estoque Administrativo' }
const at = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const statusText = { pending: 'Pendente', overdue: 'Vencida', paid: 'Paga' }
const accountsText = (entry) => `${entry.accounts[0].id}${entry.accounts.length > 1 ? ` +${entry.accounts.length - 1}` : ''}`
const materialsText = (entry) => entry.lines.map((line) => upper(line.name)).join(', ')
export const loadStockEntries = (stock, materialId) => payableRequest(`/stock-entries?stock=${stock}${materialId ? `&material=${materialId}` : ''}`)

export function StockEntryBadge({ entry }) {
  if (entry.undone) return <span className="stock-entry-badge stock-entry-badge--undone">Desfeita</span>
  return entry.accounts.length ? <span className="stock-entry-badge stock-entry-badge--on" title={entry.accounts.map((row) => row.id).join(', ')}>Com conta ({accountsText(entry)})</span> : <span className="stock-entry-badge stock-entry-badge--off">Sem conta</span>
}
export const canLinkEntry = (entry) => !entry.undone && !entry.accounts.length

// "Desfazer entrada": the material leaves the stock and, when nothing of the account was paid, asks whether it goes too.
function UndoEntry({ entry, onClose, onDone }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const asks = entry.accounts.length > 0 && !entry.settled, ids = entry.accounts.map((row) => row.id).join(', '), many = entry.accounts.length > 1
  async function undo(deleteAccounts) {
    setBusy(true); setError('')
    try { const result = await payableRequest(`/stock-entries/${entry.ref}/undo`, 'POST', { deleteAccounts }); await onDone(result.item) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title={`Desfazer entrada ${entry.id}`} busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button>{asks ? <><button type="button" className="admin-tool-button" disabled={busy} onClick={() => undo(false)}>Não, manter a conta</button><button type="button" className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" disabled={busy} onClick={() => undo(true)}>Sim, excluir a conta</button></> : <button type="button" className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" disabled={busy} onClick={() => undo(false)}><Undo2 size={15} />Desfazer entrada</button>}</>}>
    <p>Estes materiais saem do estoque:</p>
    <ul className="stock-entry-undo">{entry.lines.map((line) => <li key={line.id}><strong>{upper(line.name)}</strong><span>−{formatQuantity(line.quantity, line.unit)} · {stockNames[line.stock]}</span></li>)}</ul>
    {asks && <p><strong>Excluir também {many ? 'as contas' : 'a conta'} {ids}?</strong> Se escolher não, {many ? 'elas continuam' : 'ela continua'} no Contas a Pagar, sem vínculo com a entrada.</p>}
    {entry.accounts.length > 0 && entry.settled && <p>{many ? `As contas ${ids} já têm` : `A conta ${ids} já tem`} pagamento e {many ? 'continuam' : 'continua'} no financeiro, sem vínculo com a entrada.</p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

function EntryDetails({ entry, canManage, onClose, onLink, onChanged }) {
  const [undoing, setUndoing] = useState(false), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const url = (file) => `/api/stock-entries/${entry.ref}/files/${file.id}`
  async function unlink() {
    if (!window.confirm(`Desvincular ${entry.accounts.map((row) => row.id).join(', ')} desta entrada? A conta continua no Contas a Pagar.`)) return
    setBusy(true); setError('')
    try { await payableRequest(`/stock-entries/${entry.ref}/unlink`, 'POST'); await onChanged() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const extras = [['Frete', entry.freightCents], ['Impostos', entry.taxesCents], ['Desconto', entry.discountCents]].filter(([, value]) => value)
  return <PayableModal title={entry.id ? `Entrada ${entry.id}` : 'Entrada de material'} wide busy={busy} onClose={onClose} footer={<div className="payable-detail-actions">
    {canLinkEntry(entry) && <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={onLink}><Link2 size={15} />Vincular</button>}
    {canManage && entry.finance === 'linked' && entry.accounts.length > 0 && !entry.undone && <button type="button" className="admin-tool-button" disabled={busy} onClick={unlink}><Unlink size={15} />Desvincular conta</button>}
    {canManage && entry.id && !entry.undone && <button type="button" className="admin-tool-button" disabled={busy || !entry.canUndo} title={entry.undoBlock || undefined} onClick={() => setUndoing(true)}><Undo2 size={15} />Desfazer entrada</button>}
    <button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Fechar</button></div>}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {entry.undone && <p className="stock-entry-undone">Entrada desfeita em {at(entry.undone.at)}{entry.undone.byName ? ` por ${entry.undone.byName}` : ''}.{entry.undone.removed?.length ? ` Conta excluída: ${entry.undone.removed.join(', ')}.` : ''}</p>}
    <section><h3>Dados da entrada</h3><dl className="payable-facts">{[['Data', at(entry.createdAt)], ...(entry.createdByName ? [['Registrada por', entry.createdByName]] : []), ['Fornecedor', entry.supplierName || '—'], ['Nota', entry.documentNumber || '—'], ...(entry.issueDate ? [['Emissão', dateLabel(entry.issueDate)]] : []), ['Valor', money(entry.totalCents)], ...(entry.cfop ? [['CFOP', entry.cfop]] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div><dt>Conta</dt><dd><StockEntryBadge entry={entry} /></dd></div></dl></section>
    <section><h3>Materiais</h3><div className="payable-table-scroll"><table className="payable-table stock-entry-lines"><thead><tr><th>Material</th><th>Estoque</th><th>Quantidade</th><th>Custo unitário</th><th>Valor</th><th>CFOP</th></tr></thead><tbody>{entry.lines.map((line) => <tr key={line.id}><td><strong>{upper(line.name)}</strong>{line.orderCode && <small>{line.orderCode}</small>}</td><td data-label="Estoque">{stockNames[line.stock]}</td><td data-label="Quantidade">{formatQuantity(line.quantity, line.unit)}</td><td data-label="Custo unitário">{money(Math.round(Number(line.unitPrice) * 100))}</td><td data-label="Valor">{money(line.totalCents)}</td><td data-label="CFOP">{line.cfop || entry.cfop || '—'}</td></tr>)}</tbody></table></div>
      {(extras.length > 0 || Boolean(entry.differenceCents)) && <p className="payable-hint stock-entry-extras">{[...extras.map(([label, value]) => `${label}: ${money(value)}`), entry.differenceCents ? `Diferença para a nota: ${money(entry.differenceCents)}` : ''].filter(Boolean).join(' · ')}</p>}</section>
    {entry.accounts.length > 0 && <section><h3>{entry.accounts.length > 1 ? 'Contas' : 'Conta'}</h3><ul className="stock-entry-accounts">{entry.accounts.map((row) => <li key={row.id}><strong>{row.id}</strong><span>{money(row.valueCents)} · {row.treasury ? 'paga' : 'vencimento'} {dateLabel(row.dueDate)}</span><span>{row.inactive ? 'Desativada' : statusText[row.status] || row.status}</span></li>)}</ul></section>}
    {entry.files?.length > 0 && <section><h3>Anexos</h3><ul className="payable-attachments">{entry.files.map((file) => <li key={file.id}><span><strong>{file.name}</strong></span>{previewable(file) && <button type="button" className="payable-icon" aria-label={`Visualizar ${file.name}`} title="Visualizar" onClick={() => setPreview(file)}><Eye size={17} /></button>}<button type="button" className="payable-icon" aria-label={`Baixar ${file.name}`} title="Baixar arquivo" onClick={() => downloadFile(url(file), file.name).catch((caught) => setError(caught.message))}><Download size={17} /></button></li>)}</ul></section>}
    {preview && <FilePreview url={url(preview)} file={preview} onClose={() => setPreview(null)} />}
    {undoing && <UndoEntry entry={entry} onClose={() => setUndoing(false)} onDone={async () => { setUndoing(false); await onChanged() }} />}
  </PayableModal>
}

const columns = [
  { key: 'date', label: 'Data', value: (row) => row.createdAt, numeric: true },
  { key: 'entry', label: 'Entrada', value: (row) => row.id },
  { key: 'supplier', label: 'Fornecedor / nota', value: (row) => row.supplierName },
  { key: 'materials', label: 'Materiais', value: materialsText },
  { key: 'value', label: 'Valor', value: (row) => row.totalCents, numeric: true },
  { key: 'account', label: 'Conta', value: (row) => row.undone ? 2 : row.accounts.length ? 1 : 0 },
]
export default function StockEntriesModal({ stock, onClose, onChanged }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [search, setSearch] = useState(''), [filter, setFilter] = useState(''), [detail, setDetail] = useState(null), [linking, setLinking] = useState(null), [limit, setLimit] = useState(100)
  const [read] = useState(() => latestOnly(() => loadStockEntries(stock)))
  const load = () => read((result) => { setData(result); setError('') })
  useEffect(() => {
    let active = true
    const refresh = () => read((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) })
    refresh()
    const stop = pollWhileVisible(refresh, 30000, ['data', 'finance'])
    return () => { active = false; stop() }
  }, [stock])
  const changed = async () => { await load().catch((caught) => setError(caught.message)); await onChanged?.() }
  const items = data?.items || [], term = normalizeSearch(search)
  const kinds = { off: (row) => canLinkEntry(row), on: (row) => !row.undone && row.accounts.length > 0, undone: (row) => Boolean(row.undone) }
  const found = items.filter((row) => !term || [row.id, row.supplierName, row.documentNumber, materialsText(row), row.accounts.map((account) => account.id).join(' ')].some((value) => normalizeSearch(value || '').includes(term)))
  const list = useTableSort(found.filter((row) => !filter || kinds[filter](row)), columns)
  const current = detail && items.find((row) => row.ref === detail || row.lines.some((line) => `${line.stock}:${line.movementId}` === detail))
  return <PayableModal title={`Entradas · ${stockNames[stock]}`} className="stock-entries-modal" wide onClose={onClose}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!data ? !error && <p>Carregando...</p> : <>
      <div className="stock-entries-tools"><label className="payable-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Buscar entrada" placeholder="Material, fornecedor, nota ou conta" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="payable-status-filters" role="group" aria-label="Situação da conta">{[['', 'Todas', found.length], ...[['off', 'Sem conta'], ['on', 'Com conta'], ['undone', 'Desfeitas']].map(([key, label]) => [key, label, found.filter(kinds[key]).length])].map(([key, label, count]) => <button type="button" className="admin-tool-button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}<span>{count}</span></button>)}</div></div>
      <div className="payable-table-scroll"><table className="payable-table stock-entries-table"><thead><tr>{columns.map((column) => <SortHeader key={column.key} column={column} list={list} />)}<th><span className="sr-only">Vincular</span></th></tr></thead><tbody>{list.rows.slice(0, limit).map((row) => <tr key={row.ref} tabIndex={0} onClick={() => setDetail(row.ref)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setDetail(row.ref) }}><td data-label="Data">{at(row.createdAt)}</td><td data-label="Entrada" className="payable-id">{row.id || '—'}</td><td data-label="Fornecedor / nota">{row.supplierName || '—'}{row.documentNumber && <small>Nota {row.documentNumber}</small>}</td><td data-label="Materiais">{row.lines.length === 1 ? <>{upper(row.lines[0].name)}<small>{formatQuantity(row.lines[0].quantity, row.lines[0].unit)}</small></> : <>{materialsText(row)}<small>{row.lines.length} materiais</small></>}</td><td data-label="Valor" className="payable-value">{money(row.totalCents)}</td><td data-label="Conta"><StockEntryBadge entry={row} /></td><td className="stock-entries-action">{canLinkEntry(row) && <button type="button" className="admin-tool-button" aria-label={`Vincular ${row.id || materialsText(row)}`} onClick={(event) => { event.stopPropagation(); setLinking(row) }}><Link2 size={15} />Vincular</button>}</td></tr>)}</tbody></table>{!list.rows.length && <p className="payable-empty">Nenhuma entrada encontrada.</p>}</div>
      {list.rows.length > limit && <button type="button" className="admin-tool-button stock-entries-more" onClick={() => setLimit(limit + 200)}>Mostrar mais ({list.rows.length - limit})</button>}
    </>}
    {current && <EntryDetails entry={current} canManage={data.canManage} onClose={() => setDetail(null)} onLink={() => setLinking(current)} onChanged={changed} />}
    {linking && <StockPurchaseFinance entry={linking} canLink={data.canManage} onClose={() => setLinking(null)} onSaved={changed} />}
  </PayableModal>
}
