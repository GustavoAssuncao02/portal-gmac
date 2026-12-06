import { round2 } from './proposalMath.js'

// Faturamento em partes (2026-12-05, caso 2 da proposta "Uma oferta, várias OS e faturamento em partes"). A OS não se
// divide: enquanto está em andamento, as peças que já passaram por todas as etapas podem ser faturadas antes ("Faturar
// peças prontas"); cada nota dessas fica na OS com `partial: true` e as `pieces` que faturou, gera a conta a receber na
// hora e a OS continua. A última nota, na conclusão, é a de sempre e leva o que falta. Uma OS sem nota parcial (todas as de
// antes) fica igual. Compartilhado pelo servidor e pelas telas (sem imports do Node).

const whole = (value) => Math.max(0, Math.floor(Number(value) || 0))

// Peças prontas: as que passaram por todas as etapas (a menor contagem entre as etapas), nunca mais que a quantidade da OS.
// Concluída, todas.
export function readyPieces(order, operation) {
  const quantity = whole(order?.quantity)
  if (operation?.status === 'completed') return quantity
  const stages = operation?.stages || []
  if (!stages.length) return 0
  return Math.min(quantity, ...stages.map((stage) => whole(operation.stageCounts?.[stage.key])))
}

export const partialInvoices = (order) => (order?.invoices || []).filter((invoice) => invoice.partial)
export const billedPieces = (order) => partialInvoices(order).reduce((total, invoice) => total + whole(invoice.pieces), 0)
export const partialValueCents = (order) => partialInvoices(order).reduce((total, invoice) => total + (Number(invoice.valueCents) || 0), 0)
export const billedInParts = (order) => partialInvoices(order).length > 0

// Prontas e ainda sem nota: o máximo de "Peças nesta nota".
export const piecesToBill = (order, operation) => Math.max(0, readyPieces(order, operation) - billedPieces(order))

// "Valor proporcional": o valor da OS ÷ quantidade × peças (em centavos).
export function proportionalCents(order, valueCents, pieces) {
  const quantity = whole(order?.quantity)
  return quantity ? Math.round(round2((Number(valueCents) || 0) / 100 / quantity * whole(pieces)) * 100) : 0
}

// What is left to bill after the notes in parts: the pieces and the value (the OS value less what the notes charged).
export function remainingBilling(order, valueCents) {
  const quantity = whole(order?.quantity)
  return { pieces: Math.max(0, quantity - billedPieces(order)), valueCents: Math.max(0, (Number(valueCents) || 0) - partialValueCents(order)) }
}

export const piecesText = (count) => `${count} ${Number(count) === 1 ? 'peça' : 'peças'}`

// Faturado › Recebimento of an OS billed in parts: which notes were received ("1ª nota recebida", "1ª e 2ª notas
// recebidas"), from the state of each note in the order they were attached (orderInvoices.js receiptState). Nothing when
// every note or none was received: the badge (Recebido, Em aberto) already says it.
export function receivedNotesText(states = []) {
  const live = states.filter(Boolean)
  if (live.length < 2 || live.every((state) => state === 'received')) return ''
  const ordinal = (index) => `${index + 1}ª`
  const join = (list) => list.length > 1 ? `${list.slice(0, -1).join(', ')} e ${list.at(-1)}` : list[0]
  const received = states.flatMap((state, index) => state === 'received' ? [ordinal(index)] : [])
  const partly = states.flatMap((state, index) => state === 'partial' ? [ordinal(index)] : [])
  return [received.length ? `${join(received)} ${received.length > 1 ? 'notas recebidas' : 'nota recebida'}` : '', partly.length ? `${join(partly)} ${partly.length > 1 ? 'recebidas' : 'recebida'} em parte` : ''].filter(Boolean).join(' · ')
}
