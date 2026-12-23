import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { invoiceFor } from './orderInvoiceSteps.js'
import { shiftMonth, todayBahia } from '../server/payableRules.js'

// "Lançar conta a receber" of Ver OS › NF-e (server/orderReceivables.js): a down payment and the rest in installments,
// typed by an administrative employee who still does not reach Gestão Financeira.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const cnpj = '11222333000181', company = 'Cliente Exemplo Ltda', today = todayBahia(), month = (count) => shiftMonth(today, count)

async function setup(t) {
  const f = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
  t.after(() => f.close())
  await (await f.serverModule('accountPlan.js')).ensureAccountPlan()
  const login = async (cpf, password) => ({ Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf, password })).data.token}` })
  const admin = await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  await f.request('/employees', 'POST', { name: 'Funcionária Escritório', birthDate: '1990-01-01', cpf: '00000000004', email: 'escritorio@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  const staff = await login('00000000004', 'senha123')
  const client = (await f.request('/clients', 'POST', { name: company, document: cnpj, documentType: 'cnpj' }, admin)).data.item
  async function order({ value = 18000, completed = false } = {}) {
    const offer = (await f.request('/offers', 'POST', { ...offerDraft, cnpj, company, deadline: month(1) }, admin)).data.item
    await f.request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' }, admin)
    await f.request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: month(1), serviceValue: value } }, admin)
    const item = (await f.request(`/offers/${offer.id}/accept`, 'POST', undefined, admin)).data.item
    if (completed) {
      const current = (await f.request('/operations/orders', 'GET', undefined, admin)).data.items.find((row) => row.code === item.code)
      await f.mutateStore((store) => { store.orders.find((row) => row.code === item.code).operation = { ...current.operation, status: 'completed', startedAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-21T10:00:00Z', completionAcknowledgedAt: null } })
    }
    return item
  }
  return { f, admin, staff, client, order, operator: { Authorization: `Bearer ${f.operatorToken}` } }
}

test('the down payment and the installments of an OS still in production, posted by an administrative employee', async (t) => {
  const { f, admin, staff, client, order, operator } = await setup(t)
  const os = await order(), base = `/orders/${os.code}/receivables`

  // The window comes filled in with what the OS tells.
  const first = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  assert.deepEqual([first.valueCents, first.postedCents, first.noteKind], [1800000, 0, ''])
  assert.deepEqual(first.draft, { clientId: String(client.id), customerName: company, customerDocument: cnpj, description: `${os.code} · ${os.service}`, documentNumber: '', value: '18000.00' })
  assert.ok(first.classifications.length && first.classifications.every((item) => item.nature !== 'expense'))
  const classificationId = first.classifications.find((item) => item.code === '7.02').id

  const upload = await fetch(`${f.url}/api${base}/uploads?name=comprovante.txt&type=text/plain`, { method: 'POST', headers: { ...staff, 'Content-Type': 'application/octet-stream' }, body: 'pix' })
  assert.equal(upload.status, 201)
  const entry = { ...first.draft, value: '6000.00', issueDate: today, dueDate: today, kind: 'single', classificationId, fileIds: [(await upload.json()).item.id] }
  const posted = await f.request(base, 'POST', entry, staff)
  assert.equal(posted.status, 201)
  assert.deepEqual([posted.data.items.length, posted.data.items[0].createdBy, posted.data.postedCents], [1, 'Funcionária Escritório', 600000])

  // The rest, already suggested by the window, in two installments.
  const second = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  assert.deepEqual([second.draft.value, second.postedCents], ['12000.00', 600000])
  const rest = await f.request(base, 'POST', { ...second.draft, issueDate: today, dueDate: month(1), kind: 'installment', count: 2, installments: [{ value: '6000.00', dueDate: month(1) }, { value: '6000.00', dueDate: month(2) }], classificationId }, staff)
  assert.equal(rest.status, 201)
  const listed = (await f.request(base, 'GET', undefined, staff)).data
  assert.deepEqual([listed.valueCents, listed.postedCents], [1800000, 1800000])
  assert.deepEqual(listed.items.map((item) => [item.valueCents, item.parts.map((part) => [part.valueCents, part.dueDate, part.status, part.installmentNumber, part.installmentCount])]), [
    [600000, [[600000, today, 'pending', 1, 1]]],
    [1200000, [[600000, month(1), 'pending', 1, 2], [600000, month(2), 'pending', 2, 2]]],
  ])

  // In Contas a Receber they are accounts like any other, linked to the OS, with the file; the administrator edits them.
  const rows = (await f.request('/receivables', 'GET', undefined, admin)).data.items.filter((row) => row.orderCode === os.code)
  assert.deepEqual(rows.map((row) => [row.origin, row.clientId, row.valueCents, row.attachments.map((file) => file.name)]), [['manual', String(client.id), 600000, ['comprovante.txt']], ['manual', String(client.id), 600000, []], ['manual', String(client.id), 600000, []]])
  const edited = await f.request(`/receivables/${rows[0].id}`, 'PUT', { ...entry, fileIds: undefined, value: '6500.00' }, admin)
  assert.equal(edited.status, 200)
  assert.equal((await f.request(base, 'GET', undefined, staff)).data.postedCents, 1850000, 'still linked to the OS after the edit')
  const saved = await f.mutateStore((store) => structuredClone(store))
  assert.match(saved.orders.find((row) => row.code === os.code).auditEvents.filter((event) => event.type === 'receivable_added').at(-1).details, /^Conta a receber REC-\d+, REC-\d+ lançada: R\$\s12\.000,00 em 2 parcelas, para Cliente Exemplo Ltda\.$/)

  // Nothing else of the finance opens for the employee, and the operators never see the accounts.
  for (const [route, method] of [['/receivables', 'GET'], [`/receivables/${rows[0].id}`, 'GET'], [`/receivables/${rows[0].id}`, 'PUT'], [`/receivables/${rows[0].id}`, 'DELETE'], [`/receivables/${rows[0].id}/receive`, 'POST'], ['/receivables/uploads', 'POST']]) assert.equal((await f.request(route, method, method === 'GET' ? undefined : {}, staff)).status, 403, `${method} ${route}`)
  for (const [route, method] of [[base, 'GET'], [`${base}/new`, 'GET'], [base, 'POST'], [`${base}/${rows[0].id}`, 'DELETE']]) assert.equal((await f.request(route, method, method === 'GET' ? undefined : entry, operator)).status, 401, `${method} ${route}`)
})

test('what was posted by mistake is deleted by who posted it, while nothing of it was received', async (t) => {
  const { f, admin, staff, order } = await setup(t)
  await f.request('/employees', 'POST', { name: 'Outro Escritório', birthDate: '1990-01-01', cpf: '00000000272', email: 'outro@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  const other = { Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf: '00000000272', password: 'senha123' })).data.token}` }
  const os = await order(), another = await order(), base = `/orders/${os.code}/receivables`
  const { draft, classifications } = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  const entry = { ...draft, value: '6000.00', issueDate: today, dueDate: month(1), kind: 'single', classificationId: classifications.find((item) => item.code === '7.02').id }
  const post = async (changes, who = staff) => (await f.request(base, 'POST', { ...entry, ...changes, allowDuplicate: true }, who)).data.ids
  const remove = async (id, who, from = base) => { const { status, data } = await f.request(`${from}/${id}`, 'DELETE', undefined, who); return [status, data.message] }
  const rows = async () => (await f.request('/receivables', 'GET', undefined, admin)).data.items
  const [single] = await post({}), plan = await post({ kind: 'installment', count: 3, installments: [1, 2, 3].map((count) => ({ value: '2000.00', dueDate: month(count) })) }), [byAdmin] = await post({}, admin)
  assert.equal(plan.length, 3)

  // Each one sees "Excluir" only in what may be deleted.
  const deletable = async (who) => (await f.request(base, 'GET', undefined, who)).data.items.filter((item) => item.deletable).map((item) => item.id)
  assert.deepEqual([await deletable(staff), await deletable(other), await deletable(admin)], [[single, plan[0]], [], [single, plan[0], byAdmin]])
  const notHis = [403, 'Somente quem lançou esta conta ou um administrador pode excluí-la.'], notHere = [404, 'Conta a receber não encontrada nesta OS. Atualize a página.']
  assert.deepEqual(await remove(byAdmin, staff), notHis)
  assert.deepEqual(await remove(single, other), notHis)
  assert.deepEqual(await remove(single, staff, `/orders/${another.code}/receivables`), notHere, 'only from its own OS')
  // An account of the finance linked to no OS, or generated by a note, is not deleted here.
  await f.mutateStore((store) => { store.receivables.push({ ...store.receivables[0], id: 'REC-900001', orderCode: null, groupId: null }, { ...store.receivables[0], id: 'REC-900002', origin: 'invoice', groupId: null }) })
  for (const id of ['REC-900001', 'REC-900002', 'REC-999999']) for (const who of [staff, admin]) assert.deepEqual(await remove(id, who), notHere, id)

  // The whole plan leaves together, by any of its installments; the history of the account and of the OS keep it.
  assert.equal((await f.request(`${base}/${plan[1]}`, 'DELETE', undefined, staff)).status, 200)
  assert.deepEqual((await rows()).filter((row) => row.origin === 'manual' && row.orderCode).map((row) => row.id).sort(), [single, byAdmin].sort())
  const saved = await f.mutateStore((store) => structuredClone(store))
  assert.deepEqual(saved.receivableEvents.filter((event) => event.type === 'deleted').map((event) => [event.accountId, event.userName, event.details.text]), plan.map((id) => [id, 'Funcionária Escritório', `Excluída na ${os.code}`]))
  assert.match(saved.orders.find((row) => row.code === os.code).auditEvents.at(-1).details, new RegExp(`^Conta a receber ${plan.join(', ')} excluída: R\\$\\s6\\.000,00, de Cliente Exemplo Ltda\\.$`))

  // Received, it stays: the finance reverses the receipt first.
  assert.equal((await f.request(`/receivables/${single}/receive`, 'POST', { date: today, method: 'pix' }, admin)).status, 200)
  assert.deepEqual(await deletable(staff), [])
  const received = await remove(single, staff)
  assert.equal(received[0], 409)
  assert.match(received[1], /recebimento/)
  assert.equal((await remove(byAdmin, admin))[0], 200)
})

