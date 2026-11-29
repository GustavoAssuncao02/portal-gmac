import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture } from './workflowFixture.js'
import { todayBahia, shiftMonth, classificationParts } from '../server/payableRules.js'
import { planChanges } from '../src/planChanges.js'

// Editar parcelamento (2026-11-29, a PRONAMPE loan whose installment changes every month): the total of the plan is the sum
// of its installments, the division among classifications follows it in proportion, and a paid installment stays as it is
// while the open ones can still change value and due date. The form asks for confirmation of what changes.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const partSum = (row) => classificationParts(row).reduce((sum, part) => sum + part.valueCents, 0)
const byClassification = (rows, id) => rows.reduce((sum, row) => sum + (classificationParts(row).find((part) => part.classificationId === id)?.valueCents || 0), 0)

test('the confirmation lists the new total, the classifications and the installments changed', () => {
  const before = { totalCents: 30000, classifications: [{ classificationId: 'amortizacao', valueCents: 20000 }, { classificationId: 'juros', valueCents: 10000 }], installments: [{ label: '15/48', valueCents: 10000, dueDate: '2027-01-23' }, { label: '16/48', valueCents: 10000, dueDate: '2027-02-23' }, { label: '17/48', valueCents: 10000, dueDate: '2027-03-23' }] }
  assert.equal(planChanges(before, structuredClone(before)), null, 'nothing about the values changed: saved without asking')
  const after = structuredClone(before)
  after.installments[0].valueCents = 11000; after.totalCents = 31000
  after.classifications = [{ classificationId: 'amortizacao', valueCents: 20667 }, { classificationId: 'juros', valueCents: 10333 }]
  after.installments[2].dueDate = '2027-03-25'
  const changes = planChanges(before, after)
  assert.deepEqual(changes.total, { before: 30000, after: 31000 })
  assert.deepEqual(changes.classifications, [{ classificationId: 'amortizacao', before: 20000, after: 20667 }, { classificationId: 'juros', before: 10000, after: 10333 }])
  assert.equal(changes.count, null)
  assert.deepEqual(changes.installments.map((item) => [item.label, item.value, item.date]), [['15/48', true, false], ['17/48', false, true]])
  // Only a date: no total and no classification, just the installment.
  const moved = structuredClone(before); moved.installments[1].dueDate = '2027-02-25'
  assert.deepEqual(planChanges(before, moved), { total: null, classifications: [], count: null, installments: [{ label: '16/48', before: before.installments[1], after: moved.installments[1], value: false, date: true }] })
  // A classification replaced and an installment added.
  const grown = { totalCents: 40000, classifications: [{ classificationId: 'outra', valueCents: 40000 }], installments: [...before.installments, { label: '18/48', valueCents: 10000, dueDate: '2027-04-23' }] }
  const result = planChanges(before, grown)
  assert.deepEqual(result.count, { before: 3, after: 4 })
  assert.deepEqual(result.classifications, [{ classificationId: 'amortizacao', before: 20000, after: null }, { classificationId: 'juros', before: 10000, after: null }, { classificationId: 'outra', before: null, after: 40000 }])
  assert.equal(result.installments[0].added, true)
})

