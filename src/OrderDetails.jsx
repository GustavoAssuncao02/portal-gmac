import { useEffect, useId, useRef, useState } from 'react'
import './orderDetails.css'
import { stageCodeOf, stageLabel } from '../server/serviceStages.js'
import OrderEditModal, { OrderActionModal, orderEditDraft } from './OrderEditModal.jsx'
import { activeEmployeeNames, activeSessions } from '../server/operationSessions.js'
import { pieceWorkTimes, timeEditableEvents } from '../server/operationEventTime.js'
import { piecesText } from './pieceWorkText.js'
import { amountWithPercent, orderDiscountShare, orderDiscountValue, osValueOf, proposalCosts, hoursText, round2 } from '../server/proposalMath.js'
import { labelQuotePendingText } from '../server/labelQuoteRules.js'
import { pollWhileVisible } from './polling.js'
import { Info, Pencil, Plus, Trash2 } from 'lucide-react'
import PieceTrack, { workingStageKeys } from './PieceTrack.jsx'
import { UndoAcceptModal } from './DeclineProposalModal.jsx'
import DownloadLink from './DownloadLink.jsx'
import { cachedResource, decimal, downloadFile, payableRequest } from './payablesApi.js'
import { documentKind } from '../server/clientDocument.js'
import { offerRequesterNames, requestersLabel } from '../server/offerRequesters.js'
import { quantityWord } from '../server/quantityUnits.js'
import { currentServiceLocation, serviceLocations, serviceLocationTimes } from '../server/serviceLocation.js'
import { formatQuantity } from '../server/materialUnits.js'
import { SortableRows, SortHeader } from './RegistryList.jsx'
import { upper } from './displayCase.js'
import { backdropClose } from './dialogBackdrop.js'
import { PayableModal } from './PayableModal.jsx'
import MoneyInput from './MoneyInput.jsx'
import { quoteNumberOf } from '../server/workNumbers.js'
import { OrderSeparation } from './SeparationModals.jsx'
import QuoteHistoryModal, { QuoteHistoryButton, quoteModels } from './QuoteHistoryModal.jsx'
import { useClientCity } from './clientCity.js'
import { savePurchaseInfo, uploadPurchaseOrders } from './purchaseOrders.js'
import PurchaseOrderFields from './PurchaseOrderFields.jsx'
import { maxPurchaseOrders, purchaseOrderLabel, purchaseOrderNumbers, purchaseOrderText } from '../server/purchaseOrderNumbers.js'
import OrderInvoiceModal, { deferredText, OrderInvoiceCancelModal, OrderInvoiceReceivableModal, invoiceNotCompleted, invoiceTitle, receivablePending } from './OrderInvoiceModal.jsx'
import { OrderReceivableList, OrderReceivableModal, OrderReceivableRemoveModal, useOrderReceivables } from './OrderReceivables.jsx'
import { labelQuoteRequired } from '../server/labelQuoteRules.js'
import { isMultiItem, offerItemList, offerItemText, hasOwnTitle, workTitle } from '../server/offerItems.js'
import { activeInvoices, billedInParts, billedPieces, billingDeferred, isPartialInvoice, piecesText as billedText, piecesToBill, readyPieces } from '../server/partialBilling.js'
import { lockPageScroll } from './scrollLock.js'
import OrderProposals from './OrderProposals.jsx'
import { termOf } from '../server/executionTerm.js'
import { readBody } from './responseBody.js'
import './partialBilling.css'

const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// A plain day (the deadlines) is shown as it is; a moment, on its day in Bahia (from 21:00 on it is already the next day in UTC).
const date = (value) => value ? new Date(value).toLocaleDateString('pt-BR', { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : 'America/Bahia' }) : 'Não informado'
const number = (value) => Number(value || 0).toLocaleString('pt-BR')
const duration = (value) => {
  const seconds = Math.floor(Math.max(0, Number(value || 0)) / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')
}
const statusLabels = { waiting: 'Aguardando', running: 'Em execução', paused: 'Pausado', stage_done: 'Etapa concluída', finalizing: 'Finalizando', completed: 'Concluído' }
const eventLabels = { started: 'Início', resumed: 'Retomada', paused: 'Pausa', stage_completed: 'Etapa concluída', machine_changed: 'Troca de máquina', labor_service_changed: 'Troca de serviço de hora homem', resource_changed: 'Troca entre máquina e serviço', session_ended: 'Sessão encerrada na conclusão', stage_progress: 'Peças registradas', completed: 'Conclusão', completion_acknowledged: 'Conclusão confirmada no painel', admin_interrupted: 'Interrupção administrativa', stages_configured: 'Etapas configuradas', order_edited: 'OS editada', title_changed: 'Título da oferta alterado', order_reopened: 'OS reaberta', order_created: 'OS criada', attachment_added: 'Anexo incluído', purchase_order_added: 'Anexo administrativo adicionado', purchase_order_number: 'Nº do pedido de compra', entry_invoice_number: 'Nota de entrada',purchase_order_removed: 'Anexo administrativo removido', payable_event: 'Contas a pagar', receivable_event: 'Contas a receber', stage_changed: 'Troca de etapa', marked_atypical: 'Marcada como OS atípica', unmarked_atypical: 'Desmarcada como OS atípica', location_changed: 'Tipo de serviço alterado', attachment_removed: 'Anexo removido', invoice_added: 'NF-e anexada', invoice_removed: 'NF-e removida', invoice_cancelled: 'NF-e cancelada', invoice_reactivated: 'NF-e reativada', invoice_receivable: 'Conta a receber da NF-e', receivable_added: 'Conta a receber lançada', receivable_removed: 'Conta a receber excluída', return_note_added: 'Nota de retorno anexada', return_note_removed: 'Nota de retorno removida', extra_cost_added: 'Custo adicional incluído', extra_cost_edited: 'Custo adicional alterado', extra_cost_removed: 'Custo adicional excluído', label_hours_adjusted: 'Horas cobradas alteradas', label_materials_adjusted: 'Material consumido corrigido', label_quote_generated: 'Orçamento da etiqueta gerado', label_quote_approved: 'Orçamento da etiqueta salvo', label_quote_withdrawn: 'Etiqueta de volta para Não faturado', quote_changed: 'Cotação trocada', billing_deferred: 'Concluída sem faturar' }

const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })
// Operation times are typed and shown in Bahia time (UTC-3, without daylight saving time).
// Browsers drop zeroed seconds from a datetime-local value; both forms are handled.
const bahiaInput = (value) => new Date(new Date(value).getTime() - 3 * 3600000).toISOString().slice(0, 19).replace(/:00$/, '')
const bahiaInstant = (value) => new Date(`${value.length === 16 ? `${value}:00` : value}-03:00`).toISOString()

const fromCents = (cents) => currency(cents / 100)
const payableState = (row) => row.inactive ? 'Desativada' : row.payment ? 'Paga' : row.status === 'overdue' ? 'Vencida' : 'A pagar'

