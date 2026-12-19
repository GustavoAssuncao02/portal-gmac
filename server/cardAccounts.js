import { todayBahia, validDate } from './payableRules.js'
import { cardInvoices, cardLabel, invoiceDistance, invoiceDueDate, invoiceFor, invoiceLabel, isInvoiceMonth, shiftInvoice, usedLimit } from './cardRules.js'

// The accounts payable that are on a credit card (2026-12-18). Such an account stays in Contas a Pagar like the others, with
// the card (`cardId`), the month of its invoice (`cardInvoice`) and the payment day of that invoice as its due date. The date
// of issue chooses the invoice; `cardInvoiceManual` marks the one chosen by a person, which nothing changes by itself.
// It is paid with its invoice, in Cartões › Pagar fatura. The cards themselves are in server/creditCards.js.
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const cards = (store) => store.creditCards || []
export const cardOf = (store, id) => cards(store).find((card) => card.id === id) || null
export const purchasesOf = (store, card) => (store.payables || []).filter((row) => row.cardId === card.id)
export const cardRef = (card, invoice) => card ? { id: card.id, name: card.name, last4: card.last4, inactive: Boolean(card.inactive), invoice } : null
export const cardText = (store, row) => { const card = cardOf(store, row?.cardId); return card ? `${cardLabel(card)}, fatura ${invoiceLabel(row.cardInvoice)}` : '' }

// A card chosen for an account: registered and in use (an account keeps the one it has after the card is deactivated).
export function usableCard(store, id, kept = false) {
  const card = cardOf(store, String(id))
  if (!card) fail('Cartão não encontrado. Confira em Cartões › Gerenciar cartões.')
  if (card.inactive && !kept) fail(`O cartão ${cardLabel(card)} está desativado.`)
  return card
}
// Why an account on a card is not paid on its own.
export const cardPaymentBlock = (store, row) => row.cardId && !row.payment ? `A conta ${row.id} está no cartão ${cardLabel(cardOf(store, row.cardId)) || 'de crédito'}: o pagamento é feito em Cartões, com “Pagar fatura”.` : null

const onCard = (card, month, manual) => ({ cardId: card.id, cardInvoice: month, cardInvoiceManual: manual, dueDate: invoiceDueDate(card, month) })
const withoutCard = { cardId: undefined, cardInvoice: undefined, cardInvoiceManual: undefined }
const chosenInvoice = (value) => { const month = String(value || ''); if (month && !isInvoiceMonth(month)) fail('Fatura inválida.'); return month || null }

// An account on a card has its due date from the invoice, so a request does not need to bring one.
export function cardDueDate(store, body) {
  if (!body.cardId || validDate(body.dueDate) || !validDate(body.issueDate)) return body
  const card = usableCard(store, body.cardId, true)
  return { ...body, dueDate: invoiceDueDate(card, chosenInvoice(body.cardInvoice) || invoiceFor(card, body.issueDate)) }
}
// Puts the accounts being saved on the invoices of the card asked in `body`, the first one on the invoice of its date of issue
// (or on the one chosen, `cardInvoice`) and the others on the next ones (`step`: 12 for a yearly recurrence). `previous`: the
// accounts they were, in order, and `row`, the one being edited. While card, invoice and issue stay the same, each account
// keeps its own invoice, also the one moved alone to another invoice.
export function placeOnCard(store, body, parts, { row = null, previous = row ? [row] : [], step = 1 } = {}) {
  const current = row?.cardId || null, asked = Object.hasOwn(body, 'cardId') ? String(body.cardId || '') || null : current
  if (!asked && !previous.some((item) => item.cardId)) return parts
  const first = previous[0], before = first?.cardInvoiceManual ? first.cardInvoice : null
  const chosen = Object.hasOwn(body, 'cardInvoice') ? chosenInvoice(body.cardInvoice) : before
  if (row && asked === current && (!asked || chosen === before && body.issueDate === row.issueDate)) {
    const last = previous.at(-1)
    return parts.map((part, index) => {
      const item = previous[index]
      if (item) return item.cardId ? { ...part, dueDate: item.dueDate } : part
      return last?.cardId && asked ? { ...part, ...onCard(usableCard(store, last.cardId, true), shiftInvoice(last.cardInvoice, index - previous.length + 1), last.cardInvoiceManual) } : part
    })
  }
  if (!asked) return parts.map((part) => ({ ...part, ...withoutCard }))
  const card = usableCard(store, asked, asked === current), start = chosen || invoiceFor(card, body.issueDate)
  return parts.map((part, index) => ({ ...part, ...onCard(card, shiftInvoice(start, index * step), Boolean(chosen)) }))
}

// Accounts already posted that go on a card (or leave it, `card` null). An installment follows its place in the purchase.
export function cardFieldsFor(store, card, row) {
  if (!card) return { ...withoutCard }
  const place = row.groupId ? store.payables.filter((item) => item.groupId === row.groupId).sort((a, b) => a.installmentNumber - b.installmentNumber).indexOf(row) : 0
  return onCard(card, shiftInvoice(invoiceFor(card, row.issueDate), place), false)
}
export const invoiceFields = (card, month) => onCard(card, month, true)

// The days of the card or the closing of an invoice changed: the open purchases follow the new dates, except the ones whose
// invoice a person chose. The installments of a purchase move together and, once one of them was paid, stay where they are; and
// nothing goes into an invoice already paid. `change(row, fields)` records each account that changed.
export function redistribute(store, card, change) {
  const rows = (store.payables || []).filter((row) => row.cardId === card.id), paidMonths = new Set(rows.filter((row) => row.payment).map((row) => row.cardInvoice))
  const groups = new Map()
  for (const row of rows) { const key = row.groupId || row.id; groups.set(key, [...(groups.get(key) || []), row]) }
  let moved = 0
  for (const group of groups.values()) {
    group.sort((a, b) => a.installmentNumber - b.installmentNumber)
    const [first] = group, still = group.some((row) => row.payment) || first.cardInvoiceManual
    const distance = still ? 0 : invoiceDistance(first.cardInvoice, invoiceFor(card, first.issueDate))
    for (const row of group) {
      if (row.payment) continue
      const target = row.cardInvoiceManual ? row.cardInvoice : shiftInvoice(row.cardInvoice, distance), month = paidMonths.has(target) ? row.cardInvoice : target
      const fields = { ...onCard(card, month, Boolean(row.cardInvoiceManual)) }
      if (month === row.cardInvoice && fields.dueDate === row.dueDate) continue
      if (month !== row.cardInvoice) moved++
      change(row, fields)
    }
  }
  return moved
}

// What every form that chooses a card needs. The limit only goes to who sees Gestão Financeira.
export function cardOptions(store, finance = true, today = todayBahia()) {
  return (store.creditCards || []).map((card) => ({ id: card.id, name: card.name, last4: card.last4, expiryMonth: card.expiryMonth, expiryYear: card.expiryYear, closingDay: card.closingDay, paymentDay: card.paymentDay, closings: card.closings || {}, inactive: Boolean(card.inactive), ...(finance ? { limitCents: card.limitCents, usedCents: usedLimit(card, store.payables || [], today) } : {}) }))
}
// The invoices still open, for the notices and for the Conciliação bancária.
export const openInvoices = (store, today = todayBahia()) => (store.creditCards || []).flatMap((card) => cardInvoices(card, purchasesOf(store, card), today).filter((invoice) => invoice.openCents > 0).map((invoice) => ({ ...invoice, card })))
