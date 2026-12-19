import { useEffect, useId, useRef, useState } from 'react'
import { Archive, Camera, Check, Download, Eye, Pencil, Plus, QrCode, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { FilePicker, FilePreview, PayableModal, previewable } from './PayableModal.jsx'
import { AssetVisual, uploadAssetFile, usePhoto } from './FixedAssetPhoto.jsx'
import { CategoryPicker } from './StockCategories.jsx'
import MoneyInput from './MoneyInput.jsx'
import { dateLabel, decimal, downloadBlob, downloadFile, fileNameOf, money, payableRequest } from './payablesApi.js'
import { newId } from './newId.js'
import { upper } from './displayCase.js'
import { MAX_QUANTITY, assetCategoryIcons, assetNumber, labelLayouts, limits, numberRange, situationLabel, situationOf, situations, warrantyState, writeOffLabel, writeOffReasons } from '../server/fixedAssetRules.js'
import './fixedAssets.css'

// The windows of Patrimônio (src/FixedAssetsScreen.jsx): the registration, the details with the history, the write-off and the
// labels.
export const assetRequest = (path = '', method = 'GET', body) => payableRequest(`/fixed-assets${path}`, method, body)
// A file the server makes (Exportar and the labels).
export async function downloadAssets(path, body) {
  const response = await fetch(`/api/fixed-assets${path}`, { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível gerar o arquivo.')
  downloadBlob(await response.blob(), fileNameOf(response))
}
export const SituationBadge = ({ asset }) => <span className={`asset-situation asset-situation--${situationOf(asset)}`}>{situationLabel(situationOf(asset))}</span>
const moment = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const count = (value) => `${value} ${value === 1 ? 'patrimônio' : 'patrimônios'}`

function Suggested({ options = [], ...props }) {
  const id = useId()
  return <><input className="upper-input" list={id} autoComplete="off" {...props} /><datalist id={id}>{options.map((name) => <option key={name} value={upper(name)} />)}</datalist></>
}

const emptyForm = { name: '', category: '', situation: 'in_use', quantity: '1', number: '', brand: '', model: '', serialNumber: '', place: '', responsible: '', purchaseDate: '', value: '', supplier: '', invoiceNumber: '', warrantyUntil: '', notes: '' }
const formOf = (asset) => asset ? { ...Object.fromEntries(Object.keys(emptyForm).map((key) => [key, asset[key] ?? ''])), quantity: '1', value: asset.valueCents == null ? '' : decimal(asset.valueCents) } : emptyForm
// `asset`: the one being changed; without it, a registration (of one or of several equal units).
export function AssetForm({ asset, categories, nextNumber, today, onCategories, onSaved, onClose }) {
  const id = useId(), [form, setForm] = useState(() => formOf(asset)), [plated, setPlated] = useState(false), [options, setOptions] = useState({})
  const [photo, setPhoto] = useState({ id: asset?.photoId || null }), [files, setFiles] = useState(asset?.files || []), [added, setAdded] = useState([])
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), request = useRef(newId()), name = useRef(null), problem = useRef(null)
  const [saved] = usePhoto(photo.file ? null : photo.id), sent = useRef(new Map())
  useEffect(() => { name.current?.focus({ preventScroll: true }); assetRequest('/options').then(setOptions).catch(() => {}) }, [])
  useEffect(() => () => { if (photo.preview) URL.revokeObjectURL(photo.preview) }, [photo.preview])
  useEffect(() => { if (error) problem.current?.scrollIntoView({ block: 'nearest' }) }, [error])
  // What was refused is being corrected: the message leaves.
  const put = (field, value) => { setError(''); setForm((current) => ({ ...current, [field]: value })) }, set = (field) => (event) => put(field, event.target.value)
  const quantity = asset ? 1 : Number(form.quantity) || 1, several = quantity > 1, plate = asset ? asset.informedNumber : plated && !several
  const numbers = asset ? [asset.number] : Array.from({ length: Math.min(quantity, MAX_QUANTITY) }, (_, index) => assetNumber(nextNumber + index))
  const choosePhoto = (event) => { const [file] = event.target.files; event.target.value = ''; if (file) setPhoto({ file, preview: URL.createObjectURL(file) }) }
  // A file that already reached the server is not sent again when the form is corrected and saved once more.
  async function send(file, kind) {
    if (!sent.current.has(file)) sent.current.set(file, (await uploadAssetFile(file, kind)).id)
    return sent.current.get(file)
  }
  async function save(event) {
    event.preventDefault()
    if (busy) return
    if (!form.category) return setError('Selecione a categoria.')
    setError('')
    try {
      if (photo.file || added.length) setBusy('Enviando arquivos...')
      const photoId = photo.file ? await send(photo.file, 'photo') : photo.id, fileIds = files.map((file) => file.id)
      for (const file of added) fileIds.push(await send(file))
      setBusy('Salvando...')
      const { quantity: typed, number, ...fields } = form, body = { ...fields, photoId, fileIds, ...(plate ? { number } : {}) }
      onSaved(asset ? await assetRequest(`/${asset.id}`, 'PUT', { ...body, revision: asset.revision }) : await assetRequest('', 'POST', { ...body, serialNumber: several ? '' : fields.serialNumber, quantity, requestId: request.current }))
    } catch (caught) { setError(caught.message); setBusy('') }
  }
  const picture = photo.preview || saved
  return <PayableModal title={asset ? `Editar ${asset.number}` : 'Novo patrimônio'} wide className="asset-modal" busy={Boolean(busy)} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={onClose}>Cancelar</button><button type="submit" form={id} className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)}><Check size={16} aria-hidden="true" />{busy || (asset ? 'Salvar alterações' : several ? `Cadastrar ${quantity} patrimônios` : 'Cadastrar patrimônio')}</button></>}>
    <form id={id} className="asset-form" onSubmit={save}>
      {error && <p className="admin-tool-error" role="alert" ref={problem}>{error}</p>}
      <fieldset disabled={Boolean(busy)} className="asset-form-top">
        <div className="asset-form-photo">
          <AssetVisual url={picture} icon={categories.find((item) => item.key === form.category)?.icon || 'Package'} name={form.name || 'patrimônio'} size={46} className="asset-visual--large" />
          <label className="admin-tool-button asset-photo-button"><Camera size={16} aria-hidden="true" />{photo.file || photo.id ? 'Trocar foto' : 'Adicionar foto'}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Foto do patrimônio" onChange={choosePhoto} /></label>
          {(photo.file || photo.id) && <button type="button" className="payable-link" onClick={() => setPhoto({ id: null })}>Remover foto</button>}
        </div>
        <div className="asset-form-fields">
          <label className="asset-wide">Nome *<input ref={name} className="upper-input" required maxLength={limits.name} value={form.name} placeholder="Ex.: Notebook, furadeira, mesa" onChange={set('name')} /></label>
          <div className="asset-field"><span>Categoria *</span><CategoryPicker stock="assets" label="Categoria" categories={categories} icons={assetCategoryIcons} value={form.category} disabled={Boolean(busy)} onChange={(key) => put('category', key)} onCreated={(_stock, result) => onCategories(result.items)} /></div>
          <label>Situação *<select value={form.situation} onChange={set('situation')}>{situations.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          {!asset && <label>Quantidade<input type="number" min={1} max={MAX_QUANTITY} step={1} inputMode="numeric" required value={form.quantity} onChange={set('quantity')} /></label>}
          <div className="asset-field asset-number">
            <span>Número</span>
            {plate ? <input aria-label="Número da plaqueta" className="upper-input" required maxLength={limits.plate} value={form.number} placeholder="Número da plaqueta" onChange={set('number')} /> : <output>{numberRange(numbers)}<small>{asset ? '' : several ? 'Um número para cada unidade' : 'Gerado pelo sistema'}</small></output>}
            {!asset && !several && <label className="asset-check"><input type="checkbox" checked={plated} onChange={(event) => setPlated(event.target.checked)} />Já tem plaqueta com número</label>}
          </div>
        </div>
      </fieldset>
      <fieldset disabled={Boolean(busy)}><legend>Localização e identificação</legend><div className="asset-form-grid">
        <label>Setor ou local<Suggested options={options.places} maxLength={limits.place} value={form.place} onChange={set('place')} /></label>
        <label>Pessoa responsável<Suggested options={options.people} maxLength={limits.responsible} value={form.responsible} onChange={set('responsible')} /></label>
        <label>Marca<Suggested options={options.brands} maxLength={limits.brand} value={form.brand} onChange={set('brand')} /></label>
        <label>Modelo<input className="upper-input" maxLength={limits.model} value={form.model} onChange={set('model')} /></label>
        <label>Número de série<input className="upper-input" maxLength={limits.serialNumber} value={several ? '' : form.serialNumber} disabled={several} placeholder={several ? 'Informado em cada unidade' : undefined} onChange={set('serialNumber')} /></label>
      </div></fieldset>
      <fieldset disabled={Boolean(busy)}><legend>Compra</legend><div className="asset-form-grid">
        <label>{several ? 'Valor de cada unidade' : 'Valor'}<MoneyInput aria-label={several ? 'Valor de cada unidade' : 'Valor'} value={form.value} onChange={(value) => put('value', value)} /></label>
        <label>Data da compra<input type="date" max={today} value={form.purchaseDate} onChange={set('purchaseDate')} /></label>
        <label>Fim da garantia<input type="date" min={form.purchaseDate || undefined} value={form.warrantyUntil} onChange={set('warrantyUntil')} /></label>
        <label>Fornecedor<Suggested options={options.suppliers} maxLength={limits.supplier} value={form.supplier} onChange={set('supplier')} /></label>
        <label>Nota fiscal<input maxLength={limits.invoiceNumber} value={form.invoiceNumber} placeholder="Número da nota" onChange={set('invoiceNumber')} /></label>
      </div></fieldset>
      <label className="asset-notes">Observação<textarea rows={2} maxLength={limits.notes} value={form.notes} disabled={Boolean(busy)} onChange={set('notes')} /></label>
      {files.length > 0 && <section><h3>Anexos</h3><ul className="payable-attachments">{files.map((file) => <li key={file.id}><span><strong>{file.name}</strong></span><button type="button" className="payable-icon" aria-label={`Remover ${file.name}`} title="Remover anexo" disabled={Boolean(busy)} onClick={() => setFiles(files.filter((other) => other !== file))}><Trash2 size={16} /></button></li>)}</ul></section>}
      <FilePicker files={added} setFiles={setAdded} title={files.length ? 'Novos anexos' : 'Anexos (nota fiscal, manual)'} disabled={Boolean(busy)} />
    </form>
  </PayableModal>
}

