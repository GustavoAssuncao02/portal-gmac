import express from 'express'
import { randomUUID } from 'node:crypto'
import { receiveFile, sendStoredFile } from './uploads.js'
import path from 'node:path'
import { dataDirectory } from './dataDirectory.js'
import { readStore, mutateStore } from './offers.js'
import { exportPdf, exportWorkbook } from './reports.js'
import { planNumbering, planNumbers, currentNumbering, cents, validDate, todayBahia, payableStatus, daysUntil, makeInstallments, shiftMonth, filterPayables, payableReads, settlementMethods, treasuryEntry, classificationParts, splitInstallments, duplicateError, duplicateAccepted, MAX_SERIES, scaleSplit, splitPartial, applyDivision, mergeDivision, payableKindLabels } from './payableRules.js'
import { notificationSettings } from './accounts.js'
import { assertNotReconciled, reconciledRecords, reconciledTransaction } from './bankStatements.js'
import { orderValue } from './receivables.js'
import { settlementBank, bankNames } from './banks.js'
import { financeFilterNotes } from './financeFilterRules.js'
import { accountAuthors } from './recordAuthors.js'
import { classificationList, entryClassification } from './accountPlan.js'
import { sortedByName } from './byName.js'
import { byId, once } from './byId.js'
import { derive, ensureLists, peek } from './store.js'
import { materialCostDeltaCents } from './separationRules.js'
import { operationStates } from './reportData.js'
import { cfopCode, cfopList, ensureCfops } from './cfops.js'
import { bulkActions, bulkIds, planBulk, previewOf, assertSamePreview, countsLine, dateRangeLine } from './bulkAccounts.js'
import { leaveLot, settleInLot } from './settlementLots.js'
import { lotRef } from './settlementLotRules.js'
import { cardDueDate, cardFieldsFor, cardOptions, cardPaymentBlock, cardRef, cardText, placeOnCard, usableCard } from './cardAccounts.js'
import { cardLabel, invoiceLabel } from './cardRules.js'

