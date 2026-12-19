import { notificationSettings } from './accounts.js'
import { cardExpired, cardLabel, expiryLabel, invoiceFor, invoiceLabel } from './cardRules.js'
import { openInvoices } from './cardAccounts.js'
import { bahiaDay, momentOf } from './noteRules.js'
import { addNotification } from './notificationEvents.js'
import { cardNoticePreferences } from './notificationRules.js'
import { mutateStore, readStore } from './offers.js'
import { DAY, daysUntil } from './payableRules.js'

// The notices of the credit cards (2026-12-18), in the bell from 07:30 on, one for each invoice and not one for each purchase:
// the card about to expire (30 days before and in its month), the invoice that closed and the invoice to pay (3 days before and
// on the day). Only who sees Gestão Financeira gets them, each person by the own settings. Checked every minute by the server;
// a day missed (the server was down) is still told while it makes sense.
const NOTICE_TIME = '07:30'
const money = (value) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const day = (value) => value.split('-').reverse().join('/')

export function cardNotices(store, today) {
  const found = []
  for (const card of store.creditCards || []) {
    if (card.inactive) continue
    const month = `${card.expiryYear}-${String(card.expiryMonth).padStart(2, '0')}`, key = `card-expiry:${card.id}:${month}`
    const inMonth = today.slice(0, 7) === month, daysLeft = Math.round((Date.parse(`${month}-01`) - Date.parse(today)) / DAY)
    if (inMonth) found.push({ id: `${key}:month`, type: 'card-expiry', cardId: card.id, title: 'Cartão expira neste mês', description: `${cardLabel(card)} vale até ${expiryLabel(card)}.` })
    else if (daysLeft > 0 && daysLeft <= 30 && !cardExpired(card, today)) found.push({ id: `${key}:soon`, type: 'card-expiry', cardId: card.id, title: 'Cartão perto de expirar', description: `${cardLabel(card)} expira em ${expiryLabel(card)}.` })
  }
  for (const invoice of openInvoices(store, today)) {
    const { card } = invoice, left = daysUntil(invoice.dueDate, today), since = -daysUntil(invoice.closing, today), key = `${card.id}:${invoice.month}`
    const notice = { cardId: card.id, cardInvoice: invoice.month }, text = `Fatura ${invoiceLabel(invoice.month)} · ${cardLabel(card)} · ${money(invoice.openCents)}`
    if (since >= 0 && since <= 2 && left > 0 && invoice.month < invoiceFor(card, today)) found.push({ ...notice, id: `card-closing:${key}:${invoice.closing}`, type: 'card-closing', title: since ? `Fatura do cartão fechou em ${day(invoice.closing)}` : 'Fatura do cartão fecha hoje', description: `${text} · pagamento em ${day(invoice.dueDate)}` })
    if (left > 0 && left <= 3) found.push({ ...notice, id: `card-due:${key}:soon:${invoice.dueDate}`, type: 'card-due-soon', title: `Fatura do cartão vence em ${left} ${left === 1 ? 'dia' : 'dias'}`, description: `${text} · ${day(invoice.dueDate)}` })
    if (!left) found.push({ ...notice, id: `card-due:${key}:today:${invoice.dueDate}`, type: 'card-due-today', title: 'Fatura do cartão vence hoje', description: text })
  }
  return found
}

// `people()`: the accounts of the administrative portal.
export default function createCardNotices({ people, now = Date.now }) {
  function due(store, persons, at) {
    const today = bahiaDay(at)
    if (at < momentOf(today, NOTICE_TIME)) return []
    const sent = new Set((store.operationalNotifications || []).map((item) => item.id))
    return cardNotices(store, today).flatMap((notice) => persons.filter((person) => person.role !== 'staff' && notificationSettings(store, person.id, person)[cardNoticePreferences[notice.type]]).map((person) => ({ ...notice, id: `${notice.id}:${person.id}`, recipientIds: [person.id] }))).filter((notice) => !sent.has(notice.id))
  }
  let sweeping = null
  // `at`: the moment checked (now; the tests move it).
  async function sweep(at = now()) {
    if (sweeping) return sweeping
    sweeping = (async () => {
      const store = await readStore()
      if (!store.creditCards?.length) return []
      const persons = await people()
      if (!due(store, persons, at).length) return []
      return mutateStore((current) => { const list = due(current, persons, at); for (const notice of list) addNotification(current, { ...notice, at: new Date(at).toISOString() }); return list.map((notice) => notice.id) })
    })().finally(() => { sweeping = null })
    return sweeping
  }
  return { sweep }
}