const eventNames = { created: 'Cadastro', edited: 'Alteração', written_off: 'Baixa', restored: 'Baixa desfeita' }
const eventIcons = { created: Plus, edited: Pencil, written_off: Archive, restored: Undo2 }
function AssetHistory({ asset }) {
  const [events, setEvents] = useState(null), [error, setError] = useState('')
  useEffect(() => { let open = true; assetRequest(`/${asset.id}/history`).then(({ items }) => { if (open) { setEvents(items); setError('') } }).catch((caught) => { if (open) setError(caught.message) }); return () => { open = false } }, [asset.id, asset.revision])
  if (error) return <p className="admin-tool-error" role="alert">{error}</p>
  if (!events) return <p role="status">Carregando...</p>
  return <ol className="asset-history">{events.map((event) => {
    const Symbol = eventIcons[event.type] || Pencil
    return <li key={event.id} className={`asset-event asset-event--${event.type}`}><span className="asset-event-icon"><Symbol size={15} aria-hidden="true" /></span><div><strong>{eventNames[event.type] || event.type}</strong><small>{moment(event.at)} · {upper(event.userName)}</small>
      {event.changes?.map(([label, before, after]) => <p key={label}><b>{label}:</b> {before} → {after}</p>)}{event.text && <p>{event.text}</p>}</div></li>
  })}</ol>
}

