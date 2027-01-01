import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { configureStore, copyData, derive, ensureLists, importJsonStore, mutateStore, peek, readStore } from '../server/store.js'
import { employeesWithActivity } from '../server/employeeAccess.js'
import { createTestDatabase } from './workflowFixture.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const database = await createTestDatabase('gmac_test_store')
await configureStore(database.pool)
test.after(() => database.drop())

const rows = async (table) => (await database.pool.query(`SELECT record_key AS id, data FROM \`${table}\` ORDER BY position`))[0].map((row) => [row.id, JSON.parse(row.data)])

test('collections become one table each; only changed rows are written and order is kept', async () => {
  await mutateStore((store) => { store.payableEvents = [{ id: 'b', at: 1 }, { id: 'c', at: 2 }]; store.orders = [{ code: 'OS-1' }]; store.payableSequence = 7 })
  assert.deepEqual(await rows('portal_payable_events'), [['b', { id: 'b', at: 1 }], ['c', { id: 'c', at: 2 }]])
  assert.deepEqual(await rows('portal_orders'), [['OS-1', { code: 'OS-1' }]], 'OS are keyed by their code')
  const [[before]] = await database.pool.query("SELECT updated_at AS at FROM portal_payable_events WHERE record_key = 'c'")
  await new Promise((resolve) => setTimeout(resolve, 20))
  await mutateStore((store) => { store.payableEvents.unshift({ id: 'a', at: 0 }); store.payableEvents.splice(2, 0, { id: 'b2', at: 1.5 }); store.payableEvents[0].at = -1 })
  const [[after]] = await database.pool.query("SELECT updated_at AS at FROM portal_payable_events WHERE record_key = 'c'")
  assert.equal(after.at.getTime(), before.at.getTime(), 'a row that did not change is not rewritten')
  assert.deepEqual((await readStore()).payableEvents.map((item) => item.id), ['a', 'b', 'b2', 'c'])
  await mutateStore((store) => { store.payableEvents.reverse(); store.payableEvents = store.payableEvents.filter((item) => item.id !== 'b') })
  assert.deepEqual((await rows('portal_payable_events')).map(([id]) => id), ['c', 'b2', 'a'], 'reordering and deleting reach the table')
  assert.equal((await readStore()).payableSequence, 7)
})

test('lists without ids, objects and removed keys are kept as single values', async () => {
  await mutateStore((store) => { store.silentMaterialRequestIds = ['x', 'y']; store.bankSettings = { dateToleranceDays: 3 }; store.mixed = [{ id: 1 }, { id: 1 }] })
  const [values] = await database.pool.query("SELECT name, data FROM portal_values WHERE name IN ('silentMaterialRequestIds', 'bankSettings', 'mixed') ORDER BY name")
  assert.deepEqual(values.map((row) => row.name), ['bankSettings', 'mixed', 'silentMaterialRequestIds'], 'repeated ids cannot be rows')
  await mutateStore((store) => { store.mixed = [{ id: 1 }, { id: 2 }]; delete store.bankSettings })
  const store = await readStore()
  assert.deepEqual(store.mixed, [{ id: 1 }, { id: 2 }])
  assert.equal(store.bankSettings, undefined)
  assert.equal((await database.pool.query("SELECT COUNT(*) AS total FROM portal_values WHERE name IN ('mixed', 'bankSettings')"))[0][0].total, 0, 'the list moved to its own table')
  await mutateStore((store) => { store.mixed = [] })
  assert.deepEqual((await readStore()).mixed, [], 'an emptied collection is still an array')
})

test('a failed change, or a failed external commit, leaves the data as it was', async () => {
  await mutateStore((store) => { store.receivables = [{ id: 'REC-1', valueCents: 100 }] })
  await assert.rejects(mutateStore((store) => { store.receivables[0].valueCents = 1; throw new Error('regra') }), /regra/)
  let rolledBack = false
  await assert.rejects(mutateStore((store) => { store.receivables.push({ id: 'REC-2' }) }, { commit: () => { throw new Error('estoque') }, rollback: () => { rolledBack = true } }), /estoque/)
  assert.equal(rolledBack, true)
  assert.deepEqual((await readStore()).receivables, [{ id: 'REC-1', valueCents: 100 }])
  assert.deepEqual(await rows('portal_receivables'), [['REC-1', { id: 'REC-1', valueCents: 100 }]])
})

