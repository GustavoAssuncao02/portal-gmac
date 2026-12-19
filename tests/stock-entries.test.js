import test from 'node:test'
import assert from 'node:assert/strict'
import { createTestDatabase, createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { accessKeyFor, cnpj, supplierNote } from './supplierInvoiceSample.js'

// Entrada de estoque com conta a pagar (2026-12-03).
const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
const supplierDocument = cnpj('112223330001')

async function setup(t) {
  const stock = await createTestDatabase('gmac_test_stock_entries')
  const f = await createWorkflowFixture({ accountsEnv: env, inventoryPool: stock.pool })
  t.after(async () => { await f.close(); await stock.drop() })
  const admin = (await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token
  const call = (token) => (route, method = 'GET', body) => f.request(route, method, body, { Authorization: `Bearer ${token}` })
  const raw = call(admin)
  const api = async (...args) => { const response = await raw(...args); assert.ok(response.status < 400, `${args[1] || 'GET'} ${args[0]}: ${response.status} ${JSON.stringify(response.data)}`); return response.data }
  const steel = (await api('/classifications', 'POST', { name: 'Matéria-prima teste' })).item, office = (await api('/classifications', 'POST', { name: 'Uso e consumo teste' })).item
  const supplier = (await api('/suppliers', 'POST', { name: 'Aços Exemplo', document: supplierDocument })).item
  const material = (await api('/inventory', 'POST', { name: 'Aço 1020', unit: 'kg', quantity: 10, minimum: 2, unitPrice: 2, icon: 'sheet' })).id
  const paper = (await api('/admin-inventory', 'POST', { name: 'Papel A4', unit: 'un', quantity: 1, minimum: 2, unitPrice: 20, icon: 'office' })).id
  const factory = async (id = material) => (await api('/inventory')).items.find((row) => row.id === id), admins = async (id = paper) => (await api('/admin-inventory')).items.find((row) => row.id === id)
  const entry = (body = {}) => ({ finance: 'payable', supplierId: supplier.id, documentNumber: '500', issueDate: '2026-11-24', totalCents: 21000, freightCents: 1000, taxesCents: 0, discountCents: 0, installments: [{ dueDate: '2026-12-24', value: '210.00' }],
    lines: [{ stock: 'factory', materialId: material, name: 'Aço 1020', quantity: 10, totalCents: 15000, classificationId: steel.id }, { stock: 'admin', materialId: paper, name: 'Papel A4', quantity: 2, totalCents: 5000, classificationId: office.id }], ...body })
  return { f, api, raw, call, steel, office, supplier, material, paper, factory, admins, entry }
}

test('one entry puts every material in its stock and creates a single account, divided by classification', async (t) => {
  const { api, raw, steel, office, material, paper, factory, admins, entry, supplier } = await setup(t)
  assert.equal((await raw('/stock-entries', 'POST', entry({ supplierId: '' }))).status, 400, 'a new account needs the supplier')
  assert.equal((await raw('/stock-entries', 'POST', entry({ lines: entry().lines.map((line) => ({ ...line, classificationId: '' })) }))).status, 400, 'and the classification of each material')
  assert.equal((await raw('/stock-entries', 'POST', entry({ lines: [{ ...entry().lines[1], quantity: 1.5 }] }))).status, 400, 'units are whole')
  assert.equal((await raw('/stock-entries', 'POST', entry({ cfop: '9999' }))).status, 400, 'only a registered CFOP')
  assert.equal(Number((await factory()).quantity), 10, 'nothing enters when something is refused')
  assert.equal((await api('/payables')).items.length, 0)

  const created = (await api('/stock-entries', 'POST', entry({ cfop: '1101', lines: entry().lines.map((line, index) => index ? { ...line, cfop: '1556' } : line), clientKey: 'window-1' }))).item
  assert.match(created.id, /^ENT-\d{6}$/)
  // R$ 10 of freight divided by value: 15000 → 750, 5000 → 250.
  assert.deepEqual(created.lines.map((line) => line.costCents), [15750, 5250])
  assert.deepEqual([Number((await factory()).quantity), Number((await factory()).unitPrice)], [20, 8.88], '(10 × 2,00 + 157,50) / 20')
  assert.deepEqual([Number((await admins()).quantity)], [3])
  const [account, ...others] = (await api('/payables')).items
  assert.equal(others.length, 0, 'one account for the whole note')
  assert.deepEqual([account.valueCents, account.documentNumber, account.issueDate, account.dueDate, account.supplierId, account.stockEntryId, account.cfopText], [21000, '500', '2026-11-24', '2026-12-24', supplier.id, created.id, '1101, 1556'])
  assert.deepEqual(account.classificationSplit.map((part) => [part.classificationId, part.valueCents]), [[steel.id, 15750], [office.id, 5250]])
  assert.match(account.description, /Aço 1020, Papel A4/)
  // The same window sent again is the same entry.
  assert.equal((await api('/stock-entries', 'POST', entry({ clientKey: 'window-1' }))).item.id, created.id)
  assert.equal((await api('/payables')).items.length, 1)

  // Each stock lists the entry; the opening balances show as entries without an account.
  // The clock of the database may differ from the one of the portal in the tests: the entries first, whatever the order.
  const entriesFirst = (rows) => [...rows].sort((left, right) => Number(left.id === null) - Number(right.id === null))
  const listed = entriesFirst((await api('/stock-entries?stock=factory')).items)
  assert.deepEqual(listed.map((row) => [row.id, row.accounts.map((item) => item.id), row.lines[0].opening || false]), [[created.id, [account.id], false], [null, [], true]])
  assert.deepEqual(entriesFirst((await api(`/stock-entries?stock=admin&material=${paper}`)).items).map((row) => row.id), [created.id, null])
  // The next note of the supplier brings what was chosen before.
  const options = await api('/stock-entries/options')
  assert.deepEqual(options.memory.find((row) => row.stock === 'admin'), { supplierId: supplier.id, stock: 'admin', materialId: paper, classificationId: office.id, cfop: '1556', noteCfop: '1101' })
  assert.ok(options.materials.some((row) => row.stock === 'factory' && row.id === material))
})

test('new materials typed in the entry are registered once, and a note that does not close keeps its total', async (t) => {
  const { api, steel, entry } = await setup(t)
  const line = { stock: 'factory', name: 'Barra chata 1/2', icon: 'bar', unit: 'm', quantity: 2, totalCents: 4000, classificationId: steel.id }
  const created = (await api('/stock-entries', 'POST', entry({ freightCents: 0, totalCents: 10000, installments: [{ dueDate: '2026-12-10', value: '50.00' }, { dueDate: '2027-01-10', value: '50.00' }], lines: [line, { ...line, name: 'BARRA CHATA 1/2', quantity: 1, totalCents: 2000 }] }))).item
  assert.equal(created.differenceCents, 4000)
  const items = (await api('/inventory')).items.filter((row) => row.name.toLowerCase() === 'barra chata 1/2')
  assert.deepEqual(items.map((row) => [row.unit, Number(row.quantity), Number(row.unitPrice)]), [['m', 3, 20]])
  const accounts = (await api('/payables')).items
  assert.deepEqual(accounts.map((row) => [row.valueCents, row.installmentNumber, row.installmentCount, row.stockEntryId]), [[5000, 1, 2, created.id], [5000, 2, 2, created.id]], 'the account is the total of the note')
})

test('the same note warns before being posted again', async (t) => {
  const { api, raw, entry } = await setup(t)
  const first = (await api('/stock-entries', 'POST', entry())).item
  const again = await raw('/stock-entries', 'POST', entry({ documentNumber: '000.500', installments: [{ dueDate: '2027-01-20', value: '210.00' }] }))
  assert.deepEqual([again.status, again.data.duplicate, again.data.note], [409, true, true])
  assert.match(again.data.message, new RegExp(`A nota 000.500 deste fornecedor está em Contas a Pagar \\(${first.accounts[0].id}\\) e já entrou no estoque \\(${first.id}\\)`))
  const typed = (await api('/stock-entries', 'POST', entry({ documentNumber: '000.500', allowDuplicate: true }))).item
  assert.deepEqual([typed.accounts.length, typed.documentNumber], [1, '500'], 'the number of the note keeps only its digits, without the zeros on the left')
  assert.equal((await api('/stock-entries', 'POST', entry({ documentNumber: '501', finance: 'none' }))).item.accounts.length, 0, 'without account')
})

test('the account of an entry cannot be deleted; Desfazer entrada takes the material out and asks about the account', async (t) => {
  const { api, raw, factory, admins, entry } = await setup(t)
  const { id, accounts: [account] } = (await api('/stock-entries', 'POST', entry())).item
  const refused = await raw(`/payables/${account.id}`, 'DELETE')
  assert.equal(refused.status, 409); assert.match(refused.data.message, new RegExp(id))
  assert.equal((await api(`/payables/${account.id}`)).canDelete, false)
  const preview = (await api('/payables/bulk', 'POST', { action: 'delete', ids: [account.id], preview: true })).preview
  assert.equal(preview.allowed?.length ?? preview.count ?? 0, 0, 'nor in bulk')
  // Editing keeps the link.
  const row = (await api(`/payables/${account.id}`)).item
  await api(`/payables/${account.id}`, 'PUT', { supplierId: row.supplierId, classificationId: row.classificationId, classificationSplit: row.classificationSplit.map((part) => ({ classificationId: part.classificationId, value: (part.valueCents / 100).toFixed(2) })), description: 'Corrigida', documentNumber: '500', issueDate: row.issueDate, dueDate: row.dueDate, value: '210.00', kind: 'installment', count: 2, installments: [{ value: '110.00', dueDate: '2026-12-24' }, { value: '100.00', dueDate: '2027-01-24' }] })
  assert.deepEqual((await api('/payables')).items.map((item) => item.stockEntryId), [id, id])
  // Part of the material already left: it cannot be undone.
  await api(`/inventory/${(await factory()).id}/movements`, 'POST', { type: 'exit', quantityKg: 15 })
  const blocked = await raw(`/stock-entries/${id}/undo`, 'POST', { deleteAccounts: true })
  assert.equal(blocked.status, 409); assert.match(blocked.data.message, /Aço 1020 tem 5 kg no estoque e esta entrada foi de 10 kg/)
  assert.equal(Number((await admins()).quantity), 3, 'nothing is undone by halves')
  await api(`/inventory/${(await factory()).id}/movements`, 'POST', { type: 'entry', quantityKg: 15, unitPrice: 2 })
  const undone = (await api(`/stock-entries/${id}/undo`, 'POST', { deleteAccounts: true })).item
  assert.deepEqual([undone.undone.byName, undone.undone.removed.length, undone.accounts.length], ['Gustavo', 2, 0])
  assert.deepEqual([Number((await factory()).quantity), Number((await admins()).quantity), Number((await admins()).unitPrice)], [10, 1, 20])
  assert.equal((await api('/payables')).items.length, 0)
  assert.equal((await raw(`/stock-entries/${id}/undo`, 'POST', {})).status, 409, 'once')

  // Answering "no", the account stays without the link, and then it can be deleted.
  const second = (await api('/stock-entries', 'POST', entry())).item
  await api(`/stock-entries/${second.id}/undo`, 'POST', { deleteAccounts: false })
  const kept = (await api('/payables')).items[0]
  assert.equal(kept.stockEntryId, undefined)
  await api(`/payables/${kept.id}`, 'DELETE')

  // Already paid (even one installment): it never goes.
  const third = (await api('/stock-entries', 'POST', entry({ installments: [{ dueDate: '2026-12-10', value: '110.00' }, { dueDate: '2027-01-10', value: '100.00' }] }))).item
  await api(`/payables/${third.accounts[0].id}/pay`, 'POST', { date: '2026-12-01', method: 'pix' })
  assert.equal((await api('/stock-entries?stock=factory')).items.find((item) => item.id === third.id).settled, true)
  await api(`/stock-entries/${third.id}/undo`, 'POST', { deleteAccounts: true })
  assert.deepEqual((await api('/payables')).items.map((item) => item.stockEntryId), [undefined, undefined])
  const history = (await api(`/payables/${third.accounts[0].id}`)).history
  assert.ok(history.some((event) => event.details?.text === `Entrada do estoque ${third.id} desfeita: a conta ficou sem vínculo`))
})

test('already posted: the entry links the account (with its installments), unlinks by hand, and never two entries', async (t) => {
  const { api, raw, steel, supplier, entry } = await setup(t)
  const bills = (await api('/payables', 'POST', { supplierId: supplier.id, classificationId: steel.id, issueDate: '2026-10-22', value: '210.00', dueDate: '2026-11-19', kind: 'installment', count: 2, documentNumber: '500', installments: [{ value: '105.00', dueDate: '2026-11-19' }, { value: '105.00', dueDate: '2026-12-03' }] })).items
  const linked = (await api('/stock-entries', 'POST', entry({ finance: 'linked', payableIds: [bills[0].id] }))).item
  assert.deepEqual(linked.accounts.map((row) => row.id), bills.map((row) => row.id), 'every installment goes together')
  assert.equal((await api('/payables')).items.length, 2, 'no second account')
  assert.equal((await raw('/stock-entries', 'POST', entry({ documentNumber: '777', finance: 'linked', payableIds: [bills[1].id] }))).status, 409)
  const free = (await api(`/stock-entries/${linked.id}/unlink`, 'POST', {})).item
  assert.deepEqual([free.finance, free.accounts.length], ['none', 0])
  assert.deepEqual((await api(`/stock-entries/${linked.id}/link`, 'POST', { payableIds: [bills[1].id] })).item.accounts.length, 2)
  // An account created by the entry is not unlinked by hand.
  const own = (await api('/stock-entries', 'POST', entry({ documentNumber: '900' }))).item
  assert.equal((await raw(`/stock-entries/${own.id}/unlink`, 'POST', {})).status, 409)
})

test('already paid goes to the Tesouraria; an entry without account gets one later, new or from a plain movement', async (t) => {
  const { api, raw, steel, supplier, material, entry } = await setup(t)
  const paid = (await api('/stock-entries', 'POST', entry({ finance: 'treasury', date: '2026-12-01', method: 'card' }))).item
  const account = (await api('/payables')).items[0]
  assert.deepEqual([account.treasury, account.status, account.payment.method, account.stockEntryId, paid.settled], [true, 'paid', 'card', paid.id, true])
  const none = (await api('/stock-entries', 'POST', entry({ documentNumber: '600', finance: 'none', supplierId: '' }))).item
  const bill = { supplierId: supplier.id, classificationId: steel.id, description: 'Compra', documentNumber: '600', issueDate: '2026-12-01', dueDate: '2026-12-30', value: '210.00', kind: 'normal' }
  const made = await api(`/stock-entries/${none.id}/payable`, 'POST', bill)
  assert.deepEqual([made.items[0].stockEntryId, made.entry.supplierName, made.entry.finance], [none.id, 'Aços Exemplo', 'payable'])
  assert.equal((await raw(`/stock-entries/${none.id}/payable`, 'POST', { ...bill, allowDuplicate: true })).status, 409, 'one account per entry')
  // "Adicionar material" makes a plain movement: it is listed without account and can get one, then undone.
  const moved = await api(`/inventory/${material}/movements`, 'POST', { type: 'entry', quantityKg: 4, unitPrice: 5 })
  const ref = `factory:${moved.movementId}`
  assert.equal((await api('/stock-entries?stock=factory')).items.find((row) => row.ref === ref).accounts.length, 0)
  const later = await api(`/stock-entries/${ref}/payable`, 'POST', { ...bill, documentNumber: '601', value: '20.00', dueDate: '2026-12-31' })
  assert.deepEqual([later.entry.lines[0].quantity, later.entry.source], [4, 'movement'])
  assert.equal((await api('/stock-entries?stock=factory')).items.filter((row) => row.ref === ref || row.id === later.entry.id).length, 1, 'shown once')
  const undone = (await api(`/stock-entries/${later.entry.id}/undo`, 'POST', { deleteAccounts: true })).item
  assert.deepEqual(undone.undone.removed, [later.items[0].id])
})

test('a material request of an OS is received by the same entry and comes back when it is undone', async (t) => {
  const { f, api, raw, steel, factory, entry } = await setup(t)
  const offer = (await api('/offers', 'POST', { ...offerDraft, service: 'Eixo' })).item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'bronze', name: 'Bronze TM23', unit: 'kg', quantity: 20, unitPrice: 6, stockStatus: 'missing', stockAvailable: 0, purchaseQuantity: 20 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await api(`/offers/${offer.id}/finish`, 'POST', {})
  await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offer.deadline, materials: 120, labor: 200, serviceValue: 320, margin: 50, discount: 0, osValue: 480 } })
  const order = (await api(`/offers/${offer.id}/accept`, 'POST')).item, requestId = `${offer.id}-bronze`
  const line = { stock: 'factory', name: 'Bronze TM23', icon: 'bar', unit: 'kg', quantity: 25, totalCents: 16250, classificationId: steel.id, materialRequestId: requestId, receiptId: 'r1' }
  const created = (await api('/stock-entries', 'POST', entry({ freightCents: 0, totalCents: 16250, installments: [{ dueDate: '2026-12-24', value: '162.50' }], lines: [line] }))).item
  assert.equal(created.lines[0].orderCode, order.code)
  const bronze = async () => (await api('/inventory')).items.find((row) => row.name === 'Bronze TM23')
  assert.equal(Number((await bronze()).quantity), 5, '20 of the 25 kg went straight to the table of the OS (Separado)')
  const account = (await api('/payables')).items[0]
  assert.deepEqual([account.orderCode, account.materialRequestId], [order.code, requestId], 'a purchase made only for the OS stays on it')
  const costs = async () => (await api(`/payables/order-costs/${order.code}`)).item
  assert.deepEqual([(await costs()).materialCostCents, (await costs()).extraCostCents], [13000, 0], 'counted once, at the price paid')
  assert.equal((await raw('/stock-entries', 'POST', entry({ documentNumber: '9', lines: [{ ...line, receiptId: 'r2' }] }))).status, 409, 'nothing pending any more')

  await api(`/stock-entries/${created.id}/undo`, 'POST', { deleteAccounts: true })
  assert.equal(Number((await bronze()).quantity), 0)
  assert.equal((await costs()).materialCostCents, 12000, 'back to the estimate')
  const saved = (await api('/operations/orders')).items.find((row) => row.code === order.code).resources.materials[0]
  assert.deepEqual([saved.purchaseQuantity, saved.inventoryConsumedQuantity, saved.stockStatus, saved.requestReceipt], [20, 0, 'missing', undefined])
  // And the request can be received again.
  const again = (await api('/stock-entries', 'POST', entry({ documentNumber: '501', freightCents: 0, totalCents: 14000, finance: 'none', lines: [{ ...line, quantity: 20, totalCents: 14000, receiptId: 'r3' }] }))).item
  assert.equal((await costs()).materialCostCents, 14000)
  await f.mutateStore((store) => { const row = store.orders.find((item) => item.code === order.code); row.operation = { ...(row.operation || {}), status: 'completed' } })
  assert.equal((await raw(`/stock-entries/${again.id}/undo`, 'POST', {})).status, 409, 'not after the OS is concluded')
  assert.ok(await factory())
})