const Fact = ({ label, children }) => <div><dt>{label}</dt><dd>{children || '—'}</dd></div>
export function AssetDetails({ asset, categories, today, onAction, onClose }) {
  const [url, photoError] = usePhoto(asset.photoId), [preview, setPreview] = useState(null), [error, setError] = useState('')
  const category = categories.find((item) => item.key === asset.category), warranty = warrantyState(asset, today), off = asset.writeOff
  const fileUrl = (file) => `/api/fixed-assets/${asset.id}/files/${file.id}`
  return <PayableModal title={asset.number} wide className="asset-modal" onClose={onClose} footer={<div className="payable-detail-actions">
    <button type="button" className="admin-tool-button" disabled={Boolean(off)} title={off ? 'Para editar, desfaça a baixa.' : undefined} onClick={() => onAction('edit')}><Pencil size={15} aria-hidden="true" />Editar</button>
    <button type="button" className="admin-tool-button" onClick={() => onAction('labels')}><QrCode size={15} aria-hidden="true" />Imprimir etiqueta</button>
    <button type="button" className="admin-tool-button" disabled={Boolean(off)} onClick={() => onAction('write-off')}><Archive size={15} aria-hidden="true" />Dar baixa</button>
    <button type="button" className="admin-tool-button" disabled={!off} onClick={() => onAction('restore')}><Undo2 size={15} aria-hidden="true" />Desfazer baixa</button>
  </div>}>
    <div className="asset-details-top">
      {url ? <button type="button" className="asset-photo-open" aria-label="Ampliar a foto" title="Ampliar a foto" onClick={() => setPreview({ photo: true })}><AssetVisual url={url} name={upper(asset.name)} className="asset-visual--large" /></button> : <AssetVisual icon={category?.icon} size={52} className="asset-visual--large" />}
      <div className="asset-details-name"><h3>{upper(asset.name)}</h3><p>{[upper([asset.brand, asset.model].filter(Boolean).join(' ')), category?.label].filter(Boolean).join(' · ')}</p><SituationBadge asset={asset} />{photoError && <small className="asset-muted">{photoError}</small>}</div>
    </div>
    {off && <div className="asset-write-off" role="note"><strong>{writeOffLabel(off.reason)} em {dateLabel(off.date)}</strong><span>Baixa registrada por {upper(off.byName)} em {moment(off.at)}</span>{off.note && <p>{off.note}</p>}</div>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    <dl className="asset-facts">
      <Fact label="Setor ou local">{upper(asset.place)}</Fact><Fact label="Responsável">{upper(asset.responsible)}</Fact><Fact label="Número de série">{upper(asset.serialNumber)}</Fact>
      <Fact label="Valor">{asset.valueCents == null ? '' : money(asset.valueCents)}</Fact><Fact label="Data da compra">{dateLabel(asset.purchaseDate)}</Fact>
      <Fact label="Fim da garantia">{asset.warrantyUntil && <>{dateLabel(asset.warrantyUntil)} <small className={`asset-warranty asset-warranty--${warranty}`}>{warranty === 'valid' ? 'Na garantia' : 'Vencida'}</small></>}</Fact>
      <Fact label="Fornecedor">{upper(asset.supplier)}</Fact><Fact label="Nota fiscal">{asset.invoiceNumber}</Fact><Fact label="Cadastro">{`${moment(asset.createdAt)} · ${upper(asset.createdByName)}`}</Fact>
    </dl>
    {asset.notes && <section><h3>Observação</h3><p className="asset-notes-text">{asset.notes}</p></section>}
    {asset.files.length > 0 && <section><h3>Anexos</h3><ul className="payable-attachments">{asset.files.map((file) => <li key={file.id}><span><strong>{file.name}</strong></span>{previewable(file) && <button type="button" className="payable-icon" aria-label={`Visualizar ${file.name}`} title="Visualizar" onClick={() => setPreview({ file })}><Eye size={17} /></button>}<button type="button" className="payable-icon" aria-label={`Baixar ${file.name}`} title="Baixar arquivo" onClick={() => { setError(''); downloadFile(fileUrl(file), file.name).catch((caught) => setError(caught.message)) }}><Download size={17} /></button></li>)}</ul></section>}
    <section><h3>Histórico</h3><AssetHistory asset={asset} /></section>
    {preview?.file && <FilePreview url={fileUrl(preview.file)} file={preview.file} onClose={() => setPreview(null)} />}
    {preview?.photo && <FilePreview url={`/api/fixed-assets/photos/${asset.photoId}`} file={{ name: `${asset.number}.webp`, contentType: 'image/webp' }} onClose={() => setPreview(null)} />}
  </PayableModal>
}

// A window with one answer: busy while it goes, the refusal below.
function useAnswer(onDone) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function run(task) { if (busy) return; setBusy(true); setError(''); try { await onDone(await task()) } catch (caught) { setError(caught.message); setBusy(false) } }
  return { busy, error, run }
}
const Named = ({ asset }) => <p className="asset-named"><strong>{asset.number}</strong> · {upper(asset.name)}</p>
export function WriteOffModal({ asset, today, onDone, onClose }) {
  const id = useId(), { busy, error, run } = useAnswer(onDone), [form, setForm] = useState({ reason: '', date: today, note: '' }), first = useRef(null)
  useEffect(() => { first.current?.focus() }, [])
  const set = (field) => (event) => setForm({ ...form, [field]: event.target.value })
  return <PayableModal title="Dar baixa" className="asset-modal" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="submit" form={id} className="admin-tool-button admin-tool-button--primary" disabled={busy}><Check size={16} aria-hidden="true" />{busy ? 'Salvando...' : 'Dar baixa'}</button></>}>
    <form id={id} className="asset-form" onSubmit={(event) => { event.preventDefault(); run(() => assetRequest(`/${asset.id}/write-off`, 'POST', form)) }}>
      <Named asset={asset} />
      <fieldset disabled={busy} className="asset-form-pair">
        <label>Motivo *<select ref={first} required value={form.reason} onChange={set('reason')}><option value="">Selecione</option>{writeOffReasons.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Data da baixa *<input type="date" required max={today} min={asset.purchaseDate || undefined} value={form.date} onChange={set('date')} /></label>
        <label className="asset-wide">Observação{form.reason === 'other' ? ' *' : ''}<textarea rows={3} maxLength={limits.writeOffNote} required={form.reason === 'other'} value={form.note} onChange={set('note')} /></label>
      </fieldset>
      <p className="asset-muted">O patrimônio sai da lista dos ativos e do valor total. O cadastro continua em “Baixados” e o número {asset.number} não é usado de novo.</p>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </form>
  </PayableModal>
}
export function RestoreModal({ asset, onDone, onClose }) {
  const { busy, error, run } = useAnswer(onDone)
  return <PayableModal title="Desfazer baixa" className="asset-modal" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => run(() => assetRequest(`/${asset.id}/write-off`, 'DELETE'))}><RotateCcw size={16} aria-hidden="true" />{busy ? 'Salvando...' : 'Desfazer baixa'}</button></>}>
    <Named asset={asset} /><p>O patrimônio volta para a lista dos ativos, com a situação “{situationLabel(asset.situation)}”.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// The labels of the assets chosen, or of everything the list shows.
