import { useState } from 'react'
import { Check, Copy, Pencil } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { upper } from './displayCase.js'
import { REJECTION_TEXT_MAX, rejectionDetails, rejectionHint } from '../server/offerRejection.js'
import { workTitle } from '../server/offerItems.js'

const moment = (value) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : ''

// Copies with the Clipboard API (HTTPS or localhost) and, on the plain address of the local network, with a hidden field.
async function copyText(text) {
  if (navigator.clipboard?.writeText && window.isSecureContext) return navigator.clipboard.writeText(text)
  const field = document.createElement('textarea')
  field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0'
  document.body.appendChild(field); field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('Não foi possível copiar. Selecione o texto e copie manualmente.')
}

// "Ver motivo" (2026-11-29): why the offer was refused, by the GMAC ("Recusar") or by the client ("Cliente recusou"), with
// who and when, the justification to pass on to the client (Copiar) and its edition. `onSave(text)` saves it.
export default function RejectionReasonModal({ offer, onSave, onClose }) {
  const details = rejectionDetails(offer)
  const [editing, setEditing] = useState(false), [text, setText] = useState(details?.justification || '')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(false)
  if (!details) return null
  const who = details.client ? `Recusada pelo cliente${details.key ? ` · Proposta ${details.key}` : ''}` : 'Recusada pela GMAC'
  const when = [details.byName && `por ${details.byName}`, details.at && `em ${moment(details.at)}`].filter(Boolean).join(' ')
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { await onSave(text.trim()); setEditing(false) } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  async function copy() {
    setError('')
    try { await copyText(details.justification); setCopied(true); setTimeout(() => setCopied(false), 2500) } catch (caught) { setError(caught.message) }
  }
  const footer = editing
    ? <><button className="admin-tool-button" type="button" disabled={busy} onClick={() => { setEditing(false); setText(details.justification); setError('') }}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form="rejection-reason-form" disabled={busy}>{busy ? 'Salvando...' : 'Salvar justificativa'}</button></>
    : <><button className="admin-tool-button" type="button" onClick={() => { setText(details.justification); setEditing(true) }}><Pencil size={15} aria-hidden="true" />{details.justification ? 'Editar justificativa' : 'Escrever justificativa'}</button>{details.justification && <button className="admin-tool-button" type="button" onClick={copy}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Copiada' : 'Copiar justificativa'}</button>}<button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button></>
  return <PayableModal title={`Motivo da recusa · ${offer.code}`} busy={busy} onClose={onClose} footer={footer}>
    <div className="rejection-reason">
      <p className="rejection-reason-offer"><strong>{upper(workTitle(offer))}</strong><span>{upper(offer.company)}</span></p>
      <dl className="rejection-reason-facts">
        <div><dt>Recusa</dt><dd>{who}</dd></div>
        {when && <div><dt>Registrada</dt><dd>{when}</dd></div>}
        {details.reason && <div><dt>Motivo</dt><dd>{details.reason}</dd></div>}
      </dl>
      {editing ? <form id="rejection-reason-form" className="rejection-reason-edit" onSubmit={save}>
        <label>Justificativa<textarea rows={6} autoFocus maxLength={REJECTION_TEXT_MAX} disabled={busy} value={text} onChange={(event) => setText(event.target.value)} />{!details.client && <small>{rejectionHint}</small>}</label>
      </form> : <section className="rejection-reason-text"><h3>Justificativa</h3>{details.justification ? <p>{details.justification}</p> : <p className="rejection-reason-empty">Sem justificativa informada.</p>}{details.editedAt && <small>Editada por {details.editedByName || 'Administrador'} em {moment(details.editedAt)}</small>}</section>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </div>
  </PayableModal>
}
