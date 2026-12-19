import test from 'node:test'
import assert from 'node:assert/strict'
import { awaitingInvoice, byLongestWait, invoicedAt, invoiceWait, recentlyInvoiced } from '../src/invoiceWaiting.js'

// "Não faturado" (2026-11-27): how long an OS has been waiting since its production was completed (days in Bahia),
// yellow from 5 days and red from 10, the one waiting longest first.
const order = (code, completedAt, status = 'completed') => ({ code, operation: { status, completedAt } })

test('the waiting counts whole days in Bahia, with the colors of 5 and 10 days', () => {
  const today = '2026-11-27'
  assert.deepEqual(invoiceWait(order('A', '2026-11-27T10:00:00Z'), today), { days: 0, label: 'hoje', tone: 'ok' })
  assert.deepEqual(invoiceWait(order('A', '2026-11-26T12:00:00Z'), today), { days: 1, label: 'há 1 dia', tone: 'ok' })
  // 23:50 of 26/11 in Bahia is already 27/11 in UTC: one day, not "hoje".
  assert.equal(invoiceWait(order('A', '2026-11-27T02:50:00Z'), today).days, 1)
  assert.deepEqual([invoiceWait(order('A', '2026-11-23T12:00:00Z'), today).tone, invoiceWait(order('A', '2026-11-22T12:00:00Z'), today).tone], ['ok', 'warn'])
  assert.deepEqual([invoiceWait(order('A', '2026-11-18T12:00:00Z'), today).tone, invoiceWait(order('A', '2026-11-17T12:00:00Z'), today)], ['warn', { days: 10, label: 'há 10 dias', tone: 'late' }])
  assert.equal(invoiceWait(order('A', ''), today), null)
})

test('the block takes the completed OS, the one waiting longest first', () => {
  assert.equal(awaitingInvoice(order('A', '2026-11-27T10:00:00Z')), true)
  assert.equal(awaitingInvoice(order('A', '', 'finalizing')), false)
  const rows = [order('OS-2026-0003', '2026-11-26T12:00:00Z'), order('OS-2026-0001', ''), order('OS-2026-0002', '2026-11-20T12:00:00Z'), order('OS-2026-0004', '2026-11-26T12:00:00Z')]
  assert.deepEqual(byLongestWait(rows).map((row) => row.code), ['OS-2026-0002', 'OS-2026-0003', 'OS-2026-0004', 'OS-2026-0001'])
})

// "Faturado" (2026-12-04): the OS concluded in the last 30 days (Bahia), by the day the first NF-e was attached, else the
// day it was concluded without NF-e, else its conclusion; the last one invoiced first.
test('the block Faturado takes the OS concluded in the last 30 days, the last one invoiced first', () => {
  const concluded = (code, acknowledged, extra = {}) => ({ code, operation: { status: 'completed', completedAt: '2026-10-01T12:00:00Z', completionAcknowledgedAt: acknowledged }, ...extra })
  const now = Date.parse('2026-12-04T15:00:00Z')
  const withNotes = concluded('OS-A', '2026-12-03T12:00:00Z', { invoices: [{ uploadedAt: '2026-12-03T12:05:00Z' }, { uploadedAt: '2026-11-20T12:00:00Z' }] })
  assert.equal(invoicedAt(withNotes), Date.parse('2026-11-20T12:00:00Z'), 'the first NF-e attached')
  // Cancelled notes (2026-12-18) do not count: the next valid one or, without any, the conclusion.
  const [late, early] = withNotes.invoices, cancelledAt = '2026-12-18T12:00:00Z'
  assert.equal(invoicedAt({ ...withNotes, invoices: [late, { ...early, cancelledAt }] }), Date.parse('2026-12-03T12:05:00Z'))
  assert.equal(invoicedAt({ ...withNotes, invoices: [{ ...late, cancelledAt }, { ...early, cancelledAt }] }), Date.parse('2026-12-03T12:00:00Z'))
  const skipped = concluded('OS-B', '2026-12-01T12:00:00Z', { invoiceSkipped: { at: '2026-12-02T12:00:00Z' } })
  assert.equal(invoicedAt(skipped), Date.parse('2026-12-02T12:00:00Z'))
  assert.equal(invoicedAt(concluded('OS-C', '2026-11-30T12:00:00Z')), Date.parse('2026-11-30T12:00:00Z'))
  const rows = [
    withNotes, skipped, concluded('OS-C', '2026-11-30T12:00:00Z'),
    concluded('OS-EDGE', '2026-11-04T13:00:00Z'), // 04/11 in Bahia: the 30th day before 04/12, still in
    concluded('OS-OLD', '2026-11-04T02:00:00Z'), // 03/11 at 23:00 in Bahia: out
    { code: 'OS-WAITING', operation: { status: 'completed', completedAt: '2026-12-04T12:00:00Z' } }, // not concluded yet
    { code: 'OS-RUNNING', operation: { status: 'running' } },
  ]
  assert.deepEqual(recentlyInvoiced(rows, now).map((row) => row.code), ['OS-B', 'OS-C', 'OS-A', 'OS-EDGE'])
})
