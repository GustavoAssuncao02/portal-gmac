import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultIssuers, etiquetaLabor, etiquetaMaterials, nestleLabor, nestleMaterials } from '../server/proposalDefaults.js'
import { renderProposalDocument } from '../server/proposalPdf.js'

const TAB = String.fromCharCode(9), ZERO_WIDTH = String.fromCharCode(0x200b)
// Cotação 13608 (2026-12-02): a table pasted from Excel, with a TAB between the columns, printed a little box for each one.
const pasted = `Mecânico especialista${TAB}conforme cronograma${TAB}R$ 78,00${TAB}HH${ZERO_WIDTH} 176 ${TAB}${TAB} R$ 13.728,00`
const printed = 'Mecânico especialista conforme cronograma R$ 78,00 HH 176 R$ 13.728,00'
const issuer = defaultIssuers[0]
const letter = (model) => ({
  model, issuer, date: '2026-12-02', quoteNumber: '13608', city: issuer.city, customer: 'CLIENTE DE TESTE', customerDocument: '', requester: `FULANO${TAB}DE TAL`, attention: '', subject: 'Instalação',
  scope: [pasted], items: [{ description: pasted, quantity: 1, unit: 'Cj', unitPrice: 35024 }], deliveryTerm: `10${TAB}dias`, validityDays: 10, important: [pasted], fiscal: {}, technician: { name: '' },
})
const sheet = (model, labor, materials) => ({
  model, issuer, date: '2026-12-02', number: '2022960', labelNumber: '123', componentName: 'Peça', requester: `FULANO${TAB}DE TAL`, description: pasted, quantity: 1, quantityUnit: 'Un',
  labor: labor.map((row) => ({ ...row, quantity: 0, situation: 'normal' })), materials: materials.map((row) => ({ ...row, quantity: 0 })), laborRows: 21, materialRows: 30, freight: { places: [] }, observation: `OBS${TAB}TESTE`,
})

// The characters sent to the page, one by one: a TAB (or any other invisible one) here is a little box on the paper.
async function printedText(pdf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: new Uint8Array(pdf), disableFontFace: true, verbosity: 0 }), loaded = await task.promise
  let text = ''
  for (let number = 1; number <= loaded.numPages; number++) {
    const { fnArray, argsArray } = await (await loaded.getPage(number)).getOperatorList()
    fnArray.forEach((fn, index) => { if (fn === pdfjs.OPS.showText) text += argsArray[index][0].map((glyph) => glyph?.unicode ?? '').join('') + ' ' })
  }
  await task.destroy()
  return text
}

for (const [model, document] of [['model-a', letter('model-a')], ['model-b', letter('model-b')], ['nestle', sheet('nestle', nestleLabor, nestleMaterials)], ['etiqueta', sheet('etiqueta', etiquetaLabor, etiquetaMaterials)]]) {
  test(`proposal PDF (${model}): a table pasted from Excel prints as text, without boxes, and the document keeps what was typed`, async () => {
    const before = structuredClone(document)
    const text = await printedText(await renderProposalDocument(document))
    const invisible = [...text].filter((char) => char !== '\n' && /[\p{Cc}\p{Cf}]/u.test(char))
    assert.deepEqual(invisible.map((char) => char.charCodeAt(0).toString(16)), [], 'Nothing without a drawing goes to the page')
    const words = (value) => value.normalize('NFKC').replace(/\s+/g, '')
    assert.ok(words(text).includes(words(printed)), 'Every column is printed, in the same order')
    assert.deepEqual(document, before, 'Only the printing changes')
  })
}
