import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// 2026-11-30 (Lola's review of the proposals): peça/serviço and descrição are kept in capitals; the proposal opens with them
// as the client reads them; what is corrected in the proposal becomes the offer's text; the e-mail uses the proposal's.
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const generate = (fixture, offer, document, model = 'model-a') => fixture.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document, option: { key: 'A', deadline: offerDraft.deadline } })
const draftOf = async (fixture, offer, model = 'model-a', fresh = false) => (await fixture.adminRequest(`/offers/${offer.id}/proposal-draft?model=${model}&value=258.50${fresh ? '&fresh=1' : ''}`)).data.draft
const offerOf = async (fixture, offer) => (await fixture.adminRequest('/offers')).data.items.find((item) => item.id === offer.id)

test('a proposal reviewed and corrected: the offer, the next proposal and the e-mail follow the correction', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  // Nilson types the offer in small letters (as OF-2026-0134, proposal 13591): it is saved in capitals.
  const created = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'fabricação de peças do pacote02', description: 'fabricação de peças do pacote02,comforme desenho' })).data.item
  assert.deepEqual([created.service, created.description], ['FABRICAÇÃO DE PEÇAS DO PACOTE02', 'FABRICAÇÃO DE PEÇAS DO PACOTE02,COMFORME DESENHO'])
  assert.equal((await fixture.adminRequest(`/offers/${created.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })).status, 200)

  // The form opens as the client will read it: Objeto, Escopo and the 3.1 line.
  const draft = await draftOf(fixture, created)
  assert.deepEqual([draft.subject, draft.items[0].description, draft.scope], ['Fabricação de peças do pacote02', 'Fabricação de peças do pacote02', ['Fabricação de peças do pacote02,comforme desenho']])

  // Lola corrects the Objeto (the 3.1 line follows it on the screen) and the Escopo, then generates the PDF.
  const corrected = 'Fabricação de peças do pacote 02'
  const generated = await generate(fixture, created, { ...draft, fiscal, subject: corrected, scope: ['Fabricação de peças do pacote 02, conforme desenho'], items: [{ ...draft.items[0], description: corrected }] })
  assert.equal(generated.status, 200, JSON.stringify(generated.data))
  const item = generated.data.item
  assert.equal(item.status, 'proposed', 'the correction comes with the proposal: it is not discarded')
  assert.deepEqual([item.service, item.description], ['FABRICAÇÃO DE PEÇAS DO PACOTE 02', 'FABRICAÇÃO DE PEÇAS DO PACOTE 02, CONFORME DESENHO'])
  assert.deepEqual([item.proposal.document.subject, item.proposal.document.items[0].description, item.proposal.document.scope], [corrected, corrected, ['Fabricação de peças do pacote 02, conforme desenho']], 'the PDF prints what the form had')

  // The e-mail takes the Objeto of the proposal, with the correction (before, the original name of the offer).
  const email = (await fixture.adminRequest(`/offers/${created.id}/proposal-email`)).data.draft
  assert.equal(email.subject, `Proposta comercial nº ${item.proposal.document.quoteNumber} · ${corrected} · GMAC Usinagem`)
  assert.match(email.message, new RegExp(`referente a ${corrected} \\(10 unidades\\)`))

  // Saving the details with the same text (any letter case) keeps the proposal.
  const same = await fixture.adminRequest(`/offers/${created.id}/resources`, 'PUT', { ...item.resources, description: 'Fabricação de peças do pacote 02, conforme desenho' })
  assert.equal(same.status, 200)
  assert.equal(same.data.item.status, 'proposed')
  assert.ok(same.data.item.proposal, 'a text that only differs in letter case is not a change')

  // As with proposal 13597: a real change in the offer discards the proposal; made again, it comes corrected.
  const changed = await fixture.adminRequest(`/offers/${created.id}/resources`, 'PUT', { ...item.resources, description: 'Fabricação de peças do pacote 02, conforme desenho\nPintura na cor azul' })
  assert.equal(changed.data.item.proposal, null)
  const again = await draftOf(fixture, created)
  assert.deepEqual([again.subject, again.items[0].description, again.scope], [corrected, corrected, ['Fabricação de peças do pacote 02, conforme desenho', 'Pintura na cor azul']])
  // "Recomeçar com dados do sistema" too.
  assert.equal((await draftOf(fixture, created, 'model-a', true)).subject, corrected)

  // Made again with nothing corrected, the offer stays as it is.
  const second = await generate(fixture, created, { ...again, fiscal })
  assert.equal(second.status, 200)
  assert.deepEqual([second.data.item.service, second.data.item.description], ['FABRICAÇÃO DE PEÇAS DO PACOTE 02', 'FABRICAÇÃO DE PEÇAS DO PACOTE 02, CONFORME DESENHO\nPINTURA NA COR AZUL'])
  const reopened = await draftOf(fixture, created)
  assert.equal(reopened.subject, corrected, 'the saved document reopens as it was generated')
})

test('only the Escopo corrected (proposal 13596): the Objeto and the 3.1 line stay, the e-mail uses the Objeto', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const created = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Rosca de saída do percolado de pena', description: 'Fabricaçao de rosca com 6600mm de comprimento com tubo de 3”sch 80 passo da rosca 260mm chapa de 1/4”', quantity: 1 })).data.item
  await fixture.adminRequest(`/offers/${created.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  const draft = await draftOf(fixture, created)
  assert.deepEqual([draft.subject, draft.scope], ['Rosca de saída do percolado de pena', ['Fabricaçao de rosca com 6600mm de comprimento com tubo de 3”SCH 80 passo da rosca 260mm chapa de 1/4”']])
  const scope = ['Fabricação de rosca com 6600mm de comprimento com tubo de 3”SCH 80 passo da rosca 260mm chapa de 1/4”']
  const item = (await generate(fixture, created, { ...draft, fiscal, scope })).data.item
  assert.deepEqual([item.service, item.description], ['ROSCA DE SAÍDA DO PERCOLADO DE PENA', 'FABRICAÇÃO DE ROSCA COM 6600MM DE COMPRIMENTO COM TUBO DE 3”SCH 80 PASSO DA ROSCA 260MM CHAPA DE 1/4”'])
  const email = (await fixture.adminRequest(`/offers/${created.id}/proposal-email`)).data.draft
  assert.match(email.subject, / · Rosca de saída do percolado de pena · GMAC Usinagem$/)
  assert.match(email.message, /referente a Rosca de saída do percolado de pena \(1 unidade\)/)
})

test('the Etiqueta and Nestlé sheets open as sentences and their corrections reach the offer; a long Objeto stays in the proposal', async (t) => {
  const fixture = await createWorkflowFixture()
  t.after(() => fixture.close())
  const created = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service: 'TAMPA GRAXADEIRA', description: 'FABRICAÇÃO DE 20 UNIDADES, CONFORME AMOSTRA' })).data.item
  await fixture.adminRequest(`/offers/${created.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  const sheet = await draftOf(fixture, created, 'etiqueta')
  assert.deepEqual([sheet.componentName, sheet.description], ['Tampa graxadeira', 'Fabricação de 20 unidades, conforme amostra'])
  const labor = sheet.labor.map((row, index) => index === 0 ? { ...row, quantity: 2 } : row)
  const etiqueta = await generate(fixture, created, { ...sheet, labor, labelNumber: '5319', componentName: 'Tampa da graxadeira', description: 'Fabricação de 20 unidades conforme amostra' }, 'etiqueta')
  assert.equal(etiqueta.status, 200, JSON.stringify(etiqueta.data))
  assert.deepEqual([etiqueta.data.item.service, etiqueta.data.item.description], ['TAMPA DA GRAXADEIRA', 'FABRICAÇÃO DE 20 UNIDADES CONFORME AMOSTRA'])
  assert.match((await fixture.adminRequest(`/offers/${created.id}/proposal-email`)).data.draft.subject, / · Tampa da graxadeira · /)

  const nestle = await draftOf(fixture, created, 'nestle')
  assert.equal(nestle.description, 'Fabricação de 20 unidades conforme amostra')

  // An Objeto longer than a peça/serviço can be (160) prints in the proposal, and the offer keeps its name.
  const letter = await draftOf(fixture, created)
  const long = `Tampa da graxadeira ${'com rosca '.repeat(20)}`.trim()
  const result = (await generate(fixture, created, { ...letter, fiscal, subject: long, items: [{ ...letter.items[0], unitPrice: 100 }] })).data.item
  assert.deepEqual([result.service, result.proposal.document.subject], ['TAMPA DA GRAXADEIRA', long])
})
