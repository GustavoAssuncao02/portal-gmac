import express from 'express'
import { randomUUID } from 'node:crypto'
import { readStore, mutateStore } from './offers.js'
import { missingMaterialRequestCodes, nextMaterialRequestCode } from './materialRequestCodes.js'
import { invalidUnitMessage, materialUnit, validMaterialUnit, validQuantityFor } from './materialUnits.js'
import { extraItems } from './offerItems.js'
import { addPriced, updateMaterialGroups } from './orderMaterials.js'
import { purchaseToTable, undoPurchaseOnTable } from './separations.js'

// The offers and, with several items (server/offerItems.js), each of their other items, named by the offer: the copy of
// the material kept in the item follows the one of its OS, as the first item does.
const offersAndItems = (store) => (store.offers || []).flatMap((offer) => [offer, ...extraItems(offer).map((item) => ({ ...item, id: offer.id, status: offer.status, requestedAt: offer.requestedAt, createdAt: offer.createdAt }))])
const requestIds = (store) => new Set([
  ...offersAndItems(store),
  ...(store.orders || []).map((order) => ({ ...order, id: order.offerId })),
].filter((offer) => offer.status !== 'rejected').flatMap((offer) => (offer.resources?.materials || []).map((material) => `${offer.id}-${material.id}`)).concat((store.manualMaterialRequests || []).map((item) => item.id)))

const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const requestedMaterials = (store, id) => [
  ...offersAndItems(store), ...(store.orders || []).map((order) => ({ ...order, id: order.offerId })),
].filter((source) => source.status !== 'rejected').flatMap((source) => (source.resources?.materials || []).filter((material) => `${source.id}-${material.id}` === id)).concat((store.manualMaterialRequests || []).filter((material) => material.id === id))

// Receipt metadata and stock use the same commit, including retries from another browser.
export async function saveRequestedMaterial(id, adminId, save, { commit, rollback, receiptId, adminName } = {}) {
  if (id == null) {
    try { const result = await save(); await commit?.(); return result }
    catch (error) { await rollback?.(); throw error }
  }
  if (typeof id !== 'string' || !id || id.length > 160) fail(400, 'Pedido de material inválido.')
  if (receiptId != null && (typeof receiptId !== 'string' || !receiptId || receiptId.length > 100)) fail(400, 'Identificação de recebimento inválida.')
  return mutateStore((store) => receiveRequestedMaterial(store, id, adminId, save, { receiptId, adminName }), { commit, rollback })
}

// The receipt itself, inside a change of the store already open (the entry of a note receives several materials at once).
// What was bought for an OS enters the stock and goes straight to the table of that OS (Almoxarifado › Separado, 2026-12-18);
// before, it left for the OS itself (`allocatedQuantity` of those receipts). `save` gives back its `connection`, so the stock,
// the table and the request are saved together. An OS already finished has no table: the purchase stays in the stock.
export async function receiveRequestedMaterial(store, id, adminId, save, { receiptId, adminName } = {}) {
  const materials = requestedMaterials(store, id)
  if (!materials.length) fail(404, 'Pedido de material não encontrado.')
  const previous = materials.find((material) => material.requestReceipt)?.requestReceipt
  const repeated = receiptId ? materials.flatMap((material) => material.requestReceipts || (material.requestReceipt ? [material.requestReceipt] : [])).find((receipt) => receipt.id === receiptId) : previous
  if (repeated) return { ...repeated.result, alreadyReceived: true }
  if (materials.some((material) => material.requestRejection)) fail(409, 'Este pedido de material foi recusado.')
  if (!materials.some((material) => Number(material.purchaseQuantity ?? (material.stockStatus === 'available' ? 0 : Number(material.quantity) - Number(material.stockAvailable || 0))) > 0)) fail(409, 'Este material não possui pedido pendente.')
  const order = (store.orders || []).find((item) => (item.resources?.materials || []).some((material) => `${item.offerId}-${material.id}` === id))
  const material = order?.resources.materials.find((item) => `${order.offerId}-${item.id}` === id) || materials[0]
  const remainingQuantity = Math.max(0, Number(material.purchaseQuantity ?? (material.stockStatus === 'available' ? 0 : Number(material.quantity) - Number(material.inventoryConsumedQuantity ?? material.stockAvailable ?? 0))))
  const { connection, ...result } = await save({ order, material, remainingQuantity, requestId: id })
  // The purchase of a request of an OS is known by it: its account payable stays linked to that OS.
  if (order) result.orderCode = order.code
  const supplied = Math.min(Number(result.receivedQuantity), remainingQuantity)
  const pending = Number(Math.max(0, remainingQuantity - supplied).toFixed(3))
  const receipt = { id: receiptId, receivedAt: new Date().toISOString(), receivedBy: adminId, receivedByName: adminName || null, inventoryId: result.materialId ?? result.id, quantity: result.receivedQuantity, orderCode: order?.code ?? null, suppliedQuantity: supplied, paidUnitPrice: paidPrice(result, material), result }
  if (order && connection && supplied > 0 && !await isFinished(connection, order)) {
    const moved = await purchaseToTable(connection, store, order, { materialId: receipt.inventoryId, quantity: supplied, unitPrice: receipt.paidUnitPrice, received: Number(result.receivedQuantity), previousUnitPrice: result.previousUnitPrice ?? null, receiptId, actor: { id: adminId, name: adminName || null } })
    receipt.tableQuantity = supplied
    Object.assign(result, { balance: moved.balance, unitPrice: moved.averagePrice })
  }
  for (const entry of materials) {
    // The real cost of the OS material: what it already had, plus this purchase at the price paid (not the average of the stock).
    if (order) addPriced(entry, supplied, receipt.paidUnitPrice)
    entry.inventoryId = receipt.inventoryId
    entry.purchaseQuantity = pending
    entry.stockStatus = pending > 0 ? 'partial' : 'available'
    entry.stockAvailable = Number((Number(entry.stockAvailable || 0) + supplied).toFixed(3))
    entry.requestReceipts = [...(entry.requestReceipts || (entry.requestReceipt ? [entry.requestReceipt] : [])), receipt]
    entry.requestReceipt = receipt
  }
  if (order) {
    // A material the stock did not know when the OS was opened is now the one just registered.
    const summary = order.inventoryConsumption?.materials?.find((entry) => entry.inventoryId == null && entry.name === material.name)
    if (summary) summary.inventoryId = receipt.inventoryId
    followGroups(order, material, materials)
  }
  store.materialRequestStatuses ||= []
  let status = store.materialRequestStatuses.find((item) => item.id === id)
  if (!status) { status = { id }; store.materialRequestStatuses.push(status) }
  Object.assign(status, receipt, { status: pending > 0 ? 'partially-received' : 'received' })
  return result
}