const directory = path.join(dataDirectory, 'payable-files')
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
// The rules of payableRules.js throw plain errors: here they are answers to the user (400).
const checked = (task) => { try { return task() } catch (error) { fail(error.message) } }
// The numbering asked in an edit; without the fields (older screens) the plan keeps the one it has.
const numberingAsked = (body, launched, group) => body && Object.hasOwn(body, 'installmentStart') ? checked(() => planNumbering(body, launched)) : currentNumbering(group)
const clean = (value, limit = 1000) => String(value ?? '').trim().slice(0, limit)
const money = (value) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const statusLabel = { pending: 'Pendente', overdue: 'Vencido', paid: 'Pago' }
const paymentLabel = settlementMethods
const billMethods = ['pix', 'boleto', 'card']
const init = (store) => ensureLists(store, ['payables', 'payableEvents', 'classifications', 'payableNotifications'])
function event(store, actor, type, accountId, details = {}) {
  store.payableEvents.push({ id: randomUUID(), at: new Date().toISOString(), type, accountId, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', ...details })
}
// For Cartões (server/creditCards.js).
export { event as payableEvent, payment as paymentFields }
function find(store, id) { const row = store.payables.find((item) => item.id === id); if (!row) fail('Conta não encontrada.', 404); return row }
function editable(row) { if (row.payment || row.inactive) fail('Estorne a baixa antes de editar esta conta.', 409) }
// An account on a credit card is paid with its invoice (Cartões › Pagar fatura).
function payableAlone(store, row) { const block = cardPaymentBlock(store, row); if (block) fail(block, 409) }
// A Tesouraria entry stays paid while its files are changed.
function attachable(row) { if (!treasuryEntry(row)) editable(row) }
// Tesouraria posts money that already left: a single account, issued, due and paid on the same date.
const treasuryBody = (body) => ({ ...body, kind: 'normal', issueDate: body.date, dueDate: body.date, count: 1, installments: undefined, ahead: 0, previousId: undefined })
export function claimFiles(store, ids, actor) {
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) fail('Anexos inválidos.')
  const files = ids.map((id) => { const file = (store.payableUploads || []).find((f) => f.id === id && String(f.userId) === String(actor.id)); if (!file) fail('Anexo inválido ou já utilizado.'); const { userId, ...safe } = file; return safe })
  store.payableUploads = (store.payableUploads || []).filter((f) => !ids.includes(f.id))
  return files
}
// Another account with the same supplier, value and due date is a possible duplicate: the form warns and names it, and
// the user may still post it after confirming (`allowDuplicate`, TCK-0007), since equal bills do happen. An edit that
// keeps supplier, value and due date does not warn again about a match already accepted. Tesouraria entries are not
// checked: two equal purchases on the same day are legitimate. Returns, for each proposed account, the ids of the
// matches the user accepted.
// Every purchase of an invoice has the same due date, so on a credit card the date of issue also counts.
const duplicateKey = (row) => JSON.stringify([String(row.supplierId), row.valueCents, row.dueDate, ...(row.cardId ? [row.cardId, row.issueDate] : [])])
function duplicates(store, proposed, ignored = [], allowed = false) {
  const kept = new Set(store.payables.filter((item) => ignored.includes(item.id)).map(duplicateKey))
  const others = store.payables.filter((item) => !ignored.includes(item.id) && !item.treasury)
  const seen = new Set()
  let repeated = false
  const found = proposed.map((row) => {
    const key = duplicateKey(row)
    if (seen.has(key)) repeated = true
    seen.add(key)
    return kept.has(key) ? [] : others.filter((item) => duplicateKey(item) === key)
  })
  const matches = [...new Set(found.flat())]
  if (allowed || !matches.length && !repeated) return found.map((rows) => rows.map((item) => item.id))
  throw duplicateError(matches, duplicateFields, (item) => ({ id: item.id, name: item.supplierName, description: item.description || '', documentNumber: item.documentNumber || '', valueCents: item.valueCents, dueDate: item.dueDate, status: item.inactive ? 'inactive' : payableStatus(item) }))
}
const duplicateFields = 'fornecedor, valor e vencimento'
// The history of an account saved over a possible duplicate says so.
const acceptedDetails = (ids, details = {}) => {
  const text = [details.text, duplicateAccepted(ids, duplicateFields)].filter(Boolean).join(' · ')
  return text ? { ...details, text } : details
}
const editDetails = (ids, text) => { const details = acceptedDetails(ids, text ? { text } : {}); return Object.keys(details).length ? { details } : {} }
function fields(store, body, current) {
  const supplier = (store.suppliers || []).find((item) => String(item.id) === String(body.supplierId))
  if (!supplier) fail('Selecione um fornecedor cadastrado.')
  // Money out takes expense classifications (or one outside the result). A classification already in the account stays
  // accepted even if it was deactivated later.
  const kept = current ? classificationParts(current).map((part) => part.classificationId) : []
  const usable = (id) => entryClassification(store, id, 'payable', kept)
  const classification = usable(body.classificationSplit?.length > 1 ? body.classificationSplit[0]?.classificationId : body.classificationId)
  if (!classification) fail('Selecione uma classificação ativa de despesa.')
  if (!validDate(body.issueDate) || !validDate(body.dueDate)) fail('Informe emissão e vencimento válidos.')
  if (!['normal', 'installment', 'recurring'].includes(body.kind)) fail('Tipo de conta inválido.')
  if (body.kind === 'recurring' && !['monthly', 'yearly'].includes(body.recurrence)) fail('Selecione recorrência mensal ou anual.')
  let valueCents
  try { valueCents = cents(body.value) } catch (error) { fail(error.message) }
  if (!valueCents) fail('O valor deve ser maior que zero.')
  let classificationSplit = null
  if (body.classificationSplit != null && !Array.isArray(body.classificationSplit)) fail('Divisão entre classificações inválida.')
  if (body.classificationSplit?.length > 1) {
    if (body.classificationSplit.length > 20) fail('Divida a conta em até 20 classificações.')
    classificationSplit = body.classificationSplit.map((part) => {
      const item = usable(part?.classificationId)
      if (!item) fail('Selecione uma classificação ativa em cada parte da divisão.')
      let partCents
      try { partCents = cents(part.value) } catch (error) { fail(error.message) }
      if (!partCents) fail(`Informe o valor de ${item.name} na divisão.`)
      return { classificationId: item.id, classificationName: item.name, valueCents: partCents }
    })
    if (new Set(classificationSplit.map((part) => part.classificationId)).size !== classificationSplit.length) fail('Cada classificação aparece uma vez na divisão.')
    if (classificationSplit.reduce((sum, part) => sum + part.valueCents, 0) !== valueCents) fail('A soma da divisão entre classificações deve ser igual ao valor da conta.')
  }
  const orderCode = clean(body.orderCode, 40) || null
  if (orderCode && !(store.orders || []).some((order) => order.code === orderCode)) fail('OS vinculada não encontrada.')
  // The purchase of a material request of an OS ("Lançar esta compra no financeiro?" after its receipt) is that request's
  // purchase: its value is already the real material cost of the OS. The link holds while the account stays on that OS.
  const requestId = clean(body.materialRequestId ?? current?.materialRequestId, 160) || null
  const requestOrder = requestId ? (store.orders || []).find((order) => (order.resources?.materials || []).some((material) => `${order.offerId}-${material.id}` === requestId)) : null
  const materialRequestId = requestOrder && requestOrder.code === orderCode ? requestId : null
  return { orderCode, materialRequestId, supplierId: supplier.id, supplierName: supplier.name, classificationId: classification.id, classificationName: classificationSplit ? classificationSplit.map((part) => part.classificationName).join(' + ') : classification.name, classificationSplit, description: clean(body.description, 5000), documentNumber: clean(body.documentNumber, 160), cfop: Object.hasOwn(body, 'cfop') ? cfopCode(store, body.cfop, [current?.cfop]) : current?.cfop || null, issueDate: body.issueDate, dueDate: body.dueDate, valueCents, kind: body.kind, recurrence: body.kind === 'recurring' ? body.recurrence : null }
}
function installments(body, valueCents, dueDate) {
  const count = Number(body.count ?? 1)
  if (body.installments !== undefined && !Array.isArray(body.installments)) fail('Parcelas inválidas.')
  let rows
  try { rows = body.installments === undefined ? makeInstallments(valueCents, dueDate, count) : body.installments.map((row) => ({ valueCents: cents(row.value), dueDate: row.dueDate })) } catch (error) { fail(error.message) }
  if (!Number.isInteger(count) || count < 1 || count > MAX_SERIES || rows.length !== count || rows.some((row) => !validDate(row.dueDate) || row.valueCents <= 0) || rows.reduce((sum, row) => sum + row.valueCents, 0) !== valueCents) fail('A soma das parcelas deve ser exatamente igual ao valor total, com datas e valores válidos.')
  return rows
}
// With `store`, the bank of the settlement is required once banks are registered (Cadastros > Bancos).
function payment(body, valueCents, bulk = false, methods = billMethods, store = null) {
  if (!validDate(body.date) || body.date > todayBahia()) fail('Data de pagamento inválida ou futura.')
  if (!methods.includes(body.method)) fail(methods === billMethods ? 'Selecione Pix, Boleto ou Cartão de débito.' : 'Selecione a forma de pagamento.')
  let interestCents = 0, discountCents = 0
  try { interestCents = cents(body.interest || '0'); discountCents = cents(body.discount || '0') } catch (error) { fail(error.message) }
  if (interestCents && discountCents || bulk && (interestCents || discountCents || body.receipts?.length || body.fileIds?.length)) fail('Juros e desconto são exclusivos; baixa em massa não aceita ajustes nem comprovante compartilhado.')
  const finalCents = valueCents + interestCents - discountCents
  if (finalCents < 0) fail('O desconto não pode ultrapassar o valor da conta.')
  return { date: body.date, method: body.method, interestCents, discountCents, finalCents, note: clean(body.note, 5000), receipts: [], ...(store ? settlementBank(store, body.bankId) : {}) }
}
// Payment of a Tesouraria entry: the full value, on the informed date, with any way of paying.
const treasuryPayment = (body, valueCents, store) => payment({ date: body.date, method: body.method, note: body.note, bankId: body.bankId }, valueCents, false, Object.keys(settlementMethods), store)
// What the view of an account looks up (its supplier, its classifications, the stock entry it pays, who posted and changed it) and today: worked out
// once for all the accounts of an answer.
const viewLookups = (store) => ({
  separations: once(() => byId(store.separations)),
  today: todayBahia(),
  suppliers: once(() => byId(peek(store, 'suppliers'), (item) => String(item.id))),
  classifications: once(() => byId(store.classifications)),
  stockEntries: once(() => byId(store.stockEntries)),
  lots: once(() => byId(store.settlementLots)),
  cards: once(() => byId(store.creditCards)),
  reconciled: once(() => reconciledRecords(store, 'payable')),
  authors: once(() => derive(store, 'payableEvents', accountAuthors)),
})
// Names follow a classification renamed later.
function classificationView(row, found) {
  const nameOf = (part) => found.classifications().get(part.classificationId)?.name || part.classificationName
  if (!row.classificationSplit?.length) return { classificationName: nameOf(row) }
  const classificationSplit = row.classificationSplit.map((part) => ({ ...part, classificationName: nameOf(part) }))
  return { classificationSplit, classificationName: classificationSplit.map((part) => part.classificationName).join(' + ') }
}
// The CFOP of the account and, when it pays a stock entry, the other ones of its products.
function cfopText(row, found) {
  const entry = row.stockEntryId ? found.stockEntries().get(row.stockEntryId) : null
  return [...new Set([row.cfop, ...(entry?.lines || []).map((line) => line.cfop)].filter(Boolean))].join(', ')
}
function view(row, store, found = viewLookups(store)) {
  const supplier = found.suppliers().get(String(row.supplierId))
  return { ...row, supplierDocument: supplier?.document || null, supplierName: supplier?.name || row.supplierName, ...classificationView(row, found), cfopText: cfopText(row, found), status: payableStatus(row, found.today), daysUntil: daysUntil(row.dueDate, found.today), reconciled: found.reconciled().has(row.id), ...found.authors().get(row.id), ...(row.partialPaidCents ? { fullValueCents: row.valueCents + row.partialPaidCents } : {}), ...(row.lotId ? { lot: lotRef(found.lots().get(row.lotId)) } : {}), ...(row.cardId ? { card: cardRef(found.cards().get(row.cardId), row.cardInvoice) } : {}) }
}
const views = (rows, store, found = viewLookups(store)) => rows.map((row) => view(row, store, found))
export const payableViews = (store, rows) => views(rows, store)
// Real cost of an OS against its price. The materials and labor planned in the proposal are already part of it;
// every payable linked to the OS (archived ones were still paid) is an additional cost that came up later.

// Deleting an account: money already paid keeps its history (deactivate it instead); a Tesouraria entry posted by mistake
// is removed directly. An installment plan with a paid installment keeps its structure. The history keeps the data.
// Only a payment the account has NOW blocks the deletion: once it is reversed (by hand or by undoing a bank
// reconciliation) the account is open again and can be deleted; its history keeps the payment, the reversal and the deletion.
const paidHistory = (store, row) => Boolean(row.payment || row.partialPaidCents)
const relatedPayables = (store, row) => row.groupId ? store.payables.filter((r) => r.groupId === row.groupId) : row.seriesId ? store.payables.filter((r) => r.seriesId === row.seriesId) : [row]
function payableDeleteBlock(store, row, leaving = new Set()) {
  if (row.stockEntryId) return `Conta ligada à entrada do estoque ${row.stockEntryId}: para excluir, use "Desfazer entrada" no Estoque.`
  if (row.partialPaidCents) return 'Conta com baixa parcial: estorne as baixas parciais antes de excluir.'
  if (!row.treasury && paidHistory(store, row)) return 'Conta com pagamento: preserve o histórico; desative quando paga.'
  if (!row.treasury && row.groupId && relatedPayables(store, row).some((r) => paidHistory(store, r))) return 'Há parcela paga neste parcelamento: preserve o histórico; desative quando paga.'
  if (!row.treasury && store.payables.some((r) => r.previousId === row.id && !leaving.has(r.id))) return 'Conta com recorrência seguinte vinculada: exclua antes a conta seguinte.'
  if (reconciledTransaction(store, 'payable', row.id)) return 'Lançamento conciliado: desfaça antes a conciliação em Conciliação bancária.'
  return null
}
// The other installments / occurrences that can go along with this one ("esta e as demais").
const deletablePayables = (store, row) => payableDeleteBlock(store, row) ? [] : relatedPayables(store, row).filter((r) => !payableDeleteBlock(store, r))
function removePayables(store, actor, row, all) {
  const block = payableDeleteBlock(store, row)
  if (block) fail(block, 409)
  assertNotReconciled(store, 'payable', row.id, 'excluir')
  const targets = all ? deletablePayables(store, row) : [row]
  const plan = row.groupId ? 'Parcelamento' : row.seriesId ? 'Recorrência' : ''
  for (const item of targets) leaveLot(store, actor, 'payable', item, 'a conta foi excluída')
  for (const item of targets) event(store, actor, 'deleted', item.id, { details: { account: item, text: plan && targets.length > 1 ? `${plan} excluído (${targets.length} contas)` : plan ? `${plan}: só esta conta excluída` : '' } })
  const ids = new Set(targets.map((r) => r.id))
  store.payables = store.payables.filter((r) => !ids.has(r.id))
  renumberPayables(store, row)
  return [...ids]
}
// "Desfazer entrada" (stockEntries.js): the open accounts of the entry leave with it, when the person asks.
export function removeEntryPayables(store, actor, rows, text) {
  const leaving = new Set(rows.map((row) => row.id))
  for (const row of rows) {
    const block = payableDeleteBlock(store, row, leaving)
    if (block) fail(`${row.id}: ${block}`, 409)
  }
  for (const row of rows) event(store, actor, 'deleted', row.id, { details: { account: row, text } })
  store.payables = store.payables.filter((row) => !leaving.has(row.id))
  return [...leaving]
}
// What remains of the plan of a removed account is numbered again, so "parcela x de y" and the total stay right.
function renumberPayables(store, row) {
  const rest = relatedPayables(store, row).filter((r) => r !== row)
  if (row.groupId && rest.length) {
    // A plan with the real numbering (a DAS "parcela 54/188") keeps the numbers: the installment 60 is still the 60.
    const real = rest.some((r) => r.realNumbering)
    rest.sort((a, b) => a.installmentNumber - b.installmentNumber).forEach((r, index) => { if (!real) { r.installmentNumber = index + 1; r.installmentCount = rest.length } r.originalTotalCents = rest.reduce((sum, item) => sum + item.valueCents, 0) })
  } else if (row.seriesId && rest.length) {
    rest.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).forEach((r, index) => { r.seriesIndex = index + 1; r.seriesCount = rest.length })
  }
}