// Real cost of the OS: the cost planned in the proposal, with the material at what it really cost (stock price when it
// left, price paid when it was bought for the OS), plus the extra costs added here and the payables linked to it, compared
// with the OS price.
// The purchase of a material request of the OS is listed but already counted in the material.
const signedCents = (cents) => `${cents < 0 ? '−' : '+'} ${fromCents(Math.abs(cents))}`
function OrderCosts({ code, stamp }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    fetch(`/api/payables/order-costs/${encodeURIComponent(code)}`, { headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` } }).then(async (response) => {
      const body = await readBody(response)
      if (!response.ok) throw new Error(body.message || 'Não foi possível carregar os custos da OS.')
      if (active) { setData(body.item); setError('') }
    }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [code, version, stamp])
  const pending = Boolean(data?.labelQuotePending)
  const materialDelta = data ? data.materialCostCents - data.materialEstimatedCents : 0, extraCount = data?.extraCount ?? data?.payables.length ?? 0
  const launched = [materialDelta ? `${signedCents(materialDelta)} no material` : '', data?.extraCostCents ? `+ ${fromCents(data.extraCostCents)} de custos adicionais${data.pendingCostCents ? ` (${fromCents(data.pendingCostCents)} a pagar)` : ''}` : ''].filter(Boolean)
  const tone = !data || pending || data.marginPercent == null ? '' : data.marginCents < 0 ? 'negative' : data.marginPercent < data.expectedMarginPercent ? 'below' : 'ok'
  return <section className="os-section os-costs"><div className="os-section-heading"><h3>Custo real e margem</h3>{data && <span>{extraCount} {extraCount === 1 ? 'custo adicional' : 'custos adicionais'}</span>}</div>
    {error ? <p className="os-empty">{error}</p> : !data ? <p className="os-empty">Carregando custos...</p> : <>
      <Facts className="os-cost-facts" items={[
        ['Valor da OS', pending ? labelQuotePendingText : data.discount ? `${fromCents(data.valueCents)} (com ${String(data.discount).replace('.', ',')}% de desconto)` : fromCents(data.valueCents)], ['Custo previsto na proposta', fromCents(data.estimatedCostCents)],
        ['Material', `${fromCents(data.materialCostCents)} real`, materialDelta ? `Previsto ${fromCents(data.materialEstimatedCents)} · ${signedCents(materialDelta)} pela quantidade e pelo preço reais` : `Previsto ${fromCents(data.materialEstimatedCents)} · igual ao previsto`],
        ['Custos lançados', fromCents(data.costCents), launched.length ? `Previsto ${launched.join(' ')}` : 'Igual ao previsto na proposta'], ['Margem real', pending ? 'Calculada com o orçamento da etiqueta' : <span className={`order-margin order-margin--${tone}`}>{fromCents(data.marginCents)}{data.marginPercent == null ? '' : ` · ${String(data.marginPercent).replace('.', ',')}%`}</span>],
        ['Margem prevista', `${String(data.expectedMarginPercent).replace('.', ',')}%`], ['Recebimento do cliente', data.receivableCents ? `${fromCents(data.receivedCents)} recebido` : 'Nada lançado ainda', data.receivableCents ? `de ${fromCents(data.receivableCents)} lançado no contas a receber${data.receivableCents > data.receivedCents ? ` · faltam ${fromCents(data.receivableCents - data.receivedCents)}` : ' · tudo recebido'}` : 'O recebimento é programado no contas a receber quando a OS é concluída.'],
      ]} />
      {data.payables.length > 0 && <ul className="os-cost-list">{data.payables.map((row) => <li key={row.id}><div><strong>{row.id} · {row.supplierName}</strong><span>{row.description || row.classificationName}</span>{row.materialPurchase && <small>Compra do pedido de material: já está no custo do material</small>}</div><div><strong>{fromCents(row.payment ? row.payment.finalCents : row.valueCents)}</strong><span>{payableState(row)}</span></div></li>)}</ul>}
      <ExtraCosts code={code} items={data.extraCosts || []} empty={!data.payables.length} onChanged={() => setVersion((value) => value + 1)} />
    </>}
  </section>
}

// Custos adicionais typed here (2026-12-03): title and value. They lower the real margin and are not an account payable.
function ExtraCosts({ code, items, empty, onChanged }) {
  const [form, setForm] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const base = `/orders/${encodeURIComponent(code)}/extra-costs`
  async function run(task) {
    if (busy) return
    setBusy(true); setError('')
    try { await task(); setForm(null); onChanged() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const save = (event) => { event.preventDefault(); run(() => payableRequest(form.id ? `${base}/${form.id}` : base, form.id ? 'PUT' : 'POST', { title: form.title, value: form.value })) }
  const remove = (cost) => { if (window.confirm(`Excluir o custo "${cost.title}" desta OS?`)) run(() => payableRequest(`${base}/${cost.id}`, 'DELETE')) }
  const editor = form && <form className="os-extra-cost-form" onSubmit={save} aria-label={form.id ? 'Editar custo' : 'Adicionar custo'}>
    <label>Título<input required autoFocus maxLength={120} value={form.title} disabled={busy} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
    <label>Valor<MoneyInput aria-label="Valor do custo" required positive disabled={busy} value={form.value} onChange={(value) => setForm((current) => current && { ...current, value })} /></label>
    <div><button className="os-button" type="button" disabled={busy} onClick={() => { setForm(null); setError('') }}>Cancelar</button><button className="os-button os-extra-cost-save" type="submit" disabled={busy}>{busy ? 'Salvando...' : 'Salvar custo'}</button></div>
  </form>
  return <div className="os-extra-costs">
    {items.length > 0 && <ul className="os-cost-list">{items.map((cost) => <li key={cost.id}>{form?.id === cost.id ? editor : <>
      <div><strong>{cost.title}</strong><span>Incluído por {cost.by} em {moment(cost.at)}{cost.updatedBy ? ` · alterado por ${cost.updatedBy}` : ''}</span></div>
      <div><strong>{fromCents(cost.valueCents)}</strong><span className="os-extra-cost-actions"><button type="button" disabled={busy} title="Editar custo" aria-label={`Editar o custo ${cost.title}`} onClick={() => { setError(''); setForm({ id: cost.id, title: cost.title, value: decimal(cost.valueCents) }) }}><Pencil size={14} aria-hidden="true" /></button><button type="button" disabled={busy} title="Excluir custo" aria-label={`Excluir o custo ${cost.title}`} onClick={() => remove(cost)}><Trash2 size={14} aria-hidden="true" /></button></span></div>
    </>}</li>)}</ul>}
    {empty && !items.length && !form && <p className="os-empty">Nenhum custo adicional.</p>}
    {error && <p className="os-interrupt-error" role="alert">{error}</p>}
    {form && !form.id ? editor : <button className="os-button os-extra-cost-add" type="button" disabled={busy || Boolean(form)} onClick={() => { setError(''); setForm({ title: '', value: '' }) }}><Plus size={15} aria-hidden="true" />Adicionar custo</button>}
  </div>
}

// `action`: a small button beside the name of the field.
function Facts({ items, className = '' }) {
  return <dl className={`os-facts ${className}`}>{items.map(([label, value, detail, action]) => <div key={label}><dt>{label}{action}</dt><dd>{value ?? 'Não informado'}{detail && <small>{detail}</small>}</dd></div>)}</dl>
}

const manualTypes = [['start', 'Período de trabalho (início e pausa)'], ['pieces', 'Peças registradas'], ['pause', 'Pausa']]
const periodEnds = ['paused', 'stage_completed', 'completed', 'session_ended', 'admin_interrupted']
// A start typed in before the period form existed may still wait for its pause: only then the pause alone is offered.
const pendingManualStart = (items, employeeId) => Boolean(employeeId) && items.some((event) => event.manual && ['started', 'resumed'].includes(event.type) && String(event.employeeId) === String(employeeId) && !items.some((other) => other.sessionId === event.sessionId && periodEnds.includes(other.type)))
// Stage the employee was working on at a moment, from the starts and stage changes already in the history.
function stageAt(items, employeeId, value) {
  if (!employeeId || !value) return ''
  const time = Date.parse(bahiaInstant(value))
  return items.filter((event) => String(event.employeeId) === String(employeeId) && event.workStageKey && ['started', 'resumed', 'stage_changed'].includes(event.type) && Date.parse(event.at) <= time)
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at)).at(-1)?.workStageKey || ''
}

// The form starts on today: the beginning or the end of the working day, or now while that time has not come.
function todayAt(time) {
  const now = bahiaInput(Date.now()).slice(0, 16), value = `${now.slice(0, 10)}T${time}`
  return value < now ? value : now
}
const dayMoment = (type) => todayAt(type === 'start' ? '07:30' : '17:30')

// An operation the employee wrote down (e.g. a service outside without access to the portal) typed in by the
// administrator. Every field is a list of what is registered, so the record reads like the ones made on the operator screen.
function ManualOperationForm({ order, items, onSave, onCancel }) {
  const [options, setOptions] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(() => ({ at: dayMoment('start'), atTyped: false, endAt: dayMoment('end'), type: 'start', employeeId: '', stageKey: '', resource: '', quantity: '', reason: '' }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    fetch(`/api/operations/orders/${encodeURIComponent(order.code)}/manual-options`, { cache: 'no-store', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` } }).then(async (response) => {
      const body = await readBody(response)
      if (!response.ok) throw new Error(body.message || 'Não foi possível carregar as listas da operação.')
      if (active) setOptions(body)
    }).catch((caught) => { if (active) setLoadError(caught.message) })
    return () => { active = false }
  }, [order.code])
  const stages = options?.stages || []
  const stage = stages.find((item) => item.key === form.stageKey)
  const remaining = stage ? Math.max(0, options.quantity - stage.count) : 0
  const set = (changes) => {
    setError('')
    setForm((current) => {
      const next = { ...current, ...changes }
      if (next.type === 'pause' && !pendingManualStart(items, next.employeeId)) next.type = 'start'
      if ('at' in changes) next.atTyped = true
      else if (!next.atTyped && next.type !== current.type) next.at = dayMoment(next.type)
      // Pieces go to the stage the employee was on at that moment, as on the operator screen.
      if (next.type === 'pieces' && ('employeeId' in changes || 'at' in changes || 'type' in changes)) { const key = stageAt(items, next.employeeId, next.at); if (key) next.stageKey = key }
      if ('stageKey' in changes || 'type' in changes) next.quantity = ''
      // A stage planned in the offer decides the machine or labor service.
      if (next.type === 'start' && ('stageKey' in changes || 'type' in changes)) { const plan = stages.find((item) => item.key === next.stageKey)?.plan; next.resource = plan ? `${plan.type}:${plan.id}` : '' }
      return next
    })
  }
  async function submit(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    const split = form.resource.indexOf(':'), resourceType = form.resource.slice(0, split), resourceId = form.resource.slice(split + 1)
    try {
      await onSave({ type: form.type, at: bahiaInstant(form.at), employeeId: form.employeeId,
        ...(form.type === 'start' ? { endAt: bahiaInstant(form.endAt), reason: form.reason, stageKey: form.stageKey, machineId: resourceType === 'machine' ? resourceId : null, laborServiceId: resourceType === 'labor-service' ? resourceId : null } : {}),
        ...(form.type === 'pieces' ? { stageKey: form.stageKey, quantity: Number(form.quantity) } : {}),
        ...(form.type === 'pause' ? { reason: form.reason } : {}) })
    } catch (caught) {
      setError(caught.message || 'Não foi possível adicionar a operação. Tente novamente.')
      setSaving(false)
    }
  }
  const quantity = Number(form.quantity)
  const preview = form.type === 'pieces' && stage && quantity ? `${stage.name}: +${number(quantity)} peça(s), ${number(stage.count + quantity)}/${number(options.quantity)} no total` : ''
  return <form className="os-history-add" onSubmit={submit} aria-label="Adicionar operação" aria-busy={saving}>
    <p className="os-history-add-intro">Lance o período de trabalho (início e pausa) e depois as peças desse período.</p>
    {loadError ? <p className="os-interrupt-error" role="alert">{loadError}</p> : !options ? <p className="os-history-add-intro" role="status">Carregando listas...</p> : <>
      <div className="os-history-add-grid">
        <label>{form.type === 'start' ? 'Início' : 'Data e hora'}<input type="datetime-local" step="1" required value={form.at} max={bahiaInput(Date.now())} disabled={saving} onChange={(change) => set({ at: change.target.value })} /></label>
        <label>Operação<select required value={form.type} disabled={saving} onChange={(change) => set({ type: change.target.value })}>{manualTypes.filter(([key]) => key !== 'pause' || pendingManualStart(items, form.employeeId)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Responsável<select required value={form.employeeId} disabled={saving} onChange={(change) => set({ employeeId: change.target.value })}><option value="">Selecione o funcionário</option>{options.employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <fieldset className="os-history-add-details" disabled={saving}><legend>Detalhes</legend>
          {form.type !== 'pause' && <label>Etapa<select required value={form.stageKey} onChange={(change) => set({ stageKey: change.target.value })}><option value="">Selecione a etapa</option>{stages.map((item) => <option key={item.key} value={item.key}>{upper(item.name)}</option>)}</select></label>}
          {form.type === 'start' && <label>Máquina ou serviço<select value={form.resource} disabled={Boolean(stage?.plan)} onChange={(change) => set({ resource: change.target.value })}><option value="">Sem máquina ou serviço</option>
            {options.machines.length > 0 && <optgroup label="Máquinas">{options.machines.map((item) => <option key={item.id} value={`machine:${item.id}`}>{upper(item.name)}</option>)}</optgroup>}
            {options.laborServices.length > 0 && <optgroup label="Serviços de hora homem">{options.laborServices.map((item) => <option key={item.id} value={`labor-service:${item.id}`}>{upper(item.name)}</option>)}</optgroup>}
          </select>{stage?.plan && <small>Definido na oferta para esta etapa.</small>}</label>}
          {form.type === 'pieces' && <label>Quantidade<select required value={form.quantity} disabled={!stage || remaining < 1} onChange={(change) => set({ quantity: change.target.value })}><option value="">{stage && remaining < 1 ? 'Etapa completa' : 'Selecione'}</option>{Array.from({ length: remaining }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{value} {value === 1 ? 'peça' : 'peças'}</option>)}</select></label>}
          {form.type === 'start' && <label>Pausa (fim do período)<input type="datetime-local" step="1" required value={form.endAt} min={form.at || undefined} max={bahiaInput(Date.now())} onChange={(change) => set({ endAt: change.target.value })} /></label>}
          {['start', 'pause'].includes(form.type) && <label>Motivo da pausa<select required value={form.reason} onChange={(change) => set({ reason: change.target.value })}><option value="">Selecione o motivo</option>{options.pauseReasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}</select></label>}
        </fieldset>
      </div>
      {preview && <p className="os-history-add-preview">No histórico: <strong>{preview}</strong></p>}
    </>}
    {error && <p className="os-interrupt-error" role="alert">{error}</p>}
    <div className="os-history-add-actions"><button className="os-button" type="button" disabled={saving} onClick={onCancel}>Cancelar</button><button className="os-button os-history-add-save" type="submit" disabled={saving || !options}>{saving ? 'Salvando...' : 'Salvar operação'}</button></div>
  </form>
}

function OrderHistoryModal({ order, onClose, onEditTime, onAddEvent, Icon }) {
  const dialog = useRef(null)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [originalOpen, setOriginalOpen] = useState(null)
  const canEditTime = Boolean(onEditTime && sessionStorage.getItem('gmac-admin-token'))
  const canAdd = Boolean(onAddEvent && sessionStorage.getItem('gmac-admin-token'))
  const [adding, setAdding] = useState(false)
  const workTimes = pieceWorkTimes(items)
  async function addEvent(body) {
    await onAddEvent(body)
    setAdding(false)
    setRetry((value) => value + 1)
  }
  async function saveTime(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setEditing((current) => ({ ...current, error: '' }))
    try {
      await onEditTime(editing.id, bahiaInstant(editing.value))
      setEditing(null)
      setRetry((value) => value + 1)
    } catch (caught) {
      setEditing((current) => current && { ...current, error: caught.message || 'Não foi possível salvar o horário. Tente novamente.' })
    } finally { setSaving(false) }
  }
  function timeCell(event) {
    const label = eventLabels[event.type] || event.type
    if (editing?.id === event.id) return <form className="os-history-time-form" onSubmit={saveTime} aria-busy={saving}>
      <input type="datetime-local" step="1" required autoFocus aria-label={`Novo horário de ${label}`} value={editing.value} max={bahiaInput(Date.now())} disabled={saving} onChange={(change) => setEditing((current) => ({ ...current, value: change.target.value, error: '' }))} aria-invalid={Boolean(editing.error)} />
      <div><button className="os-button os-history-time-save" type="submit" disabled={saving || !editing.value || editing.value === editing.initial}>{saving ? 'Salvando...' : 'Salvar'}</button><button className="os-button" type="button" disabled={saving} onClick={() => setEditing(null)}>Cancelar</button></div>
      {editing.error && <p className="os-interrupt-error" role="alert">{editing.error}</p>}
    </form>
    const lastEdit = event.timeEdits?.at(-1)
    return <>
      <div className="os-history-time"><time dateTime={event.at}>{moment(event.at)}</time>{canEditTime && event.sessionId && timeEditableEvents.includes(event.type) && <button className="os-history-time-action" type="button" disabled={saving} aria-label={`Editar horário de ${label}`} title="Editar horário" onClick={() => { const value = bahiaInput(event.at); setEditing({ id: event.id, value, initial: value, error: '' }) }}><Icon name="edit" /></button>}</div>
      {event.originalAt && <div className="os-history-edited"><b>Horário editado</b><button className="os-history-time-action" type="button" aria-label={`Ver horário original de ${label}`} title="Ver horário original" aria-expanded={originalOpen === event.id} onClick={() => setOriginalOpen((current) => current === event.id ? null : event.id)}><Info size={15} aria-hidden="true" /></button></div>}
      {event.originalAt && originalOpen === event.id && <p className="os-history-original" role="note"><strong>Horário original: {moment(event.originalAt)}</strong>{lastEdit && <small>Editado por {lastEdit.adminName} em {moment(lastEdit.editedAt)}</small>}</p>}
      {event.manual && <div className="os-history-edited"><b className="os-history-manual">Lançamento manual</b><button className="os-history-time-action" type="button" aria-label={`Ver quem lançou ${label}`} title="Ver quem lançou" aria-expanded={originalOpen === `manual-${event.id}`} onClick={() => setOriginalOpen((current) => current === `manual-${event.id}` ? null : `manual-${event.id}`)}><Info size={15} aria-hidden="true" /></button></div>}
      {event.manual && originalOpen === `manual-${event.id}` && <p className="os-history-original os-history-manual-note" role="note"><strong>Lançado a partir das anotações do funcionário</strong><small>Por {event.manual.adminName} em {moment(event.manual.recordedAt)}</small></p>}
    </>
  }
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    const unlockScroll = lockPageScroll()
    return () => { element.close(); unlockScroll(); previousFocus?.focus({ preventScroll: true }) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    let fetching = false
    async function load() {
      if (fetching) return
      fetching = true
      try {
        const token = sessionStorage.getItem('gmac-admin-token')
        const response = await fetch(`/api/operations/orders/${encodeURIComponent(order.code)}/events`, { signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} })
        const data = await readBody(response)
        if (!response.ok) throw new Error(data.message || 'Não foi possível carregar o histórico.')
        if (!controller.signal.aborted) { setItems([...data.items].reverse()); setError('') }
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught.message)
      } finally {
        fetching = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    const stopPolling = pollWhileVisible(load, 10000, ['data', 'finance'])
    return () => { stopPolling(); controller.abort() }
  }, [order.code, retry])
  return <dialog ref={dialog} className="os-history-modal" aria-labelledby="os-history-title" onCancel={(event) => { event.preventDefault(); if (editing) { if (!saving) setEditing(null) } else if (adding) setAdding(false); else onClose() }} {...backdropClose(onClose)}>
    <header className="os-history-heading"><div><h2 id="os-history-title">Histórico de operações</h2><p>{order.code} · {upper(order.service)}</p></div><div className="os-history-heading-actions">{canAdd && <button className="os-button os-history-add-button" type="button" aria-expanded={adding} onClick={() => setAdding((value) => !value)}><Plus size={16} aria-hidden="true" />Adicionar operação</button>}<button className="os-icon-button" type="button" onClick={onClose} aria-label="Fechar histórico" title="Fechar histórico">{'\u00d7'}</button></div></header>
    <div className="os-history-content" aria-busy={loading}>
      {adding && <ManualOperationForm order={order} items={items} onSave={addEvent} onCancel={() => setAdding(false)} />}
      {error && <div className="os-history-error"><p role="alert">{error}</p><button className="os-button" type="button" onClick={() => { setLoading(true); setRetry((value) => value + 1) }}><Icon name="expand" />Tentar novamente</button></div>}
      {loading ? <p className="os-history-empty" role="status">Carregando operações...</p> : !error && !items.length ? <p className="os-history-empty">Nenhuma interação registrada.</p> : items.length > 0 && <>
        <p className="os-history-count" role="status">{items.length} {items.length === 1 ? 'operação registrada' : 'operações registradas'}</p>
        <div className="os-history-table-wrap"><SortableRows rows={items} columns={[{ key: "Data e hora", label: "Data e hora", value: (event) => event.at, numeric: true }, { key: "Operação", label: "Operação", value: (event) => eventLabels[event.type] || event.type }, { key: "Responsável", label: "Responsável", value: (event) => event.employeeName || 'Administrador' }, { key: "Detalhes", label: "Detalhes" }]}>{(sorted) => <table><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /><th>Detalhes</th></tr></thead><tbody>{sorted.rows.map((event) => <tr key={event.id}>
          <td>{timeCell(event)}</td><td><strong>{eventLabels[event.type] || event.type}</strong></td><td>{event.employeeName || 'Administrador'}{event.affectedEmployeeName && <small>Operador: {event.affectedEmployeeName}</small>}</td><td>{event.reason && <span>{event.reason}</span>}{event.workStageName && event.type !== 'stage_changed' && <span>Etapa: {event.workStageName}</span>}{event.stageName && <><span>{upper(event.stageName)}: {piecesText(event, workTimes.get(event.id))}</span><span>{number(event.stageTotal)}/{number(order.quantity)} no total</span></>}{event.details && <span>{Array.isArray(event.details) ? event.details.join(', ') : String(event.details)}</span>}{event.lines?.length > 0 && <ul className="os-history-changes">{event.lines.map((line) => <li key={line}>{line}</li>)}</ul>}{event.durationMs != null && <span>{event.type === 'machine_changed' ? 'Tempo na máquina anterior' : 'Tempo da sessão'}: {duration(event.durationMs)}</span>}{!event.reason && !event.stageName && !event.details && event.durationMs == null && '—'}</td>
        </tr>)}</tbody></table>}</SortableRows></div>
      </>}
    </div>
  </dialog>
}

function InterruptSessionModal({ order, onConfirm, onClose, Icon }) {
  const dialog = useRef(null)
  const submitting = useRef(false)
  const sessions = activeSessions(order.operation)
  const [reason, setReason] = useState('')
  const [sessionId, setSessionId] = useState(sessions.length === 1 ? sessions[0].id : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    element.querySelector('textarea').focus({ preventScroll: true })
    const unlockScroll = lockPageScroll()
    return () => { element.close(); unlockScroll(); previousFocus?.focus({ preventScroll: true }) }
  }, [])
  function close() {
    if (!submitting.current) onClose()
  }
  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    if (!sessionId) {
      setError('Selecione o funcionário cuja sessão será encerrada.')
      dialog.current.querySelector('select')?.focus()
      return
    }
    if (!reason.trim()) {
      setError('Informe a justificativa da interrupção.')
      dialog.current.querySelector('textarea').focus()
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await onConfirm(reason.trim(), sessionId)
      onClose()
    } catch (caught) {
      setError(caught.message || 'Não foi possível encerrar a sessão. Tente novamente.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="os-history-modal os-interrupt-modal" aria-labelledby="os-interrupt-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <header className="os-history-heading"><div><h2 id="os-interrupt-title">Encerrar sessão de trabalho</h2><p>{order.code} · {upper(order.service)}</p></div><button className="os-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fechar janela" title="Fechar janela">{'\u00d7'}</button></header>
    <form className="os-interrupt-form" onSubmit={submit} aria-busy={busy}>
      {sessions.length > 1 ? <><label htmlFor="os-interrupt-session">Funcionário <span>(obrigatório)</span></label><select id="os-interrupt-session" className="os-interrupt-session" value={sessionId} disabled={busy} onChange={(event) => { setSessionId(event.target.value); setError('') }}><option value="">Selecione o funcionário</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.employeeName}{session.machineName || session.laborServiceName ? ` · ${session.machineName || session.laborServiceName}` : ''}</option>)}</select></> : <p className="os-interrupt-operator">Operador: <strong>{sessions[0]?.employeeName || 'Não informado'}</strong></p>}
      <label htmlFor="os-interrupt-reason">Justificativa <span>(obrigatória)</span></label>
      <textarea id="os-interrupt-reason" autoFocus required maxLength={250} rows={4} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); setError('') }} aria-invalid={Boolean(error)} aria-describedby={error ? 'os-interrupt-error' : undefined} />
      {error && <p id="os-interrupt-error" className="os-interrupt-error" role="alert">{error}</p>}
      <footer className="os-interrupt-actions"><button className="os-button" type="button" onClick={close} disabled={busy}>Cancelar</button><button className="os-button os-interrupt-confirm" type="submit" disabled={busy}><Icon name="admins" />{busy ? 'Encerrando...' : 'Encerrar sessão'}</button></footer>
    </form>
  </dialog>
}