// With the database, the state of the OS is in order_operations.
async function isFinished(connection, order) {
  try {
    const [[row]] = await connection.execute('SELECT data FROM order_operations WHERE order_code = ?', [order.code])
    if (row) return (typeof row.data === 'string' ? JSON.parse(row.data) : row.data)?.status === 'completed'
  } catch (error) { if (error.code !== 'ER_NO_SUCH_TABLE') throw error }
  return order.operation?.status === 'completed'
}
// The price paid in a purchase; without one, the price of the stock or, in the last case, the estimate of the OS.
const paidPrice = (result, material) => {
  const paid = Number(result.purchaseUnitPrice)
  return result.purchaseUnitPrice != null && Number.isFinite(paid) && paid >= 0 ? paid : Number(result.unitPrice ?? material.unitPrice) || 0
}
// The totals per stock item of the OS, copied to the material of its offer.
function followGroups(order, material, materials) {
  updateMaterialGroups(order)
  for (const entry of materials) { entry.groupPurchaseQuantity = material.groupPurchaseQuantity; entry.groupStockStatus = material.groupStockStatus }
}

// "Desfazer entrada" of a material that answered a request: the request is open again with that quantity, and the OS no
// longer counts the material (nor its cost). Returns what had gone to its table, or straight to the OS (receipts until
// 2026-12-18), to come back to the stock; null when the receipt is no longer there.
export function undoRequestedReceipt(store, id, receiptId, actor = null) {
  const materials = requestedMaterials(store, id)
  const receipt = materials.flatMap((material) => material.requestReceipts || []).find((item) => item.id === receiptId)
  if (!receipt) return null
  const order = (store.orders || []).find((item) => (item.resources?.materials || []).some((material) => `${item.offerId}-${material.id}` === id))
  if (order?.operation?.status === 'completed') fail(409, `A ${order.code} já foi concluída: o material desta entrada não pode voltar.`)
  const material = order?.resources.materials.find((item) => `${order.offerId}-${item.id}` === id) || materials[0]
  const round = (value) => Number(Math.max(0, value).toFixed(3))
  const supplied = Number(receipt.suppliedQuantity ?? receipt.allocatedQuantity ?? 0)
  const taken = Number(receipt.allocatedQuantity || 0), price = Number(receipt.paidUnitPrice ?? receipt.result?.allocatedUnitPrice ?? material.unitPrice ?? 0)
  const pending = round(Number(material.purchaseQuantity || 0) + supplied)
  if (pending > Number(material.quantity) + 1e-6) fail(409, `O pedido de ${material.name} mudou depois desta entrada: ela não pode mais ser desfeita.`)
  const table = order ? undoPurchaseOnTable(store, order.code, receiptId, actor) : null
  for (const entry of materials) {
    const receipts = (entry.requestReceipts || []).filter((item) => item.id !== receiptId)
    entry.purchaseQuantity = pending
    entry.requestReceipts = receipts
    if (receipts.length) entry.requestReceipt = receipts.at(-1); else { delete entry.requestReceipt; delete entry.requestReceipts }
    if (order && entry.pricedCost != null) addPriced(entry, -supplied, price)
    if (order && taken > 0) {
      entry.inventoryConsumedQuantity = round(Number(entry.inventoryConsumedQuantity || 0) - taken)
      entry.inventoryConsumedCost = Number(Math.max(0, Number(entry.inventoryConsumedCost || 0) - taken * price).toFixed(4))
    }
    entry.stockAvailable = round(Number(entry.stockAvailable || 0) - supplied)
    entry.stockStatus = Number(entry.quantity) > pending ? 'partial' : 'missing'
  }
  if (order) followGroups(order, material, materials)
  const last = material.requestReceipts?.at(-1)
  const status = (store.materialRequestStatuses || []).find((item) => item.id === id)
  if (status && last) Object.assign(status, last, { status: 'partially-received' })
  if (status && !last) store.materialRequestStatuses = store.materialRequestStatuses.filter((item) => item !== status)
  return { orderCode: order?.code || null, allocatedQuantity: table ? table.quantity : taken, returnedPrice: table?.unitPrice ?? null }
}

