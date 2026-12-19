import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { REJECTION_TEXT_MAX, rejectable, rejectedFrom, rejectionDetails } from '../server/offerRejection.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
async function login(fixture, cpf = env.DEMO_ADMIN_CPF) {
  const response = await fixture.request('/auth/login', 'POST', { cpf, password: env.DEMO_ADMIN_PASSWORD })
  assert.equal(response.status, 200)
  return { Authorization: `Bearer ${response.data.token}` }
}
const notices = (fixture, headers, type, offerId) => fixture.request('/notifications', 'GET', undefined, headers)
  .then((response) => response.data.items.filter((item) => item.type === type && item.offerId === offerId))

// Recusa com justificativa (2026-11-29): "Recusar" asks why (optional), the CPF of OPEN_OFFER_DEFAULT_CPFS is told in the
// bell (Ofertas recusadas, off for the others), "Ver motivo" shows and edits the text, and "Desfazer recusa" brings the
// offer back to the status it had, telling the same people.
test('refusing with a justification tells Ofertas recusadas, the text can be edited and undoing goes back to where it was', async () => {
  const previous = process.env.OPEN_OFFER_DEFAULT_CPFS
  process.env.OPEN_OFFER_DEFAULT_CPFS = '12345678902'
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  fixture.finishCreatedOffers = false
  try {
    const gustavo = await login(fixture)
    await fixture.request('/admins', 'POST', { name: 'Marina', birthDate: '1990-01-01', cpf: '12345678902', email: 'marina@example.invalid', password: env.DEMO_ADMIN_PASSWORD }, gustavo)
    await fixture.request('/admins', 'POST', { name: 'Paulo', birthDate: '1990-01-01', cpf: '12345678903', email: 'paulo@example.invalid', password: env.DEMO_ADMIN_PASSWORD }, gustavo)
    const marina = await login(fixture, '12345678902'), paulo = await login(fixture, '12345678903')

    // The option comes on for Marina's CPF only.
    const setting = async (headers) => (await fixture.request('/account/notifications', 'GET', undefined, headers)).data.settings.rejectedOffers
    assert.deepEqual([await setting(marina), await setting(gustavo), await setting(paulo)], [true, false, false])

    // A manual offer still being created can be refused now, with why.
    const offer = (await fixture.request('/offers', 'POST', offerDraft, gustavo)).data.item
    assert.deepEqual([offer.status, offer.editingBy?.name], ['creating', 'Gustavo'])
    assert.equal(rejectable(offer), true)
    const why = '  Não temos a máquina para usinar esta peça.\nSugerir outra empresa.  '
    const refused = await fixture.request(`/offers/${offer.id}/reject`, 'POST', { justification: why }, gustavo)
    assert.equal(refused.status, 200)
    const item = refused.data.item
    assert.deepEqual([item.status, item.editingBy, item.rejection.justification, item.rejection.fromStatus, item.rejection.byName], ['rejected', undefined, why.trim(), 'creating', 'Gustavo'])
    assert.equal(item.rejection.editingBy.name, 'Gustavo', 'who was creating it is kept for the undo')
    assert.deepEqual(rejectionDetails(item), { client: false, key: null, reason: null, justification: why.trim(), at: item.rejection.at, byName: 'Gustavo', editedAt: null, editedByName: null })
    // Refusing again changes nothing and tells nobody again.
    assert.deepEqual((await fixture.request(`/offers/${offer.id}/reject`, 'POST', { justification: 'outra' }, gustavo)).data.item, item)

    const [told] = await notices(fixture, marina, 'offer-rejected', offer.id)
    assert.equal(told?.title, 'Oferta recusada')
    assert.match(told.description, new RegExp(`${offer.code} · ${offerDraft.company} · recusada por Gustavo: Não temos a máquina para usinar esta peça\\. Sugerir outra empresa\\.`))
    assert.equal((await notices(fixture, marina, 'offer-rejected', offer.id)).length, 1)
    assert.deepEqual(await notices(fixture, gustavo, 'offer-rejected', offer.id), [], 'not the author')
    assert.deepEqual(await notices(fixture, paulo, 'offer-rejected', offer.id), [], 'off for the others')

    // "Ver motivo" › Editar justificativa: tells again when there is new text; the same text or an empty one does not.
    const edited = await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: 'Peça fora da nossa capacidade de torno.' }, gustavo)
    assert.equal(edited.status, 200)
    assert.deepEqual([edited.data.item.rejection.justification, edited.data.item.rejection.editedByName, edited.data.item.rejection.fromStatus], ['Peça fora da nossa capacidade de torno.', 'Gustavo', 'creating'])
    await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: 'Peça fora da nossa capacidade de torno.' }, gustavo)
    const updates = await notices(fixture, marina, 'offer-rejection-updated', offer.id)
    assert.equal(updates.length, 1)
    assert.equal(updates[0].title, 'Justificativa da recusa atualizada')
    assert.match(updates[0].description, /por Gustavo: Peça fora da nossa capacidade de torno\./)
    await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: '' }, gustavo)
    assert.equal((await notices(fixture, marina, 'offer-rejection-updated', offer.id)).length, 1)
    const long = await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: 'x'.repeat(REJECTION_TEXT_MAX + 50) }, gustavo)
    assert.equal(long.data.item.rejection.justification.length, REJECTION_TEXT_MAX)
    assert.equal((await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: 'x' })).status, 401)

    // Undone: back to creation, "Em aberto" with whoever was creating it, and Marina is told.
    const undone = (await fixture.request(`/offers/${offer.id}/unreject`, 'POST', {}, paulo)).data.item
    assert.deepEqual([undone.status, undone.editingBy?.name, undone.editingBy?.active, undone.rejection, undone.rejectedAt], ['creating', 'Gustavo', false, undefined, undefined])
    const [record] = undone.rejectionHistory
    assert.deepEqual([record.rejectedByName, record.justification, record.fromStatus, record.undoneByName], ['Gustavo', 'x'.repeat(REJECTION_TEXT_MAX), 'creating', 'Paulo'])
    const [back] = await notices(fixture, marina, 'offer-unrejected', offer.id)
    assert.equal(back?.title, 'Recusa desfeita')
    assert.match(back.description, /recusa desfeita por Paulo: a oferta voltou para a criação/)
    assert.deepEqual(await notices(fixture, paulo, 'offer-unrejected', offer.id), [])
    assert.equal((await fixture.request(`/offers/${offer.id}/rejection`, 'PUT', { justification: 'x' }, gustavo)).status, 409, 'not refused any more')

    // With its data finished: refused without a justification, Marina refusing is not told of her own refusal, Paulo who turned the
    // option on is; undone, it goes back to "Em aberto".
    assert.equal((await fixture.request('/account/notifications', 'PATCH', { rejectedOffers: true }, paulo)).status, 200)
    const review = (await fixture.request('/offers', 'POST', offerDraft, gustavo)).data.item
    await fixture.mutateStore((store) => { const entry = store.offers.find((candidate) => candidate.id === review.id); entry.status = 'review'; delete entry.editingBy })
    const plain = (await fixture.request(`/offers/${review.id}/reject`, 'POST', {}, marina)).data.item
    assert.deepEqual([plain.status, plain.rejection.justification, plain.rejection.fromStatus], ['rejected', '', 'review'])
    assert.deepEqual(await notices(fixture, marina, 'offer-rejected', review.id), [])
    assert.match((await notices(fixture, paulo, 'offer-rejected', review.id))[0]?.description || '', /recusada por Marina · sem justificativa$/)
    const reviewBack = (await fixture.request(`/offers/${review.id}/unreject`, 'POST', {}, gustavo)).data.item
    assert.deepEqual([reviewBack.status, reviewBack.editingBy], ['review', undefined])
    assert.match((await notices(fixture, marina, 'offer-unrejected', review.id))[0]?.description || '', /voltou para Em aberto/)
  } finally {
    await fixture.close()
    if (previous === undefined) delete process.env.OPEN_OFFER_DEFAULT_CPFS; else process.env.OPEN_OFFER_DEFAULT_CPFS = previous
  }
})

