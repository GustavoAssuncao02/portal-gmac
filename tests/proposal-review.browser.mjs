import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// The review of 2026-11-30, as it happened: Nilson types the offers, Lola opens each proposal, corrects the text and sends
// it. Proposal 13591 (Objeto and Escopo corrected, the 3.1 line and the e-mail kept the old name), 13596 (only the Escopo)
// and 13597 (a change in the offer discarded the proposal, which came back with the original text).
// 2026-12-11 (OF-2026-0139): the form opens only with the title; the descrição is internal and never reaches the PDF.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

// The text of a PDF, as the client reads it.
async function pdfText(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await readFile(file)), useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => item.str).join(' '))
  return pages.join('\n').replace(/\s+/g, ' ')
}

const offerOf = async (id) => (await fixture.adminRequest('/offers')).data.items.find((item) => item.id === id)
async function createOffer(fields) {
  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, ...fields })).data.item
  assert.equal((await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })).status, 200)
  return offer
}
async function openProposal(offer) {
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()
  await page.locator('.offers-table-row').filter({ hasText: offer.code }).locator('.offer-review-button, .offer-creating-badge').first().click()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()
}
async function openLetter() {
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  await page.getByRole('button', { name: /^Modelo A/ }).click()
  const letter = page.getByRole('dialog', { name: 'Proposta · Modelo A', exact: true })
  await letter.getByLabel('Objeto da proposta').waitFor()
  return letter
}
const objeto = (letter) => letter.getByLabel('Objeto da proposta')
const item31 = (letter) => letter.locator('.proposal-item').first().getByLabel('Descrição', { exact: true })
const escopo = (letter) => letter.getByLabel(/^Escopo/)
async function chooseNbs(letter) {
  if (await letter.locator('.fiscal-picker-value').filter({ hasText: '1.2001.50.00' }).count()) return
  await letter.getByRole('combobox', { name: 'NBS (serviço)' }).fill('1.2001.50.00')
  await letter.getByRole('button', { name: /Usar o código digitado/ }).click()
}
async function generate(letter) {
  await letter.getByLabel('Valor unitário do item 1', { exact: true }).fill('258,50')
  const download = page.waitForEvent('download')
  await letter.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  const file = await download
  await letter.waitFor({ state: 'hidden' })
  return pdfText(await file.path())
}
async function emailDraft() {
  await page.getByRole('button', { name: 'Enviar E-mail', exact: true }).click()
  const email = page.getByRole('dialog', { name: 'Enviar proposta por e-mail', exact: true })
  const subject = email.getByLabel('Assunto', { exact: true })
  await subject.waitFor()
  for (let attempt = 0; attempt < 40 && !(await subject.inputValue()); attempt++) await page.waitForTimeout(100)
  const result = { subject: await subject.inputValue(), message: await email.locator('.proposal-email-field textarea').inputValue() }
  await email.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await email.waitFor({ state: 'hidden' })
  return result
}

