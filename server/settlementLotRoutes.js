import express from 'express'
import { mutateStore, readStore } from './offers.js'
import { ensureLists } from './store.js'
import { byId } from './byId.js'
import { accountList } from './payableRules.js'
import { reconciledTransaction } from './bankStatements.js'
import { accountEvent, accountsOf, createLot, enterLot, leaveLot, lotMembers, lotSummary, settlementOf } from './settlementLots.js'
import { LOT_NAME_MAX, lotRef, lotTitle } from './settlementLotRules.js'

// Lotes (2026-12-18): what the user does with them in Tesouraria and in the details of an account. Only a settled account can
// be in a lot; one that is already in another lot moves after the confirmation (`move`), and a lot tied to a bank movement
// stays as it is until the link is undone in Conciliação bancária.
const fail = (message, status = 400, extra = null) => { throw Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) }) }
const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const init = (store) => ensureLists(store, ['settlementLots', 'payables', 'receivables', 'payableEvents', 'receivableEvents'])
const find = (store, id) => store.settlementLots.find((lot) => lot.id === id) || fail('Lote não encontrado.', 404)
const day = (value) => String(value || '').split('-').reverse().join('/')
const MAX_ITEMS = 500

const linkOf = (store, lotId) => { const row = reconciledTransaction(store, 'lot', lotId); return row ? { transactionId: row.id, bankDate: row.bankDate, amountCents: row.amountCents, memo: row.memo } : null }
function assertFree(store, lot, action) {
  const link = linkOf(store, lot.id)
  if (link) fail(`O ${lotTitle(lot)} está conciliado com a movimentação bancária de ${day(link.bankDate)}. Desfaça a conciliação antes de ${action}.`, 409)
}
// The movement of the cash book behind an account, as the lists of the lots show it.
const movement = (kind, row, { lots, suppliers }) => {
  const settlement = settlementOf(kind, row)
  return { kind, id: row.id, type: kind === 'payable' ? 'out' : 'in', name: kind === 'payable' ? suppliers.get(String(row.supplierId))?.name || row.supplierName : row.customerName, document: (kind === 'payable' ? suppliers.get(String(row.supplierId))?.document : row.customerDocument) || '', description: row.description || '', documentNumber: row.documentNumber || '', classificationName: row.classificationName || '', orderCode: row.orderCode || null, inactive: Boolean(row.inactive), date: settlement.date, cents: settlement.finalCents, method: settlement.method, bankName: settlement.bankName || '', lot: lotRef(lots.get(row.lotId)) }
}
const lookups = (store) => ({ lots: byId(store.settlementLots), suppliers: byId(store.suppliers, (item) => String(item.id)) })
const summaryOf = (store, lot, members = lotMembers(store)) => ({ ...lotSummary(lot, members.get(lot.id)), reconciliation: linkOf(store, lot.id) })
function details(store, id) {
  const lot = find(store, id), members = lotMembers(store), found = lookups(store), items = (members.get(lot.id) || []).map(({ kind, row }) => movement(kind, row, found))
  // Only what happened to the lot: the settlements themselves are in the history of each account.
  const history = [...store.payableEvents, ...store.receivableEvents].filter((event) => event.type.startsWith('lot_') && (event.details?.lotId === lot.id || event.details?.fromLotId === lot.id)).sort((a, b) => b.at.localeCompare(a.at))
  return { item: summaryOf(store, lot, members), payables: items.filter((item) => item.kind === 'payable'), receivables: items.filter((item) => item.kind === 'receivable'), history }
}
// The accounts asked by the screen, checked: they exist, are settled and appear once.
function rowsOf(store, items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) fail(`Selecione de 1 a ${MAX_ITEMS} lançamentos.`)
  const seen = new Set()
  return items.map((item) => {
    if (!['payable', 'receivable'].includes(item?.kind)) fail('Lançamento inválido.')
    if (seen.has(`${item.kind}:${item.id}`)) fail('Há lançamento repetido na seleção.')
    seen.add(`${item.kind}:${item.id}`)
    const row = accountsOf(store, item.kind).find((entry) => entry.id === item.id)
    if (!row) fail(`Lançamento ${clean(item.id, 40)} não encontrado.`, 404)
    if (!settlementOf(item.kind, row)) fail(`${row.id} está em aberto: só entram em lote lançamentos já pagos ou recebidos.`, 409)
    return { kind: item.kind, row }
  })
}
function place(store, actor, lot, rows, move) {
  const entering = rows.filter(({ row }) => !lot || row.lotId !== lot.id)
  const moving = entering.filter(({ row }) => row.lotId).map((item) => ({ ...item, from: store.settlementLots.find((entry) => entry.id === item.row.lotId) })).filter((item) => item.from)
  for (const from of new Set(moving.map((item) => item.from))) assertFree(store, from, 'mover os lançamentos dele')
  if (moving.length && !move) fail(`${accountList(moving.map(({ row }) => row.id))} já ${moving.length === 1 ? 'está' : 'estão'} em outro lote.`, 409, { code: 'LOT_MOVE', moves: moving.map(({ kind, row, from }) => ({ kind, id: row.id, name: kind === 'payable' ? row.supplierName : row.customerName, lot: lotRef(from) })) })
  return entering
}

