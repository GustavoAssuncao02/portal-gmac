import assert from 'node:assert/strict'
import test from 'node:test'
import { createTestDatabase, createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { todayBahia, shiftMonth } from '../server/payableRules.js'
import { defaultStageLayout, productionStages } from '../server/serviceStages.js'
import { operationVersion } from '../server/orderEditing.js'

// Editar OS as the screen sends it (same as order-editing.test.js).
function draftFor(order) {
  const stages = order.operation.stages.map((stage) => productionStages.find(([, name]) => name === stage.name)?.[0] || stage.name)
  return { order: { ...structuredClone(order), attachmentIds: (order.attachments || []).map((item) => item.id), resources: { ...order.resources, stages, stageLayout: order.resources?.stageLayout || defaultStageLayout(), kind: 'service', manufacturedFrom: null, tempering: null, paintColor: '', serviceDescription: '', strictProcess: true }, proposal: { materials: 0, labor: 0, discount: 0, margin: 0, ...order.proposal } }, expectedUpdatedAt: order.updatedAt || order.createdAt, expectedOperation: operationVersion(order.operation), stageCounts: Object.fromEntries(stages.map((code, index) => [code, order.operation.stageCounts[order.operation.stages[index].key] || 0])) }
}

const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola Marilia' }

async function signedIn(fixture) {
  const token = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  return (route, method = 'GET', body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
}

test('an etiqueta opens its OS without proposal and is quoted at the end with the hours and material really used', async (t) => {
  const stock = await createTestDatabase('gmac_test_label')
  const fixture = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
  t.after(async () => { await fixture.close(); await stock.drop() })
  const request = await signedIn(fixture)
  const balance = async (id) => Number((await request('/inventory')).data.items.find((item) => item.id === id).quantity)

  const steel = (await request('/inventory', 'POST', { name: 'Aço SAE 1045', unit: 'kg', quantity: 10, unitPrice: 20 })).data
  const offer = (await request('/offers', 'POST', { ...offerDraft, labelNumber: '4521', quantity: 1 })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20, inventoryId: steel.id, stockAvailable: 10, stockStatus: 'available', purchaseQuantity: 0 }], laborEntries: [], kind: 'service', stages: ['turning'] })

  // In analysis (the fixture finishes the creation) it opens without any proposal.
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  const accepted = await request(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const order = accepted.data.item
  assert.equal(order.labelQuote.pending, true)
  assert.equal(order.proposal.osValue, 0)
  assert.deepEqual(order.labelQuote.estimate.materials, { aco: 3 })
  assert.equal(await balance(steel.id), 10, 'nothing leaves the stock by itself, as in any OS')
  const listed = (await request('/offers')).data.items.find((item) => item.id === offer.id)
  assert.deepEqual([listed.status, listed.proposal, listed.labelQuote], ['accepted', null, { pending: true }])

  // Nothing changes before the operators finish every piece.
  assert.equal((await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 2 }] })).status, 409)
  const operation = (await request('/operations/orders')).data.items.find((item) => item.code === order.code).operation
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T12:00:00Z', stageTimeMs: { [operation.stages[0].key]: 90 * 60000 } } })

  // Waiting for the quote: neither the receivable nor the conclusion.
  const dueDate = shiftMonth(todayBahia(), 1)
  assert.equal((await request('/receivables', 'POST', { orderCode: order.code, value: '1000', dueDate })).data.message, 'Gere o orçamento da etiqueta antes de concluir a OS.')
  assert.equal((await request(`/operations/orders/${order.code}/acknowledge-completion`, 'POST')).status, 409)
  assert.equal((await request(`/receivables/order/${order.code}`)).data.order.labelQuotePending, true)
  const view = (await request(`/orders/${order.code}/label-quote`)).data
  assert.equal(view.completed, true)
  assert.deepEqual(view.hours.map((row) => [row.code, row.estimatedHours, row.realHours]), [['turning', 1, 1.5]])
  assert.deepEqual(view.materials.map((row) => [row.name, row.estimated, row.quantity, row.fromStock]), [['Aço SAE 1045', 3, 3, 0]])

  // An etiqueta opened until 2026-12-18 had its estimate taken from the stock: the part not used goes back to it.
  const line = () => fixture.mutateStore((store) => store.orders.find((item) => item.code === order.code).resources.materials[0])
  const opened = structuredClone(await line())
  await request(`/inventory/${steel.id}/movements`, 'POST', { type: 'exit', quantityKg: 3, orderCode: order.code })
  await fixture.mutateStore((store) => { const material = store.orders.find((item) => item.code === order.code).resources.materials[0]; delete material.pricedQuantity; delete material.pricedCost; Object.assign(material, { inventoryConsumedQuantity: 3, inventoryConsumedCost: 60 }) })
  const less = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 2 }] })).data
  assert.deepEqual([less.changed, less.materials[0].quantity, less.materials[0].fromStock], [true, 2, 2])
  assert.equal(await balance(steel.id), 8)
  assert.equal((await line()).inventoryConsumedCost, 40)
  const history = (await request(`/inventory/${steel.id}/history`)).data.history
  assert.ok(history.some((row) => row.destination === 'Devolução da OS'), JSON.stringify(history))
  // More than that takes nothing from the stock, which covers it.
  const grown = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 5 }] })).data
  assert.deepEqual([grown.materials[0].quantity, grown.materials[0].fromStock, grown.materials[0].pending], [5, 2, 0])
  assert.equal(await balance(steel.id), 8)

  // The OS of today: less returns nothing (nothing had left), more is covered as far as the stock goes.
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).resources.materials[0] = opened })
  const fewer = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 2 }] })).data
  assert.deepEqual([fewer.materials[0].quantity, fewer.materials[0].fromStock, fewer.materials[0].pending], [2, 0, 0])
  const beyond = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 11 }] })).data
  assert.deepEqual([beyond.materials[0].quantity, beyond.materials[0].pending], [11, 3], 'the stock has 8')
  const more = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 5 }] })).data
  assert.deepEqual([more.materials[0].quantity, more.materials[0].fromStock, more.materials[0].pending], [5, 0, 0])
  assert.equal(await balance(steel.id), 8)
  assert.equal((await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: -1 }] })).status, 400)

  // The quote form brings the real hours and the material used.
  const { draft } = (await request(`/orders/${order.code}/label-quote-draft?model=etiqueta`)).data
  assert.deepEqual(draft.usage.map((item) => [item.kind, item.quantity, item.source]), [['labor', 1.5, 'Horas cobradas da OS'], ['material', 5, 'Consumido na OS']])
  assert.equal(draft.labelNumber, '4521')
  const document = { ...draft, labor: draft.labor.map((row, index) => index === 0 ? { ...row, quantity: 1.5 } : row) }
  const generated = await request(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'etiqueta', document })
  assert.equal(generated.status, 200, JSON.stringify(generated.data))
  assert.equal(generated.data.quote.pending, false)
  assert.ok(generated.data.quote.total > 0)
  const total = generated.data.quote.total
  assert.equal((await request(`/receivables/order/${order.code}`)).data.order.valueCents, Math.round(total * 100))

  // The e-mail opens with the measurement template, filled with the label.
  const email = (await request(`/offers/${offer.id}/proposal-email`)).data.draft
  assert.equal(email.templateId, 'label')
  assert.equal(email.subject, 'MEDIÇÃO ETIQUETA Nº 4521')
  assert.match(email.message, /^Prezados,[\s\S]*Etiqueta Nº: 4521/)
  assert.match(email.signature, /Lola Marilia/)

  // Changing the material afterwards discards the quote; it is generated again.
  const changed = (await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 4 }] })).data
  assert.deepEqual([changed.discarded, changed.quote.pending], [true, true])
  assert.equal((await request(`/operations/orders/${order.code}/acknowledge-completion`, 'POST')).status, 409)
  const again = await request(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'etiqueta', document: { ...document, materials: document.materials } })
  assert.equal(again.status, 200, JSON.stringify(again.data))
  assert.equal(again.data.quote.versions.length, 2)
  // The quote discarded stays in the history of the OS, each one with its PDF (server/quoteHistory.js).
  const quotes = (await request(`/offers/${offer.id}/quotes`)).data.items
  assert.deepEqual(quotes.map((item) => [item.number, item.current, Boolean(item.file)]), [['4521', true, true], ['4521', false, true]])

  // With the quote the OS is concluded and receives as any other; the etiqueta stays out of the proposal margins.
  assert.equal((await request('/receivables', 'POST', { orderCode: order.code, value: String(again.data.quote.total), dueDate })).status, 201)
  assert.equal((await request(`/operations/orders/${order.code}/acknowledge-completion`, 'POST')).status, 200)
  assert.equal((await request(`/orders/${order.code}/label-quote/materials`, 'PUT', { materials: [{ id: 'aco', quantity: 1 }] })).status, 409)
  assert.equal((await request('/proposal-margins')).data.items.find((item) => item.key === 'A').won, 0)
})