test('what one caller changes in its copy never leaks into the next read', async () => {
  const copy = await readStore()
  copy.receivables[0].valueCents = 999
  const returned = await mutateStore((store) => store.receivables[0])
  returned.valueCents = 555
  assert.equal((await readStore()).receivables[0].valueCents, 100)
})

// 2026-12-12: each name of the data is only copied when it is used (the list of machines waited for a copy of the finance).
test('each part is copied when it is used: the rest stays as it was, whoever reads or writes', async () => {
  await mutateStore((store) => { store.receivables = [{ id: 'REC-1', valueCents: 100, parts: [{ at: 1 }] }]; store.machines = [{ id: 'm1', name: 'Torno' }]; store.sequence = { offers: 3 } })
  // Opened before a change and read after it: still the moment it was opened, and a copy of its own.
  const before = await readStore()
  await mutateStore((store) => { store.receivables[0].parts[0].at = 2 })
  assert.equal(before.receivables[0].parts[0].at, 1)
  before.receivables[0].parts[0].at = 9; before.machines.push({ id: 'x' }); before.sequence = null
  const now = await readStore()
  assert.deepEqual([now.receivables[0].parts[0].at, now.machines.length, now.sequence], [2, 1, { offers: 3 }])
  // A change that only looks, or only touches one name, returns data that can be used, and loses nothing.
  const returned = await mutateStore((store) => { store.sequence.offers += 1; return store })
  assert.deepEqual([returned.machines, returned.sequence], [[{ id: 'm1', name: 'Torno' }], { offers: 4 }])
  returned.machines[0].name = 'outro'
  assert.equal((await readStore()).machines[0].name, 'Torno')
  // The whole of it, as the exports and the counts of the Desenvolvedor use.
  const whole = await readStore()
  assert.deepEqual({ ...whole }.machines, [{ id: 'm1', name: 'Torno' }])
  assert.equal(JSON.parse(JSON.stringify(await readStore())).sequence.offers, 4)
  assert.ok('machines' in whole && Object.keys(whole).includes('receivables'))
})

// 2026-12-13: what a screen does not use is not copied, and what is only counted is counted on the data themselves.
test('lists are created when missing without copying the others; what is worked out from a part is kept until it changes', async () => {
  await mutateStore((store) => { store.payableEvents = [{ id: 'e1' }]; store.machines = [{ id: 'm1', name: 'Torno' }] })
  const store = await readStore(), copied = (name) => !Object.getOwnPropertyDescriptor(store, name).get
  ensureLists(store, ['payableEvents', 'listaNova'])
  assert.deepEqual([copied('payableEvents'), store.listaNova], [false, []])
  assert.deepEqual(store.payableEvents, [{ id: 'e1' }])
  const plain = { a: null, b: [1] }
  ensureLists(plain, ['a', 'b', 'c'])
  assert.deepEqual(plain, { a: [], b: [1], c: [] })

  let times = 0
  const count = (rows) => { times++; return (rows || []).length }
  const machines = async () => derive(await readStore(), 'machines', count)
  assert.deepEqual([await machines(), await machines(), times], [1, 1, 1])
  // Another part changes, or this one is used without changing: the value is still good.
  await mutateStore((draft) => { draft.payableEvents.push({ id: 'e2' }); return draft.machines.length })
  assert.deepEqual([await machines(), times], [1, 1])
  // Inside a change, and after it, the number is the one of the moment.
  await mutateStore((draft) => { assert.equal(derive(draft, 'machines', count), 1); draft.machines.push({ id: 'm2', name: 'Freza' }); assert.equal(derive(draft, 'machines', count), 2) })
  assert.equal(await machines(), 2)
  assert.equal(derive(await readStore(), 'naoExiste', count), 0)
  assert.equal(derive({ machines: [1, 2, 3] }, 'machines', count), 3)
  // Who reads and changes its own copy does not change the count of the others.
  const own = await readStore()
  own.machines.length = 0
  assert.deepEqual([derive(own, 'machines', count), await machines()], [0, 2])
})

