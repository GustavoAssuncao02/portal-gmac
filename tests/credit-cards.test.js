import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createWorkflowFixture } from './workflowFixture.js'
import { sicoobOfx } from './ofxSample.js'
import { cardExpired, cardInvoices, invoiceClosing, invoiceDueDate, invoiceFor, shiftInvoice, usedLimit } from '../server/cardRules.js'
import { placeOnCard } from '../server/cardAccounts.js'
import { cardNotices } from '../server/cardNotices.js'
import { shiftMonth, todayBahia } from '../server/payableRules.js'
import { clearPurchaseFilter, describePurchaseFilters, emptyPurchaseFilters, installmentText, matchesPurchase, purchaseChoices, purchaseFiltersProblem, searchPurchases } from '../src/cardPurchases.js'

// Cartões (2026-12-18): the credit cards, their invoices and "Pagar fatura". The day of closing already belongs to the next
// invoice; an installment purchase takes one invoice a month; the purchases are paid together, in a lot.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const nubank = { closingDay: 5, paymentDay: 12 }

async function portal(t, extra = {}) {
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const token = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  await f.mutateStore((store) => {
    store.suppliers = [{ id: 's1', name: 'Posto Central', document: '12345678000190' }, { id: 's2', name: 'Loja de Ferramentas', document: '98765432000110' }]
    Object.assign(store, extra)
  })
  const request = (route, method, body) => f.request(route, method, body, { Authorization: `Bearer ${token}` })
  const classification = (await request('/classifications', 'POST', { name: 'Combustível' })).data.item
  const post = async (fields) => { const answer = await request('/payables', 'POST', { supplierId: 's1', classificationId: classification.id, description: 'Combustível', issueDate: todayBahia(), dueDate: todayBahia(), value: '100', kind: 'normal', ...fields }); assert.equal(answer.status, 201, answer.data.message); return answer.data.items }
  const addCard = async (fields = {}) => { const answer = await request('/credit-cards', 'POST', { name: 'Nubank Gustavo', last4: '1234', expiryMonth: 8, expiryYear: 2031, closingDay: 5, paymentDay: 12, limit: '5000', ...fields }); assert.equal(answer.status, 201, answer.data.message); return answer.data.cards.find((card) => card.id === answer.data.cardId) }
  return { f, token, request, post, addCard, classification }
}

test('the purchases from the closing day on go to the next invoice', () => {
  assert.equal(invoiceFor(nubank, '2026-12-04'), '2026-12')
  assert.equal(invoiceFor(nubank, '2026-12-05'), '2027-01', 'the closing day already is the next invoice')
  assert.equal(invoiceDueDate(nubank, '2027-01'), '2027-01-12')
  // It closes on the 28th and is paid on the 5th of the next month.
  const other = { closingDay: 28, paymentDay: 5 }
  assert.deepEqual([invoiceFor(other, '2026-12-27'), invoiceFor(other, '2026-12-28'), invoiceClosing(other, '2027-01')], ['2027-01', '2027-02', '2026-12-28'])
  // Short months use their last day.
  assert.deepEqual([invoiceClosing({ closingDay: 30, paymentDay: 31 }, '2027-02'), invoiceDueDate({ closingDay: 20, paymentDay: 31 }, '2027-02'), invoiceFor({ closingDay: 30, paymentDay: 10 }, '2027-02-28')], ['2027-02-28', '2027-02-28', '2027-04'])
  assert.equal(invoiceFor({ ...nubank, closings: { '2026-12': '2026-12-07' } }, '2026-12-06'), '2026-12', 'the closing corrected for this invoice')
  assert.deepEqual([shiftInvoice('2026-12', 1), shiftInvoice('2027-01', -2), shiftInvoice('2026-03', 22)], ['2027-01', '2026-11', '2028-01'])
  assert.deepEqual([cardExpired({ expiryMonth: 12, expiryYear: 2026 }, '2026-12-31'), cardExpired({ expiryMonth: 12, expiryYear: 2026 }, '2027-01-01')], [false, true])
})