const authHeaders = () => { const token = window.sessionStorage.getItem('gmac-admin-token'); return token ? { Authorization: `Bearer ${token}` } : {} }
// Purchase orders used for billing: only the administrative portal shows them; operators never receive these files.
// An atypical OS (redone piece, broken machine…) is left out of the averages of material and time of its piece.
function AtypicalToggle({ order, onChanged }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [checked, setChecked] = useState(Boolean(order.atypical))
  useEffect(() => { setChecked(Boolean(order.atypical)) }, [order.atypical])
  const hint = 'OS atípica: o tempo das tarefas e o material desta OS não serão levados em consideração para cálculos futuros da peça.'
  async function change(event) {
    const next = event.target.checked
    setBusy(true); setError(''); setChecked(next)
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.code)}/atypical`, { method: 'PUT', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ atypical: next }) })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível salvar.')
      await onChanged?.()
    } catch (caught) { setChecked(!next); setError(caught.message) } finally { setBusy(false) }
  }
  return <div className="os-atypical"><label><input type="checkbox" checked={checked} disabled={busy} onChange={change} />OS atípica</label><span className="os-atypical-info" tabIndex={0} role="note" aria-label={hint}><Info size={14} aria-hidden="true" /><span className="os-atypical-tip" aria-hidden="true">{hint}</span></span>{error && <small role="alert">{error}</small>}</div>
}

// Days, hours and minutes, for the time an OS spent inside the company or outside.
const longDuration = (milliseconds) => {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60000), days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60)
  return [days && `${days} ${days === 1 ? 'dia' : 'dias'}`, (days || hours) && `${hours} h`, `${minutes % 60} min`].filter(Boolean).join(' ')
}

// Interno/Externo comes from the offer and can be switched here; the time in each one appears once it was switched.
function ServiceLocation({ order, onChanged }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [now, setNow] = useState(Date.now())
  const current = currentServiceLocation(order), times = serviceLocationTimes(order, now)
  const running = Boolean(times) && order.operation?.status !== 'completed'
  useEffect(() => { if (!running) return undefined; const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(timer) }, [running])
  async function change(location) {
    if (location === current || busy) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.code)}/location`, { method: 'PUT', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ location }) })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível alterar o tipo de serviço.')
      await onChanged?.()
      setNow(Date.now())
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const last = order.locationChanges?.at(-1)
  return <section className="os-section os-location"><div className="os-section-heading"><h3>Tipo de serviço</h3></div>
    <div className="os-location-options" role="radiogroup" aria-label="Tipo de serviço">{serviceLocations.map(([key, label]) => <label key={key} className={current === key ? 'is-selected' : ''}><input type="radio" name={`os-location-${order.code}`} checked={current === key} disabled={busy} onChange={() => change(key)} />{label}</label>)}</div>
    {times && <dl className="os-location-times">{serviceLocations.map(([key, label]) => <div key={key}><dt>Tempo como {label.toLowerCase()}</dt><dd>{longDuration(times[key])}</dd></div>)}</dl>}
    {times && <p className="os-purchase-hint">Contado desde a criação da OS{running ? '' : ' até a conclusão'}. {order.locationChanges.length} {order.locationChanges.length === 1 ? 'troca' : 'trocas'}; a última por {last.by} em {moment(last.at)}.</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>
}

