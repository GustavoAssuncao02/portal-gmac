import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { quotesOf } from '../server/quoteHistory.js'
import { requestDay } from '../server/retroactiveEntry.js'

// Histórico das cotações (2026-12-11): the quote before a new one used to be erased. It is kept with its document, so its PDF
// is built again as it was, whatever replaced it: another quote or a change in the offer.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const plan = { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] }

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => item.str).join(' '))
  return pages.join(' ').replace(/\s+/g, ' ')
}

test('every quote replaced or discarded stays in the history with its own PDF', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Carrinho transportador', quantity: 1 })).data.item
  await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan)
  const quotes = async () => (await f.adminRequest(`/offers/${offer.id}/quotes`)).data
  const listed = async () => (await f.adminRequest('/offers')).data.items.find((item) => item.id === offer.id)
  const generate = async (price, model = 'model-a') => {
    const { draft } = (await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=${model}`)).data
    const result = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice: price }] }, option: { key: 'A', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    return result.data.item
  }
  assert.deepEqual((await quotes()).items, [], 'no quote yet')

  // The first quote; a second one with another price: the first is kept.
  await generate(5000)
  assert.deepEqual((await quotes()).items.map((item) => [item.number, item.current]), [['13483', true]])
  await generate(6000, 'model-b')
  let list = (await quotes()).items
  assert.deepEqual(list.map((item) => [item.number, item.model, item.total, item.current]), [['13484', 'model-b', 6000, true], ['13483', 'model-a', 5000, false]])
  assert.ok(list.every((item) => item.generatedAt && !('document' in item)), 'the list has no document')
  // The lists of the screens do not carry the documents of the old quotes.
  assert.deepEqual((await listed()).quoteHistory.map((item) => [item.total, 'document' in item]), [[5000, false]])

  // The PDF of the first quote is the one the client received, not the current one.
  const file = await fetch(`${f.url}${list[1].file.url}`, { headers: f.admin })
  assert.equal(file.status, 200)
  assert.match(file.headers.get('content-disposition'), /Proposta-13483\.pdf/)
  const text = await pdfText(await file.arrayBuffer())
  assert.match(text, /COTAÇÃO Nº 13483/)
  assert.match(text, /R\$ 5\.000,00/)
  assert.doesNotMatch(text, /13484|6\.000,00/)

  // A change that discards the quote (confirmed): it goes to the history as well, in each way the offer changes.
  const changed = (await f.confirmedRequest(`/offers/${offer.id}/resources`, 'PUT', { ...plan, stages: ['turning', 'painting'] })).data.item
  assert.equal(changed.proposal, null)
  assert.deepEqual((await quotes()).items.map((item) => [item.number, item.current]), [['13484', false], ['13483', false]])
  await generate(7000)
  const edited = await f.confirmedRequest(`/offers/${offer.id}`, 'PUT', { cnpj: offer.cnpj, company: offer.company, requesters: [], buyer: '', service: 'Carrinho de transporte', labelNumber: '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: 1 })
  assert.equal(edited.data.proposalDiscarded, true, JSON.stringify(edited.data))
  await generate(8000)
  const attached = await fetch(`${f.url}/api/offers/${offer.id}/attachments?name=desenho.txt&type=text/plain`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/octet-stream' }, body: 'desenho' })
  assert.equal(attached.status, 201)
  assert.equal((await quotes()).items[0].current, true, 'a file added to the offer keeps the quote')
  await generate(9000)
  assert.equal((await f.confirmedRequest(`/offers/${offer.id}/items`, 'POST', { service: 'Roda', quantity: 4, description: 'Roda de apoio' })).status, 201)
  list = (await quotes()).items
  assert.deepEqual(list.map((item) => [item.number, item.total]), [['13487', 9000], ['13486', 8000], ['13485', 7000], ['13484', 6000], ['13483', 5000]])
  for (const quote of list) assert.equal((await fetch(`${f.url}${quote.file.url}`, { headers: f.admin })).status, 200, quote.number)

  // Only for the administrators of the portal; a quote of another offer is not found.
  assert.equal((await fetch(`${f.url}${list[0].file.url}`)).status, 401)
  assert.equal((await f.request(`/offers/${offer.id}/quotes`)).status, 401)
  assert.equal((await f.adminRequest(`/offers/${offer.id}/quotes/outra/pdf`)).status, 404)
  assert.equal((await f.adminRequest('/offers/inexistente/quotes')).status, 404)
})

test('quotes erased before the history: the PDF sent by e-mail is listed, and the versions of an etiqueta', () => {
  const pdf = (id, name, proposal = true) => ({ id, name, contentType: 'application/pdf', proposal })
  const offer = {
    id: 'o1', code: 'OF-2026-0001', orderCode: 'OS-2026-0001', createdAt: '2026-11-01T12:00:00.000Z',
    proposal: { generatedAt: '2026-11-20T12:00:00.000Z', generatedBy: 'LOLA', osValue: 200, document: { model: 'model-a', quoteNumber: '13510', total: 200 } },
    proposalEmails: [
      { id: 'e3', sentAt: '2026-11-21T12:00:00.000Z', sentByName: 'LOLA', attachments: [pdf('f3', 'Proposta-13510.pdf'), pdf('f4', 'desenho.pdf', false)] },
      { id: 'e2', sentAt: '2026-11-11T12:00:00.000Z', sentByName: 'CARLOS', attachments: [pdf('f2', 'Proposta-13500.pdf'), pdf('f5', 'Proposta-13400.pdf', false)] },
      { id: 'e1', sentAt: '2026-11-10T12:00:00.000Z', sentByName: 'CARLOS', attachments: [pdf('f1', 'Proposta-13500.pdf')] },
    ],
  }
  const other = { id: 'o2', proposal: { document: { model: 'model-a', quoteNumber: '13400' } } }
  const { items, olderMissing } = quotesOf({ offers: [offer, other], orders: [] }, offer)
  assert.equal(olderMissing, true)
  assert.deepEqual(items.map((item) => [item.number, item.current, item.sentAt, item.sentByName, item.file.url]), [
    ['13510', true, '2026-11-21T12:00:00.000Z', 'LOLA', '/api/offers/o1/proposal.pdf'],
    ['13500', false, '2026-11-10T12:00:00.000Z', 'CARLOS', '/api/offers/o1/proposal-emails/e1/files/f1'],
  ], 'sent twice, listed once; the quote of another offer attached by hand is not of this one')

  // An etiqueta kept a line of each version: with the number of the label in all of them, each e-mail goes to the last one
  // generated before it; the version never sent stays without PDF.
  const label = { id: 'o3', code: 'OF-2026-0003', createdAt: '2027-01-01T12:00:00.000Z', proposal: { generatedAt: '2026-11-12T12:00:00.000Z', document: { model: 'etiqueta', labelNumber: '5319', total: 30 } }, proposalEmails: [{ id: 'e4', sentAt: '2026-11-11T12:00:00.000Z', attachments: [pdf('f6', 'Etiqueta-5319.pdf')] }] }
  const version = (day, total) => ({ model: 'etiqueta', number: '5319', total, generatedAt: `2026-11-${day}T12:00:00.000Z`, generatedByName: 'LOLA' })
  const result = quotesOf({ offers: [label], orders: [{ offerId: 'o3', labelQuote: { versions: [version('09', 10), version(10, 20), version(12, 30)] } }] }, label)
  assert.equal(result.olderMissing, false)
  assert.deepEqual(result.items.map((item) => [item.total, item.current, item.file?.url || null]), [[30, true, '/api/offers/o3/proposal.pdf'], [20, false, '/api/offers/o3/proposal-emails/e4/files/f6'], [10, false, null]])
})
