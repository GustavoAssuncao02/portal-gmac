import { fold } from './filterValues.js'
import { asksSettled, financeMatcher } from './financeFilterRules.js'
import { personChoices } from './recordAuthors.js'

export const DAY = 86400000
// Número da nota fiscal (2026-12-04): every import of notes, Pagar and Receber, keeps only its digits, without the zeros
// on the left ("000.004.955" → "4955"); a number without any digit (as "S/N") stays as typed.
export function invoiceNumber(value) {
  const text = String(value ?? '').trim()
  return /\d/.test(text) ? text.replace(/\D/g, '').replace(/^0+/, '') : text
}
// One formatter for every call: creating it costs a hundred times more than using it, and a list of accounts asks for the
// day once or twice per account (2026-12-13: 90% of the time of Contas a Pagar went into creating it).
const bahiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' })
export const todayBahia = (now = new Date()) => bahiaDay.format(now)
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
}
export function cents(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('Informe um valor em reais com até duas casas decimais.')
  const [whole, fraction = ''] = text.split('.')
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(result) || result > 999999999999) throw new Error('Valor fora do limite permitido.')
  return result
}
// A bill can be divided among classifications (Energia R$ 50 + Combustível R$ 50) and still be a single account.
// `classificationSplit` holds the parts; without it the account has only its classification, for the whole value.
export function classificationParts(row) {
  return row.classificationSplit?.length ? row.classificationSplit : [{ classificationId: row.classificationId, classificationName: row.classificationName, valueCents: row.valueCents }]
}
// The parts of an installment (or of an amount actually paid) keep the proportion of the division; the largest part takes the rounding.
export function scaleSplit(split, valueCents, totalCents = split?.reduce((sum, part) => sum + part.valueCents, 0)) {
  if (!split?.length) return null
  if (valueCents === totalCents) return split
  const parts = split.map((part) => ({ ...part, valueCents: Math.round(part.valueCents * valueCents / totalCents) }))
  const largest = parts.reduce((best, part, index) => part.valueCents > parts[best].valueCents ? index : best, 0)
  parts[largest].valueCents += valueCents - parts.reduce((sum, part) => sum + part.valueCents, 0)
  return parts
}

// The division of each installment: in proportion to its value, with the last installment taking the rounding so every
// classification adds up exactly to its part of the agreement.
export function splitInstallments(split, values) {
  if (!split?.length) return values.map(() => null)
  const total = values.reduce((sum, value) => sum + value, 0)
  const rows = values.map((value) => scaleSplit(split, value, total))
  const last = rows.at(-1)
  if (rows.length > 1) rows[rows.length - 1] = split.map((part, index) => ({ ...last[index], valueCents: part.valueCents - rows.slice(0, -1).reduce((sum, row) => sum + row[index].valueCents, 0) }))
  return rows
}