test('a purchase that had gone straight to its OS (until 2026-12-18) still comes back when the entry is undone', async (t) => {
  const { f, api, steel, entry } = await setup(t)
  const offer = (await api('/offers', 'POST', { ...offerDraft, service: 'Eixo' })).item
  await api(`/offers/${offer.id}/resources`, 'PUT', { materials: [{ id: 'bronze', name: 'Bronze TM23', unit: 'kg', quantity: 20, unitPrice: 6, stockStatus: 'missing', stockAvailable: 0, purchaseQuantity: 20 }], laborEntries: [], kind: 'service', stages: ['turning'] })
  await api(`/offers/${offer.id}/finish`, 'POST', {})
  await api(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', deadline: offer.deadline, materials: 120, labor: 200, serviceValue: 320, margin: 50, discount: 0, osValue: 480 } })
  const order = (await api(`/offers/${offer.id}/accept`, 'POST')).item
  const line = { stock: 'factory', name: 'Bronze TM23', icon: 'bar', unit: 'kg', quantity: 20, totalCents: 13000, classificationId: steel.id, materialRequestId: `${offer.id}-bronze`, receiptId: 'r1' }
  const created = (await api('/stock-entries', 'POST', entry({ freightCents: 0, totalCents: 13000, finance: 'none', lines: [line] }))).item
  const bronze = async () => (await api('/inventory')).items.find((row) => row.name === 'Bronze TM23')
  // As the previous version left it: the 20 kg out of the stock, with the OS, and no table.
  assert.equal(Number((await bronze()).quantity), 0)
  await f.mutateStore((store) => {
    store.separations = []
    for (const source of [...store.offers, ...store.orders]) for (const material of source.resources?.materials || []) {
      delete material.pricedQuantity; delete material.pricedCost
      Object.assign(material, { inventoryConsumedQuantity: 20, inventoryConsumedCost: 130, stockAvailable: 20 })
      for (const receipt of [...material.requestReceipts, material.requestReceipt]) { delete receipt.paidUnitPrice; delete receipt.tableQuantity; receipt.allocatedQuantity = 20; receipt.result = { ...receipt.result, allocatedQuantity: 20, allocatedUnitPrice: 6.5 } }
    }
  })
  const costs = async () => (await api(`/payables/order-costs/${order.code}`)).item
  assert.equal((await costs()).materialCostCents, 13000)
  await api(`/stock-entries/${created.id}/undo`, 'POST', {})
  assert.equal(Number((await bronze()).quantity), 0)
  assert.equal((await costs()).materialCostCents, 12000, 'back to the estimate')
  const saved = (await api('/operations/orders')).items.find((row) => row.code === order.code).resources.materials[0]
  assert.deepEqual([saved.purchaseQuantity, saved.inventoryConsumedQuantity, saved.stockStatus, saved.requestReceipt], [20, 0, 'missing', undefined])
})

test('administrative staff generate the account from the stock, but do not link, unlink or undo', async (t) => {
  const { f, api, call, entry, steel, supplier } = await setup(t)
  await api('/employees', 'POST', { name: 'Jessica Teste', cpf: '98765432100', email: 'jessica@exemplo.com', birthDate: '1990-01-01', type: 'administrative', password: 'senha-forte-1', sectorIds: [], identification: '' })
  const token = (await f.request('/auth/login', 'POST', { cpf: '98765432100', password: 'senha-forte-1' })).data.token
  const staff = call(token)
  assert.deepEqual([(await staff('/stock-entries/options')).data.canLink, (await staff('/stock-entries?stock=factory')).data.canManage], [false, false])
  const made = await staff('/stock-entries', 'POST', entry({ documentNumber: '1' }))
  assert.deepEqual([made.status, made.data.item.accounts.length], [201, 1])
  const none = (await staff('/stock-entries', 'POST', entry({ documentNumber: '2', finance: 'none' }))).data.item
  const [bill] = (await api('/payables', 'POST', { supplierId: supplier.id, classificationId: steel.id, issueDate: '2026-10-22', value: '10.00', dueDate: '2026-11-19', kind: 'normal' })).items
  assert.equal((await staff('/stock-entries', 'POST', entry({ documentNumber: '3', finance: 'linked', payableIds: [bill.id] }))).status, 403)
  for (const [route, body] of [[`/stock-entries/${none.id}/link`, { payableIds: [bill.id] }], [`/stock-entries/${none.id}/unlink`, {}], [`/stock-entries/${none.id}/undo`, {}]]) assert.equal((await staff(route, 'POST', body)).status, 403, route)
  assert.equal((await staff(`/stock-entries/${none.id}/payable`, 'POST', { supplierId: supplier.id, classificationId: steel.id, issueDate: '2026-12-01', dueDate: '2026-12-30', value: '210.00', kind: 'normal', documentNumber: '2' })).status, 201, 'generates it later too')
  assert.equal((await staff('/payables')).data.items.length, 0, 'without access to Contas a Pagar')
  assert.equal((await staff(`/payables/${bill.id}`)).status, 403)
  assert.equal((await f.request('/stock-entries')).status, 401)
})

test('the note is read from the PDF and nothing is saved', async (t) => {
  const { f, api, supplier, entry } = await setup(t)
  const pdf = await supplierNote({ key: accessKeyFor({ document: supplierDocument, number: 500 }), number: '500', dues: [['22/12/2026', '500,00']] })
  const read = async (bytes) => { const response = await fetch(`${f.url}/api/supplier-invoices/read?name=nota.pdf`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/octet-stream' }, body: bytes }); return { status: response.status, data: await response.json() } }
  const { data } = await read(pdf)
  assert.deepEqual([data.items[0].supplierId, data.items[0].documentNumber, data.items[0].installments, data.items[0].repeated], [supplier.id, '500', [{ dueDate: '2026-12-22', valueCents: 50000 }], null])
  assert.equal((await api('/payables')).items.length, 0)
  assert.equal((await read(Buffer.from('texto'))).status, 400)
  const created = (await api('/stock-entries', 'POST', entry())).item
  assert.deepEqual((await read(pdf)).data.items[0].repeated.payableIds, [created.accounts[0].id])
})

test('the PDF of the note goes to the entry and to the account', async (t) => {
  const { f, api, entry } = await setup(t)
  const upload = await (await fetch(`${f.url}/api/payables/uploads?name=nota.pdf&type=application/pdf`, { method: 'POST', headers: { Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf: env.DEMO_ADMIN_CPF, password: env.DEMO_ADMIN_PASSWORD })).data.token}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('%PDF-1.4 nota') })).json()
  const created = (await api('/stock-entries', 'POST', entry({ fileIds: [upload.item.id] }))).item
  assert.deepEqual(created.files.map((file) => file.name), ['nota.pdf'])
  assert.deepEqual((await api(`/payables/${created.accounts[0].id}`)).item.attachments.map((file) => file.name), ['nota.pdf'])
  const response = await fetch(`${f.url}/api/stock-entries/${created.id}/files/${upload.item.id}`, { headers: f.admin })
  assert.equal(await response.text(), '%PDF-1.4 nota')
})

