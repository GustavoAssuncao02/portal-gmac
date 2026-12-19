import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { ANALYSIS_TEXT_MAX, analysisProblem, endAnalysis, inAnalysis, offerStage, openOffer } from '../server/offerAnalysis.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const analysis = { note: 'Aguardando a visita', at: '2026-12-19T12:00:00.000Z', by: 1, byName: 'Nilson' }

// "Em análise" (2026-12-19) is only what a person put there; everything filled in and no quote yet is "Em aberto".
test('the stage of an offer without a quote: open until somebody puts it in analysis', () => {
  const active = { id: 7, name: 'Marina', active: true }, stopped = { ...active, active: false }
  const cases = [
    [{ status: 'review' }, 'Em aberto', true],
    [{ status: 'review', analysis }, 'Em análise', false],
    [{ status: 'review', proposalDraft: {} }, 'Proposta salva', false],
    [{ status: 'creating', editingBy: active }, 'Criando oferta', false],
    [{ status: 'creating', editingBy: stopped }, 'Em aberto', true],
    [{ status: 'creating', openForTeam: true }, 'Em aberto', true],
    // An offer of the site nobody took yet is counted in "Em aberto" since 2026-11-27.
    [{ status: 'creating', origin: 'Site' }, 'Criando oferta', true],
    [{ status: 'creating', editingBy: active, analysis }, 'Em análise', false],
    [{ status: 'proposed', analysis }, null, false], [{ status: 'accepted' }, null, false], [{ status: 'rejected', analysis }, null, false],
    [{ status: 'review', orderCode: 'OS-1' }, null, false],
  ]
  for (const [offer, stage, open] of cases) assert.deepEqual([offerStage(offer), openOffer(offer)], [stage, open], JSON.stringify(offer))

  assert.equal(analysisProblem({ status: 'review' }, 1), '')
  assert.equal(analysisProblem({ status: 'creating', editingBy: active }, 7), '', 'whoever is on it may put it in analysis')
  assert.match(analysisProblem({ status: 'creating', editingBy: active }, 1), /^Marina está preenchendo/)
  assert.match(analysisProblem({ status: 'review', analysis }, 1), /já está em análise, colocada por Nilson/)
  assert.match(analysisProblem({ status: 'review', proposalDraft: {} }, 1), /proposta salva/)
  for (const status of ['proposed', 'accepted', 'rejected']) assert.match(analysisProblem({ status }, 1), /Somente ofertas em aberto/)

  // It ends with the proposal (saved or generated) and with the OS; a refused offer keeps it for "Desfazer recusa".
  const kept = (offer) => { endAnalysis(offer); return Boolean(offer.analysis) }
  assert.deepEqual([{ status: 'review' }, { status: 'creating' }, { status: 'rejected' }].map((offer) => kept({ ...offer, analysis })), [true, true, true])
  assert.deepEqual([{ status: 'review', proposalDraft: {} }, { status: 'proposed' }, { status: 'accepted', orderCode: 'OS-1' }, { status: 'rejected', proposalDecline: {} }].map((offer) => kept({ ...offer, analysis })), [false, false, false, false])
})

