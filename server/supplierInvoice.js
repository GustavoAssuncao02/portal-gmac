import { digits, loadPdfjs, money, readInvoices, readPage } from './invoiceImport.js'
import { invoiceNumber } from './payableRules.js'

// Reads the notes GMAC receives from its suppliers (DANFE of an NF-e, 2026-12-03): supplier, number, dates, total, freight,
// taxes, discount and due dates. Each supplier prints its own layout, so a field is looked for by its label, never by a
// fixed place, and what is not found stays blank for the person to fill in. The products are not read: the materials
// are typed by the person. The bank slip that often comes in the same PDF only helps when the note has no due dates.
// Nothing here saves anything.

const DATE = /\b(\d{2})\/(\d{2})\/(\d{4}|\d{2})\b/
const MONEY = /\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)/
function isoDate(text) {
  const match = DATE.exec(text || '')
  if (!match) return null
  const [, day, month, year] = match
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null
  return `${year.length === 2 ? `20${year}` : year}-${month}-${day}`
}
const centsOf = (text) => { const found = MONEY.exec(text || ''); return found ? money(found[0]) : null }
const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()
const brl = (value) => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function validCnpj(text) {
  if (!/^\d{14}$/.test(text) || /^(\d)\1+$/.test(text)) return false
  const check = (size) => {
    let sum = 0
    for (let index = 0, weight = size - 7; index < size; index++) { sum += Number(text[index]) * weight; weight = weight === 2 ? 9 : weight - 1 }
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return check(12) === Number(text[12]) && check(13) === Number(text[13])
}
// The 44 digits of the access key: state (2), year and month (4), CNPJ (14), model (2), series (3), number (9), type (1),
// code (8) and check digit (1). Found even when other digits of the page touch it, because the parts must all be valid.
export function validAccessKey(key) {
  if (!/^\d{44}$/.test(key) || !['55', '57', '62', '65', '66'].includes(key.slice(20, 22))) return false
  const month = Number(key.slice(4, 6))
  if (month < 1 || month > 12 || !validCnpj(key.slice(6, 20))) return false
  let sum = 0
  for (let index = 42, weight = 2; index >= 0; index--) { sum += Number(key[index]) * weight; weight = weight === 9 ? 2 : weight + 1 }
  const rest = sum % 11
  return (rest < 2 ? 0 : 11 - rest) === Number(key[43])
}
function accessKey(page) {
  for (const text of [...page.rows.map((row) => row.text), page.raw]) {
    for (const run of text.replace(/(\d)[ .\-\n]+(?=\d)/g, '$1').match(/\d{44,}/g) || []) {
      for (let start = 0; start + 44 <= run.length; start++) if (validAccessKey(run.slice(start, start + 44))) return run.slice(start, start + 44)
    }
  }
  return ''
}

// Some issuers draw each word apart ("VALOR" "TOTAL" "DA" "NOTA"): words of the same line that almost touch are one cell.
function cellsOf(page) {
  const cells = []
  for (const row of page.rows) {
    let open = null
    for (const piece of row.pieces) {
      if (open && piece.x - (open.x + open.width) < Math.min(4.5, open.size * 0.62)) {
        open.text += ` ${piece.text}`
        open.width = piece.x + piece.width - open.x
      } else { open = { text: piece.text, x: piece.x, y: piece.y, width: piece.width, size: piece.size }; cells.push(open) }
    }
  }
  return cells.map((cell) => ({ ...cell, plain: plain(cell.text) }))
}
const findCell = (cells, pattern, below = Infinity) => cells.filter((cell) => cell.y < below && pattern.test(cell.plain)).sort((a, b) => b.y - a.y || a.x - b.x)[0] || null
// What is written under a label, from it to the next label of the same line.
function under(cells, label) {
  if (!label) return ''
  const right = cells.filter((cell) => Math.abs(cell.y - label.y) < 2.5 && cell.x > label.x + 2).reduce((min, cell) => Math.min(min, cell.x), Infinity)
  const found = cells.filter((cell) => cell.y < label.y - 2.5 && cell.y > label.y - 17 && cell.x >= label.x - 6 && cell.x < right - 1).sort((a, b) => b.y - a.y || a.x - b.x)
  return found.length ? found.filter((cell) => Math.abs(cell.y - found[0].y) < 2.5).map((cell) => cell.text).join(' ') : ''
}

// The due dates of the box FATURA / DUPLICATA. The value of each date is beside it or under it; the way of reading that
// closes with the total of the note wins.
function installmentsOf(page, totalCents) {
  const rows = page.rows.map((row) => ({ y: row.y, plain: plain(row.text), pieces: row.pieces }))
  const tax = rows.find((row) => /CALCULO DO IMPOSTO|BASE DE CALC/.test(row.plain))
  const title = rows.find((row) => (!tax || row.y > tax.y) && /(^|[^A-Z])(FATURAS?|DUPLICATAS?|COBRANCA)([^A-Z]|$)/.test(row.plain) && !/RECEBEMOS|CONSTANTES/.test(row.plain))
  if (!title) return []
  const box = rows.filter((row) => row.y <= title.y + 1 && (tax ? row.y > tax.y + 1 : row.y > title.y - 60))
  const dates = [], values = []
  for (const row of box) for (const piece of row.pieces) {
    for (const match of piece.text.matchAll(/\b\d{2}\/\d{2}\/(?:\d{4}|\d{2})\b/g)) if (isoDate(match[0])) dates.push({ iso: isoDate(match[0]), y: row.y, x: piece.x + piece.width * match.index / piece.text.length })
    for (const match of piece.text.matchAll(/\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)/g)) values.push({ cents: money(match[0]), y: row.y, x: piece.x + piece.width * match.index / piece.text.length })
  }
  if (!dates.length) return []
  const total = (list) => list.reduce((sum, row) => sum + (row.valueCents || 0), 0)
  const inOrder = dates.length === values.length ? dates.map((date, index) => ({ dueDate: date.iso, valueCents: values[index].cents })) : null
  const free = new Set(values)
  const near = dates.map((date) => {
    const nextDate = dates.filter((other) => other.y === date.y && other.x > date.x).reduce((min, other) => Math.min(min, other.x), Infinity)
    const beside = [...free].filter((value) => value.y === date.y && value.x > date.x && value.x < nextDate).sort((a, b) => a.x - b.x)[0]
    const below = [...free].filter((value) => value.y < date.y && value.y > date.y - 24 && Math.abs(value.x - date.x) < 60).sort((a, b) => b.y - a.y || Math.abs(a.x - date.x) - Math.abs(b.x - date.x))[0]
    const value = beside || below
    if (value) free.delete(value)
    return { dueDate: date.iso, valueCents: value?.cents ?? null }
  })
  const closes = [near, inOrder].find((list) => list && totalCents && total(list) === totalCents)
  if (closes) return closes
  return dates.length === 1 && totalCents ? [{ dueDate: dates[0].iso, valueCents: totalCents }] : near
}

