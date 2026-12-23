import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { invoicePdf, sampleNfe, sampleNfse } from './invoiceSample.js'
import { invoiceNumbers } from '../server/workNumbers.js'

// NF-e da OS (server/orderInvoices.js): the PDF of the invoice is imported only once every piece is done; each note read
// becomes the account receivable of the OS with the PDF attached — also when an administrative employee, without the
// finance screens, imports it. A possible duplicate is the user's call; the NF-e is cancelled (never removed), with or without its account.
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const client = { cnpj: sampleNfse.document, company: 'Cliente Exemplo Serviços Ltda' }

async function setup(t) {
  const f = await createWorkflowFixture({ accountsEnv: env, fillClassifications: false })
  t.after(() => f.close())
  await (await f.serverModule('accountPlan.js')).ensureAccountPlan()
  const login = async (cpf, password) => (await f.request('/auth/login', 'POST', { cpf, password })).data.token
  const admin = { Authorization: `Bearer ${await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)}` }
  await f.request('/employees', 'POST', { name: 'Funcionária Escritório', birthDate: '1990-01-01', cpf: '00000000004', email: 'escritorio@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  const staff = { Authorization: `Bearer ${await login('00000000004', 'senha123')}` }
  const operator = { Authorization: `Bearer ${f.operatorToken}` }
  const worker = (await f.request('/employees', 'POST', { name: 'Operador Ficticio', birthDate: '1990-01-01', cpf: '00000000001', email: 'operador@example.invalid', identification: '001' }, admin)).data.item
  // An OS of the client of the sample NFS-e, with the production finished (or not, `finish: false`).
  async function order({ finish = true } = {}) {
    const offer = (await f.request('/offers', 'POST', { ...offerDraft, ...client }, admin)).data.item
    await f.request(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' }, admin)
    await f.request(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: offerDraft.deadline, serviceValue: 100 } }, admin)
    const item = (await f.request(`/offers/${offer.id}/accept`, 'POST', undefined, admin)).data.item
    if (finish) {
      const route = `/operations/orders/${item.code}`
      const started = await f.request(`${route}/start`, 'POST', { employeeId: worker.id }, operator)
      const session = { sessionId: started.data.operation.activeSession.id, sessionToken: started.data.sessionToken }
      await f.request(`${route}/stages/${started.data.operation.stages[0].key}`, 'POST', { ...session, quantity: item.quantity }, operator)
      assert.equal((await f.request(`${route}/complete`, 'POST', session, operator)).data.operation.status, 'completed')
    }
    return item
  }
  const read = async (code, name, body, headers = staff) => { const response = await fetch(`${f.url}/api/orders/${encodeURIComponent(code)}/invoices/read?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body }); return { status: response.status, data: await response.json() } }
  return { f, admin, staff, operator, order, read }
}
const store = (f) => f.mutateStore((data) => structuredClone(data))
// What the browser sends for a note read, as the user checked it.
const noteOf = (item, clientId, classificationId, extra = {}) => ({ fileId: item.file.id, clientId, documentNumber: item.documentNumber, issueDate: item.issueDate, description: item.description, value: (item.valueCents / 100).toFixed(2), iss: (item.issCents / 100).toFixed(2), classificationId, installments: item.installments.map((part) => ({ dueDate: part.dueDate, value: (part.valueCents / 100).toFixed(2) })), mode: 'post', ...extra })

test('the NF-e of an OS: only after the production, read, checked and posted as the account receivable of the OS', async (t) => {
  const { f, admin, staff, operator, order, read } = await setup(t)
  const pending = await order({ finish: false })
  const blocked = await read(pending.code, 'nota.pdf', await invoicePdf([sampleNfse]))
  assert.deepEqual([blocked.status, blocked.data.message], [409, 'A OS não está concluída, não é possível importar a NF-e.'])
  assert.equal((await f.request(`/orders/${pending.code}/invoices`, 'GET', undefined, operator)).status, 401, 'operators never see the NF-e')

  const os = await order()
  const base = `/orders/${os.code}/invoices`
  assert.equal((await read(os.code, 'planilha.pdf', Buffer.from('não é um pdf'))).status, 400)
  // A PDF without a note the portal reads waits to be attached without an account (2026-11-30); let go here.
  const unknown = await read(os.code, 'outro.pdf', await invoicePdf([{ kind: 'other' }]))
  assert.equal(unknown.status, 200)
  assert.deepEqual([unknown.data.items, unknown.data.unread.length, unknown.data.unread[0].file.name], [[], 1, 'outro.pdf'])
  assert.match(unknown.data.unread[0].message, /^Não foi possível ler uma nota fiscal neste PDF/)
  assert.equal((await f.request(`${base}/discard`, 'POST', { ids: [unknown.data.unread[0].file.id] }, staff)).data.removed, 1)
  assert.equal((await store(f)).orderInvoiceUploads?.length || 0, 0, 'a PDF let go is not kept')

  // The administrative employee reads it: the client is not registered (an OS from before every client was registered with its
  // offer), nothing is posted by reading.
  const own = (await f.request('/clients', 'GET', undefined, admin)).data.items.find((row) => row.document === sampleNfse.document)
  assert.equal((await f.request(`/clients/${own.id}`, 'DELETE', undefined, admin)).status, 200)
  const first = await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))
  assert.equal(first.status, 200)
  const [note] = first.data.items
  assert.deepEqual([note.label, note.documentNumber, note.valueCents, note.client, note.duplicates, note.file.name], ['NFS-e', '2026000000451', 165440, null, [], 'NFS 451.pdf'])
  const info = (await f.request(base, 'GET', undefined, staff)).data
  assert.deepEqual([info.order.completed, info.order.concluded, info.invoices], [true, false, []])
  const classificationId = info.classifications.find((item) => item.code === '7.02').id
  const registered = (await f.request('/clients', 'POST', { name: 'Cliente Exemplo Serviços Ltda', document: sampleNfse.document, documentType: 'cnpj' }, staff)).data.item
  assert.ok(registered?.id, 'the client is registered on the spot')

  const posted = await f.request(base, 'POST', { notes: [noteOf(note, registered.id, classificationId)] }, staff)
  assert.equal(posted.status, 201)
  const [invoice] = posted.data.items
  assert.deepEqual([invoice.label, invoice.number, invoice.valueCents, invoice.uploadedBy, invoice.accounts.length, invoice.deleteBlock], ['NFS-e', '2026000000451', 165440, 'Funcionária Escritório', 1, null])
  let data = await store(f)
  const account = data.receivables.find((row) => row.id === invoice.receivableIds[0])
  assert.deepEqual([account.origin, account.orderCode, account.offerId, account.valueCents, account.issCents, account.dueDate, account.documentNumber, account.attachments.length], ['invoice', os.code, os.offerId, 165440, 8272, '2026-12-04', '2026000000451', 1])
  assert.equal(data.orderInvoiceUploads.length, 0)
  const file = await fetch(`${f.url}/api${base}/${invoice.id}`, { headers: staff })
  assert.equal(file.status, 200)
  assert.equal((await PDFDocument.load(new Uint8Array(await file.arrayBuffer()))).getPageCount(), 1)
  assert.equal((await fetch(`${f.url}/api/receivables/${account.id}/files/${account.attachments[0].id}`, { headers: admin })).status, 200, 'the account has its own copy of the PDF')
  // The browser concludes the OS right after.
  assert.equal((await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', {}, staff)).status, 200)
  assert.equal((await f.request(base, 'GET', undefined, staff)).data.order.concluded, true)

  // The same note again: a possible duplicate, refused until the user chooses.
  const again = await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))
  assert.deepEqual(again.data.items[0].duplicates.map((row) => row.id), [account.id])
  const refused = await f.request(base, 'POST', { notes: [noteOf(again.data.items[0], registered.id, classificationId)] }, staff)
  assert.deepEqual([refused.status, refused.data.duplicate, refused.data.fileId, refused.data.matches.map((row) => row.id)], [409, true, again.data.items[0].file.id, [account.id]])
  assert.match(refused.data.message, /^Possível lançamento duplicado: a NFS-e 2026000000451 pode já estar em REC-/)
  // "Só anexar na OS": the PDF stays on the OS, no account.
  const attached = await f.request(base, 'POST', { notes: [noteOf(again.data.items[0], registered.id, classificationId, { mode: 'attach' })] }, staff)
  assert.equal(attached.status, 201)
  assert.deepEqual([attached.data.items[0].receivableIds, attached.data.items[0].existing.map((row) => row.id), attached.data.invoices.length], [[], [account.id], 2])
  data = await store(f)
  assert.equal(data.receivables.length, 1)
  // "Lançar mesmo assim" posts a second account.
  const third = await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))
  const forced = await f.request(base, 'POST', { notes: [noteOf(third.data.items[0], registered.id, classificationId, { allowDuplicate: true })] }, staff)
  assert.equal(forced.status, 201)
  assert.equal((await store(f)).receivables.length, 2)

  // Cancelar: the note stays on the OS, to download, and does not count; the account is deleted or kept, as answered.
  const act = (id, action, body = {}) => f.request(`${base}/${id}/${action}`, 'POST', body, staff)
  const receipts = async () => (await f.request(`/invoiced-orders/receipts?codes=${os.code}`, 'GET', undefined, staff)).data.orders[os.code]
  const saved = async () => (await store(f)).orders.find((row) => row.code === os.code)
  const deleted = await act(forced.data.items[0].id, 'cancel', { receivables: true })
  assert.deepEqual([deleted.status, deleted.data.deleted, deleted.data.invoices.length], [200, forced.data.items[0].receivableIds, 3])
  assert.equal((await store(f)).receivables.length, 1)
  let cancelled = (await saved()).invoices.find((row) => row.id === forced.data.items[0].id)
  assert.deepEqual([cancelled.cancelledBy, Number.isFinite(Date.parse(cancelled.cancelledAt)), cancelled.receivableIds], ['Funcionária Escritório', true, []])
  assert.match((await saved()).auditEvents.at(-1).details, /^NFS-e 2026000000451 cancelada; conta a receber apagada: REC-\d+\.$/)
  assert.equal((await fetch(`${f.url}/api${base}/${cancelled.id}`, { headers: staff })).status, 200, 'the PDF is still there')
  assert.equal((await act(cancelled.id, 'cancel')).status, 409, 'already cancelled')
  assert.equal((await act(cancelled.id, 'receivable', { note: noteOf(third.data.items[0], registered.id, classificationId) })).data.message, 'Esta NF-e está cancelada. Reative a nota para gerar a conta a receber.')
  const removal = await fetch(`${f.url}/api${base}/${cancelled.id}/remove`, { method: 'POST', headers: { ...staff, 'Content-Type': 'application/json' }, body: '{"file":true}' })
  assert.equal(removal.status, 404, 'a note is never removed')
  // Reativar: it counts again, with its account pending.
  const back = await act(cancelled.id, 'reactivate')
  assert.equal(back.status, 200)
  cancelled = back.data.invoices.find((row) => row.id === cancelled.id)
  assert.deepEqual([cancelled.cancelledAt, cancelled.cancelledBy, cancelled.accounts], [undefined, undefined, []])
  assert.match((await saved()).auditEvents.at(-1).details, /^NFS-e 2026000000451 reativada, sem conta a receber gerada por ela\.$/)
  assert.equal((await act(cancelled.id, 'reactivate')).status, 409, 'not cancelled')
  assert.equal((await act('nada', 'cancel')).status, 404)
  // The account kept: it stays in Contas a Receber and comes back with the note.
  assert.equal((await act(invoice.id, 'cancel', { receivables: false })).status, 200)
  assert.equal((await act(attached.data.items[0].id, 'cancel')).status, 200)
  assert.equal((await act(cancelled.id, 'cancel')).status, 200)
  assert.equal((await store(f)).receivables.length, 1)
  assert.match((await saved()).auditEvents.find((event) => event.details?.includes('mantida')).details, new RegExp(`^NFS-e 2026000000451 cancelada; conta a receber mantida: ${account.id}\\.$`))
  assert.equal(await receipts(), '', 'a cancelled note does not count in Faturado')
  assert.deepEqual(invoiceNumbers(await saved()), [])
  // Finished and billed again: the OS goes to "Faturado".
  const concluded = async () => (await f.request(base, 'GET', undefined, staff)).data.order.concluded
  assert.equal(await concluded(), false)
  const kept = await act(invoice.id, 'reactivate')
  assert.deepEqual([kept.data.concluded, await concluded()], [true, true])
  assert.match((await saved()).auditEvents.at(-1).details, new RegExp(`^NFS-e 2026000000451 reativada, com a conta a receber ${account.id}\\. A OS voltou para “Faturado”\\.$`))
  // Another note still valid: cancelling one of them leaves the OS there.
  assert.deepEqual([(await act(cancelled.id, 'reactivate')).data.concluded, (await act(cancelled.id, 'cancel')).data.returned, await concluded()], [false, false, true])
  assert.deepEqual(kept.data.invoices.find((row) => row.id === invoice.id).accounts.map((row) => row.id), [account.id])
  assert.notEqual(await receipts(), '')
  // An account with a receipt is protected; the note can still be cancelled, keeping it.
  await f.mutateStore((current) => { current.receivables.find((row) => row.id === account.id).receipt = { date: '2026-12-04', finalCents: 157168 } })
  const view = (await f.request(base, 'GET', undefined, staff)).data.invoices.find((row) => row.id === invoice.id)
  assert.match(view.deleteBlock, /Conta com recebimento/)
  assert.equal((await act(invoice.id, 'cancel', { receivables: true })).status, 409, 'an account received is protected')
  assert.equal(await concluded(), true, 'a refused cancellation leaves the OS in Faturado')
  assert.equal((await saved()).invoices.find((row) => row.id === invoice.id).cancelledAt, undefined, 'a refused cancellation changes nothing')
  // The only valid note cancelled (2026-12-18): the OS goes back to "Não faturado", still finished, and can be billed again.
  const alone = await act(invoice.id, 'cancel', { receivables: false })
  assert.deepEqual([alone.status, alone.data.returned, await concluded()], [200, true, false])
  assert.match((await saved()).auditEvents.at(-1).details, /A OS voltou para “Não faturado”\.$/)
  assert.equal((await saved()).operation.status, 'completed')
  assert.equal((await saved()).invoices.length, 3, 'no note ever leaves the OS')
})

test('concluding without NF-e generates nothing and marks the OS; reopening cancels the NF-e and deletes the account as marked', async (t) => {
  const { f, admin, staff, order, read } = await setup(t)
  const os = await order()
  const skipped = await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', { withoutInvoice: true }, staff)
  assert.equal(skipped.status, 200)
  assert.match(skipped.data.event.details, /sem NF-e/)
  let saved = (await store(f)).orders.find((row) => row.code === os.code)
  assert.equal(saved.invoiceSkipped.by, 'Funcionária Escritório')
  assert.equal((await store(f)).receivables?.length || 0, 0)

  // Imported later, from Ver OS: the account is generated and the mark leaves.
  const registered = (await f.request('/clients', 'GET', undefined, admin)).data.items.find((row) => row.document === sampleNfse.document) // registered with the offer
  const classificationId = (await f.request(`/orders/${os.code}/invoices`, 'GET', undefined, staff)).data.classifications.find((item) => item.code === '7.02').id
  const [note] = (await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))).data.items
  assert.equal((await f.request(`/orders/${os.code}/invoices`, 'POST', { notes: [noteOf(note, registered.id, classificationId)] }, staff)).status, 201)
  saved = (await store(f)).orders.find((row) => row.code === os.code)
  assert.equal(saved.invoiceSkipped, undefined)
  assert.equal((await store(f)).receivables.length, 1)

  // Reopened keeping both, then concluded again and reopened with both marked.
  assert.equal((await f.request(`/operations/orders/${os.code}/reopen`, 'POST', { invoices: 'nada' }, admin)).status, 400)
  assert.equal((await f.request(`/operations/orders/${os.code}/reopen`, 'POST', { receivables: 'keep', invoices: 'keep' }, admin)).status, 200)
  assert.deepEqual([(await store(f)).orders.find((row) => row.code === os.code).invoices.length, (await store(f)).receivables.length], [1, 1])
  const blocked = await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))
  assert.equal(blocked.status, 409, 'a reopened OS is not completed')
  await f.request(`/operations/orders/${os.code}/admin-complete`, 'POST', {}, admin)
  const reopened = await f.request(`/operations/orders/${os.code}/reopen`, 'POST', { receivables: 'delete', invoices: 'cancel' }, admin)
  assert.equal(reopened.status, 200)
  assert.match(reopened.data.event.details, /NF-e cancelada: NFS-e 2026000000451/)
  saved = (await store(f)).orders.find((row) => row.code === os.code)
  assert.deepEqual([saved.invoices.length, saved.invoices[0].cancelledBy, (await store(f)).receivables.length], [1, 'Gustavo', 0], 'the note stays, cancelled')
  // Only a cancelled note: concluded without NF-e, the OS is marked; reactivated, the mark leaves.
  await f.request(`/operations/orders/${os.code}/admin-complete`, 'POST', {}, admin)
  assert.equal((await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', { withoutInvoice: true }, staff)).status, 200)
  assert.ok((await store(f)).orders.find((row) => row.code === os.code).invoiceSkipped)
  assert.equal((await f.request(`/orders/${os.code}/invoices/${saved.invoices[0].id}/reactivate`, 'POST', {}, staff)).status, 200)
  saved = (await store(f)).orders.find((row) => row.code === os.code)
  assert.equal(saved.invoiceSkipped, undefined)
  assert.ok(saved.operation.completionAcknowledgedAt, 'already concluded: it stays in Faturado')
})

// A PDF the portal cannot read (2026-11-30): attached anyway and the OS concluded without an account receivable; the
// account is generated later from Ver OS › NF-e ("Gerar conta a receber"), linked to the OS and to that NF-e.
test('an NF-e not read is attached without an account, and its account is generated later', async (t) => {
  const { f, staff, operator, order, read } = await setup(t)
  const os = await order()
  const base = `/orders/${os.code}/invoices`
  const unknown = await read(os.code, 'NF fora do padrão.pdf', await invoicePdf([{ kind: 'other' }]))
  const [pending] = unknown.data.unread
  // Whatever the browser sends, a PDF not read is only attached.
  const attached = await f.request(base, 'POST', { notes: [{ fileId: pending.file.id, unread: true, mode: 'post', clientId: 'x', value: '10' }] }, staff)
  assert.equal(attached.status, 201)
  const [invoice] = attached.data.items
  assert.deepEqual([invoice.unread, invoice.name, invoice.number, invoice.valueCents, invoice.receivableIds, invoice.accounts, invoice.existing], [true, 'NF fora do padrão.pdf', '', 0, [], [], []])
  assert.equal((await store(f)).receivables?.length || 0, 0)
  assert.equal((await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', {}, staff)).status, 200)
  let saved = (await store(f)).orders.find((row) => row.code === os.code)
  assert.equal(saved.invoiceSkipped, undefined, 'it is not "Sem NF-e"')
  assert.equal(saved.auditEvents.find((event) => event.type === 'invoice_added').details, 'NF-e NF fora do padrão.pdf anexada sem leitura (PDF não reconhecido), sem gerar conta a receber.')
  assert.equal((await fetch(`${f.url}/api${base}/${invoice.id}`, { headers: staff })).status, 200)

  // Later: the account typed from the data of the OS, with the PDF attached.
  const info = (await f.request(base, 'GET', undefined, staff)).data
  const classificationId = info.classifications.find((item) => item.code === '7.02').id
  const registered = (await f.request('/clients', 'GET', undefined, staff)).data.items.find((row) => row.document === sampleNfse.document) // registered with the offer
  const note = { clientId: registered.id, documentNumber: '987', issueDate: '2026-11-30', description: `${os.code} · serviço`, value: '1000.00', iss: '', classificationId, installments: [{ dueDate: '2026-12-30', value: '1000.00' }] }
  const later = (id, body, headers = staff) => f.request(`${base}/${id}/receivable`, 'POST', body, headers)
  assert.equal((await later(invoice.id, { note }, operator)).status, 401, 'operators never see the NF-e')
  assert.equal((await later(invoice.id, {})).status, 400)
  assert.equal((await later('nada', { note })).status, 404)
  assert.match((await later(invoice.id, { note: { ...note, documentNumber: '' } })).data.message, /número da nota/)
  const generated = await later(invoice.id, { note })
  assert.equal(generated.status, 201)
  const [id] = generated.data.items
  const view = generated.data.invoices.find((row) => row.id === invoice.id)
  assert.deepEqual([view.number, view.valueCents, view.receivableIds, view.accounts.map((row) => row.id)], ['987', 100000, [id], [id]])
  let data = await store(f)
  const account = data.receivables.find((row) => row.id === id)
  assert.deepEqual([account.origin, account.orderCode, account.valueCents, account.dueDate, account.documentNumber, account.attachments.length, account.attachments[0].name], ['invoice', os.code, 100000, '2026-12-30', '987', 1, 'NF fora do padrão.pdf'])
  saved = data.orders.find((row) => row.code === os.code)
  assert.match(saved.auditEvents.find((event) => event.type === 'invoice_receivable').details, /^NF-e 987: conta a receber REC-\d+ gerada\.$/)
  // Only once per NF-e.
  const twice = await later(invoice.id, { note })
  assert.equal(twice.status, 409)
  assert.match(twice.data.message, /já tem a conta a receber/)

  // A second PDF not read with the same number: a possible duplicate, posted only when confirmed.
  const other = await read(os.code, 'segunda.pdf', await invoicePdf([{ kind: 'other' }]))
  const second = (await f.request(base, 'POST', { notes: [{ fileId: other.data.unread[0].file.id, unread: true }] }, staff)).data.items[0]
  const duplicate = await later(second.id, { note })
  assert.deepEqual([duplicate.status, duplicate.data.duplicate, duplicate.data.matches.map((row) => row.id)], [409, true, [id]])
  assert.equal((await store(f)).receivables.length, 1)
  assert.equal((await later(second.id, { note: { ...note, allowDuplicate: true } })).status, 201)
  data = await store(f)
  assert.equal(data.receivables.length, 2)
})

// Nota de retorno (2026-12-04): an attachment of its own beside the NF-e, kept with its number (read from a DANFE to fill
// the form in), at any moment of the OS, without any account; same people as the NF-e. And the receipts of the block
// "Faturado" of Serviços em andamento.
test('the nota de retorno of an OS: number read from the PDF, kept with the file, removed apart', async (t) => {
  const { f, staff, operator, order } = await setup(t)
  const os = await order({ finish: false })
  const base = `/orders/${os.code}/return-notes`
  const send = async (route, body, headers = staff) => { const response = await fetch(`${f.url}/api${route}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body }); return { status: response.status, data: await response.json().catch(() => ({})) } }
  const danfe = await invoicePdf([sampleNfe])
  assert.equal((await send(`${base}/read?name=retorno.pdf`, danfe, operator)).status, 401, 'operators never see it')
  const read = await send(`${base}/read?name=retorno.pdf`, danfe)
  assert.deepEqual([read.status, read.data.number], [200, '915'], 'digits only, without the zeros on the left')
  assert.deepEqual((await send(`${base}/read?name=foto.jpg`, Buffer.from('não é pdf'))).data, { number: '' })
  assert.equal((await send(`/orders/OS-NADA/return-notes/read?name=r.pdf`, danfe)).status, 404)
  const files = async () => (await f.mutateStore((data) => structuredClone(data))).orders.find((row) => row.code === os.code)
  assert.equal((await files()).returnNotes, undefined, 'reading keeps nothing')

  assert.match((await send(`${base}?name=retorno.pdf&number=`, danfe)).data.message, /Informe o número da nota de retorno/)
  const saved = await send(`${base}?name=retorno.pdf&type=application%2Fpdf&number=${encodeURIComponent(' 915 ')}`, danfe)
  assert.equal(saved.status, 201)
  assert.deepEqual([saved.data.item.number, saved.data.item.name, saved.data.item.uploadedBy, saved.data.item.size], ['915', 'retorno.pdf', 'Funcionária Escritório', danfe.length])
  let stored = await files()
  assert.deepEqual(stored.returnNotes.map((note) => note.number), ['915'])
  assert.equal(stored.auditEvents.at(-1).type, 'return_note_added')
  assert.equal(stored.auditEvents.at(-1).details, 'Nota de retorno 915 anexada (retorno.pdf).')
  const download = await fetch(`${f.url}/api${base}/${saved.data.item.id}`, { headers: staff })
  assert.equal(download.status, 200)
  assert.equal(Buffer.compare(Buffer.from(await download.arrayBuffer()), danfe), 0)

  const removed = await fetch(`${f.url}/api${base}/${saved.data.item.id}`, { method: 'DELETE', headers: staff })
  assert.equal(removed.status, 200)
  stored = await files()
  assert.deepEqual([stored.returnNotes, stored.auditEvents.at(-1).type], [[], 'return_note_removed'])
  assert.equal((await fetch(`${f.url}/api${base}/${saved.data.item.id}`, { headers: staff })).status, 404)

  // The block "Faturado" asks how the accounts of the NF-e are going: nothing to show for an OS without them.
  assert.equal((await f.request(`/invoiced-orders/receipts?codes=${os.code}`, 'GET', undefined, operator)).status, 401)
  assert.deepEqual((await f.request(`/invoiced-orders/receipts?codes=${os.code},OS-NADA`, 'GET', undefined, staff)).data, { orders: { [os.code]: '' } })
})