test('putting an offer in analysis, its observation, back to open, the refusal and the proposal', async () => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  fixture.finishCreatedOffers = false
  try {
    const login = async (cpf) => ({ Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf, password: env.DEMO_ADMIN_PASSWORD })).data.token}` })
    const gustavo = await login(env.DEMO_ADMIN_CPF)
    await fixture.request('/admins', 'POST', { name: 'Nilson', birthDate: '1990-01-01', cpf: '12345678902', email: 'nilson@example.invalid', password: env.DEMO_ADMIN_PASSWORD }, gustavo)
    const nilson = await login('12345678902')
    const offer = (await fixture.request('/offers', 'POST', offerDraft, gustavo)).data.item
    const call = (method, note, headers = nilson) => fixture.request(`/offers/${offer.id}/analysis`, method, method === 'DELETE' ? undefined : { note }, headers)
    const titles = async () => (await fixture.request(`/offers/${offer.id}/history`, 'GET', undefined, gustavo)).data.items.map((item) => item.title)

    // Gustavo is on its details: Nilson cannot; when Gustavo leaves, it is open and Nilson can, also without its data.
    const busy = await call('POST', 'x')
    assert.deepEqual([busy.status, /Gustavo está preenchendo esta oferta agora/.test(busy.data.message)], [409, true])
    await fixture.mutateStore((store) => { store.machines = [{ id: 'torno', name: 'Torno 01' }]; store.offers.find((item) => item.id === offer.id).editingBy.active = false })
    const put = await call('POST', `  Nilson vai visitar o cliente.${'a'.repeat(ANALYSIS_TEXT_MAX)}`)
    assert.equal(put.status, 200)
    assert.deepEqual([put.data.item.status, put.data.item.analysis.byName, put.data.item.analysis.note.length, inAnalysis(put.data.item)], ['creating', 'Nilson', ANALYSIS_TEXT_MAX, true])
    assert.equal((await call('POST', '', gustavo)).status, 409, 'already in analysis')
    const since = put.data.item.analysis.at

    // The observation is corrected by anybody; who put it there and since when stay.
    const noted = (await call('PUT', 'Falta a medida do eixo.', gustavo)).data.item.analysis
    assert.deepEqual([noted.note, noted.byName, noted.at, noted.editedByName], ['Falta a medida do eixo.', 'Nilson', since, 'Gustavo'])
    assert.equal((await call('PUT', 'Falta a medida do eixo.', nilson)).data.item.analysis.editedByName, 'Gustavo', 'the same text changes nothing')

    // Filling in the materials and the labor does not take it out of the analysis.
    const resources = { materials: [], laborEntries: [], kind: 'service', urgency: 'normal', serviceLocation: 'internal', stages: ['turning'], stageTimes: { turning: 60 }, stageResources: { turning: { type: 'machine', id: 'torno' } } }
    const filled = await fixture.request(`/offers/${offer.id}/resources`, 'PUT', resources, gustavo)
    assert.equal(filled.status, 200, filled.data.message)
    const finished = await fixture.request(`/offers/${offer.id}/finish`, 'POST', {}, gustavo)
    assert.deepEqual([finished.data.item?.status, offerStage(finished.data.item)], ['review', 'Em análise'], JSON.stringify(finished.data))

    // Refused and the refusal undone: in analysis again, since the same moment, and the notice says so.
    await fixture.request(`/offers/${offer.id}/reject`, 'POST', {}, gustavo)
    assert.equal((await call('PUT', 'x')).status, 409, 'refused')
    const back = (await fixture.request(`/offers/${offer.id}/unreject`, 'POST', {}, gustavo)).data.item
    assert.deepEqual([offerStage(back), back.analysis.at], ['Em análise', since])

    // Back to open by hand, only once, and the history tells each step.
    const ended = await call('DELETE')
    assert.deepEqual([ended.status, ended.data.item.analysis, offerStage(ended.data.item)], [200, undefined, 'Em aberto'])
    assert.equal((await call('DELETE')).status, 409)
    const told = await titles()
    for (const title of ['Oferta colocada em análise', 'Observação da análise alterada', 'Cadastro da oferta concluído', 'Oferta de volta para em aberto']) assert.equal(told.filter((item) => item === title).length, 1, `${title}: ${told.join(' | ')}`)

    // The proposal saved ends it: "Proposta salva", which cannot be put in analysis.
    assert.equal((await call('POST', '')).data.item.analysis.note, '', 'the observation is optional')
    const options = ['A', 'B', 'C', 'D'].map((key) => ({ key, title: key, margin: 50, discount: 0, deadline: '10' }))
    const saved = await fixture.request(`/offers/${offer.id}/proposal-draft`, 'PUT', { selectedKey: 'A', options }, gustavo)
    assert.deepEqual([saved.status, saved.data.item?.analysis, saved.data.item && offerStage(saved.data.item)], [200, undefined, 'Proposta salva'], JSON.stringify(saved.data))
    assert.equal((await call('POST', '')).status, 409)
    assert.equal((await titles()).filter((item) => item === 'Oferta de volta para em aberto').length, 1, 'the proposal is the step, not a return')
    assert.equal((await fixture.request('/offers/nada/analysis', 'POST', {}, gustavo)).status, 404)
    assert.equal((await fixture.request(`/offers/${offer.id}/analysis`, 'POST', {})).status, 401)
  } finally { await fixture.close() }
})
