import { addDays } from './noteRules.js'
import { todayBahia } from './payableRules.js'

// Prazo de execução (2026-12-18): the office tells the client how many days the work takes, counted from the acceptance,
// instead of a fixed date that was already over when the client took a while to accept. `offer.deadline` (and the deadline
// of each option of the proposal) keeps "10 dias"; the proposal prints "10 dias após o pedido de compra" and the acceptance
// adds the days (calendar days) to its own day: from there on the OS has a date, as always.
// Offers from before it keep their fixed date (AAAA-MM-DD), compared and printed as before. An offer of the site keeps the
// date the client asked for apart, in `desiredDate`.
// Shared with the browser: no server-only module here.
export const termSuggestions = [10, 15, 20, 30]
export const MAX_TERM_DAYS = 999
export const termInvalid = `Prazo de execução inválido: informe os dias, de 1 a ${MAX_TERM_DAYS}, ou deixe em branco.`

// A day that exists (2026-02-30 does not: Date would roll it into March).
export const isDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false
  const day = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
}
const brDay = (day) => day.split('-').reverse().join('/')
const validDays = (days) => Number.isInteger(days) && days >= 1 && days <= MAX_TERM_DAYS
export const termOf = (days) => validDays(Number(days)) ? `${Number(days)} ${Number(days) === 1 ? 'dia' : 'dias'}` : ''
// The days of "10 dias"; null for a date, an empty term or anything else.
export function termDays(value) {
  const [, number] = /^(\d{1,3}) dias?$/.exec(String(value ?? '').trim()) || []
  return number && validDays(Number(number)) ? Number(number) : null
}
export const isTerm = (value) => isDay(value) || termDays(value) !== null
// What a screen sends: '', a date (an offer from before, a screen of the previous version) or the days ("10", "10 dias").
// null when it is none of them.
export function parseTerm(value) {
  const text = String(value ?? '').trim()
  if (!text || isDay(text)) return text
  const [, number] = /^(\d{1,3})(?: dias?)?$/i.exec(text) || []
  return termOf(number) || null
}
// The days written in a delivery term typed by hand ("15 dias após o pedido de compra"); business days are not counted here.
export function writtenDays(text) {
  const [, number, rest] = /^\s*(\d{1,3})\s*dias?\b([\s\S]*)$/i.exec(String(text ?? '')) || []
  return number && validDays(Number(number)) && !/[úu]te(is|l)/i.test(rest) ? Number(number) : null
}

// "10 dias", "24/12/2026" or the text as it is.
export const termText = (value) => isDay(value) ? brDay(value) : String(value ?? '').trim()
// What goes printed on the proposal.
export const printedTerm = (value) => termDays(value) !== null ? `${termText(value)} após o pedido de compra` : termText(value)
// To sort a list: the days first, from the shortest, then the fixed dates; without a term, last.
export const termOrder = (value) => termDays(value) !== null ? `0${String(termDays(value)).padStart(3, '0')}` : isDay(value) ? value : ''

// The day of the delivery: calendar days after the acceptance (Bahia).
export const deliveryDay = (days, from = todayBahia()) => addDays(from, days)
// The days the acceptance counts: the ones of the proposal the client approved, else the ones of the offer. An offer from
// before, with a fixed date, gives null and keeps its date.
export const acceptedDays = (offer, proposal = offer?.proposal) => termDays(offer?.deadline) === null ? null : termDays(proposal?.deadline) ?? writtenDays(proposal?.deadline) ?? termDays(offer.deadline)
// The OS opened from an offer with days: the date of the delivery in its two deadlines (they are the same one from here on,
// and Editar OS changes them together), and the days it came from.
export const withDeliveryDay = (order, { days, day }) => ({ ...order, deadline: day, executionDays: days, ...(order.proposal ? { proposal: { ...order.proposal, deadline: day } } : {}) })

// The options of the proposal saved before follow a new term of the offer: the ones with the old term, and the ones that
// count in another way (a date when the offer now counts days, or the opposite).
const kindOf = (value) => isDay(value) ? 'date' : termDays(value) !== null ? 'days' : ''
export function followTerm(options, before, after) {
  if (!after || before === after) return
  for (const option of options || []) if (option.deadline && (option.deadline === before || (kindOf(option.deadline) && kindOf(option.deadline) !== kindOf(after)))) option.deadline = after
}
// The name of the field: the offers from before have the date the client asked for.
export const termLabel = (value) => isDay(value) ? 'Prazo solicitado' : 'Prazo de execução'
