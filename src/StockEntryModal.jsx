import { useEffect, useId, useRef, useState } from 'react'
import { CalendarClock, CircleCheck, CircleSlash, FileUp, Link2, PackagePlus, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { PayableModal, FilePicker } from './PayableModal.jsx'
import MoneyInput from './MoneyInput.jsx'
import BankSelect from './BankSelect.jsx'
import ClassificationSelect from './ClassificationSelect.jsx'
import CfopSelect from './CfopSelect.jsx'
import SupplierQuickForm from './SupplierQuickForm.jsx'
import AccountPicker from './AccountPicker.jsx'
import InvoiceReading, { noteInstallments, noteTitle, readSupplierNotes } from './InvoiceReading.jsx'
import { DuplicateWarning, DuplicateConfirm, duplicateOf } from './DuplicateAccount.jsx'
import { money, decimal, payableRequest, uploadPayableFiles } from './payablesApi.js'
import { cents, makeInstallments, settlementMethods, todayBahia } from '../server/payableRules.js'
import { formatQuantity, materialUnit, materialUnits, quantityStep, validQuantityFor, wholeUnit } from '../server/materialUnits.js'
import { normalizeSearch } from './offerResources.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { byName } from './byName.js'
import { newId } from './newId.js'
import { upper } from './displayCase.js'
import { CategoryPicker } from './StockCategories.jsx'
import './payables.css'

// "Dar entrada" (Estoque, Estoque Administrativo and Pedidos de material, 2026-12-03): the person types every material of
// the purchase (the note is only read to fill in supplier, number, value and due dates) and the entry, its materials and its
// account are saved together.
const stockNames = { factory: 'Estoque', admin: 'Estoque Administrativo' }
const safeCents = (value) => { try { return value ? cents(value) : 0 } catch { return 0 } }
const emptyLine = (stock, patch = {}) => ({ key: newId(), stock, materialId: null, name: '', unit: stock === 'admin' ? 'un' : 'kg', minimum: '', quantity: '', unitPrice: '', total: '', typed: 'unit', classificationId: '', cfop: '', category: '', ...patch })
// The total is the truth of the line: the unit value and the total follow each other, from the one typed last.
function withValues(line, patch) {
  const next = { ...line, ...patch }, quantity = Number(next.quantity) || 0
  if ('total' in patch) next.typed = 'total'
  else if ('unitPrice' in patch) next.typed = 'unit'
  if (next.typed === 'unit') next.total = quantity > 0 && next.unitPrice ? decimal(Math.round(quantity * Number(next.unitPrice) * 100)) : ''
  else next.unitPrice = quantity > 0 && next.total ? decimal(Math.round(safeCents(next.total) / quantity)) : ''
  return next
}
const financeChoices = [
  ['payable', 'Gerar conta a pagar', 'A compra ainda será paga.', CalendarClock],
  ['linked', 'Já foi lançada', 'A conta já está no Contas a Pagar: só vincula.', Link2],
  ['treasury', 'Já foi paga', 'Registra a saída na Tesouraria, já baixada.', CircleCheck],
  ['none', 'Sem conta', 'Somente a entrada. A conta pode ser vinculada depois.', CircleSlash],
]

// The material of a line: the ones already bought from this supplier come first; a name not found is a new material.
function MaterialName({ line, options, bought, onChange, disabled }) {
  const [open, setOpen] = useState(false)
  const term = normalizeSearch(line.name)
  const known = options.filter((item) => item.stock === line.stock)
  const isBought = (item) => bought.some((row) => row.stock === item.stock && Number(row.materialId) === Number(item.id))
  const matches = known.filter((item) => line.materialId != null || !term || normalizeSearch(item.name).includes(term)).sort((left, right) => isBought(right) - isBought(left) || byName(left, right)).slice(0, 60)
  const choose = (item) => { onChange({ materialId: item.id, name: item.name, unit: item.unit, category: '' }); setOpen(false) }
  // A name typed in full is the registered material itself, so the same material is never registered twice by accident.
  function leave() {
    setTimeout(() => setOpen(false), 120)
    if (line.materialId != null || !term) return
    const same = known.filter((item) => normalizeSearch(item.name) === term)
    if (same.length === 1) choose(same[0])
  }
  return <div className="material-autocomplete">
    <div className="material-autocomplete-input"><input className="upper-input" aria-label="Material" role="combobox" aria-expanded={open} autoComplete="off" required maxLength={160} disabled={disabled} value={line.name} placeholder="Digite o nome do material" onFocus={() => setOpen(true)} onBlur={leave} onChange={(event) => { onChange({ name: event.target.value, materialId: null }); setOpen(true) }} onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) } }} /><span aria-hidden="true">⌄</span></div>
    {open && <div className="material-suggestions">{matches.length ? matches.map((item) => <button type="button" key={item.id} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}><strong>{upper(item.name)}</strong><small>{formatQuantity(item.quantity, item.unit)} no estoque{isBought(item) ? ' · já comprado deste fornecedor' : ''}</small></button>) : <div className="material-suggestion-empty"><strong>Material novo</strong><span>Será cadastrado no {stockNames[line.stock]} ao salvar.</span></div>}</div>}
  </div>
}

