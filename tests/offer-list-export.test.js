import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import createOfferListExportRouter, { OFFER_LIST_TYPE, offerListPdf } from '../server/offerListExport.js'
import { createWorkSearch } from '../src/workSearch.js'

// Ofertas de serviços › Exportar (2026-12-15): PDF completo, PDF simplificado and the PDF behind the PNG, in the order of
// the screen; and the search by day, in the place of the field Data. Fictitious data only.
const offer = (code, fields = {}) => ({ code, service: `EIXO ${code}`, company: 'METALÚRGICA TESTE', city: 'SALVADOR', quantity: '2 PÇS', requested: '11/10/2026', deadline: '20/10/2026', status: 'Em análise', origin: 'MANUAL', ...fields })
const readPdf = async (bytes) => {
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number)
    pages.push({ text: (await page.getTextContent()).items.map((item) => item.str).join(' '), view: page.view })
  }
  return pages
}
const all = (pages) => pages.map((page) => page.text).join(' ')

test('the PDF simplificado has one line per offer, in the order given, with the filter and the order chosen', async () => {
  const offers = [offer('OF-2026-0003', { status: 'Proposta gerada', proposalDeadline: '12/10/2026', proposalNote: 'atrasada há 3 dias' }), offer('OF-2026-0001'), offer('OF-2026-0002', { more: '+ 2 ITENS', statusDetail: 'Opção A' })]
  const text = all(await readPdf(await offerListPdf({ kind: 'simple', offers, filters: ['Filtro: Propostas', 'Ordem: Cliente (crescente)'] })))
  for (const header of ['Peça / Serviço', 'Cliente', 'Quantidade', 'Solicitação', 'Prazo', 'Proposta até', 'Status']) assert.match(text, new RegExp(header.replace('/', '\\/')))
  assert.match(text, /Filtro: Propostas/)
  assert.match(text, /Ordem: Cliente \(crescente\)/)
  const at = (code) => text.indexOf(code)
  assert.ok(at('OF-2026-0003') < at('OF-2026-0001') && at('OF-2026-0001') < at('OF-2026-0002'), 'the order of the screen')
  // The status is never cut in the middle ("Proposta ger...").
  assert.match(text, /Proposta\s?gerada/)
  assert.match(text, /atrasada há 3 dias/)
  assert.match(text, /\+ 2 ITENS/)
})

test('the PDF completo has every field of each offer, items and refusal included', async () => {
  const offers = [offer('OF-2026-0010', {
    status: 'Recusada', document: '12.345.678/0001-90', requesters: 'ANA, BRUNO', buyer: 'CARLA', numbers: 'Cotação: 13483',
    label: 'Sem número', orders: 'OS-2026-0001', description: 'Recuperar o rolo do laminador', rejection: 'Preço · Cliente achou caro',
    items: [{ text: 'ROLO · 1 PÇ', description: 'Rolo de 2 m', order: 'OS-2026-0001' }, { text: 'BUCHA · 4 PÇS', order: 'Não aprovado' }],
  })]
  const pages = await readPdf(await offerListPdf({ kind: 'full', offers }))
  const text = all(pages)
  for (const value of ['CNPJ / CPF', '12.345.678/0001-90', 'ANA, BRUNO', 'CARLA', 'Cotação: 13483', 'Etiqueta: Sem número', 'OS: OS-2026-0001', 'Recuperar o rolo do laminador', 'Cliente achou caro', 'ROLO · 1 PÇ', 'Rolo de 2 m', 'Não aprovado']) assert.ok(text.includes(value), value)
  assert.match(text, /1 registro/)
})

test('the PDF of the picture ends where the list ends, and a long list never leaves a page almost empty', async () => {
  const offers = Array.from({ length: 40 }, (_, index) => offer(`OF-2026-${String(index + 1).padStart(4, '0')}`))
  const paper = await readPdf(await offerListPdf({ kind: 'simple', offers }))
  const picture = await readPdf(await offerListPdf({ kind: 'simple', offers }, { picture: true }))
  assert.equal(picture.length, paper.length)
  const height = (page) => page.view[3] - page.view[1]
  assert.ok(height(picture.at(-1)) < height(paper.at(-1)), 'the last page is cut below the list')
  assert.equal(height(picture[0]), height(paper[0]), 'the others keep the A4')
  for (let index = 1; index <= 40; index++) assert.ok(all(paper).includes(`OF-2026-${String(index).padStart(4, '0')}`))
  const full = await readPdf(await offerListPdf({ kind: 'full', offers: offers.slice(0, 12) }))
  for (const page of full) assert.ok(page.text.length > 200, `a page with only "${page.text.slice(0, 80)}"`)
})

test('the route takes a big list with its own type, only for administrators', async (context) => {
  const app = express()
  app.use(express.json())
  app.use('/api', createOfferListExportRouter((request, response, next) => request.headers.authorization === 'Bearer admin' ? next() : response.status(403).json({ message: 'Acesso negado.' })))
  const server = app.listen(0)
  context.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/api/offer-list/export`
  const send = (body, { type = OFFER_LIST_TYPE, token = 'admin' } = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': type, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

  assert.equal((await send({ offers: [] }, { token: 'staff' })).status, 403)
  assert.equal((await send({ offers: 'x' })).status, 400)
  const tooMany = await send({ offers: Array.from({ length: 5001 }, () => ({})) })
  assert.equal(tooMany.status, 400)
  assert.match((await tooMany.json()).message, /até 5000 ofertas/)
  // Past the 100 KB of the other routes.
  const offers = Array.from({ length: 300 }, (_, index) => offer(`OF-2026-${String(index + 1).padStart(4, '0')}`, { description: 'Texto longo da oferta. '.repeat(30) }))
  const body = { kind: 'full', offers, filters: ['Filtro: Todas'] }
  assert.ok(JSON.stringify(body).length > 150_000)
  const response = await send(body)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.match(response.headers.get('content-disposition'), /Ofertas de servicos\.pdf/)
  const simple = await send({ kind: 'simple', offers: offers.slice(0, 2) })
  assert.match(simple.headers.get('content-disposition'), /Ofertas de servicos \(simplificado\)\.pdf/)
  assert.equal(Buffer.from(await simple.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
})

test('the search of Ofertas finds the days of the offer as the list shows them', () => {
  const offers = [
    { id: 'o1', code: 'OF-1', service: 'Eixo', requestedAt: '2026-10-11T13:00:00.000Z', deadline: '2026-10-20' },
    { id: 'o2', code: 'OF-2', service: 'Bucha', requestedAt: '2026-10-12', deadline: '2026-11-03', proposalDeadline: '2026-10-15' },
  ]
  const orders = [{ code: 'OS-1', offerId: 'o1', service: 'Eixo', deadline: '2026-10-11' }]
  const search = createWorkSearch(offers, orders)
  const found = (query) => offers.filter((item) => search.offer(item, query)).map((item) => item.code)
  assert.deepEqual(found('11/10/2026'), ['OF-1'], 'the day of the request')
  assert.deepEqual(found('11/10'), ['OF-1'])
  assert.deepEqual(found('20/10/2026'), ['OF-1'], 'the deadline asked')
  assert.deepEqual(found('15/10'), ['OF-2'], 'the deadline of the proposal')
  assert.deepEqual(found('12/10/2026'), ['OF-2'])
  assert.deepEqual(found('10/2026'), ['OF-1', 'OF-2'], 'a month')
  assert.deepEqual(found('01/01/2026'), [])
  // The OS screens keep their search as it was.
  assert.equal(search.order(orders[0], '11/10/2026'), false)
})
