// Totals of the proposal documents, shared by the server (PDF) and the form in the browser.
export const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100
const sum = (values) => round2(values.reduce((total, value) => total + value, 0))

export const situationLabels = { normal: 'Normal', night: 'Noturna', holiday: 'Feriado' }
export const situationNames = { normal: 'Normal', night: 'Noturna semanal e sábados', holiday: 'Domingos e feriados' }

// The "Variante" column: the rate of the situation chosen for the line.
export const rateFor = (row) => Number(row[row.situation] ?? row.normal) || 0

// "Dividir horas": the hours of one service line split by situation (2 h normal + 2 h noturna). In the form a divided line
// keeps its parts ([{ situation, quantity }]); the document prints the line once per situation, as the client's sheet has
// one Situação per line.
export const LABOR_SITUATIONS = ['normal', 'night', 'holiday']
export const laborParts = (row) => Array.isArray(row.parts) && row.parts.length ? row.parts : [{ situation: row.situation || 'normal', quantity: row.quantity }]
export const laborHours = (row) => round2(laborParts(row).reduce((total, part) => total + (Number(part.quantity) || 0), 0))
export const laborRowTotal = (row) => round2(laborParts(row).reduce((total, part) => total + round2((Number(part.quantity) || 0) * rateFor({ ...row, situation: part.situation || 'normal' })), 0))
export const expandLabor = (rows = []) => rows.flatMap(({ parts, ...row }) => laborParts({ ...row, parts }).map((part) => ({ ...row, situation: part.situation || 'normal', quantity: part.quantity })))

export function tableTotals(document) {
  const labor = expandLabor(document.labor || []).map((row) => round2((Number(row.quantity) || 0) * rateFor(row)))
  const materials = (document.materials || []).map((row) => round2((Number(row.quantity) || 0) * (Number(row.price) || 0)))
  const place = document.freight?.places?.find((item) => item.name === document.freight.place)
  const freight = document.freight?.charge && place ? round2(place.value) : 0
  const laborTotal = sum(labor), materialsTotal = sum(materials)
  return { labor, materials, laborTotal, materialsTotal, freight, total: round2(laborTotal + materialsTotal + freight) }
}

export const itemTotal = (item) => round2((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))
export const letterTotal = (document) => sum((document.items || []).map(itemTotal))
// Desconto e juros of the models A and B (2026-12-22), in R$: the items keep the full price (the Valor original) and the
// client pays the Valor final. `discount`/`interest` are the % of each over the Valor original. A document from before has
// neither: its final value is the sum of its items.
const percentOf = (part, whole) => whole > 0 ? Math.round(part / whole * 10000) / 100 : 0
export function letterAmounts(document) {
  const original = letterTotal(document), discountValue = round2(document.discountValue), interestValue = round2(document.interestValue)
  return { original, discountValue, interestValue, total: round2(original - discountValue + interestValue), discount: percentOf(discountValue, original), interest: percentOf(interestValue, original) }
}
// What the PDF prints (2026-12-23): the discount and the interest appear only when marked in the form (`showDiscount`,
// `showInterest`). One not shown goes inside the price of the items, in proportion, so the lines still add up to the total.
// A document from before the mark has neither field and goes on printing both, as the client received it.
// A unit price that is not exact in cents keeps 4 decimals (3 pieces for R$ 100,00: R$ 33,3333).
export function printedLetter(document) {
  const amounts = letterAmounts(document), items = document.items || []
  const discountValue = document.showDiscount === false ? 0 : amounts.discountValue, interestValue = document.showInterest === false ? 0 : amounts.interestValue
  const original = round2(amounts.total + discountValue - interestValue)
  const shown = { discountValue, interestValue, original, total: amounts.total, discount: percentOf(discountValue, original), interest: percentOf(interestValue, original) }
  if (original === amounts.original || !(amounts.original > 0)) return { ...shown, items: items.map((item) => ({ ...item, lineTotal: itemTotal(item) })) }
  let before = 0, placed = 0
  return { ...shown, items: items.map((item) => {
    before += itemTotal(item)
    const until = round2(before * original / amounts.original), lineTotal = round2(until - placed), quantity = Number(item.quantity) || 0
    placed = until
    const unit = quantity ? lineTotal / quantity : 0, cents = round2(unit)
    return { ...item, unitPrice: round2(cents * quantity) === lineTotal ? cents : Math.round(unit * 10000) / 10000, lineTotal }
  }) }
}
// The value of a quote itself: the total of its document (what the client received), even when the OS charges another value
// changed in Editar OS.
export const quoteTotalOf = (proposal) => Number(proposal?.document?.total) > 0 ? round2(proposal.document.total) : osValueOf(proposal)