test('an offer with a proposal keeps the normal flow, and the etiqueta of an OS cannot be left blank', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const request = await signedIn(fixture)
  const offer = (await request('/offers', 'POST', { ...offerDraft, labelNumber: '77' })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 500 } })
  const order = (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  assert.equal(order.labelQuote, undefined)
  assert.equal((await request(`/orders/${order.code}/label-quote`)).status, 404)

  // Undoing the acceptance of an etiqueta takes it back to analysis, where it can open again.
  const label = (await request('/offers', 'POST', { ...offerDraft, labelNumber: '78' })).data.item
  await request(`/offers/${label.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${label.id}/finish`, 'POST', {})
  const opened = (await request(`/offers/${label.id}/accept`, 'POST')).data.item
  const draft = draftFor((await request('/operations/orders')).data.items.find((item) => item.code === opened.code))
  draft.order.labelNumber = ' '
  const blank = await request(`/operations/orders/${opened.code}`, 'PUT', draft)
  assert.equal(blank.status, 400, JSON.stringify(blank.data))
  assert.match(blank.data.message, /número da etiqueta/)
  assert.equal((await request(`/offers/${label.id}/unaccept`, 'POST', {})).status, 200)
  const back = (await request('/offers')).data.items.find((item) => item.id === label.id)
  assert.deepEqual([back.status, back.labelQuote, back.orderCode], ['review', undefined, null])
})

