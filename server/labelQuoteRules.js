import { hoursText, proposalCosts, proposalPricing, round2 } from './proposalMath.js'

// Etiqueta (2026-11-14): an offer with a label number is a measured service. Its OS opens with only the estimate of
// material and hours, without a proposal; at the end the quote ("orçamento da etiqueta") is generated from the hours really
// worked and the material really used, sent to the client, and only then the OS is concluded. Offers that already had a
// proposal when this came (or that got one) keep the normal flow. Shared by the server and the browser.
// "Tratar como OS de etiqueta" (2026-12-05): an offer of a client without a label number may follow the same flow.
export const labelMarked = (item) => Boolean(String(item?.labelNumber ?? '').trim()) || item?.labelWithoutNumber === true
export const labelQuoteOffer = (offer) => labelMarked(offer) && !offer?.proposal && !offer?.orderCode
export const labelQuotePending = (item) => Boolean(item?.labelQuote?.pending)
export const labelQuotePendingText = 'Orçamento pendente'
export const labelQuoteRequired = 'Gere o orçamento da etiqueta antes de concluir a OS.'

// The OS of an etiqueta carries this proposal until the quote exists: the estimated cost (materials and labor of the
// offer) and the times, with nothing charged yet (the receivable waits for the quote, see labelQuoteRequired).
export function labelPlaceholderProposal(item) {
  const resources = item.resources || {}
  const costs = proposalCosts(resources)
  const { serviceValue } = proposalPricing({ ...costs, margin: 0, discount: 0 })
  return {
    key: 'A', title: 'Etiqueta', deadline: item.deadline, serviceValue, osValue: 0, discount: 0, margin: 0, profit: 0,
    machine: hoursText(costs.machineHours), serviceTime: hoursText(costs.serviceHours), totalTime: hoursText(costs.totalHours), materials: costs.materials, labor: costs.labor,
    stages: resources.stages || [], kind: resources.kind ?? 'service', strictProcess: resources.strictProcess !== false, labelQuotePending: true,
  }
}

// What the OS was opened with: the quantity of each material and the planned minutes of each stage, to compare with the
// real use when the quote is made.
export function labelEstimate(resources = {}) {
  return {
    materials: Object.fromEntries((resources.materials || []).map((material) => [material.id, Number(material.quantity) || 0])),
    stages: Object.fromEntries(Object.entries(resources.stageTimes || {}).map(([code, minutes]) => [code, Number(minutes) || 0])),
  }
}

// Hours charged in the etiqueta quote (2026-12-07). "Não faturado" shows the real hours of each stage and, beside them,
// the hours to charge: they start as the real ones, in normal time, and may be changed (11 h worked, 13 h charged) and
// divided by situation (5 h normal + 2 h on Saturday). Every model of the quote uses them. The models A and B charge the
// hourly rate of the machine or service with the surcharge of the situation (Modelos de proposta › Acréscimos de hora),
// plus the material and the gross profit, as an offer does; the Nestlé and Etiqueta sheets keep the rates of the contract.
export const CHARGE_SITUATIONS = ['normal', 'extra', 'night', 'saturday', 'sunday', 'holiday']
export const chargeSituationNames = { normal: 'Normal', extra: 'Hora extra (dia útil)', night: 'Noturna', saturday: 'Sábado', sunday: 'Domingo', holiday: 'Feriado' }
export const DEFAULT_SURCHARGES = { normal: 0, extra: 50, night: 20, saturday: 100, sunday: 100, holiday: 100 }
export const SURCHARGE_MAX = 500
// The client sheets have three columns: normal, "Noturna semanal e sábados" and "Domingos e feriados".
export const sheetSituationOf = (situation) => ({ extra: 'night', night: 'night', saturday: 'night', sunday: 'holiday', holiday: 'holiday' })[situation] || 'normal'
export const surchargesOf = (saved = {}) => Object.fromEntries(CHARGE_SITUATIONS.map((key) => {
  const value = saved?.[key]
  return [key, key === 'normal' ? 0 : value !== '' && value != null && Number.isFinite(Number(value)) ? Number(value) : DEFAULT_SURCHARGES[key]]
}))