try {
  const belgo = await createOffer({ company: 'BELGO BEKAERT ARAMES LTDA - GFAC', service: 'fabricação de peças do pacote02', description: 'fabricação de peças do pacote02,comforme desenho', quantity: 1, quantityUnit: 'cj' })
  const rosca = await createOffer({ company: 'SEARA ALIMENTOS LTDA - AVES', service: 'Rosca de saída do percolado de pena', description: 'Fabricaçao de rosca com 6600mm de comprimento com tubo de 3”sch 80 passo da rosca 260mm chapa de 1/4”', quantity: 1 })
  const outra = await createOffer({ company: 'SEARA ALIMENTOS LTDA - AVES', service: 'Rosca do percolado de pena', description: 'Fabricar uma rosca em aço carbono com tubo de 3”sch 80 comprimento 7500mm passo 280 diâmetro 250mm', quantity: 1 })
  // Saved in capitals, as typed by whoever made it.
  assert.equal((await offerOf(belgo.id)).service, 'FABRICAÇÃO DE PEÇAS DO PACOTE02')

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()

  // ---- 13591: the form opens as the client reads it, only with the title; the Objeto is corrected and the Escopo and the
  // 3.1 line follow it.
  await openProposal(belgo)
  let letter = await openLetter()
  assert.deepEqual([await objeto(letter).inputValue(), await item31(letter).inputValue(), await escopo(letter).inputValue()], ['Fabricação de peças do pacote02', 'Fabricação de peças do pacote02', 'Fabricação de peças do pacote02'])
  await letter.getByText('A descrição da oferta é interna e não vai para o PDF.').waitFor()
  await objeto(letter).click()
  await objeto(letter).press('End')
  for (let index = 0; index < 2; index++) await objeto(letter).press('Backspace')
  await objeto(letter).pressSequentially(' 02')
  assert.equal(await item31(letter).inputValue(), 'Fabricação de peças do pacote 02', 'the 3.1 line follows the Objeto while typing')
  assert.equal(await escopo(letter).inputValue(), 'Fabricação de peças do pacote 02', 'and so does the Escopo')
  await chooseNbs(letter)
  await page.screenshot({ path: 'test-results/proposal-review-form.png' })
  let pdf = await generate(letter)
  assert.match(pdf, /presente proposta para Fabricação de peças do pacote 02\./)
  assert.match(pdf, /3\.1 Fabricação de peças do pacote 02 /, 'the price line has the correction')
  assert.match(pdf, /2\. Escopo • Fabricação de peças do pacote 02 3\. Composição/, 'the Escopo is the title')
  assert.doesNotMatch(pdf, /pacote02|FABRICAÇÃO|[Dd]esenho/, 'neither the old text, capitals nor the internal descrição reach the client')
  let email = await emailDraft()
  assert.match(email.subject, /^Proposta comercial nº \d+ · Fabricação de peças do pacote 02 · GMAC Usinagem$/)
  assert.match(email.message, /referente a Fabricação de peças do pacote 02 \(1 /)
  // The offer took the correction, in capitals: the screen shows the new name.
  assert.deepEqual([(await offerOf(belgo.id)).service, (await offerOf(belgo.id)).description], ['FABRICAÇÃO DE PEÇAS DO PACOTE 02', 'FABRICAÇÃO DE PEÇAS DO PACOTE02,COMFORME DESENHO'])
  await page.locator('.proposal-service-client h2', { hasText: 'FABRICAÇÃO DE PEÇAS DO PACOTE 02' }).waitFor()

  // ---- 13596: only the Escopo typed, with what the client needs to read; the PDF and the e-mail say the same thing.
  await openProposal(rosca)
  letter = await openLetter()
  assert.equal(await escopo(letter).inputValue(), 'Rosca de saída do percolado de pena')
  await escopo(letter).fill('Fabricação de rosca com 6600mm de comprimento com tubo de 3”SCH 80 passo da rosca 260mm chapa de 1/4”')
  await chooseNbs(letter)
  pdf = await generate(letter)
  assert.match(pdf, /presente proposta para Rosca de saída do percolado de pena\./)
  assert.match(pdf, /3\.1 Rosca de saída do percolado de pena /)
  assert.match(pdf, /Fabricação de rosca com 6600mm/)
  email = await emailDraft()
  assert.match(email.subject, / · Rosca de saída do percolado de pena · /)

  // ---- 13597: corrected ("percolador"). Another descrição keeps the proposal (it is not printed); another stage discards it
  // and, made again, it comes with the correction and the Escopo typed, not with the text Nilson typed.
  await openProposal(outra)
  letter = await openLetter()
  await objeto(letter).fill('Rosca do percolador de pena')
  assert.equal(await item31(letter).inputValue(), 'Rosca do percolador de pena')
  await escopo(letter).fill('Fabricação de uma rosca em aço carbono com tubo de 3”SCH 80, comprimento 7500mm, passo 280 e diâmetro 250mm')
  await chooseNbs(letter)
  await generate(letter)
  await page.locator('.proposal-back-button').click()
  const details = page.getByLabel('Descrição da oferta', { exact: true })
  await details.waitFor()
  assert.equal(await details.inputValue(), outra.description, 'the proposal did not change the descrição')
  await details.fill('Escopo em anexo')
  await details.blur()
  for (let attempt = 0; attempt < 40 && (await offerOf(outra.id)).description !== 'ESCOPO EM ANEXO'; attempt++) await page.waitForTimeout(250)
  assert.deepEqual([(await offerOf(outra.id)).description, (await offerOf(outra.id)).status], ['ESCOPO EM ANEXO', 'proposed'], 'the descrição is internal: the proposal stays')
  // Tempered or not is not in the price nor in the PDF: at 11:00 it erased the proposal, now it stays (2026-12-12). Another
  // stage is in the price: it asks first.
  const saved = () => page.waitForResponse((response) => response.url().includes(`/offers/${outra.id}/resources`) && response.request().method() === 'PUT')
  await Promise.all([saved(), page.locator('input[name="tempering"]').last().check()])
  assert.equal((await offerOf(outra.id)).status, 'proposed')
  await page.getByRole('checkbox', { name: 'PINTURA', exact: true }).check()
  await page.getByRole('dialog', { name: 'Esta oferta já tem uma cotação gerada', exact: true }).getByRole('button', { name: 'Mudar e gerar outra cotação', exact: true }).click()
  for (let attempt = 0; attempt < 40 && (await offerOf(outra.id)).proposal; attempt++) await page.waitForTimeout(250)
  assert.equal((await offerOf(outra.id)).proposal, null, 'the change discarded the proposal')
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()
  letter = await openLetter()
  assert.deepEqual([await objeto(letter).inputValue(), await item31(letter).inputValue(), await escopo(letter).inputValue()], ['Rosca do percolador de pena', 'Rosca do percolador de pena', 'Fabricação de uma rosca em aço carbono com tubo de 3”SCH 80, comprimento 7500mm, passo 280 e diâmetro 250mm'])
  await page.screenshot({ path: 'test-results/proposal-review-redone.png' })

  // A 3.1 line changed on its own stops following the Objeto.
  await item31(letter).fill('Rosca transportadora')
  await objeto(letter).fill('Rosca do percolador de penas')
  assert.equal(await item31(letter).inputValue(), 'Rosca transportadora')
  await letter.getByRole('button', { name: 'Fechar janela', exact: true }).click()

  // ---- OF-2026-0135: the description is corrected in Editar, beside the peça/serviço (only Observação was there).
  await page.locator('.proposal-back-button').click()
  await page.locator('.offer-information-edit').click()
  const info = page.getByRole('dialog', { name: 'Editar informações do serviço', exact: true })
  const infoDescription = info.getByLabel(/^Descrição da oferta/)
  assert.equal(await infoDescription.inputValue(), 'ESCOPO EM ANEXO')
  await infoDescription.fill('Fabricação de uma rosca em aço carbono\nPintura na cor verde')
  await page.screenshot({ path: 'test-results/proposal-review-edit-description.png' })
  await info.getByRole('button', { name: 'Salvar alterações', exact: true }).click()
  await info.waitFor({ state: 'hidden' })
  await page.locator('.offer-details-description', { hasText: 'PINTURA NA COR VERDE' }).waitFor()
  assert.equal(await details.inputValue(), 'FABRICAÇÃO DE UMA ROSCA EM AÇO CARBONO\nPINTURA NA COR VERDE', 'Etapas do serviço shows the same text')
  // A change in the stages afterwards keeps the corrected description (the screen does not send the old one back).
  await page.locator('input[name="tempering"]').first().check()
  for (let attempt = 0; attempt < 40 && !(await offerOf(outra.id)).resources.tempering; attempt++) await page.waitForTimeout(250)
  assert.deepEqual([(await offerOf(outra.id)).resources.tempering, (await offerOf(outra.id)).description], [true, 'FABRICAÇÃO DE UMA ROSCA EM AÇO CARBONO\nPINTURA NA COR VERDE'])

  assert.deepEqual(errors, [])
  console.log('proposal review browser test passed')
} finally {
  await browser.close()
  await fixture.close()
}
