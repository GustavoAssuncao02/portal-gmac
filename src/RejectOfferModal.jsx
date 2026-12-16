import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { backdropClose } from './dialogBackdrop.js'
import { upper } from './displayCase.js'
import { REJECTION_TEXT_MAX, rejectionHint } from '../server/offerRejection.js'
import { lockPageScroll } from './scrollLock.js'
import { workTitle } from '../server/offerItems.js'

// "Recusar": the GMAC will not do the service. The justification is optional (2026-11-29); whoever passes the offers on to
// the clients reads it in "Ver motivo" and gets it in the bell.
export default function RejectOfferModal({ offer, onConfirm, onClose }) {
  const dialog = useRef(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [justification, setJustification] = useState('')
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    element.querySelector('.offer-reject-justification textarea').focus({ preventScroll: true })
    const unlockScroll = lockPageScroll()
    return () => { element.close(); unlockScroll(); if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }) }
  }, [])
  const close = () => { if (!pending.current) onClose() }
  async function confirm() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await onConfirm(offer, justification.trim()); onClose() } catch (caught) { setError(caught.message) } finally { pending.current = false; setBusy(false) }
  }
  return <dialog ref={dialog} className="os-history-modal os-action-modal offer-reject-modal" aria-labelledby="offer-reject-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <header className="os-history-heading"><div><h2 id="offer-reject-title">Recusar oferta?</h2><p>{offer.code} · {upper(workTitle(offer))}</p></div><button className="os-icon-button" type="button" disabled={busy} onClick={close} aria-label="Fechar confirmação" title="Fechar confirmação"><X size={18} /></button></header>
    <div className="os-action-content">
      <p>A oferta vai para "Recusadas" e não poderá gerar uma OS. Os dados serão mantidos para consulta, e a recusa pode ser desfeita depois.</p>
      <label className="offer-reject-justification">Justificativa (opcional)<textarea rows={4} maxLength={REJECTION_TEXT_MAX} disabled={busy} placeholder="Por que a GMAC não vai fazer este serviço?" value={justification} onChange={(event) => setJustification(event.target.value)} /><small>{rejectionHint}</small></label>
      {error && <p className="os-edit-error" role="alert">{error}</p>}
      <footer className="os-edit-actions"><button className="os-button offer-reject-cancel" type="button" disabled={busy} onClick={close}>Cancelar</button><button className="os-button offer-reject-button" type="button" disabled={busy} onClick={confirm}><X size={16} />{busy ? 'Recusando...' : 'Recusar oferta'}</button></footer>
    </div>
  </dialog>
}
