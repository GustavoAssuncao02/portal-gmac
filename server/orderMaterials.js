import { materialUnit } from './materialUnits.js'
import { consumedQuantity, outOfStock, pricedCost, pricedQuantity } from './separationRules.js'
const normalize = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('pt-BR')
const fail = (status, message) => { const error = new Error(message); error.status = status; throw error }
const kg = (value) => Number(Number(value).toFixed(3))
const reais = (value) => Number(Number(value).toFixed(4))

// Since 2026-12-18 nothing leaves the stock by itself: opening an OS or raising a quantity only tells what the stock covers
// and what is left to buy. The material leaves it in Almoxarifado › Separado (server/separations.js).
// The quantity of an OS material whose price is known grows with what the stock covers and with what is bought for it.
export function addPriced(material, quantity, unitPrice) {
  const total = kg(Math.max(0, pricedQuantity(material) + quantity)), cost = reais(Math.max(0, pricedCost(material) + quantity * (Number(unitPrice) || 0)))
  Object.assign(material, { pricedQuantity: total, pricedCost: cost })
}
// A smaller quantity in the OS costs less, in proportion; what had already left the stock keeps its cost.
export function trimPriced(material) {
  if (material.pricedQuantity == null) return
  const kept = kg(Math.max(Number(material.quantity) || 0, Number(material.inventoryConsumedQuantity) || 0)), before = Number(material.pricedQuantity)
  if (kept < before) Object.assign(material, { pricedQuantity: kept, pricedCost: reais(Number(material.pricedCost) * kept / before) })
}

// How much of a line needs no purchase: what had left the stock for it and what the stock (or a purchase received) covers.
export const coveredQuantity = (material) => Math.max(Number(material?.inventoryConsumedQuantity) || 0, material?.purchaseQuantity != null ? kg(Number(material.quantity) - Number(material.purchaseQuantity)) : Number(material?.inventoryConsumedQuantity ?? material?.stockAvailable) || 0)
const statusOf = (material) => material.inventoryId == null ? 'unknown' : !(Number(material.purchaseQuantity) > 0) ? 'available' : Number(material.quantity) > Number(material.purchaseQuantity) ? 'partial' : 'missing'
// The totals of each stock item of the OS follow its lines.
export function updateMaterialGroups(order) {
  const materials = order.resources?.materials || []
  for (const material of materials.filter((item) => item.inventoryId != null)) {
    const group = materials.filter((item) => item.inventoryId === material.inventoryId)
    const pending = kg(group.reduce((total, item) => total + (Number(item.purchaseQuantity) || 0), 0))
    Object.assign(material, { groupPurchaseQuantity: pending, groupStockStatus: pending > 0 ? group.some((item) => coveredQuantity(item) > 0) ? 'partial' : 'missing' : 'available' })
    const summary = order.inventoryConsumption?.materials?.find((row) => row.inventoryId === material.inventoryId)
    if (summary) Object.assign(summary, { quantity: kg(group.reduce((total, item) => total + Number(item.quantity), 0)), consumedQuantity: kg(group.reduce((total, item) => total + consumedQuantity(item), 0)), purchaseQuantity: pending })
  }
}

// What a line still counts on from the stock: covered, and not taken out for it yet.
const waitingQuantity = (material) => Math.max(0, Number(material.quantity) - (Number(material.purchaseQuantity) || 0) - (Number(material.inventoryConsumedQuantity) || 0)) || 0

// What already left the stock for each OS (an exit with its number: separated, or taken out by hand), without what came back
// from its table and will be separated again. Map of codes to a Map of stock items to quantities.
async function takenFor(connection, store, codes) {
  const taken = new Map(codes.map((code) => [code, new Map()]))
  const [exits] = await connection.query("SELECT order_code AS code, material_id AS materialId, SUM(quantity_kg) AS quantity FROM inventory_movements WHERE movement_type = 'exit' AND order_code IN (?) GROUP BY order_code, material_id", [codes])
  for (const row of exits) taken.get(row.code)?.set(Number(row.materialId), Number(row.quantity) || 0)
  for (const record of store?.separations || []) {
    const items = taken.get(record.id)
    if (items) for (const event of record.events) if (event.stock === 'factory' && ['returned', 'purchase-undone'].includes(event.type)) items.set(Number(event.materialId), kg((items.get(Number(event.materialId)) || 0) - Number(event.quantity)))
  }
  return taken
}

// What the other OS in progress count on from each item of the stock. Without it two OS would count on the same balance
// and the second one would not ask for the purchase. It ends when the OS is finished, or as its material leaves the stock.
export async function reservedByOthers(connection, store, code) {
  const reserved = new Map()
  const open = (store?.orders || []).filter((order) => order.code !== code && order.materialsCheckedAt && order.operation?.status !== 'completed' && (order.resources?.materials || []).some((material) => material.inventoryId != null && waitingQuantity(material) > 0))
  if (!connection || !open.length) return reserved
  const codes = open.map((order) => order.code)
  const [finished] = await connection.query("SELECT order_code AS code FROM order_operations WHERE order_code IN (?) AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')) = 'completed'", [codes])
  const exits = await takenFor(connection, store, codes)
  const done = new Set(finished.map((row) => row.code))
  for (const order of open.filter((item) => !done.has(item.code))) {
    const waiting = new Map()
    for (const material of order.resources.materials) if (material.inventoryId != null) waiting.set(Number(material.inventoryId), (waiting.get(Number(material.inventoryId)) || 0) + waitingQuantity(material))
    for (const [id, quantity] of waiting) {
      reserved.set(id, kg((reserved.get(id) || 0) + Math.max(0, quantity - (exits.get(order.code).get(id) || 0))))
    }
  }
  return reserved
}

