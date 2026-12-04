import { useEffect, useId, useRef, useState } from 'react'
import { Plus, Search, SlidersHorizontal, RotateCcw, Info, FileDown, Check, Pencil, Undo2, Trash2, Save, Link2, ArrowUpDown, ChevronLeft, ChevronRight, Download, Eye, Upload, FileUp } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import { PayableModal, FilePicker, FilePreview, previewable } from './PayableModal.jsx'
import { money, decimal, dateLabel, payableRequest, downloadBlob, uploadFiles, downloadFile } from './payablesApi.js'
import { todayBahia, cents, dueLabel, matchesSearch, shiftMonth, treasuryEntry, receivableDetailMatch, receivableKindLabels } from '../server/payableRules.js'
import MoneyInput from './MoneyInput.jsx'
import { InstallmentFields, withInstallments, installmentPayload } from './ReceivableInstallments.jsx'
import { numberingDraft } from './InstallmentNumbering.jsx'
import { amountOf, sumOf, dueShortcuts } from './financeFilters.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import ReceivableForecast from './ReceivableForecast.jsx'
import { upper } from './displayCase.js'
import BankSelect, { useBanks, bankOptionLabel } from './BankSelect.jsx'
import ClassificationSelect, { RevenueTermHint } from './ClassificationSelect.jsx'
import { byName } from './byName.js'
import './payables.css'
import { useListState, useResetOnChange } from './savedListState.js'
import DeleteAccountModal, { DeleteRowButton } from './DeleteAccountModal.jsx'
import ClientQuickForm from './ClientQuickForm.jsx'
import ExcelMenu from './ExcelMenu.jsx'
import BulkActionModal, { BulkActionButtons } from './BulkAccountActions.jsx'
import ReceivableInvoiceImport, { readInvoicePdf, invoiceDrafts } from './ReceivableInvoiceImport.jsx'
import { DuplicateWarning, DuplicateConfirm, duplicateOf } from './DuplicateAccount.jsx'

export const receiptMethods = { pix: 'Pix', boleto: 'Boleto', transfer: 'Transferência', card: 'Cartão', cash: 'Dinheiro' }
const statusText = { pending: 'Pendente', overdue: 'Vencido', received: 'Recebido' }
const historyLabels = { created: 'Conta criada', edited: 'Conta editada', received: 'Recebimento baixado', partial_received: 'Recebimento parcial', partial_reversed: 'Recebimento parcial estornado', reversed: 'Recebimento estornado', deleted: 'Conta excluída', status_changed: 'Status alterado', attachment_added: 'Anexo adicionado', attachment_removed: 'Anexo removido' }
const sortFields = [['id', 'ID'], ['customerName', 'Cliente'], ['documentNumber', 'Documento'], ['description', 'Descrição'], ['orderCode', 'Origem'], ['valueCents', 'Valor líquido'], ['dueDate', 'Vencimento'], ['installmentNumber', 'Parcela'], ['status', 'Status']]
const kinds = [['single', 'Parcela única'], ['installment', 'Recebimento parcelado'], ['recurring', 'Contrato recorrente']]
const documentLabel = (digits) => !digits ? '—' : digits.length === 14 ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
const safeCents = (value) => { try { return cents(value || '0') } catch { return 0 } }
// Same search as Contas a Pagar: text, value as typed in Brazil (gross or net of ISS) and the payer CPF/CNPJ.
const matches = (row, search) => [row.valueCents, amountOf(row)].some((valueCents) => matchesSearch({ id: row.id, supplierName: row.customerName, supplierDocument: row.customerDocument, description: row.description, documentNumber: row.documentNumber, orderCode: row.orderCode, valueCents }, search))
// The value column is the net one, so it sorts by it.
const sortValue = (row, key) => key === 'valueCents' ? amountOf(row) : row[key]
const initialFilters = () => ({ search: '', clientId: '', classificationId: '', bankId: '', kind: '', status: '', start: '', end: '' })
const beforeIssueMessage = 'A data prevista de recebimento não pode ser anterior à data de emissão.'

export function ReceivableStatus({ row }) {
  const warning = row.status === 'pending' && row.daysUntil <= 3
  return <span className={`payable-status payable-status--${row.status === 'received' ? 'paid' : warning ? 'soon' : row.status}`}><strong>{statusText[row.status]}</strong>{row.partialPaidCents ? <small>Parcial · saldo</small> : null}{!row.receipt && (row.daysUntil < 0 || warning) && <small>{dueLabel(row.daysUntil)}</small>}</span>
}

