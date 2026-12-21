import express from 'express'
import { randomUUID } from 'node:crypto'
import { adminNoticeRow } from './adminInventory.js'
import { employeeRecords, isPanel } from './employeeAccess.js'
import { formatQuantity, validQuantityFor } from './materialUnits.js'
import { workTitle } from './offerItems.js'
import { operationStates } from './reportData.js'
import { eventsOfGroup, lineKey, onTable, orderSeparation, round, separationLines, separationParts, takeFromParts } from './separationRules.js'
import { RETURNS, lockMaterial, moveIn, moveOut, stocks } from './stockMovements.js'
import { currentServiceLocation } from './serviceLocation.js'
import { mutateStore, readStore } from './store.js'

// Almoxarifado › Separado: what moves the material between the stock, the table of an OS and its use (the rules are in
// separationRules.js). The stock and the record of the OS are saved together: either both change or none.
// `code` is the OS (none in a group without OS) and `group` the record of the group, when the work is done in one.
const MAX_LINES = 100
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const clean = (value, limit) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const asMaterial = (line) => ({ stock: line.stock, materialId: line.materialId, name: line.name, unit: line.unit })
// The administrative stock has no column for the OS, so its code goes in the notes; so does the group of a material of an OS.
const movementNotes = (key, code, group, text, notes) => [key === 'admin' && code && `${text} · ${code}`, code && group && `Grupo ${group.name}`].filter(Boolean).join(' · ') || notes || null
const placeOf = (store, code, group) => code ? recordOf(store, code) : group
// Without a group, an OS moves what is anywhere on its table; a group moves only what is its own.
const partOf = (code, group) => code && group ? group.id : undefined
const total = (parts, field) => round(parts.reduce((sum, { line }) => sum + line[field], 0))

export function recordOf(store, code) {
  store.separations ||= []
  let record = store.separations.find((item) => item.id === code)
  if (!record) { record = { id: code, events: [] }; store.separations.push(record) }
  return record
}
const addEvent = (record, actor, type, material, quantity, cost, extra = {}) => {
  const event = { id: randomUUID(), at: new Date().toISOString(), type, ...asMaterial(material), quantity: round(quantity), cost: Number(Number(cost).toFixed(4)), byId: actor?.id ?? null, byName: actor?.name || null, ...extra }
  record.events.push(event)
  return event
}
const notice = (key, material, balance) => ({ stock: key, id: material.id, name: material.name, unit: material.unit, quantity: balance, minimum: material.minimum, previousLow: material.quantity <= material.minimum })

async function materialFor(connection, stock, materialId) {
  const material = await lockMaterial(connection, stock, materialId)
  if (!material) fail('Material não encontrado no estoque.', 404)
  return material
}
function checkQuantity(quantity, material) {
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999999) fail(`Informe a quantidade de ${material.name}.`)
  if (!validQuantityFor(quantity, material.unit)) fail(`${material.name}: material contado por unidade aceita só quantidades inteiras.`)
}

// Stock → table.
export async function separate(connection, store, { code = null, group = null, stock, materialId, quantity, plannedId = null, notes = '', actor, requestId = null }) {
  const material = await materialFor(connection, stock, materialId), amount = round(quantity)
  checkQuantity(amount, material)
  if (amount > material.quantity + 1e-6) fail(`${material.name}: o ${stocks[stock].label} tem ${formatQuantity(material.quantity, material.unit)}.`, 409)
  const moved = await moveOut(connection, stock, material, { quantity: amount, destination: code ? 'Separado para a OS' : `Separado no grupo ${group.name}`, orderCode: code, notes: movementNotes(stock, code, group, 'Separado', notes), actorName: actor?.name || null })
  addEvent(placeOf(store, code, group), actor, 'separated', { stock, materialId: material.id, name: material.name, unit: material.unit }, amount, amount * moved.unitPrice, { movementId: moved.movementId, plannedId, notes, requestId, ...(partOf(code, group) ? { groupId: group.id } : {}) })
  return notice(stock, material, moved.balance)
}

