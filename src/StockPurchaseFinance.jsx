import { useEffect, useState } from 'react'
import { CalendarClock, CircleCheck, Link2 } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import PayableForm from './PayableForm.jsx'
import AccountPicker from './AccountPicker.jsx'
import { money, decimal, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { formatQuantity } from '../server/materialUnits.js'
import { scaleSplit } from '../server/payableRules.js'
import './payables.css'

// Quantity that actually entered the stock: a stock entry or the opening balance of a new material.
export const purchasedQuantity = (item) => Number(item.stockEntryQuantity) > 0 ? Number(item.stockEntryQuantity) : item.id ? 0 : Number(item.quantity) || 0

// What an entry already knows goes filled in the form of its account: supplier, note, value and classifications.
function entryPrefill(entry) {
  const weights = new Map()
  for (const line of entry.lines) if (line.classificationId) weights.set(line.classificationId, (weights.get(line.classificationId) || 0) + line.totalCents)
  const worth = [...weights].map(([classificationId, valueCents]) => ({ classificationId, valueCents })), whole = entry.lines.every((line) => line.classificationId) && worth.every((part) => part.valueCents > 0)
  const split = whole && worth.length > 1 && entry.totalCents ? scaleSplit(worth, entry.totalCents).map((part) => ({ classificationId: part.classificationId, value: decimal(part.valueCents) })) : []
  // A purchase made only for one OS (its material requests) goes on it, already counted in its real material cost.
  const codes = [...new Set(entry.lines.map((line) => line.orderCode || ''))], order = codes.length === 1 && codes[0] && entry.lines.every((line) => line.materialRequestId) ? { orderCode: codes[0], materialRequestId: entry.lines[0].materialRequestId } : {}
  return { ...order, supplierId: entry.supplierId || '', documentNumber: entry.documentNumber || '', ...(entry.issueDate ? { issueDate: entry.issueDate } : {}), cfop: entry.cfop || '', value: entry.totalCents ? decimal(entry.totalCents) : '', split, classificationId: split.length ? '' : worth[0]?.classificationId || '' }
}
const materialsOf = (entry) => entry.lines.map((line) => `${line.name} (${formatQuantity(line.quantity, line.unit)})`).join(', ')

// The account of what entered the stock: a bill still to be paid (Contas a Pagar), a payment already made (Tesouraria) or an
// account that was already posted. `purchase` is the material just saved by "Adicionar material" ({ ref, name, unit, quantity,
// unitPrice }); `entry`, an entry of the list (Vincular). Both are linked to the entry.
export default function StockPurchaseFinance({ purchase, entry, canLink = false, onClose, onSaved }) {
  const [mode, setMode] = useState(null), [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [payableIds, setPayableIds] = useState([])
  const quantity = Number(purchase?.quantity) || 0, unitPrice = Number(purchase?.unitPrice) || 0, totalCents = entry ? entry.totalCents : Math.round(quantity * unitPrice * 100)
  const amount = purchase ? formatQuantity(quantity, purchase.unit) : '', ref = entry ? entry.ref : purchase.ref
  const description = `Compra de material: ${entry ? materialsOf(entry) : `${purchase.name} (${amount})`}`.slice(0, 5000)
  const [readPayables] = useState(() => latestOnly(() => payableRequest('/payables')))
  const done = async () => { if (onSaved) await onSaved(); onClose() }
  async function choose(next) {
    setBusy(true); setError('')
    try { await readPayables(setData); setMode(next) } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  async function link() {
    setBusy(true); setError('')
    try { await payableRequest(`/stock-entries/${encodeURIComponent(ref)}/link`, 'POST', { payableIds }); await done() } catch (caught) { setError(caught.message); setBusy(false) }
  }
  // While the form is open, a supplier registered elsewhere (another tab, another person) enters its list.
  useEffect(() => { if (mode && mode !== 'linked') return pollWhileVisible(() => readPayables(setData).catch(() => {}), 30000, ['finance']) }, [mode])
  if (mode === 'payable' || mode === 'treasury') return <PayableForm treasury={mode === 'treasury'} single endpoint={ref ? `/stock-entries/${encodeURIComponent(ref)}/payable` : undefined} prefill={{ ...(entry ? entryPrefill(entry) : { value: totalCents ? decimal(totalCents) : '' }), description }} suppliers={data.suppliers} classifications={data.classifications} cfops={data.cfops} items={data.items} onClose={onClose} onSaved={done} />
  if (mode === 'linked') return <PayableModal title="Vincular a uma conta já lançada" className="payable-modal--form" wide busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={() => { setMode(null); setError('') }}>Voltar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || !payableIds.length} onClick={link}><Link2 size={16} />{busy ? 'Vinculando...' : 'Vincular'}</button></>}>
    <AccountPicker supplierId={entry?.supplierId || ''} selected={payableIds} disabled={busy} onChange={setPayableIds} />
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
  return <PayableModal title={entry ? 'Vincular conta à entrada' : 'Lançar esta compra no financeiro?'} busy={busy} onClose={onClose} footer={<button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>{entry ? 'Cancelar' : 'Não lançar agora'}</button>}>
    {entry ? <p className="finance-choice-summary"><strong>{materialsOf(entry)}</strong>{totalCents ? <> = <strong>{money(totalCents)}</strong></> : ''}.</p>
      : <p className="finance-choice-summary"><strong>{purchase.name}</strong> entrou no estoque: {amount}{totalCents ? <> × {money(Math.round(unitPrice * 100))} = <strong>{money(totalCents)}</strong></> : ''}.</p>}
    <div className="finance-choice">
      <button type="button" disabled={busy} onClick={() => choose('payable')}><CalendarClock size={20} aria-hidden="true" /><span><strong>Conta a pagar</strong><small>A compra ainda será paga. Abre Contas a Pagar para informar fornecedor e vencimento.</small></span></button>
      <button type="button" disabled={busy} onClick={() => choose('treasury')}><CircleCheck size={20} aria-hidden="true" /><span><strong>Pagamento já realizado</strong><small>A compra já foi paga. Registra a saída na Tesouraria, já baixada.</small></span></button>
      {canLink && ref && <button type="button" disabled={busy} onClick={() => setMode('linked')}><Link2 size={20} aria-hidden="true" /><span><strong>Já foi lançada</strong><small>A conta já está no Contas a Pagar ou na Tesouraria: só vincula a esta entrada.</small></span></button>}
    </div>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}
