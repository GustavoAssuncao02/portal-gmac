import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { requestDay } from '../server/retroactiveEntry.js'

test('the service information of an offer is corrected without creating it again; what goes on the proposal discards it', async () => {
  const f = await createWorkflowFixture()
  try {
    const client = (await f.adminRequest('/clients', 'POST', { name: 'Cliente Certo', documentType: 'cnpj', document: '11222333000181', email: '' })).data.item
    const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, quantity: 10 })).data.item
    const edit = (body, confirmed = '') => f.adminRequest(`/offers/${offer.id}?discardQuote=${encodeURIComponent(confirmed)}`, 'PUT', { cnpj: '11.222.333/0001-81', company: 'Cliente Certo', requester: 'Ana', buyer: '', service: offer.service, labelNumber: 'ETQ-9', deadline: '2026-12-30', requestedAt: requestDay(offer.requestedAt), quantity: 10, ...body })

    assert.equal((await f.adminRequest(`/offers/${offer.id}`, 'PUT', {})).status, 400)
    assert.equal((await edit({ quantity: 0 })).status, 400)
    assert.equal((await edit({ deadline: '2026-02-30' })).status, 400)

    // Client, requester, label, deadline and request date: the requester joins the client now chosen.
    let saved = await edit({ requestedAt: '2026-11-05' })
    assert.equal(saved.status, 200)
    let item = saved.data.item
    assert.deepEqual([item.company, item.cnpj, item.labelNumber, item.deadline, item.requestedAt, item.quantity], ['Cliente Certo', '11.222.333/0001-81', 'ETQ-9', '2026-12-30', '2026-11-05T12:00:00.000Z', 10])
    assert.equal(item.requester, 'ANA')
    const requesters = (await f.adminRequest('/requesters')).data.items
    assert.equal(requesters.find((row) => row.id === item.requesterId)?.clientId, String(client.id))

    // A generated proposal stays when only the request date changes; the quantity is on the proposal: it is asked
    // first and, confirmed, discards it, keeping the saved options.
    await f.mutateStore((store) => {
      const row = store.offers.find((entry) => entry.id === offer.id)
      Object.assign(row, { status: 'proposed', proposal: { key: 'A', title: 'Proposta A', deadline: '2026-12-30', serviceValue: 100, generatedAt: '2026-11-06T12:00:00.000Z' }, proposalDraft: { selectedKey: 'A' } })
    })
    saved = await edit({ requestedAt: '2026-11-04' })
    assert.equal(saved.data.proposalDiscarded, false)
    assert.equal(saved.data.item.status, 'proposed')
    saved = await edit({ requestedAt: '2026-11-04', quantity: 15 })
    assert.deepEqual([saved.status, saved.data.code, saved.data.quote.key], [409, 'QUOTE_DISCARD', '2026-11-06T12:00:00.000Z'])
    saved = await edit({ requestedAt: '2026-11-04', quantity: 15 }, '2026-11-06T12:00:00.000Z')
    assert.equal(saved.data.proposalDiscarded, true)
    assert.deepEqual([saved.data.item.status, saved.data.item.proposal, saved.data.item.proposalDraft.selectedKey], ['review', null, 'A'])

    // Launched per piece, materials and stage times follow the new quantity.
    await f.mutateStore((store) => {
      const row = store.offers.find((entry) => entry.id === offer.id)
      row.resources = { ...row.resources, entryMode: 'piece', stages: ['turning'], stageTimesPerPiece: { turning: 30 }, stageTimes: { turning: 450 }, materials: [{ id: 'm1', name: 'Aço', unit: 'kg', quantityPerPiece: 2, quantity: 30, unitPrice: 10 }] }
    })
    item = (await edit({ requestedAt: '2026-11-04', quantity: 20 })).data.item
    assert.equal(item.resources.materials[0].quantity, 40)
    assert.equal(item.resources.stageTimes.turning, 600)

    // A refused offer is undone first; an accepted one is corrected in its OS.
    await f.mutateStore((store) => { store.offers.find((entry) => entry.id === offer.id).status = 'rejected' })
    assert.equal((await edit({ requestedAt: '2026-11-04', quantity: 20 })).status, 409)
    await f.mutateStore((store) => { Object.assign(store.offers.find((entry) => entry.id === offer.id), { status: 'accepted', orderCode: 'OS-2026-0001' }) })
    const accepted = await edit({ requestedAt: '2026-11-04', quantity: 20 })
    assert.equal(accepted.status, 409)
    assert.match(accepted.data.message, /OS-2026-0001/)
  } finally { await f.close() }
})

