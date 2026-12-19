import { materialUnit } from './materialUnits.js'

const reais = (value) => Number((Number(value) || 0).toFixed(4))
// What the OS opened until 2026-12-18 had taken from the stock by itself (inventoryConsumedQuantity and
// inventoryConsumedCost, in reais); in a new OS it is 0.
export const consumedQuantity = (material) => Number(material.inventoryConsumedQuantity ?? (Number(material.quantity) - (Number(material.purchaseQuantity) || 0))) || 0
export const consumedCost = (material) => material.inventoryConsumedCost != null ? Number(material.inventoryConsumedCost) : reais(consumedQuantity(material) * (Number(material.unitPrice) || 0))
// The planned quantity of an OS whose price is known (`pricedQuantity`) and what it costs (`pricedCost`, in reais): what the
// stock covers, at the price it had at that moment, and what was bought for the OS, at the price paid. What has no real price
// yet keeps the estimate of the offer.
export const pricedQuantity = (material) => material.pricedQuantity != null ? Number(material.pricedQuantity) : consumedQuantity(material)
export const pricedCost = (material) => material.pricedCost != null ? Number(material.pricedCost) : consumedCost(material)

// Almoxarifado › Separado (2026-12-18): the table where the material of each OS waits. A material is in one of three places:
// the stock, the table of an OS (separated) or used in it (delivered to who works on it). Nothing moves by itself, except
// the purchase made for an OS, which goes straight to its table.
// `store.separations` keeps one record per OS ({ id: code, events }) and one per group of "Novo grupo" (separationParts). All
// that is shown is worked out from the events, each with the quantity, what it cost (in reais), who did it, when and, in a
// delivery, who received it. Pure rules, shared by the server and the screens; server/separations.js moves the stock itself.
export const separationTypes = {
  separated: 'Separado do estoque', purchased: 'Compra recebida para a OS', delivered: 'Entregue', undelivered: 'Entrega desfeita: voltou para a mesa',
  returned: 'Devolvido da mesa ao estoque', leftover: 'Sobra devolvida ao estoque', 'purchase-undone': 'Entrada da compra desfeita', used: 'Marcado como usado',
}
// What each event does to the table and to what was used: +1 enters, -1 leaves.
const effects = { separated: [1, 0], purchased: [1, 0], delivered: [-1, 1], used: [-1, 1], undelivered: [1, -1], returned: [-1, 0], 'purchase-undone': [-1, 0], leftover: [0, -1] }
// Made by the system when a purchase arrives: alone, they do not mean that somebody is registering the use of that material.
const automatic = new Set(['purchased', 'purchase-undone'])

export const round = (value) => Number((Number(value) || 0).toFixed(3))
export const lineKey = (stock, materialId) => `${stock}:${materialId}`

// The materials of one record, by where they are now.
export function separationLines(record) {
  const lines = new Map()
  for (const event of record?.events || []) {
    const key = lineKey(event.stock, event.materialId)
    if (!lines.has(key)) lines.set(key, { key, stock: event.stock, materialId: event.materialId, name: event.name, unit: materialUnit(event.unit), table: 0, tableCost: 0, used: 0, usedCost: 0, leftover: 0, purchased: 0, purchasedCost: 0, handled: false, plannedIds: [] })
    const line = lines.get(key), [table, used] = effects[event.type] || [0, 0], quantity = Number(event.quantity) || 0, cost = Number(event.cost) || 0
    line.table = round(line.table + table * quantity); line.tableCost = reais(line.tableCost + table * cost)
    line.used = round(line.used + used * quantity); line.usedCost = reais(line.usedCost + used * cost)
    if (event.type === 'leftover') line.leftover = round(line.leftover + quantity)
    if (automatic.has(event.type)) { line.purchased = round(line.purchased + table * quantity); line.purchasedCost = reais(line.purchasedCost + table * cost) }
    else line.handled = true
    if (event.plannedId && !line.plannedIds.includes(event.plannedId)) line.plannedIds.push(event.plannedId)
  }
  return lines
}
// "Novo grupo" (2026-12-18): materials separated by somebody's choice, under a name, with or without OS. What is for an OS
// goes in the record of that OS (its table, its use and its cost), with the group in `groupId`; what is for none stays in the
// record of the group itself ({ id, group: true, name, orders, events }). So each record has parts: its own and one per group.
export const eventsOfGroup = (record, groupId) => (record?.events || []).filter((event) => (event.groupId || null) === groupId)
// The parts with something of a material on the table (or used). Without `groupId`, all of them, its own first.
export function separationParts(record, key, field, groupId) {
  const ids = groupId === undefined ? [null, ...new Set((record?.events || []).map((event) => event.groupId).filter(Boolean))] : [groupId]
  return ids.map((id) => ({ groupId: id, line: separationLines({ events: eventsOfGroup(record, id) }).get(key) })).filter(({ line }) => line?.[field] > 0)
}
// A quantity taken from those parts, in order, each with what it costs.
export function takeFromParts(parts, quantity, field) {
  const taken = []
  let left = round(quantity)
  for (const { groupId, line } of parts) {
    if (!(left > 0)) break
    const amount = round(Math.min(left, line[field]))
    taken.push({ groupId, quantity: amount, cost: shareCost(amount, line[field], line[`${field}Cost`]) })
    left = round(left - amount)
  }
  return taken
}
// What is out of the stock for an OS, of one item: separated or bought for it, without what came back from the table (it will
// be separated again). What was left over after being delivered is not needed any more.
export const outOfStock = (record, materialId) => round((record?.events || []).filter((event) => event.stock === 'factory' && Number(event.materialId) === Number(materialId))
  .reduce((total, event) => total + (['separated', 'purchased'].includes(event.type) ? 1 : ['returned', 'purchase-undone'].includes(event.type) ? -1 : 0) * Number(event.quantity), 0))