export function LabelsModal({ numbers, filtered = false, onDone, onClose }) {
  const [layout, setLayout] = useState(() => localStorage.getItem('gmac-asset-label') === 'single' ? 'single' : 'sheet'), { busy, error, run } = useAnswer(onDone)
  const sheets = Math.ceil(numbers.length / (labelLayouts.sheet.columns * labelLayouts.sheet.rows))
  const choose = (key) => { setLayout(key); localStorage.setItem('gmac-asset-label', key) }
  return <PayableModal title={numbers.length === 1 ? 'Imprimir etiqueta' : 'Imprimir etiquetas'} className="asset-modal" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || !numbers.length} onClick={() => run(() => downloadAssets('/labels', { numbers, layout, origin: window.location.origin }))}><Download size={16} aria-hidden="true" />{busy ? 'Gerando...' : 'Gerar PDF'}</button></>}>
    <p className="asset-named"><strong>{numbers.length === 1 ? numbers[0] : count(numbers.length)}</strong>{numbers.length > 1 && (filtered ? ' da lista, com os filtros em uso' : ' selecionados')}</p>
    <div className="finance-choice finance-choice--pair" role="group" aria-label="Tamanho da etiqueta">{Object.entries(labelLayouts).map(([key, { label, detail }]) => <button key={key} type="button" aria-pressed={layout === key} disabled={busy} onClick={() => choose(key)}><QrCode size={20} aria-hidden="true" /><span><strong>{label}</strong><small>{detail}{key === 'sheet' && numbers.length > 1 ? ` · ${sheets} ${sheets === 1 ? 'folha' : 'folhas'}` : ''}</small></span></button>)}</div>
    <p className="asset-muted asset-label-note">A etiqueta traz o número, o nome e um código que a câmera do celular lê: ele abre o cadastro do patrimônio no portal.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}