export default function createSettlementLotsRouter(accounts, requireAdmin) {
  const router = express.Router()
  router.use('/settlement-lots', requireAdmin, async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (fn) => async (request, response, next) => { try { await fn(request, response) } catch (error) { next(error) } }
  const change = (request, fn) => mutateStore((store) => { init(store); return fn(store, request.actor) })
  router.get('/settlement-lots', handle(async (_request, response) => {
    const store = await readStore(); init(store)
    const members = lotMembers(store)
    response.set('Cache-Control', 'no-store').json({ items: store.settlementLots.map((lot) => summaryOf(store, lot, members)).reverse(), nextNumber: (store.settlementLotSequence || 0) + 1 })
  }))
  // Every settled account, with the lot it is in: what can be chosen for a lot.
  router.get('/settlement-lots/movements', handle(async (_request, response) => {
    const store = await readStore(); init(store)
    const found = lookups(store)
    const items = ['payable', 'receivable'].flatMap((kind) => accountsOf(store, kind).filter((row) => settlementOf(kind, row)).map((row) => movement(kind, row, found)))
    response.set('Cache-Control', 'no-store').json({ items: items.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)) })
  }))
  router.get('/settlement-lots/:id', handle(async (request, response) => { const store = await readStore(); init(store); response.set('Cache-Control', 'no-store').json(details(store, request.params.id)) }))
  router.post('/settlement-lots', handle(async (request, response) => {
    const result = await change(request, (store, actor) => {
      const rows = rowsOf(store, request.body.items), entering = place(store, actor, null, rows, request.body.move === true)
      const lot = createLot(store, actor, { name: clean(request.body.name, LOT_NAME_MAX), origin: 'manual', kind: rows[0].kind, text: `criado com ${rows.length} ${rows.length === 1 ? 'lançamento' : 'lançamentos'}` })
      for (const { kind, row } of entering) enterLot(store, actor, kind, row, lot)
      return details(store, lot.id)
    })
    response.status(201).json(result)
  }))
  router.put('/settlement-lots/:id', handle(async (request, response) => {
    response.json(await change(request, (store, actor) => {
      const lot = find(store, request.params.id), name = clean(request.body.name, LOT_NAME_MAX), before = lot.name || ''
      if (name !== before) { lot.name = name; accountEvent(store, actor, 'payable', 'lot_renamed', null, { lotId: lot.id, lotNumber: lot.number, text: `Lote ${lot.number}: ${before || 'sem nome'} → ${name || 'sem nome'}` }) }
      return details(store, lot.id)
    }))
  }))
  router.post('/settlement-lots/:id/items', handle(async (request, response) => {
    response.json(await change(request, (store, actor) => {
      const lot = find(store, request.params.id)
      assertFree(store, lot, 'adicionar lançamentos')
      for (const { kind, row } of place(store, actor, lot, rowsOf(store, request.body.items), request.body.move === true)) enterLot(store, actor, kind, row, lot)
      return details(store, lot.id)
    }))
  }))
  router.post('/settlement-lots/:id/remove', handle(async (request, response) => {
    response.json(await change(request, (store, actor) => {
      const lot = find(store, request.params.id), rows = rowsOf(store, request.body.items)
      assertFree(store, lot, 'remover lançamentos')
      const other = rows.find(({ row }) => row.lotId !== lot.id)
      if (other) fail(`${other.row.id} não está no ${lotTitle(lot)}.`, 409)
      for (const { kind, row } of rows) leaveLot(store, actor, kind, row, 'removido pelo usuário')
      return details(store, lot.id)
    }))
  }))
  // The accounts stay settled, without a lot; the number is not used again.
  router.delete('/settlement-lots/:id', handle(async (request, response) => {
    response.json(await change(request, (store, actor) => {
      const lot = find(store, request.params.id)
      assertFree(store, lot, 'excluir o lote')
      const members = lotMembers(store).get(lot.id) || []
      for (const { kind, row } of members) leaveLot(store, actor, kind, row, 'o lote foi excluído')
      store.settlementLots = store.settlementLots.filter((item) => item !== lot)
      accountEvent(store, actor, 'payable', 'lot_deleted', null, { lotId: lot.id, lotNumber: lot.number, text: `${lotTitle(lot)} · ${members.length} ${members.length === 1 ? 'lançamento ficou' : 'lançamentos ficaram'} sem lote` })
      return { ok: true, number: lot.number, count: members.length }
    }))
  }))
  return router
}
