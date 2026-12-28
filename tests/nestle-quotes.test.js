import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia } from '../server/payableRules.js'
import { findInSheet, linesText, parseSheetSearch } from '../server/nestleSheet.js'

// Orçamentos Nestlé (2026-12-12): the paper sheet of the office, filled in by the portal. Every Nestlé offer with a quote is a
// row; only the PDC and the Status are typed. The people and numbers here are made up.
const nestle = '60.409.075/0120-88'
const pdf = 'JVBERi0xLjQK'

async function setUp(t) {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  await (await f.serverModule('stageCatalog.js')).ensureStageCatalog()
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Centro de usinagem', type: 'CNC', sector: 'Usinagem', hourlyRate: 100 })).data.item
  const rows = async () => (await f.adminRequest('/nestle-quotes')).data.items
  const rowOf = async (offer) => (await rows()).find((row) => row.offerId === offer.id)
  const create = async (fields = {}) => {
    const result = await f.adminRequest('/offers', 'POST', { ...offerDraft, cnpj: nestle, company: 'Nestlé de teste', quantity: 1, labelNumber: '', ...fields })
    assert.equal(result.status, 201, JSON.stringify(result.data))
    return result.data.item
  }
  const plan = (offer, stage, minutes, materials, confirm) => {
    const body = { kind: 'service', description: offer.description, laborEntries: [], stages: [stage], stageTimes: { [stage]: minutes }, stageResources: { [stage]: { type: 'machine', id: machine.id } }, materials }
    return confirm ? f.confirmedRequest(`/offers/${offer.id}/resources`, 'PUT', body) : f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', body)
  }
  const form = async (offer) => (await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=nestle&value=0`)).data
  const generate = async (offer, changes = {}) => {
    const { draft } = await form(offer)
    const result = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'nestle', document: { ...draft, ...changes }, option: { key: 'A', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    return result.data.item
  }
  const send = async (offer, fileName) => {
    await f.mutateStore((store) => {
      const item = store.offers.find((entry) => entry.id === offer.id), { document } = item.proposal
      item.proposalEmails = [...(item.proposalEmails || []), { id: `mail-${(item.proposalEmails || []).length + 1}`, sentAt: new Date().toISOString(), sentByName: 'PESSOA DO ESCRITÓRIO', from: 'a@example.invalid', to: ['b@example.invalid'], cc: [], subject: 'Cotação', message: '', attachments: [{ id: 'a1', name: fileName || `FS-3055-${document.number}.pdf`, proposal: !fileName, type: 'application/pdf', data: pdf }] }]
    })
  }
  return { f, rows, rowOf, create, plan, form, generate, send }
}
const steel = (quantity) => [{ id: 'n1', name: 'Barra Metalica Aco Sae1020 1M', contractRow: 'fs-m4', unit: 'kg', quantity, unitPrice: 19.97 }]

test('a Nestlé offer is in the sheet by itself once it has a quote, with the line numbers of the FS-3055', async (t) => {
  const { f, rows, rowOf, create, plan, generate, send } = await setUp(t)
  const offer = await create({ service: 'Conjunto de peças', requesters: ['Solicitante de teste'] })
  const normal = await create({ cnpj: offerDraft.cnpj, company: 'Outro cliente' })
  assert.deepEqual(await rows(), [], 'nothing before the first quote')
  assert.equal((await plan(offer, 'ct-nestle-fs-l11', 9 * 60, steel(33))).status, 200)
  const quoted = await generate(offer)
  const [row] = await rows()
  assert.equal((await rows()).length, 1)
  assert.deepEqual([row.offerCode, row.orderCode, row.service, row.requesters, row.purchaseOrderNumber, row.mark], [offer.code, null, 'CONJUNTO DE PEÇAS', ['SOLICITANTE DE TESTE'], '', null])
  assert.deepEqual([linesText(row.quotes[0].labor), linesText(row.quotes[0].materials)], ['(11) 9 h', '(4) 33 kg'])
  assert.deepEqual([row.quotes[0].number, row.quotes[0].total, row.quotes[0].day, row.quotes[0].sentAt], [quoted.proposal.document.number, quoted.proposal.document.total, todayBahia(), null])
  assert.ok(!JSON.stringify(row).includes('"document"'), 'the list does not carry the documents')
  await send(offer)
  assert.equal((await rowOf(offer)).quotes[0].sentByName, 'PESSOA DO ESCRITÓRIO')
  // Sent with the file attached by hand, under another name: sent all the same, as the offer screen says.
  const byHand = await create({ service: 'Peça com anexo' })
  await plan(byHand, 'ct-nestle-fs-l7', 60, [])
  await generate(byHand)
  assert.equal((await rowOf(byHand)).quotes[0].sentAt, null)
  await send(byHand, 'cotacao assinada.pdf')
  assert.ok((await rowOf(byHand)).quotes[0].sentAt)
  // It is only for the office.
  assert.equal((await f.request('/nestle-quotes')).status, 401)
  assert.equal((await f.adminRequest(`/nestle-quotes/${normal.id}`, 'PUT', { mark: 'pa' })).status, 404)
})

test('a quote that never left keeps its number when made again; after being sent, the next one takes a new number', async (t) => {
  const { f, rowOf, create, plan, form, generate, send } = await setUp(t)
  const offer = await create()
  await plan(offer, 'ct-nestle-fs-l11', 540, steel(33))
  const first = (await generate(offer)).proposal.document.number
  const again = await form(offer)
  assert.equal(again.draft.number, first)
  assert.deepEqual([again.keptNumber, again.nextNumber], [first, String(Number(first) + 1)], 'the form offers the next one, if it left some other way')
  // Discarded by a change in the offer and made again: the same number, with the one before in the history.
  assert.equal((await plan(offer, 'ct-nestle-fs-l11', 600, steel(30), true)).status, 200)
  assert.equal((await form(offer)).draft.number, first)
  assert.equal((await generate(offer)).proposal.document.number, first)
  let row = await rowOf(offer)
  assert.deepEqual(row.quotes.map((quote) => [quote.number, linesText(quote.labor)]), [[first, '(11) 10 h'], [first, '(11) 9 h']])
  // Sent: the next one has its own number, and the one before stays below it.
  await send(offer)
  const next = await form(offer)
  assert.deepEqual([next.draft.number, next.keptNumber], [String(Number(first) + 1), undefined])
  const second = (await generate(offer)).proposal.document.number
  row = await rowOf(offer)
  assert.deepEqual([...new Set(row.quotes.map((quote) => quote.number))], [second, first])
  assert.deepEqual([Boolean(row.quotes[0].sentAt), Boolean(row.quotes[1].sentAt)], [false, true])
  // The numbers that only the history has are taken: another offer neither gets them nor repeats them without the warning.
  const other = await create({ service: 'Outra peça' })
  await plan(other, 'ct-nestle-fs-l7', 60, [])
  const otherForm = await form(other)
  assert.equal(otherForm.draft.number, String(Number(second) + 1))
  assert.deepEqual([otherForm.usedNumbers[first], otherForm.usedNumbers[second]], [offer.code, offer.code])
  // A number of another offer is not kept, even by a quote that never left.
  await generate(other)
  await f.mutateStore((store) => { for (const item of store.offers) item.proposal.document.number = '2000001' })
  assert.notEqual((await form(offer)).draft.number, '2000001')
})

test('the PDC typed in the sheet waits for the acceptance, goes to the OS and comes back with the undo; the Status is by hand', async (t) => {
  const { f, rowOf, create, plan, generate } = await setUp(t)
  const offer = await create()
  await plan(offer, 'ct-nestle-fs-l11', 540, steel(33))
  await generate(offer)
  const save = (body) => f.adminRequest(`/nestle-quotes/${offer.id}`, 'PUT', body)
  const stored = async () => { let found; await f.mutateStore((store) => { found = structuredClone({ offer: store.offers.find((item) => item.id === offer.id), order: store.orders.find((item) => item.offerId === offer.id) }) }); return found }

  assert.equal((await save({ purchaseOrderNumber: '  4500000001 ' })).data.item.purchaseOrderNumber, '4500000001')
  assert.equal((await save({ mark: 'pa' })).data.item.mark.value, 'pa')
  assert.equal((await rowOf(offer)).purchaseOrderNumber, '4500000001', 'the Status does not touch the PDC')
  assert.equal((await save({ mark: 'done' })).data.item.mark.value, 'done', 'one or the other, as on the paper')
  assert.equal((await save({ mark: 'other' })).status, 400)
  assert.equal((await save({ mark: null })).data.item.mark, null)
  const history = (await stored()).offer.history.map((event) => JSON.stringify(event)).join('\n')
  assert.match(history, /pedido de compra/i, 'who typed it is in the history of the offer')

  // Accepted without typing it again: the OS is born with it.
  const accepted = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  let now = await stored()
  assert.deepEqual([now.order.purchaseOrderNumber, now.offer.purchaseOrderNumber], ['4500000001', undefined], 'one place only')
  assert.deepEqual([(await rowOf(offer)).orderCode, (await rowOf(offer)).purchaseOrderNumber], [now.order.code, '4500000001'])
  // With the OS, the sheet and Ver OS change the same field.
  await save({ purchaseOrderNumber: '4500000002' })
  assert.equal((await stored()).order.purchaseOrderNumber, '4500000002')
  // More than one PDC (2026-12-28), and one of them taken out.
  assert.equal((await save({ purchaseOrderNumber: '4500000002,4500000003 ' })).data.item.purchaseOrderNumber, '4500000002, 4500000003')
  assert.equal((await stored()).order.purchaseOrderNumber, '4500000002, 4500000003')
  await save({ purchaseOrderNumber: '4500000002' })
  const undone = await f.adminRequest(`/offers/${offer.id}/unaccept`, 'POST')
  assert.equal(undone.status, 200, JSON.stringify(undone.data))
  now = await stored()
  assert.deepEqual([now.order, now.offer.purchaseOrderNumber], [undefined, '4500000002'])
  // Removed in the window of the acceptance, it stays removed.
  assert.equal((await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { purchaseOrderNumber: '', allowPending: true, pendingConfirmed: true })).status, 201)
  assert.ok(!(await stored()).order.purchaseOrderNumber)
})

const row = {
  offerCode: 'OF-2026-0007', orderCode: 'OS-2026-0003', company: 'Nestlé de teste', requestedDay: '2026-11-13', requesters: ['João Álvares', 'Maria'], buyer: 'Comprador', service: 'FABRICAÇÃO DE EIXO DA CADEIA', description: 'DUAS PEÇAS COM ROSCA', files: ['desenho-eixo.pdf'],
  purchaseOrderNumber: '4500123456', mark: { value: 'pa', at: '2026-12-05T12:00:00.000Z', byName: 'X' },
  quotes: [
    { number: '2022962', total: 2718.06, day: '2026-12-02', generatedAt: '2026-12-02T13:00:00.000Z', generatedByName: 'Pessoa Um', sentAt: '2026-12-02T14:00:00.000Z', sentByName: 'Pessoa Dois', labor: [{ line: 11, quantity: 11.2, unit: 'h', description: 'Centro Usinagem 5 Eixos', sap: '' }], materials: [{ line: 5, quantity: 12, unit: 'kg', description: 'Barra Aço Inox 304', sap: '43211' }] },
    { number: '2022955', total: 1234.5, day: '2026-11-26', generatedAt: '2026-11-26T13:00:00.000Z', generatedByName: 'Pessoa Um', sentAt: null, labor: [{ line: 7, quantity: 7, unit: 'h', description: 'Torno' }, { line: 7, quantity: 2, unit: 'h', situation: 'night', description: 'Torno' }, { line: 9, quantity: 4.5, unit: 'h', description: 'Fresa' }], materials: [{ line: 4, quantity: 33, unit: 'kg', description: 'Aço 1020' }] },
  ],
}
test('the search looks at every field, and the hours and the material have to be of the same quote', () => {
  const find = (query) => { const found = findInSheet(row, parseSheetSearch(query), ['OS em andamento']); return found ? found.quote : 'no' }
  const cases = {
    // The purchase order of the client, as it comes: hours and quantity of material, in any writing.
    0: ['', '11,2h 12kg', '11.2 h 12 kg', '12kg 11,2h', '(11) 11,2H + (5) 12KG', '(11)11,2', '(5) 12', '11,2 horas', '12 quilos', '11,2h eixo', '11,2 12'],
    1: ['33kg', '9h 33kg', '(7) 9h', '(7) 7h', '13,5h', '(9) 4,5h (4) 33kg', '2022955 33kg', '1.235', '1.234,50', '1234,50'],
  }
  for (const [quote, queries] of Object.entries(cases)) for (const query of queries) assert.equal(find(query), Number(quote), query)
  for (const query of ['11,2h 33kg', '(5) 11,2h', '(11) 9h', '11h', '1,2h', '2kg', '3 kg', 'eixo 99h', 'não enviada', 'belgo']) assert.equal(find(query), 'no', query)
  for (const query of ['2022962', '962', '2022955', 'joao', 'ÁLVARES maria', 'comprador', 'nestle', 'fabricacao', 'cadeia eixo', 'rosca', 'desenho-eixo', '4500123456', '3456', 'OF-2026-0007', 'os-2026-0003', '0003', '02/12/2026', '02/12', '02/12/26', '13/11', 'dezembro', 'novembro', 'pessoa dois', '2.718', '2718', 'R$ 2.718,06', '2718,06', 'inox 304', '43211', '5 eixos', 'P/A', 'enviada', 'em andamento', '2022955 2022962']) assert.notEqual(find(query), 'no', query)
  assert.equal(findInSheet({ ...row, quotes: [{ ...row.quotes[0], sentAt: null }, { ...row.quotes[1], sentAt: '2026-11-26T13:00:00.000Z' }] }, parseSheetSearch('não enviada')).quote, 0, 'it is what the row says of its current quote')
  assert.equal(findInSheet({ ...row, quotes: [{ ...row.quotes[0], labor: null, materials: null }] }, parseSheetSearch('11,2h')), null, 'a quote kept only as a PDF has no hours')
})

test('the Excel is the sheet of the office: nine columns, the rows of the screen in its order and the ones with PDC in orange', async (t) => {
  const { f, create, plan, generate, send } = await setUp(t)
  const offers = []
  for (const [service, stage, hours, kilos] of [['Peça um', 'ct-nestle-fs-l11', 9, 33], ['Peça dois', 'ct-nestle-fs-l7', 15, 9.3]]) {
    const offer = await create({ service })
    await plan(offer, stage, hours * 60, steel(kilos))
    offers.push(await generate(offer))
  }
  await send(offers[1])
  const second = await generate(offers[1])
  await f.adminRequest(`/nestle-quotes/${offers[0].id}`, 'PUT', { purchaseOrderNumber: '4500000001', mark: 'done' })
  const download = async (body) => {
    const response = await fetch(`${f.url}/api/nestle-quotes/export`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()))
    return workbook.worksheets[0]
  }
  const sheet = await download({ ids: [offers[0].id, offers[1].id] })
  const texts = (number) => Array.from({ length: 9 }, (_, index) => sheet.getRow(number).getCell(index + 1).text)
  assert.equal(sheet.getCell('A1').text, 'PEDIDOS DE ORÇAMENTO - NESTLÉ')
  assert.deepEqual(texts(3), ['DATA', 'SOLICITANTE', 'COTAÇÃO', 'DESCRIÇÃO', 'SERVIÇO', 'MATERIAL', 'R$', 'PDC', 'STATUS'])
  const one = texts(4), two = texts(5)
  assert.deepEqual([one[2], one[3], one[4], one[5], one[7], one[8]], [offers[0].proposal.document.number, 'PEÇA UM', '(11) 9 H', '(4) 33 KG', '4500000001', '(   ) P/A ( X ) ✓'])
  assert.deepEqual([two[2], two[4], two[5], two[7], two[8]], [`${second.proposal.document.number}\n${offers[1].proposal.document.number}`, '(7) 15 H', '(4) 9,3 KG', '', '(   ) P/A (   ) ✓'], 'the number before is below the current one')
  assert.equal(sheet.getCell('A4').fill.fgColor?.argb, 'FFF8CBAD')
  assert.notEqual(sheet.getCell('A5').fill?.fgColor?.argb, 'FFF8CBAD')
  assert.equal((await download({})).rowCount, 5, 'without a list, all of them')
  assert.equal((await download({ ids: [offers[1].id] })).rowCount, 4)

  // The same rows in PDF (2026-12-14), with the filters of the screen on top.
  const pdfOf = async (body) => {
    const response = await fetch(`${f.url}/api/nestle-quotes/export`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'pdf', ...body }) })
    assert.deepEqual([response.status, response.headers.get('content-type')], [200, 'application/pdf'])
    const document = await getDocument({ data: new Uint8Array(await response.arrayBuffer()), useSystemFonts: true }).promise
    const page = await document.getPage(1)
    return { pages: document.numPages, view: page.view, text: (await page.getTextContent()).items.map((item) => item.str).join(' ').replace(/\s+/g, ' ') }
  }
  // More than one PDC: one below the other, in the Excel and in the PDF.
  await f.adminRequest(`/nestle-quotes/${offers[1].id}`, 'PUT', { purchaseOrderNumber: '4500000002, 4500000003, 4500000004' })
  const several = (await download({ ids: [offers[1].id] })).getRow(4)
  assert.equal(several.getCell(8).text, '4500000002\n4500000003\n4500000004')
  assert.ok(several.height >= 54, `three lines fit: ${several.height}`)
  assert.match((await pdfOf({ ids: [offers[1].id] })).text, /4500000002 4500000003 4500000004/)
  await f.adminRequest(`/nestle-quotes/${offers[1].id}`, 'PUT', { purchaseOrderNumber: '' })
  const printed = await pdfOf({ ids: [offers[0].id], filters: 'Com PDC · ✓' })
  assert.equal(printed.pages, 1)
  for (const text of ['PEDIDOS DE ORÇAMENTO - NESTLÉ', 'Filtros: Com PDC ·', '1 orçamento', offers[0].proposal.document.number, 'PEÇA UM', '(11) 9 H', '(4) 33 KG', '4500000001', 'Página 1 de 1']) assert.ok(printed.text.includes(text), `${text} em ${printed.text}`)
  assert.ok(!printed.text.includes('PEÇA DOIS'), 'only the rows of the screen')
  const all = await pdfOf({ ids: [offers[1].id, offers[0].id] })
  assert.ok(all.text.indexOf('PEÇA DOIS') < all.text.indexOf('PEÇA UM'), 'in the order of the screen')
  assert.match(all.text, /Filtros: nenhum/)
  // For the picture, the page ends with the sheet.
  const height = ({ view }) => view[3] - view[1], picture = await pdfOf({ ids: [offers[0].id], picture: true })
  assert.ok(height(picture) < height(printed) / 2 && picture.view[2] === printed.view[2], JSON.stringify(picture.view))
  assert.ok(!picture.text.includes('Página'), 'one picture only')
})
