import { currentServiceLocation } from './serviceLocation.js'
import { endingReason, workSessions } from './productivityRules.js'
import { workTitle } from './offerItems.js'

// The last activities of a post of the map in Planejamento (Área de trabalho): each one is a period of work, with who did
// it, the OS, the stage, the time and the pieces registered in it. No values: the map may stay open on a wall screen.
export const ACTIVITY_LIMIT = 10
export const stationAreas = ['external', 'painting', 'services']

// Interno or Externo at that moment: the OS may have changed it meanwhile (Ver OS › Tipo de serviço).
export function locationAt(order, time) {
  const changes = order?.locationChanges || []
  if (!changes.length) return currentServiceLocation(order)
  return changes.findLast((change) => Date.parse(change.at) <= time)?.to || changes[0].from
}

const isPainting = (name) => /pintura/i.test(name || '')
// `machine` or `service`: the id in the registry. `area`: the external posts, the painting and the service benches, which are
// not a machine of the registry.
function belongsTo({ machine, service, area }, orders) {
  if (machine) return (item) => String(item.machineId ?? '') === String(machine)
  if (service) return (item) => item.machineId == null && String(item.laborServiceId ?? '') === String(service)
  const external = (item) => locationAt(orders.get(item.orderCode), item.start) === 'external'
  if (area === 'external') return external
  if (area === 'painting') return (item) => item.machineId == null && isPainting(item.resource)
  return (item) => item.machineId == null && Boolean(item.resource) && !isPainting(item.resource) && !external(item)
}

export function stationActivities(orders, filter, now = Date.now(), limit = ACTIVITY_LIMIT) {
  const byCode = new Map(orders.map((order) => [order.code, order]))
  return workSessions(orders, now).filter(belongsTo(filter, byCode)).sort((left, right) => right.start - left.start).slice(0, limit).map((item) => ({
    id: `${item.orderCode}|${item.sessionId || 'legacy'}|${item.start}`,
    employeeName: item.employeeName || '', orderCode: item.orderCode, title: workTitle(byCode.get(item.orderCode)), stageName: item.stageName || '', resource: item.resource,
    startedAt: new Date(item.start).toISOString(), endedAt: item.active ? null : new Date(item.end).toISOString(), durationMs: item.end - item.start, pieces: item.pieces,
    ending: item.active ? '' : endingReason(item),
  }))
}
