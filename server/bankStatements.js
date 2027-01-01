import express from 'express'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { dataDirectory } from './dataDirectory.js'
import { readStore, mutateStore } from './offers.js'
import { parseOfx, normalizeText, operationLabels, INTERNAL_OPERATIONS } from './ofx.js'
import { DAY, accountList, settlementMethods, settlementMethodFor, payableStatus, todayBahia } from './payableRules.js'
import { settlementBank } from './banks.js'
import { byId, once } from './byId.js'
import { derive, ensureLists } from './store.js'
import { lotRecords } from './settlementLots.js'
import { openInvoices } from './cardAccounts.js'
import { cardLabel } from './cardRules.js'

const directory = path.join(dataDirectory, 'bank-statements')
// The portal serves a single company; the scope keeps FITID keys from colliding if more companies are added.
export const companyScope = () => process.env.COMPANY_SCOPE || 'gmac'
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')
const dateLabel = (value) => value ? value.split('-').reverse().join('/') : ''
const init = (store) => { ensureLists(store, ['bankAccounts', 'bankImports', 'bankTransactions', 'bankBalances', 'bankConflicts', 'bankEvents', 'bankClosings', 'payables', 'receivables']); store.bankSettings ||= { dateToleranceDays: 3 } }
const transactionKey = (account, fitId) => [account.companyScope, account.bankId, account.accountId, fitId].join('|')
const daysBetween = (a, b) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / DAY)

// A movement is tied to one account or to a whole lot (server/settlementLots.js, `kind: 'lot'`): then `items` are the accounts
// of the lot, which stay locked like the one tied on its own. The lot cannot change while it is tied, so the list is exact.
const linkedRecords = (reconciliation) => !reconciliation ? [] : [{ kind: reconciliation.kind, id: reconciliation.recordId }, ...(reconciliation.items || [])]
const linksTo = (reconciliation, kind, id) => reconciliation?.kind === kind && reconciliation.recordId === id || Boolean(reconciliation?.items?.some((item) => item.kind === kind && item.id === id))
export function reconciledTransaction(store, kind, recordId) {
  return (store.bankTransactions || []).find((row) => linksTo(row.reconciliation, kind, recordId)) || null
}
// The ids of the accounts (payable or receivable) tied to a bank movement, for a list that asks it of each account.
// Kept until the movements change (derive in store.js).
const recordsOf = (kind) => (rows) => new Set((rows || []).flatMap((row) => linkedRecords(row.reconciliation)).filter((item) => item.kind === kind).map((item) => item.id))
const reconciledOf = { payable: recordsOf('payable'), receivable: recordsOf('receivable') }
export const reconciledRecords = (store, kind) => derive(store, 'bankTransactions', reconciledOf[kind])
// Everything already tied to a movement ("payable:PAG-000012", "lot:LOT-000003"), except to the one given.
const takenRecords = (store, except = null) => new Set(store.bankTransactions.filter((row) => row.reconciliation && row.id !== except).flatMap((row) => linkedRecords(row.reconciliation)).map((item) => `${item.kind}:${item.id}`))
// A lot is free when neither it nor any of its accounts is tied; a lot with a single account is offered as that account.
const lotFree = (record, taken) => !taken.has(`lot:${record.id}`) && !record.items.some((item) => taken.has(`${item.kind}:${item.id}`))
const lotLink = (record) => record.kind === 'lot' ? { items: record.items } : {}
export function assertNotReconciled(store, kind, recordId, action = 'alterar') {
  const row = reconciledTransaction(store, kind, recordId)
  if (row) fail(`Este registro está conciliado com a movimentação bancária de ${dateLabel(row.bankDate)} (${money(Math.abs(row.amountCents))}). Desfaça a conciliação antes de ${action}.`, 409)
}

const STOPWORDS = new Set(['LTDA', 'S', 'SA', 'A', 'DE', 'DA', 'DO', 'DOS', 'DAS', 'E', 'ME', 'EPP', 'EIRELI', 'CIA', 'I', 'C', 'P', 'L', 'T'])
const tokens = (value) => new Set(normalizeText(value).replace(/[^A-Z0-9 ]/g, ' ').split(' ').filter((word) => word.length > 1 && !STOPWORDS.has(word)))
export function nameSimilarity(a, b) {
  const left = tokens(a), right = tokens(b)
  if (!left.size || !right.size) return 0
  const shared = [...left].filter((word) => right.has(word)).length
  return shared / Math.min(left.size, right.size)
}

// The lots that paid the invoice of a card with more than one purchase: each purchase alone is not a movement of the bank.
function cardLots(store) {
  const counts = new Map()
  for (const row of store.payables) if (row.cardId && row.lotId) counts.set(row.lotId, (counts.get(row.lotId) || 0) + 1)
  return new Set((store.settlementLots || []).filter((lot) => lot.origin === 'card' && counts.get(lot.id) > 1).map((lot) => lot.id))
}
function financialRecords(store, kind) {
  // Both the settlement date (when there is one) and the due date are compared with the bank date.
  const dates = (settledOn, settledKind, dueDate) => [...(settledOn ? [{ date: settledOn, kind: settledKind }] : []), { date: dueDate, kind: 'vencimento' }]
  // `settledBy`: the bank movement whose reconciliation closing made the settlement, if it was made that way.
  const suppliers = kind === 'payable' ? byId(store.suppliers, (item) => String(item.id)) : null
  // `onInvoice`: on a credit card, where the bank only shows the payment of the whole invoice (its lot).
  const invoiceLots = kind === 'payable' ? cardLots(store) : null
  if (kind === 'payable') return store.payables.filter((row) => !row.inactive).map((row) => ({ ...(row.cardId && (!row.payment || invoiceLots.has(row.lotId)) ? { onInvoice: true } : {}), kind, id: row.id, name: row.supplierName, document: suppliers.get(String(row.supplierId))?.document || null, valueCents: row.payment ? row.payment.finalCents : row.valueCents, date: row.payment?.date || row.dueDate, dateKind: row.payment ? 'pagamento' : 'vencimento', dates: dates(row.payment?.date, 'pagamento', row.dueDate), description: row.description, settled: Boolean(row.payment), settledBy: row.payment?.reconciliation?.transactionId || null, bankId: row.payment?.bankId || null }))
  // An open receivable arrives in the bank net of the ISS the customer withholds, so that is the value compared.
  return store.receivables.filter((row) => !row.inactive).map((row) => ({ kind, id: row.id, name: row.customerName, document: row.customerDocument || null, valueCents: row.receipt ? row.receipt.finalCents : row.valueCents - (row.issCents || 0), date: row.receipt?.date || row.dueDate, dateKind: row.receipt ? 'recebimento' : 'vencimento', dates: dates(row.receipt?.date, 'recebimento', row.dueDate), description: row.description, settled: Boolean(row.receipt), settledBy: row.receipt?.reconciliation?.transactionId || null, bankId: row.receipt?.bankId || null }))
}