test('what the account of an OS refuses, and the possible duplicate that the user confirms', async (t) => {
  const { f, staff, order } = await setup(t)
  const os = await order(), base = `/orders/${os.code}/receivables`
  const { draft, classifications } = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  const entry = { ...draft, value: '6000.00', issueDate: today, dueDate: month(1), kind: 'single', classificationId: classifications.find((item) => item.code === '7.02').id }
  const refused = async (changes) => { const result = await f.request(base, 'POST', { ...entry, ...changes }, staff); return [result.status, result.data.message] }
  assert.deepEqual(await refused({ classificationId: '' }), [400, 'Selecione a classificação da receita.'])
  assert.deepEqual(await refused({ dueDate: '' }), [400, 'Informe a data prevista de recebimento.'])
  assert.deepEqual(await refused({ value: '0' }), [400, 'O valor deve ser maior que zero.'])
  assert.deepEqual(await refused({ kind: 'recurring', recurrence: 'monthly' }), [400, 'Um contrato recorrente é lançado em Contas a Receber.'])
  assert.deepEqual(await refused({ fileIds: ['de-outra-pessoa'] }), [400, 'Anexo inválido ou já utilizado.'])
  assert.equal((await f.request('/orders/OS-0000-0000/receivables', 'POST', entry, staff)).status, 404)
  assert.deepEqual((await f.request(base, 'GET', undefined, staff)).data.items, [], 'nothing refused is kept')

  assert.equal((await f.request(base, 'POST', entry, staff)).status, 201)
  const again = await f.request(base, 'POST', entry, staff)
  assert.deepEqual([again.status, again.data.duplicate, again.data.matches.length], [409, true, 1])
  assert.equal((await f.request(base, 'POST', { ...entry, allowDuplicate: true }, staff)).status, 201)
})

