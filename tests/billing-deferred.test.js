import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { billingDeferred } from '../server/partialBilling.js'
import { inApprovedBlock, waitingInvoiceText } from '../server/labelQuoteRules.js'
import { approvedLabel, concludedOrder } from '../src/invoiceWaiting.js'

// "Concluir OS sem faturar" (2026-12-29): the pieces are ready and the NF-e is issued on another day. The OS stays in "Não
// faturado" with who concluded it and an observation of up to 30 characters; billing it, or going back to the production, ends that.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Lola' }
async function setup(t) {
  const fixture = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => fixture.close())
  const { token } = (await fixture.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data
  const request = (route, method = 'GET', body) => fixture.request(route, method, body, { Authorization: `Bearer ${token}` })
  const finish = async (code) => {
    const { operation } = (await request('/operations/orders')).data.items.find((item) => item.code === code)
    await fixture.mutateStore((store) => { store.orders.find((item) => item.code === code).operation = { ...operation, status: 'completed', startedAt: '2026-11-10T10:00:00Z', completedAt: '2026-11-10T18:00:00Z', completionAcknowledgedAt: null, stageCounts: Object.fromEntries(operation.stages.map((stage) => [stage.key, 1])), stageTimeMs: Object.fromEntries(operation.stages.map((stage) => [stage.key, 4 * 3600000])) } })
  }
  return { fixture, request, finish, defer: (code, note) => request(`/operations/orders/${code}/defer-billing`, 'POST', { note }), saved: async (code) => (await request('/operations/orders')).data.items.find((item) => item.code === code) }
}

test('Concluir OS sem faturar keeps the OS in Não faturado with its observation until it is billed or reopened', async (t) => {
  const { fixture, request, finish, defer, saved } = await setup(t)
  const offer = (await request('/offers', 'POST', { ...offerDraft, quantity: 1 })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' })
  await request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 100 } })
  const { code } = (await request(`/offers/${offer.id}/accept`, 'POST')).data.item
  assert.deepEqual([(await defer(code, 'x')).status, (await defer(code, 'x')).data.message], [409, 'Esta OS ainda não foi concluída.'])
  await finish(code)

  assert.equal((await fixture.request(`/operations/orders/${code}/defer-billing`, 'POST', { note: '' })).status, 401)
  assert.equal((await fixture.request(`/operations/orders/${code}/defer-billing`, 'POST', { note: '' }, { Authorization: `Bearer ${fixture.operatorToken}` })).status, 401, 'not for the operators')
  const long = await defer(code, 'a'.repeat(31))
  assert.deepEqual([long.status, long.data.message], [400, 'A observação pode ter no máximo 30 caracteres.'])
  assert.equal((await defer(code, { text: 'x' })).status, 400)
  assert.equal(billingDeferred(await saved(code)), null)

  // The 30 characters count without the spaces around, and the OS waits for its note as before.
  assert.equal((await defer(code, `  ${'a'.repeat(30)}  `)).status, 200)
  assert.equal((await defer(code, 'Faturar  após 05/01')).status, 200)
  let order = await saved(code)
  const { at, by, note } = billingDeferred(order)
  assert.deepEqual([by, note, concludedOrder(order), order.operation.status, order.invoiceSkipped], ['Lola', 'Faturar após 05/01', false, 'completed', undefined])
  assert.deepEqual((await request(`/orders/${code}/invoices`)).data.order.billingDeferred, { at, by, note })
  // Sent again without a change, nothing is recorded; without an observation, it is only marked.
  await defer(code, 'Faturar após 05/01')
  await defer(code, undefined)
  order = await saved(code)
  assert.deepEqual([billingDeferred(order).note, billingDeferred(order).at], ['', at], 'who concluded it and when stay')
  assert.deepEqual(order.auditEvents.filter((event) => event.type === 'billing_deferred').map((event) => [event.employeeName, event.details]), [
    ['Lola', `Concluída sem faturar: a OS permanece em “Não faturado” até a NF-e ser anexada. Observação: ${'a'.repeat(30)}.`],
    ['Lola', `Observação alterada: ${'a'.repeat(30)} → Faturar após 05/01.`],
    ['Lola', 'Observação alterada: Faturar após 05/01 → sem observação.'],
  ])
  const events = async (headers) => (await fixture.request(`/operations/orders/${code}/events`, 'GET', undefined, headers)).data.items.map((event) => event.type)
  assert.equal((await events({ Authorization: `Bearer ${fixture.operatorToken}` })).includes('billing_deferred'), false, 'the operators do not see it')
  assert.equal(JSON.stringify((await fixture.request('/operations/operator/orders', 'GET', undefined, { Authorization: `Bearer ${fixture.operatorToken}` })).data).includes('billingDeferred'), false)

  // Back to the production, the choice is made again at the end.
  assert.equal((await request(`/operations/orders/${code}/reopen`, 'POST', {})).status, 200)
  assert.equal((await saved(code)).billingDeferred, undefined)
  await finish(code)
  assert.equal((await defer(code, 'Janeiro')).status, 200)

  // Concluded, it leaves "Não faturado" and the observation is not of the OS anymore.
  assert.equal((await request(`/operations/orders/${code}/acknowledge-completion`, 'POST', { withoutInvoice: true })).status, 200)
  order = await saved(code)
  assert.deepEqual([concludedOrder(order), billingDeferred(order)], [true, null])
  assert.deepEqual([(await defer(code, 'x')).status, (await defer(code, 'x')).data.message], [409, 'Esta OS já foi concluída e não está mais em “Não faturado”.'])
})

