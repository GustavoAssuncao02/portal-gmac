import test from 'node:test'
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { itemAttachments, ownAttachments } from '../server/offerItems.js'
import { pictureChanges } from '../server/offerHistory.js'
import { createWorkSearch } from '../src/workSearch.js'

// Anexos por item (2026-12-29): each file of an offer with several items is of the whole offer or of one item. It is added,
// moved and taken out while the offer is not accepted, always in the history, and the OS of an item gets its own files and
// the ones of the whole offer.
const items = [{ service: 'Flange', quantity: 2, description: '' }, { service: 'Bucha', quantity: 4, description: '' }]
const plan = (id) => ({ materials: [{ id, name: 'Aço 1045', quantity: 1, unitPrice: 100 }], laborEntries: [], kind: 'service', stages: ['turning'] })
const names = (files) => files.map((file) => file.name)
const line = (row) => [row.item, `${row.label}:`, row.from, row.from && row.to ? '→' : '', row.to].filter(Boolean).join(' ')

async function setup() {
  const f = await createWorkflowFixture()
  f.finishCreatedOffers = false
  const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Eixo', items })).data.item
  const upload = async (name, item) => {
    const response = await fetch(`${f.url}/api/offers/${offer.id}/attachments?name=${name}&type=text/plain${item ? `&item=${item}` : ''}`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/octet-stream' }, body: name })
    return { status: response.status, data: await response.json() }
  }
  const store = () => f.mutateStore((data) => structuredClone(data))
  return {
    f, offer, upload, store,
    stored: async () => (await store()).offers.find((entry) => entry.id === offer.id),
    history: async () => (await f.adminRequest(`/offers/${offer.id}/history`)).data.items,
    onDisk: (file) => stat(path.join(f.directory, 'data', 'files', file.id)).then(() => true, () => false),
  }
}

test('files of an item: added, moved to another item, taken out, and all of it in the history', async () => {
  const { f, offer, upload, stored, history, onDisk } = await setup()
  try {
    const [flange, bucha] = offer.extraItems, base = `/offers/${offer.id}/attachments`
    for (const [name, item] of [['geral.pdf'], ['eixo.pdf', 'main'], ['flange.pdf', flange.id]]) assert.equal((await upload(name, item)).status, 201)
    assert.equal((await upload('perdido.pdf', 'outro')).status, 404, 'an item that is not on the offer')
    let saved = await stored()
    assert.deepEqual([null, 'main', flange.id, bucha.id].map((id) => names(ownAttachments(saved, id))), [['geral.pdf'], ['eixo.pdf'], ['flange.pdf'], []])
    assert.deepEqual(names(itemAttachments(saved, flange.id)), ['geral.pdf', 'flange.pdf'])
    assert.deepEqual((await history())[0].lines.map(line), ['Anexo incluído: geral.pdf', 'Item 1 (EIXO) Anexo incluído: eixo.pdf', 'Item 2 (FLANGE) Anexo incluído: flange.pdf'])

    const file = (name) => saved.attachments.find((entry) => entry.name === name)
    assert.equal((await f.request(`${base}/${file('geral.pdf').id}`, 'PUT', { item: bucha.id })).status, 401)
    assert.equal((await f.request(`${base}/${file('geral.pdf').id}`, 'DELETE')).status, 401)
    assert.equal((await f.adminRequest(`${base}/${file('geral.pdf').id}`, 'PUT', { item: 'outro' })).status, 404)
    assert.equal((await f.adminRequest(`${base}/inexistente`, 'DELETE')).status, 404)

    // Out of the offer and the disk; the file was added minutes ago by the same person, and both steps stay recorded.
    const gone = file('flange.pdf')
    assert.equal(await onDisk(gone), true)
    assert.equal((await f.adminRequest(`${base}/${gone.id}`, 'DELETE')).status, 200)
    assert.equal((await fetch(`${f.url}/api${base}/${gone.id}`, { headers: f.admin })).status, 404)
    assert.equal(await onDisk(gone), false)
    let events = await history()
    assert.deepEqual([events[0].title, events[0].lines.map(line)], ['Anexo removido', ['Item 2 (FLANGE) Anexo removido: flange.pdf']])
    assert.ok(events[1].lines.map(line).includes('Item 2 (FLANGE) Anexo incluído: flange.pdf'), 'the inclusion was not erased')

    // A file sent before for the whole offer goes to its item, and back.
    assert.equal((await f.adminRequest(`${base}/${file('geral.pdf').id}`, 'PUT', { item: bucha.id })).status, 200)
    assert.deepEqual(names(ownAttachments(await stored(), bucha.id)), ['geral.pdf'])
    assert.ok((await history())[0].lines.map(line).includes('Anexo geral.pdf: Todos os itens → Item 3 (BUCHA)'))
    assert.equal((await f.adminRequest(`${base}/${file('geral.pdf').id}`, 'PUT', { item: null })).status, 200)
    saved = await stored()
    assert.deepEqual(names(ownAttachments(saved, null)), ['geral.pdf'])
  } finally { await f.close() }
})

test('removing an item takes its files; the ones of the second item follow it to the first place', async () => {
  const { f, offer, upload, stored, history, onDisk } = await setup()
  try {
    const [flange, bucha] = offer.extraItems
    for (const [name, item] of [['geral.pdf'], ['eixo.pdf', 'main'], ['flange.pdf', flange.id], ['bucha.pdf', bucha.id]]) await upload(name, item)
    const [, eixo, kept] = (await stored()).attachments
    assert.equal((await f.adminRequest(`/offers/${offer.id}/items/main`, 'DELETE')).status, 200)
    assert.deepEqual([await onDisk(eixo), await onDisk(kept)], [false, true])
    let saved = await stored()
    assert.deepEqual([null, 'main', bucha.id].map((id) => names(ownAttachments(saved, id))), [['geral.pdf'], ['flange.pdf'], ['bucha.pdf']])
    const lines = (await history())[0].lines.map(line)
    assert.ok(lines.includes('Item 1 (EIXO) Anexo removido: eixo.pdf'), lines.join('\n'))
    assert.ok(!lines.some((text) => text.startsWith('Anexo flange.pdf')), 'the file that followed its item was not moved')
    // Down to one item: what is left is all of the offer, as an offer of one item always was.
    assert.equal((await f.adminRequest(`/offers/${offer.id}/items/${bucha.id}`, 'DELETE')).status, 200)
    saved = await stored()
    assert.deepEqual(names(itemAttachments(saved, 'main')), ['geral.pdf', 'flange.pdf'])
  } finally { await f.close() }
})

test('the OS of an item gets its files and the ones of the offer; editing one OS keeps the files of the others', async () => {
  const { f, offer, upload, store, stored, history } = await setup()
  try {
    const [flange, bucha] = offer.extraItems
    for (const [name, item] of [['geral.pdf'], ['eixo.pdf', 'main'], ['flange.pdf', flange.id], ['bucha.pdf', bucha.id]]) await upload(name, item)
    for (const [id, query] of [['m1', ''], ['m2', `?item=${flange.id}`], ['m3', `?item=${bucha.id}`]]) assert.equal((await f.adminRequest(`/offers/${offer.id}/resources${query}`, 'PUT', plan(id))).status, 200)
    const { documentProposal, withItemShares } = await f.serverModule('proposalDocuments.js')
    await f.mutateStore((data) => {
      const item = data.offers.find((entry) => entry.id === offer.id)
      item.proposal = withItemShares(item, documentProposal({ item, option: { key: 'A', margin: 0, discount: 0, deadline: item.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
      item.status = 'proposed'
    })
    const accepted = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: ['main', flange.id] })
    assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
    const orders = async () => { const list = (await store()).orders; return ['main', flange.id].map((id) => list.find((order) => order.offerItem.id === id)) }
    let [eixoOs, flangeOs] = await orders()
    assert.deepEqual([names(eixoOs.attachments), names(flangeOs.attachments)], [['geral.pdf', 'eixo.pdf'], ['geral.pdf', 'flange.pdf']])

    // The search of the OS follows its files.
    const data = await store(), search = createWorkSearch(data.offers, data.orders)
    assert.deepEqual([eixoOs, flangeOs].map((order) => search.order(data.orders.find((entry) => entry.code === order.code), 'flange.pdf')), [false, true])
    assert.ok(search.offer(data.offers.find((entry) => entry.id === offer.id), 'flange.pdf'))

    // Accepted: its files are the ones of the OS. One added in Ver oferta is of the whole
    // offer and reaches all its OS; one added in Ver OS (`item`) stays only in that OS.
    const geral = eixoOs.attachments[0]
    assert.equal((await f.adminRequest(`/offers/${offer.id}/attachments/${geral.id}`, 'DELETE')).status, 409)
    assert.equal((await f.adminRequest(`/offers/${offer.id}/attachments/${geral.id}`, 'PUT', { item: 'main' })).status, 409)
    assert.equal((await upload('depois.pdf')).status, 201)
    assert.equal((await upload('so-flange.pdf', flange.id)).status, 201)
    ;[eixoOs, flangeOs] = await orders()
    assert.deepEqual([names(eixoOs.attachments), names(flangeOs.attachments)], [['geral.pdf', 'eixo.pdf', 'depois.pdf'], ['geral.pdf', 'flange.pdf', 'depois.pdf', 'so-flange.pdf']])
    const sent = (order) => (order.auditEvents || []).filter((event) => event.type === 'attachment_added').map((event) => event.details)
    assert.deepEqual([sent(eixoOs).length, sent(flangeOs).length], [1, 2], 'only the OS that got the file says so')

    // Both stay in the history of the offer too, after the event of the acceptance.
    let events = await history()
    assert.deepEqual([events[0].title, events[0].lines.map(line), events[1].title], ['Anexos incluídos', ['Anexo incluído: depois.pdf', 'Item 2 (FLANGE) Anexo incluído: so-flange.pdf'], 'Oferta aceita'])

    // Editar OS: taking a shared file out of one OS takes it out of the others; the files of the other items stay on the offer.
    const edit = async (order, keep) => {
      const info = (await f.adminRequest('/operations/orders')).data.items.find((entry) => entry.code === order.code)
      const body = { order: { ...info, resources: { ...order.resources }, attachmentIds: keep.map((file) => file.id), proposal: { ...order.proposal } }, expectedUpdatedAt: info.updatedAt || info.createdAt, expectedOperation: { status: info.operation.status, stages: info.operation.stages, stageCounts: info.operation.stageCounts, activeSessionIds: [] }, stageCounts: { turning: 0 } }
      const result = await f.adminRequest(`/operations/orders/${order.code}`, 'PUT', body)
      assert.equal(result.status, 200, JSON.stringify(result.data))
    }
    await edit(eixoOs, eixoOs.attachments)
    assert.deepEqual(names((await stored()).attachments), ['geral.pdf', 'eixo.pdf', 'flange.pdf', 'bucha.pdf', 'depois.pdf', 'so-flange.pdf'], 'an edit that takes nothing out')
    ;[eixoOs, flangeOs] = await orders()
    await edit(eixoOs, eixoOs.attachments.filter((file) => file.name !== 'geral.pdf'))
    ;[eixoOs, flangeOs] = await orders()
    assert.deepEqual([names(eixoOs.attachments), names(flangeOs.attachments), names((await stored()).attachments)], [['eixo.pdf', 'depois.pdf'], ['flange.pdf', 'depois.pdf', 'so-flange.pdf'], ['eixo.pdf', 'flange.pdf', 'bucha.pdf', 'depois.pdf', 'so-flange.pdf']])

    assert.ok((await history())[0].lines.map(line).includes('Anexo removido: geral.pdf'), 'taken out in Editar OS')
    assert.equal((await fetch(`${f.url}/api/orders/${flangeOs.code}/attachments/${flangeOs.attachments.find((file) => file.name === 'so-flange.pdf').id}`, { method: 'DELETE', headers: f.admin })).status, 204)
    assert.ok((await history())[0].lines.map(line).includes('Item 2 (FLANGE) Anexo removido: so-flange.pdf'), 'taken out in Ver OS')
    assert.ok((await history()).flatMap((event) => event.lines.map(line)).includes('Item 2 (FLANGE) Anexo incluído: so-flange.pdf'), 'the inclusion stays')

    // The item accepted later gets its own.
    const later = await f.adminRequest(`/offers/${offer.id}/accept`, 'POST', { items: [bucha.id] })
    assert.deepEqual(names(later.data.item.attachments), ['bucha.pdf', 'depois.pdf'])
  } finally { await f.close() }
})

test('an offer from before, without the item of each file, reads as it always did', () => {
  const offer = { service: 'EIXO', attachments: [{ id: 'a', name: 'a.pdf' }, { id: 'b', name: 'b.pdf', itemId: 'saiu' }], extraItems: [{ id: 'x', service: 'FLANGE' }] }
  assert.deepEqual(names(itemAttachments(offer, 'x')), ['a.pdf', 'b.pdf'], 'a file of an item no longer on the offer is of the whole offer')
  const picture = (attachments) => ({ description: '', items: [{ id: 'main', service: 'EIXO', description: '', quantity: '1', materials: [], labor: [], stages: [], times: {}, machines: {}, details: {} }], attachments, options: null, quote: null })
  assert.deepEqual(pictureChanges(picture([{ id: 'a', name: 'a.pdf' }]), picture([{ id: 'a', name: 'a.pdf', itemId: null }, { id: 'c', name: 'c.pdf', itemId: 'main' }])).map(line), ['Anexo incluído: c.pdf'])
})