test('"Tratar como OS de etiqueta": an offer without a label number follows the etiqueta flow (2026-12-05)', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const request = await signedIn(fixture)
  // The box only counts without a number; a number already makes it an etiqueta.
  const offer = (await request('/offers', 'POST', { ...offerDraft, labelNumber: '', labelWithoutNumber: true })).data.item
  assert.deepEqual([offer.labelNumber, offer.labelWithoutNumber], ['', true])
  assert.equal((await request('/offers', 'POST', { ...offerDraft, labelNumber: '55', labelWithoutNumber: true })).data.item.labelWithoutNumber, undefined)
  assert.equal((await request('/offers', 'POST', { ...offerDraft, labelNumber: '' })).data.item.labelWithoutNumber, undefined)
  // The Belgo sheet of the etiqueta, as with a number.
  assert.equal((await request('/offers', 'POST', { ...offerDraft, cnpj: '61.074.506/0001-30', labelNumber: '', labelWithoutNumber: true })).data.item.contract, 'etiqueta')

  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  const accepted = await request(`/offers/${offer.id}/accept`, 'POST')
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data))
  const order = accepted.data.item
  assert.deepEqual([order.labelQuote.pending, order.labelWithoutNumber, order.labelNumber], [true, true, ''])
  const created = await fixture.mutateStore((store) => store.orders.find((item) => item.code === order.code).auditEvents.find((event) => event.type === 'order_created').details)
  assert.match(created, /^OS de etiqueta sem número aberta sem proposta/)

  // Editar OS keeps the number blank.
  const draft = draftFor((await request('/operations/orders')).data.items.find((item) => item.code === order.code))
  const saved = await request(`/operations/orders/${order.code}`, 'PUT', draft)
  assert.equal(saved.status, 200, JSON.stringify(saved.data))

  // The quote at the end, without a number.
  const operation = (await request('/operations/orders')).data.items.find((item) => item.code === order.code).operation
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T12:00:00Z', stageTimeMs: { [operation.stages[0].key]: 60 * 60000 } } })
  assert.equal((await request(`/orders/${order.code}/label-quote`)).data.order.labelWithoutNumber, true)
  const quote = (await request(`/orders/${order.code}/label-quote-draft?model=etiqueta`)).data.draft
  assert.equal(quote.labelNumber, '')
  const generated = await request(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'etiqueta', document: { ...quote, labor: quote.labor.map((row, index) => index === 0 ? { ...row, quantity: 1 } : row) } })
  assert.equal(generated.status, 200, JSON.stringify(generated.data))
  assert.equal(generated.data.quote.pending, false)
  const pdf = await fetch(`${fixture.url}/api/offers/${offer.id}/proposal.pdf`, { headers: { Authorization: `Bearer ${(await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` } })
  assert.equal(pdf.status, 200)
  assert.match(pdf.headers.get('content-disposition') || '', new RegExp(`Etiqueta-${order.code}`))
  // Without a number, the e-mail opens as a normal proposal (2026-12-15); the measurement stays among the templates.
  const email = (await request(`/offers/${offer.id}/proposal-email`)).data.draft
  assert.equal(email.templateId, 'proposal')
  assert.ok(email.templates.some((template) => template.id === 'label'))
})