export function shiftMonth(value, months) {
  const [year, month, day] = value.split('-').map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1, 12))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  return target.toISOString().slice(0, 10)
}
// No practical limit on installments or occurrences generated ahead; the ceiling only guards against a typo creating
// an absurd number of accounts (1200 = 100 years of monthly accounts).
export const MAX_SERIES = 1200
export function makeInstallments(valueCents, dueDate, count) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SERIES) throw new Error('Informe um número válido de parcelas.')
  const base = Math.floor(valueCents / count)
  return Array.from({ length: count }, (_, index) => ({ valueCents: base + (index < valueCents % count ? 1 : 0), dueDate: shiftMonth(dueDate, index) }))
}
// Numeração real (2026-11-28): an installment plan already running elsewhere (a DAS "parcela 54/188") is launched with
// the number of its first installment and the total of the agreement; only the numbering changes (values, dates and
// settlements do not). Without them the plan is numbered 1..n of n, as always: then this returns null.
const given = (value) => value !== undefined && value !== null && value !== ''
export function planNumbering(body, launched) {
  const start = given(body?.installmentStart) ? Number(body.installmentStart) : 1
  if (!Number.isInteger(start) || start < 1 || start > MAX_SERIES) throw new Error('Informe um número válido para a primeira parcela.')
  const last = start + launched - 1, total = given(body?.installmentTotal) ? Number(body.installmentTotal) : last
  if (!Number.isInteger(total) || total < last || total > MAX_SERIES) throw new Error(`O total de parcelas do acordo deve ser de pelo menos ${last}.`)
  return start === 1 && total === launched ? null : { start, total }
}
// The numbering a plan already has (`group` in order): real or null.
export const currentNumbering = (group) => group[0]?.realNumbering ? { start: group[0].installmentNumber, total: group[0].installmentCount } : null
// The numbers of the `count` installments of a plan. With the real numbering and the same installments as before
// (`previous`, in order), their numbers move with the start, keeping the gaps of installments removed from the plan.
export function planNumbers(count, numbering, previous = []) {
  if (!numbering) return { numbers: Array.from({ length: count }, (_, index) => index + 1), total: count, real: false }
  const first = previous[0]?.installmentNumber
  const numbers = previous.length === count && count ? previous.map((row) => row.installmentNumber - first + numbering.start) : Array.from({ length: count }, (_, index) => numbering.start + index)
  const last = Math.max(...numbers)
  if (numbering.total < last) throw new Error(`O total de parcelas do acordo deve ser de pelo menos ${last}.`)
  return { numbers, total: numbering.total, real: true }
}
export const daysUntil = (date, today = todayBahia()) => Math.round((Date.parse(date) - Date.parse(today)) / DAY)
const days = (count) => `${count} ${count === 1 ? 'dia' : 'dias'}`
export const dueLabel = (daysLeft) => daysLeft < 0 ? `Vencida há ${days(-daysLeft)}` : daysLeft === 0 ? 'Vence hoje' : `Vence em ${days(daysLeft)}`
const plain = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// Values are searchable as typed in Brazil (1.234,56), without thousands (1234,56) or with a dot (1234.56).
const valueTexts = (cents) => { const whole = Math.trunc(cents / 100), fraction = String(cents % 100).padStart(2, '0'); return `${whole.toLocaleString('pt-BR')},${fraction} ${whole},${fraction} ${whole}.${fraction}` }
export function matchesSearch(row, search) {
  const query = plain(search).replace(/r\$\s*/g, '').trim()
  if (!query) return true
  // "Lote 9" (2026-12-21) finds the accounts of lot 9 only, not those of lot 90; other words also look in the lot's name.
  const lot = /^lote\s*(\d+)$/.exec(query)
  if (lot && row.lot) return Number(lot[1]) === row.lot.number
  if (plain([row.id, row.supplierName, row.description, row.documentNumber, row.supplierDocument, row.orderCode, valueTexts(row.valueCents), row.lot ? `Lote ${row.lot.number} ${row.lot.name || ''}` : ''].join(' ')).includes(query)) return true
  const digits = query.replace(/\D/g, '')
  return /^[\d.\-/\s]+$/.test(query) && digits.length >= 4 && String(row.supplierDocument || '').includes(digits)
}
export const payableStatus = (account, today = todayBahia()) => account.payment ? 'paid' : account.dueDate < today ? 'overdue' : 'pending'
// Ways the money actually moved. Tesouraria accepts all of them for money in and out. A payment by card is always the debit
// card (2026-12-18): what goes on a credit card is chosen in the account and paid with its invoice (server/cardRules.js).
export const settlementMethods = { pix: 'Pix', boleto: 'Boleto', transfer: 'Transferência', card: 'Cartão de débito', cash: 'Dinheiro' }
// The name of the way for a movement of either side: money received by card is only "Cartão".
export const methodName = (method, incoming = false) => incoming && method === 'card' ? 'Cartão' : settlementMethods[method] || method || ''
// The way the money moved, read from the operation the bank wrote in the statement (Conciliação bancária); null when the
// statement does not say, and then the user chooses it when closing the reconciliation.
const OPERATION_METHODS = { 'pix-sent': 'pix', 'pix-received': 'pix', 'ted-sent': 'transfer', 'ted-received': 'transfer', 'bill-paid': 'boleto', 'collection-received': 'boleto' }
export const settlementMethodFor = (operationType) => OPERATION_METHODS[operationType] || null
// "PAG-000012", "PAG-000012 e PAG-000015", "PAG-000012, PAG-000015, PAG-000020 e mais 2".
export const accountList = (ids) => ids.length > 3 ? `${ids.slice(0, 3).join(', ')} e mais ${ids.length - 3}` : ids.length > 1 ? `${ids.slice(0, -1).join(', ')} e ${ids.at(-1)}` : ids[0] || ''
// A possible duplicate (same payee/payer, value and date) warns and can still be posted after the user confirms (TCK-0007).
// `matches` are the accounts already registered; `fields` names what they share.
export function duplicateError(matches, fields, view) {
  const ids = matches.map((item) => item.id)
  const message = ids.length ? `Possível conta duplicada: ${accountList(ids)} já ${ids.length === 1 ? 'está cadastrada' : 'estão cadastradas'} com o mesmo ${fields}.` : 'Possível conta duplicada: há parcelas com o mesmo valor e vencimento.'
  return Object.assign(new Error(message), { status: 409, extra: { duplicate: true, matches: matches.slice(0, 10).map(view) } })
}
// The history of an account saved over a possible duplicate says so.
export const duplicateAccepted = (ids = [], fields) => ids.length ? `Possível duplicidade com ${accountList(ids)} (mesmo ${fields}) confirmada pelo usuário.` : ''
// Posted in Tesouraria: an account that is born settled, without going through "dar baixa".
export const treasuryEntry =(row) => row?.treasury === true && Boolean(row.payment || row.receipt) && !row.inactive
// Tipo da conta, as chosen when it was created (the partial payment of an account is a normal account of its own).
export const payableKindLabels = { normal: 'Normal', installment: 'Parcelada', recurring: 'Recorrente' }
// Tipo do recebimento in Contas a Receber, as chosen when it was created (the installments of an agreement share a group).
export const receivableKindLabels = { single: 'Parcela única', installment: 'Recebimento parcelado', recurring: 'Contrato recorrente' }
export const receivableKindOf = (row) => row.kind === 'recurring' ? 'recurring' : row.groupId || row.kind === 'installment' ? 'installment' : 'single'
export const receivableStatus = (row, today = todayBahia()) => row.receipt ? 'received' : row.dueDate < today ? 'overdue' : 'pending'
// Contas a Receber shows the net value: what was received or, while open, the value without the ISS the customer withholds.
export const receivableNet = (row) => row.receipt ? row.receipt.finalCents : row.valueCents - (row.issCents || 0)
// Same search as Contas a Pagar: text, the value as typed in Brazil (gross or net of ISS) and the payer CPF/CNPJ.
export const matchesReceivable = (row, search) => !String(search ?? '').trim() || [row.valueCents, receivableNet(row)].some((valueCents) => matchesSearch({ id: row.id, supplierName: row.customerName, supplierDocument: row.customerDocument, description: row.description, documentNumber: row.documentNumber, orderCode: row.orderCode, lot: row.lot, valueCents }, search))

