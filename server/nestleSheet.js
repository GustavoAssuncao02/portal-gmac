// Orçamentos Nestlé (2026-12-12): the paper sheet "PEDIDOS DE ORÇAMENTO - NESTLÉ", kept by the portal. Shared by the server
// (server/nestleQuotes.js) and the screen (src/NestleQuotesScreen.jsx): no Node imports here.

// Status, as on the paper: "( ) P/A ( ) ✓", one or the other, marked by hand. The office did not say what each one means, so
// the portal never marks by itself; the situation of the offer or of the OS is shown apart.
export const nestleMarks = { pa: 'P/A', done: '✓' }

const number = (value) => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const situations = { night: 'noturna', holiday: 'dom./feriado' }
// "(11) 9 h": the number of the line of the FS-3055 sheet and what was quoted on it.
export const lineText = (line) => `(${line.line}) ${number(line.quantity)} ${line.unit}${situations[line.situation] ? ` ${situations[line.situation]}` : ''}`
export const linesText = (lines) => (lines || []).map(lineText).join(' + ')
export const dayText = (day) => day ? day.split('-').reverse().join('/') : ''
// The FS-3055 prints the total without cents.
export const wholeValue = (value) => value == null ? '' : Math.round(value).toLocaleString('pt-BR')
// The numbers the offer had before the one shown, each one once.
export const earlierNumbers = (row) => [...new Set(row.quotes.slice(1).map((quote) => quote.number).filter((value) => value && value !== row.quotes[0].number))]

// ---------- Search. The purchase order of the client comes without the number of the quote: the office finds which one it is by
// the hours and the material. "11,2h 12kg", "(11) 9h", "nylon", "2.603", "03/12", a name, a PDC: everything typed has to be in
// the row. Hours and material have to be on the same quote, the current one or one of the earlier ones.
export const foldText = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const unitOf = (text) => !text ? null : text.startsWith('h') ? 'h' : /^[kq]/.test(text) ? 'kg' : 'un'
const quantities = (text) => {
  // "1.250" may be one and a quarter or one thousand two hundred and fifty.
  const values = [Number(text.replace(/\.(?=\d{3}\b)(?=.*,)/g, '').replace(',', '.'))]
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) values.push(Number(text.replace(/\./g, '')))
  return values.filter(Number.isFinite)
}
const unitWords = 'horas?|hrs?|hs?|kgs?|quilos?|kilos?|unidades?|unid|und|un'
const measurePattern = new RegExp(`(?:\\(\\s*(\\d{1,2})\\s*\\)\\s*)?(?<![\\d.,/])(\\d+(?:[.,]\\d+)*)\\s*(${unitWords})(?![a-z0-9])\\.?|\\(\\s*(\\d{1,2})\\s*\\)\\s*(\\d+(?:[.,]\\d+)*)?`, 'g')

export function parseSheetSearch(query) {
  const tokens = []
  const rest = foldText(query).replace(/r\$/g, ' ').replace(measurePattern, (_all, line, quantity, unit, bareLine, bareQuantity) => {
    const typed = quantity ?? bareQuantity
    tokens.push({ line: Number(line ?? bareLine) || null, quantities: typed ? quantities(typed) : null, unit: unitOf(unit) })
    return ' '
  }).replace(/(nao\s+)?\benviad[ao]s?\b/g, (_all, not) => {
    // "não enviada" is what the row says of its current quote, not two loose words.
    tokens.push({ sent: !not })
    return ' '
  })
  for (const word of rest.split(/[\s+;|]+/)) if (word.replace(/[^\p{L}\p{N}✓]/gu, '')) tokens.push({ word: word.replace(/^[.,;:]+|[.,;:]+$/g, '') })
  return tokens
}

const same = (a, b) => Math.abs(a - b) < 0.005
function hasMeasure(lines, token) {
  const candidates = lines.filter((line) => (token.line == null || line.line === token.line) && (!token.unit || line.unit === token.unit))
  if (!token.quantities) return candidates.length > 0
  if (candidates.some((line) => token.quantities.some((value) => same(value, line.quantity)))) return true
  // Divided hours (7 h normal + 2 h noturna on the same line) are also found by their sum, and the whole quote by its total.
  const sums = new Map()
  for (const line of candidates) sums.set(`${line.unit}${line.line}`, (sums.get(`${line.unit}${line.line}`) || 0) + line.quantity)
  if (token.line == null) for (const unit of new Set(candidates.map((line) => line.unit))) sums.set(unit, candidates.filter((line) => line.unit === unit).reduce((total, line) => total + line.quantity, 0))
  return [...sums.values()].some((sum) => token.quantities.some((value) => same(value, sum)))
}

const months = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const dayForms = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? [dayText(day), `${dayText(day).slice(0, 6)}${day.slice(2, 4)}`, months[Number(day.slice(5, 7)) - 1]] : []
const valueForms = (value) => value == null ? [] : [wholeValue(value), String(Math.round(value)), Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), Number(value).toFixed(2), Number(value).toFixed(2).replace('.', ',')]
const bahiaDay = (at) => at ? new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Bahia' }) : ''
const haystack = (terms) => foldText(terms.filter((term) => term != null && term !== '').join(' | '))

const quoteText = (quote) => haystack([
  quote.number, ...dayForms(quote.day), ...dayForms(bahiaDay(quote.generatedAt)), ...dayForms(bahiaDay(quote.sentAt)), quote.generatedByName, quote.sentByName, ...valueForms(quote.total),
  ...[...(quote.labor || []), ...(quote.materials || [])].flatMap((line) => [lineText(line), number(line.quantity), String(line.quantity), line.description, line.sap]),
])

// `extra`: what only the screen knows (the situation of the OS). Null when the row is not found; otherwise which quote was (0 is
// the one shown; null, when the words are spread over more than one).
export function findInSheet(row, tokens, extra = []) {
  if (!tokens.length) return { quote: 0 }
  const common = haystack([row.offerCode, row.orderCode, row.service, row.description, ...row.requesters, row.buyer, row.company, row.purchaseOrderNumber, ...dayForms(row.requestedDay), ...(row.mark ? [nestleMarks[row.mark.value]] : []), ...(row.files || []), ...extra])
  const quotes = row.quotes.map((quote) => ({ text: quoteText(quote), lines: [...(quote.labor || []), ...(quote.materials || [])] }))
  const found = (quote, token) => 'sent' in token ? Boolean(row.quotes[0].sentAt) === token.sent : token.word ? common.includes(token.word) || quote.text.includes(token.word) : hasMeasure(quote.lines, token)
  const index = quotes.findIndex((quote) => tokens.every((token) => found(quote, token)))
  if (index >= 0) return { quote: index }
  // Words may be of different quotes ("2022959 2022968"); hours and material are of one quote only.
  const measures = tokens.filter((token) => !token.word && !('sent' in token))
  return quotes.some((quote) => measures.every((token) => found(quote, token))) && tokens.every((token) => quotes.some((quote) => found(quote, token))) ? { quote: null } : null
}
