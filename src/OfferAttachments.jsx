import { useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import DownloadLink from './DownloadLink.jsx'
import { payableRequest } from './payablesApi.js'
import { upper } from './displayCase.js'
import { attachmentItemId, isMultiItem, offerItemList, offerLocked, ownAttachments } from '../server/offerItems.js'

// Anexos por item (2026-12-29, server/offerItems.js): each file of an offer is of the whole offer or of one of its items, so
// whoever prepares the quote of an item sees its drawing with it, and the OS of the item gets only what is its own.

// Several files at once, or in more than one pick; the same file picked twice stays once.
const mergeFiles = (current, picked) => [...current, ...[...(picked || [])].filter((file) => !current.some((other) => other.name === file.name && other.size === file.size))]

// The files chosen in a form that is not saved yet ("Inserir oferta", "Adicionar item"), each with an X to take it out.
export function FilesField({ label, inputLabel, listLabel = 'Anexos selecionados', hint = '', files, onChange, className = '' }) {
  return <div className={`offer-files-field ${className}`}>
    <label>{label}<span className="offer-file-picker"><input type="file" multiple aria-label={inputLabel} onChange={(event) => { onChange(mergeFiles(files, event.target.files)); event.target.value = '' }} /><span>Escolher arquivos</span><strong>{files.length ? `${files.length} ${files.length === 1 ? 'arquivo selecionado' : 'arquivos selecionados'}` : 'Nenhum arquivo selecionado'}</strong></span></label>
    {hint && <small className="offer-files-hint">{hint}</small>}
    {files.length > 0 && <ul className="offer-file-list" aria-label={listLabel}>{files.map((file, index) => <li key={`${file.name}-${file.size}`}><span>{file.name}</span><button type="button" title="Tirar este anexo" aria-label={`Tirar o anexo ${file.name}`} onClick={() => onChange(files.filter((_, position) => position !== index))}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
  </div>
}

// Sends the files one by one: one that fails does not stop the others. `sends`: [file, itemId]. Returns the ones that failed.
export async function sendFiles(sends, upload) {
  const failed = []
  for (const [file, itemId] of sends) {
    try { await upload(file, itemId) } catch (caught) { failed.push(`${file.name} (${caught.message})`) }
  }
  return failed
}

// "Item 2 · FLANGE" or "Todos os itens": who the file is for, beside it in the lists that show the files together.
export function attachmentScope(offer, file) {
  const id = attachmentItemId(offer, file), index = offerItemList(offer).findIndex((item) => item.id === id)
  return index < 0 ? 'Todos os itens' : `Item ${index + 1} · ${upper(offerItemList(offer)[index].service)}`
}

function FileGroup({ title, hint, files, offer, busy, canAdd, canEdit, onAdd, onMove, onRemove }) {
  const input = useRef(null), several = isMultiItem(offer)
  return <div className="offer-detail-text offer-detail-files" role="group" aria-label={title}>
    <div className="offer-detail-files-head"><h3>{title}</h3>{canAdd && <><button type="button" className="offer-files-add" disabled={busy} aria-label={`Adicionar em ${title}`} onClick={() => input.current.click()}><Plus size={14} aria-hidden="true" />Adicionar</button><input ref={input} type="file" multiple hidden aria-label={`Arquivos de ${title}`} onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) onAdd(list) }} /></>}</div>
    {hint && <small className="offer-files-hint">{hint}</small>}
    {files.length ? <ul className="offer-files-list">{files.map((file) => <li key={file.id}>
      <DownloadLink url={`/api/offers/${encodeURIComponent(offer.id)}/attachments/${encodeURIComponent(file.id)}`} name={file.name}>{file.name}</DownloadLink>
      {canEdit && <button type="button" className="offer-files-remove" disabled={busy} title="Remover anexo" aria-label={`Remover o anexo ${file.name}`} onClick={() => onRemove(file)}><X size={14} aria-hidden="true" /></button>}
      {canEdit && several && <select aria-label={`Item do anexo ${file.name}`} disabled={busy} value={attachmentItemId(offer, file) || ''} onChange={(event) => onMove(file, event.target.value)}><option value="">Todos os itens</option>{offerItemList(offer).map((item, index) => <option key={item.id} value={item.id}>Item {index + 1} · {upper(item.service)}</option>)}</select>}
    </li>)}</ul> : <p>Nenhum anexo adicionado.</p>}
  </div>
}

// The files in the details of the offer: the ones of the item being filled in and the ones of the whole offer, added, moved from
// one to the other and taken out until the offer is accepted (then in Ver OS › Anexos da OS). Everything goes to the history.
export default function OfferAttachments({ offer, itemId, onUpload, onChanged }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const several = isMultiItem(offer), canAdd = offer.status !== 'rejected', canEdit = canAdd && !offerLocked(offer)
  async function run(task) {
    setBusy(true); setError('')
    try { await task() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const route = (file) => `/offers/${encodeURIComponent(offer.id)}/attachments/${encodeURIComponent(file.id)}`
  const add = (files, item) => run(async () => {
    const failed = await sendFiles(files.map((file) => [file, item]), onUpload)
    await onChanged()
    if (failed.length) throw new Error(`Não foi possível anexar: ${failed.join(', ')}.`)
  })
  const move = (file, item) => run(async () => { await payableRequest(route(file), 'PUT', { item }); await onChanged() })
  const remove = (file) => { if (window.confirm(`Remover o anexo "${file.name}" da oferta?`)) run(async () => { await payableRequest(route(file), 'DELETE'); await onChanged() }) }
  const shared = { offer, busy, canAdd, canEdit, onMove: move, onRemove: remove }
  return <div className="offer-detail-attachments">
    {several
      ? <><FileGroup {...shared} title={`Anexos do item ${offerItemList(offer).findIndex((item) => item.id === itemId) + 1}`} files={ownAttachments(offer, itemId)} onAdd={(files) => add(files, itemId)} />
        <FileGroup {...shared} title="Anexos da oferta" hint="Valem para todos os itens" files={ownAttachments(offer, null)} onAdd={(files) => add(files)} /></>
      : <FileGroup {...shared} title="Anexos da solicitação" files={offer.attachments || []} onAdd={(files) => add(files)} />}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </div>
}
