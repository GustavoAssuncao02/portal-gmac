import express from 'express'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { dataDirectory } from './dataDirectory.js'
import { readStore, mutateStore } from './offers.js'
import { receiveFile, sendStoredFile, uploadLimits } from './uploads.js'
import { readInvoices, invoicePdf } from './invoiceImport.js'
import { invoiceDuplicates, invoiceLabel, orderValue, postInvoiceAccount, receivableStatus, receivableSummaries, receivablesDeleteBlock, removeReceivables, replaceInvoiceAccount, replaceableInvoiceAccount, typedForOrder } from './receivables.js'
import { classificationList } from './accountPlan.js'
import { operationStates } from './reportData.js'
import { labelQuoteRequired, withdrawLabelApproval } from './labelQuoteRules.js'
import { recordOrderEvent } from './orderHistory.js'
import { cents, invoiceNumber } from './payableRules.js'
import { activeInvoices, billedPieces, billingDeferred, fullyBilled, isPartialInvoice, partialValueCents, piecesText, piecesToBill, readyPieces, returnsToBilling } from './partialBilling.js'
import { activeSessions } from './operationSessions.js'

// NF-e da OS (2026-11-28): the third kind of attachment of an OS, after "Anexos da OS" and "Anexos administrativos". It is
// the PDF of the invoice issued for the service, in one of the layouts Contas a Receber already reads (server/
// invoiceImport.js). It is imported only once every piece is done (operation completed); each note read is checked by the
// user and becomes the account receivable of the OS, with the PDF attached, and the OS is concluded (the browser then
// calls acknowledge-completion). A possible duplicate is the user's call: post anyway, only attach, or cancel. Like the
// administrative attachments, administrators and administrative employees use it and operators never see it.
const fail = (message, status = 400, extra) => { throw Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) }) }
const clean = (value, limit = 1000) => String(value ?? '').trim().slice(0, limit)
const digits = (value) => String(value ?? '').replace(/\D/g, '')
const filesDirectory = path.join(dataDirectory, 'files')
const accountFilesDirectory = path.join(dataDirectory, 'receivable-files')
const IMPORT_LIMIT = 50 * 1024 * 1024
export const invoiceNotCompleted = 'A OS não está concluída, não é possível importar a NF-e.'
const invoiceIsCancelled = 'Esta NF-e está cancelada. Reative a nota para gerar a conta a receber.'
export const invoiceNotRead = 'Não foi possível ler uma nota fiscal neste PDF. O portal lê a NFS-e de Feira de Santana (modelo antigo e novo), a DANFSe da NFS-e nacional e o DANFE da NF-e: confira se o arquivo é o PDF da nota emitida.'

// A PDF the portal cannot read (2026-11-30): it is still attached to the OS, without an account receivable, which can be
// generated later ("Gerar conta a receber" in Ver OS › NF-e, or by hand in Contas a Receber). Until then it shows by its
// file name.
export const invoiceTitle = (invoice) => invoice.number ? `${invoice.label} ${invoice.number}` : invoice.name || invoice.label || 'NF-e'
// Cancelled (2026-12-18), the note stays on the OS with who cancelled it and when; nothing of the billing counts it
// (server/partialBilling.js activeInvoices) until it is reactivated.
export const cancelInvoice = (invoice, by, at = new Date().toISOString()) => Object.assign(invoice, { cancelledAt: at, cancelledBy: by })

// "Faturado" (2026-12-04): how the accounts receivable of the NF-e of an OS are going. Without any account, '' (nothing to
// show); every one received, 'received'; some received (or partly), 'partial'; otherwise 'overdue' or 'open'.
export function receiptState(rows = []) {
  const live = rows.filter((row) => !row.inactive)
  if (!live.length) return ''
  const states = live.map((row) => receivableStatus(row))
  if (states.every((state) => state === 'received')) return 'received'
  if (states.includes('received') || live.some((row) => row.partialPaidCents)) return 'partial'
  return states.includes('overdue') ? 'overdue' : 'open'
}

const init = (store) => { store.orders ||= []; store.orderInvoiceUploads ||= [] }
function orderOf(store, code) {
  const order = (store.orders || []).find((item) => item.code === code)
  if (!order) fail('OS não encontrada.', 404)
  return order
}
// What the OS shows of each NF-e: the file and the accounts it generated that still exist.
const invoiceView = (store, invoice) => {
  const accounts = receivableSummaries(store, invoice.receivableIds || [])
  return { ...invoice, accounts, existing: receivableSummaries(store, invoice.existingReceivableIds || []), deleteBlock: accounts.length ? receivablesDeleteBlock(store, accounts.map((row) => row.id)) : null }
}