// The material is counted at its real cost (server/separationRules.js): what was used and what is on the table of the OS
// (Almoxarifado › Separado), or the planned quantity while nobody separated it. The Valor da OS and the proposal stay as they
// were: only the cost and the margin change. `found.finished` has the finished OS (their state is out of the store). The purchase of a
// material request of the OS is listed with its costs but is already in that material cost, so it is not counted again.
// The extra costs typed in Ver OS (`order.extraCosts`) count too: they have no account payable, so nothing of them is pending.
export function orderCosts(store, order, found = viewLookups(store)) {
  const value = orderValue(order), proposal = order.proposal || {}
  const linked = (store.payables || []).filter((row) => row.orderCode === order.code)
  const extras = linked.filter((row) => !row.materialRequestId)
  const amount = (row) => row.payment ? row.payment.finalCents : row.valueCents
  const materialEstimatedCents = Math.round(Number(proposal.materials || 0) * 100), laborCents = Math.round(Number(proposal.labor || 0) * 100)
  const estimatedCostCents = materialEstimatedCents + laborCents, materialCostCents = Math.max(0, materialEstimatedCents + materialCostDeltaCents(order, found.separations?.().get(order.code), found.finished ? found.finished.has(order.code) : undefined))
  const manual = order.extraCosts || [], accountsCents = extras.reduce((sum, row) => sum + amount(row), 0), paidCostCents = extras.filter((row) => row.payment).reduce((sum, row) => sum + amount(row), 0)
  const extraCostCents = accountsCents + manual.reduce((sum, cost) => sum + cost.valueCents, 0)
  const costCents = materialCostCents + laborCents + extraCostCents
  const receivables = (store.receivables || []).filter((row) => row.orderCode === order.code && !row.inactive)
  const marginCents = value.valueCents - costCents
  return { code: order.code, service: order.service, company: order.company, status: order.operation?.status || 'waiting', labelQuotePending: Boolean(order.labelQuote?.pending), ...value, estimatedCostCents, materialEstimatedCents, materialCostCents, laborCents, expectedMarginPercent: Number(proposal.margin || 0), extraCostCents, costCents, paidCostCents, pendingCostCents: accountsCents - paidCostCents, marginCents, marginPercent: costCents ? Math.round(marginCents / costCents * 1000) / 10 : null, receivableCents: receivables.reduce((sum, row) => sum + row.valueCents, 0), receivedCents: receivables.reduce((sum, row) => sum + (row.receipt?.finalCents || 0), 0), extraCount: extras.length + manual.length, extraCosts: manual, payables: views(linked, store, found).map((row) => ({ ...row, materialPurchase: Boolean(row.materialRequestId) })) }
}
// `notices`: by default the ones of the caller, that may be marked as read; notificationItems only reads them.
export function activeNotifications(store, userId, notices = store.payableNotifications) {
  const { payableReminderDays } = notificationSettings(store, userId)
  if (payableReminderDays === 'never') return []
  const accounts = byId(peek(store, 'payables'))
  return (notices || []).filter((notice) => {
    const row = accounts.get(notice.accountId)
    // An account on a credit card is told by the notice of its invoice (server/cardNotices.js).
    return row && !row.payment && !row.inactive && !row.cardId && notice.dueDate === row.dueDate && [0, payableReminderDays].includes(notice.days)
  })
}
export function notificationItems(store, userId) {
  const notices = activeNotifications(store, userId, peek(store, 'payableNotifications')), accounts = byId(peek(store, 'payables')), found = viewLookups(store)
  return notices.map(({ readBy, ...notice }) => ({ ...notice, readAt: readBy?.find((entry) => String(entry.userId) === String(userId))?.at || null, account: view(accounts.get(notice.accountId), store, found) })).reverse()
}
const brDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : value || ''
// Excel "Resumo": the main columns and a TOTAL line. Juros/Desconto comes from the payment (+ interest − discount); the
// net value is what was paid, or the value of the account while it is open.
function payablesSummary(rows) {
  const adjustment = (row) => row.payment ? (row.payment.interestCents || 0) - (row.payment.discountCents || 0) : 0
  const net = (row) => row.payment ? row.payment.finalCents : row.valueCents
  const total = (pick) => rows.reduce((sum, row) => sum + pick(row), 0) / 100
  return { name: 'Resumo', totalRow: true, columns: ['Fornecedor', 'Descrição', 'Documento', 'Valor bruto (R$)', 'Juros/Desconto (R$)', 'Valor líquido (R$)', 'Vencimento'], rows: [...rows.map((row) => [row.supplierName, `${row.description || ''}${row.inactive ? ' (D)' : ''}`, row.documentNumber || '', row.valueCents / 100, row.payment ? adjustment(row) / 100 : '', net(row) / 100, brDate(row.dueDate)]), ['TOTAL', `${rows.length} ${rows.length === 1 ? 'conta' : 'contas'}`, '', total((row) => row.valueCents), total(adjustment), total(net), '']] }
}
function report(rows, store, individual = false, filters = {}, variant = 'full', format = 'pdf') {
  // The card, its invoice and the lot only fit in the spreadsheet.
  const wide = format === 'xlsx', extra = wide ? ['Cartão de crédito', 'Fatura', 'Lote'] : []
  const columns = ['ID', 'Fornecedor', 'Descrição', 'Classificação', 'Documento', 'CFOP', 'Emissão', 'Valor (R$)', 'Vencimento', 'Status', 'Parcela', 'Pagamento', 'Forma', 'Banco', 'Juros (R$)', 'Desconto (R$)', 'Pago (R$)', 'Observação da baixa', 'Compra original (R$)', 'Origem recorrente', ...extra]
  const sections = [{ name: 'Contas a pagar', columns, rows: views(rows, store).map((r) => { const p = r.payment; return [r.id, r.supplierName, `${r.description}${r.inactive ? ' (D)' : ''}`, r.classificationSplit ? r.classificationSplit.map((part) => `${part.classificationName} (${money(part.valueCents)})`).join(' + ') : r.classificationName, r.documentNumber, r.cfopText, r.issueDate, r.valueCents / 100, r.dueDate, `${statusLabel[r.status]}${r.inactive ? ' (D)' : ''}`, r.groupId ? `${r.installmentNumber} de ${r.installmentCount}` : '', p?.date, paymentLabel[p?.method] || p?.method, p?.bankName || '', (p?.interestCents || 0) / 100, (p?.discountCents || 0) / 100, p ? p.finalCents / 100 : '', p?.note, (r.originalTotalCents || r.valueCents) / 100, r.previousId, ...(wide ? [cardLabel(r.card), invoiceLabel(r.cardInvoice), r.lot?.number || ''] : [])] }) }]
  // The individual PDF is the account itself: header, summary and the account row (no history or file list).
  const notes = individual ? [] : financeFilterNotes(filters, 'payables', { rows: views(store.payables || [], store), reads: payableReads, known: { people: new Map((store.suppliers || []).map((item) => [String(item.id), item.name])), classifications: new Map((store.classifications || []).map((item) => [item.id, item.name])), banks: bankNames(store), cards: new Map((store.creditCards || []).map((card) => [card.id, cardLabel(card)])) } })
  const full = { title: individual ? `Conta ${rows[0]?.id || ''}` : 'Contas a pagar', eyebrow: 'Financeiro', generatedAt: new Date().toISOString(), start: filters.start, end: filters.end, summary: [['Contas', rows.length], ['Valor original', money(rows.reduce((sum, r) => sum + r.valueCents, 0))]], notes, sections }
  return variant === 'summary' ? { ...full, title: 'Contas a pagar · Resumo', sections: [payablesSummary(views(rows, store))] } : full
}