// The accounts of each kind by id, for the links of many movements: the list of accounts is put together once, not at each
// movement (2026-12-13: Conciliação bancária took more than 4 s doing it at each one).
function recordLookup(store) {
  const records = { payable: once(() => byId(financialRecords(store, 'payable'))), receivable: once(() => byId(financialRecords(store, 'receivable'))), lot: once(() => byId(lotRecords(store))) }
  return (kind, id) => records[kind]?.().get(id) || null
}
// What a movement can be tied to: the accounts of its side and the lots whose balance goes the same way.
const recordsFor = (store, kind) => [...financialRecords(store, kind).filter((record) => kind !== 'payable' || !record.onInvoice), ...lotRecords(store).filter((record) => record.items.length > 1 && record.direction === (kind === 'payable' ? 'out' : 'in'))]

// Closing a reconciliation settles the accounts it linked that were still open: date and value of the bank movement, the
// bank of the statement account and the way the money moved (from the bank's operation or chosen by the user). Undoing
// the link later reverses only a settlement made this way.
// (A lot has only accounts already settled: there is nothing of it to settle nor to reverse.)
const accountRow = (store, kind, id) => kind === 'lot' ? null : (kind === 'payable' ? store.payables : store.receivables).find((row) => row.id === id) || null
const settlementOf = (row, kind) => kind === 'payable' ? row.payment : row.receipt
function pushAccountEvent(store, actor, kind, type, accountId, details) {
  const list = kind === 'payable' ? (store.payableEvents ||= []) : (store.receivableEvents ||= [])
  list.push({ id: randomUUID(), at: new Date().toISOString(), type, accountId, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', ...details })
}
export function pendingSettlements(store, bankAccountId, month) {
  return store.bankTransactions.filter((row) => row.bankAccountId === bankAccountId && monthOf(row.bankDate) === month && row.reconciliation)
    .map((transaction) => ({ transaction, kind: transaction.reconciliation.kind, row: accountRow(store, transaction.reconciliation.kind, transaction.reconciliation.recordId) }))
    .filter((item) => item.row && !item.row.inactive && !settlementOf(item.row, item.kind))
}
function settleFromReconciliation(store, actor, closingId, { transaction, kind, row }, method, bank) {
  const amount = Math.abs(transaction.amountCents), issCents = kind === 'receivable' ? row.issCents || 0 : 0
  if (row.valueCents - issCents !== amount) fail(`${row.id}: o valor da conta não é mais igual ao da movimentação de ${dateLabel(transaction.bankDate)}. Desfaça a conciliação e confira.`, 409)
  const data = { date: transaction.bankDate, method, interestCents: 0, discountCents: 0, ...(kind === 'receivable' ? { issCents } : {}), finalCents: amount, note: `Baixa automática pelo encerramento da conciliação bancária ${closingId}.`, receipts: [], ...bank, reconciliation: { transactionId: transaction.id, closingId } }
  if (kind === 'payable') { row.payment = data; row.lastStatus = 'paid' } else { row.receipt = data; row.lastStatus = 'received' }
  pushAccountEvent(store, actor, kind, kind === 'payable' ? 'paid' : 'received', row.id, { details: { ...data, reconciliation: true } })
  return { kind, recordId: row.id, transactionId: transaction.id, method, finalCents: amount }
}
function reverseReconciliationSettlement(store, actor, transaction) {
  const { kind, recordId } = transaction.reconciliation
  const row = accountRow(store, kind, recordId), settlement = row && settlementOf(row, kind)
  if (!settlement || settlement.reconciliation?.transactionId !== transaction.id) return null
  const reason = `Estorno automático: a conciliação com a movimentação bancária de ${dateLabel(transaction.bankDate)} (${money(Math.abs(transaction.amountCents))}) foi desfeita.`
  pushAccountEvent(store, actor, kind, 'reversed', row.id, { reason, details: { [kind === 'payable' ? 'payment' : 'receipt']: settlement } })
  if (kind === 'payable') { row.payment = null; row.lastStatus = payableStatus(row) } else { row.receipt = null; row.lastStatus = row.dueDate < todayBahia() ? 'overdue' : 'pending' }
  return { kind, recordId: row.id, finalCents: settlement.finalCents, date: settlement.date }
}

// Undoes the link of a movement (reversing the settlement its closing made, if any) and records it; returns the reversal.
function unlinkTransaction(store, actor, row, details = {}) {
  const reversed = reverseReconciliationSettlement(store, actor, row)
  event(store, actor, 'unreconciled', { transactionId: row.id, fitId: row.fitId, details: { ...row.reconciliation, reversed, ...details } })
  row.reconciliation = null
  return reversed
}
// The bank of Cadastros > Bancos behind an account of the statements: the one chosen on the screen or, without a
// choice, the registered bank whose branch and account are the digits of the OFX account (leading zeros ignored).
const digitsOf = (value) => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '')
export function registeredBankFor(store, account) {
  const banks = store.banks || []
  if (!account) return null
  if (account.registryBankId) return banks.find((bank) => bank.id === account.registryBankId) || null
  const ofx = digitsOf(account.accountId), ofxBranch = digitsOf(account.branchId)
  const matches = banks.filter((bank) => {
    const number = digitsOf(bank.account), agency = digitsOf(bank.agency)
    if (!number) return false
    const full = digitsOf(`${bank.agency || ''}${bank.account}`)
    return ofx === number || ofx === full || ofx.endsWith(number) && (!agency || ofxBranch === agency || ofx.startsWith(agency))
  })
  return matches.length === 1 ? matches[0] : null
}

// Evidence ladder: value is always exact; document, name and date only add confidence. Nothing is chosen automatically.
// Same CPF/CNPJ with a date outside the tolerance (up to 90 days) is still offered, as the weakest level, for the user to check.
const OUTSIDE_TOLERANCE_DAYS = 90
// `records`: the accounts of the kind, when whoever calls already has them (many movements in a row).
export function reconciliationCandidates(store, transaction, toleranceDays = store.bankSettings?.dateToleranceDays ?? 3, records = null) {
  const kind = transaction.direction === 'out' ? 'payable' : transaction.direction === 'in' ? 'receivable' : null
  if (!kind) return { kind, candidates: [], ambiguous: false, toleranceDays }
  const amount = Math.abs(transaction.amountCents)
  // With "considerar o banco", records settled through another bank are left out; the ones still without a bank stay.
  const matchBank = Boolean(store.bankSettings?.matchBank)
  const bank = matchBank ? registeredBankFor(store, store.bankAccounts.find((row) => row.id === transaction.bankAccountId)) : null
  const taken = takenRecords(store, transaction.id)
  const candidates = []
  for (const record of records || recordsFor(store, kind)) {
    if (record.valueCents !== amount || (record.kind === 'lot' ? !lotFree(record, taken) : taken.has(`${kind}:${record.id}`))) continue
    if (bank && record.bankId && record.bankId !== bank.id) continue
    const nearest = record.dates.map((item) => ({ ...item, days: daysBetween(item.date, transaction.bankDate) })).sort((a, b) => a.days - b.days)[0]
    const days = nearest.days
    const documentMatch = Boolean(transaction.counterpartyDocument && record.document && record.document === transaction.counterpartyDocument)
    const similarity = transaction.counterpartyName ? Math.max(0, ...(record.names || [record.name]).map((name) => nameSimilarity(transaction.counterpartyName, name))) : 0
    const level = documentMatch && days === 0 ? 1 : documentMatch && days <= toleranceDays ? 2 : similarity >= 0.6 && days <= toleranceDays ? 3 : days === 0 ? 4 : documentMatch && days <= OUTSIDE_TOLERANCE_DAYS ? 5 : null
    if (!level) continue
    const reasons = [`Valor exato: ${money(amount)}`]
    if (documentMatch) reasons.push(`${record.document.length === 14 ? 'CNPJ' : 'CPF'} coincide com o histórico bancário`)
    if (!documentMatch && similarity >= 0.6) reasons.push(`Nome semelhante: "${transaction.counterpartyName}" × "${record.name}"`)
    if (bank) reasons.push(record.bankId ? `Baixa registrada no mesmo banco (${bank.name})` : 'Sem banco registrado na baixa')
    reasons.push(days === 0 ? `Mesma data de ${nearest.kind}` : level === 5 ? `Data de ${nearest.kind} a ${days} dias do banco, fora da tolerância de ${toleranceDays}: confira antes de conciliar` : `Data de ${nearest.kind} a ${days} dia${days === 1 ? '' : 's'} (tolerância de ${toleranceDays})`)
    const { dates: _dates, names: _names, items: _items, direction: _direction, onInvoice: _onInvoice, ...summary } = record
    candidates.push({ ...summary, date: nearest.date, dateKind: nearest.kind, level, strength: { 1: 'Forte', 2: 'Boa', 3: 'Média', 4: 'Fraca', 5: 'Conferir data' }[level], days, reasons })
  }
  candidates.sort((a, b) => a.level - b.level || a.days - b.days || a.id.localeCompare(b.id))
  const best = candidates[0]?.level
  return { kind, candidates, ambiguous: candidates.filter((row) => row.level === best).length > 1, toleranceDays, matchBank, bankName: bank?.name || null, bankUnlinked: matchBank && !bank }
}

// The statement balance warning only appears above R$ 10,00 (company's choice); the difference itself stays in the validation.
const DIVERGENCE_WARNING_CENTS = 1000
// Stored warnings stay complete for audit; this is what the screens show. A header declaring another encoding over valid UTF-8 changes nothing for the user.
export function visibleWarnings(item) {
  return (item.warnings || []).filter((row) => row.code !== 'encoding-mismatch' && (row.code !== 'balance-divergence' || Math.abs(item.validation?.differenceCents || 0) > DIVERGENCE_WARNING_CENTS))
}

function snapshot(row) { return { bankDate: row.bankDate, amountCents: row.amountCents, memo: row.memo } }
function event(store, actor, type, details = {}) { store.bankEvents.push({ id: randomUUID(), at: new Date().toISOString(), type, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', ...details }) }

export function applyImport(store, parsed, file, actor) {
  init(store)
  const scope = companyScope()
  const { statement } = parsed
  let account = store.bankAccounts.find((row) => row.companyScope === scope && row.bankId === statement.bankId && row.accountId === statement.accountId)
  if (!account) {
    account = { id: randomUUID(), companyScope: scope, bankId: statement.bankId, branchId: statement.branchId, accountId: statement.accountId, accountType: statement.accountType, currency: statement.currency, createdAt: new Date().toISOString() }
    store.bankAccounts.push(account)
  }
  store.bankImportSequence = (store.bankImportSequence || 0) + 1
  const importId = `EXT-${String(store.bankImportSequence).padStart(6, '0')}`
  const counts = { records: parsed.records.length, transactions: parsed.transactions.length, balances: parsed.balances.length, credits: parsed.validation.creditCount, debits: parsed.validation.debitCount, new: 0, existing: 0, conflicts: 0, duplicatesInFile: 0, invalid: parsed.records.length - parsed.transactions.length - parsed.balances.length, balancesNew: 0, balancesExisting: 0 }
  const transactions = new Map(store.bankTransactions.map((row) => [row.key, row]))
  const balances = new Map(store.bankBalances.map((row) => [row.key, row]))
  const inFile = new Map()
  const conflict = (key, existing, incoming, collection) => {
    const fields = ['bankDate', 'amountCents', 'memo'].filter((field) => existing[field] !== incoming[field])
    const open = store.bankConflicts.find((row) => row.key === key && row.status === 'open' && JSON.stringify(row.incoming) === JSON.stringify(snapshot(incoming)))
    if (!open) store.bankConflicts.push({ id: randomUUID(), key, collection, bankAccountId: account.id, fitId: incoming.fitId, importId, existingId: existing.id || null, existing: snapshot(existing), incoming: snapshot(incoming), fields, status: 'open', at: new Date().toISOString() })
    counts.conflicts++
  }
  for (const row of parsed.transactions) {
    const key = transactionKey(account, row.fitId)
    const sameFile = inFile.get(key)
    if (sameFile) { if (JSON.stringify(snapshot(sameFile)) === JSON.stringify(snapshot(row))) counts.duplicatesInFile++; else conflict(key, sameFile, row, 'transaction'); continue }
    inFile.set(key, row)
    const existing = transactions.get(key)
    if (existing) {
      if (JSON.stringify(snapshot(existing)) === JSON.stringify(snapshot(row))) { counts.existing++; if (!existing.importIds.includes(importId)) existing.importIds.push(importId) }
      else conflict(key, existing, row, 'transaction')
      continue
    }
    const created = { id: randomUUID(), key, companyScope: scope, bankAccountId: account.id, importId, importIds: [importId], position: row.position, fitId: row.fitId, checkNum: row.checkNum, trnType: row.trnType, postedRaw: row.postedRaw, bankDate: row.bankDate, postedTime: row.posted.time, postedOffset: row.posted.offset, amountCents: row.amountCents, direction: row.direction, typeConsistency: row.consistency, memo: row.memo, normalizedMemo: row.normalizedMemo, operationType: row.operationType, counterpartyName: row.counterpartyName, counterpartyNameNormalized: row.counterpartyName ? normalizeText(row.counterpartyName) : null, counterpartyReference: row.counterpartyReference, counterpartyDocument: row.counterpartyDocument, documentType: row.documentType, raw: row.raw, reconciliation: null, createdAt: new Date().toISOString() }
    store.bankTransactions.push(created); transactions.set(key, created); counts.new++
  }
  for (const row of parsed.balances) {
    const key = transactionKey(account, row.fitId)
    const existing = balances.get(key)
    if (existing) {
      if (JSON.stringify(snapshot(existing)) === JSON.stringify(snapshot(row))) { counts.balancesExisting++; if (!existing.importIds.includes(importId)) existing.importIds.push(importId) }
      else conflict(key, existing, row, 'balance')
      continue
    }
    const created = { id: randomUUID(), key, bankAccountId: account.id, importId, importIds: [importId], position: row.position, fitId: row.fitId, checkNum: row.checkNum, trnType: row.trnType, kind: row.kind, postedRaw: row.postedRaw, bankDate: row.bankDate, amountCents: row.amountCents, memo: row.memo, raw: row.raw }
    store.bankBalances.push(created); balances.set(key, created); counts.balancesNew++
  }
  const warnings = parsed.warnings.map((warning) => ({ ...warning, level: 'info' }))
  const { validation } = parsed
  if (validation.differenceCents) warnings.unshift({ code: 'balance-divergence', level: 'warning', message: `Divergência de saldo do extrato: ${money(Math.abs(validation.differenceCents))}.`, detail: `Saldo informado pelo banco (LEDGERBAL) ${money(validation.ledgerCents)} − saldo calculado pelas movimentações ${money(validation.computedFinalCents)} = ${money(validation.differenceCents)}. Nenhum lançamento de ajuste foi criado.` })
  // Some banks (Sicoob) send no balance records at all, only the final LEDGERBAL: that is the format, not a fault of the file.
  if (validation.openingCents == null) warnings.push(parsed.balances.length ? { code: 'no-opening-balance', level: 'warning', message: 'O extrato não traz o registro SALDO ANTERIOR; os saldos diários não puderam ser validados.' } : { code: 'no-opening-balance', level: 'info', message: 'Este banco não envia saldo anterior nem saldos diários no OFX; o fechamento por dia não pode ser conferido, só o saldo final informado.' })
  for (const day of validation.days.filter((row) => row.matches === false)) warnings.push({ code: 'daily-balance-divergence', level: 'warning', message: `Saldo do dia ${dateLabel(day.date)}: calculado ${money(day.closingCents)}, informado ${money(day.reportedCents)}.` })
  if (counts.conflicts) warnings.push({ code: 'conflicts', level: 'warning', message: `${counts.conflicts} registro${counts.conflicts === 1 ? '' : 's'} com FITID já importado e dados diferentes. Nada foi substituído; confira os conflitos.` })
  const sameFile = store.bankImports.filter((row) => row.fileSha256 === file.sha256).map((row) => row.id)
  const record = { id: importId, bankAccountId: account.id, fileName: file.name, fileSha256: file.sha256, fileSize: file.size, sameFileImportIds: sameFile, encoding: parsed.encoding, header: parsed.header, period: { start: parsed.statement.start, end: parsed.statement.end }, ledgerBalance: statement.ledgerBalance, availableBalance: statement.availableBalance, counts, validation, warnings, importedAt: new Date().toISOString(), userId: actor?.id ?? null, userName: actor?.name || 'Sistema' }
  store.bankImports.push(record)
  event(store, actor, 'imported', { importId, details: { fileName: file.name, new: counts.new, existing: counts.existing, conflicts: counts.conflicts } })
  return record
}

function transactionView(store, row, recordOf = recordLookup(store)) {
  const reconciliation = row.reconciliation && { ...row.reconciliation, record: recordOf(row.reconciliation.kind, row.reconciliation.recordId) }
  return { ...row, operationLabel: operationLabels[row.operationType] || row.operationType, reconciliation }
}

// Closing of a reconciliation: one per bank account and month. Closed, the links of that month are locked; reopening (with a
// reason) unlocks them until it is closed again; deleting removes only the closing record, the links stay.
export const monthOf = (date) => String(date || '').slice(0, 7)
export const monthLabel = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const closingFor = (store, bankAccountId, month) => (store.bankClosings || []).find((row) => row.bankAccountId === bankAccountId && row.month === month) || null
export function assertMonthOpen(store, transaction) {
  const closing = closingFor(store, transaction.bankAccountId, monthOf(transaction.bankDate))
  if (closing?.status === 'closed') fail(`A conciliação de ${monthLabel(closing.month)} desta conta está encerrada (${closing.id}). Reabra para alterar.`, 409)
}
export function closingSnapshot(store, bankAccountId, month) {
  const rows = store.bankTransactions.filter((row) => row.bankAccountId === bankAccountId && monthOf(row.bankDate) === month).sort((a, b) => a.bankDate.localeCompare(b.bankDate) || (a.position ?? 0) - (b.position ?? 0))
  const recordOf = recordLookup(store)
  const items = rows.map((row) => {
    const view = transactionView(store, row, recordOf)
    return { transactionId: row.id, fitId: row.fitId, bankDate: row.bankDate, amountCents: row.amountCents, direction: row.direction, memo: row.memo, counterpartyName: row.counterpartyName, operationType: row.operationType, operationLabel: view.operationLabel, reconciliation: row.reconciliation ? { kind: row.reconciliation.kind, recordId: row.reconciliation.recordId, recordName: view.reconciliation.record?.name || null, automatic: Boolean(row.reconciliation.automatic) } : null }
  })
  const open = items.filter((row) => !row.reconciliation && row.direction !== 'zero')
  const sum = (list) => list.reduce((total, row) => total + row.amountCents, 0)
  // Applications and redemptions of the company's own investment need no link, so they do not ask for a justification.
  const internal = open.filter((row) => INTERNAL_OPERATIONS.has(row.operationType))
  return { items, summary: { movements: items.length, reconciled: items.filter((row) => row.reconciliation).length, pending: open.length - internal.length, internal: internal.length, creditsCents: sum(items.filter((row) => row.amountCents > 0)), debitsCents: -sum(items.filter((row) => row.amountCents < 0)), pendingCents: open.filter((row) => !internal.includes(row)).reduce((total, row) => total + Math.abs(row.amountCents), 0) } }
}
// Movements imported into a closed month after it was closed are pointed out on the closing.
function closingView(store, closing) {
  const known = new Set(closing.items.map((row) => row.transactionId))
  const added = store.bankTransactions.filter((row) => row.bankAccountId === closing.bankAccountId && monthOf(row.bankDate) === closing.month && !known.has(row.id)).length
  return { ...closing, monthLabel: monthLabel(closing.month), addedAfterClose: added }
}

export default function createBankStatementsRouter(accounts, requireAdmin) {
  const router = express.Router()
  router.use('/bank-statements', requireAdmin, async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (fn) => async (req, res, next) => { try { await fn(req, res) } catch (error) { next(error) } }
  router.get('/bank-statements', handle(async (_req, res) => {
    const store = await readStore(); init(store)
    const recordOf = recordLookup(store)
    res.json({ accounts: store.bankAccounts.map((row) => ({ ...row, registeredBank: registeredBankFor(store, row) })), banks: store.banks || [], imports: [...store.bankImports].reverse().map(({ header, ...row }) => ({ ...row, warnings: visibleWarnings(row) })), transactions: store.bankTransactions.map((row) => transactionView(store, row, recordOf)), balances: store.bankBalances, conflicts: store.bankConflicts, closings: [...store.bankClosings].sort((a, b) => b.month.localeCompare(a.month) || a.id.localeCompare(b.id)).map((row) => closingView(store, row)), settings: store.bankSettings, operationLabels })
  }))
  router.post('/bank-statements/import', express.raw({ type: 'application/octet-stream', limit: '10mb' }), handle(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) fail('Selecione um arquivo OFX com até 10 MB.')
    const name = path.basename(String(req.query.name || 'extrato.ofx')).slice(0, 200)
    let parsed
    try { parsed = parseOfx(req.body) } catch (error) { fail(error.status ? error.message : `Não foi possível ler o arquivo OFX: ${error.message}`) }
    const file = { name, size: req.body.length, sha256: createHash('sha256').update(req.body).digest('hex') }
    const record = await mutateStore(async (store) => {
      const result = applyImport(store, parsed, file, req.actor)
      await mkdir(directory, { recursive: true })
      await writeFile(path.join(directory, `${result.id}.ofx`), req.body)
      return result
    })
    res.status(201).json({ item: { ...record, warnings: visibleWarnings(record) } })
  }))
  router.put('/bank-statements/settings', handle(async (req, res) => {
    const days = req.body.dateToleranceDays === undefined ? undefined : Number(req.body.dateToleranceDays)
    if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 30)) fail('Informe uma tolerância de 0 a 30 dias.')
    if (req.body.matchBank !== undefined && typeof req.body.matchBank !== 'boolean') fail('Informe se a conciliação considera o banco.')
    const settings = await mutateStore((store) => {
      init(store)
      const before = { ...store.bankSettings }
      if (days !== undefined) store.bankSettings.dateToleranceDays = days
      if (req.body.matchBank !== undefined) store.bankSettings.matchBank = req.body.matchBank
      event(store, req.actor, 'settings', { details: { before: before.dateToleranceDays, after: store.bankSettings.dateToleranceDays, matchBankBefore: Boolean(before.matchBank), matchBank: Boolean(store.bankSettings.matchBank) } })
      return store.bankSettings
    })
    res.json({ settings })
  }))
  // Which registered bank an account of the statements is; empty goes back to the automatic match by branch and account.
  router.put('/bank-statements/accounts/:id/bank', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const account = store.bankAccounts.find((row) => row.id === req.params.id)
      if (!account) fail('Conta do extrato não encontrada.', 404)
      const bankId = req.body.bankId ? String(req.body.bankId) : null
      if (bankId && !(store.banks || []).some((bank) => bank.id === bankId)) fail('Banco não encontrado no cadastro.')
      account.registryBankId = bankId
      event(store, req.actor, 'account_bank', { details: { bankAccountId: account.id, bankId } })
      return { ...account, registeredBank: registeredBankFor(store, account) }
    })
    res.json({ item })
  }))
  router.get('/bank-statements/transactions/:id/candidates', handle(async (req, res) => {
    const store = await readStore(); init(store)
    const row = store.bankTransactions.find((item) => item.id === req.params.id)
    if (!row) fail('Movimentação não encontrada.', 404)
    // The invoice of a card with this value that nobody paid in the portal yet: its payment is recorded first, in Cartões.
    const invoices = row.direction === 'out' ? openInvoices(store).filter((invoice) => invoice.openCents === Math.abs(row.amountCents)).map((invoice) => ({ cardId: invoice.cardId, card: cardLabel(invoice.card), month: invoice.month, dueDate: invoice.dueDate })) : []
    res.json({ ...reconciliationCandidates(store, row), invoices })
  }))
  router.post('/bank-statements/transactions/:id/reconcile', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const row = store.bankTransactions.find((entry) => entry.id === req.params.id)
      if (!row) fail('Movimentação não encontrada.', 404)
      if (row.reconciliation) fail('Esta movimentação já está conciliada.', 409)
      assertMonthOpen(store, row)
      const kind = row.direction === 'out' ? 'payable' : row.direction === 'in' ? 'receivable' : null
      if (!kind || ![kind, 'lot'].includes(req.body.kind)) fail(row.direction === 'out' ? 'Saídas só podem ser conciliadas com contas a pagar.' : 'Entradas só podem ser conciliadas com contas a receber.')
      const target = req.body.kind === 'lot' ? 'lot' : kind
      const record = (target === 'lot' ? lotRecords(store) : financialRecords(store, kind)).find((entry) => entry.id === req.body.recordId)
      if (!record) fail(target === 'lot' ? 'Lote não encontrado ou sem lançamentos.' : 'Registro financeiro não encontrado ou desativado.', 404)
      if (record.onInvoice) fail(record.settled ? `${record.id} foi paga com a fatura do cartão: concilie o lote da fatura.` : `${record.id} está em um cartão de crédito: pague a fatura em Cartões e concilie o lote da fatura.`, 409)
      if (record.valueCents !== Math.abs(row.amountCents) || target === 'lot' && record.direction !== row.direction) fail('A conciliação exige valor exato. Para conciliar vários lançamentos com uma movimentação, reúna-os em um lote.', 409)
      const other = reconciledTransaction(store, target, record.id)
      if (other) fail(`Este registro já está conciliado com a movimentação de ${dateLabel(other.bankDate)}.`, 409)
      if (target === 'lot') {
        const taken = takenRecords(store), tied = record.items.filter((item) => taken.has(`${item.kind}:${item.id}`)).map((item) => item.id)
        if (tied.length) fail(`O ${record.name} tem lançamentos já conciliados separadamente (${accountList(tied)}). Desfaça essas conciliações antes.`, 409)
      }
      const evidence = reconciliationCandidates(store, row).candidates.find((entry) => entry.kind === target && entry.id === record.id)
      row.reconciliation = { kind: target, recordId: record.id, ...lotLink(record), level: evidence?.level ?? null, reasons: evidence?.reasons || [`Valor exato: ${money(record.valueCents)}`, 'Vínculo confirmado manualmente'], at: new Date().toISOString(), userId: req.actor.id, userName: req.actor.name }
      event(store, req.actor, 'reconciled', { transactionId: row.id, fitId: row.fitId, details: { kind: target, recordId: record.id, ...lotLink(record) } })
      return transactionView(store, row)
    })
    res.json({ item })
  }))
  // "Conciliar tudo": every open movement is tied to a free record of the exact same value. Among several, the strongest
  // evidence wins, then the nearest date; each record is used once, and earlier movements choose first. Applications and
  // redemptions of the company's own investment (RDC) are left out: a same-value bill would be a coincidence.
  router.post('/bank-statements/reconcile-all', handle(async (req, res) => {
    const result = await mutateStore((store) => {
      init(store)
      const at = new Date().toISOString(), items = []
      const taken = takenRecords(store)
      const records = { payable: recordsFor(store, 'payable'), receivable: recordsFor(store, 'receivable') }, recordOf = recordLookup(store)
      const free = (record) => record.kind === 'lot' ? lotFree(record, taken) : !taken.has(`${record.kind}:${record.id}`)
      const locked = (row) => closingFor(store, row.bankAccountId, monthOf(row.bankDate))?.status === 'closed'
      const open = store.bankTransactions.filter((row) => !row.reconciliation && ['in', 'out'].includes(row.direction) && !INTERNAL_OPERATIONS.has(row.operationType) && !locked(row)).sort((a, b) => a.bankDate.localeCompare(b.bankDate) || (a.position ?? 0) - (b.position ?? 0))
      for (const row of open) {
        const kind = row.direction === 'out' ? 'payable' : 'receivable', amount = Math.abs(row.amountCents)
        const evidence = reconciliationCandidates(store, row, undefined, records[kind]).candidates[0]
        const nearest = (record) => Math.min(...record.dates.map((item) => daysBetween(item.date, row.bankDate)))
        const record = evidence ? records[kind].find((entry) => entry.kind === evidence.kind && entry.id === evidence.id) : records[kind].filter((entry) => entry.valueCents === amount && free(entry)).sort((a, b) => nearest(a) - nearest(b) || a.id.localeCompare(b.id))[0]
        if (!record) continue
        for (const item of linkedRecords({ kind: record.kind, recordId: record.id, ...lotLink(record) })) taken.add(`${item.kind}:${item.id}`)
        row.reconciliation = { kind: record.kind, recordId: record.id, ...lotLink(record), level: evidence?.level ?? null, reasons: evidence?.reasons || [`Valor exato: ${money(amount)}`, 'Conciliado por "Conciliar tudo" pelo valor'], at, userId: req.actor.id, userName: req.actor.name, automatic: true }
        event(store, req.actor, 'reconciled', { transactionId: row.id, fitId: row.fitId, details: { kind: record.kind, recordId: record.id, ...lotLink(record), bulk: true } })
        items.push(transactionView(store, row, recordOf))
      }
      return items
    })
    res.json({ items: result })
  }))
  router.delete('/bank-statements/transactions/:id/reconcile', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const row = store.bankTransactions.find((entry) => entry.id === req.params.id)
      if (!row) fail('Movimentação não encontrada.', 404)
      if (!row.reconciliation) fail('Esta movimentação não está conciliada.', 409)
      assertMonthOpen(store, row)
      const reversed = unlinkTransaction(store, req.actor, row)
      return { item: transactionView(store, row), reversed }
    })
    res.json(item)
  }))
  // "Desconciliar tudo": undoes every link of the account in the month shown (or in all its months), except the months
  // whose reconciliation is closed. Settlements made by a closing are reversed, as when undoing one link.
  router.post('/bank-statements/unreconcile-all', handle(async (req, res) => {
    const month = req.body.month ? String(req.body.month) : null
    if (month && !/^\d{4}-\d{2}$/.test(month)) fail('Mês inválido.')
    const result = await mutateStore((store) => {
      init(store)
      if (!store.bankAccounts.some((row) => row.id === req.body.bankAccountId)) fail('Conta do extrato não encontrada.', 404)
      const locked = (row) => closingFor(store, row.bankAccountId, monthOf(row.bankDate))?.status === 'closed'
      const rows = store.bankTransactions.filter((row) => row.bankAccountId === req.body.bankAccountId && row.reconciliation && (!month || monthOf(row.bankDate) === month))
      const open = rows.filter((row) => !locked(row))
      const reversed = open.map((row) => unlinkTransaction(store, req.actor, row, { bulk: true })).filter(Boolean)
      return { undone: open.length, reversed, skipped: rows.length - open.length }
    })
    res.json(result)
  }))
  // Removes a batch imported by mistake: its movements leave the reconciliation (links undone, settlements made by a
  // closing reversed). A movement that also came in another batch stays, tied to that batch. A month whose
  // reconciliation is closed has to be reopened first. The audit keeps what was removed.
  router.delete('/bank-statements/imports/:id', handle(async (req, res) => {
    const result = await mutateStore((store) => {
      init(store)
      const batch = store.bankImports.find((row) => row.id === req.params.id)
      if (!batch) fail('Lote não encontrado.', 404)
      const only = (row) => { const ids = row.importIds || [row.importId]; return ids.length === 1 && ids[0] === batch.id }
      const removed = store.bankTransactions.filter(only), removedBalances = store.bankBalances.filter(only)
      const closed = [...new Set(removed.filter((row) => closingFor(store, row.bankAccountId, monthOf(row.bankDate))?.status === 'closed').map((row) => monthOf(row.bankDate)))]
      if (closed.length) fail(`A conciliação de ${closed.map(monthLabel).join(', ')} está encerrada com movimentações deste lote. Reabra antes de excluir o lote.`, 409)
      const linked = removed.filter((row) => row.reconciliation), unlinked = linked.length
      const reversed = linked.map((row) => unlinkTransaction(store, req.actor, row, { importRemoved: batch.id })).filter(Boolean)
      const gone = new Set([...removed, ...removedBalances].map((row) => row.id))
      for (const row of [...store.bankTransactions, ...store.bankBalances]) {
        if (gone.has(row.id) || !(row.importIds || []).includes(batch.id)) continue
        row.importIds = row.importIds.filter((id) => id !== batch.id)
        if (row.importId === batch.id) row.importId = row.importIds[0]
      }
      store.bankTransactions = store.bankTransactions.filter((row) => !gone.has(row.id))
      store.bankBalances = store.bankBalances.filter((row) => !gone.has(row.id))
      store.bankConflicts = store.bankConflicts.filter((row) => row.importId !== batch.id && !gone.has(row.existingId))
      store.bankImports = store.bankImports.filter((row) => row.id !== batch.id)
      // The account goes too when nothing of it is left (no batch and no closing).
      const account = store.bankAccounts.find((row) => row.id === batch.bankAccountId)
      if (account && !store.bankImports.some((row) => row.bankAccountId === account.id) && !store.bankClosings.some((row) => row.bankAccountId === account.id)) store.bankAccounts = store.bankAccounts.filter((row) => row !== account)
      event(store, req.actor, 'import_removed', { importId: batch.id, details: { fileName: batch.fileName, removed: removed.length, unlinked, reversed } })
      return { id: batch.id, fileName: batch.fileName, removed: removed.length, unlinked, reversed }
    })
    await rm(path.join(directory, `${result.id}.ofx`), { force: true }).catch(() => {})
    res.json(result)
  }))
  // Closes (or closes again, after a reopening) the reconciliation of an account in a month, keeping a picture of every movement.
  router.post('/bank-statements/closings', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const account = store.bankAccounts.find((row) => row.id === req.body.bankAccountId)
      if (!account) fail('Conta bancária não encontrada.', 404)
      const month = String(req.body.month || '')
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('Informe o mês da conciliação.')
      if (!closingSnapshot(store, account.id, month).items.length) fail(`Não há movimentações desta conta em ${monthLabel(month)}.`)
      const note = String(req.body.note ?? '').trim().slice(0, 2000)
      const at = new Date().toISOString(), by = { userId: req.actor.id, userName: req.actor.name }
      let closing = closingFor(store, account.id, month)
      if (closing?.status === 'closed') fail(`A conciliação de ${monthLabel(month)} já está encerrada (${closing.id}).`, 409)
      // The linked accounts still open are settled now, before the picture of the month is taken.
      const toSettle = pendingSettlements(store, account.id, month)
      const chosen = req.body.methods && typeof req.body.methods === 'object' ? req.body.methods : {}
      const methods = toSettle.map(({ transaction }) => settlementMethodFor(transaction.operationType) || chosen[transaction.id])
      const missing = methods.filter((method) => !Object.hasOwn(settlementMethods, method || '')).length
      if (missing) fail(`Escolha a forma de pagamento ou recebimento de ${missing} baixa${missing === 1 ? '' : 's'} que o extrato não informa.`)
      const bank = registeredBankFor(store, account)
      if (toSettle.length && !bank && (store.banks || []).length) fail('Esta conta do extrato não está ligada a um banco de Cadastros > Bancos. Escolha o banco da conta antes de encerrar, para que as baixas fiquem registradas nele.')
      if (!closing) {
        store.bankClosingSequence = (store.bankClosingSequence || 0) + 1
        closing = { id: `CON-${String(store.bankClosingSequence).padStart(6, '0')}`, bankAccountId: account.id, month, version: 0, history: [] }
        store.bankClosings.push(closing)
      }
      const settlements = toSettle.map((item, index) => settleFromReconciliation(store, req.actor, closing.id, item, methods[index], settlementBank(store, bank?.id ?? '')))
      // The way chosen for an operation the statement does not explain (débito automático, tarifa...) comes filled in next time.
      toSettle.forEach(({ transaction }, index) => { if (!settlementMethodFor(transaction.operationType)) (store.bankSettings.operationMethods ||= {})[transaction.operationType] = methods[index] })
      const { items, summary } = closingSnapshot(store, account.id, month)
      if (summary.pending && note.length < 10) fail(`Há ${summary.pending} movimentaç${summary.pending === 1 ? 'ão' : 'ões'} sem conciliação. Explique as pendências (mínimo de 10 caracteres) para encerrar.`)
      summary.settled = settlements.length
      Object.assign(closing, { status: 'closed', version: closing.version + 1, note, summary, items, settlements: [...(closing.settlements || []), ...settlements.map((row) => ({ ...row, at }))], closedAt: at, ...by })
      closing.history.push({ type: closing.version === 1 ? 'closed' : 'reclosed', at, ...by, note, summary })
      event(store, req.actor, 'closing_closed', { closingId: closing.id, details: { month, version: closing.version, ...summary } })
      return closingView(store, closing)
    })
    res.json({ item })
  }))
  router.post('/bank-statements/closings/:id/reopen', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const closing = store.bankClosings.find((row) => row.id === req.params.id)
      if (!closing) fail('Conciliação não encontrada.', 404)
      if (closing.status !== 'closed') fail('Esta conciliação já está reaberta.', 409)
      const reason = String(req.body.reason ?? '').trim().slice(0, 1000)
      if (reason.length < 10) fail('Informe o motivo da reabertura (mínimo de 10 caracteres).')
      const at = new Date().toISOString()
      Object.assign(closing, { status: 'reopened', reopenedAt: at, reopenedBy: req.actor.name, reopenReason: reason })
      closing.history.push({ type: 'reopened', at, userId: req.actor.id, userName: req.actor.name, reason })
      event(store, req.actor, 'closing_reopened', { closingId: closing.id, details: { month: closing.month, reason } })
      return closingView(store, closing)
    })
    res.json({ item })
  }))
  router.delete('/bank-statements/closings/:id', handle(async (req, res) => {
    await mutateStore((store) => {
      init(store)
      const closing = store.bankClosings.find((row) => row.id === req.params.id)
      if (!closing) fail('Conciliação não encontrada.', 404)
      store.bankClosings = store.bankClosings.filter((row) => row.id !== closing.id)
      // The audit keeps what was deleted; the links of the movements are not touched.
      event(store, req.actor, 'closing_deleted', { closingId: closing.id, details: { month: closing.month, status: closing.status, version: closing.version, summary: closing.summary, history: closing.history } })
    })
    res.json({ ok: true })
  }))
  router.post('/bank-statements/conflicts/:id/review', handle(async (req, res) => {
    const item = await mutateStore((store) => {
      init(store)
      const row = store.bankConflicts.find((entry) => entry.id === req.params.id)
      if (!row) fail('Conflito não encontrado.', 404)
      row.status = 'reviewed'; row.reviewedAt = new Date().toISOString(); row.reviewedBy = req.actor.name
      event(store, req.actor, 'conflict_reviewed', { conflictId: row.id, fitId: row.fitId })
      return row
    })
    res.json({ item })
  }))
  return router
}
