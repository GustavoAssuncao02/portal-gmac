import { useState } from 'react'
import { Download, Eye, Link2, Undo2, Unlink } from 'lucide-react'
import { PayableModal, FilePreview, previewable } from './PayableModal.jsx'
import { money, dateLabel, downloadFile, payableRequest } from './payablesApi.js'
import { formatQuantity } from '../server/materialUnits.js'
import { upper } from './displayCase.js'
import './payables.css'

// The entries of a stock, each with its account ("Com conta (PAG-000001)") or without one ("Sem conta" + Vincular).
const stockNames = { factory: 'Estoque', admin: 'Estoque Administrativo' }
const at = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const statusText = { pending: 'Pendente', overdue: 'Vencida', paid: 'Paga' }
const accountsText = (entry) => `${entry.accounts[0].id}${entry.accounts.length > 1 ? ` +${entry.accounts.length - 1}` : ''}`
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

// One entry (opened from the history of its material): note, materials, account, files, Vincular and Desfazer entrada.
export function EntryDetails({ entry, canManage, onClose, onLink, onChanged }) {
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