async function exportReceivables(body) {
  const response = await fetch('/api/receivables/export', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Falha ao exportar.')
  downloadBlob(await response.blob(), `gmac-${body.id || `contas-a-receber${body.variant === 'summary' ? '-resumo' : ''}`}.${body.format}`)
}

// `treasury` posts money already received (Tesouraria): the same account data, with the receipt date and
// the way of receiving in place of the expected date and the type.
export function ReceivableForm({ source, siblings = [], structureLocked: receivedStructure = false, treasury: asTreasury = false, clients, classifications = [], onClose, onSaved, onClientCreated }) {
  const formId = useId(), fromOrder = source?.origin === 'order', grouped = Boolean(source?.groupId), treasury = asTreasury || treasuryEntry(source), structureLocked = receivedStructure && !treasury
  // An OS (or an entry with interest or discount) has a value apart from what was received; the difference is interest or discount.
  const adjusted = treasury && Boolean(source) && (fromOrder || source.receipt?.interestCents > 0 || source.receipt?.discountCents > 0)
  const [draft, setDraft] = useState(() => source ? { clientId: source.clientId || '', customerName: source.customerName, customerDocument: source.customerDocument || '', description: source.description, documentNumber: source.documentNumber, issueDate: source.issueDate, value: decimal(grouped ? source.originalTotalCents : source.fullValueCents ?? source.valueCents), dueDate: grouped ? siblings[0]?.dueDate || source.dueDate : source.dueDate, kind: grouped ? 'installment' : source.kind === 'recurring' ? 'recurring' : 'single', recurrence: source.recurrence || 'monthly', ahead: 0, count: grouped ? siblings.length || source.installmentCount : 2, ...numberingDraft(source, siblings), installments: grouped ? siblings.map((row) => ({ value: decimal(row.fullValueCents ?? row.valueCents), dueDate: row.dueDate })) : [], iss: decimal(grouped ? siblings.reduce((sum, row) => sum + (row.fullIssCents ?? row.issCents ?? 0), 0) : source.fullIssCents ?? source.issCents ?? 0), date: source.receipt?.date || todayBahia(), method: source.receipt?.method || 'pix', bankId: source.receipt?.bankId || '', received: source.receipt ? decimal(source.receipt.finalCents) : '', classificationId: source.classificationId || '' } : { classificationId: '', clientId: '', customerName: '', customerDocument: '', description: '', documentNumber: '', issueDate: todayBahia(), value: '', dueDate: '', kind: 'single', recurrence: 'monthly', ahead: 11, count: 2, installments: [], iss: '', date: todayBahia(), method: 'pix', bankId: '', installmentStart: '1', installmentTotal: '' })
  const [files, setFiles] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [creatingClient, setCreatingClient] = useState(false), [newClients, setNewClients] = useState([])
  const dueInput = useRef(null)
  // A client registered here joins the list in its alphabetical place right away.
  const clientOptions = [...clients, ...newClients.filter((row) => !clients.some((item) => item.id === row.id))].sort(byName)
  const change = (key, value) => { const next = { ...draft, [key]: value }; setDraft(['value', 'dueDate', 'kind'].includes(key) ? withInstallments(next) : next) }
  const installment = !treasury && draft.kind === 'installment', recurring = !treasury && draft.kind === 'recurring'
  const valueLabel = installment ? 'Valor total' : adjusted ? fromOrder ? 'Valor da OS' : 'Valor da conta' : 'Valor'
  const valueCents = safeCents(draft.value), receivedCents = safeCents(draft.received), difference = receivedCents - valueCents, issCents = safeCents(draft.iss)
  // Expected receipt dates can never come before the issue date.
  const beforeIssue = Boolean(!treasury && draft.dueDate && draft.issueDate && draft.dueDate < draft.issueDate)
  // A possible duplicate keeps what was sent: "Lançar mesmo assim" confirms and sends it again. Any change to the form
  // drops it, so the confirmation never posts data other than what is on screen.
  const [duplicate, setDuplicate] = useState(null), [confirmingDuplicate, setConfirmingDuplicate] = useState(false)
  useEffect(() => { setError(''); setDuplicate(null) }, [draft])
  useEffect(() => { setDuplicate(null) }, [files])
  useEffect(() => { dueInput.current?.setCustomValidity(beforeIssue ? beforeIssueMessage : '') }, [beforeIssue])
  function chooseClient(id) { const client = clientOptions.find((row) => String(row.id) === String(id)); setDraft({ ...draft, clientId: id, customerName: client?.name || '', customerDocument: client?.document || '' }) }
  async function send(payload) {
    const result = await payableRequest(source ? `/receivables/${source.id}` : '/receivables', source ? 'PUT' : 'POST', payload)
    if (source && files.length) await uploadFiles('/receivables', files, result.item.id)
    await onSaved(result.item)
  }
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(''); setDuplicate(null)
    let payload
    try {
      if (installment && !structureLocked && draft.installments.reduce((sum, row) => sum + cents(row.value || '0'), 0) !== cents(draft.value)) throw new Error('A soma das parcelas deve ser exatamente igual ao valor total.')
      if (installment && draft.installments.some((row) => row.dueDate < draft.issueDate)) throw new Error('Nenhuma parcela pode ser prevista antes da data de emissão.')
      if (treasury && draft.date > todayBahia()) throw new Error('O recebimento não pode ter data futura.')
      if (!treasury && issCents >= valueCents && issCents) throw new Error('O ISS deve ser menor que o valor da conta.')
      const fileIds = source ? [] : await uploadFiles('/receivables', files)
      payload = { ...draft, ...(treasury ? { treasury: true, kind: 'single', count: 1, installments: undefined, ...(adjusted ? { received: draft.received } : {}) } : installmentPayload(draft)), ...(recurring ? { kind: 'recurring', ahead: Number(draft.ahead) || 0 } : {}), clientId: draft.clientId || undefined, fileIds }
      await send(payload)
    } catch (caught) { const found = duplicateOf(caught, payload); if (found) setDuplicate(found); else setError(caught.message) } finally { setBusy(false) }
  }
  async function confirmDuplicate() {
    await send({ ...duplicate.payload, allowDuplicate: true })
    setConfirmingDuplicate(false); setDuplicate(null)
  }
  const aheadCount = Number(draft.ahead) || 0, lastDue = draft.dueDate && aheadCount ? shiftMonth(draft.dueDate, aheadCount * (draft.recurrence === 'yearly' ? 12 : 1)) : null
  return <PayableModal title={source ? `Editar ${source.id}` : treasury ? 'Nova entrada' : 'Nova conta a receber'} className="payable-modal--form" wide busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" form={formId} type="submit" disabled={busy}><Save size={16} />{busy ? 'Salvando...' : treasury ? 'Salvar entrada' : 'Salvar conta'}</button></>}>
    <form id={formId} onSubmit={save} className="payable-form payable-entry-form"><fieldset disabled={busy}>
      {fromOrder ? <p className="payable-form-wide receivable-origin">Pagador da {source.orderCode}: <strong>{source.customerName}</strong>{source.customerDocument ? ` · ${documentLabel(source.customerDocument)}` : ''}</p> : <>
        <div className="payable-supplier-field payable-form-wide"><label>Cliente cadastrado<select aria-label="Cliente cadastrado" value={draft.clientId} onChange={(event) => chooseClient(event.target.value)}><option value="">Outro pagador (informar abaixo)</option>{clientOptions.map((row) => <option key={row.id} value={row.id}>{row.name}{row.city ? ` · ${upper(row.city)}` : ''}</option>)}</select></label><button type="button" className="payable-link" onClick={() => setCreatingClient(true)}>Cadastrar cliente</button></div>
        {!draft.clientId && <><label>Nome do pagador<input required maxLength={160} value={draft.customerName} onChange={(event) => change('customerName', event.target.value)} /></label><label>CPF/CNPJ do pagador<input inputMode="numeric" maxLength={18} value={draft.customerDocument} onChange={(event) => change('customerDocument', event.target.value.replace(/\D/g, ''))} /></label></>}
      </>}
      <label className="payable-form-wide">Descrição<textarea aria-label="Descrição" rows={1} maxLength={5000} value={draft.description} onChange={(event) => change('description', event.target.value)} /></label>
      <label>Classificação<ClassificationSelect classifications={classifications} use="receivable" keep={source?.classificationId ? [source.classificationId] : []} value={draft.classificationId} onChange={(id) => setDraft({ ...draft, classificationId: id })} /><RevenueTermHint classifications={classifications} value={draft.classificationId} onChange={(id) => setDraft({ ...draft, classificationId: id })} context={{ treasury, kind: draft.kind, issueDate: draft.issueDate, dueDate: draft.dueDate }} /></label>
      <label>Número do documento / boleto / nota fiscal<input maxLength={160} value={draft.documentNumber} onChange={(event) => change('documentNumber', event.target.value)} /></label>
      {!treasury && <><label>Data de emissão<input type="date" aria-label="Data de emissão" required value={draft.issueDate} onChange={(event) => change('issueDate', event.target.value)} /></label>
      <fieldset className="payable-type payable-form-wide" disabled={structureLocked}><legend>Tipo do recebimento</legend>{kinds.filter(([key]) => !source || key !== 'recurring' || draft.kind === 'recurring').map(([key, label]) => <label className="payable-radio" key={key}><input name={`${formId}-kind`} type="radio" checked={draft.kind === key} onChange={() => change('kind', key)} />{label}</label>)}</fieldset></>}
      <label>{valueLabel}<MoneyInput aria-label={valueLabel} required positive disabled={structureLocked} value={draft.value} onChange={(value) => change('value', value)} /></label>
      {!treasury && <><label>ISS retido (R$)<MoneyInput aria-label="ISS retido (R$)" disabled={structureLocked} value={draft.iss} onChange={(value) => setDraft({ ...draft, iss: value })} /><small className="payable-hint">{installment ? 'ISS total do documento, dividido entre as parcelas na proporção do valor.' : recurring ? 'ISS de cada ocorrência do contrato.' : 'Opcional: quando o cliente já informou quanto vai reter.'}</small></label>
        {issCents > 0 && <div className="payable-final payable-form-wide"><span>{money(valueCents)} − {money(issCents)} de ISS =</span><strong>{money(Math.max(0, valueCents - issCents))} líquido</strong></div>}</>}
      {treasury ? <><label>Data do recebimento<input type="date" aria-label="Data do recebimento" required max={todayBahia()} value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
        <label>Forma de recebimento<select aria-label="Forma de recebimento" value={draft.method} onChange={(event) => setDraft({ ...draft, method: event.target.value })}>{Object.entries(receiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small className="payable-hint">A entrada já fica como recebida, sem precisar dar baixa.</small></label>
        <BankSelect value={draft.bankId} onChange={(bankId) => setDraft({ ...draft, bankId })} />
        {adjusted && <><label>Valor recebido<MoneyInput aria-label="Valor recebido" required positive value={draft.received} onChange={(value) => setDraft({ ...draft, received: value })} /><small className="payable-hint">Se for diferente de {money(valueCents)}, a diferença é registrada como juros ou desconto.</small></label>
          <div className="payable-final payable-form-wide"><span>{money(valueCents)}{difference > 0 ? ` + ${money(difference)} de juros` : ''}{difference < 0 ? ` − ${money(-difference)} de desconto` : ''} =</span><strong>{money(receivedCents)}</strong></div></>}</>
        : <label>{installment ? 'Data da 1ª parcela' : 'Data prevista de recebimento'}<input ref={dueInput} type="date" aria-label={installment ? 'Data da 1ª parcela' : 'Data prevista de recebimento'} required min={draft.issueDate || undefined} disabled={structureLocked} value={draft.dueDate} onChange={(event) => change('dueDate', event.target.value)} />{beforeIssue && <small className="payable-hint receivable-sum--off">{beforeIssueMessage}</small>}</label>}
      {recurring && <><label>Recorrência<select aria-label="Recorrência" value={draft.recurrence} onChange={(event) => setDraft({ ...draft, recurrence: event.target.value, ahead: source ? 0 : event.target.value === 'yearly' ? 1 : 11 })}><option value="monthly">Mensal</option><option value="yearly">Anual</option></select></label>
        {!source && <label>Ocorrências futuras geradas agora<input type="number" aria-label="Ocorrências futuras geradas agora" aria-describedby={`${formId}-ahead`} min={0} required value={draft.ahead} onChange={(event) => change('ahead', event.target.value)} /><small id={`${formId}-ahead`} className="payable-hint">{aheadCount ? `Serão criadas ${aheadCount + 1} contas${safeCents(draft.value) ? ` de ${money(safeCents(draft.value))}` : ''}${lastDue ? `, até ${dateLabel(lastDue)}` : ''}. Cada uma pode ser editada ou recebida separadamente.` : 'Só esta conta.'}</small></label>}
      </>}
      {installment && <InstallmentFields draft={draft} setDraft={setDraft} minDate={draft.issueDate} disabled={structureLocked} siblings={grouped ? siblings : []} />}
      {structureLocked && <p className="payable-hint payable-form-wide">Há parcela recebida: valores, datas e parcelas ficam bloqueados. Estorne o recebimento para reestruturar o parcelamento.</p>}
      <FilePicker title="Anexos (NF, boleto, contrato)" files={files} setFiles={setFiles} disabled={busy} />
      {error && <p className="admin-tool-error payable-form-wide" role="alert">{error}</p>}
      {duplicate && <DuplicateWarning duplicate={duplicate} edit={Boolean(source)} onProceed={() => setConfirmingDuplicate(true)} />}
    </fieldset></form>
    {confirmingDuplicate && duplicate && <DuplicateConfirm duplicate={duplicate} kind="receivable" edit={Boolean(source)} onClose={() => setConfirmingDuplicate(false)} onConfirm={confirmDuplicate} />}
    {creatingClient &&<ClientQuickForm onClose={() => setCreatingClient(false)} onCreated={async (client) => { const option = { id: String(client.id), name: client.name, document: client.document }; setNewClients((rows) => [...rows, option]); setCreatingClient(false); setDraft((current) => ({ ...current, clientId: option.id, customerName: option.name, customerDocument: option.document })); await onClientCreated?.() }} />}
  </PayableModal>
}

export function ReceiptForm({ rows, bulk = false, onClose, onSaved }) {
  // The ISS registered with the account comes filled in; it can still be corrected to what was really withheld.
  const formId = useId(), total = rows.reduce((sum, row) => sum + row.valueCents, 0), expectedIss = rows.reduce((sum, row) => sum + (row.issCents || 0), 0)
  const [partial, setPartial] = useState(false)
  const [draft, setDraft] = useState({ date: todayBahia(), method: 'pix', bankId: '', interest: '', discount: '', iss: decimal(expectedIss), received: decimal(total - expectedIss), note: '', issMode: 'last', balanceDueDate: rows[0]?.dueDate || todayBahia() }), [files, setFiles] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const interest = safeCents(draft.interest), discount = safeCents(draft.discount), iss = safeCents(draft.iss)
  // Typing the amount actually received fills interest (received more) or discount (received less), after the ISS withheld.
  const adjust = (key, value) => { const next = { ...draft, [key]: value }; setDraft({ ...next, received: decimal(Math.max(0, total + safeCents(next.interest) - safeCents(next.discount) - safeCents(next.iss))) }) }
  // Recebimento parcial: only the amount received now; the balance stays open with the due date chosen here. Interest and discount wait for the final receipt. The ISS withheld leaves with this receipt or with the last one.
  const receivedNow = safeCents(draft.received), issNow = partial && draft.issMode === 'now' ? expectedIss : 0, portion = receivedNow + issNow
  const partialOk = partial && receivedNow > 0 && portion < total && total - portion > expectedIss - issNow
  const choose = (next) => { setPartial(next); setDraft({ ...draft, interest: '', discount: '', iss: decimal(expectedIss), received: next ? '' : decimal(total - expectedIss), issMode: 'last' }) }
  const receive = (value) => { const difference = safeCents(value) - (total - iss); setDraft({ ...draft, received: value, interest: difference > 0 ? decimal(difference) : '', discount: difference < 0 && value ? decimal(-difference) : '' }) }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const { received, issMode, balanceDueDate, ...body } = draft
      if (partial) {
        if (!partialOk) throw new Error(`Informe um valor maior que zero e que deixe saldo em aberto (a conta tem ${money(total - expectedIss)} líquidos). Para receber tudo, use a baixa total.`)
        await payableRequest(`/receivables/${rows[0].id}/partial`, 'POST', { date: body.date, method: body.method, bankId: body.bankId, note: body.note, received: draft.received, issMode, balanceDueDate, fileIds: await uploadFiles('/receivables', files) })
        await onSaved(true)
        return
      }
      if (bulk) await payableRequest('/receivables/bulk', 'POST', { action: 'receive', ids: rows.map((row) => row.id), date: body.date, method: body.method, bankId: body.bankId })
      else await payableRequest(`/receivables/${rows[0].id}/receive`, 'POST', { ...body, fileIds: await uploadFiles('/receivables', files) })
      await onSaved()
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title={bulk ? 'Confirmar recebimento em massa' : `${partial ? 'Baixa parcial' : 'Dar baixa'} · ${rows[0].id}`} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}><Check size={16} />{partial ? 'Confirmar recebimento parcial' : 'Confirmar recebimento'}</button></>}>
    <form id={formId} className="payable-form" onSubmit={submit}><fieldset disabled={busy}>
      {bulk && <><p>{rows.length} contas selecionadas · {money(total)}</p><div className="payable-bulk-list">{rows.map((row) => <div key={row.id}><strong>{row.id} · {row.customerName}</strong><span>{row.description || '—'}</span><span>{dateLabel(row.dueDate)} · {money(row.valueCents)}</span></div>)}</div></>}
      {!bulk && <div className="payable-mode" role="group" aria-label="Tipo de baixa"><button type="button" aria-pressed={!partial} onClick={() => choose(false)}>Baixa total</button><button type="button" aria-pressed={partial} onClick={() => choose(true)}>Baixa parcial</button></div>}
      <label>Data do recebimento<input type="date" required max={todayBahia()} value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
      <label>Forma de recebimento<select aria-label="Forma de recebimento" value={draft.method} onChange={(event) => setDraft({ ...draft, method: event.target.value })}>{Object.entries(receiptMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <BankSelect value={draft.bankId} onChange={(bankId) => setDraft({ ...draft, bankId })} />
      {partial && <><label>Valor recebido agora<MoneyInput aria-label="Valor recebido agora" required value={draft.received} onChange={(value) => setDraft({ ...draft, received: value })} /><small className="payable-hint">Valor líquido da conta: {money(total - expectedIss)}. Juros e desconto entram só no recebimento final.</small></label>
        {expectedIss > 0 && <fieldset className="payable-iss-mode"><legend>ISS retido ({money(expectedIss)})</legend><label><input type="radio" name="iss-mode" checked={draft.issMode === 'now'} onChange={() => setDraft({ ...draft, issMode: 'now' })} />Sai neste recebimento</label><label><input type="radio" name="iss-mode" checked={draft.issMode === 'last'} onChange={() => setDraft({ ...draft, issMode: 'last' })} />Sai no último recebimento</label></fieldset>}
        <label>Vencimento do saldo<input type="date" aria-label="Vencimento do saldo" required value={draft.balanceDueDate} onChange={(event) => setDraft({ ...draft, balanceDueDate: event.target.value })} /></label>
        <div className="payable-final"><span>{money(total)} − {money(portion)} desta baixa{issNow ? ` (${money(receivedNow)} recebidos + ${money(issNow)} de ISS)` : ''} = saldo que continua em aberto</span><strong>{money(Math.max(0, total - portion))}</strong></div></>}
      {!bulk && !partial && <><label>Valor recebido<MoneyInput aria-label="Valor recebido" required value={draft.received} onChange={receive} /><small className="payable-hint">Se for diferente de {money(total - iss)}, juros ou desconto são preenchidos automaticamente.</small></label>
        <div className="payable-adjustments payable-adjustments--three"><label>Juros (R$)<MoneyInput aria-label="Juros (R$)" value={draft.interest} disabled={discount > 0} onChange={(value) => adjust('interest', value)} /></label><label>Desconto (R$)<MoneyInput aria-label="Desconto (R$)" value={draft.discount} disabled={interest > 0} onChange={(value) => adjust('discount', value)} /></label><label>ISS (R$)<MoneyInput aria-label="ISS (R$)" value={draft.iss} onChange={(value) => adjust('iss', value)} /></label></div></>}
      {!partial && <div className="payable-final"><span>{money(total)}{interest ? ` + ${money(interest)} de juros` : ''}{discount ? ` − ${money(discount)} de desconto` : ''}{iss ? ` − ${money(iss)} de ISS` : ''} =</span><strong>{money(total + interest - discount - iss)}</strong></div>}
      {!bulk && <><label>Observação<textarea aria-label="Observação" rows={3} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label><FilePicker title="Comprovantes" files={files} setFiles={setFiles} disabled={busy} /></>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

function History({ rows }) {
  return <ol className="payable-history">{rows.map((row) => <li key={row.id}><div><strong>{historyLabels[row.type] || row.type}</strong><span>{row.accountId}</span></div><small>{new Date(row.at).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })} · {row.userName}</small>{row.reason && <p>{row.reason}</p>}{row.details?.name && <p>{row.details.name}</p>}{row.details?.text && <p>{row.details.text}</p>}{row.type === 'received' && <p>{money(row.details.finalCents)} · {dateLabel(row.details.date)} · {receiptMethods[row.details.method]}{row.details.bulk ? ' · Baixa em massa' : ''}{row.details.note ? ` · ${row.details.note}` : ''}</p>}{row.type === 'edited' && row.changes && ['valueCents', 'dueDate', 'description'].filter((key) => row.changes.before[key] !== row.changes.after[key]).map((key) => <p key={key}>{{ valueCents: 'Valor', dueDate: 'Vencimento', description: 'Descrição' }[key]}: {key === 'valueCents' ? money(row.changes.before[key]) : key === 'dueDate' ? dateLabel(row.changes.before[key]) : row.changes.before[key] || '—'} → {key === 'valueCents' ? money(row.changes.after[key]) : key === 'dueDate' ? dateLabel(row.changes.after[key]) : row.changes.after[key] || '—'}</p>)}</li>)}{!rows.length && <li>Nenhuma movimentação.</li>}</ol>
}

function ReasonForm({ title, onClose, onConfirm }) {
  const formId = useId(), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <PayableModal title={title} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}>Confirmar</button></>}><form id={formId} onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(''); try { await onConfirm(reason) } catch (caught) { setError(caught.message) } finally { setBusy(false) } }}>{onConfirm.length ? <label>Motivo<textarea required minLength={10} maxLength={1000} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} /></label> : <p>Esta ação não pode ser desfeita.</p>}{error && <p className="admin-tool-error" role="alert">{error}</p>}</form></PayableModal>
}