// Estorno of a payment (individual or in bulk, `mark` tags the history of a bulk action). A partial payment: its value goes
// back to the balance of the account it came from and the record leaves the lists (its history stays).
export function reversePayable(store, actor, row, reason, mark = {}) {
  if (!row.payment || row.inactive) fail('Reative a conta antes de estornar.', 409)
  assertNotReconciled(store, 'payable', row.id, 'estornar')
  if (reason.length < 10) fail('Informe um motivo com pelo menos 10 caracteres.')
  leaveLot(store, actor, 'payable', row, 'a baixa foi estornada')
  const parent = row.partialOf ? store.payables.find((item) => item.id === row.partialOf) : null
  if (parent) {
    if (parent.payment || parent.inactive) fail(`Estorne a baixa final de ${parent.id} (ou reative a conta) antes de estornar esta baixa parcial.`, 409)
    assertNotReconciled(store, 'payable', parent.id, 'estornar baixa parcial de')
    const merged = mergeDivision(parent, row)
    parent.valueCents += row.valueCents
    if (merged) Object.assign(parent, applyDivision(parent, merged))
    parent.partialPaidCents = (parent.partialPaidCents || 0) - row.valueCents
    parent.partialIds = (parent.partialIds || []).filter((id) => id !== row.id)
    if (!parent.partialPaidCents) { delete parent.partialPaidCents; delete parent.partialIds }
    event(store, actor, 'reversed', row.id, { reason, details: { ...mark, payment: row.payment, partialOf: parent.id, text: `Baixa parcial estornada: ${money(row.valueCents)} voltaram ao saldo de ${parent.id}` } })
    event(store, actor, 'partial_reversed', parent.id, { reason, details: { ...mark, partialId: row.id, valueCents: row.valueCents, balanceCents: parent.valueCents } })
    store.payables = store.payables.filter((r) => r.id !== row.id)
    parent.lastStatus = payableStatus(parent)
    return parent
  }
  event(store, actor, 'reversed', row.id, { reason, details: { ...mark, payment: row.payment } }); row.payment = null; row.lastStatus = payableStatus(row); return row
}

// "Cartão de crédito: NUBANK · final 1234, fatura 01/2027", for the history of an account that entered, changed or left a card.
function cardChange(store, before, after) {
  const from = cardText(store, before), to = cardText(store, after)
  return from === to ? '' : `Cartão de crédito: ${from && `${from} → `}${to || 'nenhum'}`
}

// Ações em massa (server/bulkAccounts.js): each account follows the rule of the individual action.
const reconciledBlock = (store, id) => reconciledTransaction(store, 'payable', id) ? 'Lançamento conciliado: desfaça antes a conciliação em Conciliação bancária.' : null
function payableBulkPlan(store, body) {
  const rows = bulkIds(body, fail, [...bulkActions, 'card']).map((id) => find(store, id))
  const target = body.action === 'classify' ? entryClassification(store, body.classificationId, 'payable') : null
  if (body.action === 'classify' && !target) fail('Selecione uma classificação ativa de despesa.')
  // Cartão de crédito for several accounts at once; without a card, they leave the one they have.
  const card = body.action === 'card' && body.cardId ? usableCard(store, body.cardId) : null, placed = new Map()
  if (body.action === 'card') for (const row of rows) placed.set(row, cardFieldsFor(store, card, row))
  const blocks = {
    delete: (row, allowed) => payableDeleteBlock(store, row, allowed),
    reverse: (row, allowed) => {
      if (!row.payment) return 'Conta sem baixa.'
      if (row.inactive) return 'Conta desativada: reative antes de desfazer a baixa.'
      const parent = row.partialOf ? store.payables.find((item) => item.id === row.partialOf) : null
      if (parent?.inactive) return `Baixa parcial de ${parent.id}, que está desativada: reative a conta antes.`
      if (parent?.payment && !allowed.has(parent.id)) return `Baixa parcial de ${parent.id}: desfaça antes a baixa final de ${parent.id}.`
      return reconciledBlock(store, row.id) || (parent && reconciledBlock(store, parent.id))
    },
    classify: (row) => {
      if (row.treasury) return 'Lançamento da Tesouraria: altere na conta.'
      if (row.payment || row.inactive) return 'Conta paga: desfaça a baixa antes de alterar a classificação.'
      if (row.partialPaidCents) return 'Conta com baixa parcial: estorne as baixas parciais antes de alterar.'
      if (row.classificationSplit?.length) return 'Classificação dividida: altere na conta.'
      if (row.classificationId === target.id) return `Já está em ${target.name}.`
      return reconciledBlock(store, row.id)
    },
    card: (row) => {
      if (row.payment || row.inactive) return 'Conta paga: somente contas em aberto entram em um cartão.'
      if (row.partialPaidCents) return 'Conta com baixa parcial: estorne as baixas parciais antes de alterar.'
      if (card ? row.cardId === card.id : !row.cardId) return card ? 'Já está neste cartão.' : 'Não está em um cartão.'
      return reconciledBlock(store, row.id)
    },
  }
  const plan = planBulk(rows, blocks[body.action])
  const found = viewLookups(store), nameOf = (row) => view(row, store, found).supplierName
  const facts = {
    delete: (rows) => {
      const kept = new Set(rows.map((row) => row.id))
      const series = [...new Set(rows.filter((row) => row.seriesId).map((row) => row.seriesId))].filter((id) => !store.payables.some((row) => row.seriesId === id && !kept.has(row.id) && !row.payment && !row.inactive))
      return [dateRangeLine('Vencimentos', rows.map((row) => row.dueDate)), countsLine('Fornecedor', rows.map(nameOf)), countsLine('Tipo', rows.map((row) => payableKindLabels[row.kind || 'normal'])), series.length ? `${series.length} ${series.length === 1 ? 'recorrência fica' : 'recorrências ficam'} sem lançamentos em aberto` : null]
    },
    reverse: (rows) => [dateRangeLine('Baixas', rows.map((row) => row.payment?.date)), countsLine('Banco', rows.map((row) => row.payment?.bankName || 'Sem banco')), countsLine('Fornecedor', rows.map(nameOf))],
    classify: (rows) => [`Nova classificação: ${target.name}`, countsLine('Classificação atual', rows.map((row) => classificationView(row, found).classificationName)), countsLine('Fornecedor', rows.map(nameOf))],
    card: (rows) => {
      if (!card) return ['Retirar do cartão de crédito: o vencimento atual é mantido', countsLine('Cartão atual', rows.map((row) => cardLabel(found.cards().get(row.cardId)))), countsLine('Fornecedor', rows.map(nameOf))]
      const option = cardOptions(store).find((item) => item.id === card.id), over = option.usedCents + rows.reduce((sum, row) => sum + row.valueCents, 0) - option.limitCents
      return [`Cartão: ${cardLabel(card)}`, countsLine('Faturas', rows.map((row) => invoiceLabel(placed.get(row).cardInvoice))), countsLine('Fornecedor', rows.map(nameOf)), over > 0 ? `O limite do cartão fica ultrapassado em ${money(over)}` : null]
    },
  }
  const preview = previewOf(body.action, plan, { name: nameOf, amounts: (rows) => ({ totalCents: rows.reduce((sum, row) => sum + row.valueCents, 0) }), facts: facts[body.action], signature: (row) => [row.id, row.valueCents, row.dueDate, row.payment?.date ?? null, row.payment?.finalCents ?? null, row.inactive ?? false, row.partialPaidCents ?? 0, row.classificationId ?? null, row.cardId ?? null, row.cardInvoice ?? null, placed.get(row)?.cardInvoice ?? null] })
  return { plan, preview, target, placed }
}
function applyPayableBulk(store, actor, body, { plan, target, placed }) {
  const rows = plan.allowed, count = rows.length
  if (body.action === 'delete') {
    const ids = new Set(rows.map((row) => row.id))
    for (const row of rows) leaveLot(store, actor, 'payable', row, 'a conta foi excluída')
    for (const row of rows) event(store, actor, 'deleted', row.id, { details: { account: row, bulk: true, text: `Exclusão em massa (${count} ${count === 1 ? 'conta' : 'contas'})` } })
    store.payables = store.payables.filter((row) => !ids.has(row.id))
    // Each plan that lost accounts is numbered again once.
    const plans = new Map(rows.filter((row) => row.groupId || row.seriesId).map((row) => [row.groupId || row.seriesId, row]))
    for (const row of plans.values()) renumberPayables(store, row)
  }
  // A final payment goes back before the partial ones of the same account.
  if (body.action === 'reverse') for (const row of [...rows].sort((left, right) => Number(Boolean(left.partialOf)) - Number(Boolean(right.partialOf)))) reversePayable(store, actor, row, clean(body.reason), { bulk: true, text: 'Baixa desfeita em massa' })
  const found = viewLookups(store)
  if (body.action === 'classify') for (const row of rows) {
    const before = { ...row }, from = classificationView(row, found).classificationName
    Object.assign(row, { classificationId: target.id, classificationName: target.name })
    event(store, actor, 'edited', row.id, { changes: { before, after: { ...row } }, details: { bulk: true, text: `Classificação alterada em massa: ${from} → ${target.name}` } })
  }
  if (body.action === 'card') for (const row of rows) {
    const before = { ...row }
    Object.assign(row, placed.get(row)); row.lastStatus = payableStatus(row)
    event(store, actor, 'edited', row.id, { changes: { before, after: { ...row } }, details: { bulk: true, text: cardChange(store, before, row) } })
  }
  return { ok: true, count, ids: rows.map((row) => row.id) }
}