test('installments follow one invoice a month and keep the invoice when nothing of the card changes', () => {
  const store = { creditCards: [{ id: 'c1', name: 'Visa', last4: '1111', closingDay: 5, paymentDay: 12 }], payables: [] }
  const parts = Array.from({ length: 3 }, () => ({ valueCents: 100, dueDate: '2026-12-20' }))
  const placed = placeOnCard(store, { cardId: 'c1', issueDate: '2026-12-18' }, parts)
  assert.deepEqual(placed.map((part) => [part.cardInvoice, part.dueDate, part.cardInvoiceManual]), [['2027-01', '2027-01-12', false], ['2027-02', '2027-02-12', false], ['2027-03', '2027-03-12', false]])
  const previous = placed.map((part, index) => ({ ...part, issueDate: '2026-12-18', ...(index === 1 ? { cardInvoice: '2027-05', dueDate: '2027-05-12', cardInvoiceManual: true } : {}) }))
  const kept = placeOnCard(store, { cardId: 'c1', cardInvoice: '', issueDate: '2026-12-18' }, [...parts, parts[0]], { row: previous[0], previous })
  assert.deepEqual(kept.map((part) => part.dueDate), ['2027-01-12', '2027-05-12', '2027-03-12', '2027-04-12'], 'the one moved alone stays, the new one goes after the last')
  assert.deepEqual(placeOnCard(store, { cardId: 'c1', cardInvoice: '2026-12', issueDate: '2026-12-18' }, parts, { row: previous[0], previous }).map((part) => [part.cardInvoice, part.cardInvoiceManual]), [['2026-12', true], ['2027-01', true], ['2027-02', true]])
  const out = placeOnCard(store, { cardId: '', issueDate: '2026-12-18' }, parts, { row: previous[0], previous })
  assert.deepEqual(out.map((part) => [part.cardId, part.dueDate]), parts.map((part) => [undefined, part.dueDate]))
  assert.deepEqual(placeOnCard(store, { issueDate: '2026-12-18' }, parts), parts, 'an account without a card has nothing of it')
})

test('the limit is taken by the whole installment purchase and by the month of a subscription', () => {
  const card = { id: 'c1', ...nubank }, row = (cardInvoice, extra = {}) => ({ cardId: 'c1', cardInvoice, valueCents: 1000, kind: 'normal', ...extra })
  const rows = [row('2027-01'), row('2027-02', { kind: 'installment' }), row('2027-08', { kind: 'installment' }), row('2027-01', { kind: 'recurring' }), row('2027-02', { kind: 'recurring' }), row('2026-12', { payment: { finalCents: 1000 } }), { ...row('2027-01'), cardId: 'c2' }]
  assert.equal(usedLimit(card, rows, '2026-12-18'), 4000)
  const invoices = cardInvoices(card, rows, '2026-12-18')
  assert.deepEqual(invoices.map((item) => [item.month, item.state, item.totalCents, item.openCents]), [['2026-12', 'paid', 1000, 0], ['2027-01', 'open', 2000, 2000], ['2027-02', 'future', 2000, 2000], ['2027-08', 'future', 1000, 1000]])
  assert.equal(cardInvoices(card, rows, '2027-01-06')[1].state, 'closed')
  assert.equal(cardInvoices(card, rows, '2027-01-13')[1].state, 'overdue')
  assert.deepEqual(cardInvoices(card, [], '2026-12-18').map((item) => [item.month, item.state]), [['2027-01', 'open']], 'the invoice of the moment shows even empty')
})