export default function createMaterialRequestsRouter(requireAdmin, pool, accounts) {
  const router = express.Router()
  router.use('/material-requests', requireAdmin)
  router.get('/material-requests', async (_request, response, next) => {
    try {
      let store = await readStore()
      // Requests created before the code column existed receive their codes on the first listing.
      if (missingMaterialRequestCodes(store).length) store = await mutateStore((current) => current)
      response.json({ items: store.materialRequestStatuses || [], manualRequests: store.manualMaterialRequests || [], codes: store.materialRequestCodes || {} })
    } catch (error) { next(error) }
  })
  router.post('/material-requests', async (request, response, next) => {
    const body = request.body || {}, quantity = Number(body.quantity)
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160 || body.detail != null && (typeof body.detail !== 'string' || body.detail.length > 500) || !Number.isFinite(quantity) || quantity < .001 || quantity > 1000000000) return response.status(400).json({ message: 'Informe o material, a especificação e uma quantidade válida.' })
    if (body.unit != null && !validMaterialUnit(body.unit)) return response.status(400).json({ message: invalidUnitMessage })
    if (body.inventoryId != null && (!Number.isInteger(Number(body.inventoryId)) || Number(body.inventoryId) <= 0)) return response.status(400).json({ message: 'Selecione um material válido do estoque.' })
    try {
      let inventory
      if (body.inventoryId != null && pool) {
        const [[row]] = await pool.execute('SELECT id, name, unit, unit_price AS unitPrice FROM inventory_materials WHERE id = ?', [body.inventoryId])
        if (!row) fail(404, 'Material não encontrado no estoque.')
        inventory = row
      }
      // A material of the stock keeps its unit; a new one uses the unit chosen in the request.
      const unit = materialUnit(inventory ? inventory.unit : body.unit)
      if (!validQuantityFor(quantity, unit)) fail(400, 'Material contado por unidade aceita só quantidades inteiras.')
      const item = await mutateStore((store) => {
        store.manualMaterialRequests ||= []
        const item = { id: `manual-${randomUUID()}`, code: nextMaterialRequestCode(store), manual: true, name: inventory?.name || body.name.trim(), detail: body.detail?.trim() || '', inventoryId: inventory?.id ?? (body.inventoryId != null ? Number(body.inventoryId) : null), unit, quantity: Number(quantity.toFixed(3)), purchaseQuantity: Number(quantity.toFixed(3)), unitPrice: Number(inventory?.unitPrice || 0), requestedAt: new Date().toISOString(), requestedBy: request.adminId, requestedByName: request.adminName || null }
        store.manualMaterialRequests.unshift(item)
        return item
      })
      response.status(201).json({ item })
    } catch (error) { next(error) }
  })
  router.get('/material-requests/:id/history', async (request, response, next) => {
    try {
      const store = await readStore(), materials = requestedMaterials(store, request.params.id)
      if (!materials.length) fail(404, 'Pedido de material não encontrado.')
      const material = materials[0]
      const source = offersAndItems(store).find((offer) => (offer.resources?.materials || []).some((entry) => `${offer.id}-${entry.id}` === request.params.id)) || (store.orders || []).find((order) => (order.resources?.materials || []).some((entry) => `${order.offerId}-${entry.id}` === request.params.id))
      const admins = accounts ? await accounts.admins() : []
      const name = (id, snapshot) => snapshot || admins.find((admin) => String(admin.id) === String(id))?.name || (id === 'repair' ? 'Correção administrativa' : 'Não identificado (registro antigo)')
      const events = [{ type: 'requested', at: material.requestedAt || source?.requestedAt || source?.createdAt || null, userName: name(material.requestedBy, material.requestedByName), quantity: material.manual ? Number(material.quantity) : Number(material.requestedQuantity) > 0 ? Number(material.requestedQuantity) : null }]
      const receipts = materials.find((entry) => entry.requestReceipts?.length)?.requestReceipts || (materials.find((entry) => entry.requestReceipt)?.requestReceipt ? [materials.find((entry) => entry.requestReceipt).requestReceipt] : [])
      for (const receipt of receipts) events.push({ type: 'received', at: receipt.receivedAt, userName: name(receipt.receivedBy, receipt.receivedByName), quantity: receipt.quantity, allocatedQuantity: receipt.allocatedQuantity, tableQuantity: receipt.tableQuantity, orderCode: receipt.orderCode })
      const rejection = materials.find((entry) => entry.requestRejection)?.requestRejection
      if (rejection) events.push({ type: 'rejected', at: rejection.rejectedAt, userName: name(rejection.rejectedBy, rejection.rejectedByName) })
      response.json({ items: events.sort((a, b) => Date.parse(a.at || '') - Date.parse(b.at || '')) })
    } catch (error) { next(error) }
  })
  router.post('/material-requests/import', async (request, response, next) => {
    const items = request.body?.items
    if (!Array.isArray(items) || items.length > 10000 || items.some((item) => typeof item?.id !== 'string' || item.id.length > 160 || item.status !== 'purchase-requested')) return response.status(400).json({ message: 'Solicitacoes de compra invalidas.' })
    try {
      const result = await mutateStore((store) => {
        store.materialRequestStatuses ||= []
        const valid = requestIds(store)
        for (const item of items) if (valid.has(item.id) && !store.materialRequestStatuses.some((current) => current.id === item.id)) store.materialRequestStatuses.push({ id: item.id, status: 'purchase-requested', importedAt: new Date().toISOString() })
        return store.materialRequestStatuses
      })
      response.json({ items: result })
    } catch (error) { next(error) }
  })
  router.post('/material-requests/:id/approve', async (request, response, next) => {
    try {
      const result = await mutateStore((store) => {
        if (!requestIds(store).has(request.params.id)) throw Object.assign(new Error('Material solicitado nao encontrado.'), { status: 404 })
        store.materialRequestStatuses ||= []
        if (!store.materialRequestStatuses.some((item) => item.id === request.params.id)) store.materialRequestStatuses.push({ id: request.params.id, status: 'purchase-requested', approvedAt: new Date().toISOString(), approvedBy: request.adminId })
        return store.materialRequestStatuses
      })
      response.json({ items: result })
    } catch (error) { next(error) }
  })
  router.post('/material-requests/:id/reject', async (request, response, next) => {
    try {
      const result = await mutateStore((store) => {
        if (!requestIds(store).has(request.params.id)) throw Object.assign(new Error('Material solicitado nao encontrado.'), { status: 404 })
        const materials = requestedMaterials(store, request.params.id)
        const previous = materials.find((material) => material.requestRejection)?.requestRejection
        if (materials.some((material) => material.requestReceipt)) fail(409, 'O material solicitado já foi adicionado.')
        if (!previous && !materials.some((material) => Number(material.purchaseQuantity ?? (material.stockStatus === 'available' ? 0 : Number(material.quantity) - Number(material.stockAvailable || 0))) > 0)) throw Object.assign(new Error('Este material nao possui pedido pendente.'), { status: 409 })
        const rejection = previous || { rejectedAt: new Date().toISOString(), rejectedBy: request.adminId, rejectedByName: request.adminName || null }
        for (const material of materials) material.requestRejection = rejection
        store.materialRequestStatuses ||= []
        let status = store.materialRequestStatuses.find((item) => item.id === request.params.id)
        if (!status) { status = { id: request.params.id }; store.materialRequestStatuses.push(status) }
        Object.assign(status, rejection, { status: 'rejected' })
        return status
      })
      response.json({ item: result })
    } catch (error) { next(error) }
  })
  router.post('/material-requests/:id/receive-local', async (request, response, next) => {
    if (pool) return response.status(409).json({ message: 'Registre a entrada no estoque compartilhado.' })
    const { materialId, quantity, receiptId } = request.body || {}
    if (!Number.isFinite(Number(materialId)) || Number(materialId) <= 0 || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) return response.status(400).json({ message: 'Informe o material e a quantidade recebida.' })
    try {
      const item = await saveRequestedMaterial(request.params.id, request.adminId, async () => ({ materialId: Number(materialId), receivedQuantity: Number(quantity) }), { receiptId, adminName: request.adminName })
      response.json({ item })
    } catch (error) { next(error) }
  })
  return router
}
