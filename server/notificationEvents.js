import { randomUUID } from 'node:crypto'
import { materialRequestSources } from './materialRequestSources.js'
import { formatQuantity, materialUnit } from './materialUnits.js'
import { releaseNoteGroups } from './releaseNoteGroups.js'

export function addNotification(store, notice) {
  store.operationalNotifications ||= []
  if (notice.id && store.operationalNotifications.some((item) => item.id === notice.id)) return
  store.operationalNotifications.push({ id: randomUUID(), at: new Date().toISOString(), ...notice })
}

// Grouped notes (server/releaseNoteGroups.js) are told by the titles of their groups; plain notes by their first lines.
export function releaseNoticeDescription(notes) {
  const groups = releaseNoteGroups(notes)
  const lines = groups.some((group) => group.title) ? groups.map((group) => group.title || group.items[0]) : groups[0]?.items || []
  return lines.length ? `${lines.slice(0, 2).join(' · ')}${lines.length > 2 ? ` e mais ${lines.length - 2}` : ''}` : 'Veja o que mudou nas Notas de atualização.'
}

// A new version of the portal (src/releaseNotes.js): one notice for everybody, once per version, that only tells about the
// update; it opens the "Notas de atualização". Returns true when the notice is new.
export function announceRelease(store, release) {
  if (!release?.version) return false
  const id = `release:${release.version}`
  if ((store.operationalNotifications || []).some((item) => item.id === id)) return false
  addNotification(store, { id, type: 'release', version: release.version, title: `Portal atualizado: versão ${release.version}`, description: releaseNoticeDescription(release.notes || []) })
  return true
}

// The notes of the current version were corrected after its notice went out (2026-11-28: notes about the Desenvolvedor
// screen taken out): the notice follows the notes, without notifying anybody again. Returns true when it changed.
export function syncReleaseNotice(store, release) {
  const notice = (store.operationalNotifications || []).find((item) => item.id === `release:${release?.version}` && item.type === 'release')
  const description = releaseNoticeDescription(release?.notes || [])
  if (!notice || notice.description === description) return false
  notice.description = description
  return true
}

function requests(store) {
  return materialRequestSources(store.offers, store.orders).flatMap((offer) => (offer.resources?.materials || []).flatMap((material) => {
    const quantity = Number(material.purchaseQuantity ?? (material.stockStatus === 'available' ? 0 : Number(material.quantity) - Number(material.stockAvailable || 0)))
    return quantity > 0 && !material.requestRejection ? [{ id: `${offer.id}-${material.id}`, materialName: material.name, quantity, unit: materialUnit(material.unit), detail: material.detail, offerId: offer.id, offerCode: offer.code, orderCode: offer.orderCode }] : []
  })).concat((store.manualMaterialRequests || []).filter((material) => material.purchaseQuantity > 0 && !material.requestRejection).map((material) => ({ id: material.id, materialName: material.name, quantity: material.purchaseQuantity, unit: materialUnit(material.unit), detail: material.detail, manualRequestCode: material.code })))
}

export function workflowSnapshot(store) {
  return { requests: new Set(requests(store).map((item) => item.id)), orders: new Set((store.orders || []).map((order) => order.code)), completions: new Set((store.orders || []).flatMap((order) => (order.operationEvents || []).filter((event) => event.type === 'completed').map((event) => event.id))), consumptions: new Set((store.orders || []).filter((order) => order.inventoryConsumption).map((order) => `${order.code}:${order.inventoryConsumption.processedAt}`)) }
}

export function completedServiceNotice(order, event) {
  return { id: `service-completed:${event.id}`, type: 'service-completed', at: event.at, orderCode: order.code, title: 'Serviço concluído', description: `${order.code} · ${order.service}`, employeeName: event.employeeName || null }
}

export function inventorySignal(store, row, previousLow) {
  store.notificationInventory ||= {}
  const low = Number(row.quantity) <= Number(row.minimum)
  const previous = store.notificationInventory[String(row.id)]
  if (low && (previous ? !previous.low : previousLow === false || store.notificationInventoryInitialized)) addNotification(store, { type: 'low-stock', materialId: row.id, ...(row.admin ? { admin: true } : {}), title: row.admin ? 'Estoque administrativo baixo' : 'Estoque baixo', description: row.name, quantity: Number(row.quantity), minimum: Number(row.minimum), unit: materialUnit(row.unit) })
  store.notificationInventory[String(row.id)] = { low, quantity: Number(row.quantity), minimum: Number(row.minimum), name: row.name }
}

export function recordWorkflowNotifications(before, store) {
  // Requests that only came back (an acceptance undone clears its decisions) are not new: no notice for them.
  const silent = new Set(store.silentMaterialRequestIds || [])
  delete store.silentMaterialRequestIds
  for (const request of requests(store)) if (!before.requests.has(request.id) && !silent.has(request.id)) addNotification(store, { ...request, id: randomUUID(), requestId: request.id, type: 'material-request', title: 'Novo pedido de material', description: `${request.materialName} · ${formatQuantity(request.quantity, request.unit)}` })
  for (const order of store.orders || []) {
    if (!before.orders.has(order.code)) addNotification(store, { id: `service-added:${order.code}`, type: 'service-added', at: order.registeredAt || order.createdAt || new Date().toISOString(), authorId: order.createdBy ?? null, orderCode: order.code, title: 'Novo serviço em andamento', description: `${order.code} · ${order.service}` })
    for (const event of order.operationEvents || []) if (event.type === 'completed' && !before.completions.has(event.id)) addNotification(store, completedServiceNotice(order, event))
    if (order.inventoryConsumption && !before.consumptions.has(`${order.code}:${order.inventoryConsumption.processedAt}`)) {
      for (const row of order.inventoryConsumption.materials || []) if (row.inventoryId != null && row.minimum != null) inventorySignal(store, { id: row.inventoryId, name: row.name, unit: row.unit, quantity: row.balance, minimum: row.minimum }, Number(row.stockAvailable) <= Number(row.minimum))
    }
  }
}