// The bank slip: the 47 digits of its line carry the due date (days counted from a base date) and the value.
export function bankSlip(text) {
  const run = text.replace(/(\d)[ .]+(?=\d)/g, '$1').match(/(?<!\d)\d{47}(?!\d)/)
  if (!run) return null
  const factor = Number(run[0].slice(33, 37)), valueCents = Number(run[0].slice(37))
  // The counter went back to 1000 on 2025-02-22 (it had reached 9999).
  const dueDate = factor >= 1000 ? new Date(Date.UTC(2025, 1, 22) + (factor - 1000) * 86400000).toISOString().slice(0, 10) : null
  return { dueDate, valueCents: valueCents || null }
}

const blank = () => ({ kind: 'other', supplierName: '', supplierDocument: '', supplierUf: '', accessKey: '', documentNumber: '', issueDate: null, totalCents: null, productsCents: null, freightCents: 0, taxesCents: 0, discountCents: 0, installments: [], warnings: [] })

// The issuer's name, as in the receipt of the note ("Recebemos de X os produtos...").
function issuerName(page) {
  const text = page.raw.replace(/\s+/g, ' ')
  const rows = page.rows.map((row) => row.text).join(' ').replace(/\s+/g, ' ')
  const found = /RECEBEMOS\s+DE\s+(.{3,140}?)\s+(?:OS\s+PRODUTOS|OS\s+SERVI|AS\s+MERCADORIAS)/i.exec(rows) || /RECEBEMOS\s+DE\s+(.{3,140}?)\s+(?:OS\s+PRODUTOS|OS\s+SERVI|AS\s+MERCADORIAS)/i.exec(text)
  return found ? found[1].replace(/\s*\bNF-?e\b.*$/i, '').replace(/[\s,;:-]+$/, '').trim().slice(0, 120) : ''
}

