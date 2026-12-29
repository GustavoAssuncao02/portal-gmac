import { round2 } from './proposalMath.js'

// Faturamento em partes (2026-12-05, caso 2 da proposta "Uma oferta, várias OS e faturamento em partes"). A OS não se
// divide: enquanto está em andamento, as peças que já passaram por todas as etapas podem ser faturadas antes ("Faturar
// peças prontas"); cada nota dessas fica na OS com `partial: true` e as `pieces` que faturou, gera a conta a receber na
// hora e a OS continua. A última nota, na conclusão, é a de sempre e leva o que falta. Uma OS sem nota parcial (todas as de
// antes) fica igual. Compartilhado pelo servidor e pelas telas (sem imports do Node).

const whole = (value) => Math.max(0, Math.floor(Number(value) || 0))

// NF-e cancelada (2026-12-18): a nota nunca sai da OS. Cancelada (`cancelledAt`), continua registrada e disponível para
// baixar, mas não conta em nada do faturamento (peças, valores, números nos painéis, filtros) até ser reativada. Tudo o que
// calcula com as notas usa `activeInvoices`; só a lista de Ver OS e a busca olham todas.
export const activeInvoices = (order) => (order?.invoices || []).filter((invoice) => !invoice.cancelledAt)
// Todas as notas da OS foram canceladas: os painéis mostram "NF-e cancelada" até entrar outra nota.
export const onlyCancelledInvoices = (order) => Boolean(order?.invoices?.length) && !activeInvoices(order).length

// Peças prontas: as que passaram por todas as etapas (a menor contagem entre as etapas), nunca mais que a quantidade da OS.
// Concluída, todas.
export function readyPieces(order, operation) {
  const quantity = whole(order?.quantity)
  if (operation?.status === 'completed') return quantity
  const stages = operation?.stages || []
  if (!stages.length) return 0
  return Math.min(quantity, ...stages.map((stage) => whole(operation.stageCounts?.[stage.key])))
}

// Toda nota de "Faturar peças prontas" guarda `partial: true` e as `pieces`. A que levou todas as peças da OS (2026-12-11,
// OS-2026-0061: "4 de 4") é a NF-e da OS inteira, não uma parte: aparece e conta como a nota de sempre, e a OS é concluída
// com ela (src/OrderInvoiceModal.jsx). Decidido pelas peças, então uma nota já gravada assim é lida do mesmo jeito. Sem a
// quantidade da OS, continua parte, como antes.
const pieceNotes = (order) => activeInvoices(order).filter((invoice) => invoice.partial)
const takesEveryPiece = (invoice, order) => whole(order?.quantity) > 0 && whole(invoice?.pieces) >= whole(order?.quantity)
export const isPartialInvoice = (invoice, order) => Boolean(invoice?.partial) && !takesEveryPiece(invoice, order)
export const partialInvoices = (order) => pieceNotes(order).filter((invoice) => isPartialInvoice(invoice, order))
// Peças e valor já faturados por essas notas, inclusive a que levou todas.
export const billedPieces = (order) => pieceNotes(order).reduce((total, invoice) => total + whole(invoice.pieces), 0)
export const partialValueCents = (order) => pieceNotes(order).reduce((total, invoice) => total + (Number(invoice.valueCents) || 0), 0)
export const billedInParts = (order) => partialInvoices(order).length > 0

// Prontas e ainda sem nota: o máximo de "Peças nesta nota".
export const piecesToBill = (order, operation) => Math.max(0, readyPieces(order, operation) - billedPieces(order))
// A nota com estas peças fecha o faturamento: com ela, todas as peças da OS (prontas, já que a nota só leva peças prontas)
// têm nota, e a OS é concluída na hora. É a NF-e da OS inteira, ou a última parte.
export const finishesBilling = (order, pieces) => whole(order?.quantity) > 0 && billedPieces(order) + whole(pieces) >= whole(order?.quantity)

// A OS está toda faturada: tem a nota da OS inteira (ou a última, que leva o que faltava), ou as partes somam todas as peças.
export const fullyBilled = (order) => activeInvoices(order).some((invoice) => !isPartialInvoice(invoice, order)) || finishesBilling(order, 0)
// Cancelar esta nota devolve a OS concluída para "Não faturado" (2026-12-18): sem ela não sobra nenhuma nota válida, ou as
// que sobram não faturam mais todas as peças.
export function returnsToBilling(order, fileId) {
  const rest = { quantity: order?.quantity, invoices: activeInvoices(order).filter((invoice) => invoice.id !== fileId) }
  return !rest.invoices.length || (fullyBilled(order) && !fullyBilled(rest))
}

// "Concluir OS sem faturar" (2026-12-29): a peça está pronta e a NF-e só será emitida depois (cada mês tem a sua data limite de
// faturamento). A OS permanece em "Não faturado" até a nota ser anexada, com quem a concluiu e uma observação curta em
// Pendências. Vale só enquanto a OS espera a nota: sai quando ela volta para a produção ou é concluída.
export const BILLING_NOTE_MAX = 30
export const billingDeferredText = 'Concluída sem faturar'
export const billingDeferred = (order, operation = order?.operation) => operation?.status === 'completed' && !operation.completionAcknowledgedAt && order?.billingDeferred || null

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
