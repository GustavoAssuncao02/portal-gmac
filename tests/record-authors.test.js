import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkflowFixture, offerDraft } from './workflowFixture.js'
import { accountAuthors, assetAuthors, offerEditors, orderAuthor, orderEditors } from '../server/recordAuthors.js'
import { clearFinanceFilter, describeFinanceFilters, emptyFinanceFilters, financeChoices, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import { filterPayables, payableReads, shiftMonth, todayBahia } from '../server/payableRules.js'
import { filterMovements, movementReads, treasuryMovements } from '../src/treasuryMovements.js'
import { clearPurchaseFilter, describePurchaseFilters, emptyPurchaseFilters, matchesPurchase, purchaseChoices } from '../src/cardPurchases.js'
import { assetChoices, clearAssetFilter, describeAssetFilters, emptyAssetFilters, matchesAsset, normalizeAssetFilters } from '../src/fixedAssetFilters.js'
import { clearWorkFilter, describeWorkFilters, emptyWorkFilters, matchesWorkFilters, normalizeWorkFilters, offerFacts, orderFacts, workFilterOptions } from '../src/workFilters.js'

// "Lançado por", "Alterado por", "Proposta gerada por" and "Enviado por" of the windows "Filtros avançados" (2026-12-23).
const at = (minutes, seconds = 0) => new Date(Date.UTC(2026, 11, 1, 12, minutes, seconds)).toISOString()

test('accounts: who posted and who changed each one, from the history already kept', () => {
  const event = (accountId, type, userName, when, more = {}) => ({ accountId, type, userName, at: when, ...more })
  const authors = accountAuthors([
    event('A', 'created', 'Ana  Lima', at(0)), event('A', 'attachment_added', 'Ana Lima', at(0, 1)), event('A', 'status_changed', 'Sistema', at(1)), event('A', 'paid', 'Bruno', at(2)), event('A', 'attachment_added', 'Bruno', at(2), { details: { receipt: true } }), event('A', 'lot_added', 'Bruno', at(3)),
    event('B', 'created', 'Ana Lima', at(0)), event('B', 'attachment_added', 'Ana Lima', at(9)), event('B', 'edited', 'Carla', at(10), { changes: { before: { id: 'B' } } }), event('B', 'reversed', 'carla', at(11)), event('B', 'deactivated', 'Bruno', at(12)),
    // An installment that an edit added to the plan, and an edit from before the changes were kept.
    event('C', 'edited', 'Bruno', at(5), { changes: { before: null, after: { id: 'C' } } }), event('C', 'edited', 'Ana Lima', at(6), { changes: { before: null, after: {} } }), event('D', 'edited', 'Davi', at(7)),
    event(null, 'supplier_edited', 'Davi', at(8)),
  ])
  assert.deepEqual(Object.fromEntries(authors), {
    A: { postedBy: 'ANA LIMA' }, B: { postedBy: 'ANA LIMA', changedBy: ['ANA LIMA', 'CARLA', 'BRUNO'] }, C: { postedBy: 'BRUNO', changedBy: ['ANA LIMA'] }, D: { changedBy: ['DAVI'] },
  }, 'paying is not a change, nor the files that came with the account or with its payment')
  assert.deepEqual(Object.fromEntries(assetAuthors([{ assetId: 'p', type: 'created', userName: 'Ana', at: at(0) }, { assetId: 'p', type: 'written_off', userName: 'Ana', at: at(0, 1) }])), { p: { postedBy: 'ANA', changedBy: ['ANA'] } })
})

const row = (id, postedBy, changedBy, more = {}) => ({ id, supplierId: '1', supplierName: 'Aço Bahia', classificationId: 'energia', classificationName: 'Energia', description: '', valueCents: 1000, issueDate: '2026-12-01', dueDate: '2099-12-20', kind: 'normal', ...(postedBy ? { postedBy } : {}), ...(changedBy ? { changedBy } : {}), ...more })
const rows = [row('PAG-1', 'ANA'), row('PAG-2', 'ANA', ['BRUNO', 'CARLA']), row('PAG-3', 'BRUNO', ['ANA'], { payment: { date: '2026-12-10', finalCents: 1000, method: 'pix' } }), row('PAG-4')]

test('Contas a Pagar, Tesouraria and the purchases of a card: more than one person in each list', () => {
  const found = (filters) => filterPayables(rows, { ...emptyFinanceFilters('payables'), status: 'all', ...filters }).map((item) => item.id)
  assert.deepEqual(found({ authors: ['ANA'] }), ['PAG-1', 'PAG-2'])
  assert.deepEqual(found({ authors: ['ANA', 'BRUNO'] }), ['PAG-1', 'PAG-2', 'PAG-3'])
  assert.deepEqual(found({ authors: ['ANA'], editors: ['CARLA', 'ANA'] }), ['PAG-2'], 'the two filters add up')
  const choices = financeChoices(rows, payableReads), filters = normalizeFinanceFilters({ authors: ['ANA', 'BRUNO'], editors: ['CARLA'] }, 'payables')
  assert.deepEqual([choices.authors, choices.editors].map((list) => list.map((item) => item.label)), [['ANA', 'BRUNO'], ['ANA', 'BRUNO', 'CARLA']])
  assert.deepEqual(describeFinanceFilters(filters, 'payables', { choices }).map((chip) => chip.text), ['Lançado por: ANA e BRUNO', 'Alterado por: CARLA'])
  assert.deepEqual(clearFinanceFilter(clearFinanceFilter(filters, 'authors', 'payables'), 'editors', 'payables'), emptyFinanceFilters('payables'))
  assert.deepEqual('authors' in emptyFinanceFilters('received'), false, 'the notes received come from the SEFAZ: nobody posts them')

  const movements = treasuryMovements(rows)
  assert.deepEqual(filterMovements(movements, { ...emptyFinanceFilters('treasury'), authors: ['BRUNO'] }).map((item) => item.id), ['PAG-3'])
  assert.deepEqual(financeChoices(movements, movementReads).editors.map((item) => item.label), ['ANA'])

  const kept = (more) => rows.filter((item) => matchesPurchase(item, { ...emptyPurchaseFilters(), ...more })).map((item) => item.id), bought = { ...emptyPurchaseFilters(), editors: ['BRUNO'] }
  assert.deepEqual([kept({}), kept({ authors: ['BRUNO'] }), kept({ editors: ['BRUNO', 'ANA'] })], [['PAG-1', 'PAG-2', 'PAG-3', 'PAG-4'], ['PAG-3'], ['PAG-2', 'PAG-3']])
  assert.deepEqual(describePurchaseFilters(bought, purchaseChoices(rows)), [{ key: 'editors', text: 'Alterado por: BRUNO' }])
  assert.deepEqual(clearPurchaseFilter(bought, 'editors'), emptyPurchaseFilters())
})

test('Patrimônio: the same two lists', () => {
  const assets = [{ id: '1', category: 'tools', files: [], postedBy: 'ANA' }, { id: '2', category: 'tools', files: [], postedBy: 'BRUNO', changedBy: ['ANA'] }], choices = assetChoices(assets, [])
  const kept = (more) => assets.filter((asset) => matchesAsset(asset, { ...emptyAssetFilters(), ...more }, '2026-12-23')).map((asset) => asset.id)
  assert.deepEqual([kept({ authors: ['ANA', 'BRUNO'] }), kept({ authors: ['ANA'] }), kept({ editors: ['ANA'] })], [['1', '2'], ['1'], ['2']])
  const filters = normalizeAssetFilters({ authors: ['ANA'], editors: 'x' })
  assert.deepEqual([filters.authors, filters.editors, choices.authors.map((item) => item.label)], [['ANA'], [], ['ANA', 'BRUNO']])
  assert.deepEqual(describeAssetFilters(filters, choices), [{ key: 'authors', text: 'Lançado por: ANA' }])
  assert.deepEqual(clearAssetFilter(filters, 'authors'), emptyAssetFilters())
})

test('an offer: filling it in is still posting it; its proposals and e-mails have filters of their own', () => {
  const step = (type, byName, minutes) => ({ type, byName, at: at(minutes) })
  const offer = { createdByName: 'Ana', creationFinishedAt: at(10), history: [step('edited', 'Ana', 1), step('edited', 'Bruno', 2), step('finished', 'Ana', 10), step('quote', 'Carla', 11), step('email', 'Davi', 12), step('accepted', 'Eva', 13)] }
  assert.deepEqual(offerEditors(offer), ['BRUNO'])
  assert.deepEqual(offerEditors({ ...offer, history: [...offer.history, step('edited', 'Ana', 14)] }), ['BRUNO', 'ANA'])
  assert.deepEqual(offerEditors({ createdByName: 'Ana', status: 'creating', history: [step('edited', 'Ana', 1)] }), [], 'still being created')
  assert.deepEqual(offerEditors({ createdByName: 'Ana', status: 'review', resources: { materials: [{ requestedAt: at(1), requestedByName: 'Bruno' }, { name: 'Sem autor' }] }, rejectionHistory: [{ undoneAt: at(2), undoneByName: 'Carla' }] }), ['BRUNO', 'CARLA'], 'from before the history')

  const offers = [
    { id: 'o1', code: 'OF-1', createdByName: 'Ana', changedBy: ['BRUNO'], proposal: { generatedBy: 'Carla' }, quoteHistory: [{ generatedByName: 'Davi' }, { generatedByName: null }], proposalEmails: [{ sentByName: 'Eva' }, { sentByName: 'eva' }] },
    { id: 'o2', code: 'OF-2', origin: 'Site', createdByName: 'Site da GMAC' }, { id: 'o3', code: 'OF-3' },
  ]
  const facts = offers.map((item) => offerFacts(item)), kept = (more) => facts.map((item, index) => matchesWorkFilters(item, { ...emptyWorkFilters, ...more }) ? index + 1 : 0).filter(Boolean)
  assert.deepEqual(facts[0].people, { authors: ['ANA'], editors: ['BRUNO'], quoters: ['CARLA', 'DAVI'], senders: ['EVA'] })
  assert.deepEqual([kept({ authors: ['ANA', 'SITE'] }), kept({ quoters: ['DAVI'] }), kept({ senders: ['EVA'], editors: ['ANA'] }), kept({})], [[1, 2], [1], [], [1, 2, 3]])
  assert.deepEqual(workFilterOptions(facts).authors, [{ value: 'ANA', label: 'ANA' }, { value: 'SITE', label: 'SITE' }])
  const filters = normalizeWorkFilters({ authors: ['ANA', 'BRUNO'], quoters: ['CARLA'], senders: ['EVA'], editors: 'x' }, 'offers')
  assert.deepEqual(describeWorkFilters(filters, 'offers').map((chip) => chip.text), ['Lançado por: ANA e BRUNO', 'Proposta gerada por: CARLA', 'Enviado por: EVA'])
  assert.deepEqual(clearWorkFilter(filters, 'authors').authors, [])
  assert.deepEqual(normalizeWorkFilters({ quoters: ['CARLA'], editors: ['ANA'] }, 'services'), { ...emptyWorkFilters, editors: ['ANA'] }, 'the ones of the proposal are of Ofertas e serviços')
})

test('an OS: who opened it and who in the office changed it', () => {
  const order = { code: 'OS-1', auditEvents: [{ type: 'order_created', employeeName: 'Ana' }, { type: 'attachment_added', employeeName: 'Bruno' }, { type: 'title_changed', employeeName: 'Ana' }] }
  assert.deepEqual([orderAuthor(order), orderEditors(order, ['Carla', 'bruno'])], ['ANA', ['CARLA', 'BRUNO', 'ANA']])
  assert.deepEqual(orderFacts({ ...order, changedBy: ['CARLA'] }).people, { authors: ['ANA'], editors: ['CARLA'], quoters: [], senders: [] })
  assert.deepEqual([orderAuthor({ code: 'OS-2' }), orderEditors({ code: 'OS-2' })], ['', []])
})

test('the server says who did it on every list the screens read', async (t) => {
  const env = { DEMO_ADMIN_CPF: '12345678901', DEMO_ADMIN_PASSWORD: 'teste123', DEMO_ADMIN_NAME: 'Gustavo' }
  const f = await createWorkflowFixture({ accountsEnv: env })
  t.after(() => f.close())
  const login = async (cpf, password) => ({ Authorization: `Bearer ${(await f.request('/auth/login', 'POST', { cpf, password })).data.token}` })
  const admin = await login(env.DEMO_ADMIN_CPF, env.DEMO_ADMIN_PASSWORD)
  await f.request('/employees', 'POST', { name: 'Funcionária Escritório', birthDate: '1990-01-01', cpf: '00000000004', email: 'escritorio@example.invalid', identification: '', type: 'administrative', password: 'senha123' }, admin)
  const staff = await login('00000000004', 'senha123'), today = todayBahia(), next = shiftMonth(today, 1)
  const ok = async (...args) => { const { status, data } = await f.request(...args); assert.ok(status < 300, `${args[1]} ${args[0]}: ${status} ${data.message || ''}`); return data.item || data }
  const listed = async (route, test) => (await f.request(route, 'GET', undefined, admin)).data.items.find(test)

  const offer = await ok('/offers', 'POST', { ...offerDraft, deadline: next }, staff)
  await ok(`/offers/${offer.id}/resources`, 'PUT', { materials: [], laborEntries: [], stages: ['cut-bend'], kind: 'service' }, admin)
  await ok(`/offers/${offer.id}/proposal`, 'POST', { layout: 'classic', proposal: { key: 'A', title: 'Teste', deadline: next, serviceValue: 100 } }, staff)
  const shown = await listed('/offers', (item) => item.id === offer.id)
  assert.deepEqual([shown.changedBy, 'history' in shown], [['GUSTAVO'], false], 'the history itself stays on the server')
  assert.deepEqual([offerFacts(shown).people.authors, offerFacts(shown).people.editors], [['FUNCIONÁRIA ESCRITÓRIO'], ['GUSTAVO']])

  const os = await ok(`/offers/${offer.id}/accept`, 'POST', undefined, staff)
  const inList = () => listed('/operations/orders', (item) => item.code === os.code)
  assert.deepEqual(orderFacts(await inList()).people, { authors: ['FUNCIONÁRIA ESCRITÓRIO'], editors: [], quoters: [], senders: [] })
  await ok(`/orders/${os.code}/location`, 'PUT', { location: 'external' }, admin)
  assert.deepEqual((await inList()).changedBy, ['GUSTAVO'])

  const supplier = await ok('/suppliers', 'POST', { name: 'Fornecedor Teste', document: '11222333000181' }, admin), classification = await ok('/classifications', 'POST', { name: 'Energia elétrica' }, admin)
  const bill = await ok('/payables', 'POST', { supplierId: supplier.id, classificationId: classification.id, description: 'Conta', issueDate: today, value: '10', dueDate: next, kind: 'normal' }, admin), id = (bill.items?.[0] || bill).id
  const account = () => listed('/payables', (item) => item.id === id)
  assert.deepEqual([(await account()).postedBy, (await account()).changedBy], ['GUSTAVO', undefined])
  await ok(`/payables/${id}/pay`, 'POST', { date: today, method: 'pix' }, admin)
  assert.equal((await account()).changedBy, undefined, 'paying is not a change')
  await ok(`/payables/${id}/activation`, 'POST', { inactive: true }, admin)
  assert.deepEqual((await account()).changedBy, ['GUSTAVO'])
  const receivable = await ok('/receivables', 'POST', { customerName: 'Cliente', description: 'Serviço', value: '10', issueDate: today, dueDate: next, kind: 'single' }, admin)
  assert.equal((await listed('/receivables', (item) => item.id === (receivable.items?.[0] || receivable).id)).postedBy, 'GUSTAVO')
})