test('Contas a Pagar: changing one installment changes the total and the classifications; a paid installment stays', async (t) => {
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const token = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const request = (route, method, body) => f.request(route, method, body, { Authorization: `Bearer ${token}` })
  const today = todayBahia()
  const supplier = (await request('/suppliers', 'POST', { name: 'Banco Exemplo S.A.', document: '60701190000104' })).data.item
  const amortization = (await request('/classifications', 'POST', { name: 'Amortização de empréstimos' })).data.item
  const interest = (await request('/classifications', 'POST', { name: 'Juros de empréstimos' })).data.item
  const split = (a, j) => [{ classificationId: amortization.id, value: a }, { classificationId: interest.id, value: j }]
  const loan = { supplierId: supplier.id, classificationId: amortization.id, classificationSplit: split('200.00', '100.00'), description: 'PRONAMPE', issueDate: today, value: '300.00', dueDate: shiftMonth(today, 1), kind: 'installment', count: 3 }
  const created = (await request('/payables', 'POST', loan)).data.items
  assert.deepEqual(created.map((row) => row.valueCents), [10000, 10000, 10000])
  const plan = async () => (await request(`/payables/${created[0].id}`)).data.siblings
  const edit = (id, values, dates, extra) => request(`/payables/${id}`, 'PUT', { ...loan, dueDate: dates[1], installments: values.map((value, index) => ({ value, dueDate: dates[index] })), ...extra })
  const dates = created.map((row) => row.dueDate)

  // Without payments: the total no longer has to stay the same. Installment 2 goes from 100,00 to 110,00.
  const wrong = await edit(created[1].id, ['100.00', '110.00', '100.00'], dates)
  assert.deepEqual([wrong.status, wrong.data.message], [400, 'A soma das parcelas deve ser exatamente igual ao valor total, com datas e valores válidos.'], 'the total sent must be the sum of the installments')
  const grown = await edit(created[1].id, ['100.00', '110.00', '100.00'], dates, { value: '310.00', classificationSplit: split('206.67', '103.33') })
  assert.equal(grown.status, 200, grown.data.message)
  let rows = await plan()
  assert.deepEqual(rows.map((row) => row.installmentNumber), [1, 2, 3], 'the installments come in the order of the plan')
  assert.deepEqual(rows.map((row) => row.valueCents), [10000, 11000, 10000])
  assert.ok(rows.every((row) => row.originalTotalCents === 31000 && partSum(row) === row.valueCents))
  assert.deepEqual([byClassification(rows, amortization.id), byClassification(rows, interest.id)], [20667, 10333])

  // Installment 1 paid: it stays as it is; the open ones still change value and due date (installment 3: 120,00, two days later).
  assert.equal((await request(`/payables/${created[0].id}/pay`, 'POST', { date: today, method: 'pix' })).status, 200)
  const paidBefore = rows[0]
  const later = [dates[0], dates[1], new Date(Date.parse(`${dates[2]}T12:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10)]
  const locked = await edit(created[1].id, ['100.00', '110.00', '120.00'], later, { value: '330.00', classificationSplit: split('220.01', '109.99'), description: 'PRONAMPE ITAU' })
  assert.equal(locked.status, 200, locked.data.message)
  rows = await plan()
  assert.deepEqual(rows.map((row) => [row.valueCents, row.dueDate]), [[10000, dates[0]], [11000, dates[1]], [12000, later[2]]])
  assert.ok(rows[0].payment, 'the payment stays')
  assert.deepEqual([rows[0].classificationSplit, rows[0].description], [paidBefore.classificationSplit, paidBefore.description], 'the paid installment keeps its division and its data')
  assert.ok(rows.every((row) => row.originalTotalCents === 33000))
  assert.ok(rows.every((row) => partSum(row) === row.valueCents), 'every installment, including the one edited, is divided over its own value')
  assert.deepEqual(rows.slice(1).map((row) => row.description), ['PRONAMPE ITAU', 'PRONAMPE ITAU'], 'the open installments follow the form')
  const history = (await request(`/payables/${created[2].id}`)).data.history
  assert.ok(history.some((entry) => entry.type === 'edited' && entry.details?.text === `Parcelamento alterado em ${created[1].id}`))

  // The paid installment does not change, and the number of installments stays.
  const paidChange = await edit(created[1].id, ['105.00', '110.00', '120.00'], later, { value: '335.00', classificationSplit: split('222.00', '113.00') })
  assert.deepEqual([paidChange.status, paidChange.data.message], [409, 'A parcela 1 já foi paga: o valor e o vencimento dela não mudam.'])
  const more = await edit(created[1].id, ['100.00', '110.00', '120.00', '100.00'], [...later, shiftMonth(later[2], 1)], { value: '430.00', count: 4, classificationSplit: split('300.00', '130.00') })
  assert.deepEqual([more.status, more.data.message], [409, 'Existe parcela paga: a quantidade de parcelas não pode mudar.'])
})
