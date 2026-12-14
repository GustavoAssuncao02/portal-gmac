import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

// Cotação principal (2026-12-14): in "Ver cotações" any quote of the offer is the main one again; the yellow note shows what the
// system has of different, with the two ways out; the acceptance asks which quote the client approved; and the PDC typed in
// Orçamentos Nestlé opens it. People and numbers are made up.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const folder = 'test-results/main-quote'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch()
const fiscal = { cnae: [{ code: '2539-0/01', description: 'Serviços de usinagem, tornearia e solda' }], nbs: [{ code: '1.2001.50.00', description: 'Manutenção industrial' }], ncm: [] }
const errors = []
const ok = (result) => { assert.ok(result.status < 300, `${result.status} ${JSON.stringify(result.data)}`); return result.data }
const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()

try {
  await (await fixture.serverModule('stageCatalog.js')).ensureStageCatalog()
  const machine = ok(await fixture.adminRequest('/machines', 'POST', { name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 90 })).item
  const steel = { id: 'm1', name: 'Chapa', detail: '1/4', unit: 'kg', quantity: 10, unitPrice: 8 }
  const plan = (minutes, materials = [steel]) => ({ materials, laborEntries: [], kind: 'service', stages: ['turning'], stageTimes: { turning: minutes }, stageResources: { turning: { type: 'machine', id: machine.id } } })
  const generate = async (id, price) => {
    const { draft } = ok(await fixture.adminRequest(`/offers/${id}/proposal-draft?model=model-a&value=0`))
    return ok(await fixture.adminRequest(`/offers/${id}/proposal-document`, 'POST', { model: 'model-a', document: { ...draft, fiscal, items: [{ ...draft.items[0], unitPrice: price }] }, option: { key: 'A', margin: 20, discount: 0 } })).item
  }
  // Two quotes: the first with 10 kg and 5 h; the main one with 4 kg more and 6 h.
  const quotedTwice = async (service) => {
    const offer = ok(await fixture.adminRequest('/offers', 'POST', { ...offerDraft, service, quantity: 2 })).item
    ok(await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', plan(300)))
    const first = (await generate(offer.id, 500)).proposal.document.quoteNumber
    ok(await fixture.confirmedRequest(`/offers/${offer.id}/resources`, 'PUT', plan(360, [steel, { id: 'm2', name: 'Barra', detail: '', unit: 'kg', quantity: 4, unitPrice: 5 }])))
    return { ...offer, numbers: [first, (await generate(offer.id, 600)).proposal.document.quoteNumber] }
  }
  const offer = await quotedTwice('Eixo retificado'), approved = await quotedTwice('Mancal bipartido')
  const stored = async (id) => ok(await fixture.adminRequest('/offers')).items.find((item) => item.id === id)

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  const nav = (name) => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
  const row = (code) => page.locator('.offers-table-row').filter({ hasText: code })
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const look = async (locator, name) => {
    for (const [theme, width, height] of [['dark', 1440, 900], ['dark', 390, 844], ['light', 390, 844], ['light', 1440, 900]]) {
      await page.setViewportSize({ width, height })
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
      await locator.scrollIntoViewIfNeeded()
      assert.ok(await locator.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), `${name} fits in ${width}`)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `nothing overflows in ${width}`)
      await page.screenshot({ path: `${folder}/${name}-${width}-${theme}.png` })
    }
  }

  // Ver cotações: the main one above, the other below, with what is different and the choice.
  await nav('Ofertas e serviços')
  await row(offer.code).getByRole('button', { name: 'Ver proposta', exact: true }).click()
  const note = page.locator('.quote-status').first(), alert = page.locator('.quote-system-only')
  await note.waitFor()
  assert.match(await flat(note), new RegExp(`Cotação nº ${offer.numbers[1]} · R\\$ 1\\.200,00 · gerada em`))
  assert.equal(await alert.count(), 0)
  await note.getByRole('button', { name: 'Ver cotações', exact: true }).click()
  const quotes = dialog(`Cotações · ${offer.code}`)
  await quotes.locator('.quote-entry').waitFor()
  assert.match(await flat(quotes), new RegExp(`Cotação principal Nº ${offer.numbers[1]} .* Outras cotações Nº ${offer.numbers[0]} .* Diferente do sistema: materiais, etapas e horas Usar esta cotação`))
  await look(quotes, 'quotes')
  await quotes.getByRole('button', { name: `Usar a cotação nº ${offer.numbers[0]}`, exact: true }).click()
  const choose = dialog(`Usar a cotação nº ${offer.numbers[0]}?`), use = choose.getByRole('button', { name: 'Usar esta cotação', exact: true })
  assert.match(await flat(choose), new RegExp(`Vale hoje Nº ${offer.numbers[1]} · R\\$ 1\\.200,00.*Vai valer Nº ${offer.numbers[0]} · R\\$ 1\\.000,00.*Materiais Na cotação Sem este material No sistema BARRA · 4 kg · R\\$ 5,00/kg.*Etapas e horas Na cotação TORNEARIA · 5h · TORNO CNC No sistema TORNEARIA · 6h · TORNO CNC`))
  assert.equal(await use.isDisabled(), true, 'nothing is chosen for the person')
  await look(choose, 'choose')
  await choose.getByRole('radio', { name: /^Manter os dados do sistema/ }).check()
  await use.click()
  await choose.waitFor({ state: 'detached' })
  await quotes.getByText(`Pronto: a cotação nº ${offer.numbers[0]} é a principal agora.`, { exact: true }).waitFor()
  await quotes.getByRole('button', { name: `Usar a cotação nº ${offer.numbers[1]}`, exact: true }).waitFor()
  await quotes.getByRole('button', { name: 'Fechar', exact: true }).click()
  assert.match(await flat(note), new RegExp(`Cotação nº ${offer.numbers[0]} · R\\$ 1\\.000,00 .* voltou a valer em .* por LOLA MARILIA`))

  // The yellow note, with the two ways out.
  assert.match(await flat(alert), /O sistema está diferente desta cotação\. Ela vale assim mesmo, com o valor e o PDF que tem\. Materiais .* Usar os dados da cotação no sistema Gerar nova cotação com os dados do sistema$/)
  await look(alert, 'alert')
  const materials = page.locator('.offer-material-row:not(.offer-material-row--labor) .material-name strong')
  assert.deepEqual(await materials.allInnerTexts(), ['CHAPA', 'BARRA'])
  await alert.getByRole('button', { name: 'Usar os dados da cotação no sistema', exact: true }).click()
  const take = dialog(`Usar os dados da cotação nº ${offer.numbers[0]} no sistema?`)
  await look(take, 'take')
  await take.getByRole('button', { name: 'Sim, usar os dados da cotação', exact: true }).click()
  await alert.waitFor({ state: 'detached' })
  assert.deepEqual(await materials.allInnerTexts(), ['CHAPA'], 'the form shows what the offer has now')

  // Back to the second one keeping the system, and another quote made with its data and the same number.
  await note.getByRole('button', { name: 'Ver cotações', exact: true }).click()
  await quotes.getByRole('button', { name: `Usar a cotação nº ${offer.numbers[1]}`, exact: true }).click()
  const back = dialog(`Usar a cotação nº ${offer.numbers[1]}?`)
  await back.getByRole('radio', { name: /^Manter os dados do sistema/ }).check()
  await back.getByRole('button', { name: 'Usar esta cotação', exact: true }).click()
  await quotes.getByText(/é a principal agora/).waitFor()
  await quotes.getByRole('button', { name: 'Fechar', exact: true }).click()
  await alert.getByRole('button', { name: 'Gerar nova cotação com os dados do sistema', exact: true }).click()
  const number = dialog('Gerar nova cotação com os dados do sistema')
  assert.equal(await number.getByRole('button', { name: 'Continuar', exact: true }).isDisabled(), true)
  await look(number, 'number')
  await number.getByRole('radio', { name: new RegExp(`^Manter o nº ${offer.numbers[1]}`) }).check()
  await number.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()
  const strip = page.locator('.quote-status--again')
  assert.match(await flat(strip), new RegExp(`Nova cotação com os dados do sistema, com o mesmo nº ${offer.numbers[1]}\\.`))
  // 80 of material and 5 h of 90, with the 87,5% the quote had over its own costs: not the value of the quote, R$ 1.200,00.
  assert.match(await flat(page.locator('.proposal-card--selected')), /R\$ 993,75/)
  await look(strip, 'again')
  // Given up, the option says what the quote charges; and "Gerar proposta em PDF" asks the number too.
  await strip.getByRole('button', { name: 'Desistir', exact: true }).click()
  assert.match(await flat(page.locator('.proposal-card--selected')), /R\$ 1\.200,00/)
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  await number.getByRole('radio', { name: new RegExp(`^Manter o nº ${offer.numbers[1]}`) }).check()
  await number.getByRole('button', { name: 'Continuar', exact: true }).click()
  await page.getByRole('button', { name: /^Modelo A/ }).click()
  const form = page.getByRole('dialog').filter({ hasText: 'Nº da cotação' })
  await form.getByText(`Esta cotação fica com o mesmo número da anterior: ${offer.numbers[1]}.`, { exact: false }).waitFor()
  assert.equal(await form.getByLabel('Nº da cotação', { exact: true }).inputValue(), offer.numbers[1])
  await page.screenshot({ path: `${folder}/form-1440.png` })
  const [download] = await Promise.all([page.waitForEvent('download'), form.getByRole('button', { name: /^Gerar/ }).click()])
  assert.ok(download)
  await strip.waitFor({ state: 'detached' })
  const made = await stored(offer.id)
  assert.deepEqual([made.proposal.document.quoteNumber, made.proposal.osValue, made.proposal.differences, made.quoteHistory.map((quote) => quote.number)], [offer.numbers[1], 993.76, [], [offer.numbers[1], offer.numbers[0]]])
  assert.equal(await alert.count(), 0)

  // The acceptance: which quote the client approved, with the main one already chosen.
  await nav('Ofertas e serviços')
  await row(approved.code).getByRole('button', { name: /Aceitar Oferta/ }).click()
  const accept = dialog('Tem certeza que deseja aceitar a oferta?')
  const old = accept.getByRole('radio', { name: new RegExp(`^Nº ${approved.numbers[0]} · R\\$.1\\.000,00`) })
  await old.waitFor()
  assert.equal(await accept.getByRole('radio', { name: new RegExp(`^Nº ${approved.numbers[1]} .* principal`) }).isChecked(), true)
  assert.match(await flat(accept), /Valor da OS R\$ 1\.200,00/)
  await old.check()
  assert.match(await flat(accept), /O sistema está diferente desta cotação:.*Com quais dados o sistema fica\?.*Valor da OS R\$ 1\.000,00/)
  await look(accept, 'accept')
  await accept.getByRole('button', { name: 'Gerar OS com informações pendentes', exact: true }).click()
  await accept.getByText(`Escolha com quais dados o sistema fica: os da cotação nº ${approved.numbers[0]} ou os de hoje.`, { exact: true }).waitFor()
  await accept.getByRole('radio', { name: /^Usar os dados da cotação/ }).check()
  await accept.getByRole('button', { name: 'Gerar OS com informações pendentes', exact: true }).click()
  await accept.waitFor({ state: 'detached' })
  const order = ok(await fixture.adminRequest('/orders')).items.find((item) => item.offerId === approved.id)
  assert.deepEqual([order.proposal.document.quoteNumber, order.proposal.osValue, order.resources.materials.length], [approved.numbers[0], 1000, 1])

  // In Ver OS: the other one is chosen with the OS already open.
  await nav('Serviços em andamento')
  await page.locator('.admin-os-table tbody tr').filter({ hasText: 'MANCAL BIPARTIDO' }).getByRole('button', { name: 'Ver OS', exact: true }).click()
  await page.locator('.os-detail').waitFor()
  await page.getByRole('button', { name: 'Ver as cotações anteriores', exact: true }).click()
  const orderQuotes = dialog(`Cotações · ${order.code}`)
  await orderQuotes.getByRole('button', { name: `Usar a cotação nº ${approved.numbers[1]}`, exact: true }).click()
  const inOrder = dialog(`Usar a cotação nº ${approved.numbers[1]}?`)
  assert.match(await flat(inOrder), new RegExp(`muda só em Editar OS.*A ${order.code} passa a ter o número e o valor desta cotação\\. Materiais, etapas e horas: na OS não muda nada por aqui\\. Se precisar, use Editar OS\\.`))
  assert.equal(await inOrder.getByRole('radio').count(), 0)
  await look(inOrder, 'order')
  await inOrder.getByRole('button', { name: 'Usar esta cotação', exact: true }).click()
  await orderQuotes.getByText(/é a principal agora/).waitFor()
  await orderQuotes.getByRole('button', { name: 'Fechar', exact: true }).click()
  await page.locator('.os-order-summary').getByText(approved.numbers[1], { exact: false }).waitFor()

  // Orçamentos Nestlé: the first PDC saves and opens the acceptance; "Só salvar o PDC" leaves the offer as it is.
  const nestle = []
  for (const service of ['Guia de caixa', 'Stop de caixa']) {
    const item = ok(await fixture.adminRequest('/offers', 'POST', { ...offerDraft, cnpj: '60.409.075/0120-88', company: 'Nestlé de teste', labelNumber: '', quantity: 1, service })).item
    const planned = (minutes) => ({ kind: 'service', description: item.description, laborEntries: [], materials: [], stages: ['ct-nestle-fs-l11'], stageTimes: { 'ct-nestle-fs-l11': minutes }, stageResources: { 'ct-nestle-fs-l11': { type: 'machine', id: machine.id } } })
    ok(await fixture.adminRequest(`/offers/${item.id}/resources`, 'PUT', planned(120)))
    const { draft } = ok(await fixture.adminRequest(`/offers/${item.id}/proposal-draft?model=nestle&value=0`))
    ok(await fixture.adminRequest(`/offers/${item.id}/proposal-document`, 'POST', { model: 'nestle', document: draft, option: { key: 'A', deadline: offerDraft.deadline } }))
    // The second one lost its quote to a change made later.
    if (nestle.length) ok(await fixture.confirmedRequest(`/offers/${item.id}/resources`, 'PUT', planned(180)))
    nestle.push({ ...item, number: draft.number })
  }
  await nav('Orçamentos Nestlé')
  const sheetRow = (item) => page.locator('.nestle-table tbody tr').filter({ hasText: item.code })
  const typePdc = async (item, value, name = /^Informar PDC/) => { await sheetRow(item).getByRole('button', { name }).click(); await sheetRow(item).getByRole('textbox').fill(value); await page.keyboard.press('Enter') }
  await typePdc(nestle[0], '4500111')
  await accept.waitFor()
  assert.match(await flat(accept), /O PDC 4500111 já está salvo\./)
  assert.equal(await accept.getByLabel('Nº do pedido de compra', { exact: true }).inputValue(), '4500111')
  await look(accept, 'nestle-accept')
  await accept.getByRole('button', { name: 'Só salvar o PDC', exact: true }).click()
  await accept.waitFor({ state: 'detached' })
  let item = await stored(nestle[0].id)
  assert.deepEqual([item.purchaseOrderNumber, item.status, item.orderCode ?? null], ['4500111', 'proposed', null])
  // A correction only saves.
  await typePdc(nestle[0], '4500112', /^Alterar PDC/)
  await page.getByText('PDC salvo. No aceite da oferta ele já vem preenchido.', { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)

  // Without a valid quote: the warning, the old quote chosen and the acceptance, without leaving the sheet.
  await typePdc(nestle[1], '4500222')
  const warning = dialog('Esta oferta não tem cotação válida')
  await look(warning, 'nestle-no-quote')
  assert.deepEqual(await warning.locator('footer button').allInnerTexts(), ['Fechar', 'Abrir a oferta', 'Escolher uma cotação antiga'])
  await warning.getByRole('button', { name: 'Escolher uma cotação antiga', exact: true }).click()
  await dialog(`Cotações · ${nestle[1].code}`).getByRole('button', { name: `Usar a cotação nº ${nestle[1].number}`, exact: true }).click()
  const lost = dialog(`Usar a cotação nº ${nestle[1].number}?`)
  assert.match(await flat(lost), /Vale hoje Nenhuma cotação válida/)
  await lost.getByRole('radio', { name: /^Usar os dados da cotação/ }).check()
  await lost.getByRole('button', { name: 'Usar esta cotação', exact: true }).click()
  await accept.waitFor()
  await accept.getByRole('button', { name: 'Gerar OS com informações pendentes', exact: true }).click()
  await page.getByText(/^PDC salvo e OS-\d{4}-\d{4} gerada\.$/).waitFor()
  item = await stored(nestle[1].id)
  assert.equal(item.status, 'accepted')
  await sheetRow(nestle[1]).getByRole('button', { name: item.orderCode, exact: true }).waitFor()

  assert.deepEqual(errors, [])
  console.log('Main quote passed: an old quote chosen again, the yellow note with the two ways out, the same number kept, the acceptance asking which quote, Ver OS and the PDC of Orçamentos Nestlé.')
} finally {
  await browser.close()
  await fixture.close()
}