// "A NF-e 969 substitui a nota 57?" (2026-12-11): among the possible duplicates of a note, the open account of a note
// cancelled on this OS that is the same sale (server/receivables.js replaceableInvoiceAccount). The window offers "Substituir".
const ownedAccounts = (order) => new Set(activeInvoices(order).flatMap((invoice) => invoice.receivableIds || []))
// The account handed to the new note is not of the cancelled one anymore: reactivated, it has its account pending.
function leaveAccounts(order, ids) {
  for (const invoice of order.invoices || []) if (invoice.cancelledAt && invoice.receivableIds?.length) invoice.receivableIds = invoice.receivableIds.filter((id) => !ids.includes(id))
}
function replaceableOf(store, order, duplicates, note) {
  const owned = ownedAccounts(order)
  for (const match of duplicates) { const rows = replaceableInvoiceAccount(store, order, match.id, note, owned); if (rows) return rows }
  return null
}
const replaceView = (rows) => ({ id: rows[0].id, documentNumber: rows[0].documentNumber || '', valueCents: rows.reduce((total, row) => total + row.valueCents, 0), dueDate: rows[0].dueDate, installments: rows.length })
// `mode: 'replace'`: the account chosen in that window, checked again (it may have changed meanwhile).
function replacedAccount(store, order, note) {
  const rows = replaceableInvoiceAccount(store, order, String(note.replaceId || ''), note, ownedAccounts(order))
  if (!rows) fail('A conta a receber da nota anterior mudou e não pode mais ser usada para esta nota. Feche a janela e anexe a nota novamente.', 409)
  return rows
}
const replacedText = (rows) => rows[0].documentNumber ? `nota ${rows[0].documentNumber}` : 'nota anterior'
const decimalOf = (cents) => ((Number(cents) || 0) / 100).toFixed(2)