// Posts one or more accounts (normal, installments or recurring; or a Tesouraria entry, already paid). `extra` is what the
// caller records on them: the stock entry they pay (`stockEntryId`), its files already claimed (`files`) and a text for the history.
export function postPayables(store, actor, request, extra = {}) {
  init(store)
  const treasury = request.treasury === true
  // The date and the way of paying are checked before the account fields that derive from them.
  if (treasury) treasuryPayment(request, 0, store)
  const body = treasury ? { ...treasuryBody(request), cardId: undefined } : cardDueDate(store, request)
  const common = fields(store, body)
  const parts = common.kind === 'installment' ? installments(body, common.valueCents, common.dueDate) : [{ valueCents: common.valueCents, dueDate: common.dueDate }]
  if (common.kind !== 'installment' && (Number(body.count || 1) !== 1 || body.installments?.length > 1)) fail('Recorrência e parcelamento não podem ser combinados.')
  const previous = body.previousId ? find(store, body.previousId) : null
  if (previous && (!previous.payment || previous.kind !== 'recurring' || common.kind !== 'recurring')) fail('Origem recorrente inválida.')
  const groupId = common.kind === 'installment' ? randomUUID() : null
  // Recurring accounts can be generated ahead so future months show up in planning; each occurrence stays independent.
  const ahead = common.kind === 'recurring' ? Number(body.ahead || 0) : 0
  if (!Number.isInteger(ahead) || ahead < 0 || ahead > MAX_SERIES) fail('Informe um número válido de ocorrências futuras.')
  const seriesId = ahead ? randomUUID() : null
  // Each occurrence is issued in its own month, so the DRE by competência spreads the contract over its months.
  const step = common.recurrence === 'yearly' ? 12 : 1
  const occurrences = ahead ? Array.from({ length: ahead + 1 }, (_, index) => ({ valueCents: common.valueCents, issueDate: shiftMonth(common.issueDate, index * step), dueDate: shiftMonth(common.dueDate, index * step) })) : parts
  // On a credit card the due dates are the payment days of the invoices.
  const placed = placeOnCard(store, body, occurrences, { step })
  const splits = common.kind === 'installment' ? splitInstallments(common.classificationSplit, occurrences.map((part) => part.valueCents)) : occurrences.map(() => common.classificationSplit)
  const plan = groupId ? checked(() => planNumbers(parts.length, planNumbering(body, parts.length))) : null
  const proposed = placed.map((part, index) => ({ ...common, ...part, classificationSplit: splits[index], groupId, installmentNumber: seriesId ? 1 : plan ? plan.numbers[index] : index + 1, installmentCount: seriesId ? 1 : plan ? plan.total : parts.length, realNumbering: Boolean(plan?.real), seriesId, seriesIndex: seriesId ? index + 1 : null, seriesCount: seriesId ? occurrences.length : null, originalTotalCents: common.valueCents, previousId: index === 0 ? previous?.id || null : null, inactive: false, payment: null, attachments: [], createdAt: new Date().toISOString() }))
  const accepted = treasury ? [] : duplicates(store, proposed, [], request.allowDuplicate === true)
  const attachments = [...(extra.files || []), ...claimFiles(store, request.fileIds || [], actor)]
  for (const [index, row] of proposed.entries()) {
    if (extra.stockEntryId) row.stockEntryId = extra.stockEntryId
    row.attachments = seriesId && index > 0 ? [] : [...attachments]
    if (treasury) Object.assign(row, { treasury: true, payment: treasuryPayment(request, row.valueCents, store) })
    store.payableSequence = (store.payableSequence || 0) + 1; row.id = `PAG-${String(store.payableSequence).padStart(6, '0')}`; row.lastStatus = payableStatus(row); store.payables.push(row)
    event(store, actor, 'created', row.id, { details: acceptedDetails(accepted[index], { valueCents: row.valueCents, dueDate: row.dueDate, previousId: row.previousId, text: [cardChange(store, null, row), extra.text ? extra.text : treasury ? 'Saída lançada na Tesouraria, já baixada' : previous ? `Criada a partir de ${previous.id}` : seriesId ? `Recorrência ${index + 1} de ${proposed.length}, gerada antecipadamente` : ''].filter(Boolean).join(' · ') }) })
    if (treasury) event(store, actor, 'paid', row.id, { details: { ...row.payment, treasury: true } })
    if (!seriesId || index === 0) for (const file of attachments) event(store, actor, 'attachment_added', row.id, { details: { name: file.name } })
  }
  return proposed
}