export function ReceivableDetails({ id, refreshVersion, onClose, onEdit, onReceive, onChanged, onOpen }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [confirm, setConfirm] = useState(null), [version, setVersion] = useState(0), [busy, setBusy] = useState(false), [preview, setPreview] = useState(null), [deleting, setDeleting] = useState(false)
  useEffect(() => { let active = true; payableRequest(`/receivables/${id}`).then((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) }); return () => { active = false } }, [id, version, refreshVersion])
  // An entry posted in Tesouraria stays received while it is corrected.
  const row = data?.item, received = Boolean(row?.receipt), grouped = Boolean(row?.groupId), locked = received && !treasuryEntry(row)
  const partialLocked = Boolean(row?.partialPaidCents)
  const actions = row ? [['edit', 'Editar', Pencil, locked || row.reconciled], ['receive', 'Dar baixa', Check, received], ['reverse', 'Estornar recebimento', Undo2, !received || row.reconciled], ['delete', 'Excluir', Trash2, !data.canDelete || row.reconciled], ['pdf', 'Gerar PDF individual', FileDown, busy]] : []
  async function run(fn) { setBusy(true); setError(''); try { await fn(); setVersion((v) => v + 1) } catch (caught) { setError(caught.message) } finally { setBusy(false) } }
  async function act(key) {
    if (key === 'edit') return onEdit(data)
    if (key === 'receive') return onReceive(row)
    if (key === 'pdf') return run(() => exportReceivables({ format: 'pdf', id: row.id }))
    if (key === 'delete') return setDeleting(true)
    setConfirm(key === 'reverse' ? { title: 'Estornar recebimento', onConfirm: async (reason) => { await payableRequest(`/receivables/${row.id}/reverse`, 'POST', { reason }); setConfirm(null); if (row.partialOf) { await onChanged(); onOpen(row.partialOf); return } setVersion((v) => v + 1); await onChanged() } } : null)
  }
  const files = row ? [...row.attachments, ...(row.receipt?.receipts || [])] : []
  return <PayableModal title={id} wide busy={busy} onClose={onClose} footer={row && <div className="payable-detail-actions">{actions.map(([key, label, Icon, disabled]) => <button type="button" className={`admin-tool-button ${key === 'receive' ? 'admin-tool-button--primary' : ''}`} key={key} disabled={disabled || busy} onClick={() => act(key)}><Icon size={15} />{label}</button>)}</div>}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}{!row ? !error && <p>Carregando conta...</p> : <>
      <section><h3>Dados principais</h3><dl className="payable-facts">{[['Cliente', row.customerName], ['CPF/CNPJ', documentLabel(row.customerDocument)], ['Descrição', row.description || '—'], ['Classificação', row.classificationName || 'Sem classificação'], ['Origem', `${row.orderCode ? row.origin === 'invoice' ? `NF-e da ${row.orderCode}` : `Conclusão da ${row.orderCode}` : row.treasury ? 'Tesouraria' : 'Lançamento manual'}${row.treasury ? ' · lançada já recebida' : ''}`], ...(row.orderCode ? [['Nº do pedido de compra', data.purchaseOrderNumber || 'Não informado'], ['Nota de entrada', data.entryInvoiceNumber || 'Não informada']] : []), ['Documento / boleto / NF', row.documentNumber || '—'], ['Emissão', dateLabel(row.issueDate)], [partialLocked ? 'Saldo em aberto' : 'Valor', money(row.valueCents)], ...(partialLocked ? [['Valor original', money(row.fullValueCents)], ['Já recebido em baixas parciais', money(row.partialPaidCents - (row.partialIssCents || 0))], ...(row.partialIssCents ? [['ISS já retido', money(row.partialIssCents)]] : [])] : []), ...(row.partialOf ? [['Baixa parcial de', row.partialOf]] : []), ...(row.issCents ? [['ISS retido previsto', money(row.issCents)], ['Valor líquido', money(row.valueCents - row.issCents)]] : []), ...(grouped ? [['Parcela', `${row.installmentNumber} de ${row.installmentCount}`], [row.realNumbering ? 'Valor das parcelas lançadas' : 'Valor total do acordo', money(row.originalTotalCents)]] : []), ...(row.kind === 'recurring' ? [['Tipo', `Contrato recorrente · ${row.recurrence === 'yearly' ? 'Anual' : 'Mensal'}${row.seriesId ? ` · ocorrência ${row.seriesIndex} de ${row.seriesCount}` : ''}`]] : []), ['Recebimento previsto', dateLabel(row.dueDate)], ['Status', `${statusText[row.status]}${partialLocked ? ' · Parcial' : ''}`], ['Conciliação bancária', row.reconciled ? 'Conciliada com o extrato' : 'Não conciliada']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {received && <><h3>Recebimento</h3><dl className="payable-facts">{[['Data', dateLabel(row.receipt.date)], ['Forma', receiptMethods[row.receipt.method]], ...(row.receipt.bankName ? [['Banco', row.receipt.bankName]] : []), ['Juros', money(row.receipt.interestCents)], ['Desconto', money(row.receipt.discountCents)], ['ISS', money(row.receipt.issCents || 0)], ['Valor recebido', money(row.receipt.finalCents)], ['Observação', row.receipt.note || '—']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></>}
        {data.partials?.length > 0 && <><h3>Recebimentos parciais</h3><div className="payable-siblings">{data.partials.map((part) => <button type="button" key={part.id} onClick={() => onOpen(part.id)}><strong>{part.id}</strong><span>{money(part.receipt.finalCents)} recebidos{part.issCents ? ` + ${money(part.issCents)} de ISS` : ''} · {dateLabel(part.receipt.date)}</span></button>)}</div></>}
        {row.partialOf && <p className="payable-muted">Esta conta é um recebimento parcial de <button type="button" className="payable-link" onClick={() => onOpen(row.partialOf)}>{row.partialOf}</button>. Estornar devolve o valor{row.issCents ? ' e o ISS' : ''} ao saldo dela.</p>}
        {grouped && <><h3>Parcelas do recebimento</h3><div className="payable-siblings">{data.siblings.map((part) => <button type="button" key={part.id} aria-current={part.id === row.id || undefined} onClick={() => onOpen(part.id)}><strong>{part.id} · {part.installmentNumber}/{part.installmentCount}</strong><span>{money(part.valueCents)} · {dateLabel(part.dueDate)} · {statusText[part.status]}</span></button>)}</div></>}
        {row.reconciled && <p className="payable-muted"><Link2 size={14} aria-hidden="true" /> Para editar, estornar ou excluir, desfaça antes a conciliação em Conciliação bancária.</p>}
      </section>
      <section><h3>Anexos</h3><ul className="payable-attachments">{files.map((file) => <li key={file.id}><span><strong>{file.name}</strong></span>{previewable(file) && <button type="button" className="payable-icon" aria-label={`Visualizar ${file.name}`} title="Visualizar" onClick={() => setPreview(file)}><Eye size={17} /></button>}<button type="button" className="payable-icon" aria-label={`Baixar ${file.name}`} title="Baixar arquivo" onClick={() => run(() => downloadFile(`/api/receivables/${id}/files/${file.id}`, file.name))}><Download size={17} /></button>{row.attachments.includes(file) && <button type="button" className="payable-icon" aria-label={`Excluir anexo ${file.name}`} title="Excluir anexo" disabled={locked || busy} onClick={() => run(() => payableRequest(`/receivables/${id}/files/${file.id}`, 'DELETE'))}><Trash2 size={17} /></button>}</li>)}</ul>{!files.length && <p className="payable-muted">Nenhum anexo.</p>}<label className={`admin-tool-button payable-upload-button ${locked ? 'is-disabled' : ''}`}><Upload size={16} />Adicionar anexos<input type="file" multiple hidden disabled={locked || busy} onChange={(event) => { const picked = [...event.target.files]; event.target.value = ''; run(() => uploadFiles('/receivables', picked, id)) }} /></label></section>
      <section><h3>Histórico</h3><History rows={data.history} /></section>
    </>}
    {confirm && <ReasonForm {...confirm} onClose={() => setConfirm(null)} />}
    {deleting && <DeleteAccountModal type="receivable" id={row.id} onClose={() => setDeleting(false)} onDeleted={async () => { setDeleting(false); await onChanged(); onClose() }} />}
    {preview && <FilePreview url={`/api/receivables/${id}/files/${preview.id}`} file={preview} onClose={() => setPreview(null)} />}
  </PayableModal>
}

export default function ReceivablesScreen(props) {
  const banks = useBanks()
  const [data, setData] = useState({ items: [], clients: [] }), [loading, setLoading] = useState(true), [error, setError] = useState(''), [version, setVersion] = useState(0)
  const [filters, setFilters] = useListState('receivables', 'filters', initialFilters), [advanced, setAdvanced] = useListState('receivables', 'advanced', false), [detailId, setDetailId] = useState(() => sessionStorage.getItem('gmac-receivable-open') || ''), [form, setForm] = useState(null), [receiving, setReceiving] = useState(null), [history, setHistory] = useState(null), [exporting, setExporting] = useState(false), [deleting, setDeleting] = useState(null), [importing, setImporting] = useState(null), [reading, setReading] = useState(''), [notice, setNotice] = useState('')
  const invoiceInput = useRef(null), [bulkAction, setBulkAction] = useState(null)
  const [page, setPage] = useListState('receivables', 'page', 1), [pageSize, setPageSize] = useListState('receivables', 'pageSize', 20), [sort, setSort] = useListState('receivables', 'sort', { key: 'dueDate', direction: 1 }), [selected, setSelected] = useState([])
  const [readReceivables] = useState(() => latestOnly(() => payableRequest('/receivables')))
  async function refresh() { const result = await readReceivables(setData); setVersion((v) => v + 1); setError(''); return result }
  useEffect(() => {
    let active = true
    const load = () => readReceivables((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) }).finally(() => { if (active) setLoading(false) })
    load(); const stopPolling = pollWhileVisible(load, 30000, ['finance'])
    // The bell opens a receivable directly.
    const open = (event) => { setDetailId(event.detail); sessionStorage.removeItem('gmac-receivable-open') }
    window.addEventListener('gmac-receivable-open', open); sessionStorage.removeItem('gmac-receivable-open')
    return () => { active = false; stopPolling(); window.removeEventListener('gmac-receivable-open', open) }
  }, [])
  useResetOnChange([filters, pageSize], () => { setPage(1); setSelected([]) })
  // A bank shows the receipts that entered it, whatever the situation filter.
  const inPeriod = (row) => (!filters.start || row.dueDate >= filters.start) && (!filters.end || row.dueDate <= filters.end) && matches(row, filters.search) && (!filters.bankId || row.receipt?.bankId === filters.bankId) && receivableDetailMatch(row, filters)
  const changeFilter = (key, value) => setFilters({ ...filters, [key]: value })
  // Clients that have accounts, for the Cliente filter.
  const clientOptions = [...new Map(data.items.filter((row) => row.clientId).map((row) => [String(row.clientId), row.customerName])).entries()].sort((left, right) => left[1].localeCompare(right[1], 'pt-BR'))
  const base = data.items.filter(inPeriod)
  const filtered = base.filter((row) => filters.status === 'all' || (filters.status ? row.status === filters.status : filters.bankId || row.status !== 'received')).sort((a, b) => { const av = sortValue(a, sort.key) ?? '', bv = sortValue(b, sort.key) ?? ''; return sort.direction * (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'pt-BR')) || a.id.localeCompare(b.id) })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(page, pages), visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const selection = data.items.filter((row) => selected.includes(row.id))
  const pageSelected = visible.length > 0 && visible.every((row) => selected.includes(row.id))
  const selectPage = (checked) => setSelected(checked ? [...new Set([...selected, ...visible.map((row) => row.id)])] : selected.filter((rowId) => !visible.some((row) => row.id === rowId)))
  const sortBy = (key) => setSort({ key, direction: sort.key === key ? -sort.direction : 1 })
  const totals = { pending: 0, overdue: 0, received: 0 }
  for (const row of data.items) totals[row.status] += amountOf(row)
  // Each PDF is read on its own; a file that fails does not stop the others and is listed with the pages not read.
  async function readInvoices(files) {
    if (!files.length) return
    setError(''); setNotice('')
    const results = [], problems = []
    for (const [index, file] of files.entries()) {
      setReading(files.length > 1 ? `Lendo ${index + 1} de ${files.length}...` : 'Lendo a nota...')
      try { const result = await readInvoicePdf(file); results.push(result); problems.push(...result.problems.map((item) => ({ ...item, source: result.source }))) } catch (caught) { problems.push({ source: file.name, page: null, message: caught.message }) }
    }
    setReading('')
    setImporting({ rows: invoiceDrafts(results, data.classifications || []), problems })
  }
  async function exportRows(format, ids, variant) { setExporting(true); setError(''); try { await exportReceivables({ format, filters, ids, variant }) } catch (caught) { setError(caught.message) } finally { setExporting(false) } }
  return <AdminWorkspace {...props} title="Contas a Receber">
    <div className="payable-heading-actions"><button type="button" className="payable-icon" title="Histórico geral" aria-label="Histórico geral" onClick={async () => { try { setHistory((await payableRequest('/receivables/history')).items) } catch (caught) { setError(caught.message) } }}><Info size={21} /></button><button className="admin-tool-button admin-tool-button--primary" onClick={() => setForm({})}><Plus size={17} />Nova conta a receber</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(reading)} title="Escolha um ou vários PDFs de NFS-e ou NF-e (DANFE); um PDF pode ter várias notas" onClick={() => invoiceInput.current.click()}><FileUp size={17} />{reading || 'Importar notas (PDF)'}</button><input ref={invoiceInput} type="file" accept=".pdf,application/pdf" multiple hidden aria-label="PDF das notas" onChange={(event) => { const files = [...event.target.files]; event.target.value = ''; readInvoices(files) }} /></div>
    {notice && <p className="bank-notice" role="status">{notice}</p>}
    {error && <p className="admin-tool-error" role="alert">{error}<button className="admin-tool-button" onClick={() => refresh().catch((caught) => setError(caught.message))}>Tentar novamente</button></p>}
    {loading ? <p>Carregando...</p> : <>
      <div className="receivable-summary">{[['pending', 'A receber (líquido)'], ['overdue', 'Vencido (líquido)'], ['received', 'Recebido']].map(([key, label]) => <article className={`payable-metric payable-metric--${key === 'received' ? 'paid' : key}`} key={key}><span>{label}</span><strong>{money(totals[key])}</strong><small>{data.items.filter((row) => row.status === key).length} contas</small></article>)}</div>
      <div className="payable-toolbar"><label className="payable-search"><Search size={18} /><input aria-label="Busca rápida" placeholder="ID, cliente, CNPJ, valor, descrição, documento ou OS" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} /></label><button className="admin-tool-button" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}><SlidersHorizontal size={16} />Filtros</button><button className="admin-tool-button" onClick={() => setFilters(initialFilters())}><RotateCcw size={16} />Limpar filtros</button><button className="admin-tool-button" disabled={exporting} onClick={() => exportRows('pdf')}><FileDown size={16} />PDF</button><ExcelMenu disabled={exporting} onExport={(variant) => exportRows('xlsx', undefined, variant)} /></div>
      <div className="payable-quick-filters"><div className="payable-status-filters" role="group" aria-label="Situação">{[['pending', 'Pendentes'], ['overdue', 'Vencidas'], ['received', 'Recebidas'], ['all', 'Todas']].map(([key, label]) => { const group = key === 'all' ? base : base.filter((row) => row.status === key); return <button className="admin-tool-button" aria-pressed={filters.status === key} key={key} onClick={() => setFilters({ ...filters, status: filters.status === key ? '' : key })}>{label}<span>{group.length}</span><small>{money(sumOf(group))}</small></button> })}</div>
        <div className="payable-status-filters payable-due-filters" role="group" aria-label="Vencimento"><span className="payable-quick-label" aria-hidden="true">Vencimento:</span>{dueShortcuts().map(([key, label, start, end]) => { const active = filters.start === start && filters.end === end; return <button className="admin-tool-button" aria-pressed={active} key={key} onClick={() => setFilters({ ...filters, start: active ? '' : start, end: active ? '' : end })}>{label}</button> })}</div></div>
      {advanced && <div className="payable-advanced"><label>Banco do recebimento<select aria-label="Banco do recebimento" value={filters.bankId} onChange={(event) => changeFilter('bankId', event.target.value)}><option value="">Todos</option>{(banks || []).map((bank) => <option key={bank.id} value={bank.id}>{bankOptionLabel(bank)}</option>)}</select></label><label>Cliente<select aria-label="Cliente" value={filters.clientId} onChange={(event) => changeFilter('clientId', event.target.value)}><option value="">Todos</option>{clientOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label><label>Classificação<ClassificationSelect classifications={data.classifications || []} use="receivable" required={false} placeholder="Todas" value={filters.classificationId} onChange={(id) => changeFilter('classificationId', id)} /></label><label className="payable-advanced-kind">Tipo do recebimento<select aria-label="Tipo do recebimento" value={filters.kind} onChange={(event) => changeFilter('kind', event.target.value)}><option value="">Todos</option>{Object.entries(receivableKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>Status<select aria-label="Status" value={filters.status} onChange={(event) => changeFilter('status', event.target.value)}><option value="">Pendentes e vencidas</option><option value="all">Todos</option><option value="pending">Pendente</option><option value="overdue">Vencido</option><option value="received">Recebido</option></select></label><label>Vencimento inicial<input type="date" value={filters.start} onChange={(event) => changeFilter('start', event.target.value)} /></label><label>Vencimento final<input type="date" min={filters.start} value={filters.end} onChange={(event) => changeFilter('end', event.target.value)} /></label></div>}
      {selected.length > 0 && <div className="payable-bulk-actions"><strong>{selection.length} selecionadas · {money(sumOf(selection))}</strong><button className="payable-link" onClick={() => setSelected(filtered.map((row) => row.id))}>Selecionar todas as contas do filtro atual ({filtered.length})</button><button className="admin-tool-button" disabled={!selection.length || selection.some((row) => row.receipt)} onClick={() => setReceiving({ rows: selection, bulk: true })}><Check size={15} />Dar baixa</button><BulkActionButtons disabled={!selection.length} onChoose={setBulkAction} /><button className="admin-tool-button" disabled={exporting} onClick={() => exportRows('pdf', selected)}><FileDown size={15} />PDF</button><ExcelMenu size={15} disabled={exporting} onExport={(variant) => exportRows('xlsx', selected, variant)} /></div>}
      <div className="payable-mobile-controls"><label>Ordenar por<select aria-label="Ordenar por" value={sort.key} onChange={(event) => setSort({ ...sort, key: event.target.value })}>{sortFields.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><button className="payable-icon" type="button" aria-label={sort.direction === 1 ? 'Ordem crescente; inverter ordenação' : 'Ordem decrescente; inverter ordenação'} title="Inverter ordenação" onClick={() => setSort({ ...sort, direction: -sort.direction })}><ArrowUpDown size={18} /></button><label className="payable-mobile-select"><input type="checkbox" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} />Selecionar contas da página</label></div>
      <div className="payable-table-scroll"><table className="payable-table receivable-table"><thead><tr><th><input type="checkbox" aria-label="Selecionar contas da página" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} /></th>{sortFields.map(([key, label]) => <th key={key} aria-sort={sort.key === key ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => sortBy(key)}>{label}<ArrowUpDown size={12} /></button></th>)}<th className="payable-actions-col"><span className="sr-only">Excluir</span></th></tr></thead><tbody>{visible.map((row) => <tr key={row.id} tabIndex={0} onClick={() => setDetailId(row.id)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setDetailId(row.id) }}><td onClick={(event) => event.stopPropagation()}><label className="payable-row-select"><input type="checkbox" aria-label={`Selecionar ${row.id}`} checked={selected.includes(row.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, row.id] : selected.filter((rowId) => rowId !== row.id))} /></label></td><td className="payable-id">{row.id}</td><td data-label="Cliente">{row.customerName}</td><td data-label="Documento" title="Documento / boleto / NF">{row.documentNumber || '—'}</td><td data-label="Descrição" title={row.description || undefined}><span className="receivable-description">{row.description || '—'}</span></td><td data-label="Origem">{row.orderCode || (row.treasury ? 'Tesouraria' : row.kind === 'recurring' ? 'Contrato' : 'Manual')}</td><td data-label="Valor líquido" className="payable-value" title={row.issCents && !row.receipt ? `${money(row.valueCents)} − ${money(row.issCents)} de ISS retido` : undefined}>{money(amountOf(row))}</td><td data-label="Vencimento">{dateLabel(row.dueDate)}</td><td data-label="Parcela">{row.groupId ? `${row.installmentNumber} de ${row.installmentCount}` : '—'}</td><td data-label="Status"><ReceivableStatus row={row} />{row.reconciled && <small className="receivable-reconciled"><Link2 size={12} aria-hidden="true" />Conciliada</small>}</td><td className="payable-actions-col"><DeleteRowButton id={row.id} onClick={() => setDeleting(row.id)} /></td></tr>)}{!visible.length && <tr><td colSpan={11} className="payable-empty">Nenhuma conta encontrada.</td></tr>}</tbody></table></div>
      <div className="payable-pagination"><span>{filtered.length} contas · {money(sumOf(filtered))}</span><label>Por página<select aria-label="Por página" value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>{[20, 50, 100, 500].map((n) => <option key={n}>{n}</option>)}</select></label><button className="payable-icon" title="Página anterior" aria-label="Página anterior" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={18} /></button><span>{currentPage} / {pages}</span><button className="payable-icon" title="Próxima página" aria-label="Próxima página" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={18} /></button></div>
      <ReceivableForecast rows={data.items} />
    </>}
    {detailId && <ReceivableDetails id={detailId} key={detailId} refreshVersion={version} onClose={() => setDetailId('')} onEdit={(detail) => { setDetailId(''); setForm({ source: detail.item, siblings: detail.siblings, structureLocked: detail.structureLocked }) }} onReceive={(row) => { setDetailId(''); setReceiving({ rows: [row], bulk: false }) }} onChanged={refresh} onOpen={setDetailId} />}
    {form && <ReceivableForm {...form} clients={data.clients} classifications={data.classifications || []} onClose={() => setForm(null)} onSaved={async (item) => { await refresh(); setForm(null); setDetailId(item.id) }} onClientCreated={() => refresh().catch(() => {})} />}
    {importing && <ReceivableInvoiceImport initialRows={importing.rows} problems={importing.problems} clients={data.clients} classifications={data.classifications || []} onClientCreated={() => refresh().catch(() => {})} onClose={async (saved) => { setImporting(null); if (saved) { setNotice(`${saved} ${saved === 1 ? 'nota lançada' : 'notas lançadas'} em Contas a Receber.`); await refresh().catch(() => {}) } }} onDone={async (saved) => { setImporting(null); setNotice(`${saved} ${saved === 1 ? 'nota lançada' : 'notas lançadas'} em Contas a Receber, com o PDF anexado.`); await refresh().catch(() => {}) }} />}
    {deleting && <DeleteAccountModal type="receivable" id={deleting} key={deleting} onClose={() => setDeleting(null)} onDeleted={async () => { setDeleting(null); setDetailId(''); await refresh() }} />}
    {receiving && <ReceiptForm {...receiving} onClose={() => setReceiving(null)} onSaved={async () => { const single = !receiving.bulk && receiving.rows[0].id; await refresh(); setReceiving(null); setSelected([]); if (single) setDetailId(single) }} />}
    {bulkAction && <BulkActionModal type="receivable" action={bulkAction} ids={selection.map((row) => row.id)} classifications={data.classifications || []} onClose={() => setBulkAction(null)} onDone={async () => { setBulkAction(null); setSelected([]); await refresh() }} />}
    {history && <PayableModal title="Histórico geral · Contas a Receber" wide onClose={() => setHistory(null)}><History rows={history} /></PayableModal>}
  </AdminWorkspace>
}
