import express from 'express'
import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { dataDirectory } from './dataDirectory.js'
import { readStore, mutateStore } from './store.js'
import { receiveFile, sendStoredFile, uploadLimits } from './uploads.js'
import { adminNoticeRow } from './adminInventory.js'
import { allocateReceivedMaterial } from './orderMaterials.js'
import { receiveRequestedMaterial, undoRequestedReceipt } from './materialRequests.js'
import { formatQuantity, invalidUnitMessage, materialUnit, validMaterialUnit, validQuantityFor } from './materialUnits.js'
import { categoryIcons, loadStockCategories } from './stockCategories.js'
import { inventoryAppearance } from './inventoryAppearance.js'
import { claimFiles, postPayables, removeEntryPayables } from './payables.js'
import { accountList, invoiceNumber, payableStatus, scaleSplit, todayBahia, validDate } from './payableRules.js'
import { classificationList } from './accountPlan.js'
import { cfopCode, cfopList, ensureCfops } from './cfops.js'
import { readSupplierInvoices } from './supplierInvoice.js'
import { sortedByName } from './byName.js'

// Entrada de estoque com conta a pagar (2026-12-03): one entry is one purchase (usually one note) with every material typed
// by the person, in the factory stock and in the Estoque Administrativo, and its single account: a new one in Contas a
// Pagar, one the office had already posted, a payment already made (Tesouraria) or none yet. The entry, its stock
// movements and its account are saved together. The entries are in `store.stockEntries` (nothing changes in the MySQL
// tables of the stock); the account carries the entry in `stockEntryId`. A movement made outside this window (Adicionar
// material, or older than it) is shown as an entry too and gets its record when an account is linked to it.

const payableFiles = path.join(dataDirectory, 'payable-files'), readingFolder = path.join(payableFiles, 'leitura')
const READ_LIMIT = 30 * 1024 * 1024
const MAX_LINES = 100
// What came back to the stock by a correction of an OS is not a purchase.
const RETURNS = ['Devolução da OS', 'Estorno de OS']

const stocks = {
  factory: { label: 'Estoque', materials: 'inventory_materials', movements: 'inventory_movements', quantity: 'quantity_kg', minimum: 'minimum_kg', moved: 'quantity_kg', price: 'unit_price_kg', balance: 'balance_after_kg', author: false, unit: 'kg' },
  admin: { label: 'Estoque Administrativo', materials: 'admin_inventory_materials', movements: 'admin_inventory_movements', quantity: 'quantity', minimum: 'minimum', moved: 'quantity', price: 'unit_price', balance: 'balance_after', author: true, unit: 'un' },
}

const fail = (message, status = 400, extra) => { throw Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) }) }
const clean = (value, limit = 200) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const round = (value, places = 3) => Number(Number(value).toFixed(places))
const numberKey = (value) => { const text = String(value ?? '').trim().toLowerCase(), digits = text.replace(/\D/g, '').replace(/^0+/, ''); return digits || text }
const plain = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLocaleLowerCase('pt-BR')
const reais = (value) => (value / 100).toFixed(2)
function centsOf(value, label) {
  if (value == null || value === '') return 0
  if (!Number.isSafeInteger(value) || value < 0 || value > 999999999999) fail(`${label} inválido.`)
  return value
}

// ——— What the stock does ———