// The discount of the proposal of an OS in R$ (Editar OS, 2026-12-22) and its % of the value before it: the Valor da OS plus the
// discount, less the interest. A proposal from before the Valor da OS applied the % to its service value; one from before
// 2026-12-22 has only the %, turned into R$ here.
// The OS of one item of several keeps the discount of the whole proposal: it shows its part (`orderDiscountShare`).
const missing = (value) => value == null || value === ''
export const orderDiscountShare = (proposal = {}) => proposal.offerItemShare && Number(proposal.document?.total) > 0 && !missing(proposal.osValue) ? Number(proposal.osValue) / Number(proposal.document.total) : 1
export function orderDiscountValue(proposal = {}) {
  if (!missing(proposal.discountValue)) return round2(Number(proposal.discountValue) * orderDiscountShare(proposal))
  const percent = Number(proposal.discount) || 0
  if (!(percent > 0 && percent < 100)) return 0
  if (missing(proposal.osValue)) return round2((Number(proposal.serviceValue) || 0) * percent / 100)
  return round2(Number(proposal.osValue) / (1 - percent / 100) - Number(proposal.osValue))
}
// `discountValue` here is the discount of the OS itself, as Editar OS shows it.
export function orderDiscountPercent(proposal = {}) {
  const discount = Number(proposal.discountValue) || 0
  const before = missing(proposal.osValue) ? Number(proposal.serviceValue) || 0 : (Number(proposal.osValue) || 0) + discount - (Number(proposal.interestValue) || 0) * orderDiscountShare(proposal)
  return percentOf(discount, before)
}
// "R$ 200,00 (5%)": a value and the % it is of the original value.
export const amountWithPercent = (value, percent) => `${Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} (${Number(percent || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%)`

// Costs and hours of an offer, from its planned materials and labor. Machine hours and labor (hora homem) hours are
// kept apart; the total is their sum.
export function proposalCosts(resources = {}) {
  const materials = sum((resources.materials || []).map((item) => round2((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))))
  const entries = resources.laborEntries || []
  const labor = sum(entries.map((item) => round2((Number(item.hours) || 0) * (Number(item.hourlyRate) || 0))))
  const hoursOf = (list) => sum(list.map((item) => Number(item.hours) || 0))
  const machineHours = hoursOf(entries.filter((item) => item.type === 'machine')), serviceHours = hoursOf(entries.filter((item) => item.type !== 'machine'))
  return { materials, labor, machineHours, serviceHours, totalHours: round2(machineHours + serviceHours) }
}
export const hoursText = (hours) => `${(Number(hours) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${Number(hours) === 1 ? 'hora' : 'horas'}`

// Pricing of a proposal option. The service value is the cost (materials + labor); the OS value is what the customer
// pays: the cost plus the gross profit (margin on the cost), less the discount. The gross profit is what is left.
// The discount is in R$ since 2026-12-22 (`discountValue`, never more than the value before it, `grossValue`); `discount`
// is then the % it is of that value. An option saved before has only the % (`discount`), turned into R$ here.
export function proposalPricing({ materials, labor, margin, discount, discountValue }) {
  const serviceValue = round2((Number(materials) || 0) + (Number(labor) || 0))
  const grossValue = round2(serviceValue * (1 + (Number(margin) || 0) / 100))
  if (discountValue == null || discountValue === '') {
    const osValue = round2(serviceValue * (1 + (Number(margin) || 0) / 100) * (1 - (Number(discount) || 0) / 100))
    return { serviceValue, grossValue, discountValue: round2(grossValue - osValue), discount: Number(discount) || 0, osValue, profit: round2(osValue - serviceValue) }
  }
  const given = Math.min(grossValue, Math.max(0, round2(discountValue)))
  const osValue = round2(grossValue - given)
  return { serviceValue, grossValue, discountValue: given, discount: percentOf(given, grossValue), osValue, profit: round2(osValue - serviceValue) }
}

