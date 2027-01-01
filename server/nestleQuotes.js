import { Router } from 'express'
import { changeOffer, changePurchaseInfo, readStore } from './offers.js'
import { contractModelFor } from './contractTables.js'
import { offerRequesterNames } from './offerRequesters.js'
import { requestDay } from './retroactiveEntry.js'
import { quotesOf } from './quoteHistory.js'
import { upperText } from './workText.js'
import { dayText, earlierNumbers, linesText, nestleMarks } from './nestleSheet.js'
import { nestleSheetPdf } from './nestleSheetPdf.js'
import { workTitle } from './offerItems.js'
import { purchaseOrderNumbers, receivedPurchaseOrders } from './purchaseOrderNumbers.js'

// Orçamentos Nestlé (2026-12-12): every offer with a quote on the Nestlé sheet (FS-3055) is a row, by itself: nothing is typed
// besides the PDC (the client's purchase order) and the Status. The numbers of the earlier quotes come from the history of the
// offer (server/quoteHistory.js) and, for the ones from before it, from the e-mails.

// The lines with something on them, with the number each one has on the printed sheet (a divided line keeps its number).
function sheetLines(entries, unitOf) {
  const ids = [...new Set((entries || []).map((entry) => entry.id))]
  return (entries || []).filter((entry) => Number(entry.quantity) > 0).map((entry) => ({ line: ids.indexOf(entry.id) + 1, quantity: Number(entry.quantity), unit: unitOf(entry), description: entry.description || '', sap: entry.sap || '', ...(entry.situation && entry.situation !== 'normal' ? { situation: entry.situation } : {}) }))
}
const materialUnit = (entry) => String(entry.unit || 'kg').trim().toLowerCase().replace(/\.$/, '')
const bahiaDay = (at) => at ? new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Bahia' }) : null

const ofNestle = (offer) => contractModelFor(offer) === 'nestle' || [offer.proposal, ...(offer.quoteHistory || [])].some((quote) => quote?.document?.model === 'nestle')
const orderOf = (store, offer) => offer.orderCode ? store.orders.find((order) => order.code === offer.orderCode) : null

export function nestleQuoteRow(store, offer) {
  if (!ofNestle(offer)) return null
  const quotes = quotesOf(store, offer).items
  if (!quotes.some((quote) => quote.model === 'nestle')) return null
  const documents = new Map([['current', offer.proposal?.document], ...(offer.quoteHistory || []).map((quote) => [quote.id, quote.document])])
  const order = orderOf(store, offer)
  return {
    offerId: offer.id, offerCode: offer.code, orderCode: order?.code || null, status: offer.status, declined: Boolean(offer.proposalDecline),
    company: offer.company || '', requestedDay: requestDay(offer.requestedAt), requesters: offerRequesterNames(offer), buyer: offer.buyer || '',
    service: upperText(workTitle(offer)), description: upperText([offer.description, offer.itemDescription].filter(Boolean).join('\n')), files: (offer.attachments || []).map((file) => file.name),
    purchaseOrderNumber: String((order || offer).purchaseOrderNumber || ''), mark: offer.nestleMark || null,
    quotes: quotes.map(({ id, number, model, total, generatedAt, generatedByName, current, sentAt, sentByName, file }) => {
      const document = documents.get(id)
      return {
        id, number, model, current, generatedAt, generatedByName, sentAt, sentByName, file: Boolean(file),
        total: document?.total ?? total ?? null, day: document?.date || bahiaDay(generatedAt || sentAt),
        // A quote kept only as the PDF of an e-mail has no hours nor materials to show.
        labor: document?.labor ? sheetLines(document.labor, () => 'h') : null, materials: document?.materials ? sheetLines(document.materials, materialUnit) : null,
      }
    }),
  }
}
// The largest number first, as the last one filled in on the paper.
export const nestleQuoteRows = (store) => store.offers.map((offer) => nestleQuoteRow(store, offer)).filter(Boolean)
  .sort((a, b) => String(b.quotes[0].number).localeCompare(String(a.quotes[0].number), 'pt-BR', { numeric: true }))