test('cards are registered, changed, deactivated and only removed while nothing was posted on them', async (t) => {
  const { request, post, addCard, f } = await portal(t)
  for (const [fields, message] of [[{ name: ' ' }, /nome do cartão/], [{ last4: '12a4' }, /4 últimos dígitos/], [{ expiryMonth: 13 }, /mês de expiração/], [{ expiryYear: 31 }, /ano de expiração/], [{ closingDay: 0 }, /dia de fechamento/], [{ paymentDay: 32 }, /dia de pagamento/], [{ limit: '0' }, /limite/]]) {
    const answer = await request('/credit-cards', 'POST', { name: 'Visa', last4: '1234', expiryMonth: 8, expiryYear: 2031, closingDay: 5, paymentDay: 12, limit: '5000', ...fields })
    assert.equal(answer.status, 400); assert.match(answer.data.message, message)
  }
  const card = await addCard(), spare = await addCard({ name: 'Visa Reserva', last4: '9999' })
  assert.match((await request('/credit-cards', 'POST', { ...card, name: 'NUBANK GUSTAVO', limit: '10' })).data.message, /Já existe um cartão com este nome/)
  assert.equal((await request(`/credit-cards/${spare.id}`, 'DELETE')).data.cards.length, 1)
  const [row] = await post({ cardId: card.id })
  const month = invoiceFor(card, todayBahia())
  assert.deepEqual([row.cardInvoice, row.dueDate], [month, invoiceDueDate(card, month)])
  const refused = await request(`/credit-cards/${card.id}`, 'DELETE')
  assert.equal(refused.status, 409); assert.match(refused.data.message, /tem 1 lançamento e não pode ser removido/)
  // A new payment day moves the due date of the open purchases.
  const changed = (await request(`/credit-cards/${card.id}`, 'PUT', { ...card, limit: '8000', paymentDay: 15 })).data
  assert.equal(changed.cards[0].limitCents, 800000)
  assert.equal((await request(`/payables/${row.id}`)).data.item.dueDate, invoiceDueDate({ ...card, paymentDay: 15 }, month))
  await request(`/credit-cards/${card.id}/activation`, 'POST', { inactive: true })
  assert.match((await request('/payables', 'POST', { supplierId: 's1', classificationId: row.classificationId, issueDate: todayBahia(), value: '10', kind: 'normal', cardId: card.id })).data.message, /está desativado/)
  const history = (await request(`/credit-cards/${card.id}/history`)).data.items
  assert.deepEqual(history.map((item) => item.type), ['deactivated', 'edited', 'created'])
  assert.match(history[1].text, /Limite: R\$\s5\.000,00 → R\$\s8\.000,00 · Dia de pagamento: 12 → 15/)
  // Banks: required once registered, and the bank of a card cannot be removed.
  await f.mutateStore((store) => { store.banks = [{ id: 'b1', name: 'Sicoob', agency: '', account: '' }] })
  assert.match((await request('/credit-cards', 'POST', { name: 'Elo', last4: '5555', expiryMonth: 1, expiryYear: 2030, closingDay: 1, paymentDay: 8, limit: '10' })).data.message, /banco que paga a fatura/)
  await addCard({ name: 'Elo', last4: '5555', bankId: 'b1' })
  assert.equal((await request('/banks/b1', 'DELETE')).status, 409)
})

