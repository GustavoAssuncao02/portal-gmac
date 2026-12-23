import { useEffect, useState } from 'react'
import { HandCoins } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { ReceivableForm, statusText } from './ReceivablesScreen.jsx'
import { DEFAULT_CODES } from './ReceivableInvoiceImport.jsx'
import { classificationOptions } from './ClassificationSelect.jsx'
import { money, dateLabel, payableRequest } from './payablesApi.js'

// "Lançar conta a receber" (2026-12-23, server/orderReceivables.js): in Ver OS › NF-e, beside "Importar NF-e". The window is
// the one of Contas a Receber, already filled in with the data of the OS, and what is posted stays listed below the notes.
// Administrative employees use it too, without the finance screens: here an account is posted, seen and, posted by mistake,
// deleted by who posted it (or by an administrator) while nothing of it was received.
const base = (code) => `/orders/${encodeURIComponent(code)}/receivables`

// The accounts of the OS, read again when the OS changes and after one is posted (`setAccounts`).
export function useOrderReceivables(order) {
  const [accounts, setAccounts] = useState(null)
  useEffect(() => {
    let alive = true
    payableRequest(base(order.code)).then((result) => { if (alive) setAccounts(result) }).catch(() => {})
    return () => { alive = false }
  }, [order.code, order.updatedAt])
  // The accounts typed already charge the whole OS: a note attached without an account of its own has none pending.
  const covered = Boolean(accounts?.items.length) && accounts.valueCents > 0 && accounts.postedCents >= accounts.valueCents
  return { items: accounts?.items || [], covered, setAccounts }
}

function PartStatus({ part }) {
  return <em className={`os-receivable-status os-receivable-status--${part.status}`}>{statusText[part.status]}{part.partial && part.status !== 'received' ? ' · recebido em parte' : ''}</em>
}

export function OrderReceivableList({ items, onRemove }) {
  if (!items.length) return null
  return <div className="os-receivables"><h4>Contas a receber lançadas</h4><ul>{items.map((item) => {
    const many = item.parts.length > 1
    return <li key={item.id}>
      <div className="os-receivable-head"><HandCoins size={16} aria-hidden="true" /><strong>{many ? `${item.parts.length} parcelas` : item.id}</strong><span>{money(item.valueCents)}</span>{item.deletable && <button type="button" className="os-invoice-action os-invoice-action--cancel" aria-haspopup="dialog" aria-label={`Excluir ${accountName(item)}`} onClick={() => onRemove(item)}>Excluir</button>}<small>{item.createdBy ? `${item.createdBy} · ` : ''}{new Date(item.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}</small></div>
      {item.parts.map((part) => <p key={part.id}>{many && <strong>{part.installmentNumber}/{part.installmentCount} · {part.id}</strong>}<span>{many ? `${money(part.valueCents)} · ${dateLabel(part.dueDate)}` : `${part.status === 'received' ? 'Vencimento' : 'Previsto para'} ${dateLabel(part.dueDate)}`}</span><PartStatus part={part} /></p>)}
    </li>
  })}</ul></div>
}

const accountName = (item) => item.parts.length > 1 ? `as ${item.parts.length} parcelas de ${money(item.valueCents)}` : `a conta ${item.id}`
// Asked before deleting: a plan goes with all of its installments.
export function OrderReceivableRemoveModal({ code, item, onClose, onDone }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), many = item.parts.length > 1
  async function remove() {
    setBusy(true); setError('')
    try { await onDone(await payableRequest(`${base(code)}/${encodeURIComponent(item.id)}`, 'DELETE')) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title={many ? 'Excluir contas a receber' : 'Excluir conta a receber'} busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Voltar</button><button type="button" className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" disabled={busy} onClick={remove}>{busy ? 'Excluindo...' : 'Excluir'}</button></>}>
    <p>{many ? <>As <strong>{item.parts.length} parcelas</strong> deste lançamento, no total de <strong>{money(item.valueCents)}</strong>, serão excluídas</> : <>A conta <strong>{item.id}</strong>, de <strong>{money(item.valueCents)}</strong>, será excluída</>} da {code} e de Contas a Receber.</p>
    <ul className="order-invoice-matches">{item.parts.map((part) => <li key={part.id}><strong>{part.id} · {money(part.valueCents)} · vencimento {dateLabel(part.dueDate)}</strong></li>)}</ul>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

export function OrderReceivableModal({ code, onClose, onDone }) {
  const [info, setInfo] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    payableRequest(`${base(code)}/new`).then((result) => {
      if (!alive) return
      // The classification the note of the OS already asks for, as in "Importar NF-e".
      const classificationId = classificationOptions(result.classifications, 'receivable').find((item) => item.code === DEFAULT_CODES[result.noteKind])?.id || ''
      setInfo({ ...result, draft: { ...result.draft, classificationId } })
    }).catch((caught) => { if (alive) setError(caught.message) })
    return () => { alive = false }
  }, [code])
  if (!info) return <PayableModal title={`Nova conta a receber · ${code}`} onClose={onClose} footer={<button type="button" className="admin-tool-button" onClick={onClose}>Cancelar</button>}>{error ? <p className="admin-tool-error" role="alert">{error}</p> : <p role="status">Carregando dados da OS...</p>}</PayableModal>
  return <ReceivableForm order={{ code, base: base(code), draft: info.draft, valueCents: info.valueCents, postedCents: info.postedCents }} clients={info.clients} classifications={info.classifications} onClose={onClose} onSaved={onDone} />
}