test('the receipt of the NF-e accounts: received, partial, overdue or open', async () => {
  const { receiptState } = await import('../server/orderInvoices.js')
  const row = (dueDate, extra = {}) => ({ dueDate, ...extra })
  assert.equal(receiptState([]), '')
  assert.equal(receiptState([row('2026-01-01', { inactive: true })]), '')
  assert.equal(receiptState([row('2026-01-01', { receipt: { date: '2026-01-02' } })]), 'received')
  assert.equal(receiptState([row('2026-01-01', { receipt: {} }), row('2999-01-01')]), 'partial')
  assert.equal(receiptState([row('2999-01-01', { partialPaidCents: 100 })]), 'partial')
  assert.equal(receiptState([row('2026-01-01'), row('2999-01-01')]), 'overdue')
  assert.equal(receiptState([row('2999-01-01')]), 'open')
})

// "A NF-e 969 substitui a nota 57?" (2026-12-11, OS-2026-0061): the wrong note cancelled with its account kept (Reabrir OS
// with only "Cancelar a NF-e"); the right note, the same sale, is offered that account instead of a duplicate, and
// Substituir hands it over: number, PDF and classification of the new note, value and due date kept, no account created.
test('a note cancelled with its account kept: the right note replaces it in the account', async (t) => {
  const { f, admin, staff, order, read } = await setup(t)
  const os = await order()
  const base = `/orders/${os.code}/invoices`
  const registered = (await f.request('/clients', 'GET', undefined, admin)).data.items.find((row) => row.document === sampleNfse.document) // registered with the offer
  const classifications = (await f.request(base, 'GET', undefined, staff)).data.classifications
  const services = classifications.find((item) => item.code === '7.02').id, sales = classifications.find((item) => item.code === '7.04').id
  const [wrong] = (await read(os.code, 'NFS 451.pdf', await invoicePdf([sampleNfse]))).data.items
  const first = await f.request(base, 'POST', { notes: [noteOf(wrong, registered.id, services)] }, staff)
  const accountId = first.data.items[0].receivableIds[0]
  await f.request(`/operations/orders/${os.code}/acknowledge-completion`, 'POST', {}, staff)
  // As it happened in the office: reopened cancelling the note and keeping its account, concluded again ('remove' is the page opened before).
  assert.equal((await f.request(`/operations/orders/${os.code}/reopen`, 'POST', { receivables: 'keep', invoices: 'remove' }, admin)).status, 200)
  await f.request(`/operations/orders/${os.code}/admin-complete`, 'POST', {}, admin)

  // Another ISS is not the same sale: the duplicate question of always.
  const [otherIss] = (await read(os.code, 'NFS 453.pdf', await invoicePdf([{ ...sampleNfse, number: '2026000000453', iss: '0,00', net: '1.654,40' }]))).data.items
  const plain = await f.request(base, 'POST', { notes: [noteOf(otherIss, registered.id, services)] }, staff)
  assert.deepEqual([plain.status, plain.data.duplicate, plain.data.replace], [409, true, undefined])
  await f.request(`${base}/discard`, 'POST', { ids: [otherIss.file.id] }, staff)

  const [right] = (await read(os.code, 'NFS 452.pdf', await invoicePdf([{ ...sampleNfse, number: '2026000000452' }]))).data.items
  assert.deepEqual([right.replaces?.id, otherIss.replaces], [accountId, undefined], 'the card says it when the note was read')
  const asked = await f.request(base, 'POST', { notes: [noteOf(right, registered.id, sales)] }, staff)
  assert.equal(asked.status, 409)
  assert.deepEqual(asked.data.replace, { id: accountId, documentNumber: '2026000000451', valueCents: 165440, dueDate: '2026-12-04', installments: 1 }, 'the window asks whether it replaces the note 2026000000451')
  const replaced = await f.request(base, 'POST', { notes: [noteOf(right, registered.id, sales, { mode: 'replace', replaceId: accountId })] }, staff)
  assert.equal(replaced.status, 201, JSON.stringify(replaced.data))
  assert.deepEqual([replaced.data.items[0].receivableIds, replaced.data.items[0].existingReceivableIds], [[accountId], []], 'the account is now this note\'s own')
  let data = await store(f)
  let account = data.receivables.find((row) => row.id === accountId)
  assert.equal(data.receivables.length, 1, 'no account created')
  assert.deepEqual([account.documentNumber, account.classificationId, account.valueCents, account.issCents, account.dueDate, account.attachments.map((file) => file.name)], ['2026000000452', sales, 165440, 8272, '2026-12-04', ['NFS 452.pdf']])
  assert.equal((await fetch(`${f.url}/api/receivables/${accountId}/files/${account.attachments[0].id}`, { headers: admin })).status, 200, 'the PDF of the new note')
  assert.ok(data.receivableEvents.some((row) => row.accountId === accountId && row.type === 'edited' && row.details?.text === `A nota 2026000000451 foi substituída pela NFS-e 2026000000452 na ${os.code}`))
  assert.match(data.orders.find((row) => row.code === os.code).auditEvents.at(-1).details, new RegExp(`^NFS-e 2026000000452 anexada no lugar da nota 2026000000451: a conta a receber ${accountId} passou para esta nota\\.$`))
  // The account is not of the cancelled note anymore: reactivated, it has none.
  const oldNote = data.orders.find((row) => row.code === os.code).invoices.find((row) => row.number === '2026000000451')
  assert.deepEqual([Boolean(oldNote.cancelledAt), oldNote.receivableIds], [true, []])
  // Now the account has its note: the same note again is the duplicate of always, and the replacement is refused.
  const [again] = (await read(os.code, 'NFS 452.pdf', await invoicePdf([{ ...sampleNfse, number: '2026000000452' }]))).data.items
  const twice = await f.request(base, 'POST', { notes: [noteOf(again, registered.id, sales)] }, staff)
  assert.deepEqual([twice.status, twice.data.replace], [409, undefined])
  assert.equal((await f.request(base, 'POST', { notes: [noteOf(again, registered.id, sales, { mode: 'replace', replaceId: accountId })] }, staff)).status, 409)
  await f.request(`${base}/discard`, 'POST', { ids: [again.file.id] }, staff)

  // "Gerar conta a receber" of a PDF attached without one asks the same, and the PDF the replacement put leaves too.
  const replacedNote = replaced.data.items[0].id
  assert.equal((await f.request(`${base}/${replacedNote}/cancel`, 'POST', { receivables: false }, staff)).status, 200, 'cancelled, account kept')
  const unknown = await read(os.code, 'outro.pdf', await invoicePdf([{ kind: 'other' }]))
  const kept = await f.request(base, 'POST', { notes: [{ fileId: unknown.data.unread[0].file.id, unread: true, mode: 'attach' }] }, staff)
  const unread = kept.data.items[0].id
  const later = { clientId: registered.id, documentNumber: '2026000000454', issueDate: '2026-10-20', description: 'Usinagem', value: '1654.40', iss: '82.72', classificationId: sales, installments: [{ dueDate: '2026-12-04', value: '1654.40' }] }
  const laterAsked = await f.request(`${base}/${unread}/receivable`, 'POST', { note: later }, staff)
  assert.deepEqual([laterAsked.status, laterAsked.data.replace?.id, laterAsked.data.replace?.documentNumber], [409, accountId, '2026000000452'])
  const laterReplaced = await f.request(`${base}/${unread}/receivable`, 'POST', { note: { ...later, mode: 'replace', replaceId: accountId } }, staff)
  assert.equal(laterReplaced.status, 201, JSON.stringify(laterReplaced.data))
  data = await store(f)
  account = data.receivables.find((row) => row.id === accountId)
  assert.deepEqual([data.receivables.length, account.documentNumber, account.attachments.map((file) => file.name)], [1, '2026000000454', ['outro.pdf']])
  assert.deepEqual(data.orders.find((row) => row.code === os.code).invoices.find((row) => row.id === unread).receivableIds, [accountId])
  // An account received is not handed over.
  await f.request(`${base}/${unread}/cancel`, 'POST', {}, staff)
  await f.mutateStore((current) => { current.receivables.find((row) => row.id === accountId).receipt = { date: '2026-12-04', finalCents: 157168 } })
  const [afterReceipt] = (await read(os.code, 'NFS 455.pdf', await invoicePdf([{ ...sampleNfse, number: '2026000000455' }]))).data.items
  const received = await f.request(base, 'POST', { notes: [noteOf(afterReceipt, registered.id, sales)] }, staff)
  assert.deepEqual([received.status, received.data.replace], [409, undefined])
})
