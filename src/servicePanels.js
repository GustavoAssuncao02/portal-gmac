import { deliveryTimestamp } from './serviceDeadline.js'
import { isEmergency } from './serviceProgress.js'

const timestamp = (value) => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0

// Nearest delivery first: the agreed delivery date of the proposal, else the requested one; an OS without a date goes last.
const deliveryDue = (order) => [order.deliveryDeadline, order.deadline].map(deliveryTimestamp).find(Number.isFinite) ?? Infinity
export const byDeliveryDeadline = (rows) => [...rows].sort((left, right) => (deliveryDue(left) - deliveryDue(right)) || left.code.localeCompare(right.code))

// Modo de exibição (2026-12-03): in production first, then the emergencies, the paused ones and the ones not started; the
// nearest delivery first inside each.
const displayRank = (order) => ['running', 'finalizing'].includes(order.operation?.status) ? 0 : isEmergency(order) ? 1 : ['paused', 'stage_done'].includes(order.operation?.status) ? 2 : 3
export const displayOrder = (rows) => byDeliveryDeadline(rows).sort((left, right) => displayRank(left) - displayRank(right))

export function servicePanelOrders(orders, completed = false) {
  const selected = orders.filter((order) => {
    const archived = order.operation?.status === 'completed' && Boolean(order.operation.completionAcknowledgedAt)
    return completed ? archived : !archived
  })
  if (!completed) return selected
  const completedTime = (order) => timestamp(order.operation.completedAt) || timestamp(order.operation.completionAcknowledgedAt) || timestamp(order.createdAt)
  return selected.sort((left, right) => completedTime(right) - completedTime(left) || String(right.code).localeCompare(String(left.code), 'pt-BR', { numeric: true }))
}
