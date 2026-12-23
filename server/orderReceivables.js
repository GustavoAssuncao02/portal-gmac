import express from 'express'
import { readStore, mutateStore } from './offers.js'
import { classificationList } from './accountPlan.js'
import { recordOrderEvent } from './orderHistory.js'
import { actorOf } from './registryHistory.js'
import { isClientDocument } from './clientDocument.js'
import { activeInvoices } from './partialBilling.js'
import { invoiceNumber } from './payableRules.js'
import { normalizeText } from './ofx.js'
import { ensureClient, registeredClient } from './offerClients.js'
import { orderAccounts, orderValue, postOrderAccount, receiveAccountFile, removeOrderAccount } from './receivables.js'

// "Lançar conta a receber" (2026-12-23): in Ver OS › NF-e, beside "Importar NF-e". The client may pay part of the OS in
// advance and the rest in installments, so the accounts do not always follow the note: they are typed here, linked to the
// OS, at any moment of it, and stay listed below the notes. Administrative employees use it like the NF-e: they still do not
// reach Gestão Financeira (server/accounts.js restrictStaffFinance), and nothing here edits nor settles an account. What an
// employee posted by mistake he can delete himself, while nothing of it was received.
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const digits = (value) => String(value ?? '').replace(/\D/g, '')
const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const base = '/orders/:code/receivables'
// The client of an OS from before every client was registered with the offer (2026-12-23): it comes chosen in the window like
// any other and is registered when the account is saved.
const ORDER_CLIENT = 'order-client'

function orderOf(store, code) {
  const order = (store.orders || []).find((item) => item.code === code)
  if (!order) fail('OS não encontrada.', 404)
  return order
}
// An etiqueta still without its quote has no value yet.
const accountsView = (store, order, actor) => ({ ...orderAccounts(store, order, actor), valueCents: order.labelQuote?.pending ? 0 : orderValue(order).valueCents })

// What the OS already tells about the account; the date and the classification are the user's.
function draftOf(order, client, { valueCents, postedCents }) {
  const document = digits(order.cnpj), notes = activeInvoices(order).filter((invoice) => invoice.number)
  const missing = Math.max(0, valueCents - postedCents)
  return {
    clientId: client?.id || '', customerName: client?.name || order.company || '', customerDocument: client?.document || (isClientDocument(document) ? document : ''),
    description: [order.code, order.service].filter(Boolean).join(' · '),
    documentNumber: notes.length === 1 ? invoiceNumber(notes[0].number) : '',
    value: missing ? (missing / 100).toFixed(2) : '',
  }
}

export default function createOrderReceivablesRouter({ requireAdmin, accounts }) {
  const router = express.Router()
  router.use(base, requireAdmin, async (request, _response, next) => {
    try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) }
  })
  const handle = (task) => async (request, response, next) => { try { await task(request, response) } catch (error) { next(error) } }

  router.get(base, handle(async (request, response) => {
    const store = await readStore()
    response.set('Cache-Control', 'no-store').json(accountsView(store, orderOf(store, request.params.code), request.actor))
  }))

  // What the window "Nova conta a receber" needs, already filled in with the data of the OS.
  router.get(`${base}/new`, handle(async (request, response) => {
    const store = await readStore(), order = orderOf(store, request.params.code)
    let clients = []
    try { clients = (await accounts.clients()).map((row) => ({ id: String(row.id), name: row.name, document: digits(row.document), city: row.city || '' })) } catch { /* The payer can still be typed. */ }
    const document = digits(order.cnpj), name = normalizeText(order.company)
    let client = registeredClient(clients, document) || (!document && name && clients.find((row) => normalizeText(row.name) === name)) || null
    if (!client && name && isClientDocument(document)) clients.push(client = { id: ORDER_CLIENT, name: order.company, document, city: '' })
    const { valueCents, postedCents } = accountsView(store, order, request.actor)
    response.set('Cache-Control', 'no-store').json({
      valueCents, postedCents, clients, draft: draftOf(order, client, { valueCents, postedCents }), noteKind: activeInvoices(order).at(-1)?.kind || '',
      classifications: classificationList(store).filter((item) => !item.inactive && !item.groupInactive && item.nature !== 'expense'),
    })
  }))

  router.post(`${base}/uploads`, handle(async (request, response) => {
    orderOf(await readStore(), request.params.code)
    response.status(201).json({ item: await receiveAccountFile(request, request.actor) })
  }))

  router.post(base, handle(async (request, response) => {
    const body = request.body && typeof request.body === 'object' ? { ...request.body } : {}
    if (body.clientId === ORDER_CLIENT) {
      const order = orderOf(await readStore(), request.params.code), { client } = await ensureClient(accounts, order, actorOf(request), `Cadastrado automaticamente pela ${order.code}.`)
      body.clientId = client ? String(client.id) : ''
    }
    const result = await mutateStore(async (store) => {
      const order = orderOf(store, request.params.code)
      const rows = await postOrderAccount(store, request.actor, accounts, order, body)
      const total = rows.reduce((sum, row) => sum + row.valueCents, 0)
      recordOrderEvent(order, 'receivable_added', request.actor.name || request.adminName, `Conta a receber ${rows.map((row) => row.id).join(', ')} lançada: ${money(total)}${rows.length > 1 ? ` em ${rows.length} parcelas` : ''}, para ${rows[0].customerName}.`)
      order.updatedAt = new Date().toISOString()
      return { item: { id: rows[0].id }, ids: rows.map((row) => row.id), ...accountsView(store, order, request.actor) }
    })
    response.status(201).json(result)
  }))

  router.delete(`${base}/:id`, handle(async (request, response) => {
    response.json(await mutateStore((store) => {
      const order = orderOf(store, request.params.code), rows = removeOrderAccount(store, request.actor, order, request.params.id)
      const total = rows.reduce((sum, row) => sum + row.valueCents, 0)
      recordOrderEvent(order, 'receivable_removed', request.actor.name || request.adminName, `Conta a receber ${rows.map((row) => row.id).join(', ')} excluída: ${money(total)}, de ${rows[0].customerName}.`)
      order.updatedAt = new Date().toISOString()
      return accountsView(store, order, request.actor)
    }))
  }))
  return router
}
