// Peça/serviço and descrição of offers and OS (2026-11-30). The system keeps them in capital letters: every screen
// shows them so and the store saves them so (store.js applies upperWorkTexts when it reads and when it writes, so a
// text typed in small letters, an older record or one changed by hand in the database comes out in capitals as well).
// What goes to the client (proposal PDF and e-mail) is written as a sentence instead: first letter in capital, the rest
// in small letters (sentenceText). The proposal form opens with the text already in that form, so whoever reviews it
// sees what the client will receive and fixes what the rule could not guess (a name, a sigla) before the PDF.
// Shared by the server and the screens (no Node imports here).

export const upperText = (value) => String(value ?? '').toLocaleUpperCase('pt-BR')

// The texts kept in capitals: name and description of offers, OS and cancelled OS and, since 2026-12-04, their
// solicitantes and comprador, with the names of Cadastros › Solicitantes and Compradores. The proposal documents already
// generated (proposal.document) and the e-mails already sent stay exactly as they were.
const WORK_COLLECTIONS = ['offers', 'orders', 'cancelledOrders']
const CONTACT_COLLECTIONS = ['requesters', 'buyers']
const upperField = (record, key) => {
  if (typeof record?.[key] !== 'string' || record[key] === upperText(record[key])) return false
  record[key] = upperText(record[key])
  return true
}
export function upperWork(record) {
  if (!record || typeof record !== 'object') return false
  let changed = false
  for (const key of ['service', 'description', 'itemDescription', 'requester', 'buyer']) if (upperField(record, key)) changed = true
  if (Array.isArray(record.requesters)) for (const person of record.requesters) if (upperField(person, 'name')) changed = true
  const details = record.resources?.serviceDescription
  if (typeof details === 'string' && details !== upperText(details)) { record.resources.serviceDescription = upperText(details); changed = true }
  return changed
}
// How many records changed (0 when everything was already in capitals).
export function upperWorkTexts(data) {
  let count = 0
  for (const name of WORK_COLLECTIONS) for (const record of Array.isArray(data?.[name]) ? data[name] : []) if (upperWork(record)) count++
  for (const name of CONTACT_COLLECTIONS) for (const record of Array.isArray(data?.[name]) ? data[name] : []) if (upperField(record, 'name')) count++
  return count
}

// Two texts are the same when only the letter case, the spaces or the blank lines differ.
export const sameWorkText = (a, b) => upperText(a).replace(/\s+/g, ' ').trim() === upperText(b).replace(/\s+/g, ' ').trim()

// ---------- "Primeira letra maiúscula" for the client.
// Siglas that stay in capitals even with vowels (the ones without vowels, like CNC, WM or PVC, are kept by the rule
// below). Words that are also common Portuguese words ("os", "eta"...) are not here.
const SIGLAS = new Set(['SAE', 'AISI', 'ABNT', 'ASTM', 'ASME', 'ANSI', 'ISO', 'DIN', 'API', 'UNC', 'UNF', 'UHMW', 'PEAD', 'PU', 'EPI', 'EPIS', 'ETE', 'IHM', 'MIG', 'TIG', 'MAG', 'CNPJ', 'NF', 'NFE', 'GMAC', 'LTDA', 'EUA', 'OEM'])
// Measures written in small letters: always these, and the short ones only right after a number ("3 M", "2 UN").
const UNITS = new Set(['MM', 'CM', 'KM', 'KG', 'MG', 'ML', 'PÇ', 'PÇS', 'PCS', 'MTS'])
const UNITS_AFTER_NUMBER = new Set([...UNITS, 'M', 'MT', 'G', 'H', 'MIN', 'UN', 'UND', 'PC', 'L', 'T'])
const LETTER = /\p{L}/u, LOWER = /\p{Ll}/u, VOWEL = /[AEIOUÁÉÍÓÚÂÊÔÃÕÀÜY]/
// A size or a measure: digits with x, quotes, Ø and fractions, optionally ending in a unit ("1200X2000MM", "1045Ø3", "96KG").
const MEASURE = new RegExp(`^[\\d.,/"”“'´Ø]*\\d[\\d.,/"”“'´Ø]*(?:X[\\d.,/"”“'´Ø]+)*(?:${[...UNITS_AFTER_NUMBER].join('|')})?$`, 'u')

function wordCase(core, afterNumber) {
  if (!LETTER.test(core)) return core
  const upper = upperText(core)
  if (SIGLAS.has(upper)) return upper
  // With a number: a measure goes in small letters ("7500mm"); in a code, a word glued to it does too ("pacote02"),
  // while short letters and siglas stay ("SAE1020", "M12", "3”SCH", "220V").
  if (/\d/.test(core)) return MEASURE.test(upper) ? core.toLocaleLowerCase('pt-BR') : upper.replace(/\p{L}+/gu, (run) => run.length >= 4 && VOWEL.test(run) && !SIGLAS.has(run) ? run.toLocaleLowerCase('pt-BR') : run)
  if (UNITS.has(upper) || (afterNumber && UNITS_AFTER_NUMBER.has(upper))) return core.toLocaleLowerCase('pt-BR')
  // MD-EP, NF-E: short parts joined by hyphens are codes; PORTA-FERRAMENTA is a word.
  const parts = upper.split('-')
  if (parts.length > 1 && parts.every((part) => part.length && part.length <= 3)) return upper
  // Two or more letters without a vowel are a sigla (CNC, WM, PVC, SCH, NBR).
  if ([...upper].filter((char) => LETTER.test(char)).length >= 2 && !VOWEL.test(upper)) return upper
  return core.toLocaleLowerCase('pt-BR')
}

function sentenceLine(line) {
  const tokens = line.split(/(\s+)/)
  let previous = ''
  const words = tokens.map((token) => {
    if (!token || /^\s+$/.test(token)) return token
    const [, lead, core, trail] = token.match(/^([^\p{L}\p{N}Ø]*)(.*?)([^\p{L}\p{N}Ø]*)$/u)
    // A letter between quotes names a measure of a drawing (medida "A").
    const quoted = [...core].length === 1 && /["”“']$/.test(lead) && /^["”“']/.test(trail)
    const result = lead + (quoted ? upperText(core) : wordCase(core, /\d["”']?$/.test(previous))) + trail
    previous = token
    return result
  })
  // The diameter sign is a symbol: it never becomes "ø". The same for the currency: "R$ 78,00", "R$/hora", "US$".
  const text = words.join('').replace(/ø/g, 'Ø').replace(/(?<![\p{L}\p{N}])(?:r|us?)\$/gu, upperText)
  // First letter of the line and of each sentence in capitals (not when the line starts with a number: "02 peças").
  return text.replace(/(^[^\p{L}\d]*|[.!?]\s+[^\p{L}\d]*)(\p{Ll})/gu, (match, before, letter) => before + letter.toLocaleUpperCase('pt-BR'))
}

// Text in capitals becomes a sentence; a text that already has small letters was written that way on purpose and only
// gets its first letter in capitals.
export function sentenceText(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (LOWER.test(text.replace(/ø/g, ''))) return text.replace(/^([^\p{L}\d]*)(\p{Ll})/u, (match, before, letter) => before + letter.toLocaleUpperCase('pt-BR'))
  return text.split(/\r?\n/).map((line) => sentenceLine(line.trim())).join('\n')
}

// The description as topics of the proposal: one per line, each as a sentence.
export const sentenceLines = (value) => String(value ?? '').split(/\r?\n/).map((line) => sentenceText(line)).filter(Boolean)
