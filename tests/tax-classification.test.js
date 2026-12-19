import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { renderProposalDocument } from '../server/proposalPdf.js'
import { allTaxClassifications, taxClassificationOf, taxClassificationOptions } from '../server/taxClassification.js'

// Regime tributário of the company and classificação tributária of each NBS on the models A and B (2026-12-19).
const machining = '1.2001.50.00', houses = '1.0101.11.00', outside = '1.0202.00.00'
const cnae = [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }]
const full = { code: '000001', description: 'Situações tributadas integralmente pelo IBS e CBS' }

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => item.str).join(' '))
  return pages.join(' ').replace(/\s+/g, ' ')
}

test('the national table says which classifications each NBS accepts', () => {
  const codes = (nbs) => taxClassificationOptions(nbs).map((option) => option.code)
  assert.deepEqual(codes(machining), ['000001'])
  assert.deepEqual(codes('1.2001.10.00'), ['000001'])
  assert.deepEqual(codes(houses), ['200046', '200045'])
  assert.deepEqual(codes('1.0105.50.00'), ['000001', '200039', '200046', '200045'])
  assert.deepEqual(codes(outside), allTaxClassifications.map((option) => option.code), 'a code outside the table accepts any of them')
  assert.equal(allTaxClassifications.length, 32)
  assert.ok(allTaxClassifications.every((option) => /^\d{6}$/.test(option.code) && option.description))

  // The only option is filled; with more than one, only a choice the code accepts counts.
  assert.deepEqual(taxClassificationOf({ code: machining }), full)
  assert.deepEqual(taxClassificationOf({ code: machining, classification: { code: '200046' } }), full)
  assert.equal(taxClassificationOf({ code: houses }), null)
  assert.equal(taxClassificationOf({ code: houses, classification: { code: '000001' } }), null)
  assert.equal(taxClassificationOf({ code: houses, classification: { code: '200045' } }).code, '200045')
})

test('models A and B print the regime and the classification; the sheets and the old proposals stay as they were', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  const offer = (await f.adminRequest('/offers', 'POST', { ...offerDraft, service: 'Suporte de mancal em chapa', quantity: 1 })).data.item
  await f.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  const draftOf = async (model) => (await f.adminRequest(`/offers/${offer.id}/proposal-draft?model=${model}`)).data.draft
  const generate = async (model, nbs, extra = {}) => {
    const draft = await draftOf(model)
    return f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, fiscal: { cnae, nbs, ncm: [] }, items: [{ ...draft.items[0], unitPrice: 500 }], ...extra }, option: { key: 'A', deadline: offerDraft.deadline } })
  }
  const printed = async () => pdfText(await (await fetch(`${f.url}/api/offers/${offer.id}/proposal.pdf`, { headers: f.admin })).arrayBuffer())

  // Only one option: saved without asking. The regime comes right under the name of the company.
  const first = await generate('model-a', [{ code: machining, description: 'Manutenção industrial' }])
  assert.equal(first.status, 200, JSON.stringify(first.data))
  const document = first.data.item.proposal.document
  assert.deepEqual([document.fiscal.nbs[0].classification, document.issuer.taxRegime], [full, 'Lucro Real'])
  let text = await printed()
  assert.match(text, /GMAC USINAGEM Regime tributário da empresa: Lucro Real CNPJ 33\.963\.385\/0001-41/)
  assert.match(text, /NBS: 1\.2001\.50\.00 · [^:]+ Classificação tributária: 000001 · Situações tributadas integralmente pelo IBS e CBS/)

  // More than one option: it has to be chosen among the ones of the code. The other company, on the model B.
  const missing = await generate('model-b', [{ code: houses }])
  assert.equal(missing.status, 400)
  assert.equal(missing.data.message, 'Selecione a classificação tributária do NBS 1.0101.11.00.')
  assert.equal((await generate('model-b', [{ code: houses, classification: { code: '000001' } }])).status, 400, 'not accepted by this NBS')
  const second = await generate('model-b', [{ code: houses, classification: { code: '200045', description: 'Texto trocado' } }, { code: machining }], { issuerId: 'metalurgica' })
  assert.equal(second.status, 200, JSON.stringify(second.data))
  assert.deepEqual(second.data.item.proposal.document.fiscal.nbs.map((entry) => [entry.code, entry.classification.code]), [[houses, '200045'], [machining, '000001']])
  text = await printed()
  assert.match(text, /GMAC METALÚRGICA Regime tributário da empresa: Lucro Real CNPJ 09\.608\.093\/0001-06/)
  assert.match(text, /Classificação tributária: 200045 · Operações relacionadas a projetos de reabilitação urbana de zonas históricas e de áreas críticas de recuperação e reconversão urbanística/, 'a long name is printed whole')
  assert.equal(text.match(/Classificação tributária:/g).length, 2, 'one for each NBS')
  assert.deepEqual((await draftOf('model-b')).fiscal.nbs.map((entry) => entry.classification.code), ['200045', '000001'], 'reopened with the choice')

  // Only with NBS: a product (NCM) has none.
  const product = await generate('model-a', [], { fiscal: { cnae, nbs: [], ncm: [{ code: '7326.90.90', description: 'Outras obras de ferro ou aço' }] } })
  assert.equal(product.status, 200, JSON.stringify(product.data))
  text = await printed()
  assert.match(text, /Regime tributário da empresa: Lucro Real/)
  assert.doesNotMatch(text, /Classificação tributária/)

  // A proposal already issued has neither and its PDF does not change.
  const old = structuredClone(document)
  delete old.issuer.taxRegime
  delete old.fiscal.nbs[0].classification
  text = await pdfText(await renderProposalDocument(old))
  assert.match(text, /GMAC USINAGEM CNPJ 33\.963\.385/)
  assert.doesNotMatch(text, /Regime tributário|Classificação tributária/)

  // The regime is edited in "Empresas" and goes to the next proposals.
  const { issuers } = (await f.adminRequest('/proposal-settings')).data.settings
  assert.deepEqual(issuers.map((issuer) => issuer.taxRegime), ['Lucro Real', 'Lucro Real'])
  const withRegime = (taxRegime) => ({ issuers: issuers.map((issuer) => issuer.id === 'usinagem' ? { ...issuer, taxRegime } : issuer) })
  assert.equal((await f.adminRequest('/proposal-settings', 'PUT', withRegime('Outro'))).status, 400)
  assert.equal((await f.adminRequest('/proposal-settings', 'PUT', withRegime('Lucro Presumido'))).status, 200)
  assert.equal((await generate('model-a', [{ code: machining }])).status, 200)
  assert.match(await printed(), /Regime tributário da empresa: Lucro Presumido/)

  // The Nestlé and Etiqueta sheets do not print it.
  for (const model of ['nestle', 'etiqueta']) {
    const draft = await draftOf(model)
    const result = await f.adminRequest(`/offers/${offer.id}/proposal-document`, 'POST', { model, document: { ...draft, labelNumber: '5319', labor: draft.labor.map((row, index) => index ? row : { ...row, quantity: 2 }) }, option: { key: 'A', deadline: offerDraft.deadline } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    assert.doesNotMatch(await printed(), /Regime tributário|Classificação tributária|Lucro/)
  }
})