// What the window "Filtros avançados" (server/financeFilterRules.js) reads of an account, on the screen and in the file exported.
// The flags of the settlement (receipt, lot, reconciled) are null while there is none: neither "Com" nor "Sem".
export const registeredOn = (row) => row.createdAt && !Number.isNaN(Date.parse(row.createdAt)) ? todayBahia(new Date(row.createdAt)) : ''
const noBank = 'Sem banco informado', noCard = 'Sem cartão'
export function accountReads(settlementOf, { person, cents, kinds, kindOf, incoming }) {
  const settled = (read) => (row) => settlementOf(row) ? read(settlementOf(row), row) : null
  return {
    dateField: 'due', cents,
    dates: { due: (row) => row.dueDate, issue: (row) => row.issueDate, created: registeredOn, settled: (row) => settlementOf(row)?.date },
    lists: {
      people: (row) => [person(row)],
      classifications: (row) => classificationParts(row).map((part) => [part.classificationId, part.classificationName]),
      kinds: (row) => [[kindOf(row), kinds[kindOf(row)]]],
      banks: (row) => settlementOf(row) ? [[settlementOf(row).bankId || 'none', settlementOf(row).bankName || noBank]] : [],
      methods: (row) => settlementOf(row)?.method ? [[settlementOf(row).method, methodName(settlementOf(row).method, incoming)]] : [],
      authors: (row) => personChoices(row.postedBy), editors: (row) => personChoices(row.changedBy),
    },
    order: { kinds: Object.keys(kinds), methods: Object.keys(settlementMethods) },
    flags: {
      document: (row) => Boolean(String(row.documentNumber || '').trim()), order: (row) => Boolean(row.orderCode), attachments: (row) => (row.attachments || []).length > 0, partial: (row) => Boolean(row.partialPaidCents || row.partialOf),
      receipt: settled((settlement) => (settlement.receipts || []).length > 0), lot: settled((_settlement, row) => Boolean(row.lotId)), reconciled: settled((_settlement, row) => row.reconciled === true),
    },
  }
}
const payableKindOf = (row) => row.kind || 'normal'
const accountOfPayable = accountReads((row) => row.payment, { person: (row) => [row.supplierId == null ? '' : String(row.supplierId), row.supplierName], cents: (row) => row.valueCents, kinds: payableKindLabels, kindOf: payableKindOf, incoming: false })
export const payableReads = { ...accountOfPayable, lists: { ...accountOfPayable.lists, cards: (row) => [[row.cardId || 'none', row.cardId ? row.card?.name && `${row.card.name.toLocaleUpperCase('pt-BR')} · final ${row.card.last4}` : noCard]] } }
// A payer without registration is known by the name.
const accountOfReceivable = accountReads((row) => row.receipt, { person: (row) => [row.clientId ? String(row.clientId) : row.customerName ? `nome:${fold(row.customerName)}` : '', row.customerName], cents: receivableNet, kinds: receivableKindLabels, kindOf: receivableKindOf, incoming: true })
export const receivableReads = { ...accountOfReceivable, flags: { ...accountOfReceivable.flags, iss: (row) => (row.receipt?.issCents ?? row.issCents ?? 0) > 0 } }

