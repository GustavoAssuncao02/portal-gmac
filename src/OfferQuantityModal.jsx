import { useEffect, useRef, useState } from 'react'
import { Hash, X } from 'lucide-react'
import { backdropClose } from './dialogBackdrop.js'
import { quantityLabel, quantityUnitOf, quantityUnits } from '../server/quantityUnits.js'
import { upper } from './displayCase.js'
import { isMultiItem, offerItemList, pendingQuantityItems } from '../server/offerItems.js'

// "Sem quantidade definida" (TCK-0005): the request arrived before anyone counted the pieces at the client. The offer shows
// "A definir" and, before the proposal options (or the OS of an etiqueta), this dialog asks the quantity
// (PUT /api/offers/:id/quantity). Per piece, materials and stage times follow it.
export const quantityPending = (offer) => Boolean(offer?.quantityPending)
// With its measure (TCK-0009): "2 pares"; `short` for the lists ("2 un").
export const quantityText = (offer, { short = false } = {}) => (quantityPending(offer) ? 'A definir' : quantityLabel(offer.quantity, offer.quantityUnit, { short }))

// Unidades, pares ou conjuntos: next to the quantity of the offer and of the OS. The number is what production counts.
export function QuantityUnitSelect({ value, onChange, ...props }) {
  return <select aria-label="Medida da quantidade" value={quantityUnitOf(value)} onChange={(event) => onChange(event.target.value)} {...props}>{quantityUnits.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
}

// With several items (server/offerItems.js) each one may be "a definir": `offer` is the whole offer and every item still
// without its quantity gets a field. onConfirm receives the body of PUT /api/offers/:id/quantity: `{ quantity }` for an
// offer of one item (as before), `{ items: [{ id, quantity }] }` with several.
export default function OfferQuantityModal({ offer, onConfirm, onClose }) {
  const dialog = useRef(null), input = useRef(null), pending = useRef(false)
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const several = isMultiItem(offer), items = several ? pendingQuantityItems(offer) : []
  const [values, setValues] = useState({})
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    element.showModal()
    input.current?.focus({ preventScroll: true })
    document.body.style.overflow = 'hidden'
    return () => { element.close(); document.body.style.overflow = previousOverflow; if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }) }
  }, [])
  const close = () => { if (!pending.current) onClose() }
  async function confirm(event) {
    event.preventDefault()
    if (pending.current) return
    const quantity = Number(value)
    const list = items.map((item) => ({ id: item.id, quantity: Number(values[item.id]) }))
    if (several ? list.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1) : !Number.isInteger(quantity) || quantity < 1) return setError('Informe a quantidade de peças (número inteiro, a partir de 1).')
    pending.current = true
    setBusy(true)
    setError('')
    try { await onConfirm(several ? { items: list } : { quantity }) } catch (caught) { setError(caught.message) } finally { pending.current = false; setBusy(false) }
  }
  const number = (item) => offerItemList(offer).findIndex((entry) => entry.id === item.id) + 1
  return <dialog ref={dialog} className="os-history-modal os-action-modal offer-creating-modal offer-quantity-modal" aria-labelledby="offer-quantity-title" onCancel={(event) => { event.preventDefault(); close() }} {...backdropClose(close)}>
    <header className="os-history-heading"><div><h2 id="offer-quantity-title">Quantidade de peças</h2><p>{offer.code} · {several ? `${items.length} ${items.length === 1 ? 'item' : 'itens'} sem quantidade` : upper(offer.service)}</p></div><button className="os-icon-button" type="button" disabled={busy} onClick={close} aria-label="Fechar" title="Fechar"><X size={18} /></button></header>
    <form className="os-action-content" onSubmit={confirm}>
      {several ? <>
        <p>{items.length === 1 ? 'Este item foi inserido' : 'Estes itens foram inseridos'} <strong>sem quantidade definida</strong>. Informe quantas peças serão feitas antes de montar a proposta.</p>
        {items.map((item, index) => <label className="offer-quantity-field" key={item.id}>Item {number(item)} · {upper(item.service)} *<input ref={index === 0 ? input : undefined} type="number" min="1" step="1" inputMode="numeric" aria-label={`Quantidade do item ${number(item)}`} value={values[item.id] ?? ''} disabled={busy} onChange={(event) => setValues((current) => ({ ...current, [item.id]: event.target.value }))} required /></label>)}
        {items.some((item) => item.resources?.entryMode === 'piece') && <p className="offer-creating-note">Os materiais e tempos lançados por peça serão recalculados para essas quantidades.</p>}
      </> : <>
        <p>Esta oferta foi inserida <strong>sem quantidade definida</strong>. Informe quantas peças serão feitas antes de montar a proposta.</p>
        <label className="offer-quantity-field">Quantidade *<input ref={input} type="number" min="1" step="1" inputMode="numeric" value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} required /></label>
        {offer.resources?.entryMode === 'piece' && <p className="offer-creating-note">Os materiais e tempos lançados por peça serão recalculados para essa quantidade.</p>}
      </>}
      {error && <p className="os-edit-error" role="alert">{error}</p>}
      <footer className="os-edit-actions"><button className="os-button offer-creating-cancel" type="button" disabled={busy} onClick={close}>Cancelar</button><button className="os-button offer-creating-confirm" type="submit" disabled={busy}><Hash size={16} />{busy ? 'Salvando...' : 'Confirmar quantidade'}</button></footer>
    </form>
  </dialog>
}