// The purchase made for an OS, right after it entered the stock: the part the OS asked for goes to its table at the price
// paid, and the average price of the stock is the one it would have without that part.
export async function purchaseToTable(connection, store, order, { materialId, quantity, unitPrice, received, previousUnitPrice = null, receiptId = null, plannedId = null, actor }) {
  const material = await materialFor(connection, 'factory', materialId), amount = round(quantity)
  const before = round(material.quantity - received), rest = round(material.quantity - amount)
  const price = previousUnitPrice == null ? unitPrice : rest > 0 ? (before * previousUnitPrice + (received - amount) * unitPrice) / rest : previousUnitPrice
  const moved = await moveOut(connection, 'factory', material, { quantity: amount, unitPrice, nextPrice: price, destination: 'Separado para a OS', orderCode: order.code, notes: 'Compra recebida para a OS' })
  addEvent(recordOf(store, order.code), actor, 'purchased', { stock: 'factory', materialId: material.id, name: material.name, unit: material.unit }, amount, amount * unitPrice, { movementId: moved.movementId, receiptId, plannedId })
  return moved
}
// "Desfazer entrada" of that purchase: what went to the table comes back to the stock before the entry is undone.
export function undoPurchaseOnTable(store, code, receiptId, actor) {
  const record = (store.separations || []).find((item) => item.id === code)
  const bought = record?.events.filter((event) => event.type === 'purchased' && event.receiptId === receiptId) || []
  if (!bought.length || record.events.some((event) => event.type === 'purchase-undone' && event.receiptId === receiptId)) return null
  const quantity = round(bought.reduce((total, event) => total + event.quantity, 0)), cost = bought.reduce((total, event) => total + event.cost, 0), [event] = bought
  // The purchase went to the table of the OS, not to a group: what a group has of the same material is another thing.
  const line = separationLines({ events: eventsOfGroup(record, null) }).get(lineKey(event.stock, event.materialId))
  if (line.table + 1e-6 < quantity) fail(`Não é possível desfazer: ${event.name} desta compra já saiu da mesa da ${code}. Devolva em Almoxarifado › Separado antes.`, 409)
  addEvent(record, actor, 'purchase-undone', event, quantity, cost, { receiptId })
  return { quantity, unitPrice: cost / quantity }
}

// Table → who works on the OS. Delivered is used.
export function deliver(store, { code = null, group = null, stock, materialId, quantity, receiver = null, notes = '', actor, requestId = null, type = 'delivered' }) {
  const record = placeOf(store, code, group), parts = separationParts(record, lineKey(stock, materialId), 'table', partOf(code, group)), amount = round(quantity)
  if (!parts.length) fail(group ? 'Este material não está separado neste grupo.' : 'Este material não está na mesa desta OS.', 409)
  const [{ line }] = parts, available = total(parts, 'table')
  checkQuantity(amount, line)
  if (amount > available + 1e-6) fail(`${line.name}: ${group ? 'o grupo' : `a mesa da ${code}`} tem ${formatQuantity(available, line.unit)}.`, 409)
  for (const { groupId, quantity: part, cost } of takeFromParts(parts, amount, 'table')) addEvent(record, actor, type, line, part, cost, { receiverId: receiver?.id ?? null, receiverName: receiver?.name || null, notes, requestId, ...(groupId ? { groupId } : {}) })
}

// Back: from the table to the stock, or what was delivered to the stock (left over) or to the table (typed wrong).
export async function giveBack(connection, store, { code = null, group = null, stock, materialId, quantity, from = 'table', to = 'stock', notes = '', actor, requestId = null, destination = code ? RETURNS[0] : RETURNS[2] }) {
  const record = placeOf(store, code, group), parts = separationParts(record, lineKey(stock, materialId), from, partOf(code, group)), amount = round(quantity)
  if (!parts.length) fail(from === 'used' ? `Este material não foi entregue ${group ? 'neste grupo' : 'para esta OS'}.` : group ? 'Este material não está separado neste grupo.' : 'Este material não está na mesa desta OS.', 409)
  const [{ line }] = parts, available = total(parts, from)
  checkQuantity(amount, line)
  if (amount > available + 1e-6) fail(`${line.name}: ${from === 'used' ? 'foram entregues' : 'a mesa tem'} ${formatQuantity(available, line.unit)}.`, 409)
  const taken = takeFromParts(parts, amount, from), cost = taken.reduce((sum, part) => sum + part.cost, 0)
  const register = (type, extra = {}) => { for (const part of taken) addEvent(record, actor, type, line, part.quantity, part.cost, { ...extra, notes, requestId, ...(part.groupId ? { groupId: part.groupId } : {}) }) }
  if (from === 'used' && to === 'table') { register('undelivered'); return null }
  const material = await lockMaterial(connection, stock, materialId)
  if (!material) fail(`${line.name} não está mais no ${stocks[stock].label}.`, 404)
  const moved = await moveIn(connection, stock, material, { quantity: amount, cost, destination, orderCode: code, notes: movementNotes(stock, code, group, 'Devolvido', notes) || (code ? null : `Grupo ${group.name}`), actorName: actor?.name || null })
  register(from === 'used' ? 'leftover' : 'returned', { movementId: moved.movementId })
  return notice(stock, material, moved.balance)
}

