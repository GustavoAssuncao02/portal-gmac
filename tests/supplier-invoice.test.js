import test from 'node:test'
import assert from 'node:assert/strict'
import { bankSlip, readSupplierInvoices, validAccessKey } from '../server/supplierInvoice.js'
import { accessKeyFor, blankPdf, cnpj, supplierNote } from './supplierInvoiceSample.js'

// Leitor das notas de fornecedor: what is found by its label is filled in; what is not stays blank.
const document = cnpj('112223330001'), key = accessKeyFor({ document, number: 133550 })

test('a DANFE gives supplier, number, dates, values and due dates, in the three layouts', async () => {
  assert.ok(validAccessKey(key)); assert.ok(!validAccessKey(key.replace(/.$/, (digit) => String((Number(digit) + 1) % 10))))
  const [one] = await readSupplierInvoices(await supplierNote({ key, number: '133550', dues: [['22/12/26', '500,00']] }))
  assert.deepEqual([one.supplierName, one.supplierDocument, one.supplierUf, one.documentNumber, one.issueDate, one.totalCents, one.productsCents], ['AÇOS EXEMPLO LTDA', document, 'BA', '133550', '2026-11-24', 50000, 50000])
  assert.deepEqual(one.installments, [{ dueDate: '2026-12-22', valueCents: 50000 }])
  assert.deepEqual(one.warnings, [])
  const dues = [['19/11/2026', '646,33'], ['03/12/2026', '646,33'], ['17/12/2026', '646,34']]
  for (const layout of ['under', 'rows', 'words']) {
    const [note] = await readSupplierInvoices(await supplierNote({ key, number: '133550', dues, products: '1.900,00', freight: '30,00', ipi: '19,00', discount: '10,00', total: '1.939,00', layout }))
    assert.deepEqual(note.installments, dues.map(([date, value]) => ({ dueDate: date.split('/').reverse().join('-'), valueCents: Number(value.replace(/\D/g, '')) })), layout)
    assert.deepEqual([note.totalCents, note.productsCents, note.freightCents, note.taxesCents, note.discountCents], [193900, 190000, 3000, 1900, 1000], layout)
  }
})

test('the state of the supplier comes from the key, and a tax that does not close never spoils the cost', async () => {
  const other = accessKeyFor({ state: '35', document, number: 7 })
  const [note] = await readSupplierInvoices(await supplierNote({ key: other, number: '7', products: '400,00', freight: '30,00', total: '500,00' }))
  assert.deepEqual([note.supplierUf, note.documentNumber, note.freightCents, note.taxesCents, note.discountCents], ['SP', '7', 0, 10000, 0], 'what is missing to the total goes whole to the taxes box')
  assert.deepEqual(note.installments, [])
})

test('the bank slip of the same PDF tells the due date only when the note has none', async () => {
  const slip = '00190.00009 01234.567890 01234.567890 1 16680000050000'
  assert.deepEqual(bankSlip(slip), { dueDate: '2026-12-22', valueCents: 50000 })
  const [without] = await readSupplierInvoices(await supplierNote({ key, number: '133550', slip }))
  assert.deepEqual(without.installments, [{ dueDate: '2026-12-22', valueCents: 50000 }])
  const [withDue] = await readSupplierInvoices(await supplierNote({ key, number: '133550', dues: [['30/12/2026', '500,00']], slip }))
  assert.deepEqual(withDue.installments, [{ dueDate: '2026-12-30', valueCents: 50000 }])
})

test('a PDF that is not a note comes back blank, to be filled in by hand', async () => {
  const [note] = await readSupplierInvoices(await blankPdf())
  assert.deepEqual([note.documentNumber, note.supplierDocument, note.totalCents, note.installments.length], ['', '', null, 0])
  assert.match(note.warnings[0], /Preencha os dados/)
  await assert.rejects(readSupplierInvoices(Buffer.from('não é pdf')), /abrir o arquivo como PDF/)
})