test('with the accounts typed first, the NF-e warns before charging twice and the OS shows how they are going', async (t) => {
  const { f, admin, staff, client, order } = await setup(t)
  const os = await order({ completed: true }), base = `/orders/${os.code}/receivables`
  const { draft, classifications } = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  const classificationId = classifications.find((item) => item.code === '7.02').id
  const one = { ...draft, issueDate: today, classificationId }
  await f.request(base, 'POST', { ...one, value: '6000.00', dueDate: today, kind: 'single' }, staff)
  await f.request(base, 'POST', { ...one, value: '12000.00', dueDate: month(1), kind: 'installment', count: 2, installments: [{ value: '6000.00', dueDate: month(1) }, { value: '6000.00', dueDate: month(2) }] }, staff)

  const pdf = await invoiceFor({ cnpj, company, valueCents: 1800000, issued: today, due: month(1) })
  const read = await (await fetch(`${f.url}/api/orders/${os.code}/invoices/read?name=nota.pdf`, { method: 'POST', headers: { ...staff, 'Content-Type': 'application/octet-stream' }, body: pdf })).json()
  const [note] = read.items
  assert.equal(note.duplicates.length, 2, 'the down payment and the plan are named')
  const body = { fileId: note.file.id, clientId: String(client.id), documentNumber: note.documentNumber, issueDate: note.issueDate, description: note.description, value: '18000.00', iss: '', classificationId, installments: [{ dueDate: month(1), value: '18000.00' }] }
  assert.equal((await f.request(`/orders/${os.code}/invoices`, 'POST', { notes: [{ ...body, mode: 'post' }] }, staff)).status, 409)
  assert.equal((await f.request(`/orders/${os.code}/invoices`, 'POST', { notes: [{ ...body, mode: 'attach' }] }, staff)).status, 201)
  assert.equal((await f.request(base, 'GET', undefined, staff)).data.postedCents, 1800000)

  // "Faturado": every account counts, also the last installment (the note only names the first one of the plan).
  const state = async () => (await f.request(`/invoiced-orders/receipts?codes=${os.code}`, 'GET', undefined, staff)).data.orders[os.code]
  const ids = (await f.request('/receivables', 'GET', undefined, admin)).data.items.filter((row) => row.orderCode === os.code).map((row) => row.id)
  assert.equal(await state(), 'open')
  const receive = (id) => f.request(`/receivables/${id}/receive`, 'POST', { date: today, method: 'pix' }, admin)
  for (const id of ids.slice(0, 2)) assert.equal((await receive(id)).status, 200)
  assert.equal(await state(), 'partial')
  assert.equal((await receive(ids[2])).status, 200)
  assert.equal(await state(), 'received')
  assert.deepEqual((await f.request(base, 'GET', undefined, staff)).data.items.flatMap((item) => item.parts.map((part) => part.status)), ['received', 'received', 'received'])
})