// Amount charged for a saved proposal. A generated document states the contract total; proposals saved before the OS value
// existed kept the price in the service value, less the discount.
// `osValueEdited` (2026-12-22): the Valor da OS changed in Editar OS is what the OS charges, also with a document; until then
// the value typed there was kept but never used (the total of the PDF went on being charged).
export function osValueOf(proposal) {
  if (!proposal) return 0
  // The OS of one item of an offer with several (server/offerItems.js) charges its part, not the document of the offer.
  if (proposal.offerItemShare && proposal.osValue != null) return round2(proposal.osValue)
  if (proposal.osValueEdited && proposal.osValue != null) return round2(proposal.osValue)
  if (Number(proposal.document?.total) > 0) return round2(proposal.document.total)
  if (proposal.osValue != null) return round2(proposal.osValue)
  return round2((Number(proposal.serviceValue) || 0) * (1 - (Number(proposal.discount) || 0) / 100))
}

// Gross profit of the options A, B, C and D. Each one learns separately from the proposals the customer accepted (the
// OS of today on, except the atypical ones), starting from its original value as the first record. The options never
// cross: each stays at least PROPOSAL_MARGIN_GAP points above the previous one, so there are always different proposals.
export const PROPOSAL_OPTIONS = [['A', 15], ['B', 20], ['C', 25], ['D', 30]]
export const PROPOSAL_MARGIN_GAP = 3
const round1 = (value) => Math.round(value * 10) / 10
export const declineReasons = ['Preço', 'Prazo de entrega', 'Escolheu outro fornecedor', 'Outro']
// Price-list models (Nestlé, Etiqueta) take their value from the customer's table, not from the margin of the option:
// they stay out of the average margin, but still count in the acceptance rate.
export const PRICE_LIST_MODELS = ['nestle', 'etiqueta']
const fromPriceList = (proposal) => PRICE_LIST_MODELS.includes(proposal?.document?.model ?? proposal?.layout)
// The acceptance rate of an option: accepted ÷ (accepted + declined). Proposals still waiting for an answer do not count.
export function proposalMargins(orders = [], offers = []) {
  let previous = -Infinity
  return PROPOSAL_OPTIONS.map(([key, initial]) => {
    // An etiqueta is measured at the end: it was never an option offered to the client, so it counts in neither.
    const tracked = orders.filter((order) => order.pieceTracking && !order.labelQuote && order.proposal?.key === key)
    const accepted = tracked.filter((order) => !order.atypical && !fromPriceList(order.proposal) && Number.isFinite(Number(order.proposal.margin))).map((order) => Number(order.proposal.margin))
    const average = [initial, ...accepted].reduce((total, value) => total + value, 0) / (accepted.length + 1)
    // Only the option that would break the order moves up.
    const margin = round1(Math.max(average, previous + PROPOSAL_MARGIN_GAP))
    previous = margin
    const declined = offers.filter((offer) => offer.status === 'rejected' && offer.proposalDecline?.key === key).length
    const answered = tracked.length + declined
    return { key, margin, average: round1(average), accepted: accepted.length, won: tracked.length, declined, rate: answered ? Math.round(tracked.length / answered * 100) : null }
  })
}
// Allowed range of an option, given its neighbours: the gap to the previous and to the next one.
export function marginLimits(margins, index) {
  return { min: index > 0 ? round1(Number(margins[index - 1]) + PROPOSAL_MARGIN_GAP) : 0, max: index < margins.length - 1 ? round1(Number(margins[index + 1]) - PROPOSAL_MARGIN_GAP) : 1000 }
}