// Everything on the table of an OS goes back (its acceptance was undone, or what was left over when it was finished).
export async function clearTable(connection, store, code, { actor, destination, requestId = null }) {
  const record = (store.separations || []).find((item) => item.id === code), moved = []
  for (const line of onTable(record)) moved.push({ ...asMaterial(line), quantity: line.table, notice: await giveBack(connection, store, { code, stock: line.stock, materialId: line.materialId, quantity: line.table, actor, destination, requestId }) })
  return moved
}
export const deliveredTo = (store, code) => [...separationLines((store.separations || []).find((item) => item.id === code)).values()].some((line) => line.used > 0)
// A material of the stock still on some table: it cannot be removed nor change its unit.
export function tablesWith(store, stock, materialId) {
  return (store.separations || []).flatMap((record) => onTable(record).filter((line) => line.stock === stock && Number(line.materialId) === Number(materialId)).map((line) => ({ code: record.id, place: record.group ? `separado no grupo ${record.name}` : `na mesa da ${record.id}`, quantity: line.table, unit: line.unit })))
}

// What is on the tables, by material of one stock: shown beside its balance.
export function tableTotals(store, stock) {
  const totals = new Map()
  for (const record of store.separations || []) for (const line of onTable(record)) if (line.stock === stock) totals.set(Number(line.materialId), round((totals.get(Number(line.materialId)) || 0) + line.table))
  return totals
}
export const onTablesMessage = (tables, what) => `Há ${tables.slice(0, 3).map((row) => `${formatQuantity(row.quantity, row.unit)} ${row.place}`).join(', ')}${tables.length > 3 ? ` e em mais ${tables.length - 3} separações` : ''}: ${what} até ser devolvido ou usado.`

const finished = (state) => state?.status === 'completed'
async function statesOf(pool, orders) {
  const states = new Map(orders.map((order) => [order.code, order.operation || null]))
  if (pool && orders.length) for (const row of await operationStates(orders, pool)) states.set(row.order_code, typeof row.data === 'string' ? JSON.parse(row.data) : row.data)
  return states
}