const stateCodes = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF' }

function readDanfe(page, key) {
  const cells = cellsOf(page), note = { ...blank(), kind: 'nfe', accessKey: key }
  if (key) Object.assign(note, { supplierDocument: key.slice(6, 20), supplierUf: stateCodes[Number(key.slice(0, 2))] || '', documentNumber: invoiceNumber(key.slice(25, 34)) })
  note.supplierName = issuerName(page)
  if (!note.documentNumber) note.documentNumber = invoiceNumber(/\bN[º°o.]+\s*:?\s*(\d{1,3}(?:\.\d{3})+|\d{3,9})\b/.exec(page.rows.map((row) => row.text).join('\n'))?.[1])
  note.issueDate = isoDate(under(cells, findCell(cells, /^DATA (DA |DE )?EMISSAO$/))) || isoDate(/EMISS[ÃA]O:?\s*(\d{2}\/\d{2}\/\d{2,4})/i.exec(page.raw.replace(/\s+/g, ' '))?.[1])
  const tax = findCell(cells, /CALCULO DO IMPOSTO/) || findCell(cells, /^BASE DE CALC/)
  const below = tax ? tax.y + 1 : Infinity
  const amount = (pattern) => centsOf(under(cells, findCell(cells, pattern, below)))
  note.totalCents = amount(/^(VALOR|VLR\.?|V\.) TOTAL (DA )?(NOTA|NF-?E)( FISCAL)?$/) || centsOf(/VALOR TOTAL:?\s*(?:R\$)?\s*([\d.]+,\d{2})/i.exec(page.raw.replace(/\s+/g, ' '))?.[1])
  note.productsCents = amount(/^(VALOR|VLR\.?|V\.) TOTAL (DOS |DE )?PRODUTOS$/)
  const ipi = amount(/^(VALOR|VLR\.?|V\.) (TOTAL )?(DO |DE )?IPI$/) || 0
  const st = amount(/^(VALOR|VLR\.?|V\.) (DO |DE )?ICMS (SUBST|S\.? ?T)/) || 0
  const freight = amount(/^(VALOR|VLR\.?|V\.) (DO |DE )?FRETE$/) || 0, insurance = amount(/^(VALOR|VLR\.?|V\.) (DO |DE )?SEGURO$/) || 0
  const others = amount(/^(VALOR |VLR\.? )?(DAS |DE )?OUTRAS DESP/) || 0, discount = amount(/^((VALOR|VLR\.?|V\.) )?(DO |DE )?DESCONTO$/) || 0
  Object.assign(note, { freightCents: freight + insurance + others, taxesCents: ipi + st, discountCents: discount })
  // What was read only counts when it closes with the total: a wrong freight or tax would spoil the cost of the materials.
  if (note.productsCents != null && note.totalCents != null && note.productsCents + note.freightCents + note.taxesCents - note.discountCents !== note.totalCents) {
    const difference = note.totalCents - note.productsCents
    Object.assign(note, { freightCents: 0, taxesCents: difference > 0 ? difference : 0, discountCents: difference < 0 ? -difference : 0 })
  }
  note.installments = installmentsOf(page, note.totalCents)
  return note
}

