import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createWorkflowFixture } from './workflowFixture.js'
import { openSidebarItem } from './sidebarNavigation.js'

// Anexos por item (2026-12-29) in the browser: "Inserir oferta" takes files for each item and for the whole offer; in the
// details each item shows its own, with the ones of the offer beside them; a file is added, moved to its item and taken out
// there, "Adicionar item" takes files too, and "Ver oferta" says the item of each file and records every step. Accepted, a file
// added in Ver OS or Editar OS stays only in that OS, and one added in "Ver oferta" goes to all of them.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const fixture = await createWorkflowFixture({ accountsEnv: env })
fixture.finishCreatedOffers = false
const browser = await chromium.launch()
await mkdir('test-results', { recursive: true })
const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })
const plain = (text) => text.replace(/\s+/g, ' ').trim()

async function run(viewport) {
  const page = await browser.newPage({ viewport }), size = viewport.width
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => dialog.accept())
  await page.goto(fixture.url)
  await page.getByLabel('CPF', { exact: true }).fill(env.DEMO_ADMIN_CPF)
  await page.getByLabel('Senha', { exact: true }).fill(env.DEMO_ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.locator('.admin-home-main').waitFor()
  if (size < 760) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click()
  await page.locator('.sidebar').getByRole('button', { name: 'Ofertas e serviços', exact: true }).click()

  // --- Inserir oferta: files of item 1, of item 2 and of the whole offer.
  await page.getByRole('button', { name: 'Inserir oferta', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Inserir oferta' }), title = `Peças diversas ${size}`
  await form.getByLabel('CNPJ/CPF *', { exact: true }).fill('12345678000190')
  await form.getByLabel('Empresa *', { exact: true }).fill('Cliente teste')
  await form.getByLabel('Título da oferta *', { exact: true }).fill(title)
  await form.getByLabel('Descrição da oferta *', { exact: true }).fill('Teste dos anexos por item')
  await form.getByLabel('Peça/Serviço *', { exact: true }).fill('Eixo de tração')
  await form.getByLabel('Quantidade *', { exact: true }).fill('2')
  await form.getByRole('button', { name: /Adicionar outro item/ }).click()
  await form.getByLabel('Peça/Serviço do item 2', { exact: true }).fill('Haste do cilindro')
  await form.getByLabel('Quantidade do item 2', { exact: true }).fill('1')
  await form.getByLabel('Anexos do item 1', { exact: true }).setInputFiles([file('eixo.pdf'), file('errado.pdf')])
  await form.getByLabel('Anexos do item 2', { exact: true }).setInputFiles(file('haste.pdf'))
  await form.locator('.offer-attachment-field input[type="file"]').setInputFiles([file('pedido.pdf'), file('mola.pdf')])
  await form.getByRole('button', { name: 'Tirar o anexo errado.pdf', exact: true }).click()
  assert.deepEqual(await form.getByRole('list', { name: 'Arquivos do item 1' }).getByRole('listitem').allInnerTexts(), ['eixo.pdf'])
  await form.getByLabel('Anexos do item 2', { exact: true }).scrollIntoViewIfNeeded()
  assert.ok(await form.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1), 'no horizontal overflow in the form')
  await page.screenshot({ path: `test-results/offer-item-attachments-form-${size}.png` })
  await form.getByRole('button', { name: 'Adicionar solicitação', exact: true }).click()
  await form.waitFor({ state: 'detached' })

  // --- Details: the item 1 with its file, and the ones of the offer.
  const group = (name) => page.getByRole('group', { name, exact: true })
  const files = async (name) => (await group(name).locator('.offer-files-list .download-link').allInnerTexts()).map(plain)
  const until = async (name, wanted) => { for (let turn = 0; turn < 100 && JSON.stringify(await files(name)) !== JSON.stringify(wanted); turn++) await page.waitForTimeout(100); assert.deepEqual(await files(name), wanted, name) }
  await until('Anexos do item 1', ['eixo.pdf'])
  await until('Anexos da oferta', ['pedido.pdf', 'mola.pdf'])
  await page.locator('.offer-item-tab-main').nth(1).click()
  await until('Anexos do item 2', ['haste.pdf'])
  await until('Anexos da oferta', ['pedido.pdf', 'mola.pdf'])

  // Added to the item, moved from the offer to the item, taken out.
  await group('Anexos do item 2').locator('input[type="file"]').setInputFiles([file('haste-detalhe.pdf'), file('foto.pdf')])
  await until('Anexos do item 2', ['haste.pdf', 'haste-detalhe.pdf', 'foto.pdf'])
  await page.getByLabel('Item do anexo mola.pdf', { exact: true }).selectOption({ label: 'Item 1 · EIXO DE TRAÇÃO' })
  await until('Anexos da oferta', ['pedido.pdf'])
  await page.getByRole('button', { name: 'Remover o anexo foto.pdf', exact: true }).click()
  await until('Anexos do item 2', ['haste.pdf', 'haste-detalhe.pdf'])
  assert.deepEqual((await page.locator('.offer-item-tab-files').allInnerTexts()).map((text) => plain(text)), ['2 anexos', '2 anexos'])
  await group('Anexos do item 2').scrollIntoViewIfNeeded()
  assert.ok(await page.locator('.offer-information-card').evaluate((card) => card.scrollWidth <= card.clientWidth + 1), 'no horizontal overflow in the card')
  await page.screenshot({ path: `test-results/offer-item-attachments-details-${size}.png` })
  await page.locator('.offer-items-strip').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/offer-item-attachments-strip-${size}.png` })

  // "Adicionar item" with its file; removing the item says which files go with it.
  await page.locator('.offer-items-add-card').click()
  const adding = page.getByRole('dialog', { name: /Adicionar item/ })
  await adding.getByLabel('Peça/Serviço do novo item', { exact: true }).fill('Barra usinada')
  await adding.getByLabel('Quantidade *', { exact: true }).fill('3')
  await adding.getByLabel('Anexos do novo item', { exact: true }).setInputFiles(file('barra.pdf'))
  // "Sem quantidade definida": a small box beside its text, not a field of the width of the window.
  const pending = adding.locator('.offer-quantity-pending')
  const [box, text] = await pending.evaluate((label) => { const range = document.createRange(); range.selectNodeContents(label.lastChild); return [label.querySelector('input').getBoundingClientRect(), range.getBoundingClientRect()].map(({ left, right, top, bottom }) => ({ left, right, top, bottom })) })
  assert.ok(box.right - box.left <= 24 && box.bottom - box.top <= 24, `size of the box: ${JSON.stringify(box)}`)
  assert.ok(text.left >= box.right && text.left - box.right <= 16 && Math.abs((text.top + text.bottom) / 2 - (box.top + box.bottom) / 2) <= 4, `box and text side by side: ${JSON.stringify([box, text])}`)
  await page.screenshot({ path: `test-results/offer-item-attachments-add-${size}.png` })
  await adding.getByRole('button', { name: 'Adicionar item', exact: true }).click()
  await adding.waitFor({ state: 'detached' })
  await until('Anexos do item 3', ['barra.pdf'])
  await page.getByRole('button', { name: 'Remover o item 3', exact: true }).click()
  const removing = page.getByRole('dialog', { name: 'Remover o item 3?' })
  await removing.getByText('O anexo deste item também é excluído: barra.pdf.', { exact: true }).waitFor()
  await removing.getByRole('button', { name: 'Sim, remover', exact: true }).click()
  await removing.waitFor({ state: 'detached' })
  await until('Anexos do item 1', ['eixo.pdf', 'mola.pdf'])

  // --- Histórico da oferta: each file with its item, and what was done.
  await page.getByRole('button', { name: 'Histórico da oferta', exact: true }).click()
  await page.locator('.offer-history ol').waitFor()
  assert.deepEqual((await page.locator('.offer-overview .os-attachments li').allInnerTexts()).map(plain), ['eixo.pdf Item 1 · EIXO DE TRAÇÃO', 'haste.pdf Item 2 · HASTE DO CILINDRO', 'pedido.pdf Todos os itens', 'mola.pdf Item 1 · EIXO DE TRAÇÃO', 'haste-detalhe.pdf Item 2 · HASTE DO CILINDRO'])
  for (const more of await page.getByRole('button', { name: /^Mostrar mais/ }).all()) await more.click()
  const history = plain(await page.locator('.offer-history ol').innerText())
  for (const text of ['Item 1 (EIXO DE TRAÇÃO) Anexo incluído: eixo.pdf', 'Anexo removido: foto.pdf', 'Anexo removido: barra.pdf']) assert.ok(history.includes(text), `${text}\n${history}`)
  await page.screenshot({ path: `test-results/offer-item-attachments-overview-${size}.png`, fullPage: true })
  assert.equal(await page.getByLabel('Arquivo da oferta', { exact: true }).count(), 0, 'before the acceptance the files are changed in the details')

  // --- Accepted: each item with its OS. Ver OS and Editar OS add only to that OS; Ver oferta adds to all of them.
  const { documentProposal, withItemShares } = await fixture.serverModule('proposalDocuments.js')
  const offerId = await fixture.mutateStore((data) => {
    const offer = data.offers.find((entry) => entry.title?.toUpperCase() === title.toUpperCase())
    const plan = () => ({ materials: [], laborEntries: [], stages: ['turning'], stageTimes: { turning: 60 }, kind: 'service' })
    offer.deadline = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10) // no quote is generated without it
    offer.resources = plan(); offer.extraItems.forEach((item) => { item.resources = plan() })
    offer.proposal = withItemShares(offer, documentProposal({ item: offer, option: { key: 'A', margin: 0, discount: 0, deadline: offer.deadline }, document: { model: 'model-a', total: 1000 }, model: 'model-a', stages: ['turning'] }))
    offer.status = 'proposed'; delete offer.creating
    return offer.id
  })
  const accepted = await fixture.adminRequest(`/offers/${offerId}/accept`, 'POST', {})
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const codes = (await fixture.adminRequest('/operations/orders')).data.items.filter((order) => order.offerId === offerId).sort((a, b) => a.offerItem.index - b.offerItem.index).map((order) => order.code)
  assert.equal(codes.length, 2)
  const listed = async (rows, wanted, name) => { const read = async () => (await rows.allInnerTexts()).map((entry) => plain(entry.replace('×', ''))).sort(); for (let turn = 0; turn < 100 && JSON.stringify(await read()) !== JSON.stringify([...wanted].sort()); turn++) await page.waitForTimeout(100); assert.deepEqual(await read(), [...wanted].sort(), name) }
  const orderFiles = page.locator('.os-order-attachments li')
  const openOffer = async () => { if (size < 760) await page.getByRole('button', { name: 'Abrir menu de navegação', exact: true }).click(); await openSidebarItem(page, 'Ofertas e serviços'); await page.locator('.offers-table-row:not(.offers-table-header)').filter({ hasText: title.toUpperCase() }).getByRole('button', { name: 'Ver oferta', exact: true }).click(); await page.locator('.offer-overview').waitFor() }

  await openOffer()
  await page.getByRole('button', { name: `Ver ${codes[0]}`, exact: true }).click()
  await listed(orderFiles, ['pedido.pdf Todos os itens', 'eixo.pdf Item 1', 'mola.pdf Item 1'], 'OS of item 1')
  await page.getByLabel('Arquivo da OS', { exact: true }).setInputFiles(file('so-eixo.pdf'))
  await listed(orderFiles, ['pedido.pdf Todos os itens', 'eixo.pdf Item 1', 'mola.pdf Item 1', 'so-eixo.pdf Item 1'], 'added in Ver OS')
  await page.locator('.os-order-attachments').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/offer-item-attachments-order-${size}.png` })
  await page.getByRole('button', { name: 'Editar OS', exact: true }).click()
  const editing = page.getByRole('dialog', { name: /Editar/ })
  await editing.getByRole('tab', { name: 'Proposta e anexos', exact: true }).click()
  await editing.getByLabel('Adicionar anexos', { exact: true }).setInputFiles(file('edicao-eixo.pdf'))
  await editing.getByRole('button', { name: /Salvar alt/ }).click()
  await editing.waitFor({ state: 'detached' })
  await listed(orderFiles, ['pedido.pdf Todos os itens', 'eixo.pdf Item 1', 'mola.pdf Item 1', 'so-eixo.pdf Item 1', 'edicao-eixo.pdf Item 1'], 'added in Editar OS')

  await openOffer()
  await page.getByLabel('Arquivo da oferta', { exact: true }).setInputFiles([file('para-todas.pdf'), file('norma.pdf')])
  await page.locator('.offer-overview .os-attachments li').filter({ hasText: 'norma.pdf' }).getByText('Todos os itens', { exact: true }).waitFor()
  await page.locator('.offer-history ol li').first().filter({ hasText: 'para-todas.pdf' }).filter({ hasText: 'norma.pdf' }).waitFor()
  await page.locator('.offer-overview .os-attachments').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/offer-item-attachments-accepted-${size}.png` })
  await page.getByRole('button', { name: `Ver ${codes[1]}`, exact: true }).click()
  await listed(orderFiles, ['pedido.pdf Todos os itens', 'haste.pdf Item 2', 'haste-detalhe.pdf Item 2', 'para-todas.pdf Todos os itens', 'norma.pdf Todos os itens'], 'OS of item 2: nothing of what was added in the other OS')
  assert.deepEqual(errors, [])
  await page.close()
}
try {
  await Promise.all([run({ width: 1440, height: 900 }), run({ width: 393, height: 852 })])
  console.log('Offer item attachments: files by item in the form, in the details (add, move, remove), in Adicionar item, in Ver oferta and in the history (desktop and phone) passed.')
} finally { await browser.close(); await fixture.close() }