// The same sheet the office printed: title, the nine columns and, in orange, the rows whose PDC arrived (the highlighter).
const columns = [['DATA', 12], ['SOLICITANTE', 19], ['COTAÇÃO', 13], ['DESCRIÇÃO', 46], ['SERVIÇO', 30], ['MATERIAL', 26], ['R$', 11], ['PDC', 16], ['STATUS', 18]]
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
export async function nestleWorkbook(rows) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'GMAC Metalúrgica'
  workbook.title = 'Pedidos de orçamento - Nestlé'
  const sheet = workbook.addWorksheet('PEDIDOS DE ORÇAMENTO', { views: [{ state: 'frozen', ySplit: 3 }] })
  sheet.columns = columns.map(([, width]) => ({ width }))
  const line = { style: 'thin', color: { argb: 'FF404040' } }, border = { top: line, bottom: line, left: line, right: line }
  sheet.mergeCells(1, 1, 1, columns.length)
  Object.assign(sheet.getCell('A1'), { value: 'PEDIDOS DE ORÇAMENTO - NESTLÉ', fill: solid('FF4472C4'), font: { name: 'Calibri', size: 20, bold: true, color: { argb: 'FFFFFFFF' } }, alignment: { horizontal: 'center', vertical: 'middle' } })
  sheet.getRow(1).height = 34
  sheet.getRow(2).height = 6
  const heading = sheet.getRow(3)
  heading.values = columns.map(([name]) => name)
  heading.height = 22
  heading.eachCell((cell) => Object.assign(cell, { fill: solid('FFD6DCE4'), font: { name: 'Calibri', size: 11, bold: true }, alignment: { horizontal: 'center', vertical: 'middle' }, border }))
  for (const row of rows) {
    const [quote] = row.quotes, earlier = earlierNumbers(row), purchaseOrders = purchaseOrderNumbers(row.purchaseOrderNumber), mark = (value) => row.mark?.value === value ? '( X )' : '(   )'
    const number = /^\d{1,15}$/.test(quote.number) && !earlier.length ? Number(quote.number) : { richText: [{ text: quote.number || 'S/N', font: { name: 'Calibri', size: 12, bold: true } }, ...(earlier.length ? [{ text: `\n${earlier.join('\n')}`, font: { name: 'Calibri', size: 9, color: { argb: 'FF595959' } } }] : [])] }
    const added = sheet.addRow([dayText(quote.day), row.requesters.map(upperText).join(', '), number, row.service, quote.labor ? linesText(quote.labor).toUpperCase() || '—' : '', quote.materials ? linesText(quote.materials).toUpperCase() || '—' : '', quote.total == null ? '' : Math.round(quote.total), purchaseOrders.join('\n'), `${mark('pa')} ${nestleMarks.pa} ${mark('done')} ${nestleMarks.done}`])
    added.eachCell({ includeEmpty: true }, (cell, index) => {
      Object.assign(cell, { border, font: { name: 'Calibri', size: 11, bold: index === 3 }, alignment: { horizontal: index === 4 ? 'left' : 'center', vertical: 'middle', wrapText: true }, ...(row.purchaseOrderNumber ? { fill: solid('FFF8CBAD') } : {}) })
      if (index === 7) cell.numFmt = '#,##0'
    })
    const linesOf = (index) => Math.ceil(String(added.getCell(index).value ?? '').length / (columns[index - 1][1] - 2))
    added.height = Math.max(30, 16 * Math.max(earlier.length + 1, purchaseOrders.length, ...[2, 4, 5, 6].map(linesOf)) + 6)
  }
  sheet.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:3', margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } }
  sheet.headerFooter.oddFooter = '&RPágina &P de &N'
  return workbook.xlsx.writeBuffer()
}

export default function createNestleQuotesRouter(requireAdmin) {
  const router = Router()
  const fail = (message, status) => { throw Object.assign(new Error(message), { status }) }
  const handle = (run) => async (request, response) => {
    try { await run(request, response) } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      console.error('Falha nos orçamentos Nestlé:', error)
      response.status(500).json({ message: 'Não foi possível concluir a operação.' })
    }
  }
  router.get('/nestle-quotes', requireAdmin, handle(async (_request, response) => {
    response.set('Cache-Control', 'no-store').json({ items: nestleQuoteRows(await readStore()) })
  }))
  // { purchaseOrderNumber } and/or { mark }: what is not sent is not touched; empty removes it.
  router.put('/nestle-quotes/:id', requireAdmin, handle(async (request, response) => {
    const body = request.body ?? {}
    if ('mark' in body && body.mark && !Object.hasOwn(nestleMarks, body.mark)) fail('Status inválido.', 400)
    const row = await changeOffer(request, (store) => {
      const offer = store.offers.find((item) => item.id === request.params.id)
      if (!offer || !nestleQuoteRow(store, offer)) fail('Orçamento não encontrado.', 404)
      if ('purchaseOrderNumber' in body) {
        const order = orderOf(store, offer)
        // With the OS, it is the Nº do pedido de compra of Ver OS. Before it, the offer keeps it for the acceptance.
        if (order) changePurchaseInfo(order, { purchaseOrderNumber: body.purchaseOrderNumber }, request.adminName)
        else {
          const value = receivedPurchaseOrders(body.purchaseOrderNumber)
          if (value) offer.purchaseOrderNumber = value
          else delete offer.purchaseOrderNumber
        }
      }
      if ('mark' in body) {
        if (body.mark) offer.nestleMark = { value: body.mark, at: new Date().toISOString(), byName: request.adminName || null }
        else delete offer.nestleMark
      }
      return nestleQuoteRow(store, offer)
    })
    response.json({ item: row })
  }))
  // The rows on the screen, in its order (`ids`, of the offers); without them, all of them. `format`: xlsx (default) or pdf, which
  // also says on top which filters the screen had (`filters`, a text); `picture`: the pages the PNG is drawn from.
  router.post('/nestle-quotes/export', requireAdmin, handle(async (request, response) => {
    const rows = nestleQuoteRows(await readStore()), ids = request.body?.ids
    if (ids != null && !Array.isArray(ids)) fail('Lista inválida.', 400)
    const chosen = ids ? ids.map((id) => rows.find((row) => row.offerId === id)).filter(Boolean) : rows
    response.set('Cache-Control', 'no-store')
    if (request.body?.format === 'pdf') return response.type('application/pdf').attachment('Pedidos de orcamento - Nestle.pdf').send(await nestleSheetPdf(chosen, { filters: String(request.body?.filters ?? '').trim().slice(0, 300), picture: request.body?.picture === true }))
    const file = Buffer.from(await nestleWorkbook(chosen))
    response.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('Pedidos de orcamento - Nestle.xlsx').send(file)
  }))
  return router
}