test('e-mail templates: the two of the portal, others created by anyone of the portal, and the role in the signature', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const request = await signedIn(fixture)
  const list = async () => (await request('/email-templates')).data.items

  assert.deepEqual((await list()).map((item) => [item.id, item.name, item.builtin]), [['proposal', 'Proposta comercial', true], ['label', 'Medição de etiqueta', true]])
  const created = await request('/email-templates', 'POST', { name: 'Medição Belgo FAI', subject: 'MEDIÇÃO ETIQUETA Nº {etiqueta}', message: 'Prezados,\n\nEtiqueta {etiqueta}.', to: 'compras@belgo.com.br', cc: ['qualidade@belgo.com.br'] })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  assert.equal((await request('/email-templates', 'POST', { name: 'medicao belgo fai', subject: 'x', message: 'y' })).status, 409, 'names do not repeat')
  assert.equal((await request('/email-templates', 'POST', { name: 'Sem texto', subject: 'x', message: ' ' })).status, 400)
  assert.equal((await request('/email-templates', 'POST', { name: 'E-mail errado', subject: 'x', message: 'y', to: 'compras@' })).status, 400)

  // The ones of the portal are edited and, when deleted, go back to the original text.
  assert.equal((await request('/email-templates/label', 'PUT', { name: 'Medição de etiqueta', subject: 'Medição {etiqueta}', message: 'Texto novo' })).status, 200)
  assert.equal((await list()).find((item) => item.id === 'label').subject, 'Medição {etiqueta}')
  assert.equal((await request('/email-templates/label', 'DELETE')).data.restored, true)
  assert.equal((await list()).find((item) => item.id === 'label').subject, 'MEDIÇÃO ETIQUETA Nº {etiqueta}')
  assert.equal((await request(`/email-templates/${created.data.item.id}`, 'DELETE')).status, 200)
  assert.equal((await list()).length, 2)

  // The role goes under the name in the signature; without it the signature has none.
  assert.equal((await request('/account/email-signature')).data.jobTitle, '')
  assert.equal((await request('/account/email-signature', 'PATCH', { jobTitle: '  Assistente   Comercial ' })).data.jobTitle, 'Assistente Comercial')
  const offer = (await request('/offers', 'POST', offerDraft)).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })
  const draft = (await request(`/offers/${offer.id}/proposal-email`)).data.draft
  assert.match(draft.signature, /Lola Marilia\nAssistente Comercial\n/)
  assert.match(draft.signatureHtml, /Assistente Comercial/)
  assert.equal((await request(`/offers/${offer.id}/proposal-email?template=label`)).data.draft.subject, `MEDIÇÃO ETIQUETA Nº ${offerDraft.labelNumber}`)
})

test('FAI and FAC (2026-12-15): kept in Modelos de e-mail, pasted from Outlook, offered in the e-mail of an offer with a label number', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const request = await signedIn(fixture)
  const groups = async () => (await request('/email-templates')).data.recipientGroups
  assert.deepEqual((await groups()).map((group) => [group.id, group.name, group.to.length, group.cc.length]), [['fai', 'FAI', 0, 0], ['fac', 'FAC', 0, 0]])

  // As Outlook copies them: a comma inside the name, people separated by semicolons; one per line also works.
  const saved = await request('/email-recipient-groups/fac', 'PUT', { to: 'Sousa, Marcio Teste <Marcio.Teste@example.invalid>; Brito, Vitor Teste <vitor.teste@example.invalid>', cc: 'Carvalho, Francisco Teste <francisco.teste@example.invalid>\nmarcio.teste@example.invalid' })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.deepEqual(saved.data.item.to, [{ name: 'Sousa, Marcio Teste', email: 'marcio.teste@example.invalid' }, { name: 'Brito, Vitor Teste', email: 'vitor.teste@example.invalid' }])
  // Someone already in Para is not repeated in Cc.
  assert.deepEqual(saved.data.item.cc, [{ name: 'Carvalho, Francisco Teste', email: 'francisco.teste@example.invalid' }])
  assert.ok(saved.data.item.updatedAt && saved.data.item.updatedByName)
  assert.equal((await request('/email-recipient-groups/fai', 'PUT', { to: 'lukas.teste@example.invalid, everton.teste@example.invalid' })).status, 200)
  assert.deepEqual((await groups())[0].to.map((person) => [person.name, person.email]), [['', 'lukas.teste@example.invalid'], ['', 'everton.teste@example.invalid']])
  // A name without the e-mail between < >, a wrong address and another group are refused, and nothing changes.
  assert.equal((await request('/email-recipient-groups/fai', 'PUT', { to: 'Lukas lukas.teste@example.invalid' })).status, 400)
  assert.equal((await request('/email-recipient-groups/fai', 'PUT', { to: 'Lukas <lukas@>' })).status, 400)
  assert.equal((await request('/email-recipient-groups/gfx', 'PUT', { to: '' })).status, 404)
  assert.equal((await groups())[0].to.length, 2)

  // The e-mail of an offer with a label number brings both groups; without a number, none.
  const draftFor = async (fields) => {
    const offer = (await request('/offers', 'POST', { ...offerDraft, ...fields })).data.item
    await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
    await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 100 } })
    return (await request(`/offers/${offer.id}/proposal-email`)).data.draft
  }
  const labelled = await draftFor({ labelNumber: '4521' })
  assert.deepEqual(labelled.recipientGroups.map((group) => [group.id, group.to.length, group.cc.length]), [['fai', 2, 0], ['fac', 2, 1]])
  assert.deepEqual((await draftFor({ labelNumber: '' })).recipientGroups, [])
})