// 2026-11-30 (OF-2026-0135): the description is corrected in Editar too, not only in Etapas do serviço. It is internal
// (2026-12-11): another text keeps the proposal, where it is not printed.
test('Editar also corrects the description of the service, the same text of the details screen', async () => {
  const f = await createWorkflowFixture()
  try {
    const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Fabricação de prensa da garra do robô linha de CPW', description: 'PRENSA LATERAL DIREITA- QUANTIDADE 02 UNIDADES PRENSA LATERAL ESQUERDA- QUANTIDADE 02 UNIDADES', quantity: 4 })).data.item
    const edit = (body, confirmed = '') => f.adminRequest(`/offers/${offer.id}?discardQuote=${encodeURIComponent(confirmed)}`, 'PUT', { cnpj: offer.cnpj, company: offer.company, requesters: [], buyer: '', service: offer.service, labelNumber: '', deadline: offer.deadline, requestedAt: requestDay(offer.requestedAt), quantity: 4, ...body })

    // A screen of the previous version does not send it: the description stays.
    assert.equal((await edit({})).data.item.description, offer.description)
    assert.equal((await edit({ description: '   ' })).status, 400, 'a description cannot be erased')
    assert.equal((await edit({ description: 12 })).status, 400)
    let item = (await edit({ description: 'Prensa lateral direita - 02 unidades\nPrensa lateral esquerda - 02 unidades' })).data.item
    assert.equal(item.description, 'PRENSA LATERAL DIREITA - 02 UNIDADES\nPRENSA LATERAL ESQUERDA - 02 UNIDADES', 'saved in capitals')

    // With a proposal: the same text in small letters keeps it, and so does another text. A printed field asks first.
    await f.mutateStore((store) => { Object.assign(store.offers.find((entry) => entry.id === offer.id), { status: 'proposed', proposal: { key: 'A', title: 'Proposta A', deadline: offer.deadline, serviceValue: 100, generatedAt: '2026-11-30T12:00:00.000Z' } }) })
    let saved = await edit({ description: 'prensa lateral direita - 02 unidades\n\nprensa lateral esquerda - 02 unidades' })
    assert.deepEqual([saved.data.proposalDiscarded, saved.data.item.status, saved.data.item.description], [false, 'proposed', item.description])
    saved = await edit({ description: 'Prensa lateral direita - 02 unidades\nPrensa lateral esquerda - 02 unidades\nPintura epóxi' })
    assert.deepEqual([saved.data.proposalDiscarded, saved.data.item.status, saved.data.item.proposal.key], [false, 'proposed', 'A'])
    assert.equal((await edit({ service: 'Prensa da garra do robô' })).data.code, 'QUOTE_DISCARD')
    saved = await edit({ service: 'Prensa da garra do robô' }, '2026-11-30T12:00:00.000Z')
    assert.deepEqual([saved.data.proposalDiscarded, saved.data.item.status, saved.data.item.proposal], [true, 'review', null])

    // An older offer kept a second text (Detalhes do serviço): Editar shows it at the end of the description and, once
    // saved, it is one text, as the details screen saves it.
    await f.mutateStore((store) => { const row = store.offers.find((entry) => entry.id === offer.id); row.description = 'FABRICAR PRENSA'; row.resources = { ...row.resources, serviceDescription: 'CONFORME AMOSTRA' } })
    item = (await edit({ description: 'Fabricar prensa\n\nConforme amostra enviada' })).data.item
    assert.deepEqual([item.description, item.resources.serviceDescription], ['FABRICAR PRENSA\n\nCONFORME AMOSTRA ENVIADA', ''])
  } finally { await f.close() }
})
