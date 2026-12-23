import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ArrowLeft, BadgeCheck, FileText, Plus, Search, Settings, Split, Trash2, X } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import MoneyInput from './MoneyInput.jsx'
import ProposalSettingsModal from './ProposalSettingsModal.jsx'
import { payableRequest } from './payablesApi.js'
import { amountWithPercent, itemTotal, LABOR_SITUATIONS, laborHours, laborParts, laborRowTotal, letterAmounts, letterTotal, PRICE_LIST_MODELS, rateFor, round2, situationLabels, situationNames, tableTotals } from '../server/proposalMath.js'
import { PAYMENT_DAYS_MAX, paymentDaysText } from '../server/clientPaymentTerm.js'
import { upper } from './displayCase.js'
import { sameWorkText } from '../server/workText.js'
import { chargeSituationNames } from '../server/labelQuoteRules.js'
import { taxClassificationOf, taxClassificationOptions } from '../server/taxClassification.js'
import LabelQuotePricing from './LabelQuotePricing.jsx'
import './proposalDocuments.css'

// A text box that opens already tall enough for what is typed (and follows while typing), so the text is read without
// enlarging it by hand. It stops growing at a limit and scrolls beyond it.
function AutoTextarea({ value, minRows = 2, maxHeight = 360, ...props }) {
  const ref = useRef(null)
  const fit = () => {
    const box = ref.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight + 2, maxHeight)}px`
  }
  useLayoutEffect(fit, [value])
  useEffect(() => {
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  return <textarea ref={ref} rows={minRows} value={value} {...props} />
}

export const proposalModels = [
  { key: 'model-a', title: 'Modelo A', subtitle: 'Escopo e preço global', example: 'Carta de proposta com o escopo em tópicos e um único valor global. Use quando o serviço é cobrado como um todo, como mão de obra ou serviço fechado.' },
  { key: 'model-b', title: 'Modelo B', subtitle: 'Composição detalhada', example: 'Carta de proposta com o valor de cada item do escopo, subtotais por grupo e total. Use quando o cliente pede o preço separado por etapa ou parte.' },
  { key: 'nestle', title: 'Nestlé (FS-3055)', subtitle: 'Planilha de preços da Nestlé', example: 'Formulário do próprio cliente: horas e materiais calculados pela tabela de preços da Nestlé, com código SAP. Use nas solicitações da Nestlé.' },
  { key: 'etiqueta', title: 'Etiqueta', subtitle: 'Planilha de preços da GMAC', example: 'Planilha da GMAC para serviços identificados por número de etiqueta: horas e materiais pela tabela da GMAC, com frete e total.' },
]
export const modelLabel = (document) => !document ? '' : document.model === 'nestle' ? `Nestlé FS-3055 nº ${document.number}` : document.model === 'etiqueta' ? `Etiqueta ${document.labelNumber || 'sem número'}` : `${document.model === 'model-b' ? 'Modelo B' : 'Modelo A'} · cotação ${document.quoteNumber}`

const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const decimal = (value) => value === '' || value == null ? '' : String(value).replace('.', ',')
const parseDecimal = (value) => { const text = String(value ?? '').trim().replace(/\./g, '').replace(',', '.'); return text === '' ? null : Number(text) }
const apiMoney = (value) => Number(value) ? Number(value).toFixed(2) : ''
const proposalUnit = (unit) => /^kg$/i.test(unit || '') ? 'kg' : /^m$/i.test(unit || '') ? 'm' : /^(cj|conjunto)$/i.test(unit || '') ? 'Cj' : /^(par|pares)$/i.test(unit || '') ? 'Par' : 'Un'

function QuantityInput({ value, onChange, label }) {
  const [text, setText] = useState(decimal(value))
  useEffect(() => { if (parseDecimal(text) !== (value ?? null)) setText(decimal(value)) }, [value])
  return <input className="proposal-qty" inputMode="decimal" aria-label={label} value={text} placeholder="0" onChange={(event) => { setText(event.target.value); const number = parseDecimal(event.target.value); if (number === null || (Number.isFinite(number) && number >= 0)) onChange(number) }} />
}

// Classificação tributária (IBS/CBS) of an NBS, under its code: filled when the NBS accepts only one, chosen otherwise.
function TaxClassification({ entry, onChange }) {
  const options = taxClassificationOptions(entry.code), chosen = taxClassificationOf(entry)
  if (options.length === 1) return <span className="fiscal-class"><b>Classificação tributária</b><span><strong>{chosen.code}</strong> {chosen.description}</span></span>
  return <label className={`fiscal-class${chosen ? '' : ' fiscal-class--missing'}`}><b>Classificação tributária *</b><select required aria-label={`Classificação tributária do NBS ${entry.code}`} value={chosen?.code || ''} onChange={(event) => onChange(options.find((option) => option.code === event.target.value) || null)}>
    <option value="">Selecione a classificação</option>
    {options.map((option) => <option key={option.code} value={option.code}>{option.code} · {option.description}</option>)}
  </select>{chosen && <small>{chosen.description}</small>}</label>
}

// CNAE, NBS and NCM come from the official catalogs synchronized every week. Each one is a list: a contract may have
// several codes. The first CNAE is the main one.
function FiscalPicker({ kind, label, values = [], onChange, cnpj, hint }) {
  const [query, setQuery] = useState(''), [items, setItems] = useState([]), [open, setOpen] = useState(false), [error, setError] = useState('')
  const listId = useId()
  useEffect(() => {
    if (!open) return undefined
    const timer = setTimeout(() => payableRequest(`/fiscal/search?kind=${kind}&q=${encodeURIComponent(query)}&cnpj=${encodeURIComponent(cnpj || '')}`).then((data) => { setItems(data.items); setError('') }).catch((caught) => setError(caught.message)), 200)
    return () => clearTimeout(timer)
  }, [kind, query, cnpj, open])
  const pattern = { cnae: /^\d{4}-\d\/\d{2}$/, nbs: /^\d\.\d{4}\.\d{2}\.\d{2}$/, ncm: /^\d{4}\.\d{2}\.\d{2}$/ }[kind]
  const typed = query.trim()
  const choose = (item) => { if (!values.some((entry) => entry.code === item.code)) onChange([...values, item]); setQuery(''); setOpen(false) }
  const remove = (code) => onChange(values.filter((entry) => entry.code !== code))
  const makeMain = (code) => onChange([...values.filter((entry) => entry.code === code), ...values.filter((entry) => entry.code !== code)])
  return <div className="fiscal-picker">
    <label>{label}<span className="fiscal-picker-search"><Search size={15} aria-hidden="true" /><input role="combobox" aria-expanded={open} aria-controls={listId} aria-label={label} value={query} placeholder={values.length ? 'Adicionar outro código' : 'Busque por código ou descrição'} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(event) => { setQuery(event.target.value); setOpen(true) }} /></span></label>
    {open && <ul id={listId} role="listbox" className="fiscal-picker-list">
      {items.map((item) => <li key={item.code} role="option" aria-selected={values.some((entry) => entry.code === item.code)}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}><strong>{item.code}</strong><span>{item.description}{item.group ? <small>{item.group}</small> : null}</span>{kind === 'cnae' && (item.registered ? <em className="fiscal-badge fiscal-badge--ok">No CNPJ</em> : <em className="fiscal-badge fiscal-badge--warn">Fora do CNPJ</em>)}</button></li>)}
      {!items.length && pattern.test(typed) && <li role="option" aria-selected="false"><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose({ code: typed, description: '' })}><strong>{typed}</strong><span>Usar o código digitado</span></button></li>}
      {!items.length && !pattern.test(typed) && <li className="fiscal-picker-empty">{error || (query ? 'Nenhum código encontrado.' : 'Digite para buscar.')}</li>}
    </ul>}
    {values.length ? values.map((value, index) => <div className="fiscal-picker-value" key={value.code}><strong>{value.code}</strong><span>{value.description || 'Descrição não informada'}{kind === 'cnae' && values.length > 1 && (index === 0 ? <em className="fiscal-badge fiscal-badge--main">Principal</em> : <button type="button" className="payable-link fiscal-make-main" onClick={() => makeMain(value.code)}>Tornar principal</button>)}</span>{kind === 'cnae' && value.registered === false && <em className="fiscal-badge fiscal-badge--warn"><AlertTriangle size={13} aria-hidden="true" />Não registrado no CNPJ da emissora</em>}<button type="button" className="payable-link" onClick={() => remove(value.code)}>Remover</button>{kind === 'nbs' && <TaxClassification entry={value} onChange={(classification) => onChange(values.map((entry) => entry.code === value.code ? { ...entry, classification } : entry))} />}</div>) : hint && <small className="payable-hint">{hint}</small>}
  </div>
}

const fiscalList = (value) => (Array.isArray(value) ? value : value ? [value] : []).filter((entry) => entry?.code)
const technicianOf = (issuer) => ({ name: issuer?.technician || '', registry: issuer?.technicianRegistry || '', phone: issuer?.technicianPhone || '' })

// Where the payment term came from and what happens to it (server/proposalDocuments.js rememberClientPaymentDays).
function paymentHint(client, days) {
  if (!client) return 'Cliente sem cadastro: o prazo vale só para este documento.'
  const name = upper(client.name)
  if (client.paymentDays) return Number(days) === client.paymentDays ? `Do cadastro de ${name}.` : `O cadastro de ${name} tem ${paymentDaysText(client.paymentDays)}; o valor daqui vale só para este documento.`
  return days ? `Ao gerar o PDF, o prazo fica salvo no cadastro de ${name}.` : `${name} ainda não tem prazo de pagamento cadastrado.`
}

// Under the Escopo (the Descrição do serviço of the sheets): every model opens only with the title (server/offerItems.js).
const internalDescription = 'Vem só com o título da oferta. A descrição da oferta é interna e não vai para o PDF.'
const moreForTheClient = `${internalDescription} Se o cliente precisar de mais detalhes, escreva aqui.`

// Desconto e juros (2026-12-22), at the end of the letters A and B: in R$ over the Preço global, with the % beside. Each one
// is printed only when its box is marked (2026-12-23, unmarked by default); otherwise it goes inside the price of the items.
const letterDocument = (draft) => ({ items: draft.items.map((item) => ({ ...item, unitPrice: Number(item.unitPrice) || 0 })), discountValue: Number(draft.discountValue) || 0, interestValue: Number(draft.interestValue) || 0, showDiscount: draft.showDiscount === true, showInterest: draft.showInterest === true })
function LetterAdjustments({ draft, set }) {
  const amounts = letterAmounts(letterDocument(draft)), adjusted = amounts.discountValue > 0 || amounts.interestValue > 0
  const tooMuch = amounts.discountValue > 0 && amounts.discountValue >= amounts.original
  const share = (value, percent) => value > 0 ? `${String(percent).replace('.', ',')}% do valor original` : 'Sem valor informado'
  return <section className="proposal-doc-section proposal-adjustments"><h3>Desconto e juros</h3>
    <p className="payable-hint">Com “Mostrar no PDF” marcado, o PDF exibe o valor original, o desconto ou os juros e o valor final. Desmarcado, o ajuste é incluído no preço dos itens, sem ser mencionado.</p>
    <div className="proposal-doc-grid">
      <div className="proposal-adjust-field"><label>Desconto<MoneyInput aria-label="Desconto" value={draft.discountValue || ''} onChange={(value) => set('discountValue', value)} /><small className="payable-hint">{share(amounts.discountValue, amounts.discount)}</small></label><label className="proposal-doc-check"><input type="checkbox" aria-label="Mostrar o desconto no PDF" checked={draft.showDiscount === true} onChange={(event) => set('showDiscount', event.target.checked)} />Mostrar no PDF</label></div>
      <div className="proposal-adjust-field"><label>Juros<MoneyInput aria-label="Juros" value={draft.interestValue || ''} onChange={(value) => set('interestValue', value)} /><small className="payable-hint">{share(amounts.interestValue, amounts.interest)}</small></label><label className="proposal-doc-check"><input type="checkbox" aria-label="Mostrar os juros no PDF" checked={draft.showInterest === true} onChange={(event) => set('showInterest', event.target.checked)} />Mostrar no PDF</label></div>
    </div>
    {adjusted && <dl className="proposal-adjust-summary" aria-label="Valores da proposta">
      <div><dt>Valor original</dt><dd>{money(amounts.original)}</dd></div>
      {amounts.discountValue > 0 && <div><dt>Desconto</dt><dd>− {amountWithPercent(amounts.discountValue, amounts.discount)}</dd></div>}
      {amounts.interestValue > 0 && <div><dt>Juros</dt><dd>+ {amountWithPercent(amounts.interestValue, amounts.interest)}</dd></div>}
      <div className="proposal-adjust-final"><dt>Valor final</dt><dd>{money(amounts.total)}</dd></div>
    </dl>}
    {tooMuch && <p className="admin-tool-error" role="alert">O desconto deve ser menor que o valor original da proposta.</p>}
  </section>
}

function LetterForm({ model, draft, setDraft, settings, catalog, paymentClient, labelCalc = null }) {
  const issuer = settings.issuers.find((item) => item.id === draft.issuerId)
  const set = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  const setItem = (index, field, value) => setDraft((current) => ({ ...current, items: current.items.map((item, position) => position === index ? { ...item, [field]: value } : item) }))
  // An item written like the Objeto follows it (2026-11-30): the correction of the Objeto reaches the 3.1 line too. An
  // item changed on its own stops following. The Escopo opens with the title too (2026-12-11) and follows it the same way.
  const setSubject = (value) => setDraft((current) => ({ ...current, subject: value, scope: sameWorkText(current.scope.join('\n'), current.subject) ? [value] : current.scope, items: current.items.map((item) => sameWorkText(item.description, current.subject) ? { ...item, description: value } : item) }))
  const total = letterTotal({ items: draft.items.map((item) => ({ ...item, unitPrice: Number(item.unitPrice) || 0 })) })
  const registered = (code) => catalog?.companies?.find((company) => company.cnpj === issuer?.cnpj.replace(/\D/g, ''))?.activities?.some((row) => row.code === code)
  const scopeText = draft.scope.join('\n')
  const missingCode = !fiscalList(draft.fiscal.nbs).length && !fiscalList(draft.fiscal.ncm).length
  return <div className="proposal-doc-form">
    <section className="proposal-doc-section"><h3>Identificação</h3><div className="proposal-doc-grid">
      <label>Empresa emissora<select aria-label="Empresa emissora" value={draft.issuerId} onChange={(event) => { const next = settings.issuers.find((item) => item.id === event.target.value); const keep = JSON.stringify(draft.technician) !== JSON.stringify(technicianOf(issuer)); setDraft((current) => ({ ...current, issuerId: event.target.value, technician: keep ? current.technician : technicianOf(next) })) }}>{settings.issuers.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.cnpj}</option>)}</select></label>
      <label>Data<input type="date" required value={draft.date} onChange={(event) => set('date', event.target.value)} /></label>
      <label>Nº da cotação<input required maxLength={20} value={draft.quoteNumber} onChange={(event) => set('quoteNumber', event.target.value)} /></label>
      <label className="proposal-doc-wide">Cliente (À)<input required maxLength={160} value={draft.customer} onChange={(event) => set('customer', event.target.value)} /></label>
      <label>CNPJ/CPF do cliente<input maxLength={20} value={draft.customerDocument || ''} onChange={(event) => set('customerDocument', event.target.value)} /></label>
      <label>Solicitante<input className="upper-input" maxLength={300} value={draft.requester} onChange={(event) => set('requester', event.target.value)} /></label>
      <label>Comprador<input className="upper-input" maxLength={80} value={draft.attention} onChange={(event) => set('attention', event.target.value)} /></label>
    </div></section>
    <section className="proposal-doc-section proposal-fiscal"><h3><BadgeCheck size={17} aria-hidden="true" />CNAE – Código de atividade – NCM/NBS</h3>
      <div className="proposal-doc-grid proposal-doc-grid--fiscal">
        <FiscalPicker kind="cnae" label="CNAE (código de atividade)" cnpj={issuer?.cnpj} values={fiscalList(draft.fiscal.cnae).map((entry) => ({ ...entry, registered: entry.registered ?? registered(entry.code) }))} onChange={(values) => set('fiscal', { ...draft.fiscal, cnae: values })} hint="O primeiro CNAE é o principal." />
        <FiscalPicker kind="nbs" label="NBS (serviço)" values={fiscalList(draft.fiscal.nbs)} onChange={(values) => set('fiscal', { ...draft.fiscal, nbs: values })} hint="Para serviços (Nomenclatura Brasileira de Serviços)." />
        <FiscalPicker kind="ncm" label="NCM (produto)" values={fiscalList(draft.fiscal.ncm)} onChange={(values) => set('fiscal', { ...draft.fiscal, ncm: values })} hint="Para peças vendidas como produto." />
      </div>
      {/* The CNAE is mandatory; of NBS and NCM one is enough, both are allowed. Same rule as normalizeDocument. */}
      <p className={`proposal-fiscal-rule${missingCode ? ' proposal-fiscal-rule--missing' : ''}`}>Obrigatório: o CNAE e <strong>ao menos um</strong> entre NBS (serviço) e NCM (produto). Pode informar os dois. Com NBS, a classificação tributária também é obrigatória.</p>
    </section>
    <section className="proposal-doc-section"><h3>1. Refere-se e 2. Escopo</h3>
      <label>Objeto da proposta<span className="proposal-doc-prefix">Submetemos à apreciação de V.S.ª a presente proposta para</span><input required maxLength={300} value={draft.subject} onChange={(event) => setSubject(event.target.value)} /></label>
      <label>Escopo (um tópico por linha){model === 'model-b' ? ' · numerado' : ' · em tópicos'}<AutoTextarea minRows={3} value={scopeText} onChange={(event) => set('scope', event.target.value.split('\n'))} /></label>
      <p className="payable-hint">{moreForTheClient}</p>
    </section>
    {labelCalc && <LabelQuotePricing calc={labelCalc} draft={draft} setDraft={setDraft} />}
    <section className="proposal-doc-section"><div className="proposal-doc-heading"><h3>3. Composição e preço global</h3>{model === 'model-b' && <div className="proposal-doc-tools"><button type="button" className="admin-tool-button" onClick={() => set('items', [...draft.items, { description: '', quantity: 1, unit: 'Un', unitPrice: '', group: draft.items.at(-1)?.group || '' }])}><Plus size={16} />Adicionar item</button></div>}</div>
      {model === 'model-b' && <p className="payable-hint">Itens com o mesmo grupo (ex.: Obra civil, Estrutura metálica) aparecem juntos com subtotal. Deixe em branco para não agrupar.</p>}
      <div className="proposal-items">{draft.items.map((item, index) => <div className={`proposal-item ${model === 'model-b' ? 'proposal-item--grouped' : ''}`} key={index}>
        <strong>3.{index + 1}</strong>
        {model === 'model-b' && <label>Grupo<input maxLength={60} value={item.group || ''} placeholder="Opcional" onChange={(event) => setItem(index, 'group', event.target.value)} /></label>}
        <label>Descrição<input required maxLength={300} value={item.description} onChange={(event) => setItem(index, 'description', event.target.value)} /></label>
        <label>Quantidade<QuantityInput label={`Quantidade do item ${index + 1}`} value={item.quantity} onChange={(value) => setItem(index, 'quantity', value)} /></label>
        <label>Unidade<select aria-label={`Unidade do item ${index + 1}`} value={proposalUnit(item.unit)} onChange={(event) => setItem(index, 'unit', event.target.value)}><option value="Un">Unidade</option><option value="Par">Par</option><option value="kg">Kg</option><option value="m">Metro</option><option value="Cj">Conjunto</option></select></label>
        <label>Valor unitário<MoneyInput aria-label={`Valor unitário do item ${index + 1}`} value={item.unitPrice} onChange={(value) => setItem(index, 'unitPrice', value)} /></label>
        <span className="proposal-item-total">{money(itemTotal({ ...item, unitPrice: Number(item.unitPrice) || 0 }))}</span>
        {model === 'model-b' && <button type="button" className="payable-icon" aria-label={`Remover item ${index + 1}`} disabled={draft.items.length < 2} onClick={() => set('items', draft.items.filter((_, position) => position !== index))}><Trash2 size={16} /></button>}
      </div>)}</div>
      <p className="proposal-doc-total">Preço global: <strong>{money(total)}</strong></p>
    </section>
    <section className="proposal-doc-section"><h3>4. Prazos e condições</h3><div className="proposal-doc-grid">
      <label>Prazo de entrega<input maxLength={200} value={draft.deliveryTerm} onChange={(event) => set('deliveryTerm', event.target.value)} placeholder="Ex.: 10 dias após o pedido de compra" /></label>
      <label className="proposal-doc-wide">Pagamento (dias)<input type="number" min={1} max={PAYMENT_DAYS_MAX} step={1} inputMode="numeric" value={draft.paymentDays ?? ''} onChange={(event) => set('paymentDays', event.target.value)} placeholder="Ex.: 45 (no PDF: 45 dias)" /><small className="payable-hint">{paymentHint(paymentClient, draft.paymentDays)}</small></label>
      <label>Validade (dias)<input type="number" min={1} max={365} value={draft.validityDays} onChange={(event) => set('validityDays', event.target.value)} /></label>
    </div></section>
    <section className="proposal-doc-section"><div className="proposal-doc-heading"><h3>Técnico responsável</h3><button type="button" className="payable-link" onClick={() => set('technician', technicianOf(issuer))}>Usar o padrão da empresa</button></div>
      <p className="payable-hint">Aparece no fim da proposta. Vem do cadastro da empresa emissora; a alteração vale só para esta proposta. Deixe em branco para não exibir.</p>
      <div className="proposal-doc-grid">
        <label>Técnico responsável<input maxLength={120} value={draft.technician?.name || ''} onChange={(event) => set('technician', { ...draft.technician, name: event.target.value })} /></label>
        <label>Registro (CREA)<input maxLength={60} value={draft.technician?.registry || ''} onChange={(event) => set('technician', { ...draft.technician, registry: event.target.value })} /></label>
        <label>Contato<input maxLength={40} value={draft.technician?.phone || ''} onChange={(event) => set('technician', { ...draft.technician, phone: event.target.value })} /></label>
      </div>
    </section>
    <LetterAdjustments draft={draft} set={set} />
  </div>
}

// Situations a service line can be charged in: the normal rate always, the others when the sheet has a rate for them.
const lineSituations = (row) => LABOR_SITUATIONS.filter((key) => key === 'normal' || row[key] != null)
const hoursText = (value) => `${decimal(round2(value))} h`
// Adds hours to a line (a system record moved to it); a divided line takes them in its normal part, or in the first.
// The hours of an etiqueta carry their situation (charged on Saturday → "Noturna semanal e sábados"): they go to that part of
// the line (normal when the line has no rate for it), and a line left with hours in more than one situation is divided.
function addHours(row, delta, situation = null, sheetRow = null) {
  const plus = (value) => Math.max(0, round2((Number(value) || 0) + delta)) || null
  if (situation == null) {
    if (!(Array.isArray(row.parts) && row.parts.length > 1)) return { ...row, quantity: plus(row.quantity) }
    const target = Math.max(0, row.parts.findIndex((part) => part.situation === 'normal'))
    const parts = row.parts.map((part, index) => index === target ? { ...part, quantity: plus(part.quantity) } : part)
    return { ...row, parts, quantity: laborHours({ parts }) || null }
  }
  const target = situation !== 'normal' && sheetRow && sheetRow[situation] == null ? 'normal' : situation
  const parts = laborParts(row).map((part) => ({ ...part, situation: part.situation || 'normal' }))
  const index = parts.findIndex((part) => part.situation === target)
  const at = index >= 0 ? index : delta < 0 ? Math.max(0, parts.findIndex((part) => part.situation === 'normal')) : -1
  const next = at >= 0 ? parts.map((part, position) => position === at ? { ...part, quantity: plus(part.quantity) } : part) : [...parts, { situation: target, quantity: plus(0) }]
  const filled = next.filter((part) => Number(part.quantity) > 0)
  if (filled.length > 1) return { ...row, parts: filled, situation: filled[0].situation, quantity: laborHours({ parts: filled }) || null }
  const { parts: _divided, ...single } = row
  return filled.length ? { ...single, situation: filled[0].situation, quantity: filled[0].quantity } : { ...single, situation: 'normal', quantity: null }
}

// The hours of a service line. "Dividir horas" splits them by situation (2 h normal + 2 h noturna): the PDF prints the
// line once per situation, as the client's sheet has one Situação per line.
function LaborHours({ row, onChange }) {
  const options = lineSituations(row), parts = laborParts(row), divided = Array.isArray(row.parts) && row.parts.length > 1
  const setParts = (next) => onChange(next.length > 1 ? { parts: next, situation: next[0].situation, quantity: laborHours({ parts: next }) || null } : { parts: undefined, situation: next[0].situation, quantity: next[0].quantity })
  const free = options.filter((key) => !parts.some((part) => part.situation === key))
  const divide = () => free.length && setParts([...parts, { situation: free[0], quantity: null }])
  if (!divided) return <>
    <td><select aria-label={`Situação de ${row.description}`} value={row.situation || 'normal'} onChange={(event) => onChange({ situation: event.target.value })}>{Object.entries(situationNames).filter(([key]) => key === 'normal' || row[key] != null).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      {free.length > 0 && Number(row.quantity) > 0 && <button type="button" className="payable-link proposal-split-link" onClick={divide}><Split size={13} aria-hidden="true" />Dividir horas</button>}</td>
    <td className="proposal-yellow"><QuantityInput label={`Horas de ${row.description}`} value={row.quantity} onChange={(value) => onChange({ quantity: value })} /></td>
  </>
  return <td className="proposal-yellow proposal-split-cell" colSpan={2}>
    <div className="proposal-split" role="group" aria-label={`Horas divididas de ${row.description}`}>
      {parts.map((part, index) => <div className="proposal-split-row" key={part.situation}>
        <select aria-label={`Situação ${index + 1} de ${row.description}`} value={part.situation} onChange={(event) => setParts(parts.map((item, position) => position === index ? { ...item, situation: event.target.value } : item))}>{options.filter((key) => key === part.situation || !parts.some((item) => item.situation === key)).map((key) => <option key={key} value={key}>{situationNames[key]}</option>)}</select>
        <QuantityInput label={`Horas ${situationLabels[part.situation].toLowerCase()} de ${row.description}`} value={part.quantity} onChange={(value) => setParts(parts.map((item, position) => position === index ? { ...item, quantity: value } : item))} />
        <button type="button" className="payable-icon proposal-split-remove" aria-label={`Tirar as horas ${situationLabels[part.situation].toLowerCase()} de ${row.description}`} title="Tirar esta situação" onClick={() => setParts(parts.filter((_, position) => position !== index))}><X size={14} /></button>
      </div>)}
      <div className="proposal-split-foot">{free.length > 0 && <button type="button" className="payable-link proposal-split-link" onClick={divide}><Plus size={13} aria-hidden="true" />Outra situação</button>}<span>Total da linha: <strong>{hoursText(laborHours(row))}</strong></span></div>
    </div>
  </td>
}

// The sheet of a price-list model as the form has it: the price list with the quantities typed.
function tableDocument(model, draft, settings) {
  const table = settings.tables[model]
  const rowsOf = (kind) => (kind === 'labor' ? table.labor : table.materials).map((row) => ({ ...row, ...(draft[kind] || []).find((entry) => entry.id === row.id) }))
  return { labor: rowsOf('labor'), materials: rowsOf('materials'), freight: model === 'etiqueta' ? { ...draft.freight, places: table.freight } : undefined }
}

function TableForm({ model, draft, setDraft, settings, assignments, setAssignments, repeatedOn, keptNumber = null, labelWithoutNumber = false, usageTitle = 'Registrado no sistema (previsto na oferta)' }) {
  const table = settings.tables[model]
  const [filled, setFilled] = useState(false)
  const set = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  // The Descrição do serviço opens with the title, as the Nome do componente: while it is the same text, it follows it.
  const setComponentName = (value) => setDraft((current) => ({ ...current, componentName: value, description: sameWorkText(current.description, current.componentName) ? value : current.description }))
  const document = tableDocument(model, draft, settings)
  const totals = tableTotals(document)
  const update = (kind, id, change) => set(kind, draft[kind].map((row) => row.id === id ? { ...row, ...change } : row))
  // Moving a system record to another line moves its quantity with it.
  const rowsOf = (kind) => kind === 'labor' ? table.labor : table.materials
  const addMaterial = (row, delta) => ({ ...row, quantity: Math.max(0, round2((Number(row.quantity) || 0) + delta)) || null })
  function assign(item, rowId) {
    const kind = item.kind === 'labor' ? 'labor' : 'materials'
    const previous = assignments[item.id] ?? item.rowId
    setDraft((current) => ({ ...current, [kind]: current[kind].map((row) => {
      let next = row
      const sheetRow = rowsOf(kind).find((entry) => entry.id === row.id)
      if (row.id === previous) next = kind === 'labor' ? addHours(next, -item.quantity, item.situation, sheetRow) : addMaterial(next, -item.quantity)
      if (row.id === rowId) next = kind === 'labor' ? addHours(next, item.quantity, item.situation, sheetRow) : addMaterial(next, item.quantity)
      return next
    }) }))
    setAssignments({ ...assignments, [item.id]: rowId || null })
  }
  const visible = (rows) => filled ? rows.filter((row) => laborHours(row) > 0) : rows
  return <div className="proposal-doc-form">
    <section className="proposal-doc-section"><h3>{model === 'nestle' ? 'Dados da solicitação (células amarelas)' : 'Identificação da etiqueta'}</h3><div className="proposal-doc-grid">
      <label>Empresa emissora<select aria-label="Empresa emissora" value={draft.issuerId} onChange={(event) => { const issuer = settings.issuers.find((item) => item.id === event.target.value); setDraft((current) => ({ ...current, issuerId: event.target.value, contact: issuer.contact })) }}>{settings.issuers.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.cnpj}</option>)}</select></label>
      <label>Data<input type="date" required value={draft.date} onChange={(event) => set('date', event.target.value)} /></label>
      {model === 'nestle' ? <label>Nº da solicitação<input required maxLength={40} value={draft.number} onChange={(event) => set('number', event.target.value)} />{repeatedOn && <small className="proposal-number-repeated" role="status">Este número já foi usado na {repeatedOn}. O PDF vai sair com o número repetido.</small>}{keptNumber && keptNumber.number === String(draft.number).trim() && <small className="proposal-number-kept">Mesmo número: a cotação anterior não foi enviada pelo portal. O cliente já recebeu de outra forma? <button type="button" onClick={() => set('number', keptNumber.next)}>Usar o {keptNumber.next}</button></small>}</label> : <label>Etiqueta<input required={!labelWithoutNumber} placeholder={labelWithoutNumber ? 'Sem número' : undefined} maxLength={40} value={draft.labelNumber} onChange={(event) => set('labelNumber', event.target.value)} /></label>}
      {model === 'etiqueta' && <><label className="proposal-doc-wide">Nome do componente<input required maxLength={120} value={draft.componentName} onChange={(event) => setComponentName(event.target.value)} /></label>
        <label>Equipamento<input maxLength={120} value={draft.equipment} onChange={(event) => set('equipment', event.target.value)} /></label>
        <label>Componente<input maxLength={120} value={draft.component} onChange={(event) => set('component', event.target.value)} /></label>
        <label>Responsável<input maxLength={80} value={draft.responsible} onChange={(event) => set('responsible', event.target.value)} /></label></>}
      <label>{model === 'nestle' ? 'Solicitante' : 'Requisitante'}<input className="upper-input" maxLength={300} value={draft.requester} onChange={(event) => set('requester', event.target.value)} /></label>
      <label>Quantidade<span className="proposal-doc-inline"><QuantityInput label="Quantidade de peças" value={draft.quantity} onChange={(value) => set('quantity', value)} />{model === 'nestle' && <input aria-label="Unidade" maxLength={10} value={draft.quantityUnit} onChange={(event) => set('quantityUnit', event.target.value)} />}</span></label>
      <label>Nome para contato<input maxLength={80} value={draft.contact} onChange={(event) => set('contact', event.target.value)} /></label>
      <label className="proposal-doc-full">Descrição do serviço<AutoTextarea minRows={2} required maxLength={600} value={draft.description} onChange={(event) => set('description', event.target.value)} /></label>
      <p className="payable-hint proposal-doc-full">{model === 'nestle' ? internalDescription : moreForTheClient}</p>
    </div></section>
    {draft.usage?.length > 0 && <section className="proposal-doc-section proposal-usage"><h3>{usageTitle}</h3>
      <p className="payable-hint">Cada registro foi lançado na linha correspondente da planilha. Troque a linha quando precisar; a escolha fica lembrada para as próximas.</p>
      <ul>{draft.usage.map((item) => { const rowId = item.id in assignments ? assignments[item.id] : item.rowId; return <li key={item.id} className={rowId ? '' : 'proposal-usage--pending'}>
        <span><strong>{item.name}</strong><small>{decimal(item.quantity)} {item.unit} · {item.source}{item.chargeSituation && item.chargeSituation !== 'normal' ? ` · ${chargeSituationNames[item.chargeSituation]}` : ''}</small></span>
        <label>Lançar em<select aria-label={`Linha da planilha para ${item.name}`} value={rowId || ''} onChange={(event) => assign(item, event.target.value)}><option value="">Não lançar</option>{(item.kind === 'labor' ? table.labor : table.materials).map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.description}</option>)}</select></label>
      </li> })}</ul>
    </section>}
    <section className="proposal-doc-section"><div className="proposal-doc-heading"><h3>Mão de obra</h3><label className="proposal-doc-check"><input type="checkbox" checked={filled} onChange={(event) => setFilled(event.target.checked)} />Mostrar só linhas preenchidas</label></div>
      <div className="proposal-table-wrap"><table className="proposal-table"><thead><tr><th>Item</th>{model === 'nestle' && <th>Código SAP</th>}<th>Descrição</th><th>Normal</th><th>Noturna/sáb.</th><th>Dom./feriado</th><th>Situação</th><th>Quantidade (h)</th><th>Total</th></tr></thead>
        <tbody>{visible(document.labor).map((row) => { const index = table.labor.findIndex((item) => item.id === row.id); return <tr key={row.id}><td>{index + 1}</td>{model === 'nestle' && <td>{row.sap}</td>}<td>{row.description}</td><td>{money(row.normal)}</td><td>{row.night == null ? '—' : money(row.night)}</td><td>{row.holiday == null ? '—' : money(row.holiday)}</td>
          <LaborHours row={row} onChange={(change) => update('labor', row.id, change)} />
          <td className="proposal-line-total">{money(laborRowTotal(row))}{row.parts?.length > 1 ? laborParts(row).filter((part) => Number(part.quantity) > 0).map((part) => <small key={part.situation}>{hoursText(part.quantity)} × {money(rateFor({ ...row, situation: part.situation }))}</small>) : <small>{money(rateFor(row))}/h</small>}</td></tr> })}</tbody></table></div>
      <p className="payable-hint proposal-split-hint">Parte das horas é noturna, de sábado, domingo ou feriado? Use <strong>Dividir horas</strong> na linha: no PDF ela sai uma vez para cada situação, com as horas de cada uma.</p>
    </section>
    <section className="proposal-doc-section"><h3>Materiais</h3>
      <div className="proposal-table-wrap"><table className="proposal-table"><thead><tr><th>Item</th>{model === 'nestle' && <th>Código SAP</th>}<th>Descrição</th><th>Unidade</th><th>Valor unitário</th><th>Quantidade</th><th>Total</th></tr></thead>
        <tbody>{visible(document.materials).map((row) => { const index = table.materials.findIndex((item) => item.id === row.id); return <tr key={row.id}><td>{index + 1}</td>{model === 'nestle' && <td>{row.sap}</td>}<td>{row.description}</td><td>{row.unit}</td><td>{money(row.price)}</td><td className="proposal-yellow"><QuantityInput label={`Quantidade de ${row.description}`} value={row.quantity} onChange={(value) => update('materials', row.id, { quantity: value })} /></td><td>{money(totals.materials[document.materials.indexOf(row)])}</td></tr> })}</tbody></table></div>
    </section>
    {model === 'etiqueta' && <section className="proposal-doc-section"><h3>Frete</h3><div className="proposal-doc-grid">
      <label>Local<select aria-label="Local do frete" value={draft.freight.place} onChange={(event) => set('freight', { ...draft.freight, place: event.target.value })}><option value="">Sem local</option>{table.freight.map((place) => <option key={place.name} value={place.name}>{place.name} · {money(place.value)}</option>)}</select></label>
      <label className="proposal-doc-check"><input type="checkbox" checked={Boolean(draft.freight.charge)} disabled={!draft.freight.place} onChange={(event) => set('freight', { ...draft.freight, charge: event.target.checked })} />Cobrar o frete deste local</label>
    </div></section>}
    <section className="proposal-doc-section"><label>Observação (faixa vermelha)<input maxLength={200} value={draft.observation} onChange={(event) => set('observation', event.target.value)} /></label></section>
    <div className="proposal-doc-totals" aria-live="polite"><span>Serviços<strong>{money(totals.laborTotal)}</strong></span><span>Materiais<strong>{money(totals.materialsTotal)}</strong></span>{model === 'etiqueta' && <span>Frete<strong>{money(totals.freight)}</strong></span>}<span className="proposal-doc-totals-main">Total do contrato<strong>{money(totals.total)}</strong></span></div>
  </div>
}

// Generates the proposal of an offer in one of the commercial team's models. With `orderCode` it is the quote of an
// etiqueta OS (server/labelQuotes.js): the form comes with the hours really worked and the material used in the OS, and
// `initialModel` opens a model right away (the Etiqueta sheet; "Trocar modelo" goes to the others).
// `number`: another quote made with the data of the system (2026-12-14) keeps the number of the one before ("keep") or takes a
// new one ("new"); without it, the usual rule of each model.
// `fromOrder` (2026-12-22, Propostas of Ver OS): { code, base: 'fresh' | 'current', number: 'keep' | 'new' }, a new proposal of
// an OS already open (server/orderProposals.js); with `orderCode` too, the new quote of an etiqueta OS.
export default function ProposalDocumentModal({ offer, option, onClose, onSaved, orderCode = null, initialModel = null, models = null, number: numberChoice = null, fromOrder = null }) {
  const number = numberChoice || fromOrder?.number || null, orderProposal = fromOrder && !orderCode ? fromOrder.code : null
  const saved = offer.proposal?.document
  const [model, setModel] = useState(null), [draft, setDraft] = useState(null), [settings, setSettings] = useState(null), [catalog, setCatalog] = useState(null), [paymentClient, setPaymentClient] = useState(null)
  const [labelCalc, setLabelCalc] = useState(null), [assignments, setAssignments] = useState({}), [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [settingsOpen, setSettingsOpen] = useState(false)
  const formId = useId()
  // The document charges the OS value of the option: cost plus gross profit, less the discount. The letters A and B come with
  // the items at the value before the discount, and the discount apart (2026-12-22).
  const value = option ? Number(option.osValue || 0) : 0, grossValue = option ? Number(option.grossValue ?? option.osValue ?? 0) : 0, discountValue = option ? Number(option.discountValue) || 0 : 0

  async function load(key, fresh = false) {
    setLoading(true); setError(''); setAssignments({})
    try {
      const query = orderCode ? `/orders/${encodeURIComponent(orderCode)}/label-quote-draft?model=${key}${fresh || fromOrder?.base === 'fresh' ? '&fresh=1' : ''}${fromOrder?.number ? `&number=${fromOrder.number}` : ''}`
        : orderProposal ? `/orders/${encodeURIComponent(orderProposal)}/proposal-draft?model=${key}&base=${fresh ? 'fresh' : fromOrder.base}&number=${fromOrder.number}`
          : `/offers/${offer.id}/proposal-draft?model=${key}&value=${grossValue.toFixed(2)}&discount=${discountValue.toFixed(2)}&deadline=${encodeURIComponent(option?.deadline || offer.deadline || '')}${fresh ? '&fresh=1' : ''}${number ? `&number=${number}` : ''}`
      const [data, status] = await Promise.all([payableRequest(query), payableRequest('/fiscal/status').catch(() => null)])
      const next = data.draft
      // Units are limited to unit, kg and metre; older proposals with other units reopen as unit.
      if (next.items) Object.assign(next, { items: next.items.map((item) => ({ ...item, unit: proposalUnit(item.unit), unitPrice: apiMoney(item.unitPrice) })), discountValue: apiMoney(next.discountValue), interestValue: apiMoney(next.interestValue) })
      setDraft(next); setSettings(data.settings); setCatalog(status); setPaymentClient(data.paymentClient || null); setUsedNumbers(data.usedNumbers || {}); setKeptNumber(data.keptNumber ? { number: data.keptNumber, next: data.nextNumber } : null); setOwnNumber(data.ownNumber || null); setLabelCalc(data.labelCalc || null); setModel(key)
    } catch (caught) { setError(caught.message) } finally { setLoading(false) }
  }

  async function submit(event) {
    event.preventDefault()
    // Letter models: the CNAE and at least one of NBS or NCM, checked here so the message comes before the round trip.
    if (draft.items) {
      const missing = !fiscalList(draft.fiscal?.cnae).length ? 'Informe o CNAE (código de atividade) da proposta.' : !fiscalList(draft.fiscal?.nbs).length && !fiscalList(draft.fiscal?.ncm).length ? 'Informe ao menos um: NBS (serviço) ou NCM (produto). Pode informar os dois.' : ''
      if (missing) return setError(missing)
    }
    setBusy(true); setError('')
    const document = draft.items ? { ...draft, scope: draft.scope.map((line) => line.trim()).filter(Boolean), ...letterDocument(draft) } : draft
    const repeated = repeatedOn ? { repeatNumber: draft.number } : {}
    const learned = Object.entries(assignments).map(([id, rowId]) => ({ name: draft.usage.find((item) => item.id === id)?.name, rowId })).filter((item) => item.name && item.rowId)
    try {
      const kept = ownNumber && ownNumber === numberOf(document) ? { keepNumber: true } : {}
      const result = orderCode
        ? await payableRequest(`/orders/${encodeURIComponent(orderCode)}/label-quote-document`, 'POST', { model, document, assignments: learned, ...repeated, ...(fromOrder ? { fromProposals: true, ...kept } : {}) })
        : orderProposal ? await payableRequest(`/orders/${encodeURIComponent(orderProposal)}/proposal-document`, 'POST', { model, document, assignments: learned, base: fromOrder.base, ...repeated, ...kept })
          : await payableRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document, option, assignments: learned, ...repeated, ...kept })
      await onSaved(orderCode || orderProposal ? result : result.item, model)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }

  // The Nº da solicitação of another Nestlé proposal may be repeated; the form says whose it is.
  const [usedNumbers, setUsedNumbers] = useState({})
  // Made again, a Nestlé quote never sent by the portal keeps its number; the next one is a click away.
  const [keptNumber, setKeptNumber] = useState(null)
  const [ownNumber, setOwnNumber] = useState(null)
  const repeatedOn = model === 'nestle' ? usedNumbers[String(draft?.number ?? '').trim()] : null
  useEffect(() => { if (initialModel) load(initialModel) }, [])
  // Letter models charge what is typed in their items. A price list (Nestlé) charges the contract prices: its total is
  // shown against the option, as it becomes the Valor da OS of the option once the PDF is generated. The etiqueta quote of
  // an OS is not compared (its OS had no option).
  const amounts = draft?.items ? letterAmounts(letterDocument(draft)) : null
  const documentTotal = amounts ? amounts.total
    : draft && settings && PRICE_LIST_MODELS.includes(model) && !orderCode && !orderProposal ? tableTotals(tableDocument(model, draft, settings)).total : null
  const current = proposalModels.find((item) => item.key === model)
  const numberOf = (document) => String((document?.items ? document.quoteNumber : document?.number) ?? '').trim()
  const numberNote = number && ownNumber && ownNumber === numberOf(draft) ? `Esta cotação fica com o mesmo número da anterior: ${ownNumber}. A anterior continua guardada em “Ver cotações”.` : number === 'keep' && draft && !ownNumber ? 'Este modelo usa outra numeração, por isso a cotação sai com um número novo.' : ''
  // A letter differs when its items are not at the value of the option (the discount typed in the form is not a difference).
  const differs = documentTotal != null && value > 0 && Math.abs(documentTotal - value) > 0.005 && (!amounts || Math.abs(amounts.original - grossValue) > 0.005)
  const footer = model ? <>{differs && <p className="payable-hint proposal-total-differs" role="status">{PRICE_LIST_MODELS.includes(model) && !orderCode ? <>Esta planilha usa os preços do contrato: o total ({money(documentTotal)}) passa a ser o Valor da OS desta opção, no lugar de {money(value)}. Os custos da GMAC continuam os da oferta.</> : <>O total deste documento ({money(documentTotal)}) é diferente do Valor da OS desta opção ({money(value)}). Use «Recomeçar com dados do sistema» para voltar ao valor calculado; o recebimento da OS segue o total do documento.</>}</p>}<button className="admin-tool-button" type="button" disabled={busy} onClick={() => { setModel(null); setDraft(null) }}><ArrowLeft size={16} />Trocar modelo</button><button className="admin-tool-button" type="button" disabled={busy} onClick={() => load(model, true)}>Recomeçar com dados do sistema</button><button className="admin-tool-button admin-tool-button--primary" form={formId} type="submit" disabled={busy}><FileText size={16} />{busy ? 'Gerando...' : 'Gerar PDF'}</button></> : <button className="admin-tool-button" type="button" onClick={onClose}>Cancelar</button>
  // Rendered at the document root so the screen that opens it cannot restyle the form.
  return createPortal(<>
    <PayableModal title={model ? `${orderCode ? fromOrder ? 'Novo orçamento da etiqueta' : 'Orçamento da etiqueta' : orderProposal ? 'Nova proposta' : 'Proposta'} · ${current.title}` : orderCode ? 'Escolha o modelo do orçamento' : 'Escolha o modelo da proposta'} className="proposal-doc-modal" wide busy={busy} onClose={onClose} footer={footer}>
      {!model ? <div className="proposal-model-step">
        <p>{orderCode ? 'Selecione o modelo do orçamento. As horas cobradas e o material consumido na OS já vêm preenchidos.' : 'Selecione o modelo do documento que será enviado ao cliente. Os dados do sistema já vêm preenchidos.'}</p>
        {saved && <p className="proposal-model-saved">Último documento gerado: <strong>{modelLabel(saved)}</strong> · {money(saved.total)}</p>}
        <div className="proposal-model-grid">{(models ? proposalModels.filter((item) => models.includes(item.key)) : proposalModels).map((item) => <button key={item.key} type="button" className={`proposal-model-card proposal-model-card--${item.key}`} disabled={loading} onClick={() => load(item.key)}><span className="proposal-model-thumb" aria-hidden="true"><i /><i /><i /><i /></span><strong>{item.title}</strong><span>{item.subtitle}</span><small>{item.example}</small></button>)}</div>
        <button type="button" className="payable-link proposal-settings-link" onClick={() => setSettingsOpen(true)}><Settings size={14} aria-hidden="true" />Empresas, tabelas de preço e catálogo fiscal</button>
        {loading && <p className="payable-hint" role="status">Carregando dados do sistema...</p>}
        {error && <p className="admin-tool-error" role="alert">{error}</p>}
      </div> : <form id={formId} onSubmit={submit}><fieldset disabled={busy}>
        {numberNote && <p className="proposal-own-number" role="status">{numberNote}</p>}
        {draft.items ? <LetterForm model={model} draft={draft} setDraft={setDraft} settings={settings} catalog={catalog} paymentClient={paymentClient} labelCalc={orderCode ? labelCalc : null} /> : <TableForm model={model} draft={draft} setDraft={setDraft} settings={settings} labelWithoutNumber={offer.labelWithoutNumber === true} assignments={assignments} setAssignments={setAssignments} repeatedOn={repeatedOn} keptNumber={keptNumber} {...(orderCode ? { usageTitle: 'Registrado na OS (horas reais e material consumido)' } : {})} />}
        {error && <p className="admin-tool-error" role="alert">{error}</p>}
      </fieldset></form>}
    </PayableModal>
    {settingsOpen && <ProposalSettingsModal onClose={() => setSettingsOpen(false)} />}
  </>, document.body)
}