export const partsHours = (parts = []) => round2(parts.reduce((total, part) => total + (Number(part.hours) || 0), 0))
// The same situation typed twice is added up; parts without hours go away while another one has hours. Kept in the order
// of CHARGE_SITUATIONS, so two lists are compared as they are.
export function tidyParts(parts = []) {
  const merged = CHARGE_SITUATIONS.map((situation) => ({ situation, hours: round2(parts.filter((part) => part.situation === situation).reduce((total, part) => total + (Number(part.hours) || 0), 0)) }))
    .filter((part) => parts.some((entry) => entry.situation === part.situation))
  const filled = merged.filter((part) => part.hours > 0)
  return filled.length ? filled : merged.slice(0, 1).map((part) => ({ ...part, hours: 0 }))
}
export const sameParts = (a = [], b = []) => JSON.stringify(tidyParts(a)) === JSON.stringify(tidyParts(b))
// The hours charged for a stage: those saved in "Não faturado", or the real hours in normal time.
export function chargedParts(order, code, realHours) {
  const saved = order?.labelQuote?.charged?.[code]
  return Array.isArray(saved) && saved.length ? tidyParts(saved) : [{ situation: 'normal', hours: round2(realHours) }]
}
// "Etiqueta aprovada" (2026-12-29): "Salvar orçamento" keeps the hours and the material of the window and says that they are
// approved (`labelQuote.approved`), so another person generates the PDF and sends it. The OS leaves "Não faturado" for the
// block of the same name until it is concluded. What was approved is what goes to the client: a later change of the hours,
// the material or the production takes the approval away and the OS goes back to "Não faturado".
export const labelApprovedText = 'Etiqueta aprovada'
export const labelApproved = (order) => Boolean(order?.labelQuote?.approved)
// "Concluir OS sem faturar" (server/partialBilling.js) ends the work with the quote: the OS goes back to "Não faturado", where
// everything that waits only for the date of its NF-e is.
export const inApprovedBlock = (order) => labelApproved(order) && !order.billingDeferred
// The name of the block where a finished OS waits for its NF-e.
export const waitingInvoiceText = (order) => inApprovedBlock(order) ? labelApprovedText : 'Não faturado'
// The approval also fixed the hours of the stages nobody had changed (they follow the real ones until then): those follow
// the real hours again. `realHours`: { stage code: hours }. Returns whether there was an approval.
export function withdrawLabelApproval(order, realHours = null) {
  if (!labelApproved(order)) return false
  const { approved, charged = {}, ...quote } = order.labelQuote
  const own = Object.entries(charged).filter(([code, parts]) => !realHours || !sameParts(parts, [{ situation: 'normal', hours: round2(realHours[code] || 0) }]))
  order.labelQuote = { ...quote, ...(own.length ? { charged: Object.fromEntries(own) } : {}) }
  return true
}
const hoursOnly = (value) => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} h`
export const partsText = (parts = []) => parts.length === 1 && parts[0].situation === 'normal' ? hoursOnly(parts[0].hours) : parts.map((part) => `${hoursOnly(part.hours)} ${chargeSituationNames[part.situation].toLowerCase()}`).join(' + ')

// Price of the letter models (A and B) of an etiqueta: each line is hours × (rate + surcharge of the situation); the cost
// is that labor plus the material, and the price is the cost with the gross profit, as proposalPricing does for an offer.
// Worked in whole cents, so a half cent rounds up (R$ 1.390,10 + 15% = R$ 1.598,62, not ,61 of the floating point).
const cents = (value) => Math.round((Number(value) || 0) * 100)
const plusPercent = (amountCents, percent) => Math.round(amountCents * (100 + (Number(percent) || 0)) / 100)
export function labelLetterPricing({ lines = [], materials = 0, margin = 0, surcharges = DEFAULT_SURCHARGES }) {
  const rows = lines.flatMap((line) => (line.parts || []).map((part) => {
    const percent = part.situation === 'normal' ? 0 : Number(surcharges?.[part.situation]) || 0
    const rate = plusPercent(cents(line.rate), percent)
    return { code: line.code, situation: part.situation, hours: Number(part.hours) || 0, baseRate: Number(line.rate) || 0, percent, rate: rate / 100, total: Math.round((Number(part.hours) || 0) * rate) / 100 }
  }))
  const labor = rows.reduce((total, row) => total + cents(row.total), 0)
  const cost = labor + cents(materials)
  const total = plusPercent(cost, margin)
  return { rows, labor: labor / 100, materials: cents(materials) / 100, cost: cost / 100, profit: (total - cost) / 100, total: total / 100 }
}