test('an OS from before every client was registered: its client comes chosen and is registered with the account', async (t) => {
  const { f, admin, staff, client, order } = await setup(t)
  const os = await order(), base = `/orders/${os.code}/receivables`
  const clients = async () => (await f.request('/clients', 'GET', undefined, admin)).data.items.filter((row) => row.document === cnpj)
  assert.equal((await f.request(`/clients/${client.id}`, 'DELETE', undefined, admin)).status, 200)
  const info = (await f.request(`${base}/new`, 'GET', undefined, staff)).data
  assert.deepEqual([info.draft.customerName, info.draft.customerDocument, info.clients.find((row) => row.id === info.draft.clientId)?.name], [company, cnpj, company])
  assert.equal((await clients()).length, 0, 'opening the window registers nothing')
  const posted = await f.request(base, 'POST', { ...info.draft, kind: 'single', value: 100, issueDate: today, dueDate: month(1), classificationId: info.classifications[0].id }, staff)
  assert.equal(posted.status, 201, JSON.stringify(posted.data))
  const [registered] = await clients(), account = (await f.request('/receivables', 'GET', undefined, admin)).data.items.find((row) => row.orderCode === os.code)
  assert.deepEqual([account.clientId, account.customerName, account.customerDocument], [String(registered.id), company, cnpj])
  // From here on it is a registered client like the others.
  assert.equal((await f.request(`${base}/new`, 'GET', undefined, staff)).data.draft.clientId, String(registered.id))
})
