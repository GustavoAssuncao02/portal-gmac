import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, Save, X, RotateCcw } from 'lucide-react'
import ServiceStageEditor from './ServiceStageEditor.jsx'
import { stageKnown, stageCodeOf, stageLabel, serviceDetails, readStageLayout, baseStageCode, nextPassageCode, defaultStageResource } from '../server/serviceStages.js'
import { activeSessions } from '../server/operationSessions.js'
import { newId } from './newId.js'
import { cachedResource, payableRequest, money, dateLabel } from './payablesApi.js'
import './orderEditing.css'
import { formatQuantity, materialUnit, materialUnits, quantityStep } from '../server/materialUnits.js'
import { minutesLabel, quantityChanges, switchEntryMode, withEntryMode } from '../server/entryMode.js'
import EntryModeChoice from './EntryModeChoice.jsx'
import { upper } from './displayCase.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { backdropClose } from './dialogBackdrop.js'
import { QuantityUnitSelect } from './OfferQuantityModal.jsx'
import { contractOf } from '../server/contractTables.js'
import { lockPageScroll } from './scrollLock.js'
import { activeInvoices } from '../server/partialBilling.js'
import { invoiceTitle } from './OrderInvoiceModal.jsx'
import { hasOwnTitle, itemUnderTitle, workTitle } from '../server/offerItems.js'
import { orderDiscountPercent, orderDiscountValue } from '../server/proposalMath.js'

function useDialog(dialog) {
  useEffect(() => {
    const element = dialog.current
    const focus = document.activeElement
    element.showModal()
    const unlockScroll = lockPageScroll()
    return () => { element.close(); unlockScroll(); focus?.focus({ preventScroll: true }) }
  }, [dialog])
}

// One line per account receivable posted for the OS: scheduled, in installments or already received in Tesouraria.
const receivableLine = (row) => `${row.id}${row.groupId ? ` · parcela ${row.installmentNumber} de ${row.installmentCount}` : ''} · ${money(row.receipt ? row.receipt.finalCents : row.valueCents)} · ${row.receipt ? `${row.treasury ? 'recebido na Tesouraria' : 'recebido'} em ${dateLabel(row.receipt.date)}` : `previsto para ${dateLabel(row.dueDate)}`}`