// The cost of `quantity` taken from a part of a line that has `total` for `cost`: all of it costs exactly what is there.
export const shareCost = (quantity, total, cost) => quantity >= total - 1e-6 ? reais(cost) : reais(total > 0 ? cost * quantity / total : 0)

// What was planned in the OS beside what was separated and used. A material of the OS is the item of the stock it is linked
// to (two lines of the same item count together); one without the link is the material chosen for it when it was separated.
export function orderSeparation(order, record) {
  const lines = separationLines(record), groups = new Map()
  for (const material of order?.resources?.materials || []) {
    const chosen = material.inventoryId == null ? [...lines.values()].find((line) => line.plannedIds.includes(material.id)) : null
    const key = material.inventoryId != null ? lineKey('factory', material.inventoryId) : chosen?.key || `planned:${material.id}`
    if (!groups.has(key)) groups.set(key, { key, name: material.name, unit: materialUnit(material.unit), materials: [], planned: 0, taken: 0, takenCost: 0, plannedCost: 0, toBuy: 0 })
    const group = groups.get(key), quantity = Number(material.quantity) || 0, before = consumedQuantity(material), priced = pricedQuantity(material)
    group.materials.push(material)
    group.planned = round(group.planned + quantity)
    group.toBuy = round(group.toBuy + (Number(material.purchaseQuantity) || 0))
    // What left the stock by itself when the OS was opened (until 2026-12-18) counts as used.
    group.taken = round(group.taken + before); group.takenCost = reais(group.takenCost + consumedCost(material))
    group.plannedCost = reais(group.plannedCost + pricedCost(material) + (quantity - priced) * (Number(material.unitPrice) || 0))
  }
  const rows = [...groups.values()].map((group) => {
    const line = lines.get(group.key)
    const row = { ...group, stock: line?.stock || (group.key.startsWith('factory:') ? 'factory' : null), materialId: line?.materialId ?? (group.key.startsWith('factory:') ? Number(group.key.slice(8)) : null), table: 0, tableCost: 0, used: 0, usedCost: 0, leftover: 0, purchased: 0, purchasedCost: 0, handled: false, ...(line ? numbersOf(line) : {}), outside: false }
    // What came back after being delivered was left over, so it is not missing; what came back from the table is.
    return { ...row, missing: round(Math.max(0, row.planned - row.taken - row.used - row.table - row.leftover)) }
  })
  for (const line of lines.values()) if (!groups.has(line.key) && (line.table > 0 || line.used > 0 || line.leftover > 0)) rows.push({ ...line, materials: [], planned: 0, taken: 0, takenCost: 0, plannedCost: 0, toBuy: 0, missing: 0, outside: true })
  return rows
}
const numbersOf = ({ table, tableCost, used, usedCost, leftover, purchased, purchasedCost, handled }) => ({ table, tableCost, used, usedCost, leftover, purchased, purchasedCost, handled })

// What the material of an OS costs. While nobody separated a material, it costs what was planned (as always). From then on it
// costs what was really used, plus what is on the table and, while the OS is in progress, the estimate of what is missing.
// What stays on the table of a finished OS counts until somebody says what it was: returned or used.
export function separationCost(order, record, completed) {
  return orderSeparation(order, record).reduce((total, row) => {
    if (!row.handled && !row.outside) return total + row.plannedCost
    const actual = row.takenCost + row.usedCost + row.tableCost
    if (completed || !(row.missing > 0)) return total + actual
    const left = row.planned - row.taken - row.purchased, leftCost = row.plannedCost - row.takenCost - row.purchasedCost
    const price = left > 1e-6 ? Math.max(0, leftCost) / left : row.planned > 0 ? row.plannedCost / row.planned : 0
    return total + actual + row.missing * price
  }, 0)
}
// Difference between the real and the estimated material cost of an OS, in cents.
export function materialCostDeltaCents(order, record = null, completed = order?.operation?.status === 'completed') {
  const estimated = (order?.resources?.materials || []).reduce((total, material) => total + (Number(material.quantity) || 0) * (Number(material.unitPrice) || 0), 0)
  return Math.round((separationCost(order, record, completed) - estimated) * 100)
}
export const onTable = (record) => [...separationLines(record).values()].filter((line) => line.table > 0)