// 2026-12-31: the bell and the lists of accounts only read thousands of records; reading them does not make a copy.
test('peek reads a part without copying it, and gives whoever changed it their own copy', async () => {
  await mutateStore((store) => { store.payables = [{ id: 'PAG-1', valueCents: 100 }] })
  const store = await readStore(), copied = () => !Object.getOwnPropertyDescriptor(store, 'payables').get
  assert.deepEqual([peek(store, 'payables'), copied()], [[{ id: 'PAG-1', valueCents: 100 }], false])
  // Another reader gets the same records, and store[name] is still a copy of its own.
  assert.equal(peek(await readStore(), 'payables'), peek(store, 'payables'))
  store.payables[0].valueCents = 1
  assert.deepEqual([peek(store, 'payables')[0].valueCents, peek(await readStore(), 'payables')[0].valueCents], [1, 100])
  // Inside a change, it is what the change has at the moment.
  await mutateStore((draft) => { assert.equal(peek(draft, 'payables').length, 1); draft.payables.push({ id: 'PAG-2', valueCents: 5 }); assert.equal(peek(draft, 'payables').length, 2) })
  assert.equal(peek(await readStore(), 'payables').length, 2)
  // A part that does not exist, and data that did not come from the database.
  assert.deepEqual([peek(store, 'naoExiste'), peek({ payables: [1] }, 'payables')], [undefined, [1]])
})

test('employees that already left a mark are found in any part of the data, as soon as it is written', async () => {
  const marked = async () => [...await employeesWithActivity(null)].sort()
  await mutateStore((store) => { store.payableEvents = [{ id: 'e1', userId: 'employee-7' }]; store.adminHomeLayouts = [{ userId: 'employee-8' }]; store.orders = [{ code: 'OS-1', operationEvents: [{ employeeId: 3 }] }] })
  assert.deepEqual(await marked(), ['3', '7'], 'a preference (the home screen of 8) is not work')
  await mutateStore((store) => { store.anyObject = { nested: { by: 'employee-9' } } })
  assert.deepEqual(await marked(), ['3', '7', '9'])
  await mutateStore((store) => { store.payableEvents = []; delete store.anyObject; store.orders = [] })
  assert.deepEqual(await marked(), [])
})

test('many changes in a row: what is read is always what is in the database', async () => {
  let seed = 7
  const random = (limit) => { seed = seed * 16807 % 2147483647; return seed % limit }
  const names = ['payables', 'orders', 'suppliers', 'notes'], expected = copyData({ ...await readStore() })
  for (const name of names) expected[name] = []
  await mutateStore((store) => { for (const name of names) store[name] = [] })
  for (let step = 0; step < 60; step++) {
    const name = names[random(names.length)], kind = random(5), at = random(1000), key = name === 'orders' ? 'code' : 'id'
    const change = (store) => {
      const list = store[name]
      if (kind <= 1 || !list.length) list.splice(at % (list.length + 1), 0, { [key]: `${name}-${step}`, values: [{ step }], text: 'a' })
      else if (kind === 2) list[at % list.length].values.push({ step })
      else if (kind === 3) list.splice(at % list.length, 1)
      else store[name] = [...list].reverse()
    }
    change(expected)
    const reader = await readStore()
    await mutateStore(change)
    if (step % 7 === 0) reader[name].length = 0
    assert.deepEqual({ ...await readStore() }, expected, `passo ${step}`)
  }
  // Read again from the tables, as after a restart.
  await configureStore(database.pool)
  assert.deepEqual({ ...await readStore() }, expected)
})

test('the copy keeps what structuredClone keeps of the data', () => {
  const data = { text: 'a', none: null, missing: undefined, list: [1, [2, { deep: true }], null], at: new Date(5), ['__proto__x']: 1, nested: JSON.parse('{"__proto__":{"a":{"b":1}}}') }
  const copy = copyData(data)
  assert.deepEqual(copy, structuredClone(data))
  assert.ok(copy.at instanceof Date && copy.at !== data.at && copy.list[1][1] !== data.list[1][1])
  assert.equal(Object.getPrototypeOf(copy.nested), Object.prototype)
  assert.equal(copy.nested.a, undefined)
})

