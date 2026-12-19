import { useEffect, useRef, useState } from 'react'
import { Pencil, Search } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { upper } from './displayCase.js'
import { workTitle } from '../server/offerItems.js'
import { ANALYSIS_TEXT_MAX, inAnalysis } from '../server/offerAnalysis.js'
import './offerAnalysis.css'

// "Em análise" (2026-12-19, server/offerAnalysis.js): the offer waits for a visit or an information. Who put it there and for
// how long are on the list, with the observation.
const moment = (value) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : ''

export function sinceText(at, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60000))
  if (!Number.isFinite(minutes) || minutes < 1) return 'agora há pouco'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
  const days = Math.floor(hours / 24)
  return `há ${days} ${days === 1 ? 'dia' : 'dias'}`
}
export function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer) }, [])
  return now
}

const OfferLine = ({ offer }) => <p className="rejection-reason-offer"><strong>{upper(workTitle(offer))}</strong><span>{upper(offer.company)}</span></p>
const NoteField = ({ value, onChange, disabled, label = 'Observação' }) => <label>{label}<textarea rows={5} autoFocus maxLength={ANALYSIS_TEXT_MAX} disabled={disabled} placeholder="Ex.: aguardando a visita técnica ao cliente" value={value} onChange={(event) => onChange(event.target.value)} /><small>Informe o que falta para fazer o orçamento.</small></label>

// "Colocar em análise": the observation is optional. `onConfirm(note)`.
export function AnalyseOfferModal({ offer, onConfirm, onClose }) {
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const form = useRef(null)
  // The dialog, once open, gives the focus to its X.
  useEffect(() => { form.current.querySelector('textarea').focus({ preventScroll: true }) }, [])
  async function confirm(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { await onConfirm(note.trim()); onClose() } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title={`Colocar em análise · ${offer.code}`} className="offer-analysis-modal" busy={busy} onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="submit" form="offer-analysis-form" disabled={busy}><Search size={15} aria-hidden="true" />{busy ? 'Salvando...' : 'Colocar em análise'}</button>
  </>}>
    <div className="rejection-reason">
      <OfferLine offer={offer} />
      <form ref={form} id="offer-analysis-form" className="rejection-reason-edit" onSubmit={confirm}><NoteField label="Observação (opcional)" value={note} onChange={setNote} disabled={busy} /></form>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </div>
  </PayableModal>
}

// "Ver análise": who, since when and the observation, which may be written or corrected, and the way back to "Em aberto".
export function OfferAnalysisModal({ offer, onSave, onEnd, onClose }) {
  const { analysis } = offer, now = useNow()
  const [editing, setEditing] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState('')
  async function run(name, action) {
    setBusy(name); setError('')
    try { await action(); return true } catch (caught) { setError(caught.message); return false } finally { setBusy('') }
  }
  const save = async (event) => { event.preventDefault(); if (await run('save', () => onSave(text.trim()))) setEditing(false) }
  const end = async () => { if (await run('end', onEnd)) onClose() }
  // The keys keep React from turning "Editar observação", still being clicked, into the button that saves the form.
  const footer = editing
    ? <><button key="cancel" className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={() => { setEditing(false); setError('') }}>Cancelar</button><button key="save" className="admin-tool-button admin-tool-button--primary" type="submit" form="offer-analysis-note" disabled={Boolean(busy)}>{busy ? 'Salvando...' : 'Salvar observação'}</button></>
    : <><button key="end" className="admin-tool-button offer-analysis-end" type="button" disabled={Boolean(busy)} onClick={end}>{busy === 'end' ? 'Salvando...' : 'Voltar para em aberto'}</button><button key="edit" className="admin-tool-button" type="button" disabled={Boolean(busy)} onClick={() => { setText(analysis.note || ''); setEditing(true) }}><Pencil size={15} aria-hidden="true" />{analysis.note ? 'Editar observação' : 'Escrever observação'}</button><button key="close" className="admin-tool-button admin-tool-button--primary" type="button" disabled={Boolean(busy)} onClick={onClose}>Fechar</button></>
  return <PayableModal title={`Oferta em análise · ${offer.code}`} className="offer-analysis-modal" busy={Boolean(busy)} onClose={onClose} footer={footer}>
    <div className="rejection-reason">
      <OfferLine offer={offer} />
      <dl className="rejection-reason-facts">
        <div><dt>Colocada por</dt><dd>{upper(analysis.byName)}</dd></div>
        <div><dt>Em análise</dt><dd>{sinceText(analysis.at, now)} (desde {moment(analysis.at)})</dd></div>
      </dl>
      {editing ? <form id="offer-analysis-note" className="rejection-reason-edit" onSubmit={save}><NoteField value={text} onChange={setText} disabled={Boolean(busy)} /></form>
        : <section className="rejection-reason-text offer-analysis-text"><h3>Observação</h3>{analysis.note ? <p>{analysis.note}</p> : <p className="rejection-reason-empty">Nenhuma observação informada.</p>}{analysis.editedAt && <small>Editada por {upper(analysis.editedByName)} em {moment(analysis.editedAt)}</small>}</section>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </div>
  </PayableModal>
}

// On the list, below the status: the beginning of the observation, whole on the mouse.
export const OfferAnalysisNote = ({ offer }) => inAnalysis(offer) && offer.analysis.note ? <span className="offer-analysis-note" title={offer.analysis.note}>{offer.analysis.note}</span> : null

// In the details: the same, always in sight, with the observation whole.
export function OfferAnalysisStrip({ offer, onOpen }) {
  const now = useNow()
  if (!inAnalysis(offer)) return null
  const { analysis } = offer
  return <div className="quote-status offer-analysis-strip" role="status">
    <Search size={18} aria-hidden="true" />
    <p><strong>Em análise {sinceText(analysis.at, now)}</strong> · colocada por {upper(analysis.byName)} em {moment(analysis.at)}{analysis.note && <span>{analysis.note}</span>}</p>
    <button type="button" aria-haspopup="dialog" onClick={onOpen}>Ver análise</button>
  </div>
}
