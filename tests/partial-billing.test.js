import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { invoicePdf, sampleNfse } from './invoiceSample.js'
import { billedInParts, billedPieces, finishesBilling, fullyBilled, isPartialInvoice, partialInvoices, piecesToBill, proportionalCents, readyPieces, receivedNotesText, remainingBilling, returnsToBilling } from '../server/partialBilling.js'
import { invoiceNumbers } from '../server/workNumbers.js'
import { invoicedAt } from '../src/invoiceWaiting.js'

// Faturamento em partes (2026-12-05, caso 2 da proposta "Uma oferta, várias OS e faturamento em partes"): while the OS is in
// progress, the pieces that passed every stage are billed ("Faturar peças prontas"); the note generates its account now and
// the OS goes on. The last note, on the conclusion, is the one of always. An OS without a note in parts stays the same.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const client = { cnpj: sampleNfse.document, company: 'Cliente Exemplo Serviços Ltda' }
const lastNote = { ...sampleNfse, number: '2026000000452', value: '1.000,00', iss: '50,00', net: '950,00', lines: ['1 - SERVICO DE USINAGEM EM 5 PEÇAS DE EXEMPLO - R$ 1.000,00'] }
const noteOf = (item, clientId, classificationId) => ({ fileId: item.file.id, clientId, documentNumber: item.documentNumber, issueDate: item.issueDate, description: item.description, value: (item.valueCents / 100).toFixed(2), iss: (item.issCents / 100).toFixed(2), classificationId, installments: item.installments.map((row) => ({ dueDate: row.dueDate, value: (row.valueCents / 100).toFixed(2) })), mode: 'post' })

test('the pieces ready, billed and left to bill', () => {
  const operation = { status: 'paused', stages: [{ key: 'a' }, { key: 'b' }], stageCounts: { a: 10, b: 5 } }
  const order = { quantity: 10, invoices: [{ partial: true, pieces: 3, valueCents: 1500 }, { number: 'old' }] }
  assert.deepEqual([readyPieces(order, operation), billedPieces(order), piecesToBill(order, operation)], [5, 3, 2], 'ready: the stage with fewest pieces')
  assert.equal(readyPieces(order, { ...operation, status: 'completed' }), 10)
  assert.equal(readyPieces(order, { status: 'waiting', stages: [], stageCounts: {} }), 0)
  assert.equal(proportionalCents({ quantity: 10 }, 500000, 5), 250000, 'R$ 5.000,00 ÷ 10 × 5')
  assert.equal(proportionalCents({ quantity: 3 }, 10000, 1), 3333)
  assert.deepEqual(remainingBilling(order, 5000), { pieces: 7, valueCents: 3500 })
  assert.deepEqual(remainingBilling({ quantity: 4 }, 900), { pieces: 4, valueCents: 900 }, 'an OS without notes in parts: everything')
  // Faturado › Recebimento: which notes were received.
  assert.equal(receivedNotesText(['received', 'open']), '1ª nota recebida')
  assert.equal(receivedNotesText(['received', 'received', 'overdue']), '1ª e 2ª notas recebidas')
  assert.equal(receivedNotesText(['open', 'partial']), '2ª recebida em parte')
  assert.equal(receivedNotesText(['received', 'partial', 'open', 'received']), '1ª e 4ª notas recebidas · 2ª recebida em parte')
  assert.deepEqual([receivedNotesText(['received', 'received']), receivedNotesText(['open', 'overdue']), receivedNotesText(['received']), receivedNotesText()], ['', '', '', ''], 'the badge says it alone')
})