export function filterPayables(rows, filters = {}, today = todayBahia(), useStatus = true) {
  const matches = financeMatcher(filters, payableReads), settled = asksSettled(filters)
  return rows.filter((row) => {
    if (filters.orderCode && row.orderCode !== filters.orderCode) return false
    if (!matches(row) || !matchesSearch(row, filters.search)) return false
    // Only settled accounts have a bank, a way of paying or a date of payment: those filters list the payments made.
    if (!useStatus || filters.status === 'all' || settled && !filters.status) return true
    if (filters.status === 'inactive') return row.inactive
    if (row.inactive) return false
    const status = payableStatus(row, today)
    return filters.status ? status === filters.status : status !== 'paid'
  })
}
export function filterReceivables(rows, filters = {}, today = todayBahia(), useStatus = true) {
  const matches = financeMatcher(filters, receivableReads), settled = asksSettled(filters)
  return rows.filter((row) => {
    if (!matches(row) || !matchesReceivable(row, filters.search)) return false
    if (!useStatus || filters.status === 'all' || settled && !filters.status) return true
    const status = receivableStatus(row, today)
    return filters.status ? status === filters.status : status !== 'received'
  })
}

// Baixa parcial (TCK-0011): a payment of part of an open account. The account stays open with the balance and the part
// paid becomes an account of its own, already paid and linked to it (`partialOf`). The classification division follows
// the proportion of the part; whatever is not in the part stays in the balance, so every classification adds up exactly.
const withoutEmpty = (parts) => parts.filter((part) => part.valueCents > 0)
export function splitPartial(row, amountCents) {
  if (!row.classificationSplit?.length) return { paid: null, balance: null }
  const paid = scaleSplit(row.classificationSplit, amountCents, row.valueCents)
  const balance = row.classificationSplit.map((part, index) => ({ ...part, valueCents: part.valueCents - paid[index].valueCents }))
  if (balance.some((part) => part.valueCents < 0)) throw new Error('Não foi possível dividir a baixa parcial entre as classificações.')
  return { paid: withoutEmpty(paid), balance: withoutEmpty(balance) }
}
// The classification fields of an account after its division changed (a division of one part is just the classification).
export function applyDivision(row, parts) {
  if (!parts || parts.length === 0) return row
  if (parts.length === 1) return { ...row, classificationId: parts[0].classificationId, classificationName: parts[0].classificationName, classificationSplit: null }
  return { ...row, classificationId: parts[0].classificationId, classificationName: parts.map((part) => part.classificationName).join(' + '), classificationSplit: parts }
}
// The division of an account that takes back a reversed partial payment.
export function mergeDivision(parent, child) {
  if (!parent.classificationSplit?.length && !child.classificationSplit?.length) return null
  const total = new Map()
  for (const part of [...classificationParts(parent), ...classificationParts(child)]) {
    const current = total.get(part.classificationId)
    total.set(part.classificationId, current ? { ...current, valueCents: current.valueCents + part.valueCents } : { ...part })
  }
  return [...total.values()]
}