// An OS that needs more of a material: the increase (already pending, from the edit) stops being a purchase as far as the
// stock covers it. Nothing leaves the stock, so what this OS and the others already count on is discounted. Only the
// increase counts: a request already open is not touched. Runs in the transaction that saves the OS.
export async function coverOrderIncrease(connection, order, previousMaterials = [], store = null) {
  const materials = order.resources?.materials || []
  let others = null
  const record = (store?.separations || []).find((item) => item.id === order.code)
  for (const material of materials) {
    const before = previousMaterials.find((item) => item.id === material.id)
    if (!before || before.stockAvailable == null) continue
    trimPriced(material)
    if (!connection || material.inventoryId == null) continue
    const increase = kg(Number(material.quantity) - Number(before.quantity)), pending = Number(material.purchaseQuantity) || 0
    if (!(increase > 0) || !(pending > 0)) continue
    const [[item]] = await connection.execute('SELECT id, quantity_kg, unit_price FROM inventory_materials WHERE id = ?', [material.inventoryId])
    if (!item) continue
    others ||= await reservedByOthers(connection, store, order.code)
    const mine = materials.filter((entry) => entry.inventoryId === material.inventoryId).reduce((total, entry) => total + waitingQuantity(entry), 0) - outOfStock(record, material.inventoryId)
    const waiting = (others.get(Number(material.inventoryId)) || 0) + Math.max(0, mine)
    const covered = kg(Math.min(increase, pending, Math.max(0, Number(item.quantity_kg) - waiting)))
    if (!(covered > 0)) continue
    addPriced(material, covered, Number(item.unit_price))
    Object.assign(material, { purchaseQuantity: kg(pending - covered), stockAvailable: kg(Number(material.quantity) - pending + covered) })
    material.stockStatus = statusOf(material)
    updateMaterialGroups(order)
  }
}

export function orderMaterialPlan(materials, inventory) {
  const groups = new Map()
  for (const [index, material] of materials.entries()) {
    const quantity = Number(material.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) fail(400, `Quantidade inválida para ${material.name || 'o material'}.`)
    // Without the link, a material is matched by name among the ones counted in the same unit (kg, m, un or cj).
    const item = inventory.find((row) => material.inventoryId != null && String(row.id) === String(material.inventoryId))
      || inventory.find((row) => normalize(row.name) === normalize(material.name) && materialUnit(row.unit) === materialUnit(material.unit))
    const unit = materialUnit(item ? item.unit : material.unit)
    const key = item ? `inventory-${item.id}` : `new-${unit}-${normalize(material.name)}`
    if (!groups.has(key)) groups.set(key, { inventoryId: item?.id ?? null, name: item?.name || material.name, unit, quantity: 0, stockAvailable: Math.max(0, Number(item?.quantity) || 0), unitPrice: Number(item?.unitPrice) || 0, materialIndexes: [] })
    const group = groups.get(key)
    group.quantity = kg(group.quantity + quantity)
    group.materialIndexes.push(index)
  }
  return [...groups.values()].map((group) => {
    const coveredQuantity = kg(Math.min(group.quantity, group.stockAvailable))
    return { ...group, coveredQuantity, purchaseQuantity: kg(group.quantity - coveredQuantity) }
  })
}

// The materials of an OS being opened, compared with the stock: linked to their item, with what the stock covers and what is
// left to buy (a material request). The stock itself does not change, and what the other OS in progress count on is not
// there for this one. Without the stock database the OS keeps what the
// offer had checked.
export async function checkOrderMaterials(connection, order, store = null) {
  const materials = order.resources?.materials || []
  if (!materials.length) return
  if (!connection) {
    order.resources = { ...order.resources, materials: materials.map((material) => ({ ...material, inventoryConsumedQuantity: 0, inventoryConsumedCost: 0 })) }
    return
  }
  const [rows] = await connection.execute('SELECT id, name, unit, quantity_kg AS quantity, unit_price AS unitPrice FROM inventory_materials ORDER BY id')
  const others = await reservedByOthers(connection, store, order.code)
  const inventory = rows.map((row) => ({ ...row, quantity: kg(Math.max(0, Number(row.quantity) - (others.get(Number(row.id)) || 0))) }))
  const plan = orderMaterialPlan(materials, inventory)
  const remaining = new Map(plan.map((row) => [row, row.stockAvailable]))
  order.resources = { ...order.resources, materials: materials.map((material, index) => {
    const group = plan.find((row) => row.materialIndexes.includes(index))
    const available = remaining.get(group), covered = kg(Math.min(available, Number(material.quantity)))
    remaining.set(group, kg(available - covered))
    return {
      ...material, inventoryId: group.inventoryId, unit: group.unit, stockAvailable: available,
      stockStatus: group.inventoryId == null ? 'unknown' : available <= 0 ? 'missing' : available < Number(material.quantity) ? 'partial' : 'available',
      purchaseQuantity: kg(Number(material.quantity) - covered), inventoryConsumedQuantity: 0, inventoryConsumedCost: 0, pricedQuantity: covered, pricedCost: reais(covered * group.unitPrice),
      groupStockStatus: group.inventoryId == null ? 'unknown' : group.stockAvailable <= 0 ? 'missing' : group.purchaseQuantity > 0 ? 'partial' : 'available',
      groupPurchaseQuantity: group.purchaseQuantity,
    }
  }) }
}