// Files of the OS: download, add more and remove the ones attached by mistake.
function OrderAttachments({ order, onUpload, onChanged, Icon }) {
  const input = useRef(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  // The OS of one item of an offer with several: its own files and the ones of the whole offer, which all its OS have.
  const files = order.attachments || [], several = order.offerItem?.count > 1, shared = (file) => several && !file.itemId
  async function run(task) {
    setBusy(true); setError('')
    try { await task() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const upload = (list) => run(async () => { for (const file of list) { await onUpload(file) } })
  const remove = (file) => { if (window.confirm(`Remover o anexo "${file.name}" da OS?${shared(file) ? ' Ele vale para todos os itens e sai de todas as OS desta oferta.' : ''}`)) run(async () => { const response = await fetch(`/api/orders/${encodeURIComponent(order.code)}/attachments/${encodeURIComponent(file.id)}`, { method: 'DELETE', headers: authHeaders() }); if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível remover o anexo.'); await onChanged?.() }) }
  return <section className="os-section os-attachments os-order-attachments"><div className="os-section-heading"><h3>Anexos da OS</h3><span>{files.length} {files.length === 1 ? 'arquivo' : 'arquivos'}</span><button type="button" className="os-purchase-add" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Enviando...' : 'Adicionar anexo'}</button><input ref={input} type="file" multiple hidden aria-label="Arquivo da OS" onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) upload(list) }} /></div>
    {several && <p className="os-purchase-hint">Os anexos adicionados aqui ficam somente nesta OS. Anexos para todas as OS são adicionados em “Ver oferta”, na tela Ofertas e serviços.</p>}
    {files.length ? <ul>{files.map((file) => <li key={file.id}><DownloadLink className="os-attachment-download" url={`/api/offers/${order.offerId}/attachments/${file.id}`} name={file.name}><Icon name="orders" /><span>{file.name}{several && <small className="os-attachment-scope">{shared(file) ? 'Todos os itens' : `Item ${order.offerItem.index + 1}`}</small>}</span><Icon name="expand" /></DownloadLink><button type="button" className="os-purchase-remove" disabled={busy} aria-label={`Remover ${file.name}`} title="Remover" onClick={() => remove(file)}>×</button></li>)}</ul> : <p className="os-empty">Nenhum anexo.</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>
}

function PurchaseOrders({ order, onChanged, Icon }) {
  const input = useRef(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const files = order.purchaseOrders || [], base = `/api/orders/${encodeURIComponent(order.code)}/purchase-orders`
  async function run(task) {
    setBusy(true); setError('')
    try { await task(); await onChanged?.() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const check = async (response) => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível concluir a operação.'); return response }
  const upload = (list) => run(async () => { for (const file of list) { await check(await fetch(`${base}?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' }, body: file })) } })
  async function download(file) {
    setError('')
    try { const blob = await (await check(await fetch(`${base}/${file.id}`, { headers: authHeaders() }))).blob(); const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) } catch (caught) { setError(caught.message) }
  }
  const remove = (file) => { if (window.confirm(`Remover o anexo "${file.name}"?`)) run(async () => { await check(await fetch(`${base}/${file.id}`, { method: 'DELETE', headers: authHeaders() })) }) }
  return <section className="os-section os-attachments os-purchase-orders"><div className="os-section-heading"><h3>Anexos administrativos</h3><span>{files.length} {files.length === 1 ? 'arquivo' : 'arquivos'}</span><button type="button" className="os-purchase-add" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Enviando...' : 'Anexar documento'}</button><input ref={input} type="file" multiple hidden aria-label="Arquivo administrativo" onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) upload(list) }} /></div>
    <p className="os-purchase-hint">Documentos administrativos da OS, fora da operação (como o pedido de compra do faturamento). Visível somente para administradores e funcionários administrativos. A busca das listas de ofertas e serviços também procura por eles.</p>
    {files.length ? <ul>{files.map((file) => <li key={file.id}><button type="button" className="os-purchase-file" onClick={() => download(file)}><Icon name="orders" /><span>{file.name}</span><small>{file.uploadedBy ? `${file.uploadedBy} · ` : ''}{file.uploadedAt ? new Date(file.uploadedAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' }) : ''}</small></button><button type="button" className="os-purchase-remove" disabled={busy} aria-label={`Remover ${file.name}`} title="Remover" onClick={() => remove(file)}>×</button></li>)}</ul> : <p className="os-empty">Nenhum anexo administrativo.</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>
}

// NF-e: the third kind of attachment, the PDF of the invoice issued for the service (server/orderInvoices.js). Imported
// only once every piece is done; each note becomes the account receivable of the OS and, while the OS waits for its
// NF-e, it concludes the OS. Administrators and administrative employees only, like the administrative attachments.
// An NF-e attached without an account receivable (a PDF the portal could not read, 2026-11-30) shows "Conta a receber
// pendente" and "Gerar conta a receber"; the accounts of each NF-e come from the server (they may be deleted elsewhere).
// Faturamento em partes (2026-12-05, server/partialBilling.js): while the OS is in progress, "Faturar peças prontas (N)" bills
// the pieces that already passed every stage; the bar shows them beside the ones still in production.
// Cancelar / Reativar (2026-12-18): a note never leaves the OS; cancelled, it stays in the list, to download, without counting.
// Lançar conta a receber (2026-12-23, src/OrderReceivables.jsx): the accounts agreed apart from the note, listed below it.
function OrderInvoices({ order, onChanged, Icon }) {
  const [open, setOpen] = useState(false), [cancelling, setCancelling] = useState(null), [reactivating, setReactivating] = useState(''), [generating, setGenerating] = useState(null), [error, setError] = useState('')
  const [billing, setBilling] = useState(false), [posting, setPosting] = useState(false), [removing, setRemoving] = useState(null), typed = useOrderReceivables(order)
  const operation = order.operation
  const inProgress = Boolean(operation) && operation.status !== 'completed' && !order.labelQuote
  const toBill = inProgress ? piecesToBill(order, operation) : 0, billed = billedPieces(order), ready = inProgress ? readyPieces(order, operation) : 0
  const showParts = inProgress && (toBill > 0 || billed > 0)
  const [views, setViews] = useState({})
  const files = order.invoices || [], valid = activeInvoices(order).length, cancelled = files.length - valid, skipped = order.invoiceSkipped && !valid ? order.invoiceSkipped : null, deferred = billingDeferred(order)
  const stamp = files.map((file) => `${file.id}:${file.cancelledAt || ''}:${(file.receivableIds || []).join('.')}`).join('|')
  useEffect(() => {
    if (!stamp) { setViews({}); return undefined }
    let alive = true
    payableRequest(`/orders/${encodeURIComponent(order.code)}/invoices`).then((result) => { if (alive) setViews(Object.fromEntries(result.invoices.map((item) => [item.id, item]))) }).catch(() => {})
    return () => { alive = false }
  }, [order.code, stamp])
  function start() {
    setError('')
    if (order.operation?.status !== 'completed') return setError(invoiceNotCompleted)
    if (order.labelQuote?.pending) return setError(labelQuoteRequired)
    setOpen(true)
  }
  function generate(file) {
    setError('')
    // The note of a billing in parts has its account while the OS is still in progress.
    if (!file.partial && order.operation?.status !== 'completed') return setError(invoiceNotCompleted)
    if (order.labelQuote?.pending) return setError(labelQuoteRequired)
    setGenerating(file)
  }
  async function reactivate(file) {
    setReactivating(file.id); setError('')
    try { await payableRequest(`/orders/${encodeURIComponent(order.code)}/invoices/${encodeURIComponent(file.id)}/reactivate`, 'POST', {}); await onChanged?.() } catch (caught) { setError(caught.message) } finally { setReactivating('') }
  }
  const download = (file) => { setError(''); downloadFile(`/api/orders/${encodeURIComponent(order.code)}/invoices/${encodeURIComponent(file.id)}`, file.name).catch((caught) => setError(caught.message)) }
  return <section className="os-section os-attachments os-invoices"><div className="os-section-heading"><h3>NF-e</h3><span>{valid} {valid === 1 ? 'nota' : 'notas'}{cancelled > 0 ? ` · ${cancelled} ${cancelled === 1 ? 'cancelada' : 'canceladas'}` : ''}</span><div className="os-invoice-buttons"><button type="button" className="os-purchase-add" aria-haspopup="dialog" onClick={start}>Importar NF-e</button><button type="button" className="os-purchase-add" aria-haspopup="dialog" onClick={() => { setError(''); setPosting(true) }}>Lançar conta a receber</button>{toBill > 0 && <button type="button" className="os-purchase-add os-bill-ready" aria-haspopup="dialog" onClick={() => { setError(''); setBilling(true) }}>Faturar peças prontas ({toBill})</button>}</div></div>
    {toBill > 0 ? <p className="os-purchase-hint">PDF da NF-e emitida para o serviço. Com a OS concluída, use <strong>Importar NF-e</strong>. Antes disso, <strong>Faturar peças prontas</strong> fatura só as peças que já passaram por todas as etapas, e a OS continua em andamento com as outras. <strong>Lançar conta a receber</strong> registra entradas e parcelas combinadas com o cliente. Visível somente para administradores e funcionários administrativos.</p>
      : <p className="os-purchase-hint">PDF da NF-e emitida para o serviço. Só pode ser importada com a OS concluída; cada nota gera a conta a receber da OS. <strong>Lançar conta a receber</strong> registra entradas e parcelas combinadas com o cliente, em qualquer momento da OS. Visível somente para administradores e funcionários administrativos.</p>}
    {showParts && <div className="os-billing-parts"><PieceTrack count={ready} quantity={order.quantity} working={false} label="Peças prontas" className="os-billing-parts-track" /><span>{[`${toBill} ${toBill === 1 ? 'pronta' : 'prontas'} para faturar`, billed ? `${billed} ${billed === 1 ? 'faturada' : 'faturadas'}` : '', `${Math.max(0, Number(order.quantity) - ready)} em produção`].filter(Boolean).join(' · ')}</span></div>}
    {deferred && <p className="order-invoice-deferred">{deferredText(deferred)}</p>}
    {skipped && <p className="os-invoice-skipped">Concluída sem NF-e{skipped.by ? ` por ${skipped.by}` : ''}{skipped.at ? ` em ${new Date(skipped.at).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}` : ''}: nenhuma conta a receber foi gerada.</p>}
    {files.length ? <ul>{files.map((file) => <li key={file.id} className={file.cancelledAt ? 'os-invoice--cancelled' : undefined}><button type="button" className="os-purchase-file" onClick={() => download(file)}><Icon name="orders" /><span>{invoiceTitle(file)}</span><small>{isPartialInvoice(file, order) ? `Faturamento parcial: ${billedText(file.pieces)} · ` : ''}{file.uploadedBy ? `${file.uploadedBy} · ` : ''}{file.uploadedAt ? new Date(file.uploadedAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' }) : ''}</small></button>{receivablePending(views[file.id]) && !typed.covered && <span className="os-invoice-pending"><em>Conta a receber pendente</em><button type="button" className="os-purchase-add" aria-haspopup="dialog" aria-label={`Gerar conta a receber de ${invoiceTitle(file)}`} onClick={() => generate(file)}>Gerar conta a receber</button></span>}{file.cancelledAt ? <><span className="os-invoice-pending os-invoice-cancelled"><em>Cancelada</em><small>{file.cancelledBy ? `por ${file.cancelledBy} ` : ''}em {new Date(file.cancelledAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}</small></span><button type="button" className="os-invoice-action" aria-label={`Reativar ${invoiceTitle(file)}`} disabled={Boolean(reactivating)} onClick={() => reactivate(file)}>{reactivating === file.id ? 'Reativando...' : 'Reativar'}</button></>
      : <button type="button" className="os-invoice-action os-invoice-action--cancel" aria-haspopup="dialog" aria-label={`Cancelar ${invoiceTitle(file)}`} disabled={Boolean(reactivating)} onClick={() => { setError(''); setCancelling(file) }}>Cancelar</button>}</li>)}</ul> : !skipped && <p className="os-empty">Nenhuma NF-e.</p>}
    <OrderReceivableList items={typed.items} onRemove={(item) => { setError(''); setRemoving(item) }} />
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {open && <OrderInvoiceModal code={order.code} onClose={() => setOpen(false)} onDone={async () => { setOpen(false); await onChanged?.() }} />}
    {posting && <OrderReceivableModal code={order.code} onClose={() => setPosting(false)} onDone={async (_item, accounts) => { typed.setAccounts(accounts); setPosting(false); await onChanged?.() }} />}
    {removing && <OrderReceivableRemoveModal code={order.code} item={removing} onClose={() => setRemoving(null)} onDone={async (accounts) => { typed.setAccounts(accounts); setRemoving(null); await onChanged?.() }} />}
    {billing && <OrderInvoiceModal code={order.code} partial onClose={() => setBilling(false)} onDone={async () => { setBilling(false); await onChanged?.() }} />}
    {cancelling && <OrderInvoiceCancelModal code={order.code} file={cancelling} onClose={() => setCancelling(null)} onDone={async () => { setCancelling(null); await onChanged?.() }} />}
    {generating && <OrderInvoiceReceivableModal code={order.code} file={generating} onClose={() => setGenerating(null)} onDone={async () => { setGenerating(null); await onChanged?.() }} />}
  </section>
}

// Nota de retorno (2026-12-04, server/orderInvoices.js): the invoice that sends back what the client sent, when there is
// one. An attachment of its own beside the NF-e, kept with its number (read from the PDF when possible, always editable),
// which shows below the code of the OS on the office panels. It generates no account. Same people as the NF-e.
const returnNoteNumbers = (order) => [...new Set((order.returnNotes || []).map((note) => note.number).filter(Boolean))].join(', ')
const returnNotesBase = (code) => `/api/orders/${encodeURIComponent(code)}/return-notes`
async function returnNoteRequest(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...authHeaders(), ...(options.headers || {}) } })
  const result = await readBody(response, options.method)
  if (!response.ok) throw new Error(result.message || 'Não foi possível concluir a operação.')
  return result
}
const fileBody = (file) => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })

function ReturnNotes({ order, onChanged, Icon }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const notes = order.returnNotes || []
  const download = (note) => { setError(''); downloadFile(`${returnNotesBase(order.code)}/${encodeURIComponent(note.id)}`, note.name).catch((caught) => setError(caught.message)) }
  async function remove(note) {
    if (!window.confirm(`Remover a nota de retorno ${note.number} da OS?`)) return
    setBusy(true); setError('')
    try { await returnNoteRequest(`${returnNotesBase(order.code)}/${encodeURIComponent(note.id)}`, { method: 'DELETE' }); await onChanged?.() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <section className="os-section os-attachments os-return-notes"><div className="os-section-heading"><h3>Nota de retorno</h3><span>{notes.length} {notes.length === 1 ? 'nota' : 'notas'}</span><button type="button" className="os-purchase-add" aria-haspopup="dialog" disabled={busy} onClick={() => { setError(''); setOpen(true) }}>Anexar nota de retorno</button></div>
    <p className="os-purchase-hint">Nota fiscal de retorno do material do cliente, quando houver. Não gera conta a receber; o número aparece abaixo do código da OS nos painéis. Visível somente para administradores e funcionários administrativos.</p>
    {notes.length ? <ul>{notes.map((note) => <li key={note.id}><button type="button" className="os-purchase-file" onClick={() => download(note)}><Icon name="orders" /><span>Nota de retorno {note.number}</span><small>{note.name}{note.uploadedBy ? ` · ${note.uploadedBy}` : ''}{note.uploadedAt ? ` · ${new Date(note.uploadedAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}` : ''}</small></button><button type="button" className="os-purchase-remove" disabled={busy} aria-label={`Remover nota de retorno ${note.number}`} title="Remover" onClick={() => remove(note)}>×</button></li>)}</ul> : <p className="os-empty">Nenhuma nota de retorno.</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {open && <ReturnNoteModal order={order} onClose={() => setOpen(false)} onSaved={async () => { setOpen(false); await onChanged?.() }} />}
  </section>
}

// The number, always required, comes first and then the file (2026-12-12: below the file it went unseen). Choosing a PDF
// fills the number in when the portal can read it (a DANFE) and nothing was typed; it can be changed.
function ReturnNoteModal({ order, onSaved, onClose }) {
  const formId = useId(), [file, setFile] = useState(null), [number, setNumber] = useState(''), [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), typed = useRef(false)
  const numberInput = useRef(null), [missing, setMissing] = useState(false), fromFile = Boolean(number) && !typed.current
  async function choose(chosen) {
    setFile(chosen); setError(''); setMissing(false)
    if (typed.current) return
    // The number read from the file chosen before does not stay with another one.
    setNumber('')
    if (!chosen) return
    setReading(true)
    try { const result = await returnNoteRequest(`${returnNotesBase(order.code)}/read?name=${encodeURIComponent(chosen.name)}`, fileBody(chosen)); if (!typed.current && result.number) setNumber(result.number) } catch { /* the number is typed */ } finally { setReading(false) }
  }
  async function submit(event) {
    event.preventDefault()
    if (!number.trim()) { setMissing(true); numberInput.current?.focus(); return setError('Informe o número da nota de retorno.') }
    if (!file) return setError('Selecione o arquivo da nota de retorno.')
    setBusy(true); setError('')
    try { await returnNoteRequest(`${returnNotesBase(order.code)}?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}&number=${encodeURIComponent(number.trim())}`, fileBody(file)); await onSaved?.() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title="Nota de retorno" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy || reading}>{busy ? 'Salvando...' : 'Salvar'}</button></>}>
    <p><strong>{order.code} · {upper(order.service)}</strong></p>
    <form id={formId} className="payable-form" onSubmit={submit}><fieldset disabled={busy}>
      <div className="os-return-number"><label htmlFor={`${formId}-number`}>Número da nota de retorno (obrigatório)</label>
        <input id={`${formId}-number`} ref={numberInput} autoFocus autoComplete="off" value={number} maxLength={60} aria-required="true" aria-invalid={missing} aria-describedby={fromFile ? `${formId}-read` : undefined} onChange={(event) => { typed.current = Boolean(event.target.value.trim()); setNumber(event.target.value); setMissing(false); setError('') }} placeholder={reading ? 'Lendo o número do PDF...' : 'Digite o número da nota'} />
        {fromFile && <small id={`${formId}-read`}>Número lido do arquivo. Confira antes de salvar.</small>}</div>
      <label>Arquivo da nota de retorno (obrigatório)<input type="file" onChange={(event) => choose(event.target.files[0] || null)} /></label>
    </fieldset></form>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// Pedido de compra e nota de entrada: what the acceptance left pending is filled in here; the files go to "Anexos
// administrativos". A number erased on an OS that had one removes it. The OS may have more than one purchase order;
// `focus`: 'purchase', 'entry' or 'add', which opens with one more field for another purchase order.
function PurchaseInfoModal({ order, focus, onSaved, onClose }) {
  const formId = useId(), [purchaseOrders, setPurchaseOrders] = useState(() => [...purchaseOrderNumbers(order.purchaseOrderNumber), ...(focus === 'add' ? [''] : [])]), [entryInvoice, setEntryInvoice] = useState(order.entryInvoiceNumber || '')
  const [files, setFiles] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), numbers = useRef(null)
  // The window takes the focus when it opens (showModal): the cursor goes to the field right after it. The last one is the nota.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { const fields = numbers.current?.querySelectorAll('input') || []; fields[focus === 'entry' ? fields.length - 1 : focus === 'add' ? fields.length - 2 : 0]?.focus() })
    return () => cancelAnimationFrame(frame)
  }, [])
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await savePurchaseInfo(order.code, { purchaseOrderNumber: purchaseOrderText(purchaseOrders), entryInvoiceNumber: entryInvoice.trim() }); if (files.length) await uploadPurchaseOrders(order.code, files); await onSaved?.(); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title="Pedido de compra e nota de entrada" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}>{busy ? 'Salvando...' : 'Salvar'}</button></>}>
    <p><strong>{order.code} · {upper(order.service)}</strong></p>
    <form id={formId} className="payable-form offer-accept-po" onSubmit={submit}><fieldset disabled={busy}>
      <div className="offer-accept-po-row" ref={numbers}>
        <PurchaseOrderFields values={purchaseOrders} onChange={setPurchaseOrders} />
        <label>Nota de entrada<input value={entryInvoice} maxLength={80} onChange={(event) => setEntryInvoice(event.target.value)} placeholder="Número da nota de entrada" /></label>
      </div>
      <label>Anexos (opcional)<input type="file" multiple aria-label="Anexos do pedido de compra e da nota de entrada" onChange={(event) => setFiles([...event.target.files])} /></label>
      <p className="offer-accept-po-note">Os anexos vão para os Anexos administrativos desta OS. Apague um número para tirá-lo da OS.</p>
    </fieldset></form>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

const plannedTime = (minutes) => { const hours = Math.floor(minutes / 60), rest = minutes % 60; return hours ? `${hours}h${rest ? ` ${rest}min` : ''}` : `${rest}min` }

// The stages of the OS with their pieces, the planned time and the machine or service of each one. "Editar tempos e
// máquinas" turns the list into fields; every stage is saved together, because the OS needs both on all of them.
function StageList({ order, operation, onSave }) {
  const [editing, setEditing] = useState(null)
  const [options, setOptions] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const codeOf = (stage) => stageCodeOf(stage) || stage.name
  const times = order.resources?.stageTimes || {}, plans = order.resources?.stageResources || {}
  const working = workingStageKeys(operation, order.quantity)
  function start() {
    setError('')
    setEditing(Object.fromEntries(operation.stages.map((stage) => {
      const code = codeOf(stage), minutes = Number(times[code]) || 0, plan = plans[code]
      return [code, { hours: minutes ? String(Math.floor(minutes / 60)) : '', minutes: minutes ? String(minutes % 60) : '', resource: plan ? `${plan.type}:${plan.id}` : '' }]
    })))
    if (!options) {
      // Cache no navegador deixa os menus de máquina/serviço abrirem na hora; a rede confirma logo em seguida.
      cachedResource('/machines', (data) => setOptions((current) => ({ machines: data.items || [], laborServices: current?.laborServices || [] }))).catch((caught) => setError(caught.message))
      cachedResource('/labor-services', (data) => setOptions((current) => ({ machines: current?.machines || [], laborServices: data.items || [] }))).catch((caught) => setError(caught.message))
    }
  }
  const change = (code, field, value) => setEditing((current) => ({ ...current, [code]: { ...current[code], [field]: value } }))
  async function save(event) {
    event.preventDefault()
    const stageTimes = {}, stageResources = {}
    for (const stage of operation.stages) {
      const code = codeOf(stage), row = editing[code]
      const minutes = Math.max(0, Math.floor(Number(row.hours) || 0)) * 60 + Math.max(0, Math.floor(Number(row.minutes) || 0))
      if (!minutes) return setError(`Informe o tempo previsto da etapa ${stage.name}.`)
      if (!row.resource) return setError(`Escolha a máquina ou o serviço da etapa ${stage.name}.`)
      const [type, ...rest] = row.resource.split(':'), id = rest.join(':')
      const item = (type === 'machine' ? options?.machines : options?.laborServices)?.find((entry) => String(entry.id) === id)
      stageTimes[code] = minutes
      stageResources[code] = { type, id: item?.id ?? id, name: item?.name || plans[code]?.name || '' }
    }
    const draft = orderEditDraft(order)
    draft.order.resources = { ...draft.order.resources, stageTimes: { ...draft.order.resources.stageTimes, ...stageTimes }, stageResources: { ...draft.order.resources.stageResources, ...stageResources } }
    // This list shows the total of the stage; launched per piece, the value per piece follows it.
    if (draft.order.resources.entryMode === 'piece') draft.order.resources.stageTimesPerPiece = Object.fromEntries(Object.entries(draft.order.resources.stageTimes).map(([code, minutes]) => [code, Math.round(minutes / (Number(order.quantity) || 1) * 100) / 100 || 0.01]))
    setBusy(true)
    setError('')
    try {
      await onSave({ ...draft, deadlineReason: '', stageCounts: Object.fromEntries(draft.order.resources.stages.map((code) => [code, draft.stageCounts[code] ?? 0])), confirmCompleted: false })
      setEditing(null)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const option = (item, type) => <option key={`${type}:${item.id}`} value={`${type}:${item.id}`}>{upper(item.name)}{item.maintenance ? ' (em manutenção)' : ''}</option>
  return <>
    {operation.status !== 'completed' && !editing && <div className="os-stage-tools"><button className="os-button" type="button" onClick={start}><Pencil size={15} aria-hidden="true" />Editar tempos e máquinas</button></div>}
    <form className={`os-stage-list${editing ? ' os-stage-list--editing' : ''}`} onSubmit={save} aria-label="Etapas da OS">
      <fieldset disabled={busy}>{operation.stages.map((stage, index) => {
        const code = codeOf(stage), minutes = Number(times[code]) || 0, plan = plans[code], row = editing?.[code]
        return <div key={stage.key}><span className="os-stage-number">{index + 1}</span><div><strong>{upper(stage.name)}</strong><span>{number(operation.stageCounts[stage.key])}/{number(order.quantity)} peças</span>
          {!row ? <span className="os-stage-plan">{minutes ? `${plannedTime(minutes)} previstas` : 'Sem tempo previsto'} · {upper(plan?.name) || 'Sem máquina ou serviço'}</span>
            : <div className="os-stage-plan-fields">
              <label>Horas<input type="number" min="0" step="1" inputMode="numeric" aria-label={`Horas previstas da etapa ${stage.name}`} value={row.hours} onChange={(event) => change(code, 'hours', event.target.value)} /></label>
              <label>Minutos<input type="number" min="0" max="59" step="1" inputMode="numeric" aria-label={`Minutos previstos da etapa ${stage.name}`} value={row.minutes} onChange={(event) => change(code, 'minutes', event.target.value)} /></label>
              <label>Máquina ou serviço<select aria-label={`Máquina ou serviço da etapa ${stage.name}`} value={row.resource} onChange={(event) => change(code, 'resource', event.target.value)}>
                <option value="">Escolher</option>
                {!options && plan && <option value={`${plan.type}:${plan.id}`}>{plan.name}</option>}
                {options && <><optgroup label="Máquinas">{options.machines.map((item) => option(item, 'machine'))}</optgroup>{options.laborServices.length > 0 && <optgroup label="Serviços (hora homem)">{options.laborServices.map((item) => option(item, 'labor-service'))}</optgroup>}</>}
              </select></label>
            </div>}
        </div><PieceTrack count={operation.stageCounts[stage.key]} quantity={order.quantity} working={working.has(stage.key)} label={stage.name} className="os-stage-pieces" /></div>
      })}</fieldset>
      {editing && <div className="os-stage-plan-actions">{error && <p className="workflow-error" role="alert">{error}</p>}<button className="os-button" type="button" disabled={busy} onClick={() => { setEditing(null); setError('') }}>Cancelar</button><button className="os-button os-edit-primary" type="submit" disabled={busy || !options}>{busy ? 'Salvando...' : 'Salvar etapas'}</button></div>}
    </form>
  </>
}

// Desconto (and Juros) of the proposal (2026-12-22): in R$ with its %, as the letters A and B print them; a discount changed
// in Editar OS shows as it was typed. The OS of one item of several shows its part. Zero, in a proposal from before, stays "0%".
function proposalAdjustments(proposal) {
  const discount = orderDiscountValue(proposal), interest = round2((Number(proposal.interestValue) || 0) * orderDiscountShare(proposal))
  const shown = discount > 0 ? amountWithPercent(discount, proposal.discount) : proposal.document?.originalTotal != null ? 'Sem desconto' : `${number(proposal.discount)}%`
  return [['Desconto', shown], ...(interest > 0 ? [['Juros', amountWithPercent(interest, proposal.interest)]] : [])]
}

// Nº da cotação (server/workNumbers.js), with the model of the proposal it came from and the "i" of the quotes before it
// (server/quoteHistory.js). Without any quote there is nothing to list.
function quoteNumberFact(order, offer, onHistory) {
  const number = quoteNumberOf(order)
  const history = order.offerId && (number || offer?.quoteHistory?.length || order.labelQuote?.versions?.length) ? <QuoteHistoryButton onClick={onHistory} /> : null
  if (order.labelQuote?.pending) return ['Nº da cotação', labelQuotePendingText, null, history]
  return ['Nº da cotação', number || null, number ? quoteModels[order.proposal.document.model] : null, history]
}

// `offer`: the offer the OS came from, where the requesters and the buyer were registered. `offerOrders`: the OS of that
// offer (an offer with several items has one per item approved).
// The OS of one item of an offer with several: "OF-2026-0002 · item 3 de 3", with the other OS and the items not approved.
function offerItemFact(order, offer, offerOrders) {
  const text = offerItemText(order)
  if (!text) return null
  const others = offerOrders.filter((entry) => entry.code !== order.code && entry.offerItem).sort((left, right) => left.offerItem.index - right.offerItem.index).map((entry) => entry.code)
  const notApproved = offer?.status === 'accepted' ? offerItemList(offer).map((item, index) => item.orderCode ? null : `Item ${index + 1} não aprovado`).filter(Boolean) : []
  return ['Oferta', text, [others.length ? `Outras OS desta oferta: ${others.join(', ')}` : '', ...notApproved].filter(Boolean).join(' · ') || null]
}
export default function OrderDetails({ order, offer, offerOrders = [], activeTime, stageNamesInput, onChangeStages, onConfigureStages, onInterrupt, onEdit, onReopen, onUpload, onEditEventTime, onAddEvent, onRefresh, operationError, onBack, Icon }) {
  const cityOf = useClientCity()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [quotesOpen, setQuotesOpen] = useState(false)
  const [unaccepting, setUnaccepting] = useState(false)
  const [interruptOpen, setInterruptOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editConfirmed, setEditConfirmed] = useState(false)
  const [action, setAction] = useState(null)
  const [purchaseOrderOpen, setPurchaseOrderOpen] = useState(false)
  const operation = order.operation
  const proposal = order.proposal || {}
  const materials = order.resources?.materials || []
  const labor = order.resources?.laborEntries || []
  const proposalStages = proposal.stages || order.resources?.stages || []
  // The service value is the cost (materials + labor); proposals saved before the OS value existed kept the price in it.
  const serviceCost = proposal.osValue != null ? Number(proposal.serviceValue) || 0 : (Number(proposal.materials) || 0) + (Number(proposal.labor) || 0)
  const requesters = offerRequesterNames(offer), purchaseOrders = purchaseOrderNumbers(order.purchaseOrderNumber)
  // "Desfazer aceite" of the OS of an offer with several items asks which OS are undone, this one checked.
  const severalOrders = Boolean(order.offerItem && offer && isMultiItem(offer))
  // Peças prontas: the pieces that passed every stage, and how many were billed in parts (not for an etiqueta).
  const showReady = operation?.stages?.length > 0 && !order.labelQuote && (operation.status !== 'completed' || billedInParts(order))
  return <article className="order-detail-card os-detail">
    <header className="os-detail-heading"><div className="os-detail-title"><button className="os-icon-button" type="button" onClick={onBack} aria-label="Voltar para a tela anterior" title="Voltar para a tela anterior"><Icon name="collapse" /></button><div><span>{order.code}</span><h2>{upper(workTitle(order))}</h2>{hasOwnTitle(order) && <p className="os-title-item">{upper(order.service)}</p>}<AtypicalToggle order={order} onChanged={onRefresh} /></div></div><div className="os-detail-actions">{operation?.status === 'waiting' && !operation.startedAt && <button className="os-button os-undo-accept" type="button" aria-haspopup="dialog" onClick={() => setUnaccepting(true)}>Desfazer aceite</button>}<button className="os-button" type="button" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setEditConfirmed(false); if (operation?.status === 'completed') setAction('edit'); else setEditOpen(true) }}><Icon name="edit" />Editar OS</button>{operation?.status === 'completed' && <button className="os-button" type="button" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAction('reopen') }}><Icon name="expand" />Reabrir OS</button>}<button className="os-icon-button os-history-trigger os-info-trigger" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setHistoryOpen(true) }} aria-haspopup="dialog" aria-label="Histórico de operações" title="Histórico da OS: tudo o que foi feito, quem fez e quando"><Info size={20} aria-hidden="true" /></button></div></header>
    {/* The order the office asked for (2026-12-12), one row each on a wide screen: who and what, the numbers, the dates. */}
    <Facts className="os-order-summary" items={[
      ['Cliente', order.company, [upper(cityOf(order.cnpj)), `${documentKind(order.cnpj)}: ${order.cnpj || 'Não informado'}`].filter(Boolean).join(' · ')], [requestersLabel(requesters.length), requesters.map(upper).join(', ') || null], ['Comprador', upper(offer?.buyer) || null], ['Quantidade', `${number(order.quantity)} ${quantityWord(order.quantity, order.quantityUnit)}`],
      // Opened with a Prazo de execução (server/executionTerm.js): one date, and the days it came from.
      [order.executionDays ? 'Prazo de entrega' : 'Prazo solicitado', date(order.deadline), order.executionDays && !order.deadlineChange ? `Prazo de execução: ${termOf(order.executionDays)} após o aceite` : order.deadlineChange && <span className="os-deadline-changed" title={`De ${date(order.deadlineChange.from)} para ${date(order.deadlineChange.to)} em ${moment(order.deadlineChange.at)}. Justificativa: ${order.deadlineChange.reason}`}>Prazo alterado por {order.deadlineChange.by}</span>],
      quoteNumberFact(order, offer, () => setQuotesOpen(true)),
      // One number per line; "Adicionar" opens the window with a field for one more.
      [purchaseOrderLabel(purchaseOrders), purchaseOrders.length ? <span className="os-po-numbers">{purchaseOrders.join('\n')}</span> : null, <span className="os-po-actions"><button type="button" className="os-po-number-edit" aria-haspopup="dialog" aria-label={`${purchaseOrders.length ? 'Alterar' : 'Informar'} o Nº do pedido de compra`} onClick={() => setPurchaseOrderOpen('purchase')}><Pencil size={13} aria-hidden="true" />{purchaseOrders.length ? 'Alterar' : 'Informar'}</button>{purchaseOrders.length > 0 && purchaseOrders.length < maxPurchaseOrders && <button type="button" className="os-po-number-edit" aria-haspopup="dialog" aria-label="Adicionar pedido de compra" onClick={() => setPurchaseOrderOpen('add')}><Plus size={13} aria-hidden="true" />Adicionar</button>}</span>],
      ['Nota de entrada', order.entryInvoiceNumber || 'Não informada',<button type="button" className="os-po-number-edit" aria-haspopup="dialog" aria-label={`${order.entryInvoiceNumber ? 'Alterar' : 'Informar'} a nota de entrada`} onClick={() => setPurchaseOrderOpen('entry')}><Pencil size={13} aria-hidden="true" />{order.entryInvoiceNumber ? 'Alterar' : 'Informar'}</button>],
      ['Número da etiqueta', order.labelNumber || (order.labelWithoutNumber ? 'Sem número' : '')], ['Nota de retorno', returnNoteNumbers(order) || 'Não informada'],
      ['Solicitação', date(order.requestedAt)], ['OS criada em', date(order.createdAt)],
      ...(offerItemFact(order, offer, offerOrders) ? [offerItemFact(order, offer, offerOrders)] : []),
    ]} />
    <div className="os-detail-layout"><div className="os-detail-primary">
      {operation && <section className="os-section os-operation"><div className="os-section-heading"><h3>Operação da OS</h3><span className={`os-status os-status--${operation.status}`}>{statusLabels[operation.status] || operation.status}</span></div>
        <Facts className="os-operation-facts" items={[
          ['Tempo ativo acumulado', activeTime], ['Progresso total', `${number(operation.progress)}%`], [activeSessions(operation).length > 1 ? 'Operadores atuais' : 'Operador atual', activeEmployeeNames(operation) || 'Sem sessão ativa'],
          ...(showReady ? [['Peças prontas', `${number(readyPieces(order, operation))} de ${number(order.quantity)}`, `${number(billedPieces(order))} ${billedPieces(order) === 1 ? 'faturada' : 'faturadas'}`]] : []),
        ]} />
        {operation.stages.length ? <StageList order={order} operation={operation} onSave={onEdit} /> : operation.status === 'waiting' && <div className="os-stage-setup"><label htmlFor="os-stage-input">Etapas na ordem de produção</label><div><input id="os-stage-input" value={stageNamesInput} onChange={(event) => onChangeStages(event.target.value)} placeholder="Ex.: Corte, Usinagem, Soldagem" /><button className="os-button" type="button" onClick={onConfigureStages}><Icon name="plus" />Salvar etapas</button></div></div>}
        {activeSessions(operation).length > 0 && <button className="os-button os-interrupt-button" type="button" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setInterruptOpen(true) }}><Icon name="admins" />Encerrar sessão ativa com justificativa</button>}
        {operationError && <p className="workflow-error" role="alert">{operationError}</p>}
      </section>}
      <section className="os-section"><div className="os-section-heading"><h3>Descrição da OS</h3></div><p className="os-description">{upper(order.description) || 'Nenhuma descrição informada.'}</p></section>
      {order.itemDescription && <section className="os-section"><div className="os-section-heading"><h3>Descrição do item</h3></div><p className="os-description">{upper(order.itemDescription)}</p></section>}
      <section className="os-section"><div className="os-section-heading"><h3>Materiais necessários</h3><span>{materials.length} {materials.length === 1 ? 'material' : 'materiais'}</span></div>{materials.length ? <div className="os-resource-table-wrap"><SortableRows rows={materials} columns={[{ key: "Material / Especificação", label: "Material / Especificação", value: (item) => item.name }, { key: "Quantidade", label: "Quantidade", value: (item) => Number(item.quantity), numeric: true }, { key: "Valor total", label: "Valor total", value: (item) => item.quantity * item.unitPrice, numeric: true }]}>{(sorted) => <table className="os-resource-table"><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /></tr></thead><tbody>{sorted.rows.map((item) => <tr key={item.id}><td><strong>{upper(item.name)}</strong><small>{upper(item.detail) || 'Sem especificação'}</small></td><td>{formatQuantity(item.quantity, item.unit)}{order.resources?.entryMode === 'piece' && item.quantityPerPiece != null && <small>{formatQuantity(item.quantityPerPiece, item.unit)} por peça</small>}{Number(item.inventoryConsumedQuantity) > Number(item.quantity) && <small>{formatQuantity(Number(item.inventoryConsumedQuantity) - Number(item.quantity), item.unit)} a mais já baixados do estoque</small>}{Number(item.inventoryConsumedQuantity) > 0 && Number(item.inventoryConsumedQuantity) < Number(item.quantity) && <small>{formatQuantity(Number(item.quantity) - Number(item.inventoryConsumedQuantity), item.unit)} ainda não baixados do estoque</small>}</td><td>{currency(item.quantity * item.unitPrice)}</td></tr>)}</tbody></table>}</SortableRows></div> : <p className="os-empty">Nenhum material informado.</p>}<OrderSeparation code={order.code} /></section>
      <section className="os-section"><div className="os-section-heading"><h3>Mão de obra</h3><span>{labor.length} {labor.length === 1 ? 'registro' : 'registros'}</span></div>{labor.length ? <div className="os-resource-table-wrap"><SortableRows rows={labor} columns={[{ key: "Recurso", label: "Recurso", value: (item) => item.resource }, { key: "Tempo", label: "Tempo", value: (item) => Number(item.hours), numeric: true }, { key: "Valor total", label: "Valor total", value: (item) => item.hours * item.hourlyRate, numeric: true }]}>{(sorted) => <table className="os-resource-table"><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /></tr></thead><tbody>{sorted.rows.map((item) => <tr key={item.id}><td><strong>{upper(item.resource)}</strong><small>{item.type === 'machine' ? 'Hora máquina' : 'Profissional'}</small></td><td>{number(item.hours)} h{order.resources?.entryMode === 'piece' && order.resources?.stageTimesPerPiece?.[item.stageCode] && <small>{number(order.resources.stageTimesPerPiece[item.stageCode])} min por peça</small>}</td><td>{currency(item.hours * item.hourlyRate)}</td></tr>)}</tbody></table>}</SortableRows></div> : <p className="os-empty">Nenhuma mão de obra informada.</p>}</section>
    </div><div className="os-detail-secondary">
      <section className="os-section os-proposal"><div className="os-section-heading"><h3>Proposta aceita</h3><span className="os-proposal-option">Opção {proposal.key || '—'}</span></div>{proposal.title && proposal.title !== `Opção ${proposal.key}` && <p className="os-proposal-title">{proposal.title}</p>}
        <Facts className="os-proposal-summary" items={[
          ['Valor da OS', order.labelQuote?.pending ? labelQuotePendingText : currency(osValueOf(proposal))], order.executionDays ? ['Prazo de execução', termOf(order.executionDays)] : ['Prazo acordado', date(proposal.deadline)],
        ]} />
        <h4>Composição e condições</h4><Facts className="os-proposal-values" items={[
          ['Materiais', currency(proposal.materials)], ['Mão de obra', currency(proposal.labor)], ['Valor do serviço', currency(serviceCost)], ['Lucro bruto', currency(osValueOf(proposal) - serviceCost)], ...proposalAdjustments(proposal), ['Margem', `${number(proposal.margin)}%`],
        ]} />
        <h4>Planejamento</h4><Facts className="os-planning-facts" items={[
          ['Tipo', (proposal.kind || order.resources?.kind) === 'product' ? 'Produto' : 'Serviço'], ['Forma de lançamento', order.resources?.entryMode === 'piece' ? 'Por peça' : 'Total do pedido'], ['Tempo de máquina', proposal.machine || 'Não informado'], ['Tempo de serviço', proposal.serviceTime || 'Não informado'], ['Horas totais', proposal.totalTime || hoursText(proposalCosts(order.resources).totalHours)],
          ['Processo', order.resources?.strictProcess === false ? 'Etapas livres' : 'Sequência obrigatória'],
          ['Fabricado a partir de', order.resources?.manufacturedFrom === 'sample' ? 'Amostra' : order.resources?.manufacturedFrom === 'drawing' ? 'Desenho' : 'Não informado'], ['Têmpera', order.resources?.tempering === true ? 'Sim' : order.resources?.tempering === false ? 'Não' : 'Não informada'], ...(proposalStages.includes('painting') ? [['Cor/Tipo', order.resources?.paintColor || 'Não informado']] : []),
        ]} />
        {order.resources?.serviceDescription && <p className="os-description">{upper(order.resources.serviceDescription)}</p>}
        <div className="os-proposal-stages"><span>Etapas do serviço</span>{proposalStages.length ? <ol>{proposalStages.map((stage, index) => <li key={stage}><b>{index + 1}</b>{upper(stageLabel(stage))}{order.resources?.stageResources?.[stage] && <small className="os-stage-resource"> · {order.resources.stageResources[stage].name}</small>}</li>)}</ol> : <p className="os-empty">A definir</p>}</div>
        {/* An etiqueta OS has no proposal (2026-12-07): no button until the quote is generated in "Não faturado", then it downloads the quote. */}
        {!order.labelQuote?.pending && <button className="os-button os-download-button" type="button" onClick={() => downloadFile(`/api/offers/${order.offerId}/proposal.pdf`, `proposta-${order.code}.pdf`).catch((caught) => window.alert(caught.message))}><Icon name="orders" />{order.labelQuote ? 'Baixar PDF do orçamento' : 'Baixar PDF da proposta'}</button>}
      </section>
      <OrderCosts code={order.code} stamp={order.updatedAt} />
      <ServiceLocation order={order} onChanged={onRefresh} />
      <OrderAttachments order={order} onUpload={onUpload} onChanged={onRefresh} Icon={Icon} />
      <PurchaseOrders order={order} onChanged={onRefresh} Icon={Icon} />
      <OrderInvoices order={order} onChanged={onRefresh} Icon={Icon} />
      <ReturnNotes order={order} onChanged={onRefresh} Icon={Icon} />
      {order.offerId && <OrderProposals order={order} offer={offer} offerOrders={offerOrders} onChanged={onRefresh} />}
    </div></div>
    {unaccepting && <UndoAcceptModal offer={severalOrders ? offer : undefined} orderCode={order.code} several={severalOrders} initial={[order.code]} onConfirm={async (codes) => { const response = await fetch(`/api/offers/${encodeURIComponent(order.offerId)}/unaccept`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(codes ? { orderCodes: codes } : order.offerItem ? { orderCodes: [order.code] } : {}) }); if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível desfazer o aceite.'); await onRefresh?.(); onBack() }} onClose={() => setUnaccepting(false)} />}
    {quotesOpen && <QuoteHistoryModal offerId={order.offerId} orderCode={order.code} onClose={() => setQuotesOpen(false)} onChanged={onRefresh} />}
    {historyOpen && <OrderHistoryModal order={order} onClose={() => setHistoryOpen(false)} onEditTime={onEditEventTime} onAddEvent={onAddEvent} Icon={Icon} />}
    {interruptOpen && <InterruptSessionModal order={order} onConfirm={onInterrupt} onClose={() => setInterruptOpen(false)} Icon={Icon} />}
    {action && <OrderActionModal order={order} action={action} onClose={() => setAction(null)} onConfirm={action === 'reopen' ? onReopen : () => { setEditConfirmed(true); setEditOpen(true) }} />}
    {editOpen && <OrderEditModal order={order} confirmCompleted={editConfirmed} onSave={onEdit} onUpload={onUpload} onClose={() => setEditOpen(false)} />}
    {purchaseOrderOpen && <PurchaseInfoModal order={order} focus={purchaseOrderOpen} onSaved={onRefresh} onClose={() => setPurchaseOrderOpen(false)} />}
  </article>
}