// `operationsPool`: where the state of the OS is (the same database in production; another one in some tests).
export default function createSeparationsRouter(pool, requireAdmin, accounts, { recordInventoryNotification = async () => {}, operationsPool = pool } = {}) {
  const router = express.Router()
  router.use('/separations', requireAdmin)
  const handle = (task) => async (request, response, next) => { try { await task(request, response) } catch (error) { if (!error.status) return next(error); response.status(error.status).json({ message: error.message }) } }
  const actorOf = async (request) => { const account = await accounts?.account(request.adminId).catch(() => null); return { id: request.adminId ?? null, name: account?.name || request.adminName || null } }
  const people = async () => (await employeeRecords(operationsPool)).filter((employee) => employee.active !== false && !isPanel(employee)).map(({ id, name }) => ({ id: String(id), name })).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))

  async function stockRows() {
    const rows = []
    for (const [key, stock] of Object.entries(stocks)) {
      const [items] = await pool.query(`SELECT id, name, unit, icon, photo, ${stock.quantity} AS quantity, unit_price AS unitPrice FROM ${stock.materials} ORDER BY name`)
      for (const item of items) rows.push({ ...item, stock: key, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice) })
    }
    return rows
  }
  // An OS as the screen shows it: its materials with what is planned, missing, on the table and used, and the balance of each.
  // `groups`: the names of the groups, by id, to say which of them has part of what is on the table.
  function view(order, record, state, balances, groups, withEvents = false) {
    const lines = orderSeparation(order, record).map(({ materials, tableCost, usedCost, takenCost, plannedCost, purchased, purchasedCost, handled, ...row }) => {
      const item = row.materialId == null ? null : balances.get(lineKey(row.stock, row.materialId))
      const inGroups = row.table > 0 ? separationParts(record, row.key, 'table').filter((part) => part.groupId).map((part) => ({ name: groups.get(part.groupId) || '', table: part.line.table })) : []
      return { ...row, inGroups, name: item?.name || row.name, unit: item?.unit || row.unit, balance: item ? item.quantity : null, icon: item?.icon || null, photo: item?.photo || null, plannedIds: materials.map((material) => material.id), details: [...new Set(materials.map((material) => material.detail).filter(Boolean))] }
    })
    const completed = finished(state)
    return {
      code: order.code, offerId: order.offerId, title: workTitle(order), service: order.service, company: order.company, deadline: order.deadline || null, quantity: order.quantity, quantityUnit: order.quantityUnit || null,
      urgency: order.resources?.urgency || null, serviceLocation: currentServiceLocation(order), labelNumber: order.labelNumber || null, createdAt: order.createdAt, status: state?.status || 'waiting', completed, completedAt: state?.completedAt || null, concluded: Boolean(state?.completionAcknowledgedAt),
      lines: completed ? lines.map((line) => ({ ...line, missing: 0 })) : lines, lastAt: record?.events.at(-1)?.at || null, ...(withEvents ? { events: [...(record?.events || [])].reverse().map((event) => event.groupId ? { ...event, groupName: groups.get(event.groupId) || '' } : event) } : {}),
    }
  }
  // A group as the screen shows it: what is in its own record and what it has in the record of each OS.
  function groupView(group, store, states, balances, withEvents = false) {
    const orders = new Map((store.orders || []).map((order) => [order.code, order]))
    const sources = [...(store.separations || []).filter((record) => !record.group).map((record) => ({ code: record.id, events: eventsOfGroup(record, group.id) })), { code: null, events: group.events }].filter((source) => source.events.length)
    const lines = sources.flatMap(({ code, events }) => [...separationLines({ events }).values()].filter((line) => line.table > 0 || line.used > 0 || line.leftover > 0).map((line) => {
      const item = balances.get(line.key)
      return { key: `${code || 'grupo'}|${line.key}`, stock: line.stock, materialId: line.materialId, name: item?.name || line.name, unit: item?.unit || line.unit, table: line.table, used: line.used, leftover: line.leftover, orderCode: code, orderTitle: code ? workTitle(orders.get(code) || {}) : '', balance: item ? item.quantity : null, icon: item?.icon || null, photo: item?.photo || null, missing: 0, taken: 0, details: [] }
    }))
    const events = sources.flatMap(({ code, events: list }) => list.map((event) => ({ ...event, orderCode: code }))).sort((left, right) => right.at.localeCompare(left.at))
    return {
      code: group.id, group: true, title: group.name, createdAt: group.createdAt, createdBy: group.createdByName || null, completed: false, lines, lastAt: events[0]?.at || null,
      orders: group.orders.filter((code) => orders.has(code)).map((code) => ({ code, title: workTitle(orders.get(code)), company: orders.get(code).company || '', completed: finished(states.get(code)) })), ...(withEvents ? { events } : {}),
    }
  }
  const groupsOf = (store) => (store.separations || []).filter((record) => record.group)
  const namesOf = (store) => new Map(groupsOf(store).map((group) => [group.id, group.name]))
  // The address of the routes: an OS or a group.
  function targetOf(store, code) {
    const order = (store.orders || []).find((item) => item.code === code), group = order ? null : groupsOf(store).find((item) => item.id === code)
    if (!order && !group) fail(String(code).startsWith('SEP-') ? 'Grupo não encontrado.' : 'OS não encontrada.', 404)
    return { order: order || null, group: group || null }
  }
  // Nothing is separated for an OS already finished.
  async function checkOpen(store, codes) {
    const orders = [...new Set(codes)].map((code) => (store.orders || []).find((order) => order.code === code) || fail(`${code}: OS não encontrada.`, 404))
    const states = await statesOf(operationsPool, orders), done = orders.find((order) => finished(states.get(order.code)))
    if (done) fail(`A ${done.code} já foi concluída.`, 409)
  }
  const balancesOf = async () => new Map((await stockRows()).map((row) => [lineKey(row.stock, row.id), row]))
  // The OS in progress with some material, and the finished ones with something still on the table or used through here.
  async function listed() {
    const store = await readStore(), records = new Map((store.separations || []).map((record) => [record.id, record]))
    const groups = groupsOf(store), names = namesOf(store), chosen = new Set(groups.flatMap((group) => group.orders))
    const orders = (store.orders || []).filter((order) => records.has(order.code) || chosen.has(order.code) || order.resources?.materials?.length)
    const [states, balances] = await Promise.all([statesOf(operationsPool, orders), balancesOf()])
    const shown = orders.filter((order) => records.get(order.code)?.events.length || order.resources?.materials?.length && !finished(states.get(order.code)))
    return { items: [...groups.map((group) => groupView(group, store, states, balances)), ...shown.map((order) => view(order, records.get(order.code), states.get(order.code), balances, names))] }
  }
  async function one(code) {
    const store = await readStore(), { order, group } = targetOf(store, code)
    const orders = group ? (store.orders || []).filter((item) => group.orders.includes(item.code)) : [order]
    const [states, balances] = await Promise.all([statesOf(operationsPool, orders), balancesOf()])
    return group ? groupView(group, store, states, balances, true) : view(order, (store.separations || []).find((item) => item.id === code), states.get(code), balances, namesOf(store), true)
  }

  router.get('/separations', handle(async (_request, response) => response.set('Cache-Control', 'no-store').json({ items: (await listed()).items })))
  router.get('/separations/options', handle(async (_request, response) => {
    const [employees, materials, store] = await Promise.all([people(), stockRows(), readStore()]), orders = store.orders || [], states = await statesOf(operationsPool, orders)
    // The OS a group may be for: the ones in progress, the newest first.
    response.set('Cache-Control', 'no-store').json({ employees, materials, orders: orders.filter((order) => !finished(states.get(order.code))).map((order) => ({ code: order.code, title: workTitle(order), company: order.company || '' })).sort((left, right) => right.code.localeCompare(left.code)) })
  }))
  router.get('/separations/:code', handle(async (request, response) => response.set('Cache-Control', 'no-store').json({ item: await one(request.params.code) })))

  // The body: the OS (or the group) in the address, `items` with the materials and quantities, and `requestId` (the same press sent twice,
  // after a connection that dropped, is done once).
  const itemsOf = (body) => {
    if (!Array.isArray(body?.items) || !body.items.length) fail('Escolha pelo menos um material.')
    if (body.items.length > MAX_LINES) fail(`Escolha até ${MAX_LINES} materiais por vez.`)
    return body.items.map((item) => {
      if (!Object.hasOwn(stocks, item?.stock || '') || !Number.isInteger(Number(item.materialId)) || Number(item.materialId) <= 0) fail('Escolha o material.')
      return { stock: item.stock, materialId: Number(item.materialId), quantity: Number(item.quantity), plannedId: item.plannedId ? clean(item.plannedId, 160) : null, orderCode: item.orderCode ? clean(item.orderCode, 40) : null, from: item.from === 'used' ? 'used' : 'table', to: item.to === 'table' ? 'table' : 'stock' }
    })
  }
  // `change` says what moved. In a group, each material is for the OS chosen for it (one of the group) or for none.
  const placed = ({ order, group }, { orderCode, ...item }) => {
    if (!group) return { ...item, code: order.code }
    if (orderCode && !group.orders.includes(orderCode)) fail(`A ${orderCode} não está neste grupo.`, 409)
    return { ...item, code: orderCode, group }
  }
  const action = (change, { create = false } = {}) => handle(async (request, response) => {
    const body = request.body || {}, requestId = clean(body.requestId, 100) || null, notes = clean(body.notes, 300), actor = await actorOf(request)
    let connection, notices = [], code = request.params.code
    await mutateStore(async (store) => {
      const before = requestId && (store.separations || []).find((record) => create ? record.group && record.requestId === requestId : record.events.some((event) => event.requestId === requestId))
      if (before) { if (create) code = before.id; return }
      const target = create ? { order: null, group: await newGroup(store, body, actor, requestId) } : targetOf(store, code)
      if (create) code = target.group.id
      connection = await pool.getConnection()
      await connection.beginTransaction()
      notices = (await change({ connection, store, target, body, common: { notes, actor, requestId } })).filter(Boolean)
    }, { commit: () => connection?.commit(), rollback: () => connection?.rollback() }).finally(() => connection?.release())
    for (const { stock, previousLow, ...row } of notices) await recordInventoryNotification(stock === 'admin' ? adminNoticeRow(row) : row, previousLow)
    response.status(create ? 201 : 200).json({ item: await one(code) })
  })

  // "Novo grupo": a name, the OS it is for (none, one or several) and the materials chosen by whoever separates.
  const groupName = (body) => clean(body?.name, 80) || fail('Informe o nome do grupo.')
  const groupOrders = (body) => [...new Set((Array.isArray(body?.orders) ? body.orders : []).map((code) => clean(code, 40)).filter(Boolean))].slice(0, MAX_LINES)
  async function newGroup(store, body, actor, requestId) {
    const name = groupName(body), orders = groupOrders(body)
    await checkOpen(store, orders)
    store.separations ||= []
    const last = Math.max(0, ...groupsOf(store).map((group) => Number(group.id.slice(4)) || 0))
    const group = { id: `SEP-${String(last + 1).padStart(4, '0')}`, group: true, name, orders, createdAt: new Date().toISOString(), createdById: actor.id, createdByName: actor.name, requestId, events: [] }
    store.separations.push(group)
    return group
  }
  const separateItems = async ({ connection, store, target, body, common }) => {
    const notices = [], items = itemsOf(body).map((item) => placed(target, item))
    const planned = new Set((target.order?.resources?.materials || []).filter((material) => material.inventoryId == null).map((material) => material.id))
    await checkOpen(store, items.map((item) => item.code).filter(Boolean))
    for (const item of items) notices.push(await separate(connection, store, { ...common, ...item, plannedId: planned.has(item.plannedId) ? item.plannedId : null }))
    return notices
  }
  router.post('/separations/groups', action(separateItems, { create: true }))
  router.put('/separations/groups/:code', handle(async (request, response) => {
    const { code } = request.params, name = groupName(request.body), orders = groupOrders(request.body)
    await mutateStore(async (store) => {
      const { group } = targetOf(store, code)
      if (!group) fail('Grupo não encontrado.', 404)
      await checkOpen(store, orders.filter((item) => !group.orders.includes(item)))
      for (const removed of group.orders.filter((item) => !orders.includes(item))) {
        const record = (store.separations || []).find((item) => item.id === removed)
        if ([...separationLines({ events: eventsOfGroup(record, group.id) }).values()].some((line) => line.table > 0 || line.used > 0)) fail(`A ${removed} tem material neste grupo. Devolva o material antes de retirar a OS.`, 409)
      }
      Object.assign(group, { name, orders })
    })
    response.json({ item: await one(code) })
  }))
  router.post('/separations/:code/separate', action(separateItems))
  router.post('/separations/:code/deliver', action(async ({ store, target, body, common }) => {
    const receiver = (await people()).find((person) => person.id === String(body.employeeId ?? ''))
    if (!receiver) fail('Selecione o funcionário que recebeu o material.')
    for (const item of itemsOf(body)) deliver(store, { ...common, ...placed(target, item), receiver })
    return []
  }))
  router.post('/separations/:code/return', action(async ({ connection, store, target, body, common }) => {
    const notices = []
    for (const item of itemsOf(body)) notices.push(await giveBack(connection, store, { ...common, ...placed(target, item) }))
    return notices
  }))
  // What was left on the table of an OS being finished: everything back to the stock, or everything used.
  router.post('/separations/:code/leftovers', action(async ({ connection, store, target, body, common: { actor, requestId } }) => {
    const code = target.order?.code || fail('OS não encontrada.', 404)
    const left = onTable((store.separations || []).find((item) => item.id === code))
    if (!left.length) fail(`Não há material na mesa da ${code}.`, 409)
    if (body.action === 'return') return (await clearTable(connection, store, code, { actor, requestId })).map((row) => row.notice)
    if (body.action !== 'use') fail('Escolha devolver ou marcar como usado.')
    for (const line of left) deliver(store, { code, stock: line.stock, materialId: line.materialId, quantity: line.table, actor, requestId, type: 'used' })
    return []
  }))
  return router
}