export default function createPayablesRouter(accounts, requireAdmin, pool) {
  const router = express.Router()
  router.use(['/payables', '/suppliers'], requireAdmin)
  router.use(['/payables', '/suppliers'], async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (fn) => async (req, res, next) => { try { await fn(req, res) } catch (error) { next(error) } }
  async function sweep(userId) {
    const today = todayBahia()
    const snapshot = await readStore(); init(snapshot)
    // The reminder of the account of whoever asks and the notices already made: read once, not at each account payable.
    const checks = (store) => {
      const { payableReminderDays } = notificationSettings(store, userId), known = new Set(peek(store, 'payableNotifications').map((notice) => notice.id))
      return { known, reminderDay: (row) => {
        const days = daysUntil(row.dueDate, today)
        return payableReminderDays !== 'never' && days >= 0 && days <= payableReminderDays ? days === 0 ? 0 : payableReminderDays : null
      } }
    }
    const current = checks(snapshot)
    const needsWrite = peek(snapshot, 'payables').some((row) => {
      if (row.lastStatus !== payableStatus(row, today)) return true
      if (row.payment || row.inactive || row.cardId) return false
      const days = current.reminderDay(row)
      return days !== null && !current.known.has(`${row.id}:${row.dueDate}:${days}`)
    })
    if (!needsWrite) return snapshot
    return mutateStore((store) => {
      init(store)
      const { known, reminderDay } = checks(store)
      for (const row of store.payables) {
        const status = payableStatus(row, today)
        if (row.lastStatus !== status) { event(store, null, 'status_changed', row.id, { details: { before: row.lastStatus || 'pending', after: status } }); row.lastStatus = status }
        const days = reminderDay(row)
        if (!row.payment && !row.inactive && !row.cardId && days !== null) {
          const id = `${row.id}:${row.dueDate}:${days}`
          if (!known.has(id)) { known.add(id); store.payableNotifications.push({ id, accountId: row.id, dueDate: row.dueDate, days, at: new Date().toISOString() }) }
        }
      }
      return store
    })
  }
  router.get('/payables', handle(async (req, res) => { await ensureCfops(); const store = await sweep(); res.json({ items: req.actor.role === 'staff' ? [] : views(peek(store, 'payables'), store), classifications: classificationList(store), cfops: cfopList(store), suppliers: sortedByName(peek(store, 'suppliers')), orders: (store.orders || []).map((order) => ({ code: order.code, service: order.service, company: order.company, status: order.operation?.status || 'waiting' })) }) }))
  router.get('/payables/history', handle(async (_req, res) => { const store = await sweep(); res.json({ items: [...store.payableEvents].reverse() }) }))
  // The finished OS among the ones with material separated: the others cost the same either way.
  async function finishedOrders(store, code) {
    const orders = (store.orders || []).filter((order) => !code || order.code === code), separated = new Set((store.separations || []).map((record) => record.id))
    const finished = new Set(orders.filter((order) => order.operation?.status === 'completed').map((order) => order.code)), asked = orders.filter((order) => separated.has(order.code))
    if (pool && asked.length) for (const row of await operationStates(asked, pool)) (typeof row.data === 'string' ? JSON.parse(row.data) : row.data)?.status === 'completed' ? finished.add(row.order_code) : finished.delete(row.order_code)
    return finished
  }
  router.get('/payables/order-costs', handle(async (_req, res) => { const store = await sweep(), found = { ...viewLookups(store), finished: await finishedOrders(store) }; res.json({ items: (store.orders || []).map((order) => { const { payables, extraCosts, extraCount, ...summary } = orderCosts(store, order, found); return { ...summary, payableCount: extraCount } }) }) }))
  router.get('/payables/order-costs/:code', handle(async (req, res) => { const store = await sweep(); const order = (store.orders || []).find((item) => item.code === req.params.code); if (!order) fail('OS não encontrada.', 404); res.json({ item: orderCosts(store, order, { ...viewLookups(store), finished: await finishedOrders(store, order.code) }) }) }))
  router.get('/payables/notifications', handle(async (req, res) => { const store = await sweep(req.actor.id); res.set('Cache-Control', 'no-store').json({ items: notificationItems(store, req.actor.id) }) }))
  router.post('/payables/notifications/read-all', handle(async (req, res) => {
    let store = await sweep(req.actor.id)
    if (notificationItems(store, req.actor.id).some((notice) => !notice.readAt)) {
      store = await mutateStore((current) => {
        init(current)
        const at = new Date().toISOString()
        for (const notice of activeNotifications(current, req.actor.id)) {
          notice.readBy ||= []
          if (!notice.readBy.some((entry) => String(entry.userId) === String(req.actor.id))) notice.readBy.push({ userId: req.actor.id, at })
        }
        return current
      })
    }
    res.json({ items: notificationItems(store, req.actor.id) })
  }))
  // Baixa em lote: one list shared by every administrator. Entries that were paid or deactivated elsewhere drop out on their own.
  const batchOpen = (store, row) => row && !row.payment && !row.inactive && !row.cardId
  const batchView = (store) => { const batch = store.payableBatch || {}; return { ids: (batch.ids || []).filter((id) => batchOpen(store, store.payables.find((row) => row.id === id))), updatedAt: batch.updatedAt || null, updatedByName: batch.updatedByName || null } }
  const changeBatch = (req, change) => mutateStore((store) => {
    init(store)
    if (req.actor.role === 'staff') fail('Acesso negado.', 403)
    const ids = batchView(store).ids, next = change(ids, store)
    store.payableBatch = { ids: next, updatedAt: new Date().toISOString(), updatedByName: req.actor.name || 'Sistema' }
    return batchView(store)
  })
  router.get('/payables/batch', handle(async (req, res) => { const store = await sweep(); if (req.actor.role === 'staff') fail('Acesso negado.', 403); res.set('Cache-Control', 'no-store').json(batchView(store)) }))
  router.post('/payables/batch/items', handle(async (req, res) => {
    if (!Array.isArray(req.body.ids) || !req.body.ids.length || req.body.ids.length > 500) fail('Selecione contas válidas.')
    res.json(await changeBatch(req, (ids, store) => { for (const id of req.body.ids) { const row = store.payables.find((item) => item.id === id); if (!batchOpen(store, row)) fail(row && cardPaymentBlock(store, row) || `A conta ${id} não está em aberto.`, 409) } return [...new Set([...ids, ...req.body.ids])] }))
  }))
  router.delete('/payables/batch/items', handle(async (req, res) => { res.json(await changeBatch(req, () => [])) }))
  router.delete('/payables/batch/items/:id', handle(async (req, res) => { res.json(await changeBatch(req, (ids) => ids.filter((id) => id !== req.params.id))) }))
  router.post('/payables/batch/settle', handle(async (req, res) => {
    const result = await mutateStore((store) => {
      init(store)
      if (req.actor.role === 'staff') fail('Acesso negado.', 403)
      const rows = batchView(store).ids.map((id) => find(store, id))
      if (!rows.length) fail('A lista de baixa em lote está vazia.', 409)
      // The list is read from the store inside the same write, so two people settling at once cannot pay an account twice.
      const data = rows.map((row) => payment(req.body, row.valueCents, true, billMethods, store))
      const lot = settleInLot(store, req.actor, 'payable', rows, { origin: 'batch' }, (row, i, mark) => { row.payment = data[i]; row.lastStatus = 'paid'; event(store, req.actor, 'paid', row.id, { details: { ...data[i], bulk: true, batch: true, ...mark } }) })
      store.payableBatch = { ids: [], updatedAt: new Date().toISOString(), updatedByName: req.actor.name || 'Sistema' }
      return { items: rows, lot: lotRef(lot) }
    }); res.json(result)
  }))
  // The cards a form can choose: administrative employees post accounts too, without seeing the limits.
  router.get('/payables/cards', handle(async (req, res) => { res.set('Cache-Control', 'no-store').json({ items: cardOptions(await readStore(), req.actor.role !== 'staff') }) }))
  router.get('/payables/:id', handle(async (req, res) => { const store = await sweep(), row = find(store, req.params.id); const siblings = row.groupId ? store.payables.filter((r) => r.groupId === row.groupId).sort((a, b) => a.installmentNumber - b.installmentNumber) : []; res.json({ item: view(row, store), siblings: views(siblings, store), structureLocked: siblings.some((r) => r.payment || r.partialPaidCents), partials: (row.partialIds || []).map((id) => store.payables.find((item) => item.id === id)).filter(Boolean).map((item) => view(item, store)), canDelete: !payableDeleteBlock(store, row), deleteBlock: payableDeleteBlock(store, row), deleteOthers: deletablePayables(store, row).filter((r) => r.id !== row.id).length, history: store.payableEvents.filter((e) => e.accountId === row.id).reverse() }) }))
  router.post('/payables', handle(async (req, res) => {
    const result = await mutateStore((store) => postPayables(store, req.actor, req.body))
    res.status(201).json({ items: result })
  }))
  router.put('/payables/:id', handle(async (req, res) => {
    const result = await mutateStore((store) => {
      init(store); const row = find(store, req.params.id)
      // A Tesouraria entry is corrected in place and stays paid.
      const treasury = treasuryEntry(row) && req.body.treasury === true
      if (treasury) treasuryPayment(req.body, 0, store); else { editable(row); if (row.partialPaidCents) fail('Estorne as baixas parciais antes de editar esta conta.', 409) }
      assertNotReconciled(store, 'payable', row.id, 'editar')
      const body = treasury ? treasuryBody(req.body) : cardDueDate(store, req.body)
      const common = fields(store, body, row)
      const attachments = claimFiles(store, req.body.fileIds || [], req.actor)
      const addAttachments = (target) => { target.attachments.push(...attachments); for (const file of attachments) event(store, req.actor, 'attachment_added', target.id, { details: { name: file.name } }) }
      if (treasury) {
        const before = { ...row }
        Object.assign(row, common, { originalTotalCents: common.valueCents, payment: { ...treasuryPayment(req.body, common.valueCents, store), receipts: row.payment.receipts || [] }, lastStatus: 'paid' })
        event(store, req.actor, 'edited', row.id, { changes: { before, after: { ...row } } }); addAttachments(row); return [row]
      }
      if (row.kind === 'installment') {
        const siblings = store.payables.filter((r) => r.groupId === row.groupId).sort((a, b) => a.installmentNumber - b.installmentNumber)
        // The total of a plan is the sum of its installments (2026-11-29): a loan charges a different value each month, so
        // changing one installment changes the total, and the division among classifications comes with the new total.
        if (common.kind !== 'installment') fail('Preserve o parcelamento.')
        const typed = installments(req.body, common.valueCents, common.dueDate), parts = placeOnCard(store, body, typed, { row, previous: siblings })
        const plan = checked(() => planNumbers(parts.length, numberingAsked(req.body, parts.length, siblings), siblings))
        const settled = (r) => Boolean(r.payment || r.partialPaidCents)
        if (siblings.some(settled)) {
          // A paid installment stays as it is; the open ones follow the form like a plan without payments (value, due date,
          // data and the division among classifications in proportion to their value). The number of installments stays.
          if (parts.length !== siblings.length) fail('Existe parcela paga: a quantidade de parcelas não pode mudar.', 409)
          const paid = siblings.find((r, i) => settled(r) && (parts[i].valueCents !== r.valueCents + (r.partialPaidCents || 0) || typed[i].dueDate !== r.dueDate))
          if (paid) fail(`A parcela ${paid.installmentNumber} já foi paga: o valor e o vencimento dela não mudam.`, 409)
          const division = (valueCents) => common.classificationSplit ? applyDivision({}, scaleSplit(common.classificationSplit, valueCents, common.valueCents)) : { classificationId: common.classificationId, classificationName: common.classificationName, classificationSplit: null }
          const proposed = siblings.map((sibling, index) => settled(sibling) ? sibling : { ...sibling, ...common, ...parts[index], ...division(parts[index].valueCents) })
          const accepted = duplicates(store, proposed, siblings.map((r) => r.id), req.body.allowDuplicate === true)
          for (const [index, sibling] of siblings.entries()) {
            const previous = { ...sibling }, numbering = { installmentNumber: plan.numbers[index], installmentCount: plan.total, realNumbering: plan.real, originalTotalCents: common.valueCents }
            if (settled(sibling)) Object.assign(sibling, numbering)
            else Object.assign(sibling, proposed[index], numbering, { lastStatus: payableStatus({ ...proposed[index] }) })
            const details = acceptedDetails(accepted[index], { text: [cardChange(store, previous, sibling), sibling === row ? '' : `${settled(sibling) ? 'Numeração do parcelamento alterada' : 'Parcelamento alterado'} em ${row.id}`].filter(Boolean).join(' · ') })
            const { originalTotalCents: _, ...shown } = previous, { originalTotalCents: __, ...now } = sibling
            if (sibling === row || JSON.stringify(shown) !== JSON.stringify(now)) event(store, req.actor, 'edited', sibling.id, { changes: { before: previous, after: { ...sibling } }, ...(Object.keys(details).length ? { details } : {}) })
          }
          addAttachments(row); return [row, ...siblings.filter((sibling) => sibling !== row)]
        }
        const splits = splitInstallments(common.classificationSplit, parts.map((part) => part.valueCents))
        const proposed = parts.map((part, index) => ({ ...(siblings[index] || row), ...common, ...part, classificationSplit: splits[index], originalTotalCents: common.valueCents, installmentNumber: plan.numbers[index], installmentCount: plan.total, realNumbering: plan.real, attachments: siblings[index]?.attachments || [], id: siblings[index]?.id }))
        const accepted = duplicates(store, proposed, siblings.map((r) => r.id), req.body.allowDuplicate === true)
        if (siblings.slice(parts.length).some((r) => r.attachments.length || store.payables.some((p) => p.previousId === r.id) || store.payableEvents.some((e) => e.accountId === r.id && ['paid', 'reversed'].includes(e.type)))) fail('Não é possível remover parcelas com anexos, pagamentos anteriores ou vínculos.', 409)
        store.payables = store.payables.filter((r) => r.groupId !== row.groupId)
        for (const [index, updated] of proposed.entries()) {
          if (!updated.id) { store.payableSequence++; updated.id = `PAG-${String(store.payableSequence).padStart(6, '0')}` }
          const before = siblings[index] || null; updated.lastStatus = payableStatus(updated); store.payables.push(updated); event(store, req.actor, 'edited', updated.id, { changes: { before, after: updated }, ...editDetails(accepted[index], cardChange(store, before, updated)) })
        }
        for (const removed of siblings.slice(parts.length)) event(store, req.actor, 'deleted', removed.id, { details: { installmentRestructure: true } })
        addAttachments(proposed.find((r) => r.id === row.id) || proposed[0])
        return proposed
      }
      if (common.kind === 'installment') {
        const parts = placeOnCard(store, body, installments(req.body, common.valueCents, common.dueDate), { row }), groupId = randomUUID(), before = { ...row }
        const plan = checked(() => planNumbers(parts.length, numberingAsked(req.body, parts.length, [])))
        const splits = splitInstallments(common.classificationSplit, parts.map((part) => part.valueCents))
        const proposed = parts.map((part, index) => ({ ...row, ...common, ...part, classificationSplit: splits[index], id: index === 0 ? row.id : undefined, groupId, installmentNumber: plan.numbers[index], installmentCount: plan.total, realNumbering: plan.real, originalTotalCents: common.valueCents, previousId: index === 0 ? row.previousId : null, attachments: index === 0 ? [...row.attachments] : [], createdAt: index === 0 ? row.createdAt : new Date().toISOString() }))
        const accepted = duplicates(store, proposed, [row.id], req.body.allowDuplicate === true)
        store.payables = store.payables.filter((r) => r.id !== row.id)
        for (const [index, updated] of proposed.entries()) {
          if (!updated.id) { store.payableSequence++; updated.id = `PAG-${String(store.payableSequence).padStart(6, '0')}` }
          updated.lastStatus = payableStatus(updated); store.payables.push(updated)
          event(store, req.actor, index === 0 ? 'edited' : 'created', updated.id, index === 0 ? { changes: { before, after: { ...updated } }, ...editDetails(accepted[0], cardChange(store, before, updated)) } : { details: acceptedDetails(accepted[index], { valueCents: updated.valueCents, dueDate: updated.dueDate, groupId }) })
        }
        addAttachments(proposed[0]); return proposed
      }
      const [placed] = placeOnCard(store, body, [{ dueDate: common.dueDate }], { row }), updated = { ...row, ...common, ...placed }
      const [accepted] = duplicates(store, [updated], [row.id], req.body.allowDuplicate === true)
      const before = { ...row }; Object.assign(row, common, placed, { originalTotalCents: common.valueCents, lastStatus: payableStatus(updated) }); event(store, req.actor, 'edited', row.id, { changes: { before, after: { ...row } }, ...editDetails(accepted, cardChange(store, before, row)) }); addAttachments(row); return [row]
    }); res.json({ items: result })
  }))
  router.post('/payables/bulk', handle(async (req, res) => {
    // Excluir, Desfazer baixa and Alterar classificação: preview first, then the confirmation with the preview token.
    if ([...bulkActions, 'card'].includes(req.body.action)) {
      if (req.body.preview === true) { const store = await readStore(); init(store); return res.json({ preview: payableBulkPlan(store, req.body).preview }) }
      return res.json(await mutateStore((store) => { init(store); const planned = payableBulkPlan(store, req.body); assertSamePreview(req.body, planned.preview, fail); return applyPayableBulk(store, req.actor, req.body, planned) }))
    }
    const result = await mutateStore((store) => {
      init(store)
      if (!Array.isArray(req.body.ids) || !req.body.ids.length || new Set(req.body.ids).size !== req.body.ids.length) fail('Selecione contas válidas.')
      const rows = req.body.ids.map((id) => find(store, id))
      if (!['pay', 'deactivate'].includes(req.body.action)) fail('Ação inválida.')
      if (req.body.action === 'pay') {
        for (const row of rows) { editable(row); payableAlone(store, row) }
        const data = rows.map((row) => payment(req.body, row.valueCents, true, billMethods, store))
        const lot = settleInLot(store, req.actor, 'payable', rows, { origin: 'payables' }, (row, i, mark) => { row.payment = data[i]; row.lastStatus = 'paid'; event(store, req.actor, 'paid', row.id, { details: { ...data[i], bulk: true, ...mark } }) })
        return { items: rows, lot: lotRef(lot) }
      } else {
        if (rows.some((row) => !row.payment || row.inactive)) fail('Somente contas pagas e ativas podem ser desativadas.')
        for (const row of rows) assertNotReconciled(store, 'payable', row.id, 'desativar')
        for (const row of rows) { row.inactive = true; event(store, req.actor, 'deactivated', row.id) }
      }
      return { items: rows }
    }); res.json(result)
  }))
  router.post('/payables/:id/pay', handle(async (req, res) => { const item = await mutateStore((store) => { init(store); const row = find(store, req.params.id); editable(row); payableAlone(store, row); const data = payment(req.body, row.valueCents, false, billMethods, store); data.receipts = claimFiles(store, req.body.fileIds || [], req.actor); row.payment = data; row.lastStatus = 'paid'; event(store, req.actor, 'paid', row.id, { details: row.payment }); for (const file of data.receipts) event(store, req.actor, 'attachment_added', row.id, { details: { name: file.name, receipt: true } }); return row }); res.json({ item }) }))
  router.post('/payables/:id/reverse', handle(async (req, res) => { const item = await mutateStore((store) => { init(store); return reversePayable(store, req.actor, find(store, req.params.id), clean(req.body.reason)) }); res.json({ item }) }))
  // Baixa parcial: pays part of an open account; the balance stays open (with the due date the user gives it) and the part
  // becomes a paid account linked to it. Interest and discount only come with the final settlement.
  router.post('/payables/:id/partial', handle(async (req, res) => {
    const result = await mutateStore((store) => {
      init(store); const row = find(store, req.params.id)
      if (row.payment || row.inactive) fail('Só uma conta em aberto e ativa aceita baixa parcial.', 409)
      payableAlone(store, row)
      assertNotReconciled(store, 'payable', row.id, 'dar baixa parcial em')
      let amountCents
      try { amountCents = cents(req.body.paid) } catch (error) { fail(error.message) }
      if (amountCents <= 0) fail('Informe o valor pago agora.')
      if (amountCents >= row.valueCents) fail(`O valor pago deve ser menor que o saldo de ${money(row.valueCents)}. Para pagar tudo, use a baixa total.`)
      const balanceDueDate = req.body.balanceDueDate || row.dueDate
      if (!validDate(balanceDueDate)) fail('Informe um vencimento válido para o saldo.')
      const data = payment({ date: req.body.date, method: req.body.method, note: req.body.note, bankId: req.body.bankId }, amountCents, false, billMethods, store)
      data.receipts = claimFiles(store, req.body.fileIds || [], req.actor)
      let division
      try { division = splitPartial(row, amountCents) } catch (error) { fail(error.message) }
      store.payableSequence = (store.payableSequence || 0) + 1
      const { partialPaidCents, partialIds, ...base } = row
      const child = applyDivision({ ...base, id: `PAG-${String(store.payableSequence).padStart(6, '0')}`, valueCents: amountCents, kind: 'normal', recurrence: null, groupId: null, installmentNumber: 1, installmentCount: 1, seriesId: null, seriesIndex: null, seriesCount: null, originalTotalCents: amountCents, previousId: null, inactive: false, attachments: [], payment: data, partialOf: row.id, createdAt: new Date().toISOString(), lastStatus: 'paid' }, division.paid)
      const dueBefore = row.dueDate
      Object.assign(row, applyDivision(row, division.balance), { valueCents: row.valueCents - amountCents, dueDate: balanceDueDate, partialPaidCents: (row.partialPaidCents || 0) + amountCents, partialIds: [...(row.partialIds || []), child.id] })
      row.lastStatus = payableStatus(row)
      store.payables.push(child)
      event(store, req.actor, 'created', child.id, { details: { valueCents: amountCents, dueDate: dueBefore, partialOf: row.id, text: `Baixa parcial de ${row.id}` } })
      event(store, req.actor, 'paid', child.id, { details: { ...data, partialOf: row.id } })
      for (const file of data.receipts) event(store, req.actor, 'attachment_added', child.id, { details: { name: file.name, receipt: true } })
      event(store, req.actor, 'partial_paid', row.id, { details: { partialId: child.id, valueCents: amountCents, balanceCents: row.valueCents, dueDateBefore: dueBefore, dueDateAfter: balanceDueDate, date: data.date, text: `Baixa parcial de ${money(amountCents)}; saldo de ${money(row.valueCents)} com vencimento em ${balanceDueDate.split('-').reverse().join('/')}` } })
      return { item: view(row, store), partial: view(child, store) }
    })
    res.status(201).json(result)
  }))
  router.post('/payables/:id/activation', handle(async (req, res) => { const item = await mutateStore((store) => { init(store); const row = find(store, req.params.id); if (!row.payment || typeof req.body.inactive !== 'boolean') fail('Somente contas pagas podem ser desativadas ou reativadas.'); if (req.body.inactive) assertNotReconciled(store, 'payable', row.id, 'desativar'); if (row.inactive !== req.body.inactive) { row.inactive = req.body.inactive; event(store, req.actor, row.inactive ? 'deactivated' : 'reactivated', row.id) } return row }); res.json({ item }) }))
  router.delete('/payables/:id', handle(async (req, res) => { const removed = await mutateStore((store) => { init(store); return removePayables(store, req.actor, find(store, req.params.id), req.query.scope === 'all') }); res.json({ ok: true, removed }) }))
  // Files up to the attachment limit (uploads.js): written to the disk first, then recorded; a record that is not saved removes its file.
  router.post('/payables/uploads', handle(async (req, res) => {
    const file = { id: randomUUID(), name: path.basename(clean(req.query.name, 200)), contentType: clean(req.query.type, 160) || 'application/octet-stream', userId: req.actor.id }
    if (!file.name) fail('Nome de arquivo inválido.')
    const received = await receiveFile(req, directory, file.id)
    if (!received) fail('Selecione um arquivo.')
    file.size = received.size
    await mutateStore((store) => { store.payableUploads ||= []; store.payableUploads.push(file) }).catch(async (error) => { await received.discard(); throw error }); res.status(201).json({ item: { id: file.id } })
  }))
  router.post('/payables/:id/files', handle(async (req, res) => {
    const file = { id: randomUUID(), name: path.basename(clean(req.query.name, 200)), contentType: clean(req.query.type, 160) || 'application/octet-stream' }
    if (!file.name) fail('Nome de arquivo inválido.')
    const received = await receiveFile(req, directory, file.id)
    if (!received) fail('Selecione um arquivo.')
    file.size = received.size
    await mutateStore((store) => { init(store); const row = find(store, req.params.id); attachable(row); row.attachments.push(file); event(store, req.actor, 'attachment_added', row.id, { details: { name: file.name } }) }).catch(async (error) => { await received.discard(); throw error }); res.status(201).json({ item: file })
  }))
  router.get('/payables/:id/files/:fileId', handle(async (req, res) => { const store = await readStore(); init(store); const row = find(store, req.params.id); const file = [...row.attachments, ...(row.payment?.receipts || [])].find((f) => f.id === req.params.fileId); if (!file) fail('Arquivo não encontrado.', 404); res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`); await sendStoredFile(res, path.join(directory, file.id)) }))
  router.delete('/payables/:id/files/:fileId', handle(async (req, res) => { await mutateStore((store) => { init(store); const row = find(store, req.params.id); attachable(row); const file = row.attachments.find((f) => f.id === req.params.fileId); if (!file) fail('Arquivo não encontrado.', 404); row.attachments = row.attachments.filter((f) => f.id !== file.id); event(store, req.actor, 'attachment_removed', row.id, { details: { name: file.name } }) }); res.json({ ok: true }) }))
  router.post('/payables/export', handle(async (req, res) => { const store = await sweep(); if (req.body.ids !== undefined && !Array.isArray(req.body.ids)) fail('Seleção inválida.'); const rows = req.body.id ? [find(store, req.body.id)] : filterPayables(views(store.payables, store), req.body.filters).filter((r) => !req.body.ids || req.body.ids.includes(r.id)); if (!['pdf', 'xlsx'].includes(req.body.format)) fail('Formato inválido.'); const variant = req.body.variant === 'summary' && req.body.format === 'xlsx' && !req.body.id ? 'summary' : 'full'; const data = report(rows, store, Boolean(req.body.id), req.body.filters, variant, req.body.format); const output = req.body.format === 'pdf' ? await exportPdf(data) : await exportWorkbook(data); res.setHeader('Content-Type', req.body.format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="gmac-contas-a-pagar${variant === 'summary' ? '-resumo' : ''}.${req.body.format}"`); res.send(Buffer.from(output)) }))
  router.get('/suppliers', handle(async (_req, res) => { res.json({ items: sortedByName((await readStore()).suppliers) }) }))
  for (const method of ['post', 'put']) router[method](method === 'post' ? '/suppliers' : '/suppliers/:id', handle(async (req, res) => { const item = await mutateStore((store) => {
    init(store); store.suppliers ||= []
    const fields = { name: clean(req.body.name, 120), document: String(req.body.document || '').replace(/\D/g, ''), email: clean(req.body.email, 160), phone: clean(req.body.phone, 30), notes: clean(req.body.notes, 1000) }
    if (!fields.name || ![11, 14].includes(fields.document.length)) fail('Informe nome e CPF/CNPJ com 11 ou 14 dígitos.')
    if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail('E-mail inválido.')
    if (store.suppliers.some((s) => s.id !== req.params.id && s.document === fields.document)) fail('Fornecedor já cadastrado.', 409)
    let row = store.suppliers.find((s) => s.id === req.params.id); if (method === 'put' && !row) fail('Fornecedor não encontrado.', 404)
    const before = row ? { ...row } : null
    if (!row) { row = { id: randomUUID(), createdAt: new Date().toISOString() }; store.suppliers.push(row) }
    Object.assign(row, fields); event(store, req.actor, before ? 'supplier_edited' : 'supplier_created', null, { details: { before, after: { ...row } } }); return row
  }); res.json({ item }) }))
  router.delete('/suppliers/:id', handle(async (req, res) => { await mutateStore((store) => { init(store); const row = (store.suppliers || []).find((s) => s.id === req.params.id); if (!row) fail('Fornecedor não encontrado.', 404); if (store.payables.some((r) => String(r.supplierId) === row.id)) fail('Existem contas vinculadas a este fornecedor.', 409); store.suppliers = store.suppliers.filter((s) => s.id !== row.id); event(store, req.actor, 'supplier_deleted', null, { details: row }) }); res.json({ ok: true }) }))
  router.sweep = sweep
  return router
}