// Service notes (NFS-e) in the layouts the portal already knows; the supplier is the issuer.
async function readServices(bytes, pages) {
  let read
  try { read = await readInvoices(bytes) } catch { return [] }
  return read.notes.filter((row) => row.kind === 'nfse').map((row) => {
    const text = row.pages.map((number) => pages[number - 1]?.raw || '').join('\n')
    const documents = [...text.matchAll(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g)].map((match) => digits(match[0])).filter(validCnpj)
    const supplierDocument = row.emitterDocument || documents.find((item) => item !== row.customerDocument) || ''
    const netCents = row.netCents || (row.valueCents != null ? row.valueCents - (row.issCents || 0) : null)
    const warnings = [...row.warnings]
    if (netCents != null && row.valueCents != null && netCents !== row.valueCents) warnings.push(`A nota é de ${brl(row.valueCents)} e o valor a pagar, sem o ISS retido, é ${brl(netCents)}.`)
    return { ...blank(), kind: 'nfse', supplierDocument, documentNumber: invoiceNumber(row.documentNumber), issueDate: row.issueDate, totalCents: netCents, productsCents: netCents, installments: row.installments.length === 1 ? [{ dueDate: row.installments[0].dueDate, valueCents: netCents }] : row.installments.length && row.valueCents === netCents ? row.installments : [], warnings, description: row.description || '' }
  })
}

// Every note of the PDF. A page without a note of its own (a bank slip, a receipt) belongs to the note before it.
export async function readSupplierInvoices(bytes) {
  const { getDocument } = await loadPdfjs()
  const loading = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 })
  let document
  try { document = await loading.promise }
  catch { throw Object.assign(new Error('Não foi possível abrir o arquivo como PDF.'), { status: 400 }) }
  const pages = []
  try { for (let number = 1; number <= document.numPages; number++) pages.push(await readPage(await document.getPage(number))) } finally { await loading.destroy() }
  const found = []
  for (const page of pages) {
    const key = accessKey(page), text = plain(page.rows.map((row) => row.text).join(' '))
    const open = found.at(-1)
    if (key && open?.key === key || !key && open) { open.pages.push(page); continue }
    // A page names the DANFE or shows an access key; a bank slip on the first page waits for its note.
    if (key || /\bDANF-?E\b/.test(text)) found.push({ key, pages: [page] })
  }
  let notes = found.map((item) => ({ ...readDanfe(item.pages[0], item.key), pages: item.pages }))
  if (!notes.length) notes = (await readServices(bytes, pages)).map((note) => ({ ...note, pages }))
  if (!notes.length) notes = [{ ...blank(), pages, warnings: [pages.some((page) => page.pieces.length) ? 'Não foi possível reconhecer a nota neste PDF. Preencha os dados.' : 'O PDF é uma imagem, sem texto para ler. Preencha os dados.'] }]
  return notes.map(({ pages: own, ...note }) => {
    // Without due dates in the note, the slip of the same PDF tells them, when there is only one note to pay.
    if (!note.installments.length && notes.length === 1) {
      const slips = pages.map((page) => bankSlip(page.rows.map((row) => row.text).join('\n'))).filter((slip) => slip?.dueDate)
      const unique = slips.filter((slip, index) => slips.findIndex((other) => other.dueDate === slip.dueDate && other.valueCents === slip.valueCents) === index)
      if (unique.length) note.installments = unique.map((slip) => ({ dueDate: slip.dueDate, valueCents: slip.valueCents })).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      if (unique.length && !note.totalCents && unique.every((slip) => slip.valueCents)) note.totalCents = unique.reduce((sum, slip) => sum + slip.valueCents, 0)
    }
    const sum = note.installments.reduce((total, row) => total + (row.valueCents || 0), 0)
    if (note.installments.length && note.totalCents && sum !== note.totalCents) note.warnings = [...note.warnings, 'A soma das parcelas lidas é diferente do total da nota. Confira os vencimentos.']
    return note
  })
}