export function OrderActionModal({ order, action, onConfirm, onClose }) {
  const dialog = useRef(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reopen = action === 'reopen'
  // Reopening an OS with its NF-e or an account receivable asks, with two boxes, what leaves with the reopening: the
  // NF-e (cancelled: it stays on the OS, server/orderInvoices.js) and, apart, the accounts. Unmarked, they stay as they are;
  // an account with a receipt or reconciled cannot be marked. Marking "Cancelar a NF-e" marks the accounts too (2026-12-11, OS-2026-0061: the account of a wrong note stayed behind);
  // they can be unmarked.
  const [linked, setLinked] = useState(null)
  const [cancelInvoices, setCancelInvoices] = useState(false)
  const [deleteAccounts, setDeleteAccounts] = useState(false)
  const invoices = activeInvoices(order)
  useDialog(dialog)
  useEffect(() => {
    if (!reopen) return undefined
    let active = true
    payableRequest(`/receivables/order/${encodeURIComponent(order.code)}`).then((result) => { if (active) setLinked({ items: result.items || [], deleteBlock: result.deleteBlock || '' }) }).catch(() => { if (active) setLinked({ items: [], failed: true }) })
    return () => { active = false }
  }, [reopen, order.code])
  const items = linked?.items || [], deletable = items.length > 0 && !linked.deleteBlock
  const close = () => { if (!pending.current) onClose() }
  async function confirm() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { await onConfirm(reopen ? { receivables: deletable && deleteAccounts ? 'delete' : 'keep', invoices: invoices.length && cancelInvoices ? 'cancel' : 'keep' } : undefined); onClose() } catch (caught) { setError(caught.message) } finally { pending.current = false; setBusy(false) }
  }
  return <dialog ref={dialog} className="os-history-modal os-action-modal" aria-labelledby="os-action-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <header className="os-history-heading"><div><h2 id="os-action-title">{reopen ? 'Reabrir OS' : 'Editar OS finalizada?'}</h2><p>{order.code} · {upper(order.service)}</p></div><button className="os-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fechar confirmação" title="Fechar confirmação"><X size={18} /></button></header>
    <div className="os-action-content"><p>{reopen ? 'Deseja reabrir esta ordem de serviço? As quantidades produzidas e o histórico serão mantidos, e a OS voltará ao painel de serviços em andamento.' : 'Esta ordem de serviço já foi finalizada. Tem certeza de que deseja editar seus dados?'}</p>
      {reopen && (invoices.length > 0 || items.length > 0) && <div className="os-action-receivables">
        <fieldset className="os-action-choice" disabled={busy}><legend>{invoices.length > 0 ? 'Ao reabrir, marque o que deve ser cancelado ou excluído:' : 'Ao reabrir, marque o que deve ser excluído:'}</legend>
          {invoices.length > 0 && <label><input type="checkbox" checked={cancelInvoices} onChange={(event) => { setCancelInvoices(event.target.checked); if (event.target.checked) setDeleteAccounts(true) }} /><span><strong>{invoices.length > 1 ? 'Cancelar as NF-e da OS' : 'Cancelar a NF-e da OS'}</strong><small>{invoices.map((file) => invoiceTitle(file)).join(', ')}. {invoices.length > 1 ? 'Canceladas, continuam na OS para baixar e podem ser reativadas. Desmarcadas, continuam valendo.' : 'Cancelada, continua na OS para baixar e pode ser reativada. Desmarcada, continua valendo.'}</small></span></label>}
          {items.length > 0 && <label className={deletable ? '' : 'is-disabled'}><input type="checkbox" checked={deletable && deleteAccounts} disabled={!deletable} onChange={(event) => setDeleteAccounts(event.target.checked)} /><span><strong>{items.length > 1 ? 'Excluir as contas a receber' : 'Excluir a conta a receber'}</strong><small>{items.map(receivableLine).join('; ')}</small><small>{deletable ? 'Marcada, os lançamentos saem do financeiro e o histórico registra a exclusão. Desmarcada, continuam como estão.' : `Não é possível excluir: ${linked.deleteBlock} ${items.length > 1 ? 'Elas serão mantidas.' : 'Ela será mantida.'}`}</small></span></label>}
        </fieldset>
      </div>}
      {reopen && linked?.failed && <p className="os-action-note os-action-note--standalone">Não foi possível verificar se há conta a receber vinculada a esta OS. Se houver, ela será mantida.</p>}
      {error && <p className="os-edit-error" role="alert">{error}</p>}<footer className="os-edit-actions"><button className="os-button" type="button" onClick={close} disabled={busy}>Cancelar</button><button className="os-button os-edit-primary" type="button" onClick={confirm} disabled={busy || (reopen && !linked)}>{reopen && <RotateCcw size={16} />}{busy ? 'Reabrindo...' : reopen ? 'Reabrir OS' : 'Sim, editar OS'}</button></footer></div>
  </dialog>
}

// Who goes on working and who is paused when the edit changes the production of an OS with employees working (the list
// comes from the server, server/orderEditing.js). Opened over the edit window; Voltar returns to it without saving.
const pausedWhy = { 'stage-removed': 'a etapa sai da OS', 'stage-complete': 'a etapa fica com todas as peças' }
const workerLine = (item) => [upper(item.employeeName || 'Funcionário'), upper(item.stageName || 'Sem etapa'), item.resource && upper(item.resource)].filter(Boolean).join(' · ')
function ActiveSessionsConfirm({ order, sessions, onConfirm, onClose }) {
  const dialog = useRef(null)
  useDialog(dialog)
  const going = sessions.filter((item) => item.outcome === 'continue'), stopping = sessions.filter((item) => item.outcome !== 'continue')
  // Esc and the click outside close only this window, not the edit below it.
  return <dialog ref={dialog} className="os-history-modal os-action-modal os-live-edit-modal" aria-labelledby="os-live-edit-title" onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose() }} {...backdropClose(onClose)}>
    <header className="os-history-heading"><div><h2 id="os-live-edit-title">Salvar com o serviço em andamento?</h2><p>{order.code} · {upper(order.service)}</p></div><button className="os-icon-button" type="button" onClick={onClose} aria-label="Fechar confirmação" title="Fechar confirmação"><X size={18} /></button></header>
    <div className="os-action-content"><p>{sessions.length > 1 ? 'Há funcionários trabalhando nesta OS agora.' : 'Há um funcionário trabalhando nesta OS agora.'} As alterações entram sem precisar encerrar o trabalho no tablet.</p>
      {going.length > 0 && <div className="os-quantity-notice os-live-edit-list"><strong>{going.length > 1 ? 'Continuam trabalhando, sem parar:' : 'Continua trabalhando, sem parar:'}</strong><ul>{going.map((item) => <li key={item.id}>{workerLine(item)}</li>)}</ul><small>As etapas novas aparecem automaticamente no tablet.</small></div>}
      {stopping.length > 0 && <div className="os-quantity-notice os-live-edit-list"><strong>{stopping.length > 1 ? 'Terão o trabalho pausado:' : 'Terá o trabalho pausado:'}</strong><ul>{stopping.map((item) => <li key={item.id}>{workerLine(item)}: {pausedWhy[item.outcome]}</li>)}</ul><small>{stopping.length > 1 ? 'No tablet, escolhem outra etapa para começar novamente. O tempo até agora fica na etapa em que estavam.' : 'No tablet, escolhe outra etapa para começar novamente. O tempo até agora fica na etapa em que estava.'}</small></div>}
      <footer className="os-edit-actions"><button className="os-button" type="button" onClick={onClose}>Voltar</button><button className="os-button os-edit-primary" type="button" onClick={onConfirm}><Save size={16} />Salvar alterações</button></footer>
    </div>
  </dialog>
}