// "Cliente recusou" has the same optional justification and "Ver motivo", but tells nobody; an older refusal, from before
// the justification, shows "Sem justificativa informada" and can get one later.
test('the client refusal keeps its justification without notices, and an older refusal can get one later', async () => {
  const previous = process.env.OPEN_OFFER_DEFAULT_CPFS
  process.env.OPEN_OFFER_DEFAULT_CPFS = '12345678902'
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  try {
    const gustavo = await login(fixture)
    await fixture.request('/admins', 'POST', { name: 'Marina', birthDate: '1990-01-01', cpf: '12345678902', email: 'marina@example.invalid', password: env.DEMO_ADMIN_PASSWORD }, gustavo)
    const marina = await login(fixture, '12345678902')

    const declined = (await fixture.request('/offers', 'POST', offerDraft, gustavo)).data.item
    await fixture.request(`/offers/${declined.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] }, gustavo)
    assert.equal((await fixture.request(`/offers/${declined.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } }, gustavo)).status, 200)
    assert.equal(rejectable((await fixture.request('/offers', 'GET', undefined, gustavo)).data.items.find((entry) => entry.id === declined.id)), false, 'after the proposal it is the client who refuses')
    const note = 'Cliente fechou com outro fornecedor. '.repeat(80)
    const decline = await fixture.request(`/offers/${declined.id}/decline`, 'POST', { note }, gustavo)
    assert.equal(decline.status, 200)
    assert.equal(decline.data.item.proposalDecline.note.length, REJECTION_TEXT_MAX)
    const details = rejectionDetails(decline.data.item)
    assert.deepEqual([details.client, details.key, details.byName], [true, 'A', 'Gustavo'])
    const edited = (await fixture.request(`/offers/${declined.id}/rejection`, 'PUT', { justification: 'Preço acima do orçamento do cliente.' }, gustavo)).data.item
    assert.deepEqual([edited.proposalDecline.note, edited.proposalDecline.editedByName, edited.rejection], ['Preço acima do orçamento do cliente.', 'Gustavo', undefined])
    const all = (await fixture.request('/notifications', 'GET', undefined, marina)).data.items.filter((item) => item.offerId === declined.id && String(item.type).startsWith('offer-re'))
    assert.deepEqual(all, [], 'the client refusal tells nobody')

    // A refusal from before 2026-11-29: no record of its own; "Ver motivo" has nothing to show and the undo keeps the old rule.
    const old = (await fixture.request('/offers', 'POST', offerDraft, gustavo)).data.item
    await fixture.mutateStore((store) => { Object.assign(store.offers.find((entry) => entry.id === old.id), { status: 'rejected', rejectedAt: '2026-11-20T12:00:00.000Z', rejectedBy: 0 }) })
    const listed = (await fixture.request('/offers', 'GET', undefined, gustavo)).data.items.find((entry) => entry.id === old.id)
    assert.deepEqual([rejectionDetails(listed).justification, rejectionDetails(listed).at, rejectedFrom(listed)], ['', '2026-11-20T12:00:00.000Z', 'review'])
    const written = (await fixture.request(`/offers/${old.id}/rejection`, 'PUT', { justification: 'Material em falta no mercado.' }, gustavo)).data.item
    assert.deepEqual([written.rejection.justification, written.rejection.at, written.rejection.editedByName], ['Material em falta no mercado.', '2026-11-20T12:00:00.000Z', 'Gustavo'])
    assert.equal((await notices(fixture, marina, 'offer-rejection-updated', old.id)).length, 1)
    assert.equal(rejectedFrom({ origin: 'Site', status: 'rejected' }), 'creating')
    assert.equal(rejectionDetails({ status: 'review' }), null)
  } finally {
    await fixture.close()
    if (previous === undefined) delete process.env.OPEN_OFFER_DEFAULT_CPFS; else process.env.OPEN_OFFER_DEFAULT_CPFS = previous
  }
})
