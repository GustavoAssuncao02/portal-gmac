import express from 'express'
import { randomUUID } from 'node:crypto'
import { mutateStore, readStore } from './offers.js'
import { ensureLists } from './store.js'
import { bankLabel } from './banks.js'
import { accountList, cents, payableStatus, todayBahia, validDate } from './payableRules.js'
import { payableEvent, payableViews, paymentFields, reversePayable } from './payables.js'
import { cardOf, invoiceFields, purchasesOf, redistribute } from './cardAccounts.js'
import { CARD_NAME_MAX, INVOICE_METHODS, cardExpired, cardInvoices, cardLabel, invoiceClosing, invoiceDistance, invoiceDueDate, invoiceFor, invoiceLabel, isInvoiceMonth, regularClosing, shiftInvoice, usedLimit } from './cardRules.js'
import { settleInLot } from './settlementLots.js'
import { lotRef } from './settlementLotRules.js'

// Gestão Financeira › Cartões (2026-12-18): the credit cards of the company, their invoices and "Pagar fatura". The purchases
// are accounts payable with a card (server/cardAccounts.js); the rules of days and limit are in server/cardRules.js.
const fail = (message, status = 400, extra) => { throw Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) }) }
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const money = (value) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const day = (value) => value ? value.split('-').reverse().join('/') : ''
const purchases = (count) => `${count} ${count === 1 ? 'compra' : 'compras'}`
const init = (store) => ensureLists(store, ['creditCards', 'creditCardEvents', 'payables', 'payableEvents'])
const event = (store, actor, type, card, text = '') => store.creditCardEvents.push({ id: randomUUID(), at: new Date().toISOString(), type, cardId: card.id, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', text })
const find = (store, id) => cardOf(store, id) || fail('Cartão não encontrado.', 404)
const invoiceOf = (value) => isInvoiceMonth(value) ? value : fail('Fatura inválida.')

function cardView(store, card, today) {
  const rows = purchasesOf(store, card), usedCents = usedLimit(card, rows, today), bank = (store.banks || []).find((item) => item.id === card.bankId)
  return { ...card, inactive: Boolean(card.inactive), bankName: bank ? bankLabel(bank) : '', expired: cardExpired(card, today), usedCents, availableCents: card.limitCents - usedCents, count: rows.length, openCount: rows.filter((row) => !row.payment).length }
}
export function cardsOverview(store, today = todayBahia()) {
  const cards = [...(store.creditCards || [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), onCards = (store.payables || []).filter((row) => row.cardId)
  const lots = new Map((store.settlementLots || []).map((lot) => [lot.id, lot]))
  const invoices = cards.flatMap((card) => cardInvoices(card, purchasesOf(store, card), today).map((invoice) => {
    const payments = new Map()
    for (const row of onCards) if (row.cardId === card.id && row.cardInvoice === invoice.month && row.payment) { const key = row.lotId || ''; payments.set(key, [...(payments.get(key) || []), row]) }
    return { ...invoice, regularClosing: regularClosing(card, invoice.month), payments: [...payments].map(([lotId, rows]) => ({ lot: lotRef(lots.get(lotId)), count: rows.length, totalCents: rows.reduce((sum, row) => sum + row.payment.finalCents, 0), date: rows[0].payment.date, method: rows[0].payment.method, bankName: rows[0].payment.bankName || '' })) }
  }))
  const items = payableViews(store, onCards).map((row) => ({ id: row.id, cardId: row.cardId, cardInvoice: row.cardInvoice, cardInvoiceManual: Boolean(row.cardInvoiceManual), supplierName: row.supplierName, description: row.description, documentNumber: row.documentNumber, classificationId: row.classificationId, classificationName: row.classificationName, classificationSplit: row.classificationSplit || null, issueDate: row.issueDate, dueDate: row.dueDate, valueCents: row.valueCents, kind: row.kind, postedBy: row.postedBy, changedBy: row.changedBy, recurrence: row.recurrence || null, seriesId: row.seriesId || null, groupId: row.groupId || null, installmentNumber: row.installmentNumber, installmentCount: row.installmentCount, inactive: Boolean(row.inactive), paidOn: row.payment?.date || null, lot: row.lot || null }))
  return { today, cards: cards.map((card) => cardView(store, card, today)), invoices, purchases: items }
}

function cardFields(store, body, current) {
  const number = (value, from, to, message) => { const result = Number(value); if (!Number.isInteger(result) || result < from || result > to) fail(message); return result }
  const name = clean(body.name, CARD_NAME_MAX)
  if (!name) fail('Informe o nome do cartão.')
  if (store.creditCards.some((card) => card.id !== current?.id && card.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) fail('Já existe um cartão com este nome.', 409)
  const last4 = String(body.last4 ?? '').trim()
  if (!/^\d{4}$/.test(last4)) fail('Informe os 4 últimos dígitos do cartão.')
  let limitCents
  try { limitCents = cents(body.limit) } catch (error) { fail(error.message) }
  if (!limitCents) fail('Informe o limite do cartão.')
  const banks = store.banks || [], bank = banks.find((item) => item.id === String(body.bankId || ''))
  if (banks.length && !bank) fail('Selecione o banco que paga a fatura.')
  return {
    name, last4, limitCents, bankId: bank?.id || null,
    expiryMonth: number(body.expiryMonth, 1, 12, 'Informe o mês de expiração do cartão.'), expiryYear: number(body.expiryYear, 2020, 2099, 'Informe o ano de expiração do cartão, com 4 dígitos.'),
    closingDay: number(body.closingDay, 1, 31, 'Informe o dia de fechamento da fatura, de 1 a 31.'), paymentDay: number(body.paymentDay, 1, 31, 'Informe o dia de pagamento da fatura, de 1 a 31.'),
  }
}
const fieldNames = { name: 'Nome', last4: 'Final', limitCents: 'Limite', bankId: 'Banco', expiryMonth: 'Mês de expiração', expiryYear: 'Ano de expiração', closingDay: 'Dia de fechamento', paymentDay: 'Dia de pagamento' }
function changesText(store, before, after) {
  const show = (key, value) => key === 'limitCents' ? money(value) : key === 'bankId' ? (store.banks || []).find((item) => item.id === value)?.name || 'Nenhum' : value
  return Object.keys(fieldNames).filter((key) => before[key] !== after[key]).map((key) => `${fieldNames[key]}: ${show(key, before[key])} → ${show(key, after[key])}`).join(' · ')
}
// Each purchase that changes invoice has it in its own history.
const purchaseChange = (store, actor, reason) => (row, fields) => {
  const before = { ...row }
  Object.assign(row, fields); row.lastStatus = payableStatus(row)
  payableEvent(store, actor, 'edited', row.id, { changes: { before, after: { ...row } }, details: { text: before.cardInvoice === row.cardInvoice ? reason : `${reason}: da fatura ${invoiceLabel(before.cardInvoice)} para a ${invoiceLabel(row.cardInvoice)}` } })
}

export default function createCreditCardsRouter(accounts, requireAdmin) {
  const router = express.Router()
  router.use('/credit-cards', requireAdmin, async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (fn) => async (req, res, next) => { try { await fn(req, res) } catch (error) { next(error) } }
  // Every change answers with the whole screen, already updated.
  const change = (fn, status = 200) => handle(async (req, res) => {
    const result = await mutateStore((store) => { init(store); const extra = fn(store, req); return { ...cardsOverview(store), ...(extra || {}) } })
    res.status(status).json(result)
  })
  router.get('/credit-cards', handle(async (_req, res) => { const store = await readStore(); init(store); res.set('Cache-Control', 'no-store').json(cardsOverview(store)) }))
  router.get('/credit-cards/:id/history', handle(async (req, res) => { const store = await readStore(); init(store); find(store, req.params.id); res.json({ items: store.creditCardEvents.filter((item) => item.cardId === req.params.id).reverse() }) }))
  router.post('/credit-cards', change((store, req) => {
    const fields = cardFields(store, req.body), card = { id: randomUUID(), ...fields, inactive: false, closings: {}, createdAt: new Date().toISOString() }
    store.creditCards.push(card)
    event(store, req.actor, 'created', card, `${cardLabel(card)} · limite de ${money(card.limitCents)}`)
    return { cardId: card.id }
  }, 201))
  router.put('/credit-cards/:id', change((store, req) => {
    const card = find(store, req.params.id), fields = cardFields(store, req.body, card), text = changesText(store, card, fields)
    if (!text) return { moved: 0 }
    const days = card.closingDay !== fields.closingDay || card.paymentDay !== fields.paymentDay
    Object.assign(card, fields)
    // The open purchases follow the new days of the card; the invoices already paid stay as they were.
    const moved = days ? redistribute(store, card, purchaseChange(store, req.actor, 'Dias do cartão alterados')) : 0
    event(store, req.actor, 'edited', card, [text, moved ? `${purchases(moved)} de fatura nova` : ''].filter(Boolean).join(' · '))
    return { moved }
  }))
  router.post('/credit-cards/:id/activation', change((store, req) => {
    const card = find(store, req.params.id)
    if (typeof req.body.inactive !== 'boolean') fail('Informe se o cartão fica ativo.')
    if (Boolean(card.inactive) === req.body.inactive) return
    card.inactive = req.body.inactive
    event(store, req.actor, card.inactive ? 'deactivated' : 'reactivated', card)
  }))
  router.delete('/credit-cards/:id', change((store, req) => {
    const card = find(store, req.params.id), used = purchasesOf(store, card).length
    if (used) fail(`O cartão ${cardLabel(card)} tem ${used === 1 ? '1 lançamento' : `${used} lançamentos`} e não pode ser removido. Ele pode ser desativado.`, 409)
    store.creditCards = store.creditCards.filter((item) => item.id !== card.id)
    event(store, req.actor, 'deleted', card, cardLabel(card))
  }))

  // The closing of one invoice moved by the bank. Without a date, it goes back to the day of the card.
  router.put('/credit-cards/:id/invoices/:month/closing', change((store, req) => {
    const card = find(store, req.params.id), month = invoiceOf(req.params.month), before = invoiceClosing(card, month), date = req.body.date || regularClosing(card, month)
    if (!validDate(date)) fail('Informe uma data de fechamento válida.')
    if (purchasesOf(store, card).some((row) => row.cardInvoice === month && row.payment)) fail('Esta fatura já tem pagamento: estorne o pagamento antes de alterar o fechamento.', 409)
    const previous = invoiceClosing(card, shiftInvoice(month, -1)), next = invoiceClosing(card, shiftInvoice(month, 1)), due = invoiceDueDate(card, month)
    if (date <= previous) fail(`O fechamento deve ser depois de ${day(previous)}, quando a fatura anterior fecha.`)
    if (date >= next || date > due) fail(`O fechamento deve ser até ${day(due)}, dia do pagamento desta fatura.`)
    if (date === before) return { moved: 0 }
    const { [month]: _removed, ...rest } = card.closings || {}
    card.closings = date === regularClosing(card, month) ? rest : { ...rest, [month]: date }
    const moved = redistribute(store, card, purchaseChange(store, req.actor, `Fechamento da fatura ${invoiceLabel(month)} alterado`))
    event(store, req.actor, 'closing_changed', card, `Fatura ${invoiceLabel(month)}: fechamento de ${day(before)} para ${day(date)}${moved ? ` · ${purchases(moved)} de fatura nova` : ''}`)
    return { moved }
  }))
  // "Pagar fatura": every open purchase of the invoice at once, for its whole value, in a lot of its own.
  router.post('/credit-cards/:id/invoices/:month/pay', change((store, req) => {
    const card = find(store, req.params.id), month = invoiceOf(req.params.month), rows = purchasesOf(store, card).filter((row) => row.cardInvoice === month && !row.payment && !row.inactive)
    if (!rows.length) fail('Esta fatura não tem valor em aberto.', 409)
    const totalCents = rows.reduce((sum, row) => sum + row.valueCents, 0)
    if (req.body.totalCents !== undefined && Number(req.body.totalCents) !== totalCents) fail(`A fatura mudou e agora tem ${money(totalCents)} em aberto. Confira e confirme de novo.`, 409)
    const { date, method, bankId, note } = req.body
    const payments = rows.map((row) => paymentFields({ date, method, bankId, note }, row.valueCents, true, INVOICE_METHODS, store))
    const lot = settleInLot(store, req.actor, 'payable', rows, { origin: 'card', name: `Fatura ${card.name} ${invoiceLabel(month)}`, extra: { cardId: card.id, cardInvoice: month } }, (row, index, mark) => {
      row.payment = payments[index]; row.lastStatus = 'paid'
      payableEvent(store, req.actor, 'paid', row.id, { details: { ...payments[index], bulk: true, card: true, ...mark } })
    })
    event(store, req.actor, 'invoice_paid', card, `Fatura ${invoiceLabel(month)}: ${money(totalCents)} em ${day(date)} · Lote ${lot.number}`)
    return { lot: lotRef(lot), count: rows.length, totalCents }
  }))
  // Estorno of a payment of the invoice: every purchase it paid is open again.
  router.post('/credit-cards/:id/invoices/:month/reverse', change((store, req) => {
    const card = find(store, req.params.id), month = invoiceOf(req.params.month), reason = clean(req.body.reason, 1000), lotId = String(req.body.lotId || '')
    const rows = purchasesOf(store, card).filter((row) => row.cardInvoice === month && row.payment && (row.lotId || '') === lotId)
    if (!rows.length) fail('Pagamento não encontrado nesta fatura.', 404)
    if (rows.some((row) => row.inactive)) fail(`Reative antes as contas desativadas: ${accountList(rows.filter((row) => row.inactive).map((row) => row.id))}.`, 409)
    const lot = (store.settlementLots || []).find((item) => item.id === lotId)
    for (const row of rows) reversePayable(store, req.actor, row, reason, { bulk: true, text: `Pagamento da fatura ${invoiceLabel(month)} estornado` })
    event(store, req.actor, 'invoice_reversed', card, `Fatura ${invoiceLabel(month)}: ${purchases(rows.length)} de volta ao valor em aberto${lot ? ` · Lote ${lot.number}` : ''} · ${reason}`)
    return { count: rows.length }
  }))
  // Moves purchases to another invoice; `following` takes the next installments along, keeping one per month.
  router.post('/credit-cards/:id/move', change((store, req) => {
    const card = find(store, req.params.id), month = invoiceOf(req.body.invoice), ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))] : []
    const rows = ids.map((id) => purchasesOf(store, card).find((row) => row.id === id) || fail(`A conta ${id} não está neste cartão.`, 404))
    if (!rows.length) fail('Selecione as compras.')
    const paid = rows.filter((row) => row.payment)
    if (paid.length) fail(`Já ${paid.length === 1 ? 'foi paga' : 'foram pagas'}: ${accountList(paid.map((row) => row.id))}.`, 409)
    if (rows.some((row) => Math.abs(invoiceDistance(row.cardInvoice, month)) > 24)) fail('Escolha uma fatura mais próxima.')
    const targets = new Map(rows.map((row) => [row, month]))
    if (req.body.following === true) for (const row of rows) if (row.groupId) for (const other of purchasesOf(store, card)) {
      if (other.groupId === row.groupId && !other.payment && other.installmentNumber > row.installmentNumber && !ids.includes(other.id)) targets.set(other, shiftInvoice(other.cardInvoice, invoiceDistance(row.cardInvoice, month)))
    }
    const record = purchaseChange(store, req.actor, 'Compra movida'), moving = [...targets].filter(([row, target]) => row.cardInvoice !== target)
    for (const [row, target] of moving) record(row, invoiceFields(card, target))
    if (moving.length) event(store, req.actor, 'moved', card, `${accountList(moving.map(([row]) => row.id))} para a fatura ${invoiceLabel(month)}${moving.length > rows.length ? ' e as seguintes' : ''}`)
    return { moved: moving.length }
  }))
  return router
}