test('"Cobrar": the hours charged are changed and divided by situation, the sheet takes them by column and the models A and B price them (2026-12-07)', async (t) => {
  const stock = await createTestDatabase('gmac_test_label_hours')
  const fixture = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
  t.after(async () => { await fixture.close(); await stock.drop() })
  const request = await signedIn(fixture)
  const steel = (await request('/inventory', 'POST', { name: 'Aço SAE 1045', unit: 'kg', quantity: 10, unitPrice: 20 })).data
  const offer = (await request('/offers', 'POST', { ...offerDraft, labelNumber: '900', quantity: 1 })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20, inventoryId: steel.id, stockAvailable: 10, stockStatus: 'available', purchaseQuantity: 0 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  const order = (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  const hours = (parts) => request(`/orders/${order.code}/label-quote/hours`, 'PUT', { hours: [{ code: 'turning', parts }] })
  assert.equal((await hours([{ situation: 'normal', hours: 2 }])).status, 409, 'only after the operators finish')

  // The stage was done on a machine of R$ 100,00 the hour; 1,5 h real.
  const operation = (await request('/operations/orders')).data.items.find((item) => item.code === order.code).operation
  await fixture.mutateStore((store) => {
    store.machines = [...(store.machines || []), { id: 'torno-2', name: 'TORNO CONVENCIONAL 2', type: 'Torno', sectors: [], hourlyRate: 100 }]
    const row = store.orders.find((item) => item.code === order.code)
    row.resources.stageResources = { ...row.resources.stageResources, turning: { type: 'machine', id: 'torno-2', name: 'TORNO CONVENCIONAL 2' } }
    row.operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T12:00:00Z', stageTimeMs: { [operation.stages[0].key]: 90 * 60000 } }
  })
  const view = (await request(`/orders/${order.code}/label-quote`)).data
  assert.deepEqual(view.models, ['model-a', 'model-b', 'etiqueta'], 'the Nestlé sheet only for a Nestlé client')
  assert.deepEqual(view.hours[0].charged, [{ situation: 'normal', hours: 1.5 }], 'the real hours, in normal time, until changed')

  // Wrong input is refused; 2 h normal + 1 h on Saturday is saved, the real time stays.
  assert.equal((await hours([{ situation: 'weekend', hours: 1 }])).status, 400)
  assert.equal((await hours([{ situation: 'normal', hours: '' }])).status, 400)
  assert.equal((await hours([{ situation: 'normal', hours: -1 }])).status, 400)
  assert.equal((await request(`/orders/${order.code}/label-quote/hours`, 'PUT', { hours: [{ code: 'welding', parts: [{ situation: 'normal', hours: 1 }] }] })).status, 409)
  const saved = (await hours([{ situation: 'normal', hours: 2 }, { situation: 'saturday', hours: 1 }])).data
  assert.equal(saved.changed, true)
  assert.deepEqual([saved.hours[0].realHours, saved.hours[0].charged], [1.5, [{ situation: 'normal', hours: 2 }, { situation: 'saturday', hours: 1 }]])
  assert.equal((await hours([{ situation: 'saturday', hours: 1 }, { situation: 'normal', hours: 2 }])).data.changed, false, 'the same hours in another order change nothing')
  const event = await fixture.mutateStore((store) => store.orders.find((item) => item.code === order.code).auditEvents.find((entry) => entry.type === 'label_hours_adjusted'))
  assert.match(event.details, /1,5 h → 2 h normal \+ 1 h sábado/)

  // The Etiqueta sheet: Saturday goes to the column "Noturna semanal e sábados", the line opens divided.
  const sheet = (await request(`/orders/${order.code}/label-quote-draft?model=etiqueta`)).data.draft
  assert.deepEqual(sheet.usage.filter((item) => item.kind === 'labor').map((item) => [item.quantity, item.situation, item.chargeSituation]), [[2, 'normal', 'normal'], [1, 'night', 'saturday']])
  assert.deepEqual(sheet.labor.find((row) => row.id === 'et-l1'), { id: 'et-l1', quantity: 3, situation: 'normal', parts: [{ situation: 'normal', quantity: 2 }, { situation: 'night', quantity: 1 }] })
  assert.equal((await request(`/orders/${order.code}/label-quote-draft?model=nestle`)).status, 400)

  // Model A: 2 h × R$ 100 + 1 h × R$ 200 (Saturday +100%) + 3 kg × R$ 20, with the gross profit of the option A.
  const letter = (await request(`/orders/${order.code}/label-quote-draft?model=model-a`)).data
  assert.deepEqual(letter.labelCalc.lines.map((line) => [line.code, line.rate, line.rateSource, line.parts]), [['turning', 100, 'machine', [{ situation: 'normal', hours: 2 }, { situation: 'saturday', hours: 1 }]]])
  assert.equal(letter.labelCalc.materialsTotal, 60)
  assert.equal(letter.labelCalc.surcharges.saturday, 100)
  const margin = letter.labelCalc.margins[0].margin
  const price = (cost, percent) => Math.round(Math.round(cost * 100) * (100 + percent) / 100) / 100
  assert.equal(letter.draft.labelPricing.margin, margin)
  assert.equal(Number(letter.draft.items[0].unitPrice), price(460, margin))

  // Generated with 20% and another price: the form reopens with them; the PDF charges the price.
  const fiscal = { ...letter.draft.fiscal, cnae: [{ code: '2539-0/01' }], nbs: [{ code: '1.2001.50.00' }] }
  const generated = await request(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'model-a', document: { ...letter.draft, fiscal, labelPricing: { margin: 20 }, items: [{ ...letter.draft.items[0], unitPrice: 600 }] } })
  assert.equal(generated.status, 200, JSON.stringify(generated.data))
  assert.deepEqual([generated.data.quote.total, generated.data.quote.document.model], [600, 'model-a'])
  assert.equal((await request(`/receivables/order/${order.code}`)).data.order.valueCents, 60000)
  const reopened = (await request(`/orders/${order.code}/label-quote-draft?model=model-a`)).data.draft
  assert.deepEqual([reopened.labelPricing.margin, Number(reopened.items[0].unitPrice)], [20, 600])
  assert.equal(Number((await request(`/orders/${order.code}/label-quote-draft?model=model-a&fresh=1`)).data.draft.items[0].unitPrice), price(460, margin), 'Recomeçar com dados do sistema')
  assert.equal((await request(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'model-a', document: { ...letter.draft, fiscal, labelPricing: { margin: -5 } } })).status, 400)

  // Changing the hours afterwards discards the quote, as the material does.
  const changed = (await hours([{ situation: 'normal', hours: 3 }])).data
  assert.deepEqual([changed.discarded, changed.quote.pending], [true, true])

  // Modelos de proposta › Acréscimos de hora.
  assert.equal((await request('/proposal-settings', 'PUT', { surcharges: { sunday: 600 } })).status, 400)
  const settings = (await request('/proposal-settings', 'PUT', { surcharges: { saturday: 50, sunday: '75' } })).data.settings
  assert.deepEqual(settings.surcharges, { normal: 0, extra: 50, night: 20, saturday: 50, sunday: 75, holiday: 100 })
  await hours([{ situation: 'normal', hours: 2 }, { situation: 'saturday', hours: 1 }])
  const cheaper = (await request(`/orders/${order.code}/label-quote-draft?model=model-b`)).data
  assert.equal(Number(cheaper.draft.items[0].unitPrice), price(200 + 150 + 60, margin))
})