test('Faturar peças prontas: the note of the ready pieces now, the OS goes on, the last note on the conclusion', async (t) => {
  const f = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
  t.after(() => f.close())
  await (await f.serverModule('accountPlan.js')).ensureAccountPlan()
  const admin = { Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const operator = { Authorization: `Bearer ${f.operatorToken}` }
  const worker = (await f.request('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' }, admin)).data.item
  const offer = (await f.request('/offers', 'POST', { ...offerDraft, ...client }, admin)).data.item
  await f.request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' }, admin)
  await f.request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 100 } }, admin)
  const os = (await f.request(`/offers/${offer.id}/accept`, 'POST', undefined, admin)).data.item
  const base = `/orders/${os.code}/invoices`
  const read = async (name, body, partial = false) => { const response = await fetch(`${f.url}/api${base}/read?name=${encodeURIComponent(name)}${partial ? '&partial=1' : ''}`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/octet-stream' }, body }); return { status: response.status, data: await response.json() } }

  // No piece ready yet: nothing to bill in parts.
  const empty = await read('nota.pdf', await invoicePdf([sampleNfse]), true)
  assert.deepEqual([empty.status, empty.data.message], [409, 'Esta OS não tem peças prontas sem nota.'])
  const route = `/operations/orders/${os.code}`
  const started = await f.request(`${route}/start`, 'POST', { employeeId: worker.id }, operator)
  const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
  const stage = started.data.operation.stages[0].key
  await f.request(`${route}/stages/${stage}`, 'POST', { ...session, quantity: 5 }, operator)

  let info = (await f.request(base, 'GET', undefined, admin)).data
  assert.deepEqual([info.order.completed, info.order.quantity, info.order.readyPieces, info.order.billedPieces, info.order.valueCents], [false, 10, 5, 0, 10000])
  assert.equal((await read('nota.pdf', await invoicePdf([sampleNfse]))).status, 409, 'the NF-e of always waits for the conclusion')
  const first = await read('NFS 451.pdf', await invoicePdf([sampleNfse]), true)
  assert.equal(first.status, 200, JSON.stringify(first.data))
  const registered = (await f.request('/clients', 'GET', undefined, admin)).data.items.find((row) => row.document === client.cnpj) // registered with the offer
  const classificationId = info.classifications.find((item) => item.code === '7.02').id
  const note = noteOf(first.data.items[0], registered.id, classificationId)
  assert.equal((await f.request(base, 'POST', { partial: { pieces: 6 }, notes: [note] }, admin)).status, 400, 'at most the ready pieces')
  assert.equal((await f.request(base, 'POST', { partial: { pieces: 0 }, notes: [note] }, admin)).status, 400)
  // A value different from the proportional one (R$ 50,00) is the user's call: the note says what it charged.
  const posted = await f.request(base, 'POST', { partial: { pieces: 5 }, notes: [note] }, admin)
  assert.equal(posted.status, 201, JSON.stringify(posted.data))
  const [partial] = posted.data.items
  assert.deepEqual([partial.partial, partial.pieces, partial.valueCents, partial.accounts.length], [true, 5, 165440, 1])
  let store = await f.mutateStore((data) => structuredClone(data))
  let order = store.orders.find((item) => item.code === os.code)
  assert.equal(store.receivables.find((row) => row.id === partial.accounts[0].id).orderCode, os.code, 'the account receivable of the pieces now')
  assert.match(order.auditEvents.at(-1).details, /faturamento parcial: 5 peças de 10/)
  assert.deepEqual(invoiceNumbers(order), [['NFS-e', '2026000000451 (5 peças)']])
  const operation = (await f.request('/operations/orders', 'GET', undefined, admin)).data.items.find((item) => item.code === os.code).operation
  assert.notEqual(operation.status, 'completed', 'the OS goes on')
  assert.equal((await read('nota.pdf', await invoicePdf([sampleNfse]), true)).status, 409, 'the 5 ready pieces have their note')

  // Editar OS: the client may give up the rest, never the pieces billed (the operator pauses first, as for any count change).
  assert.equal((await f.request(`${route}/pause`, 'POST', { ...session, reason: 'Descanso' }, operator)).status, 200)
  const listed = (await f.request('/operations/orders', 'GET', undefined, admin)).data.items.find((item) => item.code === os.code)
  const editBase = { order: { ...listed, resources: { ...os.resources }, attachmentIds: [], proposal: { key: 'A', title: '', materials: 0, labor: 0, serviceValue: 0, margin: 0, discount: 0, ...os.proposal } }, expectedUpdatedAt: listed.updatedAt || listed.createdAt, expectedOperation: { status: listed.operation.status, stages: listed.operation.stages, stageCounts: listed.operation.stageCounts, activeSessionIds: listed.operation.activeSessions?.map((item) => item.id) || [] }, stageCounts: { 'cut-bend': 5 } }
  assert.match((await f.request(`/operations/orders/${os.code}`, 'PUT', { ...editBase, order: { ...editBase.order, quantity: 4 } }, admin)).data.message, /Peças de Corte e dobra/, 'the 5 pieces done already hold the quantity')
  // Even with the pieces of the stage lowered together, the 5 pieces billed stay.
  const lowered = await f.request(`/operations/orders/${os.code}`, 'PUT', { ...editBase, order: { ...editBase.order, quantity: 4 }, stageCounts: { 'cut-bend': 4 } }, admin)
  assert.equal(lowered.status, 400, JSON.stringify(lowered.data))
  assert.match(lowered.data.message, /já tem 5 peças faturadas/)

  // The rest is produced and the OS concluded with the last note, which bills what is left.
  const resumed = await f.request(`${route}/start`, 'POST', { employeeId: worker.id }, operator)
  const again = { sessionId: resumed.data.operation.activeSession.id, sessionToken: resumed.data.sessionToken }
  await f.request(`${route}/stages/${stage}`, 'POST', { ...again, quantity: 5 }, operator)
  assert.equal((await f.request(`${route}/complete`, 'POST', again, operator)).data.operation.status, 'completed')
  assert.equal((await read('nota.pdf', await invoicePdf([sampleNfse]), true)).data.message, 'A OS já foi concluída: anexe a NF-e final.')
  info = (await f.request(base, 'GET', undefined, admin)).data
  assert.deepEqual([info.order.completed, info.order.readyPieces, info.order.billedPieces, info.order.partialValueCents], [true, 10, 5, 165440])
  const last = await read('NFS 452.pdf', await invoicePdf([lastNote]))
  assert.equal(last.status, 200, JSON.stringify(last.data))
  const final = await f.request(base, 'POST', { notes: [noteOf(last.data.items[0], registered.id, classificationId)] }, admin)
  assert.equal(final.status, 201, JSON.stringify(final.data))
  assert.equal(final.data.items[0].partial, undefined, 'the last note is the one of always')
  assert.equal((await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', {}, admin)).status, 200)
  store = await f.mutateStore((data) => structuredClone(data))
  order = store.orders.find((item) => item.code === os.code)
  assert.deepEqual(invoiceNumbers(order), [['NFS-e', '2026000000451, 2026000000452']], 'with the last note, only the numbers')
  assert.equal(store.receivables.filter((row) => row.orderCode === os.code && !row.inactive).length, 2)
  // Faturado › Recebimento: the state of each note; the first one received, "1ª nota recebida".
  const receipts = async () => (await f.request(`/invoiced-orders/receipts?codes=${os.code}`, 'GET', undefined, admin)).data
  let states = await receipts()
  assert.equal(states.notes[os.code].length, 2)
  assert.ok(states.notes[os.code].every((state) => ['open', 'overdue'].includes(state)), JSON.stringify(states))
  await f.mutateStore((data) => { data.receivables.find((row) => row.id === partial.accounts[0].id).receipt = { date: '2026-12-05' } })
  states = await receipts()
  assert.equal(states.orders[os.code], 'partial')
  assert.equal(states.notes[os.code][0], 'received')
  assert.equal(receivedNotesText(states.notes[os.code]), '1ª nota recebida')
  // Cancelar (2026-12-18): the pieces of the note are no longer billed; Reativar is refused when another note took them.
  const billed = async () => { const now = (await f.request(base, 'GET', undefined, admin)).data.order; return [now.billedPieces, now.partialValueCents] }
  assert.equal((await f.request(`${base}/${partial.id}/cancel`, 'POST', { receivables: false }, admin)).status, 200)
  assert.deepEqual(await billed(), [0, 0])
  assert.equal((await receipts()).notes, undefined, 'no note in parts is left')
  await f.mutateStore((data) => { const target = data.orders.find((item) => item.code === os.code); target.invoices.push({ ...target.invoices[0], id: 'outra', number: '999', pieces: 6, cancelledAt: undefined, receivableIds: [] }) })
  const refused = await f.request(`${base}/${partial.id}/reactivate`, 'POST', {}, admin)
  assert.deepEqual([refused.status, refused.data.message], [409, 'Não é possível reativar: as 5 peças desta nota já foram faturadas em outra nota da OS.'])
  await f.mutateStore((data) => { const target = data.orders.find((item) => item.code === os.code); target.invoices = target.invoices.filter((item) => item.id !== 'outra') })
  assert.equal((await f.request(`${base}/${partial.id}/reactivate`, 'POST', {}, admin)).status, 200)
  assert.deepEqual(await billed(), [5, 165440])
  // The last note cancelled: the OS concluded goes back to "Não faturado" with the part billed; reactivated, to "Faturado".
  const concluded = async () => (await f.request(base, 'GET', undefined, admin)).data.order.concluded
  const lastId = final.data.items[0].id
  assert.equal(await concluded(), true, 'the part cancelled and reactivated changed nothing: the last note was there')
  const left = await f.request(`${base}/${lastId}/cancel`, 'POST', { receivables: false }, admin)
  assert.deepEqual([left.status, left.data.returned, await concluded(), await billed()], [200, true, false, [5, 165440]])
  const complete = await f.request(`${base}/${lastId}/reactivate`, 'POST', {}, admin)
  assert.deepEqual([complete.status, complete.data.concluded, await concluded()], [200, true, true])
  // Faturado counts from the last note.
  assert.equal(invoicedAt(order), Math.max(...order.invoices.map((file) => Date.parse(file.uploadedAt))))
  assert.equal(invoicedAt({ invoices: [{ uploadedAt: '2026-12-01T10:00:00Z' }, { uploadedAt: '2026-12-03T10:00:00Z' }] }), Date.parse('2026-12-01T10:00:00Z'), 'an OS without notes in parts counts from its first note, as before')
})

// Cancelar (2026-12-18): which cancellation takes a concluded OS back to "Não faturado".
test('a concluded OS goes back to "Não faturado" when the note cancelled leaves it without its billing', () => {
  const whole = (id, extra = {}) => ({ id, ...extra }), part = (id, pieces, extra = {}) => ({ id, partial: true, pieces, ...extra }), cancelledAt = '2026-12-18T12:00:00Z'
  const returns = (invoices, id, quantity = 10) => returnsToBilling({ quantity, invoices }, id)
  assert.equal(returns([whole('a')], 'a'), true, 'its only note')
  assert.equal(returns([whole('a'), whole('b', { cancelledAt })], 'a'), true, 'the other one is already cancelled')
  assert.equal(returns([whole('a'), whole('b')], 'a'), false, 'another note of the whole OS stays')
  assert.equal(returns([part('a', 4), whole('b')], 'b'), true, 'the last note, with a part left')
  assert.equal(returns([part('a', 4), whole('b')], 'a'), false, 'the last note stays')
  assert.equal(returns([part('a', 4), part('b', 6)], 'a'), true, 'the parts no longer bill every piece')
  assert.equal(returns([part('a', 4)], 'a', 0), true, 'without the quantity of the OS')
  assert.equal(fullyBilled({ quantity: 10, invoices: [part('a', 4)] }), false)
  assert.equal(fullyBilled({ quantity: 10, invoices: [part('a', 4), part('b', 6)] }), true)
  assert.equal(fullyBilled({ quantity: 10, invoices: [whole('a', { cancelledAt })] }), false)
})

// 2026-12-11 (OS-2026-0061): "Faturar peças prontas" with every piece of the OS (4 de 4) showed "Faturamento parcial" and
// left the OS in progress. A note with every piece is the NF-e of the whole OS; the note that finishes the billing concludes
// the OS. Decided by the pieces, so the note already saved like that reads the same way.
test('a note with every piece of the OS is its whole NF-e, not a part', () => {
  const order = { quantity: 4, invoices: [{ partial: true, pieces: 4, number: '969', label: 'NF-e', valueCents: 83508 }] }
  assert.equal(isPartialInvoice(order.invoices[0], order), false)
  assert.deepEqual([partialInvoices(order).length, billedInParts(order), billedPieces(order)], [0, false, 4], 'not billed in parts, but its pieces are billed')
  assert.equal(piecesToBill(order, { status: 'paused', stages: [{ key: 'a' }], stageCounts: { a: 4 } }), 0, 'nothing left to bill while the OS is still open')
  assert.deepEqual(remainingBilling(order, 83508), { pieces: 0, valueCents: 0 })
  assert.deepEqual(invoiceNumbers(order), [['NF-e', '969']], 'only the number, as the note of always')
  const parts = { quantity: 4, invoices: [{ partial: true, pieces: 2 }, { partial: true, pieces: 2 }] }
  assert.ok(parts.invoices.every((file) => isPartialInvoice(file, parts)), 'two notes of 2 of 4 stay parts')
  assert.equal(isPartialInvoice({ number: '1' }, parts), false, 'the note of always')
  assert.deepEqual([finishesBilling({ quantity: 4, invoices: [] }, 4), finishesBilling({ quantity: 4, invoices: [] }, 3), finishesBilling({ quantity: 4, invoices: [{ partial: true, pieces: 2 }] }, 2), finishesBilling({ quantity: 0, invoices: [] }, 0)], [true, false, true, false])
})

test('Faturar peças prontas with every piece: the NF-e of the whole OS, and the OS concluded with it', async (t) => {
  const f = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
  t.after(() => f.close())
  await (await f.serverModule('accountPlan.js')).ensureAccountPlan()
  const admin = { Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}` }
  const operator = { Authorization: `Bearer ${f.operatorToken}` }
  const worker = (await f.request('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' }, admin)).data.item
  const offer = (await f.request('/offers', 'POST', { ...offerDraft, ...client }, admin)).data.item
  await f.request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' }, admin)
  await f.request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 100 } }, admin)
  const os = (await f.request(`/offers/${offer.id}/accept`, 'POST', undefined, admin)).data.item
  const base = `/orders/${os.code}/invoices`
  const read = async (name, body) => { const response = await fetch(`${f.url}/api${base}/read?name=${encodeURIComponent(name)}&partial=1`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/octet-stream' }, body }); return { status: response.status, data: await response.json() } }
  // Every piece made and the OS not concluded on the tablet (as after Reabrir OS): the operator is still in it.
  const route = `/operations/orders/${os.code}`
  const started = await f.request(`${route}/start`, 'POST', { employeeId: worker.id }, operator)
  const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
  await f.request(`${route}/stages/${started.data.operation.stages[0].key}`, 'POST', { ...session, quantity: 10 }, operator)

  const info = (await f.request(base, 'GET', undefined, admin)).data
  assert.deepEqual([info.order.completed, info.order.quantity, info.order.readyPieces, info.order.billedPieces, info.order.working.length], [false, 10, 10, 0, 1], 'the window names who is still working')
  const first = await read('NFS 451.pdf', await invoicePdf([sampleNfse]))
  assert.equal(first.status, 200, JSON.stringify(first.data))
  const registered = (await f.request('/clients', 'GET', undefined, admin)).data.items.find((row) => row.document === client.cnpj) // registered with the offer
  const note = noteOf(first.data.items[0], registered.id, info.classifications.find((item) => item.code === '7.02').id)
  const posted = await f.request(base, 'POST', { partial: { pieces: 10 }, notes: [note] }, admin)
  assert.equal(posted.status, 201, JSON.stringify(posted.data))
  const [whole] = posted.data.items
  assert.deepEqual([whole.partial, whole.pieces, whole.accounts.length], [true, 10, 1], 'saved with its pieces, as every note of the window')
  let store = await f.mutateStore((data) => structuredClone(data))
  let order = store.orders.find((item) => item.code === os.code)
  assert.match(order.auditEvents.at(-1).details, /anexada \(todas as 10 peças da OS\): conta a receber/)
  assert.doesNotMatch(order.auditEvents.at(-1).details, /faturamento parcial/)
  assert.deepEqual([isPartialInvoice(order.invoices[0], order), billedInParts(order)], [false, false], 'not a part')
  assert.deepEqual(invoiceNumbers(order), [['NFS-e', '2026000000451']])
  assert.equal((await read('nota.pdf', await invoicePdf([sampleNfse]))).data.message, 'Esta OS não tem peças prontas sem nota.')

  // What the window does right after: concluded by the portal (the open session ends) and acknowledged.
  assert.equal((await f.request(`${route}/admin-complete`, 'POST', {}, admin)).status, 200)
  assert.equal((await f.request(`${route}/acknowledge-completion`, 'POST', {}, admin)).status, 200)
  const operation = (await f.request('/operations/orders', 'GET', undefined, admin)).data.items.find((item) => item.code === os.code).operation
  assert.equal(operation.status, 'completed')
  assert.ok(operation.completionAcknowledgedAt, 'concluded: it goes to Faturado')
  assert.equal((operation.activeSessions || []).length, 0)
  store = await f.mutateStore((data) => structuredClone(data))
  order = store.orders.find((item) => item.code === os.code)
  assert.equal(store.receivables.filter((row) => row.orderCode === os.code && !row.inactive).length, 1, 'one account, the one of the note')
  const receipts = (await f.request(`/invoiced-orders/receipts?codes=${os.code}`, 'GET', undefined, admin)).data
  assert.equal(receipts.notes?.[os.code], undefined, 'Faturado reads it as the note of always, without notes in parts')
})