const materialColumns = (stock) => `id, name, unit, ${stock.quantity} AS quantity, ${stock.minimum} AS minimum, unit_price AS unitPrice`
async function writeMovement(connection, stock, { materialId, type, quantity, unitPrice, balance, destination, notes, orderCode = null, actorName = null }) {
  const columns = ['material_id', 'movement_type', stock.moved, stock.price, stock.balance, 'destination', 'notes', stock.author ? 'user_name' : 'order_code']
  const [result] = await connection.execute(`INSERT INTO ${stock.movements} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, [materialId, type, quantity, unitPrice, balance, destination, notes, stock.author ? actorName : orderCode])
  return result.insertId
}

// One material of the entry goes into its stock at the cost it had in the note (average price, as every entry).
async function enterMaterial(connection, line, { order = null, actorName = null, entryId }) {
  const stock = stocks[line.stock], unitPrice = line.costCents / 100 / line.quantity
  const movement = { quantity: line.quantity, unitPrice, destination: order ? 'Entrada de material para a OS' : 'Entrada de estoque', notes: `Entrada ${entryId}`, orderCode: order?.code || null, actorName }
  let material = null
  if (line.materialId != null) {
    [[material]] = await connection.execute(`SELECT ${materialColumns(stock)} FROM ${stock.materials} WHERE id = ? FOR UPDATE`, [line.materialId])
    if (!material) fail(`${line.name || 'O material'} não está mais no ${stock.label}.`, 404)
  } else {
    // Typed as new: one with the same name and unit, registered meanwhile (or in a line above), is the same material.
    const [rows] = await connection.execute(`SELECT ${materialColumns(stock)} FROM ${stock.materials} WHERE unit = ? FOR UPDATE`, [line.unit])
    material = rows.find((row) => plain(row.name) === plain(line.name)) || null
  }
  const unit = materialUnit(material ? material.unit : line.unit)
  if (!validQuantityFor(line.quantity, unit)) fail(`${material?.name || line.name}: material contado por unidade aceita só quantidades inteiras.`)
  const entered = { unit, receivedQuantity: line.quantity, purchaseUnitPrice: unitPrice }
  if (!material) {
    const [result] = await connection.execute(`INSERT INTO ${stock.materials} (name, unit, ${stock.quantity}, ${stock.minimum}, unit_price, icon) VALUES (?, ?, ?, ?, ?, ?)`, [line.name, unit, line.quantity, line.minimum, unitPrice, line.icon])
    const movementId = await writeMovement(connection, stock, { ...movement, materialId: result.insertId, type: 'creation', balance: line.quantity })
    return { ...entered, materialId: result.insertId, movementId, name: line.name, created: true, previousUnitPrice: unitPrice, balance: line.quantity, minimum: line.minimum, previousLow: false }
  }
  const before = Number(material.quantity), price = Number(material.unitPrice), balance = round(before + line.quantity)
  const average = balance > 0 ? (before * price + line.quantity * unitPrice) / balance : price
  await connection.execute(`UPDATE ${stock.materials} SET ${stock.quantity} = ?, unit_price = ?${line.icon ? ', icon = ?' : ''} WHERE id = ?`, [balance, average, ...(line.icon ? [line.icon] : []), material.id])
  const movementId = await writeMovement(connection, stock, { ...movement, materialId: material.id, type: 'entry', balance })
  return { ...entered, materialId: material.id, movementId, name: material.name, created: false, previousUnitPrice: price, balance, minimum: Number(material.minimum), previousLow: before <= Number(material.minimum) }
}

// "Desfazer entrada" of one material: it leaves the stock and the average price goes back to what it was without it. What
// had gone straight to an OS (a material request) comes back first. A material removed from the stock has nothing to undo.
async function removeMaterial(connection, line, { entryId, returned = 0, orderCode = null, actorName = null }) {
  const stock = stocks[line.stock]
  const [[material]] = await connection.execute(`SELECT ${materialColumns(stock)} FROM ${stock.materials} WHERE id = ? FOR UPDATE`, [line.materialId])
  if (!material) return null
  const price = Number(material.unitPrice), start = Number(material.quantity), available = round(start + returned)
  if (available + 1e-6 < line.quantity) fail(`Não é possível desfazer: ${material.name} tem ${formatQuantity(available, material.unit)} no estoque e esta entrada foi de ${formatQuantity(line.quantity, material.unit)}. Parte do material já saiu.`, 409)
  const common = { materialId: material.id, notes: `Entrada ${entryId} desfeita`, actorName }
  if (returned > 0) await writeMovement(connection, stock, { ...common, type: 'entry', quantity: returned, unitPrice: price, balance: available, destination: RETURNS[0], orderCode })
  const rest = round(Math.max(0, available - line.quantity))
  // With no other purchase after this one, the price is the one the material had before it; otherwise, the average without it.
  const [[later]] = await connection.execute(`SELECT COUNT(*) AS total FROM ${stock.movements} WHERE material_id = ? AND id > ? AND movement_type <> 'exit' AND (notes IS NULL OR notes NOT LIKE ?)`, [material.id, line.movementId, `Entrada ${entryId}%`])
  const without = rest > 0 && (Number(later.total) > 0 || line.previousUnitPrice == null) ? (available * price - line.quantity * line.unitPrice) / rest : Number(line.previousUnitPrice ?? price)
  const nextPrice = Number.isFinite(without) && without >= 0 ? without : price
  await connection.execute(`UPDATE ${stock.materials} SET ${stock.quantity} = ?, unit_price = ? WHERE id = ?`, [rest, nextPrice, material.id])
  await writeMovement(connection, stock, { ...common, type: 'exit', quantity: line.quantity, unitPrice: line.unitPrice, balance: rest, destination: 'Entrada desfeita' })
  return { stock: line.stock, id: material.id, name: material.name, unit: material.unit, quantity: rest, minimum: Number(material.minimum), previousLow: start <= Number(material.minimum) }
}

// ——— The entry and its account ———

const accountsOf = (store, entry) => (store.payables || []).filter((row) => row.stockEntryId === entry.id).sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.id.localeCompare(right.id))
const settled = (row) => Boolean(row.payment || row.partialPaidCents || row.partialOf)

function entryView(store, entry) {
  const accounts = accountsOf(store, entry)
  const toOrder = entry.source === 'movement' && entry.lines.some((line) => line.orderCode)
  return {
    ...entry, ref: entry.id,
    accounts: accounts.map((row) => ({ id: row.id, valueCents: row.valueCents, dueDate: row.dueDate, status: payableStatus(row), treasury: Boolean(row.treasury), inactive: Boolean(row.inactive) })),
    // Any settlement keeps the accounts; with none, undoing asks whether they go too.
    settled: accounts.some(settled),
    canUndo: !entry.undone && !toOrder,
    undoBlock: !entry.undone && toOrder ? 'Este material foi direto para uma OS: a entrada não pode ser desfeita.' : '',
  }
}

// A movement without an entry of its own, shown as one.
function looseView(stock, row) {
  const totalCents = Math.round(Number(row.quantity) * Number(row.unitPrice) * 100)
  return {
    ref: `${stock}:${row.id}`, id: null, source: 'movement', createdAt: new Date(row.date).toISOString(), createdByName: row.userName || null, supplierId: null, supplierName: '', documentNumber: '', issueDate: null,
    totalCents, freightCents: 0, taxesCents: 0, discountCents: 0, cfop: null, files: [], finance: 'none', undone: null, accounts: [], settled: false, canUndo: false, undoBlock: '',
    lines: [{ id: `${stock}:${row.id}`, stock, materialId: row.materialId, movementId: row.id, name: row.name, unit: materialUnit(row.unit), quantity: Number(row.quantity), totalCents, costCents: totalCents, unitPrice: Number(row.unitPrice), classificationId: null, cfop: null, orderCode: row.orderCode || null, opening: row.type === 'creation' }],
  }
}
async function looseMovements(pool, key, { materialId = null, movementId = null, limit = 400 } = {}) {
  const stock = stocks[key], where = [`m.movement_type IN ('creation', 'entry')`, `m.${stock.moved} > 0`, `(m.destination IS NULL OR m.destination NOT IN (${RETURNS.map(() => '?').join(', ')}))`], values = [...RETURNS]
  if (materialId != null) { where.push('m.material_id = ?'); values.push(materialId) }
  if (movementId != null) { where.push('m.id = ?'); values.push(movementId) }
  const [rows] = await pool.query(`SELECT m.id, m.material_id AS materialId, m.movement_type AS type, m.${stock.moved} AS quantity, m.${stock.price} AS unitPrice, m.created_at AS date, ${stock.author ? 'm.user_name AS userName, NULL AS orderCode' : 'NULL AS userName, m.order_code AS orderCode'}, i.name, i.unit
                                     FROM ${stock.movements} m JOIN ${stock.materials} i ON i.id = m.material_id WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ${Number(limit)}`, values)
  return rows
}

// An entry is named by its number (ENT-000001) or by its movement ("factory:12"), which gets its record in entryFor.
async function movementOf(pool, ref) {
  const match = /^(factory|admin):(\d{1,15})$/.exec(String(ref))
  if (!match) return null
  const [row] = await looseMovements(pool, match[1], { movementId: Number(match[2]), limit: 1 })
  return row ? looseView(match[1], row) : null
}
const nextEntryId = (store) => { store.stockEntrySequence = (store.stockEntrySequence || 0) + 1; return `ENT-${String(store.stockEntrySequence).padStart(6, '0')}` }
function entryFor(store, ref, movement, actor) {
  store.stockEntries ||= []
  const sameMovement = (line) => movement && line.stock === movement.lines[0].stock && Number(line.movementId) === Number(movement.lines[0].movementId)
  const found = store.stockEntries.find((entry) => entry.id === ref || entry.lines.some(sameMovement))
  if (found) { if (found.undone) fail('Esta entrada já foi desfeita.', 409); return found }
  if (!movement) fail('Entrada não encontrada.', 404)
  const { ref: _ref, accounts: _accounts, settled: _settled, canUndo: _canUndo, undoBlock: _undoBlock, ...record } = movement
  const entry = { ...record, id: nextEntryId(store), linkedBy: actor?.id ?? null, linkedByName: actor?.name || null, lines: movement.lines.map((line) => ({ ...line, id: randomUUID() })) }
  store.stockEntries.push(entry)
  return entry
}

function payableEvent(store, actor, accountId, text) {
  store.payableEvents ||= []
  store.payableEvents.push({ id: randomUUID(), at: new Date().toISOString(), type: 'edited', accountId, userId: actor?.id ?? null, userName: actor?.name || 'Sistema', details: { text } })
}
// Linking accounts the office had already posted: every installment of a plan goes together.
function linkAccounts(store, entry, ids, actor) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 200) fail('Selecione a conta que já foi lançada.')
  const rows = new Set()
  for (const id of ids) {
    const row = (store.payables || []).find((item) => item.id === id)
    if (!row) fail(`Conta ${id} não encontrada.`, 404)
    for (const item of row.groupId ? store.payables.filter((other) => other.groupId === row.groupId) : [row]) rows.add(item)
  }
  for (const row of rows) {
    if (row.inactive) fail(`${row.id} está desativada.`, 409)
    if (row.stockEntryId && row.stockEntryId !== entry.id) fail(`${row.id} já está ligada à entrada ${row.stockEntryId}.`, 409)
  }
  for (const row of rows) { row.stockEntryId = entry.id; payableEvent(store, actor, row.id, `Ligada à entrada do estoque ${entry.id}`) }
  const [first] = rows
  entry.finance = 'linked'
  if (!entry.supplierId) Object.assign(entry, { supplierId: first.supplierId, supplierName: first.supplierName })
  if (!entry.documentNumber) entry.documentNumber = first.documentNumber || ''
}

// The same note (supplier and number) already in Contas a Pagar or already entered: the person is told and may go on.
function repeatedNote(store, supplierId, documentNumber, { ignoreAccounts = false } = {}) {
  const key = numberKey(documentNumber)
  if (!key || !supplierId) return null
  const same = (row) => String(row.supplierId) === String(supplierId) && numberKey(row.documentNumber) === key
  const payables = ignoreAccounts ? [] : (store.payables || []).filter((row) => same(row) && !row.inactive)
  const entries = (store.stockEntries || []).filter((entry) => !entry.undone && same(entry))
  if (!payables.length && !entries.length) return null
  const text = [payables.length ? `está em Contas a Pagar (${accountList(payables.map((row) => row.id))})` : '', entries.length ? `já entrou no estoque (${accountList(entries.map((entry) => entry.id))})` : ''].filter(Boolean).join(' e ')
  return { payables, entries, message: `A nota ${clean(documentNumber, 60)} deste fornecedor ${text}.` }
}
const noteMatch = (row) => ({ id: row.id, name: row.supplierName, description: row.description || (row.lines ? row.lines.map((line) => line.name).join(', ').slice(0, 160) : ''), documentNumber: row.documentNumber || '', valueCents: row.valueCents ?? row.totalCents, dueDate: row.dueDate || row.issueDate || '', status: row.lines ? 'entry' : payableStatus(row) })

// The account of an entry: its total is the total of the note, divided among the classifications of the products.
function accountBody(entry, body) {
  if (entry.lines.some((line) => !line.classificationId)) fail('Escolha a classificação de cada material.')
  const weights = new Map()
  for (const line of entry.lines) weights.set(line.classificationId, (weights.get(line.classificationId) || 0) + line.totalCents)
  const worth = [...weights].map(([classificationId, valueCents]) => ({ classificationId, valueCents })).filter((part) => part.valueCents > 0)
  const split = worth.length > 1 ? scaleSplit(worth, entry.totalCents).filter((part) => part.valueCents > 0) : []
  const rows = Array.isArray(body.installments) && body.installments.length ? body.installments : [{ dueDate: body.dueDate, value: reais(entry.totalCents) }]
  // A purchase made only for one OS (its material requests) stays on that OS: its value is already the real material cost there.
  const codes = [...new Set(entry.lines.map((line) => line.orderCode || ''))]
  const oneOrder = codes.length === 1 && codes[0] && entry.lines.every((line) => line.materialRequestId)
  return {
    supplierId: entry.supplierId, description: clean(body.description, 5000) || `Compra de material: ${[...new Set(entry.lines.map((line) => line.name))].join(', ')}`.slice(0, 5000), documentNumber: entry.documentNumber, cfop: entry.cfop, issueDate: entry.issueDate || todayBahia(),
    value: reais(entry.totalCents), classificationId: worth[0]?.classificationId || entry.lines[0].classificationId, classificationSplit: split.length > 1 ? split.map((part) => ({ classificationId: part.classificationId, value: reais(part.valueCents) })) : null,
    ...(oneOrder ? { orderCode: codes[0], materialRequestId: entry.lines[0].materialRequestId } : {}), allowDuplicate: body.allowDuplicate === true,
    ...(entry.finance === 'treasury' ? { treasury: true, date: body.date, method: body.method, bankId: body.bankId, note: body.note } : { kind: rows.length > 1 ? 'installment' : 'normal', dueDate: rows[0].dueDate, count: rows.length, ...(rows.length > 1 ? { installments: rows.map((row) => ({ value: row.value, dueDate: row.dueDate })) } : {}) }),
  }
}

export default function createStockEntriesRouter(pool, requireAdmin, accounts, { recordInventoryNotification = async () => {} } = {}) {
  const router = express.Router()
  router.use(['/stock-entries', '/supplier-invoices'], requireAdmin)
  router.use(['/stock-entries', '/supplier-invoices'], async (request, _response, next) => { try { request.actor = await accounts.account(request.adminId); if (!request.actor) fail('Administrador não encontrado.', 401); next() } catch (error) { next(error) } })
  const handle = (task) => async (request, response, next) => { try { await task(request, response) } catch (error) { next(error) } }
  const onlyAdmin = (request, message) => { if (request.actor.role === 'staff') fail(message, 403) }
  const notify = async (rows) => {
    for (const { stock, previousLow, ...row } of rows) await recordInventoryNotification(stock === 'admin' ? adminNoticeRow(row) : row, previousLow)
  }

  // ——— Reading a note (nothing is saved) ———
  router.post('/supplier-invoices/read', handle(async (request, response) => {
    const name = path.basename(clean(request.query.name, 200)) || 'nota.pdf', id = randomUUID()
    const received = await receiveFile(request, readingFolder, id, { ...uploadLimits(), maxBytes: Math.min(uploadLimits().maxBytes, READ_LIMIT) })
    if (!received) fail('Selecione o PDF da nota.')
    let notes
    try {
      const bytes = await fs.readFile(path.join(readingFolder, id))
      if (!bytes.subarray(0, 1024).includes('%PDF-')) fail('Selecione um arquivo PDF.')
      notes = await readSupplierInvoices(bytes)
    } finally { await received.discard() }
    const store = await readStore()
    const items = notes.map((note) => {
      const supplier = note.supplierDocument ? (store.suppliers || []).find((row) => String(row.document).replace(/\D/g, '') === note.supplierDocument) : null
      const repeated = supplier ? repeatedNote(store, supplier.id, note.documentNumber) : null
      return { ...note, fileName: name, supplierId: supplier?.id || '', supplierName: supplier?.name || note.supplierName, repeated: repeated ? { message: repeated.message, payableIds: repeated.payables.map((row) => row.id), entryIds: repeated.entries.map((entry) => entry.id) } : null }
    })
    response.set('Cache-Control', 'no-store').json({ items })
  }))

  // ——— The window "Dar entrada" ———
  router.get('/stock-entries/options', handle(async (request, response) => {
    await ensureCfops()
    const store = await readStore(), materials = []
    for (const [key, stock] of Object.entries(stocks)) {
      const [rows] = await pool.query(`SELECT ${materialColumns(stock)}, icon FROM ${stock.materials} ORDER BY name`)
      for (const row of rows) materials.push({ stock: key, id: row.id, name: row.name, unit: materialUnit(row.unit), icon: row.icon, quantity: Number(row.quantity), unitPrice: Number(row.unitPrice) })
    }
    // What was bought from each supplier before: its materials come first and bring their classification and CFOP.
    const memory = [], supplierStates = {}
    for (const entry of [...(store.stockEntries || [])].reverse()) {
      if (entry.undone || !entry.supplierId) continue
      if (entry.supplierUf && !supplierStates[entry.supplierId]) supplierStates[entry.supplierId] = entry.supplierUf
      for (const line of entry.lines) if (!memory.some((row) => row.supplierId === entry.supplierId && row.stock === line.stock && row.materialId === line.materialId)) memory.push({ supplierId: entry.supplierId, stock: line.stock, materialId: line.materialId, classificationId: line.classificationId || null, cfop: line.cfop || null, noteCfop: entry.cfop || null })
    }
    const categories = { factory: await loadStockCategories(pool, 'factory'), admin: await loadStockCategories(pool, 'admin') }
    response.set('Cache-Control', 'no-store').json({ suppliers: sortedByName(store.suppliers), classifications: classificationList(store), cfops: cfopList(store), materials, categories, categoryIcons, memory, supplierStates, canLink: request.actor.role !== 'staff' })
  }))

  // Every entry of a stock (and of one material), newest first.
  router.get('/stock-entries', handle(async (request, response) => {
    const key = Object.hasOwn(stocks, request.query.stock || '') ? request.query.stock : null, materialId = request.query.material ? Number(request.query.material) : null
    const store = await readStore(), records = store.stockEntries || []
    const taken = new Set(records.flatMap((entry) => entry.lines.map((line) => `${line.stock}:${line.movementId}`)))
    const items = records.filter((entry) => entry.lines.some((line) => (!key || line.stock === key) && (materialId == null || Number(line.materialId) === materialId))).map((entry) => entryView(store, entry))
    for (const stock of key ? [key] : Object.keys(stocks)) for (const row of await looseMovements(pool, stock, { materialId })) if (!taken.has(`${stock}:${row.id}`)) items.push(looseView(stock, row))
    items.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))
    response.set('Cache-Control', 'no-store').json({ items, canManage: request.actor.role !== 'staff' })
  }))

  router.post('/stock-entries', handle(async (request, response) => {
    const body = request.body || {}, finance = body.finance
    if (!['payable', 'treasury', 'linked', 'none'].includes(finance)) fail('Escolha o que fazer com a conta a pagar.')
    if (finance === 'linked') onlyAdmin(request, 'Vincular a uma conta já lançada é só para administradores.')
    if (!Array.isArray(body.lines) || !body.lines.length) fail('Inclua pelo menos um material.')
    if (body.lines.length > MAX_LINES) fail(`Inclua até ${MAX_LINES} materiais por entrada.`)
    const clientKey = clean(body.clientKey, 100) || null, issueDate = body.issueDate || null
    if (issueDate && !validDate(issueDate)) fail('Informe uma data de emissão válida.')
    const extras = { freightCents: centsOf(body.freightCents, 'Frete'), taxesCents: centsOf(body.taxesCents, 'Impostos'), discountCents: centsOf(body.discountCents, 'Desconto') }
    const typed = []
    // Categoria (2026-12-05): a new material needs one; for a material already in the stock, another one reclassifies it.
    const categories = { factory: await loadStockCategories(pool, 'factory'), admin: await loadStockCategories(pool, 'admin') }
    for (const [index, raw] of body.lines.entries()) {
      const stock = raw?.stock
      if (!Object.hasOwn(stocks, stock || '')) fail(`Escolha o estoque do material ${index + 1}.`)
      const name = clean(raw.name, 160), quantity = round(raw.quantity), fresh = raw.materialId == null
      if (!name && fresh) fail(`Informe o material da linha ${index + 1}.`)
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999999) fail(`Informe a quantidade de ${name || `material ${index + 1}`}.`)
      if (fresh && raw.unit != null && !validMaterialUnit(raw.unit)) fail(invalidUnitMessage)
      if (fresh && !raw.icon) fail(`Escolha a categoria de ${name}.`)
      const look = raw.icon ? await inventoryAppearance({ icon: raw.icon }, categories[stock]) : {}
      const materialRequestId = raw.materialRequestId == null ? null : clean(raw.materialRequestId, 160)
      if (materialRequestId && stock !== 'factory') fail(`${name}: o pedido de material entra no Estoque.`)
      typed.push({ id: randomUUID(), stock, materialId: fresh ? null : Number(raw.materialId), name, unit: materialUnit(raw.unit ?? stocks[stock].unit), minimum: Math.max(0, Number(raw.minimum) || 0), icon: look.icon || null, quantity, totalCents: centsOf(raw.totalCents, `Valor de ${name || `material ${index + 1}`}`), classificationId: clean(raw.classificationId, 80) || null, cfop: raw.cfop ?? null, materialRequestId, receiptId: materialRequestId ? clean(raw.receiptId, 100) || randomUUID() : null })
    }
    const sumCents = typed.reduce((sum, line) => sum + line.totalCents, 0)
    const costCents = sumCents + extras.freightCents + extras.taxesCents - extras.discountCents
    if (costCents < 0) fail('O desconto não pode ultrapassar o valor da nota.')
    const totalCents = centsOf(body.totalCents, 'Valor da nota') || costCents
    // Freight, taxes and discount belong to the cost of the materials, in proportion to the value of each one.
    const shares = sumCents > 0 ? scaleSplit(typed.map((line) => ({ valueCents: line.totalCents })), costCents, sumCents) : typed.map(() => ({ valueCents: Math.round(costCents / typed.length) }))
    typed.forEach((line, index) => { line.costCents = Math.max(0, shares[index].valueCents) })
    const generates = finance === 'payable' || finance === 'treasury'
    let connection
    const notices = []
    const item = await mutateStore(async (store) => {
      store.stockEntries ||= []
      // The same window sent twice (a connection that dropped after saving) is the same entry.
      const sent = clientKey && store.stockEntries.find((entry) => entry.clientKey === clientKey)
      if (sent) return entryView(store, sent)
      const supplier = body.supplierId ? (store.suppliers || []).find((row) => String(row.id) === String(body.supplierId)) : null
      if (body.supplierId && !supplier) fail('Fornecedor não encontrado.')
      if (!supplier && generates) fail('Selecione o fornecedor para gerar a conta.')
      if (generates && !totalCents) fail('Informe o valor da nota para gerar a conta.')
      const cfop = cfopCode(store, body.cfop), known = new Set(classificationList(store).map((row) => row.id))
      for (const line of typed) {
        line.cfop = cfopCode(store, line.cfop)
        if (line.classificationId && !known.has(line.classificationId)) fail('Classificação não encontrada.')
      }
      const repeated = body.allowDuplicate === true ? null : repeatedNote(store, supplier?.id, body.documentNumber, { ignoreAccounts: !generates })
      if (repeated) fail(`${repeated.message} Confira antes de lançar novamente.`, 409, { duplicate: true, note: true, matches: [...repeated.payables, ...repeated.entries].slice(0, 10).map(noteMatch) })
      const entry = {
        id: nextEntryId(store), clientKey, source: 'entry', createdAt: new Date().toISOString(), createdBy: request.actor.id ?? null, createdByName: request.actor.name || null,
        supplierId: supplier?.id || null, supplierName: supplier?.name || '', supplierUf: /^[A-Z]{2}$/.test(String(body.supplierUf || '')) ? body.supplierUf : '', documentNumber: invoiceNumber(clean(body.documentNumber, 160)), accessKey: /^\d{44}$/.test(String(body.accessKey || '')) ? body.accessKey : '', issueDate,
        totalCents, ...extras, differenceCents: totalCents - costCents, cfop, finance, files: claimFiles(store, body.fileIds || [], request.actor), lines: [], undone: null,
      }
      connection = await pool.getConnection()
      await connection.beginTransaction()
      for (const line of typed) {
        const save = ({ order = null } = {}) => enterMaterial(connection, line, { order, actorName: request.actor.name || null, entryId: entry.id })
        const saved = line.materialRequestId
          ? await receiveRequestedMaterial(store, line.materialRequestId, request.adminId, save, { receiptId: line.receiptId, adminName: request.adminName, allocate: (result, context) => allocateReceivedMaterial(connection, result, context) })
          : await save()
        if (saved.alreadyReceived) fail(`O pedido de ${line.name} já foi recebido.`, 409)
        entry.lines.push({ id: line.id, stock: line.stock, materialId: saved.materialId, movementId: saved.movementId, name: saved.name, unit: saved.unit, quantity: line.quantity, totalCents: line.totalCents, costCents: line.costCents, unitPrice: saved.purchaseUnitPrice, previousUnitPrice: saved.previousUnitPrice, created: saved.created, classificationId: line.classificationId, cfop: line.cfop, materialRequestId: line.materialRequestId, receiptId: line.receiptId, orderCode: saved.orderCode || null })
        notices.push({ stock: line.stock, id: saved.materialId, name: saved.name, unit: saved.unit, quantity: saved.balance, minimum: saved.minimum, previousLow: saved.previousLow })
      }
      store.stockEntries.push(entry)
      if (generates) postPayables(store, request.actor, accountBody(entry, body), { stockEntryId: entry.id, files: entry.files, text: `Criada pela entrada do estoque ${entry.id}` })
      if (finance === 'linked') linkAccounts(store, entry, body.payableIds, request.actor)
      return entryView(store, entry)
    }, { commit: () => connection?.commit(), rollback: () => connection?.rollback() }).finally(() => connection?.release())
    await notify(notices)
    response.status(201).json({ item })
  }))

  // ——— Vincular ———
  // A new account for an entry that has none (Contas a Pagar, or a payment already made, from the same form).
  router.post('/stock-entries/:ref/payable', handle(async (request, response) => {
    const movement = await movementOf(pool, request.params.ref)
    const result = await mutateStore((store) => {
      const entry = entryFor(store, request.params.ref, movement, request.actor), current = accountsOf(store, entry)
      if (current.length) fail(`Esta entrada já tem conta: ${accountList(current.map((row) => row.id))}.`, 409)
      const rows = postPayables(store, request.actor, { ...request.body, previousId: undefined }, { stockEntryId: entry.id, files: entry.files || [], text: `Criada pela entrada do estoque ${entry.id}` })
      Object.assign(entry, { finance: request.body?.treasury === true ? 'treasury' : 'payable', supplierId: rows[0].supplierId, supplierName: rows[0].supplierName, documentNumber: entry.documentNumber || rows[0].documentNumber, issueDate: entry.issueDate || rows[0].issueDate, cfop: entry.cfop || rows[0].cfop || null })
      return { items: rows, entry: entryView(store, entry) }
    })
    response.status(201).json(result)
  }))
  router.post('/stock-entries/:ref/link', handle(async (request, response) => {
    onlyAdmin(request, 'Vincular a uma conta já lançada é só para administradores.')
    const movement = await movementOf(pool, request.params.ref)
    const item = await mutateStore((store) => {
      const entry = entryFor(store, request.params.ref, movement, request.actor), current = accountsOf(store, entry)
      if (current.length) fail(`Esta entrada já tem conta: ${accountList(current.map((row) => row.id))}.`, 409)
      linkAccounts(store, entry, request.body?.payableIds, request.actor)
      return entryView(store, entry)
    })
    response.json({ item })
  }))
  // Only what was linked by hand can be unlinked: an account created by the entry leaves with "Desfazer entrada".
  router.post('/stock-entries/:ref/unlink', handle(async (request, response) => {
    onlyAdmin(request, 'Desvincular é só para administradores.')
    const item = await mutateStore((store) => {
      const entry = (store.stockEntries || []).find((row) => row.id === request.params.ref)
      if (!entry) fail('Entrada não encontrada.', 404)
      if (entry.finance !== 'linked') fail('Esta conta foi criada pela entrada. Para tirar, use "Desfazer entrada".', 409)
      for (const row of accountsOf(store, entry)) { delete row.stockEntryId; payableEvent(store, request.actor, row.id, `Desvinculada da entrada do estoque ${entry.id}`) }
      entry.finance = 'none'
      return entryView(store, entry)
    })
    response.json({ item })
  }))

  // ——— Desfazer entrada ———
  router.post('/stock-entries/:ref/undo', handle(async (request, response) => {
    onlyAdmin(request, 'Desfazer a entrada é só para administradores.')
    let connection
    const notices = []
    const item = await mutateStore(async (store) => {
      const entry = (store.stockEntries || []).find((row) => row.id === request.params.ref)
      if (!entry) fail('Entrada não encontrada.', 404)
      if (entry.undone) fail('Esta entrada já foi desfeita.', 409)
      const { canUndo, undoBlock } = entryView(store, entry)
      if (!canUndo) fail(undoBlock || 'Esta entrada não pode ser desfeita.', 409)
      const rows = accountsOf(store, entry)
      connection = await pool.getConnection()
      await connection.beginTransaction()
      // Backwards, so each average price returns to what it was before that line.
      for (const line of [...entry.lines].reverse()) {
        const back = line.materialRequestId ? undoRequestedReceipt(store, line.materialRequestId, line.receiptId) : null
        const notice = await removeMaterial(connection, line, { entryId: entry.id, returned: back?.allocatedQuantity || 0, orderCode: back?.orderCode || null, actorName: request.actor.name || null })
        if (notice) notices.push(notice)
      }
      // The account goes only when the person asks and nothing of it was paid; otherwise it stays, without the link.
      const removing = request.body?.deleteAccounts === true && rows.length > 0 && !rows.some(settled)
      for (const row of rows) delete row.stockEntryId
      const removed = removing ? removeEntryPayables(store, request.actor, rows, `Excluída ao desfazer a entrada do estoque ${entry.id}`) : []
      if (!removing) for (const row of rows) payableEvent(store, request.actor, row.id, `Entrada do estoque ${entry.id} desfeita: a conta ficou sem vínculo`)
      entry.undone = { at: new Date().toISOString(), by: request.actor.id ?? null, byName: request.actor.name || null, accounts: rows.map((row) => row.id), removed }
      return entryView(store, entry)
    }, { commit: () => connection?.commit(), rollback: () => connection?.rollback() }).finally(() => connection?.release())
    await notify(notices)
    response.json({ item })
  }))

  router.get('/stock-entries/:ref/files/:fileId', handle(async (request, response) => {
    const entry = ((await readStore()).stockEntries || []).find((row) => row.id === request.params.ref)
    const file = entry?.files?.find((item) => item.id === request.params.fileId)
    if (!file) fail('Arquivo não encontrado.', 404)
    response.setHeader('Content-Type', 'application/octet-stream')
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
    await sendStoredFile(response, path.join(payableFiles, file.id))
  }))
  return router
}
