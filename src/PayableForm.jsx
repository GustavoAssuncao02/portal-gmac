import { useEffect, useId, useRef, useState } from 'react'
import { Save, Plus, Trash2 } from 'lucide-react'
import { PayableModal, FilePicker } from './PayableModal.jsx'
import SupplierQuickForm from './SupplierQuickForm.jsx'
import CfopSelect from './CfopSelect.jsx'
import InvoiceReading from './InvoiceReading.jsx'
import MoneyInput from './MoneyInput.jsx'
import { payableRequest, uploadPayableFiles, decimal, money, dateLabel } from './payablesApi.js'
import { todayBahia, makeInstallments, cents, shiftMonth, settlementMethods, treasuryEntry, scaleSplit } from '../server/payableRules.js'
import BankSelect from './BankSelect.jsx'
import ClassificationSelect from './ClassificationSelect.jsx'
import { byName } from './byName.js'
import { DuplicateWarning, DuplicateConfirm, duplicateOf } from './DuplicateAccount.jsx'
import InstallmentNumbering, { installmentNumbers, installmentTotal, numberingDraft, numberingPayload } from './InstallmentNumbering.jsx'
import PlanChangesConfirm from './PlanChangesConfirm.jsx'
import { planChanges } from './planChanges.js'
import CardField, { automaticInvoice, useCards } from './CardField.jsx'
import { invoiceDueDate, shiftInvoice } from '../server/cardRules.js'

const empty = () => ({ supplierId: '', description: '', classificationId: '', split: [], documentNumber: '', cfop: '', issueDate: todayBahia(), value: '', dueDate: '', kind: 'normal', recurrence: 'monthly', ahead: 11, orderCode: '', count: 1, installments: [], date: todayBahia(), method: 'pix', installmentStart: '1', installmentTotal: '', cardId: '', cardInvoice: '' })
const safeCents = (value) => { try { return cents(value) } catch { return null } }

// The division of an account among classifications, as typed in the form: the parts of an installment are shown for
// the whole agreement (`total`), which is what the form edits.
function splitDraft(source, total = source.groupId ? source.originalTotalCents : source.valueCents) {
  return (scaleSplit(source.classificationSplit, total) || []).map((part) => ({ classificationId: part.classificationId, value: decimal(part.valueCents) }))
}
const sumCents = (installments) => installments.reduce((sum, r) => sum + cents(r.value), 0)