test('CFOP: the list is kept in Cadastros and is optional in Contas a Pagar and in the Tesouraria', async (t) => {
  const { api, raw, steel, supplier } = await setup(t)
  const list = (await api('/cfops')).items
  assert.ok(list.length >= 12 && list.some((row) => row.name === '1101' && /industrializa/.test(row.description)))
  assert.equal((await raw('/cfops', 'POST', { name: '110', description: 'curto' })).status, 400)
  assert.equal((await raw('/cfops', 'POST', { name: '5101', description: 'de saída' })).status, 400)
  assert.equal((await raw('/cfops', 'POST', { name: '1101', description: 'repetido' })).status, 409)
  await api('/cfops', 'POST', { name: '1933', description: 'Serviço com ISS' })
  const bill = { supplierId: supplier.id, classificationId: steel.id, issueDate: '2026-12-01', dueDate: '2026-12-30', value: '10.00', kind: 'normal' }
  const [plain] = (await api('/payables', 'POST', bill)).items
  assert.equal(plain.cfop, null)
  const [coded] = (await api('/payables', 'POST', { ...bill, dueDate: '2026-12-31', cfop: '1933' })).items
  assert.equal(coded.cfop, '1933')
  assert.equal((await raw('/payables', 'POST', { ...bill, value: '11.00', cfop: '1999' })).status, 400)
  const [paid] = (await api('/payables', 'POST', { ...bill, treasury: true, date: '2026-12-01', method: 'pix', cfop: '1653' })).items
  assert.equal(paid.cfop, '1653')
  // A code removed from the list stays in the accounts that use it, also when they are edited; a form without the field keeps it.
  await api(`/cfops/${(await api('/cfops')).items.find((row) => row.name === '1933').id}`, 'DELETE')
  await api(`/payables/${coded.id}`, 'PUT', { ...bill, dueDate: '2026-12-31', description: 'editada', cfop: '1933' })
  await api(`/payables/${coded.id}`, 'PUT', { ...bill, dueDate: '2026-12-31', description: 'editada de novo' })
  assert.equal((await api(`/payables/${coded.id}`)).item.cfopText, '1933')
  await api(`/payables/${coded.id}`, 'PUT', { ...bill, dueDate: '2026-12-31', cfop: '' })
  assert.equal((await api(`/payables/${coded.id}`)).item.cfop, null)
})