test('a change written by another process is seen on the next read', async () => {
  await readStore()
  await database.pool.query("UPDATE portal_receivables SET data = JSON_SET(data, '$.valueCents', 250) WHERE record_key = 'REC-1'")
  await database.pool.query('UPDATE portal_store SET revision = revision + 1 WHERE id = 1')
  assert.equal((await readStore()).receivables[0].valueCents, 250)
  await mutateStore((store) => { store.receivables[0].valueCents += 1 })
  assert.equal((await readStore()).receivables[0].valueCents, 251)
})

// 2026-11-30: peça/serviço and descrição of offers and OS are saved in capitals, whoever writes them; a row saved before
// (or changed by hand in the database) is read in capitals and rewritten on the next change. Proposals keep their text.
test('peça/serviço and descrição are written and read in capitals; old rows are rewritten on the next change', async () => {
  await mutateStore((store) => { store.offers = [{ id: 'of-case', service: 'Rosca do percolado de pena', description: 'Fabricar uma rosca\nconforme desenho', proposal: { document: { subject: 'Rosca do percolado de pena' } } }]; store.orders = [{ code: 'OS-CASE', service: 'eixo', description: 'recuperar eixo', resources: { serviceDescription: 'detalhe' } }] })
  const saved = Object.fromEntries((await rows('portal_offers')).filter(([id]) => id === 'of-case'))['of-case']
  assert.deepEqual([saved.service, saved.description, saved.proposal.document.subject], ['ROSCA DO PERCOLADO DE PENA', 'FABRICAR UMA ROSCA\nCONFORME DESENHO', 'Rosca do percolado de pena'])
  const order = Object.fromEntries(await rows('portal_orders'))['OS-CASE']
  assert.deepEqual([order.service, order.description, order.resources.serviceDescription], ['EIXO', 'RECUPERAR EIXO', 'DETALHE'])

  // A row changed by hand (as an old row): read in capitals right away, saved in capitals at the next change.
  await database.pool.query("UPDATE portal_offers SET data = ? WHERE record_key = 'of-case'", [JSON.stringify({ ...saved, service: 'tampa da moega' })])
  await database.pool.query('UPDATE portal_store SET revision = revision + 1 WHERE id = 1')
  assert.equal((await readStore()).offers.find((item) => item.id === 'of-case').service, 'TAMPA DA MOEGA')
  await mutateStore((store) => { store.payableSequence = (store.payableSequence || 0) + 1 })
  assert.equal(Object.fromEntries(await rows('portal_offers'))['of-case'].service, 'TAMPA DA MOEGA')
  await mutateStore((store) => { store.offers = store.offers.filter((item) => item.id !== 'of-case'); store.orders = store.orders.filter((item) => item.code !== 'OS-CASE') })
})

test('the old offers.json is imported once into an empty database and moved to backups', async () => {
  const other = await createTestDatabase('gmac_test_store')
  const directory = await mkdtemp(path.join(root, 'test-results', 'store-import-'))
  try {
    const { configureStore: configure, importJsonStore: importJson, readStore: read } = await import(`../server/store.js?import-${Date.now()}`)
    await configure(other.pool)
    const file = path.join(directory, 'offers.json')
    await writeFile(file, JSON.stringify({ offers: [{ id: 'o1', code: 'OF-1' }], orders: [], payableSequence: 4, proposalSettings: { margin: 30 } }))
    assert.equal(await importJson(file, path.join(directory, 'backups')), true)
    const store = await read()
    assert.deepEqual([store.offers[0].code, store.payableSequence, store.proposalSettings.margin], ['OF-1', 4, 30])
    assert.match((await readdir(path.join(directory, 'backups')))[0], /^offers-before-mysql-.*\.json$/)
    await writeFile(file, JSON.stringify({ offers: [] }))
    assert.equal(await importJson(file, path.join(directory, 'backups')), false, 'a database with data is never overwritten')
    assert.equal((await read()).offers.length, 1)
  } finally {
    await other.drop()
    await rm(directory, { recursive: true, force: true })
  }
  await mkdir(path.join(root, 'test-results'), { recursive: true })
  assert.equal(await importJsonStore(path.join(root, 'test-results', 'missing.json'), root), false)
})
