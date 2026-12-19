import { useEffect, useState } from 'react'
import { cachedResource, dateLabel, money } from './payablesApi.js'
import { cardExpired, expiryLabel, invoiceDueDate, invoiceFor, invoiceLabel, shiftInvoice } from '../server/cardRules.js'
import { todayBahia } from '../server/payableRules.js'
import { upper } from './displayCase.js'

// "Cartão de crédito" (2026-12-18), below the due date of an account payable: the account keeps going to Contas a Pagar and
// also goes to the invoice of the card (Gestão Financeira › Cartões), whose payment day becomes its due date.
export function useCards(active = true) {
  const [cards, setCards] = useState(null)
  useEffect(() => {
    if (!active) return undefined
    let mounted = true
    cachedResource('/payables/cards', (result) => { if (mounted) setCards(result.items) }).catch(() => { if (mounted) setCards((current) => current ?? []) })
    return () => { mounted = false }
  }, [active])
  return cards
}
export const cardName = (card) => card ? `${upper(card.name)} · final ${card.last4}` : ''
// The cards a list can offer: the ones in use and, in an account that has it, the one deactivated later.
export const cardChoices = (cards, kept) => (cards || []).filter((card) => !card.inactive || card.id === kept)
// "NUBANK GUSTAVO · 01/2027": the card and the invoice of an account, in lists and details.
export const CardMark = ({ card }) => card ? <span className="card-mark">{upper(card.name)} · {invoiceLabel(card.invoice)}</span> : null

// `cardId` and `invoice` ('' = the one of the date of issue, `automatic`); `takesCents`: what this account takes from the limit
// and `ownCents`, what it already takes while it is edited.
export default function CardField({ cards, kept = '', cardId, invoice, automatic, installments = false, takesCents = 0, ownCents = 0, disabled = false, onChange }) {
  const choices = cardChoices(cards, kept), card = choices.find((item) => item.id === cardId), today = todayBahia()
  const left = card?.limitCents === undefined ? null : card.limitCents - card.usedCents + ownCents - takesCents
  const around = card && automatic ? [...new Set([...Array.from({ length: 16 }, (_, index) => shiftInvoice(automatic, index - 3)), ...(invoice ? [invoice] : [])])].sort() : []
  return <div className="card-field">
    <label>Cartão de crédito<select aria-label="Cartão de crédito" title={cards && !choices.length ? 'Os cartões são cadastrados em Gestão Financeira › Cartões.' : undefined} value={cardId || ''} disabled={disabled || !cards} onChange={(event) => onChange({ cardId: event.target.value, cardInvoice: '' })}><option value="">{!cards ? 'Carregando...' : choices.length ? 'Nenhum' : 'Nenhum cartão cadastrado'}</option>{choices.map((item) => <option key={item.id} value={item.id}>{cardName(item)}{item.inactive ? ' (desativado)' : ''}</option>)}</select></label>
    {card && automatic && <label>{installments ? 'Fatura da primeira parcela' : 'Fatura'}<select aria-label="Fatura do cartão" value={invoice || ''} disabled={disabled} onChange={(event) => onChange({ cardId, cardInvoice: event.target.value })}><option value="">{invoiceLabel(automatic)} (pela data de emissão)</option>{around.filter((month) => month !== automatic || invoice === month).map((month) => <option key={month} value={month}>{invoiceLabel(month)}, pagamento em {dateLabel(invoiceDueDate(card, month))}</option>)}</select>
      <small className="payable-hint">{installments ? 'Cada parcela vence no pagamento da sua fatura, uma por mês.' : `Vencimento no pagamento da fatura, em ${dateLabel(invoiceDueDate(card, invoice || automatic))}.`}</small></label>}
    {card && left !== null && takesCents > 0 && (left < 0 ? <p className="card-warning" role="status">Acima do limite do cartão em {money(-left)}. A conta pode ser salva mesmo assim.</p> : <small className="payable-hint">Limite disponível após esta conta: {money(left)}.</small>)}
    {card && cardExpired(card, today) && <p className="card-warning" role="status">Este cartão expirou em {expiryLabel(card)}.</p>}
  </div>
}
export const automaticInvoice = (card, issueDate) => card && /^\d{4}-\d{2}-\d{2}$/.test(issueDate || '') ? invoiceFor(card, issueDate) : null