function EntryLine({ line, index, count, options, noteCfop, uf, bought, disabled, classified, missingCategory = false, onCategories, onChange, onRemove }) {
  const unit = materialUnit(line.unit), step = quantityStep(unit), number = index + 1
  const material = line.materialId != null ? options.materials.find((item) => item.stock === line.stock && Number(item.id) === Number(line.materialId)) : null
  const fresh = line.materialId == null && line.name.trim()
  const quantity = Number(line.quantity) || 0
  // Categoria (2026-12-05): chosen for a new material (no default); a material of the stock comes with its own, and
  // another one chosen here reclassifies it in the stock.
  const categories = options.categories?.[line.stock] || [], own = material ? (categories.some((item) => item.key === material.icon) ? material.icon : categories[0]?.key || '') : ''
  return <article className="stock-entry-line" aria-label={`Material ${number}`}>
    <header><div><strong>{number}. {line.name.trim() ? upper(line.name.trim()) : 'Material'}</strong>{fresh && <span className="stock-entry-tag">Material novo</span>}{line.orderCode && <span className="stock-entry-tag">Pedido da {line.orderCode}</span>}</div>
      <button type="button" className="payable-icon" title="Remover material" aria-label={`Remover material ${number}`} disabled={disabled || count === 1} onClick={onRemove}><Trash2 size={16} /></button></header>
    <div className={`stock-entry-fields ${fresh ? 'stock-entry-fields--new' : ''}`}>
      <label className="stock-entry-name">Material *<MaterialName line={line} options={options.materials} bought={bought} disabled={disabled} onChange={onChange} /></label>
      <label className="stock-entry-stock">Entra em<select aria-label={`Estoque do material ${number}`} value={line.stock} disabled={disabled || Boolean(line.materialRequestId)} onChange={(event) => onChange({ stock: event.target.value, materialId: null, unit: event.target.value === 'admin' ? 'un' : 'kg', category: '' })}>{Object.entries(stockNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <div className="stock-entry-category"><span>Categoria{material ? '' : ' *'}</span><CategoryPicker stock={line.stock} categories={categories} icons={options.categoryIcons || []} value={line.category || own} label={`Categoria do material ${number}`} invalid={missingCategory} disabled={disabled} onChange={(category) => onChange({ category })} onCreated={onCategories} />
        <small className="stock-category-hint">{material ? (line.category && line.category !== own ? 'A categoria do material muda no estoque.' : 'Já cadastrado: vem com a categoria dele.') : `Onde o material aparece no ${stockNames[line.stock]}.`}</small></div>
      {fresh && <><label className="stock-entry-new">Unidade<select aria-label={`Unidade do material ${number}`} value={unit} disabled={disabled} onChange={(event) => onChange({ unit: event.target.value })}>{materialUnits.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="stock-entry-new">Estoque mínimo<input type="number" aria-label={`Estoque mínimo do material ${number}`} min="0" step={step} value={line.minimum} disabled={disabled} onChange={(event) => onChange({ minimum: event.target.value })} /></label></>}
      <label className="stock-entry-amount">Quantidade ({unit}) *<input type="number" aria-label={`Quantidade do material ${number}`} required min={step} step={step} inputMode={wholeUnit(unit) ? 'numeric' : 'decimal'} value={line.quantity} disabled={disabled} onChange={(event) => onChange({ quantity: event.target.value })} />{material && <small className="payable-hint">No estoque: {formatQuantity(material.quantity, unit)}{quantity > 0 ? ` → ${formatQuantity(material.quantity + quantity, unit)}` : ''}</small>}</label>
      <label className="stock-entry-amount">Valor unitário<MoneyInput aria-label={`Valor unitário do material ${number}`} value={line.unitPrice} disabled={disabled} onChange={(unitPrice) => { if (unitPrice !== line.unitPrice) onChange({ unitPrice }) }} /></label>
      <label className="stock-entry-amount">Valor total<MoneyInput aria-label={`Valor total do material ${number}`} value={line.total} disabled={disabled} onChange={(total) => { if (total !== line.total) onChange({ total }) }} /></label>
      <label className="stock-entry-half">Classificação{classified ? ' *' : ''}<ClassificationSelect classifications={options.classifications} use="payable" keep={[line.classificationId].filter(Boolean)} required={classified} label={`Classificação do material ${number}`} value={line.classificationId} disabled={disabled} onChange={(classificationId) => onChange({ classificationId })} /></label>
      <label className="stock-entry-half">CFOP<CfopSelect cfops={options.cfops} uf={uf} label={`CFOP do material ${number}`} placeholder={noteCfop ? `O da nota (${noteCfop})` : 'Sem CFOP'} value={line.cfop} disabled={disabled} onChange={(cfop) => onChange({ cfop })} /></label>
    </div>
  </article>
}

// `stock`: where a new line enters. `first`: the line a material request starts with. `onSaved(entry)` after saving.
export default function StockEntryModal({ stock = 'factory', first = null, onClose, onSaved }) {
  const formId = useId(), [clientKey] = useState(newId)
  const [options, setOptions] = useState(null), [loadError, setLoadError] = useState('')
  const [note, setNote] = useState({ supplierId: '', supplierUf: '', documentNumber: '', accessKey: '', issueDate: '', total: '', cfop: '', freight: '', taxes: '', discount: '' })
  const [lines, setLines] = useState(() => [first ? withValues(emptyLine('factory', first), {}) : emptyLine(stock)])
  const [finance, setFinance] = useState('payable'), [description, setDescription] = useState(''), [installments, setInstallments] = useState([{ dueDate: '', value: '' }]), [ownInstallments, setOwnInstallments] = useState(false)
  const [payment, setPayment] = useState({ date: todayBahia(), method: 'pix', bankId: '' }), [payableIds, setPayableIds] = useState([])
  const [files, setFiles] = useState([]), [reading, setReading] = useState(null), [choices, setChoices] = useState(null), [readingFile, setReadingFile] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [askDifference, setAskDifference] = useState(false), [registering, setRegistering] = useState(null)
  const [duplicate, setDuplicate] = useState(null), [confirmingDuplicate, setConfirmingDuplicate] = useState(false), [checked, setChecked] = useState(false)
  const fileInput = useRef(null), differenceBox = useRef(null), touched = useRef(false)
  const [readOptions] = useState(() => latestOnly(() => payableRequest('/stock-entries/options')))
  useEffect(() => {
    let active = true
    const load = () => readOptions((result) => { if (active) { setOptions(result); setLoadError('') } }).catch((caught) => { if (active) setLoadError(caught.message) })
    load()
    const stop = pollWhileVisible(load, 30000, ['data', 'finance'])
    return () => { active = false; stop() }
  }, [])

  // ——— Numbers of the entry ———
  const sumCents = lines.reduce((sum, line) => sum + safeCents(line.total), 0)
  const typedCents = sumCents + safeCents(note.freight) + safeCents(note.taxes) - safeCents(note.discount)
  const noteCents = note.total ? safeCents(note.total) : 0
  const accountCents = noteCents || Math.max(0, typedCents)
  const difference = noteCents ? noteCents - typedCents : 0
  const generates = finance === 'payable' || finance === 'treasury'
  const installmentSum = installments.reduce((sum, row) => sum + safeCents(row.value), 0)
  const uf = note.supplierUf || options?.supplierStates[note.supplierId] || ''
  const memory = (options?.memory || []).filter((row) => String(row.supplierId) === String(note.supplierId))

  useEffect(() => { setAskDifference(false); setDuplicate(null) }, [lines, note, finance, installments, payment, payableIds, files])
  // Typed only as a quantity, the installments follow the total; read from the note or changed by hand, they stay.
  useEffect(() => {
    if (ownInstallments || installments.length < 2 || !installments[0].dueDate || !accountCents) return
    setInstallments(makeInstallments(accountCents, installments[0].dueDate, installments.length).map((row) => ({ dueDate: row.dueDate, value: decimal(row.valueCents) })))
  }, [accountCents, installments.length, installments[0]?.dueDate, ownInstallments])

  const change = (patch) => { touched.current = true; setNote((current) => ({ ...current, ...patch })) }
  // What is remembered of this supplier fills in only what is still blank.
  const remembered = (line, rows) => rows.find((row) => row.stock === line.stock && line.materialId != null && Number(row.materialId) === Number(line.materialId))
  const fillLine = (line, rows) => { const found = remembered(line, rows); return found ? { ...line, classificationId: line.classificationId || found.classificationId || '', cfop: line.cfop || found.cfop || '' } : line }
  function changeLine(key, patch) {
    touched.current = true
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line
      const next = withValues(line, patch)
      if (!('materialId' in patch) || patch.materialId == null) return next
      // Another material chosen: the classification that only came along with the line above gives way to the remembered one.
      const found = remembered(next, memory)
      return found ? { ...next, classificationId: found.classificationId || next.classificationId, cfop: found.cfop || next.cfop } : next
    }))
  }
  function chooseSupplier(supplierId, patch = {}, source = options) {
    const rows = (source?.memory || []).filter((row) => String(row.supplierId) === String(supplierId))
    change({ supplierUf: '', ...patch, supplierId, cfop: note.cfop || rows.find((row) => row.noteCfop)?.noteCfop || '' })
    setLines((current) => current.map((line) => fillLine(line, rows)))
  }
  function addLine() {
    touched.current = true
    const last = lines.at(-1)
    const line = emptyLine(last?.stock || stock, { classificationId: last?.classificationId || '' })
    setLines((current) => [...current, line])
    setAskDifference(false)
    setTimeout(() => document.querySelector(`[data-stock-line="${line.key}"] input`)?.focus(), 0)
  }
  function changeInstallment(index, key, value) {
    touched.current = true
    setInstallments((current) => current.map((row, i) => i === index ? { ...row, [key]: value } : row))
    if (key === 'value' || index > 0) setOwnInstallments(true)
  }
  function changeCount(value) {
    const count = Math.max(1, Math.min(60, Number(value) || 1))
    touched.current = true
    setOwnInstallments(false)
    setInstallments((current) => Array.from({ length: count }, (_, index) => current[index] || { dueDate: '', value: '' }))
  }

  // ——— The PDF of the note ———
  function apply(found, file) {
    touched.current = true
    setChoices(null); setReading(found); setError('')
    setFiles((current) => [file, ...current.filter((item) => item !== file && item.name !== reading?.fileName)])
    const patch = { accessKey: found.accessKey || '', supplierUf: found.supplierUf || '' }
    if (found.documentNumber) patch.documentNumber = found.documentNumber
    if (found.issueDate) patch.issueDate = found.issueDate
    if (found.totalCents) patch.total = decimal(found.totalCents)
    if (found.totalCents || found.productsCents) Object.assign(patch, { freight: found.freightCents ? decimal(found.freightCents) : '', taxes: found.taxesCents ? decimal(found.taxesCents) : '', discount: found.discountCents ? decimal(found.discountCents) : '' })
    if (found.supplierId) chooseSupplier(found.supplierId, patch)
    else change({ ...patch, ...(found.supplierDocument || found.supplierName ? { supplierId: '' } : {}) })
    const rows = noteInstallments(found)
    if (rows.length) { setInstallments(rows); setOwnInstallments(rows.length > 1) }
    // The note is already in Contas a Pagar: linking it is what is wanted almost always.
    if (found.repeated?.payableIds.length && options?.canLink) { setFinance('linked'); setPayableIds(found.repeated.payableIds) }
  }
  async function readFile(file) {
    if (!file) return
    setReadingFile(true); setError(''); setChoices(null)
    try {
      const items = await readSupplierNotes(file)
      if (items.length === 1) apply(items[0], file)
      else setChoices({ items, file })
    } catch (caught) { setError(caught.message) } finally { setReadingFile(false) }
  }

  // ——— Saving ———
  function problem() {
    for (const [index, line] of lines.entries()) {
      if (!line.name.trim()) return `Informe o material ${index + 1}.`
      if (!(Number(line.quantity) > 0)) return `Informe a quantidade de ${upper(line.name.trim())}.`
      if (line.materialId == null && !line.category) return `Escolha a categoria de ${upper(line.name.trim())}.`
      if (!validQuantityFor(line.quantity, line.unit)) return `${upper(line.name.trim())}: material contado por unidade aceita só quantidades inteiras.`
    }
    if (typedCents < 0) return 'O desconto é maior que o valor dos materiais. Confira a conferência.'
    if (generates && !accountCents) return 'Informe o valor dos materiais ou o valor da nota para gerar a conta.'
    if (finance === 'payable' && installments.length > 1 && installmentSum !== accountCents) return `A soma das parcelas (${money(installmentSum)}) deve ser igual ao valor da conta (${money(accountCents)}).`
    if (finance === 'treasury' && payment.date > todayBahia()) return 'O pagamento não pode ter data futura.'
    if (finance === 'linked' && !payableIds.length) return 'Selecione a conta que já foi lançada.'
    return ''
  }
  async function send(payload) {
    const result = await payableRequest('/stock-entries', 'POST', payload)
    await onSaved(result.item)
  }
  async function submit(accepted = false) {
    const message = problem()
    setChecked(true)
    if (message) { setError(message); return }
    setError('')
    if (difference && !accepted) { setAskDifference(true); setTimeout(() => differenceBox.current?.scrollIntoView({ block: 'center' }), 0); return }
    setBusy(true)
    let payload
    try {
      const fileIds = await uploadPayableFiles(files)
      payload = {
        clientKey, finance, supplierId: note.supplierId || null, supplierUf: uf, documentNumber: note.documentNumber, accessKey: note.accessKey, issueDate: note.issueDate || null, totalCents: noteCents, freightCents: safeCents(note.freight), taxesCents: safeCents(note.taxes), discountCents: safeCents(note.discount), cfop: note.cfop || null, fileIds, description,
        installments: installments.length > 1 ? installments : [{ dueDate: installments[0].dueDate, value: decimal(accountCents) }], ...payment, payableIds,
        lines: lines.map((line) => ({ stock: line.stock, materialId: line.materialId, name: line.name.trim(), icon: line.category || null, unit: line.unit, minimum: Number(line.minimum) || 0, quantity: Number(line.quantity), totalCents: safeCents(line.total), classificationId: line.classificationId || null, cfop: line.cfop || null, materialRequestId: line.materialRequestId || null, receiptId: line.receiptId || null })),
      }
      await send(payload)
    } catch (caught) { const found = duplicateOf(caught, payload); if (found) setDuplicate(found); else setError(caught.message); setBusy(false) }
  }
  async function confirmDuplicate() { await send({ ...duplicate.payload, allowDuplicate: true }) }
  function close() {
    if (busy) return
    if (touched.current && !window.confirm('Descartar o que foi digitado nesta entrada?')) return
    onClose()
  }

  const differenceText = difference > 0 ? `Faltam ${money(difference)}. Confira se faltou algum material.` : `Passou ${money(-difference)}. Confira as quantidades e os valores digitados.`
  const visibleChoices = financeChoices.filter(([key]) => key !== 'linked' || options?.canLink)
  return <PayableModal title="Dar entrada" className="payable-modal--form stock-entry-modal" wide busy={busy} onClose={close} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={close}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy || !options}><PackagePlus size={16} />{busy ? 'Salvando...' : 'Salvar entrada'}</button></>}>
    {!options ? loadError ? <p className="admin-tool-error" role="alert">{loadError}</p> : <p>Carregando...</p> : <form id={formId} className="payable-form payable-entry-form stock-entry-form" onSubmit={(event) => { event.preventDefault(); submit() }}><fieldset disabled={busy}>
      <section className="stock-entry-section"><div className="stock-entry-heading"><h3>Nota fiscal</h3><span className="payable-hint">Opcional. Anexe o PDF para o sistema preencher, ou digite.</span>
        <button type="button" className="admin-tool-button" disabled={busy || readingFile} onClick={() => fileInput.current.click()}><FileUp size={16} />{readingFile ? 'Lendo a nota...' : 'Anexar nota (PDF)'}</button><input ref={fileInput} type="file" hidden accept="application/pdf,.pdf" aria-label="Nota em PDF" onChange={(event) => { const [file] = event.target.files; event.target.value = ''; readFile(file) }} /></div>
        {choices && <div className="invoice-reading" role="status"><p>Este PDF tem {choices.items.length} notas. Qual é a desta entrada?</p><div className="stock-entry-choices">{choices.items.map((item, index) => <button type="button" className="admin-tool-button" key={index} onClick={() => apply(item, choices.file)}>{noteTitle(item)}{item.totalCents ? ` · ${money(item.totalCents)}` : ''}</button>)}</div></div>}
        {reading && <InvoiceReading note={reading} supplierId={note.supplierId} disabled={busy} onRegister={(initial) => setRegistering(initial)} />}
        <div className="stock-entry-note">
          <div className="payable-supplier-field stock-entry-supplier"><label>Fornecedor{generates ? ' *' : ''}<select aria-label="Fornecedor" required={generates} value={note.supplierId} onChange={(event) => chooseSupplier(event.target.value)}><option value="">Selecione</option>{options.suppliers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><button type="button" className="payable-link" onClick={() => setRegistering({})}>Cadastrar fornecedor</button></div>
          <label>Número da nota<input aria-label="Número da nota" maxLength={160} value={note.documentNumber} onChange={(event) => change({ documentNumber: event.target.value })} /></label>
          <label>Data de emissão<input type="date" aria-label="Data de emissão" value={note.issueDate} onChange={(event) => change({ issueDate: event.target.value })} /></label>
          <label>Valor da nota<MoneyInput aria-label="Valor da nota" value={note.total} onChange={(total) => { if (total !== note.total) change({ total }) }} /></label>
          <label className="stock-entry-cfop">CFOP da nota<CfopSelect cfops={options.cfops} uf={uf} label="CFOP da nota" value={note.cfop} onChange={(cfop) => change({ cfop })} /></label>
        </div>
      </section>

      <section className="stock-entry-section"><div className="stock-entry-heading"><h3>Materiais</h3><span className="payable-hint">Digite todos os materiais da nota.</span></div>
        {lines.map((line, index) => <div key={line.key} data-stock-line={line.key}><EntryLine line={line} index={index} count={lines.length} options={options} missingCategory={checked && line.materialId == null && Boolean(line.name.trim()) && !line.category} onCategories={(stock, result) => setOptions((current) => ({ ...current, categories: { ...current.categories, [stock]: result.items } }))} noteCfop={note.cfop} uf={uf} bought={memory} disabled={busy} classified={generates} onChange={(patch) => changeLine(line.key, patch)} onRemove={() => { touched.current = true; setLines((current) => current.filter((item) => item.key !== line.key)) }} /></div>)}
        <button type="button" className="admin-tool-button stock-entry-add" disabled={lines.length >= 100} onClick={addLine}><Plus size={16} />Adicionar material</button>
      </section>

      <section className="stock-entry-section"><div className="stock-entry-heading"><h3>Conferência</h3></div>
        <div className="stock-entry-check">
          <p><span>Materiais</span><strong>{money(sumCents)}</strong></p>
          <label>Frete<MoneyInput aria-label="Frete" value={note.freight} onChange={(freight) => { if (freight !== note.freight) change({ freight }) }} /></label>
          <label>Impostos<MoneyInput aria-label="Impostos" value={note.taxes} onChange={(taxes) => { if (taxes !== note.taxes) change({ taxes }) }} /></label>
          <label>Desconto<MoneyInput aria-label="Desconto" value={note.discount} onChange={(discount) => { if (discount !== note.discount) change({ discount }) }} /></label>
          <p><span>Total digitado</span><strong>{money(typedCents)}</strong></p>
        </div>
        {!noteCents ? <p className="payable-hint stock-entry-status">Sem o valor da nota, a conta usa o total digitado.</p> : !difference ? <p className="stock-entry-status stock-entry-status--ok"><CircleCheck size={16} aria-hidden="true" />Confere com a nota: {money(noteCents)}.</p>
          : <div ref={differenceBox} className={`stock-entry-status stock-entry-status--off ${askDifference ? 'stock-entry-status--ask' : ''}`} role={askDifference ? 'alert' : undefined}><TriangleAlert size={16} aria-hidden="true" /><p>A nota é de {money(noteCents)} e você digitou {money(typedCents)}. {differenceText}</p>{askDifference && <div><button type="button" className="admin-tool-button" onClick={addLine}><Plus size={15} />Incluir material</button><button type="button" className="admin-tool-button" onClick={() => submit(true)}>Salvar mesmo assim</button></div>}</div>}
        {(safeCents(note.freight) > 0 || safeCents(note.taxes) > 0 || safeCents(note.discount) > 0) && <p className="payable-hint">Frete, impostos e desconto são divididos no custo dos materiais.</p>}
      </section>

      <section className="stock-entry-section"><div className="stock-entry-heading"><h3>Conta a pagar</h3>{generates && accountCents > 0 && <strong className="stock-entry-account">{money(accountCents)}</strong>}</div>
        <div className={`finance-choice stock-entry-finance ${visibleChoices.length === 3 ? 'stock-entry-finance--three' : ''}`} role="group" aria-label="Conta a pagar">{visibleChoices.map(([key, label, text, Icon]) => <button type="button" key={key} aria-pressed={finance === key} onClick={() => { touched.current = true; setFinance(key) }}><Icon size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{text}</small></span></button>)}</div>
        {finance === 'payable' && <><div className="stock-entry-due"><label>Parcelas<input type="number" aria-label="Quantidade de parcelas" min={1} max={60} required value={installments.length} onChange={(event) => changeCount(event.target.value)} /></label>
          {installments.length === 1 && <label>Vencimento *<input type="date" aria-label="Vencimento" required value={installments[0].dueDate} onChange={(event) => changeInstallment(0, 'dueDate', event.target.value)} /></label>}
          <label className="stock-entry-description">Descrição da conta<input aria-label="Descrição da conta" maxLength={5000} placeholder="Compra de material" value={description} onChange={(event) => { touched.current = true; setDescription(event.target.value) }} /></label></div>
          {installments.length > 1 && <div className="stock-entry-installments">{installments.map((row, index) => <div key={index}><strong>{index + 1}/{installments.length}</strong><label>Vencimento<input type="date" aria-label={`Vencimento da parcela ${index + 1}`} required value={row.dueDate} onChange={(event) => changeInstallment(index, 'dueDate', event.target.value)} /></label><label>Valor<MoneyInput aria-label={`Valor da parcela ${index + 1}`} required positive value={row.value} onChange={(value) => { if (value !== row.value) changeInstallment(index, 'value', value) }} /></label></div>)}<p className={installmentSum === accountCents ? 'payable-hint' : 'receivable-sum--off'}>Soma das parcelas: {money(installmentSum)} de {money(accountCents)}</p></div>}</>}
        {finance === 'treasury' && <div className="stock-entry-due"><label>Data do pagamento<input type="date" aria-label="Data do pagamento" required max={todayBahia()} value={payment.date} onChange={(event) => setPayment({ ...payment, date: event.target.value })} /></label><label>Forma de pagamento<select aria-label="Forma de pagamento" value={payment.method} onChange={(event) => setPayment({ ...payment, method: event.target.value })}>{Object.entries(settlementMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><BankSelect value={payment.bankId} onChange={(bankId) => setPayment({ ...payment, bankId })} /><label className="stock-entry-description">Descrição da conta<input aria-label="Descrição da conta" maxLength={5000} placeholder="Compra de material" value={description} onChange={(event) => { touched.current = true; setDescription(event.target.value) }} /></label></div>}
        {finance === 'linked' && <AccountPicker supplierId={note.supplierId} selected={payableIds} disabled={busy} onChange={(ids) => { touched.current = true; setPayableIds(ids) }} />}
        {finance === 'none' && <p className="payable-hint">A entrada fica marcada como "Sem conta". Depois, use Vincular na lista de Entradas.</p>}
      </section>

      <FilePicker files={files} setFiles={(next) => { touched.current = true; setFiles(next) }} title="Anexos (nota, boleto)" disabled={busy} />
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
      {duplicate && <DuplicateWarning duplicate={duplicate} onProceed={() => setConfirmingDuplicate(true)} />}
    </fieldset></form>}
    {confirmingDuplicate && duplicate && <DuplicateConfirm duplicate={duplicate} kind="payable" onClose={() => setConfirmingDuplicate(false)} onConfirm={confirmDuplicate} />}
    {registering && <SupplierQuickForm initial={registering} onClose={() => setRegistering(null)} onCreated={async (supplier) => { const next = { ...options, suppliers: [...options.suppliers.filter((row) => row.id !== supplier.id), supplier].sort(byName) }; setOptions(next); setRegistering(null); chooseSupplier(supplier.id, { supplierUf: note.supplierUf }, next) }} />}
  </PayableModal>
}