test('an etiqueta with its quote goes from Etiqueta aprovada to Não faturado, and a change of the quote ends the conclusion', async (t) => {
  const { fixture, request, finish, defer, saved } = await setup(t)
  const offer = (await request('/offers', 'POST', { ...offerDraft, company: 'Cliente da etiqueta', labelNumber: '8500', quantity: 1 })).data.item
  await request(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'aco', name: 'Aço SAE 1045', unit: 'kg', quantity: 3, unitPrice: 20 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await request(`/offers/${offer.id}/finish`, 'POST', {})
  const { code } = (await request(`/offers/${offer.id}/accept`, 'POST')).data.item, url = `/orders/${code}/label-quote`
  await finish(code)
  const body = (hours) => ({ hours: [{ code: 'turning', parts: [{ situation: 'normal', hours }] }], materials: [{ id: 'aco', quantity: 3 }] })
  assert.equal((await request(`${url}/approval`, 'POST', body(5))).status, 200)
  const early = await defer(code, 'Janeiro')
  assert.deepEqual([early.status, early.data.message], [409, 'Gere o orçamento da etiqueta antes de concluir a OS.'])

  // The quote generated (its form is of tests/label-quotes.test.js): here only its state.
  const quoted = () => fixture.mutateStore((store) => { const order = store.orders.find((item) => item.code === code); order.labelQuote = { ...order.labelQuote, pending: false, generatedAt: new Date().toISOString(), generatedByName: 'Lola' } })
  await quoted()
  assert.equal(approvedLabel(await saved(code)), true)
  assert.equal((await defer(code, 'Janeiro')).status, 200)
  let order = await saved(code)
  assert.deepEqual([approvedLabel(order), inApprovedBlock(order), waitingInvoiceText(order)], [false, false, 'Não faturado'])
  const view = (await request(url)).data
  assert.deepEqual([view.deferred?.note, view.approved?.byName, view.quote.pending], ['Janeiro', 'Lola', false])

  // Other hours: the quote has to be generated again, so the OS is not concluded anymore.
  const hours = await request(`${url}/hours`, 'PUT', { hours: body(6).hours })
  assert.deepEqual([hours.status, hours.data.discarded, hours.data.undeferred, hours.data.withdrawn, hours.data.deferred], [200, true, true, false, null])
  order = await saved(code)
  assert.equal(order.billingDeferred, undefined)
  assert.match(order.auditEvents.at(-1).details, /O orçamento gerado antes foi descartado\. A OS deixou de estar concluída sem faturar\.$/)

  // "Salvar orçamento" on one concluded without billing: approved again, in its block.
  await quoted()
  assert.equal((await defer(code, '')).status, 200)
  assert.equal(waitingInvoiceText(await saved(code)), 'Não faturado')
  assert.equal((await request(`${url}/approval`, 'POST', body(6))).status, 200)
  assert.equal(waitingInvoiceText(await saved(code)), 'Etiqueta aprovada')
})
