import { useId, useState } from 'react'
import { PayableModal } from './PayableModal.jsx'
import { upper } from './displayCase.js'
import { workTitle } from '../server/offerItems.js'
import { todayBahia } from '../server/payableRules.js'
import { daysBetween, deadlineDateLabel } from '../server/proposalDeadlineRules.js'
import { deliveryDay, isDay, termDays, termOf, termSuggestions, termText } from '../server/executionTerm.js'

const dayText = (day) => day.split('-').reverse().join('/')
// The digits typed, up to 3: the value of the field goes on as "10 dias".
const typed = (value) => termOf(String(value).replace(/\D/g, '').slice(0, 3))

// The date an offer of the site came with: what the client wants, for the office to fill in the days.
export function DesiredDate({ offer, as: Tag = 'small' }) {
  if (!offer?.desiredDate) return null
  return <Tag className="offer-desired-date">Data desejada pelo cliente: {dayText(offer.desiredDate)}</Tag>
}

// Prazo de execução (server/executionTerm.js), in days: the suggestions below the field, any other number typed, and the day
// the delivery would fall on if the offer were accepted today. An offer from before, with a fixed date, keeps it until
// somebody chooses to define it in days. `value`: '' | '10 dias' | 'AAAA-MM-DD'.
export function ExecutionTermField({ value, onChange, required = false, autoFocus = false, min, offer = null }) {
  const [fixed] = useState(isDay(value) ? value : ''), [byDate, setByDate] = useState(Boolean(fixed))
  const inputId = useId(), mark = required ? ' *' : '', today = todayBahia(), days = termDays(value), delivery = days ? deliveryDay(days, today) : ''
  if (byDate) return <div className="offer-term-field">
    <label>Prazo solicitado{mark}<input type="date" value={value} min={min || undefined} onChange={(event) => onChange(event.target.value)} required={required} /></label>
    <button type="button" className="offer-term-switch" onClick={() => { setByDate(false); onChange('') }}>Definir em dias</button>
  </div>
  return <div className="offer-term-field">
    <label htmlFor={inputId}>Prazo de execução{mark}</label>
    <span className="offer-term-input"><input id={inputId} type="number" inputMode="numeric" min="1" max="999" step="1" value={days ?? ''} onChange={(event) => onChange(typed(event.target.value))} required={required} autoFocus={autoFocus} /><span aria-hidden="true">{days === 1 ? 'dia' : 'dias'}</span></span>
    <span className="offer-term-suggestions" role="group" aria-label="Sugestões de prazo">{termSuggestions.map((item) => <button type="button" key={item} aria-pressed={days === item} onClick={() => onChange(termOf(item))}>{item} dias</button>)}</span>
    <small className="offer-term-note" aria-live="polite">{days ? <>Dias corridos a partir do aceite. Aceita hoje, a entrega seria em <strong>{deadlineDateLabel(delivery)}</strong>.</> : 'Dias corridos, contados a partir do aceite da oferta.'}</small>
    {offer?.desiredDate && <small className="offer-term-note">Data desejada pelo cliente: <strong>{deadlineDateLabel(offer.desiredDate)}</strong>{daysBetween(today, offer.desiredDate) > 0 ? ` · em ${termText(termOf(daysBetween(today, offer.desiredDate)))}` : ''}</small>}
    {fixed && <button type="button" className="offer-term-switch" onClick={() => { setByDate(true); onChange(fixed) }}>Voltar para a data {dayText(fixed)}</button>}
  </div>
}

// An offer may be created without the Prazo de execução, but the proposal PDF is only generated with it: the OS comes from the
// accepted proposal, and the services panel, the operator's tablet and the planning follow the date it gives.
export function ExecutionTermModal({ offer, onConfirm, onClose }) {
  const formId = useId(), [deadline, setDeadline] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onConfirm(deadline) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title="Informe o prazo de execução" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}>{busy ? 'Salvando...' : 'Salvar e continuar'}</button></>}>
    <form id={formId} className="payable-form" onSubmit={submit}><fieldset disabled={busy}>
      <p><strong>{offer.code} · {upper(workTitle(offer))}</strong></p>
      <p>Esta oferta ainda não tem o prazo de execução. Sem ele, o PDF da proposta não é gerado e a oferta não pode ser aceita.</p>
      <ExecutionTermField value={deadline} onChange={setDeadline} required autoFocus offer={offer} />
      <p className="payable-hint">As opções da proposta sem prazo de entrega recebem este mesmo prazo.</p>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

// The acceptance window: the date of the delivery, worked out from today, open to be corrected. null in `value`: nobody
// touched it, and it follows the days of the quote chosen.
export function DeliveryDayField({ days, value, onChange, min }) {
  const calculated = deliveryDay(days), changed = value !== null && value !== calculated
  return <div className="offer-accept-delivery">
    <label>Prazo de entrega<input type="date" value={value ?? calculated} min={min || todayBahia()} onChange={(event) => onChange(event.target.value)} required /></label>
    <p>Prazo de execução: <strong>{termOf(days)}</strong> corridos a partir de hoje, dia do aceite{changed ? `, que dariam ${dayText(calculated)}` : ''}. A data pode ser alterada agora ou depois, em Editar OS.</p>
  </div>
}
