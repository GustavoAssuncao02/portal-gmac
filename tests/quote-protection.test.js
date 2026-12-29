import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { currentQuote, lastQuote } from '../server/quoteStatus.js'

// 2026-12-12, OF-2026-0117: a letter corrected in the descrição erased, without a word, a quote the client already had. A
// quote is only given up by a person who was told which one it is and confirmed; it always stays in the history.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }

async function quotedOffer(f) {
  const { issueAdminToken } = await f.serverModule('accounts.js')
  f.admin = { Authorization: `Bearer ${await issueAdminToken({ id: 'a1', name: 'Lola', role: 'admin' })}` }
  const machine = (await f.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).data.item
  const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Tampa do recipiente', description: 'Fabricarão de tampa de nylon', quantity: 1 })).data.item
  const plan = {
    materials: [{ id: 'm1', name: 'Nylon', detail: '', unit: 'kg', quantity: 2, unitPrice: 170, stockStatus: 'unavailable', stockAvailable: 0, purchaseQuantity: 2 }],
    laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: 300 }, stageResources: { turning: { type: 'machine', id: machine.id } },
  }
  const saved = (await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan)).data.item
  const generate = async (unitPrice) => {
    const { draft } = (await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=model-a`)).data
    const result = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice }] }, option: { key: 'C', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    return result.data.item
  }
  const quoted = await generate(1684.32)
  const listed = async () => (await f.adminRequest('/offers')).data.items.find((item) => item.id === offer.id)
  return { offer, machine, resources: saved.resources, quoted, generate, listed, path: `/offers/${offer.id}` }
}

test('a quote is never erased by a change that is not of its price, nor by one that nobody confirmed', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { offer, machine, resources, quoted, generate, listed, path } = await quotedOffer(f)
  const generatedAt = quoted.proposal.generatedAt
  const intact = async (why) => { const item = await listed(); assert.deepEqual([item.status, item.proposal?.generatedAt, item.quoteHistory], ['proposed', generatedAt, undefined], why) }
  const save = (changes = {}) => f.adminRequest(`${path}/resources`, 'PUT', { ...resources, ...changes })

  // The case of the offer 0117, also on a quote that printed the descrição, as the ones made until 2026-12-10.
  await f.mutateStore((store) => { const { document } = store.offers.find((item) => item.id === offer.id).proposal; document.scope = ['Fabricarão de tampa de nylon']; delete document.descriptionInternal })
  assert.equal((await save({ description: 'Fabricação de tampa de nylon' })).status, 200)
  assert.equal((await listed()).description, 'FABRICAÇÃO DE TAMPA DE NYLON')
  await intact('the descrição corrected in the details')
  const info = (changes) => ({ cnpj: offer.cnpj, company: offer.company, requesters: [], buyer: '', service: offer.service, description: 'Fabricação de tampa de nylon', labelNumber: '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: 1, ...changes })
  assert.equal((await f.adminRequest(path, 'PUT', info({ description: 'Tampa de nylon, conforme amostra', notes: 'Ligar antes' }))).status, 200)
  await intact('the descrição corrected in Editar')

  // "Fazer proposta" saves the details as they are: the stock moved, a stage was registered and the hour of the machine
  // changed since the quote. Nobody changed the offer.
  const { sectors } = (await f.adminRequest('/stages')).data
  assert.equal((await f.adminRequest('/stages', 'POST', { name: 'Brunimento', sectorId: sectors[0].id, resources: [] })).status, 201)
  await f.mutateStore((store) => { store.machines.find((item) => item.id === machine.id).hourlyRate = 120 })
  assert.equal((await save({ stageLayout: undefined, materials: [{ ...resources.materials[0], stockStatus: 'available', stockAvailable: 12, purchaseQuantity: 0 }] })).status, 200)
  await intact('stock, stages registered and hourly rate')
  for (const change of [{ tempering: true }, { kind: 'product' }, { manufacturedFrom: 'sample' }, { strictProcess: true }, { urgency: 'emergency' }, { serviceLocation: 'external' }, { paintColor: 'Azul' }]) {
    assert.equal((await save(change)).status, 200)
    await intact(JSON.stringify(change))
  }
  const attach = (name) => fetch(`${f.url}/api${path}/attachments?name=${name}&type=text/plain`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/octet-stream' }, body: 'desenho' })
  assert.equal((await attach('pedido.txt')).status, 201)
  await intact('the purchase order attached')
  assert.equal((await listed()).attachments.length, 1)

  // What changes the price or what is printed is refused, saying which quote it is, and nothing is saved.
  const item = { service: 'Anel', quantity: 2, description: 'Anel de vedação' }
  const changes = [
    [`${path}/resources`, 'PUT', { ...resources, materials: [{ ...resources.materials[0], quantity: 3 }] }],
    [`${path}/resources`, 'PUT', { ...resources, materials: [{ ...resources.materials[0], unitPrice: 180 }] }],
    [`${path}/resources`, 'PUT', { ...resources, materials: [] }],
    [`${path}/resources`, 'PUT', { ...resources, stageTimes: { turning: 360 } }],
    [`${path}/resources`, 'PUT', { ...resources, stages: ['turning', 'painting'], stageTimes: { turning: 300, painting: 60 } }],
    [path, 'PUT', info({ quantity: 2 })],
    [path, 'PUT', info({ service: 'Tampa maior' })],
    [path, 'PUT', info({ deadline: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10) })],
    [`${path}/items`, 'POST', item],
  ]
  const before = await f.adminRequest(`${path}/history`)
  for (const [route, method, body] of changes) {
    const refused = await f.adminRequest(route, method, body)
    assert.deepEqual([refused.status, refused.data.code, refused.data.quote.number, refused.data.quote.generatedByName, refused.data.quote.total], [409, 'QUOTE_DISCARD', '13483', 'Lola', 1684.32], JSON.stringify(body))
    assert.match(refused.data.message, /^Nada foi salvo\. A cotação nº 13483, gerada em \d\d\/\d\d\/\d{4}, deixaria de valer/)
    await intact(JSON.stringify(body))
  }
  assert.equal((await f.adminRequest(`${path}/history`)).data.items.length, before.data.items.length, 'a refused change is not in the history')

  // Confirmed for another quote (someone generated one in the meantime): asked again.
  await generate(1800)
  const key = encodeURIComponent(generatedAt)
  const [route, method, body] = changes[0]
  const late = await f.adminRequest(`${route}?discardQuote=${key}`, method, body)
  assert.deepEqual([late.status, late.data.quote.number], [409, '13484'])

  // Confirmed for this one: the change is made and the quote goes to the history, with who gave it up.
  const done = await f.confirmedRequest(route, method, body)
  assert.deepEqual([done.status, done.data.item.status, done.data.item.proposal, done.data.item.resources.materials[0].quantity], [200, 'review', null, 3])
  const after = await listed()
  assert.deepEqual(after.quoteHistory.map((quote) => [quote.number, quote.model, quote.total, Boolean(quote.replacedAt), quote.replacedByName, 'document' in quote]), [['13484', 'model-a', 1800, true, 'Lola', false], ['13483', 'model-a', 1684.32, true, 'Lola', false]])
  const { items } = (await f.adminRequest(`${path}/quotes`)).data
  assert.deepEqual(items.map((quote) => [quote.number, quote.current]), [['13484', false], ['13483', false]])
  for (const quote of items) assert.equal((await fetch(`${f.url}${quote.file.url}`, { headers: f.admin })).status, 200, quote.number)
  assert.deepEqual([currentQuote(after), lastQuote(after).number], [null, '13484'])
})

test('what the screens say of the quote: valid, sent, no longer valid and lost before the history', () => {
  const pdf = (name) => ({ id: name, name })
  const proposal = { generatedAt: '2026-12-04T10:59:35.419Z', generatedBy: 'CARLOS', osValue: 1684.32, document: { model: 'nestle', number: '2022966', total: 1684.32 } }
  const emails = [
    { id: 'e2', sentAt: '2026-12-04T11:01:58.706Z', sentByName: 'CARLOS', to: ['cliente@exemplo.com'], attachments: [pdf('desenho.pdf'), pdf('FS-3055-2022966.pdf')] },
    { id: 'e1', sentAt: '2026-11-30T17:08:05.631Z', sentByName: 'LOLA', to: ['cliente@exemplo.com'], attachments: [pdf('FS-3055-2022957.pdf')] },
  ]
  const valid = currentQuote({ proposal, proposalEmails: emails })
  assert.deepEqual([valid.key, valid.number, valid.sentAt, valid.sentByName, valid.sentTo, valid.total], [proposal.generatedAt, '2022966', '2026-12-04T11:01:58.706Z', 'CARLOS', ['cliente@exemplo.com'], 1684.32])
  assert.equal(lastQuote({ proposal, proposalEmails: emails }), null, 'with a valid quote there is no lost one')
  assert.equal(currentQuote({ proposal, proposalEmails: [emails[1]] }).sentAt, null, 'the e-mail of another number')

  // The same number generated again after the e-mail: this one was not sent.
  assert.equal(currentQuote({ proposal: { ...proposal, generatedAt: '2026-12-05T10:00:00.000Z' }, proposalEmails: emails }).sentAt, null)

  const history = [{ id: 'q', number: '2022966', model: 'nestle', total: 1684.32, generatedAt: proposal.generatedAt, generatedByName: 'CARLOS', replacedAt: '2026-12-11T16:32:39.162Z', replacedByName: 'LOLA' }]
  const lost = lastQuote({ proposal: null, quoteHistory: history, proposalEmails: emails })
  assert.deepEqual([lost.number, lost.sentAt, lost.replacedAt, lost.replacedByName], ['2022966', '2026-12-04T11:01:58.706Z', '2026-12-11T16:32:39.162Z', 'LOLA'])
  const old = lastQuote({ proposal: null, proposalEmails: emails })
  assert.deepEqual([old.number, old.sentByName, old.generatedAt, old.replacedAt], ['2022966', 'CARLOS', null, null])
  assert.equal(lastQuote({ proposal: null, proposalEmails: [{ id: 'e', sentAt: '2026-12-01T10:00:00.000Z', attachments: [pdf('desenho.pdf')] }] }), null)
  assert.equal(currentQuote({ proposal: { labelQuotePending: true, osValue: 0 } }), null, 'an etiqueta without its quote')
})

// The quotes recovered from the backups (SQL of 2026-12-12) bring who erased them and when.
test('what was recovered by hand joins the history of an old offer', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const { offer, path, listed } = await quotedOffer(f)
  await f.mutateStore((store) => {
    const item = store.offers.find((entry) => entry.id === offer.id)
    delete item.history
    item.pastEvents = [{ type: 'edited', at: '2027-01-11T16:32:39.162Z', byName: 'LOLA', title: 'Dados da oferta alterados', lines: [{ label: 'Cotação descartada', to: 'Nº 13483' }] }, { type: 'quote-restored', at: '2027-01-12T12:00:00.000Z', byName: null, title: 'Cotação nº 13483 devolvida à oferta', lines: [] }]
  })
  const { items } = (await f.adminRequest(`${path}/history`)).data
  assert.deepEqual(items.slice(0, 2).map((item) => [item.title, item.byName]), [['Cotação nº 13483 devolvida à oferta', null], ['Dados da oferta alterados', 'LOLA']])
  assert.ok(items.some((item) => item.title === 'Cotação nº 13483 gerada'))
  assert.equal('pastEvents' in await listed(), false, 'the lists do not carry it')
})