// `treasury` posts a payment that already happened (Tesouraria): the same account data, with the payment date and
// the way of paying in place of due date and type. `prefill` starts a new account from another screen; `reading` is the note
// read from a PDF (it goes attached, in `initialFiles`) and `endpoint` where the new account is posted (a stock entry).
export default function PayableForm({ suppliers, classifications, cfops = [], items = [], reading = null, initialFiles = [], endpoint = '/payables', source, edit = false, siblings = [], structureLocked, treasury: asTreasury = false, prefill, single = false, onClose, onSaved, onSupplierCreated }) {
  const formId = useId()
  const treasury = asTreasury || Boolean(edit && treasuryEntry(source))
  // Editing an installment plan (2026-11-29): its total is the sum of the installments, so changing one installment (a loan
  // charges a different value each month) changes the total and, in proportion, the division among classifications. The
  // installments in the order of the plan; a paid one stays as it is.
  const editingPlan = edit && Boolean(source?.groupId) && siblings.length > 0
  const ordered = [...siblings].sort((a, b) => a.installmentNumber - b.installmentNumber)
  const planCents = ordered.reduce((sum, r) => sum + (r.fullValueCents ?? r.valueCents), 0)
  const settledAt = (index) => editingPlan && structureLocked && Boolean(ordered[index]?.payment || ordered[index]?.partialPaidCents)
  const initial = source ? { ...empty(), ...source, ...numberingDraft(edit ? source : null, ordered), orderCode: source.orderCode || '', cfop: source.cfop || '', ahead: 0, cardId: source.cardId || '', cardInvoice: edit && (editingPlan ? ordered[0] : source).cardInvoiceManual ? (editingPlan ? ordered[0] : source).cardInvoice : '', previousId: source.nextRecurrence ? source.id : edit ? source.previousId : undefined, value: decimal(editingPlan ? planCents : source.groupId ? source.originalTotalCents : source.fullValueCents ?? source.valueCents), count: source.kind === 'installment' ? (edit && siblings.length ? siblings.length : source.installmentCount) || 1 : 1, kind: source.kind, installments: edit ? ordered.map((r) => ({ value: decimal(r.fullValueCents ?? r.valueCents), dueDate: r.dueDate })) : [], date: edit && source.payment ? source.payment.date : todayBahia(), method: edit && source.payment ? source.payment.method : 'pix', bankId: edit && source.payment ? source.payment.bankId || '' : '', split: editingPlan ? splitDraft(source, planCents) : splitDraft(source) } : { ...empty(), ...prefill }
  const [draft, setDraft] = useState(initial), [files, setFiles] = useState(initialFiles), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [creatingSupplier, setCreatingSupplier] = useState(false), [newSuppliers, setNewSuppliers] = useState([]), [suggested, setSuggested] = useState(false)
  // A supplier registered here joins the list in its alphabetical place right away.
  const supplierOptions = [...suppliers, ...newSuppliers.filter((row) => !suppliers.some((item) => item.id === row.id))].sort(byName)
  // Cartão de crédito: the due date is the payment day of the invoice, and the installments take one invoice a month. While
  // the card, the invoice and the issue of an account being edited stay the same, its dates stay too.
  const cards = useCards(!treasury), typedDue = useRef(initial.cardId ? '' : initial.dueDate)
  const cardOf = (state) => state.cardId ? (cards || []).find((item) => item.id === state.cardId) : null
  const sameCard = (state) => edit && state.cardId === initial.cardId && state.issueDate === initial.issueDate
  const automaticOf = (state) => sameCard(state) && !initial.cardInvoice ? (editingPlan ? ordered[0] : source).cardInvoice : automaticInvoice(cardOf(state), state.issueDate)
  function withCard(state) {
    const card = cardOf(state), automatic = card && automaticOf(state)
    if (!automatic) return state
    const kept = sameCard(state) && state.cardInvoice === initial.cardInvoice, start = state.cardInvoice || automatic
    const dueOf = (index) => kept && initial.installments[index] ? initial.installments[index].dueDate : invoiceDueDate(card, shiftInvoice(start, index))
    return { ...state, dueDate: kept ? initial.dueDate : invoiceDueDate(card, start), installments: state.installments.map((part, index) => settledAt(index) ? part : { ...part, dueDate: dueOf(index) }) }
  }
  function changeCard(patch) {
    if (patch.cardId && !draft.cardId) typedDue.current = draft.dueDate
    const next = { ...draft, ...patch }
    if (patch.cardId) { const placed = withCard(next); return placed.kind === 'installment' && !editingPlan && !placed.installments.length ? recalculate(placed) : setDraft(placed) }
    if (!typedDue.current) return setDraft(next)
    next.dueDate = typedDue.current
    if (next.kind === 'installment' && !editingPlan) recalculate(next); else setDraft(next)
  }
  useEffect(() => { if (!edit && !treasury && draft.kind === 'installment' && !reading) recalculate(draft) }, [])
  // A duplicated account or the next one of a recurrence starts with the card of the first: its dates wait for the list of cards.
  useEffect(() => { if (!edit && cards) setDraft((state) => state.cardId ? withCard(state) : state) }, [cards])
  function recalculate(next) {
    try { if (next.kind !== 'installment') next = withCard(next); else if (next.value && (next.dueDate || next.cardId)) next = withCard({ ...next, installments: makeInstallments(cents(next.value), next.dueDate || todayBahia(), Number(next.count)).map((r) => ({ value: decimal(r.valueCents), dueDate: r.dueDate })) }) } catch { next = { ...next, installments: [] } }
    setDraft(next)
  }
  function change(key, value) { const next = { ...draft, [key]: value }; if (['count', 'value', 'dueDate', 'kind'].includes(key) && next.kind === 'installment') recalculate(next); else setDraft(next.cardId && key === 'issueDate' ? withCard(next) : next) }
  // The division follows the total from the one opened or the one last typed (`splitBase`), so typing an installment
  // value digit by digit, or going back to the old value, never drifts the classifications by rounding.
  const splitBase = useRef(initial.split.map((part) => safeCents(part.value)))
  function followTotal(next) {
    let total
    try { total = sumCents(next.installments) } catch { return next }
    if (!total) return next
    const base = splitBase.current, follows = next.split.length > 1 && base.length === next.split.length && base.every(Boolean)
    const split = follows ? scaleSplit(base.map((valueCents) => ({ valueCents })), total).map((part, index) => ({ ...next.split[index], value: decimal(part.valueCents) })) : next.split
    return { ...next, value: decimal(total), split }
  }
  function changeInstallment(index, key, value) {
    const next = { ...draft, installments: draft.installments.map((part, i) => i === index ? { ...part, [key]: value } : part) }
    setDraft(editingPlan ? followTotal(next) : next)
  }
  // The classification last used with a supplier is suggested, never forced over a manual choice.
  function chooseSupplier(supplierId) {
    const last = edit ? null : [...items].filter((row) => String(row.supplierId) === String(supplierId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).find((row) => classifications.some((item) => item.id === row.classificationId && !item.inactive))
    const keep = draft.classificationId && !suggested || draft.split.length > 1
    setDraft({ ...draft, supplierId, classificationId: keep || !last ? draft.classificationId : last.classificationId })
    setSuggested(!keep && Boolean(last))
  }
  // A possible duplicate keeps what was sent: "Lançar mesmo assim" confirms and sends it again. Any change to the form
  // drops it, so the confirmation never posts data other than what is on screen.
  const [duplicate, setDuplicate] = useState(null), [confirmingDuplicate, setConfirmingDuplicate] = useState(false)
  useEffect(() => { setDuplicate(null) }, [draft, files])
  async function send(payload, another) {
    const result = await payableRequest(edit ? `/payables/${source.id}` : endpoint, edit ? 'PUT' : 'POST', payload)
    await onSaved(result.items, !another)
    if (another) { typedDue.current = ''; setDraft(empty()); setFiles([]); setSuggested(false) }
  }
  // A plan whose values change is saved only after "Confirmar alterações" (`review`): the new total, the classifications
  // and the installments changed are shown first, so nothing changes by mistake.
  const [review, setReview] = useState(null)
  const planOf = (state, labels) => ({ totalCents: safeCents(state.value), classifications: state.split.length > 1 ? state.split.map((part) => ({ classificationId: part.classificationId, valueCents: safeCents(part.value) })) : [{ classificationId: state.classificationId, valueCents: safeCents(state.value) }], installments: state.installments.map((r, index) => ({ label: labels[index], valueCents: safeCents(r.value), dueDate: r.dueDate })) })
  async function save(event) {
    event.preventDefault()
    await submit(event.nativeEvent.submitter?.value === 'another')
  }
  async function submit(another, confirmed = false) {
    setError(''); setDuplicate(null); setBusy(true)
    let payload
    try {
      if (treasury && draft.date > todayBahia()) throw new Error('O pagamento não pode ter data futura.')
      if (!treasury && draft.kind === 'installment' && sumCents(draft.installments) !== cents(draft.value)) throw new Error('A soma das parcelas deve ser exatamente igual ao valor total.')
      if (divided && splitCents !== cents(draft.value)) throw new Error('A soma da divisão entre classificações deve ser igual ao valor da conta.')
      if (editingPlan && !treasury && !confirmed) {
        const changes = planChanges(planOf(initial, ordered.map((r) => `${r.installmentNumber}/${r.installmentCount}`)), planOf(draft, numbers.map((number) => `${number}/${planTotal}`)))
        if (changes) { setReview(changes); return }
      }
      const fileIds = await uploadPayableFiles(files)
      const { split, ...fields } = draft
      const classification = divided ? { classificationId: split[0].classificationId, classificationSplit: split.map((part) => ({ classificationId: part.classificationId, value: part.value })) } : { classificationSplit: null }
      payload = treasury ? { ...fields, ...classification, treasury: true, kind: 'normal', ahead: 0, count: 1, installments: undefined, previousId: undefined, fileIds }
        : { ...fields, ...classification, treasury: false, supplierId: draft.supplierId, ahead: draft.kind === 'recurring' && !edit ? Number(draft.ahead) : 0, ...(draft.kind === 'installment' ? numberingPayload(draft) : { count: 1, installments: undefined }), fileIds }
      await send(payload, another)
    } catch (caught) { const found = duplicateOf(caught, payload, { another }); if (found) setDuplicate(found); else setError(caught.message) } finally { setBusy(false) }
  }
  async function confirmDuplicate() {
    await send({ ...duplicate.payload, allowDuplicate: true }, duplicate.another)
    setConfirmingDuplicate(false); setDuplicate(null)
  }
  // Dividir entre classificações: one account, the value spread over two or more classifications.
  const divided = draft.split.length > 1
  const splitCents = draft.split.reduce((sum, part) => sum + safeCents(part.value), 0)
  // Expense classifications (and the ones outside the result); an account being edited keeps the ones it has.
  const kept = edit ? [source.classificationId, ...(source.classificationSplit || []).map((part) => part.classificationId)] : []
  const setSplit = (split, patch = {}) => { splitBase.current = split.map((part) => safeCents(part.value)); setDraft({ ...draft, ...patch, split }) }
  const changePart = (index, key, value) => setSplit(draft.split.map((part, i) => i === index ? { ...part, [key]: value } : part))
  const remaining = () => Math.max(0, safeCents(draft.value) - splitCents)
  function startSplit() {
    const total = safeCents(draft.value)
    setSuggested(false)
    setSplit([{ classificationId: draft.classificationId, value: total ? decimal(total) : '' }, { classificationId: '', value: '' }])
  }
  function removePart(index) {
    const split = draft.split.filter((_, i) => i !== index)
    // With a single classification left, the account goes back to the normal field.
    if (split.length < 2) setSplit([], { classificationId: split[0]?.classificationId || draft.classificationId })
    else setSplit(split)
  }
  // The numbers of the installments (numeração real: "parcela 54 de 188").
  const numbers = installmentNumbers(draft, draft.installments.length || Number(draft.count) || 0, edit ? ordered : []), planTotal = installmentTotal(draft, numbers)
  let installmentSum = null
  try { installmentSum = sumCents(draft.installments) } catch { /* Incomplete currency input is validated on submit. */ }
  const aheadCount = Number(draft.ahead) || 0, step = draft.recurrence === 'yearly' ? 12 : 1, valueCents = safeCents(draft.value)
  // What the account takes from the limit of the card: every open installment, or one occurrence of a recurring account.
  const openParts = (parts) => parts.reduce((sum, part, index) => sum + (settledAt(index) ? 0 : safeCents(part.value) || 0), 0)
  const cardTakes = draft.kind === 'installment' && editingPlan ? openParts(draft.installments) : valueCents || 0
  const cardOwn = edit && draft.cardId && draft.cardId === initial.cardId ? editingPlan ? openParts(initial.installments) : source.valueCents : 0
  const lastDue = draft.dueDate && aheadCount ? shiftMonth(draft.dueDate, aheadCount * step) : null
  return <PayableModal title={edit ? `Editar ${source.id}` : treasury ? 'Nova saída' : 'Nova conta a pagar'} className="payable-modal--form" wide busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" form={formId} type="submit" disabled={busy}><Save size={16} />{busy ? 'Salvando...' : treasury ? 'Salvar saída' : 'Salvar conta'}</button>{!edit && !single && <button className="admin-tool-button" form={formId} type="submit" value="another" disabled={busy}><Plus size={16} />Salvar e criar outra</button>}</>}>
    <form id={formId} onSubmit={save} className="payable-form payable-entry-form"><fieldset disabled={busy}>
      {reading && <InvoiceReading note={reading} supplierId={draft.supplierId} disabled={busy} onRegister={(initial) => setCreatingSupplier(initial)} />}
      <div className="payable-supplier-field"><label>Fornecedor<select aria-label="Fornecedor" required value={draft.supplierId} onChange={(event) => chooseSupplier(event.target.value)}><option value="">Selecione</option>{supplierOptions.map((s) => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label><button type="button" className="payable-link" onClick={() => setCreatingSupplier({})}>Cadastrar fornecedor</button></div>
      <label>CFOP<CfopSelect cfops={cfops} uf={reading?.supplierUf} value={draft.cfop} onChange={(cfop) => change('cfop', cfop)} /></label>
      <label className="payable-form-wide">Descrição<textarea aria-label="Descrição" rows={1} value={draft.description} maxLength={5000} onChange={(event) => change('description', event.target.value)} /></label>
      {divided ? <fieldset className="payable-form-wide classification-split"><legend>Classificações</legend>
        {draft.split.map((part, index) => <div className="classification-split-row" key={index}>
          <ClassificationSelect classifications={classifications} use="payable" keep={kept} exclude={draft.split.map((other) => other.classificationId)} label={`Classificação ${index + 1}`} value={part.classificationId} onChange={(id) => changePart(index, 'classificationId', id)} />
          <MoneyInput aria-label={`Valor da classificação ${index + 1}`} required positive value={part.value} onChange={(value) => changePart(index, 'value', value)} />
          <button type="button" className="payable-icon" title="Remover classificação" aria-label={`Remover classificação ${index + 1}`} onClick={() => removePart(index)}><Trash2 size={16} /></button>
        </div>)}
        <div className="classification-split-footer"><button type="button" className="payable-link" disabled={draft.split.length >= 20} onClick={() => setSplit([...draft.split, { classificationId: '', value: remaining() ? decimal(remaining()) : '' }])}>+ Adicionar classificação</button><span className={splitCents === safeCents(draft.value) ? 'classification-split-ok' : 'receivable-sum--off'}>{money(splitCents)} de {money(safeCents(draft.value))}{splitCents < safeCents(draft.value) ? ` · faltam ${money(safeCents(draft.value) - splitCents)}` : splitCents > safeCents(draft.value) ? ` · passou ${money(splitCents - safeCents(draft.value))}` : ''}</span></div>
      </fieldset>
      : <div className="payable-supplier-field"><label>Classificação<ClassificationSelect classifications={classifications} use="payable" keep={kept} value={draft.classificationId} onChange={(id) => { setSuggested(false); change('classificationId', id) }} />{suggested && <small className="payable-hint">Sugerida pelo último lançamento deste fornecedor.</small>}</label><button type="button" className="payable-link" onClick={startSplit}>Dividir entre classificações</button></div>}
      <label>Número do documento / boleto / nota fiscal<input value={draft.documentNumber} maxLength={160} onChange={(event) => change('documentNumber', event.target.value)} /></label>
      {!treasury && <label>Data de emissão<input type="date" required value={draft.issueDate} onChange={(event) => change('issueDate', event.target.value)} /></label>}
      <label>{editingPlan ? 'Valor total do parcelamento' : 'Valor'}<MoneyInput aria-label={editingPlan ? 'Valor total do parcelamento' : 'Valor'} required positive value={draft.value} disabled={editingPlan} onChange={(value) => change('value', value)} />{editingPlan && <small className="payable-hint">Soma das parcelas: atualizada automaticamente quando o valor de uma parcela muda.</small>}</label>
      {treasury && <><label>Data do pagamento<input type="date" aria-label="Data do pagamento" required max={todayBahia()} value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
        <label>Forma de pagamento<select aria-label="Forma de pagamento" value={draft.method} onChange={(event) => setDraft({ ...draft, method: event.target.value })}>{Object.entries(settlementMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small className="payable-hint">A saída já entra como paga, sem precisar dar baixa.</small></label>
        <BankSelect value={draft.bankId} onChange={(bankId) => setDraft({ ...draft, bankId })} /></>}
      {!treasury && <><div className="payable-due-field"><label>Vencimento<input type="date" required value={draft.dueDate} disabled={structureLocked || Boolean(draft.cardId)} onChange={(event) => change('dueDate', event.target.value)} /></label>
        <CardField cards={cards} kept={source?.cardId} cardId={draft.cardId} invoice={draft.cardInvoice} automatic={cardOf(draft) && automaticOf(draft)} installments={draft.kind === 'installment'} takesCents={cardTakes} ownCents={cardOwn} disabled={busy} onChange={changeCard} /></div>
      <fieldset className="payable-type" disabled={structureLocked || edit && Boolean(source.groupId)}><legend>Tipo da conta</legend>{[['normal', 'Normal'], ['installment', 'Parcelada'], ['recurring', 'Recorrente']].map(([key, label]) => <label className="payable-radio" key={key}><input name={`${formId}-kind`} type="radio" checked={draft.kind === key} onChange={() => change('kind', key)} />{label}</label>)}</fieldset>
      {draft.kind === 'recurring' && <><label>Recorrência<select aria-label="Recorrência" value={draft.recurrence} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value, ahead: event.target.value === 'yearly' ? 1 : 11 })}><option value="monthly">Mensal</option><option value="yearly">Anual</option></select></label>
        {!edit && <label>Ocorrências futuras geradas agora<input type="number" aria-label="Ocorrências futuras geradas agora" aria-describedby={`${formId}-ahead`} min={0} required value={draft.ahead} onChange={(event) => change('ahead', event.target.value)} /><small id={`${formId}-ahead`} className="payable-hint">{aheadCount ? `Serão criadas ${aheadCount + 1} contas${valueCents ? ` de ${money(valueCents)}` : ''}${lastDue ? `, até ${dateLabel(lastDue)}` : ''}. Cada uma pode ser editada ou paga separadamente.` : 'Só esta conta; a próxima é oferecida após o pagamento.'}</small></label>}
      </>}
      {draft.kind === 'installment' && <section className="payable-installments"><label>Quantidade de parcelas<input type="number" min={1} required disabled={structureLocked} value={draft.count} onChange={(event) => change('count', Number(event.target.value))} /></label><InstallmentNumbering draft={draft} numbers={numbers} onChange={(patch) => setDraft({ ...draft, ...patch })} />{draft.installments.map((r, index) => <div className="payable-installment" key={index}><strong>{numbers[index]}/{planTotal}{settledAt(index) && <small className="payable-installment-paid">{ordered[index].payment ? 'Paga' : 'Baixa parcial'}</small>}</strong><label>Valor da parcela {numbers[index]}<MoneyInput aria-label={`Valor da parcela ${numbers[index]}`} required positive value={r.value} disabled={structureLocked && (!editingPlan || settledAt(index))} onChange={(value) => changeInstallment(index, 'value', value)} /></label><label>Vencimento da parcela {numbers[index]}<input type="date" required value={r.dueDate} disabled={Boolean(draft.cardId) || structureLocked && (!editingPlan || settledAt(index))} onChange={(event) => changeInstallment(index, 'dueDate', event.target.value)} /></label></div>)}<p className="payable-sum">Soma das parcelas: {installmentSum === null ? '—' : money(installmentSum)}</p>{structureLocked && <p className="payable-hint">Há parcela paga: ela continua como está. As parcelas em aberto podem mudar de valor e de vencimento; a quantidade de parcelas não muda.</p>}</section>}</>}
      <FilePicker files={files} setFiles={setFiles} disabled={busy} />{error && <p className="admin-tool-error" role="alert">{error}</p>}
      {duplicate && <DuplicateWarning duplicate={duplicate} edit={edit} onProceed={() => setConfirmingDuplicate(true)} />}
    </fieldset></form>
    {review && <PlanChangesConfirm changes={review} classifications={classifications} paidKept={structureLocked} onClose={() => setReview(null)} onConfirm={() => { setReview(null); submit(false, true) }} />}
    {confirmingDuplicate && duplicate && <DuplicateConfirm duplicate={duplicate} kind="payable" edit={edit} onClose={() => setConfirmingDuplicate(false)} onConfirm={confirmDuplicate} />}
    {creatingSupplier && <SupplierQuickForm initial={creatingSupplier} onClose={() => setCreatingSupplier(false)} onCreated={async (supplier) => { setNewSuppliers((rows) => [...rows, supplier]); setCreatingSupplier(false); chooseSupplier(supplier.id); await onSupplierCreated?.() }} />}
  </PayableModal>
}
