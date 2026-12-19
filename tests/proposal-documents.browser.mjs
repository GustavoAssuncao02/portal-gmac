import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const navigate = (label) => page.locator('.sidebar').getByRole('button', { name: label, exact: true }).click()
// With a proposal already generated, "Gerar proposta em PDF" first asks whether to replace it.
async function generateAgain() {
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  await page.getByRole('dialog', { name: 'Já existe uma proposta gerada', exact: true }).getByRole('button', { name: 'Gerar nova proposta', exact: true }).click()
}

try {
  // A small official catalog, as the weekly job would leave it.
  const { syncFiscalCatalog, fiscalSources } = await import(new URL(`file:///${path.join(fixture.directory, 'fiscalCatalog.js').replace(/\\/g, '/')}`))
  const cnae = [...Array.from({ length: 1000 }, (_, index) => ({ id: String(1000000 + index), descricao: `ATIVIDADE ${index}`, classe: {} })), { id: '2539001', descricao: 'SERVIÇOS DE USINAGEM, TORNEARIA E SOLDA', classe: {} }, { id: '4120400', descricao: 'CONSTRUÇÃO DE EDIFÍCIOS', classe: {} }]
  const ncm = Array.from({ length: 5200 }, (_, index) => ({ codigo: `${7000 + Math.floor(index / 10)}.${String(index % 10).padStart(2, '0')}.00`, descricao: `- Obra ${index}` }))
  const nbs = ['NBS 2.0;DESCRIÇÃO', '1.2001;Serviços de manutenção e reparação de produtos metálicos, maquinários e equipamentos', '1.2001.50.00;Serviços de manutenção e reparação de maquinários e equipamentos de uso industrial', ...Array.from({ length: 520 }, (_, index) => `1.30${String(10 + Math.floor(index / 100))}.${String(index % 100).padStart(2, '0')}.00;Outro serviço ${index}`)].join('\r\n')
  const company = { razao_social: 'GMAC USINAGEM LTDA', estabelecimento: { nome_fantasia: 'GMAC USINAGEM', atividade_principal: { subclasse: '2512-8/00', descricao: 'Fabricação de esquadrias de metal' }, atividades_secundarias: [{ subclasse: '2539-0/01', descricao: 'Serviços de usinagem, torneiria e solda' }] } }
  await syncFiscalCatalog({ fetcher: async (url) => ({ status: 200, body: Buffer.from(url === fiscalSources.cnae ? JSON.stringify(cnae) : url === fiscalSources.ncm ? JSON.stringify(ncm) : url === fiscalSources.nbs ? nbs : JSON.stringify(company), url === fiscalSources.nbs ? 'latin1' : 'utf8') }) })

  const offer = (await fixture.adminRequest('/offers', 'POST', { ...offerDraft, company: 'Nestlé Brasil Ltda', service: 'Tampa graxadeira', description: 'Fabricação de 20 unidades, conforme amostra', quantity: 20, labelNumber: '' })).data.item
  // The labor comes from the stages: 25 h of Torno CMC on the Torno CNC 01 and 2 h of Montagem mecânica by Ajustagem.
  await fixture.adminRequest('/machines/import', 'POST', { items: [{ id: 'm-cnc', name: 'Torno CNC 01', type: 'Torno', sector: 'Usinagem', hourlyRate: 120 }] })
  const adjusting = (await fixture.adminRequest('/labor-services', 'POST', { name: 'Ajustagem', sector: 'Montagem', hourlyRate: 50 })).data.item
  await fixture.adminRequest(`/offers/${offer.id}/resources`, 'PUT', {
    materials: [{ id: 'm1', name: 'Aço SAE 1020', detail: 'redondo', quantity: 4, unitPrice: 10 }],
    stages: ['cnc-turning', 'mechanical-assembly'],
    stageTimes: { 'cnc-turning': 25 * 60, 'mechanical-assembly': 2 * 60 },
    stageResources: { 'cnc-turning': { type: 'machine', id: 'm-cnc' }, 'mechanical-assembly': { type: 'labor-service', id: adjusting.id } },
  })

  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  await navigate('Ofertas e serviços')
  await page.locator('.offer-review-button, .offer-creating-badge').first().click()
  await page.getByRole('button', { name: 'Fazer proposta', exact: true }).click()
  await page.getByRole('heading', { name: 'Fazer proposta', exact: true }).waitFor()

  // Model choice.
  await page.getByRole('button', { name: 'Gerar proposta em PDF', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Escolha o modelo da proposta', exact: true })
  for (const name of ['Modelo A', 'Modelo B', 'Nestlé (FS-3055)', 'Etiqueta']) await modal.getByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) }).waitFor()
  await page.screenshot({ path: 'test-results/proposal-models.png' })

  // Etiqueta: system hours and materials already on the right lines; the unmatched record is assigned by the user.
  await modal.getByRole('button', { name: /^Etiqueta/ }).click()
  const etiqueta = page.getByRole('dialog', { name: 'Proposta · Etiqueta', exact: true })
  assert.equal(await etiqueta.getByLabel('Horas de Serv Usinagem em Torno CNC', { exact: true }).inputValue(), '25')
  assert.equal(await etiqueta.getByLabel('Quantidade de Barra Metalica Aco Sae1020 1M', { exact: true }).inputValue(), '4')
  // An offer with a label number is an etiqueta (its quote is made after the OS, server/labelQuotes.js), so this commercial
  // proposal has none and the number is typed here.
  await etiqueta.getByLabel('Etiqueta', { exact: true }).fill('5319')
  await etiqueta.getByLabel('Linha da planilha para Ajustagem', { exact: true }).selectOption({ label: '11. Serv Mecânica' })
  assert.equal(await etiqueta.getByLabel('Horas de Serv Mecânica', { exact: true }).inputValue(), '2')
  await etiqueta.getByLabel('Requisitante', { exact: true }).fill('Joaci')
  await etiqueta.getByLabel('Situação de Serv Mecânica', { exact: true }).selectOption('night')
  assert.match(await etiqueta.locator('.proposal-doc-totals').innerText(), /Total do contrato\s*R\$\s5\.585,88/)
  await page.screenshot({ path: 'test-results/proposal-etiqueta-form.png' })
  const download = page.waitForEvent('download')
  await etiqueta.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  assert.equal((await download).suggestedFilename(), 'Etiqueta-5319.pdf')
  await etiqueta.waitFor({ state: 'hidden' })
  let saved = (await fixture.adminRequest('/offers', 'GET', undefined, fixture.admin)).data.items.find((item) => item.id === offer.id).proposal
  assert.deepEqual([saved.layout, saved.document.total, saved.document.requester], ['etiqueta', 5585.88, 'JOACI'])
  await page.getByRole('button', { name: /Baixar PDF da proposta · Etiqueta 5319/ }).waitFor()

  // Model A: fiscal codes picked from the official catalog and highlighted.
  await generateAgain()
  await page.getByRole('button', { name: /^Modelo A/ }).click()
  const letter = page.getByRole('dialog', { name: 'Proposta · Modelo A', exact: true })
  assert.equal(await letter.getByLabel('Nº da cotação', { exact: true }).inputValue(), '13483')
  await letter.locator('.fiscal-picker-value').filter({ hasText: '2539-0/01' }).waitFor()
  // Of NBS and NCM, one is enough (both are allowed): the rule is marked while neither is filled, and only NBS is used here.
  await letter.locator('.proposal-fiscal-rule--missing').getByText('ao menos um').waitFor()
  await letter.getByRole('combobox', { name: 'NBS (serviço)' }).fill('manutenção industrial')
  await letter.getByRole('option', { name: /1\.2001\.50\.00/ }).click()
  assert.equal(await letter.locator('.proposal-fiscal-rule--missing').count(), 0, 'NBS alone satisfies the rule')
  await letter.getByRole('combobox', { name: 'CNAE (código de atividade)' }).fill('construção de edifícios')
  await letter.getByRole('option', { name: /4120-4\/00/ }).getByText('Fora do CNPJ').waitFor()
  await letter.getByRole('option', { name: /4120-4\/00/ }).click()
  await letter.getByText('Não registrado no CNPJ da emissora').waitFor()
  await letter.getByRole('combobox', { name: 'CNAE (código de atividade)' }).fill('usinagem')
  await letter.getByRole('option', { name: /2539-0\/01/ }).click()
  await letter.getByLabel('Solicitante', { exact: true }).fill('Karoline')
  await letter.getByLabel('Valor unitário do item 1', { exact: true }).fill('258,50')
  // The payment term is a number of days (1.0.36).
  await letter.getByLabel(/^Pagamento \(dias\)/).fill('45')
  assert.deepEqual([await letter.getByLabel('Técnico responsável', { exact: true }).inputValue(), await letter.getByLabel('Registro (CREA)', { exact: true }).inputValue(), await letter.getByLabel('Contato', { exact: true }).inputValue()], ['José Jossenilson F. Gomes', 'CREA – 53865', '(75) 3616-6626'])
  await letter.getByLabel('Técnico responsável', { exact: true }).fill('Maria Souza')
  assert.match(await letter.locator('.proposal-doc-total').innerText(), /R\$\s5\.170,00/)
  await page.screenshot({ path: 'test-results/proposal-model-a-form.png', fullPage: false })
  const letterDownload = page.waitForEvent('download')
  await letter.getByRole('button', { name: 'Gerar PDF', exact: true }).click()
  const letterFile = await letterDownload
  assert.equal(letterFile.suggestedFilename(), 'Proposta-13483.pdf')
  const pdfText = (await readFile(await letterFile.path())).toString('latin1')
  assert.ok(pdfText.startsWith('%PDF'))
  saved = (await fixture.adminRequest('/offers', 'GET', undefined, fixture.admin)).data.items.find((item) => item.id === offer.id).proposal
  assert.deepEqual([saved.document.fiscal.cnae[0].code, saved.document.fiscal.nbs[0].code, saved.document.fiscal.ncm.length, saved.osValue, saved.document.technician.name], ['2539-0/01', '1.2001.50.00', 0, 5170, 'Maria Souza'])

  // Settings: price lists, companies and the catalog status.
  await generateAgain()
  await page.getByRole('button', { name: 'Empresas, tabelas de preço e catálogo fiscal', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Modelos de proposta', exact: true })
  await settings.getByRole('tab', { name: 'Catálogo fiscal', exact: true }).click()
  await settings.locator('.proposal-catalog-facts').waitFor()
  assert.equal(await settings.getByText('todo domingo à meia-noite').count(), 0)
  assert.match(await settings.locator('.proposal-catalog-facts').innerText(), /CNAE\s*1\.002/)
  await settings.getByRole('tab', { name: 'Tabela Etiqueta', exact: true }).click()
  await settings.getByLabel('Hora normal da linha 6', { exact: true }).fill('75,20')
  await page.screenshot({ path: 'test-results/proposal-settings.png' })
  await settings.getByRole('button', { name: 'Salvar configurações', exact: true }).click()
  await settings.getByText('Configurações salvas.').waitFor()
  assert.equal((await fixture.adminRequest('/proposal-settings')).data.settings.tables.etiqueta.labor[5].normal, 75.2)
  await settings.getByRole('button', { name: 'Fechar', exact: true }).click()
  await page.getByRole('dialog', { name: 'Escolha o modelo da proposta', exact: true }).getByRole('button', { name: 'Cancelar', exact: true }).click()

  // Nestlé FS-3055: issued by GMAC Metalúrgica, with the next number of the Nestlé sequence (2022951 was the last one).
  await generateAgain()
  await page.getByRole('button', { name: /^Nestlé/ }).click()
  const nestle = page.getByRole('dialog', { name: 'Proposta · Nestlé (FS-3055)', exact: true })
  assert.equal(await nestle.getByLabel('Nº da solicitação', { exact: true }).inputValue(), '2022952')
  assert.equal(await nestle.getByLabel('Empresa emissora', { exact: true }).locator('option:checked').innerText(), 'GMAC Metalúrgica · 09.608.093/0001-06')
  assert.equal(await nestle.getByLabel('Quantidade de Barra Metalica Aco Sae1020 1M', { exact: true }).inputValue(), '4')
  await page.screenshot({ path: 'test-results/proposal-nestle-form.png' })

  // Phone: the form stays usable without horizontal scroll.
  await page.setViewportSize({ width: 390, height: 844 })
  await nestle.getByLabel('Nº da solicitação', { exact: true }).waitFor()
  assert.ok(await nestle.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1), 'No horizontal overflow on the phone')
  await page.screenshot({ path: 'test-results/proposal-nestle-mobile.png' })
  await nestle.getByRole('button', { name: 'Fechar janela', exact: true }).click()
  await nestle.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('Proposal models: model chooser, etiqueta from system usage with learned assignment, model A with official CNAE/NBS, settings with catalog status, Nestlé sheet defaults and phone layout passed.')
} catch (error) { await page.screenshot({ path: 'test-results/proposal-documents-failure.png', fullPage: true }); throw error } finally { await browser.close(); await fixture.close() }