export function orderEditDraft(order) {
  const source = structuredClone(order)
  const stages = source.operation.stages.map((stage) => stageCodeOf(stage) || stage.name)
  const resources = { materials: [], laborEntries: [], ...source.resources, ...serviceDetails(source.resources), stages, kind: source.resources?.kind || source.proposal?.kind || 'service' }
  resources.stageLayout = readStageLayout(resources, contractOf(source))
  return { order: { ...source, resources, proposal: { key: 'A', title: '', materials: 0, labor: 0, serviceValue: 0, margin: 0, discount: 0, ...source.proposal, discountValue: orderDiscountValue(source.proposal) }, attachmentIds: (source.attachments || []).map((item) => item.id) }, stageCounts: Object.fromEntries(stages.map((code, index) => [code, source.operation.stageCounts[source.operation.stages[index].key] || 0])), expectedUpdatedAt: source.updatedAt || source.createdAt, expectedOperation: { status: source.operation.status, stages: source.operation.stages, stageCounts: source.operation.stageCounts, activeSessionIds: activeSessions(source.operation).map((session) => session.id) } }
}

export default function OrderEditModal({ order, confirmCompleted, onSave, onUpload, onClose }) {
  const dialog = useRef(null)
  const pending = useRef(false)
  const saved = useRef(false)
  const [draft, setDraft] = useState(() => orderEditDraft(order))
  const [tab, setTab] = useState('data')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState([])
  const [deadlineReason, setDeadlineReason] = useState('')
  // Employees working when the save changes the production: the server lists them and the edit waits for the confirmation.
  const [workingReview, setWorkingReview] = useState(null)
  const working = activeSessions(order.operation)
  // Machines and labor services registered, for the machine or service of each stage.
  const [resourceOptions, setResourceOptions] = useState({ machines: [], laborServices: [] })
  useEffect(() => {
    let active = true
    // Cache no navegador deixa os menus de máquina/serviço abrirem na hora; a rede confirma logo em seguida.
    cachedResource('/machines', (data) => { if (active) setResourceOptions((current) => ({ ...current, machines: data.items || [] })) }).catch(() => {})
    cachedResource('/labor-services', (data) => { if (active) setResourceOptions((current) => ({ ...current, laborServices: data.items || [] })) }).catch(() => {})
    return () => { active = false }
  }, [])
  useDialog(dialog)
  const data = draft.order
  const resources = data.resources
  const locked = busy || saved.current
  // Launched per piece: what a new quantity of pieces changes, told before saving.
  const perPiece = resources.entryMode === 'piece'
  const pieces = Number(data.quantity) || 1
  const sized = perPiece ? withEntryMode(resources, pieces) : resources
  const recalculated = perPiece && pieces !== Number(order.quantity) ? quantityChanges(order.resources, sized) : null
  const deadlineChanged = (data.deadline || '') !== (order.deadline || '')
  const close = () => { if (!pending.current) onClose() }
  const update = (field, value) => setDraft((current) => ({ ...current, order: { ...current.order, [field]: value } }))
  const resource = (field, value) => setDraft((current) => ({ ...current, order: { ...current.order, resources: { ...current.order.resources, [field]: value } } }))
  const proposal = (field, value) => setDraft((current) => ({ ...current, order: { ...current.order, proposal: { ...current.order.proposal, [field]: value } } }))
  const row = (kind, id, field, value) => resource(kind, resources[kind].map((item) => item.id === id ? { ...item, [field]: value } : item))
  // A checked stage comes with its default machine or service (Etapas), as in the offer: at the end of the order of
  // execution. Unchecking takes out every passage of the stage ("· 2ª vez"...).
  function toggleStage(code) {
    const adding = !resources.stages.includes(code)
    resource('stages', adding ? [...resources.stages, code] : resources.stages.filter((key) => baseStageCode(key) !== code))
    const preset = adding && !resources.stageResources?.[code] && defaultStageResource(code, resourceOptions)
    if (preset) resource('stageResources', { ...resources.stageResources, [code]: preset })
  }
  // The piece goes back to a stage: a new passage at the end, with the machine of the stage and no time, as in the offer.
  function repeatStage(code) {
    const added = nextPassageCode(resources.stages, code), field = perPiece ? 'stageTimesPerPiece' : 'stageTimes'
    const times = { ...resources[field] }, plans = { ...resources.stageResources }
    delete times[added]
    if (resources.stageResources?.[code]) plans[added] = resources.stageResources[code]
    else delete plans[added]
    setDraft((current) => ({ ...current, stageCounts: { ...current.stageCounts, [added]: 0 }, order: { ...current.order, resources: { ...current.order.resources, stages: [...current.order.resources.stages, added], [field]: times, stageResources: plans } } }))
  }
  // `activeSessionsConfirmation`: the list the confirmation window showed, as the server compares it ([session, outcome]).
  async function save(activeSessionsConfirmation) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (deadlineChanged && deadlineReason.trim().length < 10) { setTab('data'); throw new Error(`Justifique a alteração do prazo ${order.executionDays ? 'de entrega' : 'solicitado'} (pelo menos 10 caracteres).`) }
      if (!saved.current) { await onSave({ ...draft, deadlineReason: deadlineChanged ? deadlineReason.trim() : '', stageCounts: Object.fromEntries(resources.stages.map((code) => [code, draft.stageCounts[code] ?? 0])), confirmCompleted, ...(activeSessionsConfirmation ? { activeSessionsConfirmation } : {}) }); saved.current = true }
      for (const file of files) {
        await onUpload(file)
        setFiles((current) => current.filter((entry) => entry !== file))
      }
      onClose()
    } catch (caught) {
      if (!saved.current && caught.code === 'ACTIVE_SESSIONS' && Array.isArray(caught.data?.activeSessions)) setWorkingReview(caught.data.activeSessions)
      else setError(`${saved.current ? 'A OS foi salva, mas um anexo não foi enviado. ' : ''}${caught.message}`)
    } finally { pending.current = false; setBusy(false) }
  }
  function submit(event) {
    event.preventDefault()
    save()
  }
  const field = (label, key, options = {}) => <label className="os-edit-field" key={key}>{label}<input value={data[key] || ''} onChange={(event) => update(key, event.target.value)} {...options} /></label>
  const numberField = (label, key) => <label className="os-edit-field" key={key}>{label}<input type="number" min="0" max={{ margin: 1000, discount: 100 }[key]} step="0.01" value={data.proposal[key] ?? ''} onChange={(event) => proposal(key, event.target.value)} required /></label>
  const discountField = <label className="os-edit-field" key="discountValue">Desconto (R$)<input type="number" min="0" step="0.01" aria-label="Desconto (R$)" value={data.proposal.discountValue ?? ''} onChange={(event) => proposal('discountValue', event.target.value)} required /><small className="os-edit-hint">{Number(data.proposal.discountValue) > 0 ? `${String(orderDiscountPercent(data.proposal)).replace('.', ',')}% do valor antes do desconto` : 'Sem desconto'}</small></label>
  return <dialog ref={dialog} className="os-history-modal os-edit-modal" aria-labelledby="os-edit-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <header className="os-history-heading"><div><h2 id="os-edit-title">Editar ordem de serviço</h2><p>{[order.code, upper(workTitle(order)), upper(itemUnderTitle(order))].filter(Boolean).join(' · ')}</p></div><button className="os-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fechar edição" title="Fechar edição"><X size={18} /></button></header>
    <div className="os-edit-tabs" role="tablist" aria-label="Dados da edição">{[['data', 'Dados da OS'], ['resources', 'Recursos'], ['process', 'Processo'], ['proposal', 'Proposta e anexos']].map(([key, label]) => <button key={key} type="button" id={`os-edit-tab-${key}`} role="tab" aria-selected={tab === key} aria-controls={`os-edit-panel-${key}`} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)} onKeyDown={(event) => {
      const keys = ['data', 'resources', 'process', 'proposal']
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const next = event.key === 'Home' ? keys[0] : event.key === 'End' ? keys[3] : keys[(keys.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : 3)) % 4]
      setTab(next); document.getElementById(`os-edit-tab-${next}`).focus()
    }}>{label}</button>)}</div>
    <form className="os-edit-form" onSubmit={submit} noValidate aria-busy={busy}>
      <div className="os-edit-body" role="tabpanel" id={`os-edit-panel-${tab}`} aria-labelledby={`os-edit-tab-${tab}`}>
        <fieldset className="os-edit-fields" disabled={locked}>
          {tab === 'data' && <div className="os-edit-grid">
            {/* Título da oferta (2026-12-19): of the offer and every OS of it. An OS from before it may get one here. */}
            <label className="os-edit-field os-edit-wide">Título da oferta<input className="upper-input" aria-label="Título da oferta" value={data.title || ''} onChange={(event) => update('title', event.target.value)} maxLength={160} placeholder={hasOwnTitle(order) ? undefined : 'Opcional: sem título, a peça/serviço continua como título'} required={hasOwnTitle(order)} />{order.offerItem?.count > 1 && <small>O mesmo título vale para todas as OS desta oferta.</small>}</label>
            {field('Peça / Serviço', 'service', { required: true, maxLength: 160, className: 'upper-input' })}{field('Cliente', 'company', { required: true, maxLength: 160 })}
            {field('CNPJ/CPF', 'cnpj', { required: true, maxLength: 18, inputMode: 'numeric' })}{field('Número da etiqueta', 'labelNumber', { maxLength: 80 })}
            {field('Quantidade de peças', 'quantity', { type: 'number', min: 1, step: 1, required: true })}<label className="os-edit-field">Medida da quantidade<QuantityUnitSelect value={data.quantityUnit} onChange={(value) => update('quantityUnit', value)} /></label>{order.executionDays ? <label className="os-edit-field">Prazo de entrega<input type="date" value={data.deadline || ''} onChange={(event) => { update('deadline', event.target.value); proposal('deadline', event.target.value) }} required /></label> : field('Prazo solicitado', 'deadline', { type: 'date', required: true })}{recalculated && <div className="os-edit-wide os-quantity-notice" role="status"><strong>Lançado por peça: ao salvar, materiais e tempos serão recalculados para {pieces} {pieces === 1 ? 'peça' : 'peças'}.</strong><ul>{recalculated.materials.map((row) => <li key={row.id}>{upper(row.name)}: {formatQuantity(row.before, row.unit)} → {formatQuantity(row.after, row.unit)}{row.consumed > row.after ? ` · ${formatQuantity(row.consumed - row.after, row.unit)} a mais já baixados do estoque` : ''}</li>)}{recalculated.stages.map((row) => <li key={row.code}>{upper(stageLabel(row.code))}: {minutesLabel(row.before)} → {minutesLabel(row.after)}</li>)}</ul><small>O saldo do estoque não muda: ao aumentar, o que ele não cobrir vira pedido de material. O valor da OS não muda: se precisar, ajuste em Proposta e anexos.</small></div>}{deadlineChanged && <label className="os-edit-field os-edit-wide os-deadline-reason">Justificativa da alteração do prazo<textarea required minLength={10} maxLength={1000} rows={3} value={deadlineReason} onChange={(event) => setDeadlineReason(event.target.value)} placeholder="Explique por que o prazo de entrega desta OS foi alterado" /></label>}
            <label className="os-edit-field">Data da solicitação<input type="date" value={requestDay(data.requestedAt)} onChange={(event) => update('requestedAt', event.target.value ? `${event.target.value}T03:00:00.000Z` : '')} required /></label>
            <label className="os-edit-field os-edit-wide">Descrição da OS<textarea className="upper-input" aria-label="Descrição da OS" rows={3} maxLength={5000} value={data.description} onChange={(event) => update('description', event.target.value)} required /></label>
            <label className="os-edit-field os-edit-wide">Descrição do item<textarea className="upper-input" aria-label="Descrição do item" rows={2} maxLength={5000} placeholder="Opcional" value={data.itemDescription || ''} onChange={(event) => update('itemDescription', event.target.value)} /></label>
          </div>}
          {tab === 'resources' && <>
            <EntryModeChoice value={perPiece ? 'piece' : 'total'} onChange={(mode) => { if (mode !== (perPiece ? 'piece' : 'total')) setDraft((current) => ({ ...current, order: { ...current.order, resources: switchEntryMode(current.order.resources, mode, pieces) } })) }} />
            <div className="os-edit-section-heading"><h3>Materiais</h3><button className="os-button" type="button" onClick={() => resource('materials', [...resources.materials, { id: newId(), name: '', detail: '', unit: 'kg', quantity: 1, ...(perPiece ? { quantityPerPiece: 1 } : {}), unitPrice: 0 }])}><Plus size={16} />Adicionar material</button></div>
            {resources.materials.map((item) => <div className="os-edit-resource-row os-edit-resource-row--material" key={item.id}>
              <label className="os-edit-field">Material<input value={item.name} maxLength={160} onChange={(event) => row('materials', item.id, 'name', event.target.value)} required /></label>
              <label className="os-edit-field">Especificação<input value={item.detail || ''} maxLength={500} onChange={(event) => row('materials', item.id, 'detail', event.target.value)} /></label>
              {/* A material linked to the stock keeps the unit of its registration. */}
              <label className="os-edit-field">Unidade<select value={materialUnit(item.unit)} disabled={item.inventoryId != null} onChange={(event) => row('materials', item.id, 'unit', event.target.value)}>{materialUnits.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              {perPiece && item.quantityPerPiece != null ? <label className="os-edit-field">{`Quantidade por peça (${materialUnit(item.unit)})`}<input type="number" min="0.0001" step="any" value={item.quantityPerPiece} onChange={(event) => row('materials', item.id, 'quantityPerPiece', event.target.value)} required /><small>{formatQuantity(sized.materials.find((entry) => entry.id === item.id)?.quantity, item.unit)} no total</small></label> : <label className="os-edit-field">{`Quantidade (${materialUnit(item.unit)})`}<input type="number" min={quantityStep(item.unit)} step={quantityStep(item.unit)} value={item.quantity} onChange={(event) => row('materials', item.id, 'quantity', event.target.value)} required /></label>}
              <label className="os-edit-field">{`Valor/${materialUnit(item.unit)} (R$)`}<input type="number" min="0" step="0.01" value={item.unitPrice} onChange={(event) => row('materials', item.id, 'unitPrice', event.target.value)} required /></label>
              <button className="os-icon-button" type="button" title="Remover material" aria-label={`Remover material ${item.name || 'sem nome'}`} onClick={() => resource('materials', resources.materials.filter((entry) => entry.id !== item.id))}><Trash2 size={16} /></button>
            </div>)}
            <div className="os-edit-section-heading"><h3>Mão de obra</h3><button className="os-button" type="button" onClick={() => resource('laborEntries', [...resources.laborEntries, { id: newId(), type: 'person', resource: '', hours: 1, hourlyRate: 0 }])}><Plus size={16} />Adicionar mão de obra</button></div>
            {resources.laborEntries.map((item) => <div className="os-edit-resource-row" key={item.id}>
              <label className="os-edit-field">Tipo de recurso<select aria-label="Tipo de recurso" value={item.type} onChange={(event) => row('laborEntries', item.id, 'type', event.target.value)}><option value="machine">Hora máquina</option><option value="person">Hora homem</option></select></label>
              <label className="os-edit-field">Recurso<input value={item.resource} maxLength={160} onChange={(event) => row('laborEntries', item.id, 'resource', event.target.value)} required /></label>
              <label className="os-edit-field">Horas previstas<input type="number" min="0" step="0.01" value={perPiece && item.stageCode ? sized.laborEntries.find((entry) => entry.id === item.id)?.hours ?? item.hours : item.hours} readOnly={perPiece && Boolean(item.stageCode)} title={perPiece && item.stageCode ? 'Calculado: tempo por peça da etapa × quantidade' : undefined} onChange={(event) => row('laborEntries', item.id, 'hours', event.target.value)} required /></label>
              <label className="os-edit-field">Valor/hora (R$)<input type="number" min="0" step="0.01" value={item.hourlyRate} onChange={(event) => row('laborEntries', item.id, 'hourlyRate', event.target.value)} required /></label>
              <button className="os-icon-button" type="button" title="Remover mão de obra" aria-label={`Remover recurso ${item.resource || 'sem nome'}`} onClick={() => resource('laborEntries', resources.laborEntries.filter((entry) => entry.id !== item.id))}><Trash2 size={16} /></button>
            </div>)}
          </>}
          {tab === 'process' && <div className="offer-process-settings os-edit-process">
            {working.length > 0 && <div className="os-quantity-notice os-live-edit-notice" role="status"><strong>Serviço em andamento: {working.map((session) => `${upper(session.employeeName || 'Funcionário')} (${upper(session.stageName || 'sem etapa')})`).join(', ')}.</strong><small>Etapas, processo e peças podem ser alterados sem parar o trabalho no tablet. Só tem o trabalho pausado quem estiver numa etapa retirada ou que ficar com todas as peças; ao salvar, aparece quem continua e quem para.</small></div>}
            <ServiceStageEditor layout={resources.stageLayout} stages={resources.stages} onToggle={toggleStage} onOrderChange={(stages) => resource('stages', stages)} onRepeat={repeatStage} onRemove={(code) => resource('stages', resources.stages.filter((key) => key !== code))} disabled={locked} stageTimes={perPiece ? resources.stageTimesPerPiece : resources.stageTimes} pieces={perPiece ? pieces : null} onStageTime={(code, minutes) => { const field = perPiece ? 'stageTimesPerPiece' : 'stageTimes', next = { ...resources[field] }; if (minutes) next[code] = minutes; else delete next[code]; resource(field, next) }} stageResources={resources.stageResources} resourceOptions={resourceOptions} onStageResource={(code, choice) => { const next = { ...resources.stageResources }; if (choice) next[code] = choice; else delete next[code]; resource('stageResources', next) }} />
            {resources.stages.filter((key) => !stageKnown(key)).map((key) => <label key={key} className="os-edit-checkbox"><input type="checkbox" checked onChange={() => toggleStage(key)} />{key}</label>)}
            <div className="os-edit-grid">
              <label className="os-edit-field">Tipo<select aria-label="Tipo" value={resources.kind} onChange={(event) => resource('kind', event.target.value)}><option value="service">Serviço</option><option value="product">Produto</option></select></label>
              <label className="os-edit-field">Fabricado a partir de<select aria-label="Fabricado a partir de" value={resources.manufacturedFrom || ''} onChange={(event) => resource('manufacturedFrom', event.target.value || null)}><option value="">Não informado</option><option value="sample">Amostra</option><option value="drawing">Desenho</option></select></label>
              <label className="os-edit-field">Têmpera<select aria-label="Têmpera" value={resources.tempering == null ? '' : String(resources.tempering)} onChange={(event) => resource('tempering', event.target.value === '' ? null : event.target.value === 'true')}><option value="">Não informada</option><option value="true">Sim</option><option value="false">Não</option></select></label>
              {resources.stages.includes('painting') && <label className="os-edit-field">Cor/Tipo<input value={resources.paintColor} maxLength={160} onChange={(event) => resource('paintColor', event.target.value)} /></label>}
              {/* The service description is the one of the OS data; only older OS kept a second text here. */}
              {order.resources?.serviceDescription && <label className="os-edit-field os-edit-wide">Descrição do serviço<textarea className="upper-input" aria-label="Descrição do serviço" rows={3} maxLength={5000} value={resources.serviceDescription} onChange={(event) => resource('serviceDescription', event.target.value)} /></label>}
            </div>
            <label className="os-edit-checkbox"><input type="checkbox" checked={resources.strictProcess} onChange={(event) => resource('strictProcess', event.target.checked)} />Processo Injessado</label>
            <h3>Peças registradas por etapa</h3><div className="os-edit-grid">{resources.stages.map((code) => <label className="os-edit-field" key={code}>{upper(stageLabel(code))}<input type="number" min="0" max={data.quantity} step="1" value={draft.stageCounts[code] ?? 0} onChange={(event) => setDraft((current) => ({ ...current, stageCounts: { ...current.stageCounts, [code]: event.target.value } }))} /></label>)}</div>
          </div>}
          {tab === 'proposal' && <>
            <h3>Proposta aceita</h3><div className="os-edit-grid">
              <label className="os-edit-field">Opção da proposta<select aria-label="Opção da proposta" value={data.proposal.key} onChange={(event) => proposal('key', event.target.value)}>{['A', 'B', 'C', 'D'].map((key) => <option key={key} value={key}>Opção {key}</option>)}</select></label>
              <label className="os-edit-field">Título da proposta<input value={data.proposal.title || ''} maxLength={160} onChange={(event) => proposal('title', event.target.value)} /></label>
              {/* Opened with a Prazo de execução, the OS has one date, the Prazo de entrega of its data. */}
              {!order.executionDays && <label className="os-edit-field">Prazo acordado<input type="date" value={data.proposal.deadline?.slice(0, 10) || ''} onChange={(event) => proposal('deadline', event.target.value)} required /></label>}
              {data.proposal.osValue != null && numberField('Valor da OS (R$)', 'osValue')}{numberField('Valor do serviço (R$)', 'serviceValue')}{numberField('Materiais (R$)', 'materials')}{numberField('Mão de obra (R$)', 'labor')}{numberField('Margem (%)', 'margin')}{discountField}
              <label className="os-edit-field">Tempo de máquina<input value={data.proposal.machine || ''} maxLength={160} onChange={(event) => proposal('machine', event.target.value)} /></label><label className="os-edit-field">Tempo de serviço<input value={data.proposal.serviceTime || ''} maxLength={160} onChange={(event) => proposal('serviceTime', event.target.value)} /></label>{data.proposal.totalTime != null && <label className="os-edit-field">Horas totais<input value={data.proposal.totalTime} maxLength={160} onChange={(event) => proposal('totalTime', event.target.value)} /></label>}
            </div><h3>Anexos</h3><ul className="os-edit-attachments">{(order.attachments || []).filter((item) => data.attachmentIds.includes(item.id)).map((item) => <li key={item.id}><span>{item.name}</span><button className="os-icon-button" type="button" aria-label={`Remover anexo ${item.name}`} title="Remover anexo" onClick={() => update('attachmentIds', data.attachmentIds.filter((id) => id !== item.id))}><Trash2 size={16} /></button></li>)}</ul>
          </>}
        </fieldset>
        {tab === 'proposal' && <><label className="os-edit-field">Adicionar anexos<input type="file" multiple disabled={busy} onChange={(event) => { const selected = [...event.target.files]; if (selected.some((file) => !file.size)) { setError('Um dos anexos está vazio.'); return } setFiles((current) => [...current, ...selected]); event.target.value = '' }} /></label><ul className="os-edit-attachments">{files.map((file, index) => <li key={`${file.name}-${index}`}><span>{file.name}</span><button className="os-icon-button" type="button" disabled={busy} aria-label={`Remover novo anexo ${file.name}`} title="Remover anexo" onClick={() => setFiles((current) => current.filter((_, position) => position !== index))}><Trash2 size={16} /></button></li>)}</ul></>}
      </div>
      <footer className="os-edit-footer">{error && <p className="os-edit-error" role="alert">{error}</p>}<div className="os-edit-actions"><button className="os-button" type="button" onClick={close} disabled={busy}>Cancelar</button><button className="os-button os-edit-primary" type="submit" disabled={busy}><Save size={16} />{busy ? 'Salvando...' : saved.current ? 'Reenviar anexos' : 'Salvar alterações'}</button></div></footer>
    </form>
    {workingReview && <ActiveSessionsConfirm order={order} sessions={workingReview} onClose={() => setWorkingReview(null)} onConfirm={() => { const confirmation = workingReview.map((item) => [item.id, item.outcome]); setWorkingReview(null); save(confirmation) }} />}
  </dialog>
}