export default function createOrderInvoicesRouter({ pool, requireAdmin, accounts }) {
  const router = express.Router()
  // A prefix: it covers every route below (Express 4).
  router.use('/orders/:code/invoices', requireAdmin, async (request, _response, next) => {
    try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) }
  })
  const handle = (task) => async (request, response, next) => { try { await task(request, response) } catch (error) { next(error) } }
  // With the database, the state of the operation lives in order_operations, not in the saved order.
  async function operationOf(order) {
    if (pool) {
      const [row] = await operationStates([order], pool)
      if (row) return typeof row.data === 'string' ? JSON.parse(row.data) : row.data
    }
    return order.operation || null
  }
  // A change of the order that may also change the state of its operation: both are saved together, or none.
  // `change(store, order, operation)`: `operation` is null for an OS without a recorded operation.
  async function changeWithOperation(code, change) {
    if (!pool) return mutateStore((store) => { init(store); const order = orderOf(store, code); return change(store, order, order.operation || null) })
    const connection = await pool.getConnection()
    try {
      return await mutateStore(async (store) => {
        init(store)
        const order = orderOf(store, code)
        await connection.beginTransaction()
        const [rows] = await connection.execute('SELECT data FROM order_operations WHERE order_code = ? FOR UPDATE', [code])
        const saved = rows.length ? (typeof rows[0].data === 'string' ? rows[0].data : JSON.stringify(rows[0].data)) : null
        const operation = saved ? JSON.parse(saved) : null
        const result = await change(store, order, operation)
        const next = operation && JSON.stringify(operation)
        if (next && next !== saved) await connection.execute('UPDATE order_operations SET data = ? WHERE order_code = ?', [next, code])
        return result
      }, { commit: () => connection.commit(), rollback: () => connection.rollback() })
    } finally { connection.release() }
  }
  async function assertReady(order) {
    const operation = await operationOf(order)
    if (operation?.status !== 'completed') fail(invoiceNotCompleted, 409)
    if (order.labelQuote?.pending) fail(labelQuoteRequired, 409)
    return operation
  }
  // "Faturar peças prontas" (server/partialBilling.js): only while the OS is in progress and has ready pieces without a note.
  // An etiqueta has its value only in the quote at the end.
  async function assertPartial(order) {
    const operation = await operationOf(order)
    if (operation?.status === 'completed') fail('A OS já foi concluída: anexe a NF-e final.', 409)
    if (order.labelQuote) fail('A OS de etiqueta é faturada no fim, com o orçamento.', 409)
    const available = piecesToBill(order, operation)
    if (!available) fail('Esta OS não tem peças prontas sem nota.', 409)
    return { operation, available }
  }
  const clientsList = async () => { try { return (await accounts.clients()).map((row) => ({ id: String(row.id), name: row.name, document: digits(row.document) })) } catch { return [] } }

  router.get('/orders/:code/invoices', handle(async (request, response) => {
    const store = await readStore(); init(store)
    const order = orderOf(store, request.params.code)
    const operation = await operationOf(order)
    response.set('Cache-Control', 'no-store').json({
      order: { code: order.code, offerId: order.offerId, company: order.company, cnpj: digits(order.cnpj), service: order.service, labelNumber: order.labelNumber || '', ...orderValue(order), completed: operation?.status === 'completed', concluded: Boolean(operation?.completionAcknowledgedAt), labelQuotePending: Boolean(order.labelQuote?.pending), invoiceSkipped: order.invoiceSkipped || null, billingDeferred: billingDeferred(order, operation), quantity: Number(order.quantity) || 0, readyPieces: readyPieces(order, operation), billedPieces: billedPieces(order), partialValueCents: partialValueCents(order), labelQuote: Boolean(order.labelQuote), working: operation?.status === 'completed' ? [] : [...new Set(activeSessions(operation).map((session) => session.employeeName).filter(Boolean))] },
      invoices: (order.invoices || []).map((invoice) => invoiceView(store, invoice)),
      classifications: classificationList(store).filter((item) => !item.inactive && !item.groupInactive && item.nature !== 'expense'),
      clients: await clientsList(),
    })
  }))

  // Reads the PDF of the invoice(s). Nothing is posted here: the user checks what was read; the PDF of each note waits as an
  // upload of this OS. A PDF without any note the portal can read waits too, whole, as `unread` (2026-11-30): it can be
  // attached without an account receivable. A file that is not a PDF is refused.
  router.post('/orders/:code/invoices/read', handle(async (request, response) => {
    const before = await readStore(); init(before)
    const order = orderOf(before, request.params.code)
    // `partial=1`: the note of "Faturar peças prontas", read while the OS is in progress.
    if (request.query.partial === '1') await assertPartial(order)
    else await assertReady(order)
    const name = path.basename(clean(request.query.name, 200)) || 'nota.pdf', sourceId = randomUUID()
    const received = await receiveFile(request, filesDirectory, sourceId, { ...uploadLimits(), maxBytes: Math.min(uploadLimits().maxBytes, IMPORT_LIMIT) })
    if (!received) fail('Selecione o PDF da NF-e.')
    const files = []
    try {
      const bytes = await fs.readFile(path.join(filesDirectory, sourceId))
      if (bytes.subarray(0, 1024).indexOf('%PDF') < 0) fail('O arquivo não é um PDF. Selecione o PDF da NF-e.')
      let read = null
      try { read = await readInvoices(bytes) } catch { read = null }
      if (!read?.notes?.length) {
        const file = { id: sourceId, name, contentType: 'application/pdf', size: received.size }
        await mutateStore((store) => { init(store); store.orderInvoiceUploads.push({ ...file, orderCode: order.code, userId: request.actor.id, kind: 'unread', at: new Date().toISOString() }) })
        return response.json({ source: name, items: [], unread: [{ file: { id: file.id, name: file.name }, message: invoiceNotRead }], problems: [] })
      }
      const { notes, problems } = read
      const pageCount = notes.reduce((sum, note) => sum + note.pages.length, 0) + problems.length
      for (const note of notes) {
        const whole = note.pages.length === pageCount
        const file = { id: whole ? sourceId : randomUUID(), name: whole ? name : `${invoiceLabel[note.kind]} ${note.number || `pág. ${note.pages.join('-')}`}.pdf`.replace(/[\\/:*?"<>|]/g, '-'), contentType: 'application/pdf' }
        if (!whole) await fs.writeFile(path.join(filesDirectory, file.id), await invoicePdf(bytes, note.pages, pageCount))
        file.size = whole ? received.size : (await fs.stat(path.join(filesDirectory, file.id))).size
        files.push(file); note.file = { id: file.id, name: file.name }
      }
      if (!files.some((file) => file.id === sourceId)) await received.discard()
      const clients = await clientsList()
      const items = await mutateStore((store) => {
        init(store)
        store.orderInvoiceUploads.push(...files.map((file, index) => ({ ...file, orderCode: order.code, userId: request.actor.id, kind: notes[index].kind, at: new Date().toISOString() })))
        return notes.map((note) => {
          const duplicates = invoiceDuplicates(store, order.code, { documentNumber: note.documentNumber, customerName: note.customerName, customerDocument: note.customerDocument, valueCents: note.valueCents, dueDates: (note.installments || []).map((part) => part.dueDate) })
          // The card says it already when the note looks like the one that replaces a note taken out of this OS.
          const asTyped = { iss: decimalOf(note.issCents), installments: (note.installments || []).map((part) => ({ dueDate: part.dueDate, value: decimalOf(part.valueCents) })) }
          const replaceable = duplicates.length ? replaceableOf(store, order, duplicates, asTyped) : null
          return { ...note, label: invoiceLabel[note.kind], source: name, client: clients.find((client) => note.customerDocument && client.document === note.customerDocument) || null, duplicates, ...(replaceable ? { replaces: replaceView(replaceable) } : {}) }
        })
      })
      response.json({ source: name, items, problems })
    } catch (error) {
      await received.discard()
      for (const file of files) if (file.id !== sourceId) await fs.rm(path.join(filesDirectory, file.id), { force: true }).catch(() => {})
      throw error
    }
  }))

  // Notes read and not attached (window closed, note taken out of the list): only the user's own uploads of this OS.
  router.post('/orders/:code/invoices/discard', handle(async (request, response) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String) : []
    const removed = await mutateStore((store) => {
      init(store)
      const mine = store.orderInvoiceUploads.filter((file) => ids.includes(file.id) && file.orderCode === request.params.code && String(file.userId) === String(request.actor.id))
      store.orderInvoiceUploads = store.orderInvoiceUploads.filter((file) => !mine.includes(file))
      return mine.map((file) => file.id)
    })
    for (const id of removed) await fs.rm(path.join(filesDirectory, id), { force: true }).catch(() => {})
    response.json({ removed: removed.length })
  }))

  // Attaches the notes checked by the user. `mode` of each note: 'post' generates its account receivable (a possible
  // duplicate is refused with the accounts found until the user confirms it with `allowDuplicate`), 'attach' only keeps the
  // PDF on the OS. A PDF not read is always only attached. The OS is concluded by the browser right after
  // (acknowledge-completion).
  router.post('/orders/:code/invoices', handle(async (request, response) => {
    const notes = Array.isArray(request.body?.notes) ? request.body.notes.slice(0, 20) : []
    if (!notes.length) fail('Selecione o PDF da NF-e.')
    const before = await readStore(); init(before)
    // Faturamento parcial: one note with the pieces it bills, at most the ready pieces still without a note. The OS goes on.
    const partial = request.body?.partial && typeof request.body.partial === 'object' ? { pieces: Number(request.body.partial.pieces) } : null
    let operationNow = null
    if (partial) {
      if (notes.length !== 1) fail('No faturamento parcial, anexe uma nota por vez.')
      const { operation, available } = await assertPartial(orderOf(before, request.params.code))
      if (!Number.isInteger(partial.pieces) || partial.pieces < 1 || partial.pieces > available) fail(`Informe as peças desta nota: de 1 a ${available} (prontas e ainda sem nota).`)
      operationNow = operation
    } else await assertReady(orderOf(before, request.params.code))
    const clients = await clientsList()
    // The PDF goes to the OS and a copy to each account (they are removed apart).
    const copies = new Map()
    try {
      for (const note of notes) {
        const upload = before.orderInvoiceUploads.find((file) => file.id === String(note?.fileId) && file.orderCode === request.params.code && String(file.userId) === String(request.actor.id))
        if (!upload) fail('A NF-e lida não está mais disponível. Selecione o PDF novamente.', 409)
        if (note.mode !== 'attach' && upload.kind !== 'unread') {
          const id = randomUUID()
          await fs.mkdir(accountFilesDirectory, { recursive: true })
          await fs.copyFile(path.join(filesDirectory, upload.id), path.join(accountFilesDirectory, id))
          copies.set(upload.id, { id, name: upload.name, contentType: 'application/pdf', size: upload.size })
        }
      }
      const result = await mutateStore(async (store) => {
        init(store)
        const order = orderOf(store, request.params.code)
        const actorName = request.actor.name || request.adminName || 'Administrador'
        // Another note in parts may have been posted meanwhile: the pieces are checked again.
        if (partial && partial.pieces > piecesToBill(order, operationNow)) fail(`Esta OS tem ${piecesText(piecesToBill(order, operationNow))} prontas e ainda sem nota: confira as peças desta nota.`, 409)
        const partialFields = partial ? { partial: true, pieces: partial.pieces } : {}
        // A note with every piece of the OS is its whole NF-e (server/partialBilling.js), not a part.
        const partialText = !partial ? '' : isPartialInvoice({ partial: true, pieces: partial.pieces }, order) ? ` (faturamento parcial: ${piecesText(partial.pieces)} de ${Number(order.quantity) || 0})` : ` (todas as ${piecesText(partial.pieces)} da OS)`
        // Every possible duplicate is checked before anything is posted (two notes of the same OS would match each other).
        const prepared = notes.map((note) => {
          const upload = store.orderInvoiceUploads.find((file) => file.id === String(note.fileId) && file.orderCode === order.code && String(file.userId) === String(request.actor.id))
          if (!upload) fail('A NF-e lida não está mais disponível. Selecione o PDF novamente.', 409)
          if (upload.kind === 'unread') return { note: { ...note, mode: 'attach' }, upload, duplicates: [], valueCents: 0 }
          const client = clients.find((item) => item.id === String(note.clientId))
          const installments = Array.isArray(note.installments) ? note.installments : []
          let valueCents = 0
          try { valueCents = cents(note.value || '0') } catch { valueCents = 0 }
          const duplicates = invoiceDuplicates(store, order.code, { documentNumber: note.documentNumber, customerName: client?.name || '', customerDocument: client?.document || '', valueCents, dueDates: installments.map((part) => part.dueDate) })
          const replaced = note.mode === 'replace' ? replacedAccount(store, order, note) : null
          return { note, upload, duplicates, valueCents, replaced }
        })
        const pending = prepared.find(({ note, duplicates }) => !['attach', 'replace'].includes(note.mode) && duplicates.length && note.allowDuplicate !== true)
        if (pending) {
          const replaceable = replaceableOf(store, order, pending.duplicates, pending.note)
          fail(`Possível lançamento duplicado: a ${invoiceLabel[pending.upload.kind] || 'NF-e'} ${clean(pending.note.documentNumber, 40)} pode já estar em ${pending.duplicates.map((row) => row.id).join(', ')}.`, 409, { duplicate: true, fileId: pending.upload.id, matches: pending.duplicates, ...(replaceable ? { replace: replaceView(replaceable) } : {}) })
        }
        const added = []
        for (const { note, upload, duplicates, valueCents, replaced } of prepared) {
          const unread = upload.kind === 'unread'
          if (unread) {
            const invoice = { id: upload.id, name: upload.name, size: upload.size, contentType: 'application/pdf', kind: 'unread', unread: true, label: 'NF-e', number: '', valueCents: 0, uploadedAt: new Date().toISOString(), uploadedBy: actorName, receivableIds: [], existingReceivableIds: [], ...partialFields }
            order.invoices = [...(order.invoices || []), invoice]
            store.orderInvoiceUploads = store.orderInvoiceUploads.filter((file) => file.id !== upload.id)
            recordOrderEvent(order, 'invoice_added', actorName, `NF-e ${upload.name} anexada sem leitura (PDF não reconhecido)${partialText}, sem gerar conta a receber.`)
            added.push(invoice)
            continue
          }
          const kind = upload.kind === 'nfe' ? 'nfe' : 'nfse'
          const number = invoiceNumber(clean(note.documentNumber, 160)), previous = replaced ? replacedText(replaced) : ''
          const receivableIds = note.mode === 'attach' ? [] : replaced ? replaceInvoiceAccount(store, request.actor, replaced, note, copies.get(upload.id), { label: `${invoiceLabel[kind]} ${number}`, orderCode: order.code }) : await postInvoiceAccount(store, request.actor, accounts, order, { ...note, kind, duplicateOf: duplicates.map((row) => row.id) }, copies.get(upload.id))
          const invoice = { id: upload.id, name: upload.name, size: upload.size, contentType: 'application/pdf', kind, label: invoiceLabel[kind], number, valueCents, uploadedAt: new Date().toISOString(), uploadedBy: actorName, receivableIds, existingReceivableIds: note.mode === 'attach' ? duplicates.map((row) => row.id) : [], ...partialFields }
          if (replaced) leaveAccounts(order, receivableIds)
          order.invoices = [...(order.invoices || []), invoice]
          store.orderInvoiceUploads = store.orderInvoiceUploads.filter((file) => file.id !== upload.id)
          recordOrderEvent(order, 'invoice_added', actorName, `${invoice.label} ${invoice.number} anexada${partialText}${replaced ? ` no lugar da ${previous}: a conta a receber ${receivableIds.join(', ')} passou para esta nota` : receivableIds.length ? `: conta a receber ${receivableIds.join(', ')}` : invoice.existingReceivableIds.length ? `, sem gerar conta a receber (já lançada em ${invoice.existingReceivableIds.join(', ')})` : ', sem gerar conta a receber'}.`)
          added.push(invoice)
        }
        // With its NF-e, an OS concluded without one is not "Sem NF-e" anymore.
        delete order.invoiceSkipped
        order.updatedAt = new Date().toISOString()
        return { items: added.map((invoice) => invoiceView(store, invoice)), invoices: order.invoices.map((invoice) => invoiceView(store, invoice)) }
      })
      response.status(201).json(result)
    } catch (error) {
      for (const copy of copies.values()) await fs.rm(path.join(accountFilesDirectory, copy.id), { force: true }).catch(() => {})
      throw error
    }
  }))

  // "Gerar conta a receber" (2026-11-30): the account of an NF-e attached without one (a PDF not read, or one whose account
  // was deleted), typed by the user from the data of the OS, with the PDF attached and linked to the OS and to this NF-e,
  // as if it had been read. A possible duplicate is refused with the accounts found until the user confirms it with
  // `allowDuplicate`. It can also be typed by hand in Contas a Receber (then it is not linked to the OS).
  router.post('/orders/:code/invoices/:fileId/receivable', handle(async (request, response) => {
    const note = request.body?.note && typeof request.body.note === 'object' ? request.body.note : null
    if (!note) fail('Preencha os dados da conta a receber.')
    const before = await readStore(); init(before)
    const known = orderOf(before, request.params.code).invoices?.find((item) => item.id === request.params.fileId)
    if (!known) fail('NF-e não encontrada.', 404)
    if (known.cancelledAt) fail(invoiceIsCancelled, 409)
    // A note of the billing in parts has its account while the OS is still in progress.
    if (!known.partial) await assertReady(orderOf(before, request.params.code))
    const clients = await clientsList()
    // A copy of the PDF goes to the account (they are removed apart).
    const copy = { id: randomUUID(), name: known.name, contentType: 'application/pdf', size: known.size }
    await fs.mkdir(accountFilesDirectory, { recursive: true })
    await fs.copyFile(path.join(filesDirectory, known.id), path.join(accountFilesDirectory, copy.id))
    try {
      const result = await mutateStore(async (store) => {
        init(store)
        const order = orderOf(store, request.params.code)
        const invoice = order.invoices?.find((item) => item.id === request.params.fileId)
        if (!invoice) fail('NF-e não encontrada.', 404)
        if (invoice.cancelledAt) fail(invoiceIsCancelled, 409)
        const live = receivableSummaries(store, invoice.receivableIds || [])
        if (live.length) fail(`Esta NF-e já tem a conta a receber ${live.map((row) => row.id).join(', ')}.`, 409)
        const client = clients.find((item) => item.id === String(note.clientId))
        const installments = Array.isArray(note.installments) ? note.installments : []
        let valueCents = 0
        try { valueCents = cents(note.value || '0') } catch { valueCents = 0 }
        const duplicates = invoiceDuplicates(store, order.code, { documentNumber: note.documentNumber, customerName: client?.name || '', customerDocument: client?.document || '', valueCents, dueDates: installments.map((part) => part.dueDate) })
        const replaced = note.mode === 'replace' ? replacedAccount(store, order, note) : null
        if (!replaced && duplicates.length && note.allowDuplicate !== true) {
          const replaceable = replaceableOf(store, order, duplicates, note)
          fail(`Possível lançamento duplicado: a nota ${clean(note.documentNumber, 40)} pode já estar em ${duplicates.map((row) => row.id).join(', ')}.`, 409, { duplicate: true, fileId: invoice.id, matches: duplicates, ...(replaceable ? { replace: replaceView(replaceable) } : {}) })
        }
        const actorName = request.actor.name || request.adminName || 'Administrador'
        const kind = ['nfe', 'nfse'].includes(invoice.kind) ? invoice.kind : 'nfe'
        const number = invoice.number || invoiceNumber(clean(note.documentNumber, 160)), previous = replaced ? replacedText(replaced) : ''
        const receivableIds = replaced ? replaceInvoiceAccount(store, request.actor, replaced, note, copy, { label: `${invoiceLabel[kind]} ${number}`, orderCode: order.code }) : await postInvoiceAccount(store, request.actor, accounts, order, { ...note, kind, duplicateOf: duplicates.map((row) => row.id) }, copy)
        if (replaced) leaveAccounts(order, receivableIds)
        Object.assign(invoice, { receivableIds, existingReceivableIds: [], valueCents, number })
        recordOrderEvent(order, 'invoice_receivable', actorName, replaced ? `${invoiceTitle(invoice)}: a conta a receber ${receivableIds.join(', ')} da ${previous} passou para esta nota.` : `${invoiceTitle(invoice)}: conta a receber ${receivableIds.join(', ')} gerada.`)
        order.updatedAt = new Date().toISOString()
        return { items: receivableIds, invoices: order.invoices.map((item) => invoiceView(store, item)) }
      })
      response.status(201).json(result)
    } catch (error) {
      await fs.rm(path.join(accountFilesDirectory, copy.id), { force: true }).catch(() => {})
      throw error
    }
  }))

  router.get('/orders/:code/invoices/:fileId', handle(async (request, response) => {
    const store = await readStore()
    const file = orderOf(store, request.params.code).invoices?.find((item) => item.id === request.params.fileId)
    if (!file) fail('NF-e não encontrada.', 404)
    response.setHeader('Content-Type', 'application/pdf')
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
    await sendStoredFile(response, path.join(filesDirectory, file.id))
  }))

  // "Cancelar" (2026-12-18, until then a × that removed the note): the note is not valid anymore, but stays on the OS,
  // marked as cancelled, and its PDF can always be downloaded. `receivables: true` also deletes the accounts it generated
  // (one with a receipt or reconciled stays, as everywhere in Contas a Receber). An OS already in "Faturado" that is left
  // without a valid note goes back to "Não faturado", to receive the new one.
  router.post('/orders/:code/invoices/:fileId/cancel', handle(async (request, response) => {
    const removeAccounts = request.body?.receivables === true
    response.json(await changeWithOperation(request.params.code, (store, order, operation) => {
      const invoice = order.invoices?.find((item) => item.id === request.params.fileId)
      if (!invoice) fail('NF-e não encontrada.', 404)
      if (invoice.cancelledAt) fail('Esta NF-e já está cancelada.', 409)
      const actorName = request.actor.name || request.adminName || 'Administrador'
      const deleted = removeAccounts && invoice.receivableIds?.length ? removeReceivables(store, request.actor, invoice.receivableIds, `Excluída com o cancelamento da ${invoiceTitle(invoice)} da ${order.code}`) : []
      if (removeAccounts) invoice.receivableIds = []
      const kept = receivableSummaries(store, invoice.receivableIds || []).map((row) => row.id)
      const returned = operation?.status === 'completed' && Boolean(operation.completionAcknowledgedAt) && returnsToBilling(order, invoice.id)
      if (returned) operation.completionAcknowledgedAt = null
      // An etiqueta whose quote was already sent and billed only waits for the new note.
      if (returned) withdrawLabelApproval(order)
      // The observation of before the billing ("Concluir OS sem faturar") was about another moment.
      if (returned) delete order.billingDeferred
      cancelInvoice(invoice, actorName)
      recordOrderEvent(order, 'invoice_cancelled', actorName, `${invoiceTitle(invoice)} cancelada; ${deleted.length ? `conta a receber apagada: ${deleted.join(', ')}` : kept.length ? `conta a receber mantida: ${kept.join(', ')}` : 'sem conta a receber gerada por ela'}.${returned ? ' A OS voltou para “Não faturado”.' : ''}`)
      order.updatedAt = invoice.cancelledAt
      return { deleted, returned, invoices: order.invoices.map((item) => invoiceView(store, item)) }
    }))
  }))
  // "Reativar": the note counts again, with the account kept in the cancellation; without one, it shows "Conta a receber
  // pendente" and "Gerar conta a receber". The pieces of a note of the billing in parts may have been billed meanwhile.
  // When the note completes the billing again, the OS finished goes back to "Faturado".
  router.post('/orders/:code/invoices/:fileId/reactivate', handle(async (request, response) => {
    response.json(await changeWithOperation(request.params.code, (store, order, operation) => {
      const invoice = order.invoices?.find((item) => item.id === request.params.fileId)
      if (!invoice) fail('NF-e não encontrada.', 404)
      if (!invoice.cancelledAt) fail('Esta NF-e não está cancelada.', 409)
      const pieces = invoice.partial ? Number(invoice.pieces) || 0 : 0, quantity = Number(order.quantity) || 0
      if (pieces && quantity && billedPieces(order) + pieces > quantity) fail(`Não é possível reativar: ${pieces === 1 ? 'a peça desta nota já foi faturada' : `as ${pieces} peças desta nota já foram faturadas`} em outra nota da OS.`, 409)
      const actorName = request.actor.name || request.adminName || 'Administrador'
      const billedBefore = fullyBilled(order)
      delete invoice.cancelledAt
      delete invoice.cancelledBy
      const concluded = operation?.status === 'completed' && !operation.completionAcknowledgedAt && !order.labelQuote?.pending && !billedBefore && fullyBilled(order)
      const at = new Date().toISOString()
      if (concluded) operation.completionAcknowledgedAt = at
      // With a valid note again, an OS concluded without one is not "Sem NF-e" anymore.
      delete order.invoiceSkipped
      const accounts = receivableSummaries(store, invoice.receivableIds || []).map((row) => row.id)
      recordOrderEvent(order, 'invoice_reactivated', actorName, `${invoiceTitle(invoice)} reativada${accounts.length ? `, com a conta a receber ${accounts.join(', ')}` : ', sem conta a receber gerada por ela'}.${concluded ? ' A OS voltou para “Faturado”.' : ''}`)
      order.updatedAt = at
      return { concluded, invoices: order.invoices.map((item) => invoiceView(store, item)) }
    }))
  }))
  // The block "Faturado" of Serviços em andamento asks, for the OS it lists, how their accounts receivable are going.
  router.get('/invoiced-orders/receipts', requireAdmin, handle(async (request, response) => {
    const codes = new Set(String(request.query.codes || '').split(',').map((code) => code.trim()).filter(Boolean).slice(0, 300))
    const store = await readStore()
    const receivables = store.receivables || []
    const listed = (store.orders || []).filter((order) => codes.has(order.code))
    const idsOf = (invoice) => new Set([...(invoice.receivableIds || []), ...(invoice.existingReceivableIds || [])])
    const orders = Object.fromEntries(listed.map((order) => {
      const ids = new Set(activeInvoices(order).flatMap((invoice) => [...idsOf(invoice)]))
      // The accounts typed in Ver OS (server/orderReceivables.js) charge the OS too, with or without one of the note.
      return [order.code, receiptState(receivables.filter((row) => ids.has(row.id) || typedForOrder(row, order.code)))]
    }))
    // Billed in parts (server/partialBilling.js): the state of each note, in the order they were attached ("1ª nota recebida").
    const notes = Object.fromEntries(listed.filter((order) => activeInvoices(order).some((invoice) => isPartialInvoice(invoice, order))).map((order) => [order.code, activeInvoices(order).map((invoice) => { const ids = idsOf(invoice); return receiptState(receivables.filter((row) => ids.has(row.id))) })]))
    response.set('Cache-Control', 'no-store').json({ orders, ...(Object.keys(notes).length ? { notes } : {}) })
  }))

  // Nota de retorno (2026-12-04): the invoice that sends back what the client sent to be worked on, when there is one. It is
  // an attachment of its own beside the NF-e, kept with its number, which shows below the code of the OS on the office panels
  // like the quote and the etiqueta. It generates no account and does not depend on the production. Administrators and
  // administrative employees, like the NF-e; operators never see it.
  const returnBase = '/orders/:code/return-notes'
  router.use(returnBase, requireAdmin, async (request, _response, next) => {
    try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) }
  })
  // Only reads the number of the PDF, to fill in the form; nothing is kept. Another file (or a PDF not read) gives ''.
  router.post(`${returnBase}/read`, handle(async (request, response) => {
    orderOf(await readStore(), request.params.code)
    const id = randomUUID()
    const received = await receiveFile(request, filesDirectory, id)
    if (!received) fail('Selecione o arquivo da nota de retorno.')
    let number = ''
    try {
      const bytes = await fs.readFile(path.join(filesDirectory, id))
      if (bytes.subarray(0, 1024).indexOf('%PDF') >= 0) number = clean((await readInvoices(bytes)).notes[0]?.documentNumber, 60)
    } catch { number = '' } finally { await received.discard() }
    response.json({ number })
  }))
  router.post(returnBase, handle(async (request, response) => {
    const name = path.basename(clean(request.query.name, 180)), number = invoiceNumber(clean(request.query.number, 60))
    if (!name) fail('Selecione o arquivo da nota de retorno.')
    if (!number) fail('Informe o número da nota de retorno.')
    orderOf(await readStore(), request.params.code)
    const id = randomUUID()
    const received = await receiveFile(request, filesDirectory, id)
    if (!received) fail('Selecione o arquivo da nota de retorno.')
    const note = { id, name, size: received.size, contentType: clean(request.query.type, 100) || 'application/octet-stream', number, uploadedAt: new Date().toISOString(), uploadedBy: request.actor.name || request.adminName || 'Administrador' }
    await mutateStore((store) => {
      init(store)
      const order = orderOf(store, request.params.code)
      order.returnNotes = [...(order.returnNotes || []), note]
      recordOrderEvent(order, 'return_note_added', note.uploadedBy, `Nota de retorno ${number} anexada (${name}).`)
      order.updatedAt = note.uploadedAt
    }).catch(async (error) => { await received.discard(); throw error })
    response.status(201).json({ item: note })
  }))
  router.get(`${returnBase}/:fileId`, handle(async (request, response) => {
    const note = orderOf(await readStore(), request.params.code).returnNotes?.find((item) => item.id === request.params.fileId)
    if (!note) fail('Nota de retorno não encontrada.', 404)
    response.setHeader('Content-Type', note.contentType || 'application/octet-stream')
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(note.name)}`)
    await sendStoredFile(response, path.join(filesDirectory, note.id))
  }))
  router.delete(`${returnBase}/:fileId`, handle(async (request, response) => {
    await mutateStore((store) => {
      init(store)
      const order = orderOf(store, request.params.code)
      const note = order.returnNotes?.find((item) => item.id === request.params.fileId)
      if (!note) fail('Nota de retorno não encontrada.', 404)
      order.returnNotes = order.returnNotes.filter((item) => item !== note)
      recordOrderEvent(order, 'return_note_removed', request.actor.name || request.adminName || 'Administrador', `Nota de retorno ${note.number} removida (${note.name}).`)
      order.updatedAt = new Date().toISOString()
    })
    await fs.rm(path.join(filesDirectory, request.params.fileId), { force: true }).catch(() => {})
    response.json({ ok: true })
  }))
  return router
}