test('an account on a card stays in Contas a Pagar and is paid only with its invoice, in a lot', async (t) => {
  const { request, post, addCard } = await portal(t)
  const card = await addCard(), month = invoiceFor(card, todayBahia())
  const [fuel] = await post({ cardId: card.id, value: '250' }), [same] = await post({ cardId: card.id, value: '250', issueDate: shiftMonth(todayBahia(), 1), cardInvoice: month })
  assert.equal(same.cardInvoiceManual, true, 'the same supplier and value on another date is not a duplicate')
  const parts = await post({ cardId: card.id, supplierId: 's2', description: 'Furadeira', value: '300', kind: 'installment', count: 3 })
  assert.deepEqual(parts.map((row) => row.cardInvoice), [month, shiftInvoice(month, 1), shiftInvoice(month, 2)])
  const listed = (await request('/payables')).data.items.find((row) => row.id === fuel.id)
  assert.deepEqual(listed.card, { id: card.id, name: 'Nubank Gustavo', last4: '1234', inactive: false, invoice: month })
  // Never alone: not paid, not in parts, not in the batch.
  for (const [route, body] of [[`/payables/${fuel.id}/pay`, { date: todayBahia(), method: 'pix' }], [`/payables/${fuel.id}/partial`, { date: todayBahia(), method: 'pix', paid: '10' }], ['/payables/bulk', { action: 'pay', ids: [fuel.id], date: todayBahia(), method: 'pix' }], ['/payables/batch/items', { ids: [fuel.id] }]]) {
    const answer = await request(route, 'POST', body)
    assert.equal(answer.status, 409, route); assert.match(answer.data.message, /está no cartão Nubank Gustavo · final 1234: o pagamento é feito em Cartões/)
  }
  const before = (await request('/credit-cards')).data
  assert.deepEqual([before.cards[0].usedCents, before.cards[0].availableCents], [80000, 420000])
  assert.deepEqual(before.invoices.map((item) => [item.month, item.openCents]), [[month, 60000], [shiftInvoice(month, 1), 10000], [shiftInvoice(month, 2), 10000]])
  const pay = { date: todayBahia(), method: 'boleto', totalCents: 60000 }
  assert.match((await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', { ...pay, totalCents: 50000 })).data.message, /A fatura mudou e agora tem R\$\s600,00/)
  assert.match((await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', { ...pay, method: 'card' })).data.message, /forma de pagamento/)
  const paid = (await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', pay)).data
  assert.deepEqual([paid.lot, paid.count, paid.totalCents, paid.cards[0].usedCents], [{ id: 'LOT-000001', number: 1, name: `Fatura Nubank Gustavo ${month.split('-').reverse().join('/')}` }, 3, 60000, 20000])
  const invoice = paid.invoices.find((item) => item.month === month)
  assert.deepEqual([invoice.state, invoice.payments.map((item) => [item.lot.number, item.totalCents, item.method])], ['paid', [[1, 60000, 'boleto']]])
  const lot = (await request('/settlement-lots/LOT-000001')).data
  assert.deepEqual([lot.item.origin, lot.item.outCents, lot.payables.length], ['card', 60000, 3])
  assert.equal((await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', { date: todayBahia(), method: 'pix' })).status, 409)
  // A purchase posted later on the same invoice is paid apart, in another lot, and the first payment can be undone.
  await post({ cardId: card.id, value: '40', description: 'Lavagem' })
  assert.equal((await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', { date: todayBahia(), method: 'pix' })).data.lot.number, 2)
  assert.match((await request(`/credit-cards/${card.id}/invoices/${month}/reverse`, 'POST', { lotId: 'LOT-000001', reason: 'curto' })).data.message, /10 caracteres/)
  const undone = (await request(`/credit-cards/${card.id}/invoices/${month}/reverse`, 'POST', { lotId: 'LOT-000001', reason: 'Pagamento lançado na data errada' })).data
  assert.deepEqual([undone.count, undone.invoices.find((item) => item.month === month).openCents], [3, 60000])
  const history = (await request(`/payables/${fuel.id}`)).data
  assert.equal(history.item.lot, undefined)
  assert.deepEqual(history.history.slice(0, 3).map((item) => item.type), ['reversed', 'lot_removed', 'paid'])
})

test('a purchase moves to another invoice, the closing is corrected and the open purchases follow', async (t) => {
  const { request, post, addCard } = await portal(t), today = todayBahia()
  const card = await addCard(), month = invoiceFor(card, today), next = shiftInvoice(month, 1)
  const [one] = await post({ cardId: card.id }), parts = await post({ cardId: card.id, supplierId: 's2', value: '300', kind: 'installment', count: 3 })
  const invoiceOf = async (id) => (await request(`/payables/${id}`)).data.item.cardInvoice
  assert.equal((await request(`/credit-cards/${card.id}/move`, 'POST', { ids: [one.id], invoice: next })).data.moved, 1)
  assert.equal((await request(`/credit-cards/${card.id}/move`, 'POST', { ids: [parts[0].id], invoice: next, following: true })).data.moved, 3)
  assert.deepEqual(await Promise.all(parts.map((row) => invoiceOf(row.id))), [1, 2, 3].map((count) => shiftInvoice(month, count)))
  const event = (await request(`/payables/${one.id}`)).data.history[0]
  assert.match(event.details.text, /Compra movida: da fatura \d\d\/\d{4} para a \d\d\/\d{4}/)
  // Back to the automatic invoice in the form of the account.
  const item = (await request(`/payables/${one.id}`)).data.item
  await request(`/payables/${one.id}`, 'PUT', { ...item, value: '100', cardInvoice: '' })
  assert.equal(await invoiceOf(one.id), month)
  // The closing of an invoice: between its neighbours and never after the payment day.
  const closing = (target, date) => request(`/credit-cards/${card.id}/invoices/${target}/closing`, 'PUT', { date })
  assert.match((await closing(month, invoiceClosing(card, shiftInvoice(month, -1)))).data.message, /deve ser depois de/)
  assert.match((await closing(month, `${month}-13`)).data.message, /deve ser até/)
  // It closed before today: the purchase of today goes to the next one, but not the ones moved by hand.
  const [year, number] = month.split('-').map(Number), late = `${month}-11`
  assert.equal((await closing(month, late)).data.moved, 0)
  assert.equal((await request('/credit-cards')).data.invoices.find((invoice) => invoice.month === month).closing, late)
  assert.ok(year && number)
  const reset = (await closing(month, null)).data
  assert.deepEqual([reset.invoices.find((invoice) => invoice.month === month).closingAdjusted, reset.cards[0].closings], [false, {}])
  // The closing day of the card changes: the purchase issued today goes where the new day says.
  const day = Number(today.slice(8)), changed = { ...card, limit: '5000', closingDay: day, paymentDay: day === 31 ? 30 : day + 1 }
  await request(`/credit-cards/${card.id}`, 'PUT', changed)
  assert.equal(await invoiceOf(one.id), invoiceFor(changed, today))
  assert.equal(await invoiceOf(parts[0].id), next, 'moved by hand: it stays')
})

test('accounts already posted go on a card together and leave it, with a preview', async (t) => {
  const { request, post, addCard } = await portal(t)
  const card = await addCard({ limit: '350' }), month = invoiceFor(card, todayBahia())
  const [one] = await post({ dueDate: '2030-01-10' }), parts = await post({ supplierId: 's2', value: '300', kind: 'installment', count: 3, dueDate: '2030-01-10' }), [paid] = await post({ supplierId: 's2', value: '77' })
  await request(`/payables/${paid.id}/pay`, 'POST', { date: todayBahia(), method: 'pix' })
  const ids = [one.id, ...parts.map((row) => row.id), paid.id], body = { action: 'card', ids, cardId: card.id }
  const { preview } = (await request('/payables/bulk', 'POST', { ...body, preview: true })).data
  assert.deepEqual([preview.count, preview.blocked.map((item) => [item.id, item.reason])], [4, [[paid.id, 'Conta paga: somente contas em aberto entram em um cartão.']]])
  assert.match(preview.facts.join('\n'), /Cartão: Nubank Gustavo · final 1234\nFaturas: \d\d\/\d{4} \(2\).*\nFornecedor: .*\nO limite do cartão fica ultrapassado em R\$\s50,00/)
  assert.equal((await request('/payables/bulk', 'POST', { ...body, token: preview.token })).data.count, 4)
  const rows = (await request('/payables')).data.items
  assert.deepEqual(parts.map((part) => rows.find((row) => row.id === part.id).cardInvoice), [0, 1, 2].map((count) => shiftInvoice(month, count)))
  assert.match((await request(`/payables/${one.id}`)).data.history[0].details.text, /Cartão de crédito: Nubank Gustavo · final 1234, fatura/)
  // Editing the plan without touching the card keeps the invoices; the form without it takes the plan off the card.
  const plan = (await request(`/payables/${parts[1].id}`)).data, send = { ...plan.item, value: '300', count: 3, installments: plan.siblings.map((row) => ({ value: '100', dueDate: row.dueDate })) }
  assert.equal((await request(`/payables/${parts[1].id}`, 'PUT', { ...send, cardInvoice: '', description: 'Parafusadeira' })).status, 200)
  assert.deepEqual((await request(`/payables/${parts[1].id}`)).data.siblings.map((row) => [row.description, row.cardInvoice]), [0, 1, 2].map((count) => ['Parafusadeira', shiftInvoice(month, count)]))
  const off = { action: 'card', ids: [one.id, paid.id], cardId: '' }, second = (await request('/payables/bulk', 'POST', { ...off, preview: true })).data.preview
  await request('/payables/bulk', 'POST', { ...off, token: second.token })
  const left = (await request(`/payables/${one.id}`)).data.item
  assert.deepEqual([left.cardId, left.card, left.dueDate], [undefined, undefined, invoiceDueDate(card, month)], 'the due date stays')
  assert.equal((await request(`/payables/${parts[1].id}`, 'PUT', { ...send, cardId: '' })).status, 200)
  assert.deepEqual((await request(`/payables/${parts[1].id}`)).data.siblings.map((row) => row.cardId), [undefined, undefined, undefined])
})

test('one bank movement is matched with the whole invoice', async (t) => {
  const { f, token, request, post, addCard } = await portal(t)
  const card = await addCard(), month = invoiceFor(card, todayBahia())
  const [one] = await post({ cardId: card.id, value: '200' }), [two] = await post({ cardId: card.id, supplierId: 's2', value: '150' })
  await fetch(`${f.url}/api/bank-statements/import?name=sicoob.ofx`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: sicoobOfx() })
  const { transactions } = (await request('/bank-statements')).data, whole = transactions.find((row) => row.fitId === 'S5'), part = transactions.find((row) => row.fitId === 'S3')
  const hint = (await request(`/bank-statements/transactions/${whole.id}/candidates`)).data
  assert.deepEqual([hint.candidates.length, hint.invoices.map((item) => [item.card, item.month])], [0, [['Nubank Gustavo · final 1234', month]]])
  const open = await request(`/bank-statements/transactions/${part.id}/reconcile`, 'POST', { kind: 'payable', recordId: one.id })
  assert.equal(open.status, 409); assert.match(open.data.message, /pague a fatura em Cartões/)
  await request(`/credit-cards/${card.id}/invoices/${month}/pay`, 'POST', { date: todayBahia(), method: 'boleto' })
  assert.match((await request(`/bank-statements/transactions/${part.id}/reconcile`, 'POST', { kind: 'payable', recordId: one.id })).data.message, /concilie o lote da fatura/)
  const tied = await request(`/bank-statements/transactions/${whole.id}/reconcile`, 'POST', { kind: 'lot', recordId: 'LOT-000001' })
  assert.equal(tied.status, 200, tied.data.message)
  const reverse = await request(`/credit-cards/${card.id}/invoices/${month}/reverse`, 'POST', { lotId: 'LOT-000001', reason: 'Pagamento lançado errado' })
  assert.equal(reverse.status, 409); assert.match(reverse.data.message, /conciliado/)
  assert.equal((await request(`/payables/${two.id}`)).data.item.status, 'paid')
})

test('each invoice has one notice, by the settings of each person and never for administrative employees', async (t) => {
  const card = { id: 'c1', name: 'Visa', last4: '1111', closingDay: 5, paymentDay: 12, expiryMonth: 2, expiryYear: 2027, limitCents: 100000 }
  const row = (id, cardInvoice) => ({ id, cardId: 'c1', cardInvoice, dueDate: `${cardInvoice}-12`, valueCents: 5000, kind: 'normal' })
  const store = { creditCards: [card], payables: [row('PAG-1', '2027-01'), row('PAG-2', '2027-01'), row('PAG-3', '2027-02')] }
  const told = (today) => cardNotices(store, today).map((item) => [item.type, item.title])
  assert.deepEqual(told('2026-12-18'), [])
  assert.deepEqual(told('2027-01-04'), [['card-expiry', 'Cartão perto de expirar']])
  assert.deepEqual(told('2027-01-05'), [['card-expiry', 'Cartão perto de expirar'], ['card-closing', 'Fatura do cartão fecha hoje']])
  assert.deepEqual(told('2027-01-09').at(-1), ['card-due-soon', 'Fatura do cartão vence em 3 dias'])
  assert.deepEqual(told('2027-01-12').at(-1), ['card-due-today', 'Fatura do cartão vence hoje'])
  assert.deepEqual(told('2027-02-01'), [['card-expiry', 'Cartão expira neste mês']])
  assert.deepEqual(cardNotices({ ...store, creditCards: [{ ...card, inactive: true }], payables: [] }, '2027-01-12'), [])

  const { f, request } = await portal(t, { ...store, payables: store.payables.map((item) => ({ ...item, supplierId: 's1', supplierName: 'Posto Central', classificationId: 'c', classificationName: 'Outros', issueDate: '2026-12-10', payment: null, inactive: false, attachments: [] })) })
  const at = Date.parse('2027-01-12T07:29:00-03:00')
  assert.deepEqual(await f.cardNoticesSweep(at), [], 'before 07:30')
  await request('/account/notifications', 'PATCH', { cardExpiry: false })
  assert.equal((await f.cardNoticesSweep(at + 60000)).length, 1)
  assert.deepEqual(await f.cardNoticesSweep(at + 120000), [], 'once')
  const bell = (await request('/notifications')).data.items.filter((item) => item.type.startsWith('card-'))
  assert.deepEqual(bell.map((item) => [item.type, item.cardId, item.cardInvoice]), [['card-due-today', 'c1', '2027-01']])
  assert.match(bell[0].description, /Fatura 01\/2027 · Visa · final 1111 · R\$\s100,00/)
})

test('cards, invoices, lots and history come back from the tables, and an invoice paid twice at once is settled once', async (t) => {
  const { f, request, post, addCard } = await portal(t), { configureStore } = await import(pathToFileURL(path.join(f.directory, 'store.js')).href)
  // Everything again from the database, without the copy kept in memory.
  const reread = async (route) => { await configureStore(f.storePool); return (await request(route)).data }
  const today = todayBahia(), cardId = (await addCard()).id, month = invoiceFor(nubank, today), next = shiftInvoice(month, 1)
  await post({ cardId, value: '300', kind: 'installment', count: 3, installments: Array.from({ length: 3 }, () => ({ value: '100', dueDate: today })) })
  await post({ cardId, value: '59.90' })
  assert.equal((await request(`/credit-cards/${cardId}/invoices/${next}/closing`, 'PUT', { date: `${next}-07` })).status, 200)
  const route = `/credit-cards/${cardId}/invoices/${month}`, body = { date: today, method: 'boleto', totalCents: 15990 }
  const answers = await Promise.all([request(`${route}/pay`, 'POST', body), request(`${route}/pay`, 'POST', body)])
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409])

  const before = (await request('/credit-cards')).data, after = await reread('/credit-cards')
  assert.deepEqual(after, before)
  const paid = after.invoices.find((invoice) => invoice.month === month)
  assert.deepEqual([paid.state, paid.paidCents, paid.payments.length, paid.payments[0].count, paid.payments[0].lot.number], ['paid', 15990, 1, 2, 1])
  assert.deepEqual([after.cards[0].usedCents, after.invoices.find((invoice) => invoice.month === next).closingAdjusted], [20000, true])
  assert.deepEqual((await reread(`/credit-cards/${cardId}/history`)).items.map((item) => item.type), ['invoice_paid', 'closing_changed', 'created'])
  // The reversal empties the lot, and its number is not used again.
  assert.equal((await request(`${route}/reverse`, 'POST', { lotId: paid.payments[0].lot.id, reason: 'Pagamento na data errada' })).status, 200)
  assert.equal((await request(`${route}/pay`, 'POST', body)).data.lot.number, 2)
  assert.equal((await reread('/credit-cards')).invoices.find((invoice) => invoice.month === month).payments[0].lot.number, 2)
})

test('the purchases of an invoice: installments, search and filters', () => {
  const row = (id, extra) => ({ id, supplierName: 'Posto Central', description: 'Combustível', documentNumber: '', classificationId: 'fuel', classificationName: 'Combustível', issueDate: '2026-12-10', valueCents: 10000, kind: 'normal', paidOn: null, ...extra })
  const rows = [
    row('PAG-1'), row('PAG-2', { supplierName: 'POSTO CENTRAL', valueCents: 45050, paidOn: '2026-12-12' }),
    row('PAG-3', { supplierName: 'Aço Bahia', description: 'Parafusadeira', documentNumber: 'NF 881', classificationId: 'tools', classificationName: 'Ferramentas', kind: 'installment', installmentNumber: 1, installmentCount: 6, issueDate: '2026-11-20' }),
    row('PAG-4', { supplierName: 'Aço Bahia', description: 'Furadeira', classificationId: 'tools', classificationName: 'Ferramentas', kind: 'installment', installmentNumber: 1, installmentCount: 12 }),
    row('PAG-5', { supplierName: 'Software', description: 'Licença', classificationName: 'Assinaturas', classificationId: 'soft', kind: 'recurring' }),
  ]
  const ids = (list) => list.map((item) => item.id), found = (query) => ids(searchPurchases(rows, query)), kept = (filters) => ids(rows.filter((item) => matchesPurchase(item, { ...emptyPurchaseFilters(), ...filters })))
  assert.deepEqual(rows.map(installmentText), ['', '', '1 de 6', '1 de 12', 'Recorrente'])
  // "1 de 6" is one installment, in any of the ways it is typed, and never the "1" of another number.
  for (const query of ['1 de 6', '1/6', 'parcela 1 de 6', 'aco 1 de 6']) assert.deepEqual(found(query), ['PAG-3'], query)
  assert.deepEqual(found('central 1 de 6'), [])
  assert.deepEqual(found('20/11/2026'), ['PAG-3'], 'a date is not an installment')
  assert.deepEqual(found('posto 450,50'), ['PAG-2'])
  assert.deepEqual(found('nf 881'), ['PAG-3'])
  assert.deepEqual(found('  '), ids(rows))
  // The filters: the same supplier written in two ways is one choice.
  const choices = purchaseChoices(rows)
  assert.deepEqual(choices.suppliers.map((item) => item.label), ['AÇO BAHIA', 'POSTO CENTRAL', 'SOFTWARE'])
  assert.deepEqual(choices.kinds.map((item) => item.label), ['Normal', 'Parcelada', 'Recorrente'])
  assert.deepEqual(kept({ suppliers: ['posto central'] }), ['PAG-1', 'PAG-2'])
  assert.deepEqual(kept({ kinds: ['installment'], start: '2026-12-01' }), ['PAG-4'])
  assert.deepEqual(kept({ valueMin: '450,50', valueMax: '450,50' }), ['PAG-2'])
  assert.deepEqual(kept({ situation: 'paid' }), ['PAG-2'])
  assert.deepEqual(kept({ classifications: ['tools', 'soft'] }), ['PAG-3', 'PAG-4', 'PAG-5'])
  const filters = { ...emptyPurchaseFilters(), suppliers: ['aco bahia'], valueMin: '50', situation: 'open' }, chips = describePurchaseFilters(filters, choices)
  assert.deepEqual(chips.map((chip) => chip.text), ['Fornecedor: AÇO BAHIA', 'Valor: a partir de R$ 50,00', 'Situação: em aberto'])
  assert.deepEqual(chips.reduce((left, chip) => clearPurchaseFilter(left, chip.key), filters), emptyPurchaseFilters())
  assert.equal(purchaseFiltersProblem({ ...emptyPurchaseFilters(), start: '2026-12-02', end: '2026-12-01' }), 'Emissão: o início é depois do fim.')
  assert.ok(purchaseFiltersProblem({ ...emptyPurchaseFilters(), valueMin: '10', valueMax: '5' }))
})
