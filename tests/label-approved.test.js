import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { labelApproved, waitingInvoiceText, withdrawLabelApproval } from '../server/labelQuoteRules.js'
import { approvedLabel } from '../src/invoiceWaiting.js'
import { orderStatus } from '../src/registryWork.js'
import { operationVersion } from '../server/orderEditing.js'
import { defaultStageLayout, productionStages } from '../server/serviceStages.js'

// "Etiqueta aprovada" (2026-12-29): "Salvar orçamento" in the window of an etiqueta keeps the hours and the material together
// and approves them. The CPF of OPEN_OFFER_DEFAULT_CPFS is told in the bell (Etiquetas aprovadas, off for the others) and what
// changes the values afterwards takes the approval away.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Nilson' }
const HOUR = 3600000

async function login(fixture, cpf = env.DEMO_ADMIN_CPF) {
  const response = await fixture.request('/auth/login', 'POST', { cpf, password: env.DEMO_ADMIN_PASSWORD })
  assert.equal(response.status, 200)
  const headers = { Authorization: `Bearer ${response.data.token}` }
  return (route, method = 'GET', body) => fixture.request(route, method, body, headers)
}
// An etiqueta with every piece done: 4 h planned, 6,89 h worked, 3 kg of steel.
async function finishedLabel(fixture, request, labelNumber = '8500') {
  const offer = (await request('/offers', 'POST', { ...offerDraft, company: 'Cliente da etiqueta', labelNumber, quantity: 1 })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  const order = (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  const operation = (await request('/operations/orders')).data.items.find((item) => item.code === order.code).operation
  const work = (hours) => fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T18:00:00Z', completionAcknowledgedAt: null, stageCounts: { [operation.stages[0].key]: 1 }, stageTimeMs: { [operation.stages[0].key]: hours * HOUR } } })
  return { offer, order, work, url: `/orders/${order.code}/label-quote`, saved: async () => (await request('/orders')).data.items.find((item) => item.code === order.code) }
}
const hoursOf = (view) => view.hours.map((row) => [row.code, row.charged])
const body = (hours, quantity) => ({ hours: [{ code: 'turning', parts: [{ situation: 'normal', hours }] }], materials: [{ id: 'aco', quantity }] })

test('Salvar orçamento keeps hours and material together, approves the etiqueta and tells only who generates the PDF', async (t) => {
  const previous = process.env.OPEN_OFFER_DEFAULT_CPFS
  process.env.OPEN_OFFER_DEFAULT_CPFS = '123.456.789-02'
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(async () => { await fixture.close(); if (previous === undefined) delete process.env.OPEN_OFFER_DEFAULT_CPFS; else process.env.OPEN_OFFER_DEFAULT_CPFS = previous })
  const nilson = await login(fixture)
  for (const [name, cpf] of [['Marina', '12345678902'], ['Paulo', '12345678903']]) await nilson('/admins', 'POST', { name, birthDate: '1990-01-01', cpf, email: `${name.toLowerCase()}@example.invalid`, password: env.DEMO_ADMIN_PASSWORD })
  const marina = await login(fixture, '12345678902'), paulo = await login(fixture, '12345678903')
  const setting = async (request) => (await request('/account/notifications')).data.settings.labelApproved
  assert.deepEqual([await setting(marina), await setting(nilson), await setting(paulo)], [true, false, false])

  const { offer, order, work, url, saved } = await finishedLabel(fixture, nilson)
  const notices = async (request) => (await request('/notifications')).data.items.filter((item) => item.type === 'label-approved' && item.orderCode === order.code)
  assert.equal((await nilson(`${url}/approval`, 'POST', body(7, 2))).status, 409, 'only after every piece is done')
  await work(6.89)
  assert.equal((await nilson(url)).data.approved, null)
  assert.equal((await fixture.request(`${url}/approval`, 'POST', body(7, 2))).status, 401)

  // Something wrong in one part saves nothing of the other.
  assert.equal((await nilson(`${url}/approval`, 'POST', body(7, -1))).status, 400)
  assert.equal((await nilson(`${url}/approval`, 'POST', { hours: [] })).status, 400)
  assert.deepEqual([hoursOf((await nilson(url)).data), labelApproved(await saved())], [[['turning', [{ situation: 'normal', hours: 6.89 }]]], false])
  assert.deepEqual(await notices(marina), [])

  const done = await nilson(`${url}/approval`, 'POST', body(7, 2))
  assert.equal(done.status, 200, JSON.stringify(done.data))
  assert.deepEqual([done.data.saved, done.data.changed, done.data.approved.byName, done.data.quote.pending, done.data.materials[0].quantity], [true, true, 'Nilson', true, 2])
  assert.deepEqual(hoursOf(done.data), [['turning', [{ situation: 'normal', hours: 7 }]]])
  const events = (await saved()).auditEvents.map((event) => [event.type, event.employeeName, event.details])
  assert.deepEqual(events.slice(-3), [
    ['label_hours_adjusted', 'Nilson', 'Horas cobradas no orçamento da etiqueta: Torno CNC: 6,89 h → 7 h.'],
    ['label_materials_adjusted', 'Nilson', 'Material consumido corrigido para o orçamento da etiqueta: Aço SAE 1045: 3 kg → 2 kg.'],
    ['label_quote_approved', 'Nilson', 'Etiqueta aprovada. Horas a cobrar: Torno CNC 7 h. Material: Aço SAE 1045 2 kg.'],
  ].map((row) => [row[0], row[1], row[2].replace('Torno CNC', events.at(-3)[2].match(/etiqueta: (.+?):/)[1])]))

  // The bell: Marina only.
  const [told] = await notices(marina)
  assert.deepEqual([told?.title, told?.description, told?.employeeName, told?.readAt], ['Etiqueta aprovada', 'Orçamento da etiqueta 8500 salvo · Cliente da etiqueta', 'Nilson', null])
  assert.deepEqual([(await notices(nilson)).length, (await notices(paulo)).length], [0, 0])

  // The screens: its own block and status.
  const listed = (await nilson('/operations/orders')).data.items.find((item) => item.code === order.code)
  assert.deepEqual([approvedLabel(listed), waitingInvoiceText(listed), orderStatus(listed).label], [true, 'Etiqueta aprovada', 'Etiqueta aprovada'])

  // Saved again as it is: nothing new, nobody told twice.
  const same = (await nilson(`${url}/approval`, 'POST', body(7, 2))).data
  assert.deepEqual([same.saved, same.changed, same.approved.at], [false, false, done.data.approved.at])
  assert.equal((await notices(marina)).length, 1)

  // The quote generated from it does not take the approval away.
  const { draft } = (await marina(`/orders/${order.code}/label-quote-draft?model=etiqueta`)).data
  assert.deepEqual(draft.usage.map((item) => [item.kind, item.quantity]), [['labor', 7], ['material', 2]])
  const document = { ...draft, labor: draft.labor.map((row, index) => index === 0 ? { ...row, quantity: 7 } : row) }
  const generated = await marina(`/orders/${order.code}/label-quote-document`, 'POST', { model: 'etiqueta', document })
  assert.equal(generated.status, 200, JSON.stringify(generated.data))
  assert.deepEqual([generated.data.quote.pending, generated.data.approved.byName], [false, 'Nilson'])

  // "Salvar horas" alone changes what was approved: the quote and the approval go away.
  const alone = (await marina(`${url}/hours`, 'PUT', { hours: body(8).hours })).data
  assert.deepEqual([alone.discarded, alone.withdrawn, alone.approved, alone.quote.pending], [true, true, null, true])
  assert.match((await saved()).auditEvents.at(-1).details, /O orçamento gerado antes foi descartado\. A etiqueta voltou para “Não faturado”\.$/)
  // Approved by Marina herself: she is not told; Nilson has it off.
  assert.equal((await marina(`${url}/approval`, 'POST', body(8, 2))).data.saved, true)
  assert.deepEqual([(await notices(marina)).length, (await notices(nilson)).length], [1, 0])
  // Whoever turns the switch on is told too.
  await paulo('/account/notifications', 'PATCH', { labelApproved: true })
  assert.equal((await nilson(`${url}/approval`, 'POST', body(8, 1))).data.saved, true)
  assert.equal((await notices(paulo)).length, 3, 'also the ones before it was on, as with every notice')
  // Of the offer: the quote discarded is told in its history.
  assert.ok((await nilson(`/offers/${offer.id}/history`)).status < 500)

  // An OS that is not an etiqueta has none of this.
  const plain = (await nilson('/offers', 'POST', offerDraft)).data.item
  await nilson(`/offers/${plain.id}/resources`, 'PUT', { materials: [], laborEntries: [], kind: 'service', stages: ['turning'] })
  await nilson(`/offers/${plain.id}/finish`, 'POST', {})
  await nilson(`/offers/${plain.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offerDraft.deadline, serviceValue: 500 } })
  const other = (await nilson(`/offers/${plain.id}/accept`, 'POST')).data.item
  assert.equal((await nilson(`/orders/${other.code}/label-quote/approval`, 'POST', body(7, 2))).status, 404)
})

test('the approval keeps its hours when a time is corrected, and is taken away when the OS is reopened or edited', async (t) => {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const request = await login(fixture)
  const { order, work, url, saved } = await finishedLabel(fixture, request, '8501')
  await work(6)
  const charged = async () => (await request(url)).data.hours[0].charged

  // Approved with the real hours, then a time corrected in the history: the quote keeps what was approved.
  assert.equal((await request(`${url}/approval`, 'POST', body(6, 3))).data.changed, false)
  await work(9)
  assert.deepEqual([(await request(url)).data.hours[0].realHours, await charged()], [9, [{ situation: 'normal', hours: 6 }]])
  await work(6)

  // Editar OS without touching the work keeps the approval; another quantity of material takes it away.
  const draftOf = async (change) => {
    const current = (await request('/operations/orders')).data.items.find((item) => item.code === order.code)
    const stages = current.operation.stages.map((stage) => productionStages.find(([, name]) => name === stage.name)?.[0] || stage.name)
    const draft = { ...structuredClone(current), attachmentIds: [], resources: { ...structuredClone(current.resources), stages, stageLayout: current.resources?.stageLayout || defaultStageLayout(), kind: 'service', manufacturedFrom: null, tempering: null, paintColor: '', serviceDescription: '', strictProcess: true }, proposal: { materials: 0, labor: 0, discount: 0, margin: 0, ...current.proposal } }
    change(draft)
    return { order: draft, stageCounts: Object.fromEntries(stages.map((code, index) => [code, current.operation.stageCounts[current.operation.stages[index].key] || 0])), expectedUpdatedAt: current.updatedAt || current.createdAt, expectedOperation: operationVersion(current.operation), confirmCompleted: true }
  }
  const edit = async (change) => { const response = await request(`/operations/orders/${order.code}`, 'PUT', await draftOf(change)); assert.equal(response.status, 200, JSON.stringify(response.data)); return response }
  await edit((draft) => { draft.itemDescription = 'Eixo com rasgo' })
  // The fixture plans the service of the stage in the first edition: another rate per hour, so another quote.
  assert.equal(labelApproved(await saved()), false)
  assert.equal((await request(`${url}/approval`, 'POST', body(6, 3))).data.saved, true)
  await edit((draft) => { draft.itemDescription = 'Eixo com rasgo de chaveta' })
  assert.equal(labelApproved(await saved()), true)
  await edit((draft) => { draft.resources.materials[0].quantity = 5 })
  assert.equal(labelApproved(await saved()), false)
  assert.ok((await saved()).auditEvents.some((event) => event.type === 'label_quote_withdrawn'))

  // Reopened: approved no more, and the hours follow the real ones again.
  assert.equal((await request(`${url}/approval`, 'POST', body(6, 5))).data.saved, true)
  const reopened = await request(`/operations/orders/${order.code}/reopen`, 'POST', { receivables: 'keep' })
  assert.equal(reopened.status, 200, JSON.stringify(reopened.data))
  assert.match(reopened.data.event.details, /A etiqueta deixou de estar aprovada/)
  assert.equal(labelApproved(await saved()), false)
  await work(10)
  assert.deepEqual(await charged(), [{ situation: 'normal', hours: 10 }])

  // Concluded: nothing else is saved.
  await fixture.mutateStore((store) => { store.orders.find((item) => item.code === order.code).operation.completionAcknowledgedAt = '2026-11-11T10:00:00Z' })
  assert.equal((await request(`${url}/approval`, 'POST', body(10, 5))).status, 409)
})

test('taking the approval away keeps only the hours somebody chose', () => {
  const order = { labelQuote: { pending: true, estimate: {}, approved: { at: 'x', byName: 'Nilson' }, charged: { turning: [{ situation: 'normal', hours: 6.89 }], milling: [{ situation: 'saturday', hours: 2 }] } } }
  assert.equal(withdrawLabelApproval(order, { turning: 6.89, milling: 2 }), true)
  assert.deepEqual(order.labelQuote, { pending: true, estimate: {}, charged: { milling: [{ situation: 'saturday', hours: 2 }] } })
  assert.equal(withdrawLabelApproval(order, {}), false)
  assert.equal(withdrawLabelApproval({}), false)
  assert.equal(waitingInvoiceText({}), 'Não faturado')
})
