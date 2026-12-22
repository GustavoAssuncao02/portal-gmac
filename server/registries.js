import express from 'express'
import { randomUUID } from 'node:crypto'
import { readStore, mutateStore } from './offers.js'
import { requireAdminOrOperator } from './access.js'
import { employeeRecords } from './employeeAccess.js'
import { bankInUse } from './banks.js'
import { ensureCfops, validCfopName } from './cfops.js'
import { refreshStageCatalog } from './stageCatalog.js'
import { actorOf, recordRegistryChange } from './registryHistory.js'
import { EDIT_PAUSE_REASON } from './operationSessions.js'
import { pauseUsage, reasonNames, sameReason } from './pauseUsage.js'

// Simple registrations kept by the users themselves: the sectors of the employees and the reasons an operator can choose
// when pausing a work session. Each item is only a name.
const defaultPauseReasons = ['Descanso', 'Horário de almoço', 'Jossenilson mandou parar', 'Troca de atividade']
// Recorded by the system itself when an operator moves to another OS; it is not chosen by anyone.
export const SWITCH_PAUSE_REASON = 'Troca de serviço'

const clean = (value, limit = 120) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
const sameName = (left, right) => ignoringAccents.compare(left, right) === 0
const byName = (left, right) => left.name.localeCompare(right.name, 'pt-BR')

export async function ensurePauseReasons() {
  if (Array.isArray((await readStore()).pauseReasons)) return
  await mutateStore((store) => {
    if (!Array.isArray(store.pauseReasons)) store.pauseReasons = defaultPauseReasons.map((name) => ({ id: randomUUID(), name, createdAt: new Date().toISOString() }))
  })
}

export async function pauseReasonNames() {
  await ensurePauseReasons()
  return ((await readStore()).pauseReasons || []).map((item) => item.name)
}

export async function sectorRows() { return ((await readStore()).sectors || []).slice().sort(byName) }

// Cadastros > Setores is the only source of sectors: machines and labor services keep the names chosen from it, and the
// employees keep the ids. A name used by a machine or a service is always registered (inside the same change).
export const defaultSectors = ['Usinagem', 'Caldeiraria', 'Pintura']
// `origin` tells the history who registered a new sector and from where ({ actor, note }); without it, the system did.
export function registerSectorNames(store, names = [], origin = {}) {
  store.sectors ||= []
  return [...new Set(names.map((name) => clean(name)).filter(Boolean))].map((name) => {
    const found = store.sectors.find((row) => sameName(row.name, name))
    if (found) return found.name
    const row = { id: randomUUID(), name, createdAt: new Date().toISOString() }
    store.sectors.push(row)
    recordRegistryChange(store, { registry: 'sectors', recordId: row.id, type: 'created', actor: origin.actor || null, after: row, note: origin.note || 'Cadastrado automaticamente pelo sistema.' })
    return name
  })
}
const namesOf = (row) => Array.isArray(row.sectors) ? row.sectors : String(row.sector || '').split(/[,;]/)
const sectorText = (names) => names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] || ''

// The first start creates Usinagem, Caldeiraria and Pintura (once: a sector removed later does not come back) and
// registers the sectors the machines and services already had typed.
export async function ensureSectors() {
  const store = await readStore()
  const used = [...(store.machines || []), ...(store.laborServices || [])].flatMap(namesOf).map((name) => clean(name)).filter(Boolean)
  const missing = [...(store.sectorDefaultsCreated ? [] : defaultSectors), ...used].filter((name) => !(store.sectors || []).some((row) => sameName(row.name, name)))
  if (store.sectorDefaultsCreated && !missing.length) return
  await mutateStore((current) => {
    registerSectorNames(current, [...(current.sectorDefaultsCreated ? [] : defaultSectors), ...[...(current.machines || []), ...(current.laborServices || [])].flatMap(namesOf)])
    for (const row of [...(current.machines || []), ...(current.laborServices || [])]) {
      const names = registerSectorNames(current, namesOf(row))
      if (JSON.stringify(row.sectors) !== JSON.stringify(names)) Object.assign(row, { sectors: names, sector: sectorText(names) })
    }
    current.sectorDefaultsCreated = true
  })
}

// How many pauses each reason received; reasons removed from the registry still count under their name.
export async function pauseReasonStats(pool) {
  let events
  if (pool) {
    const [rows] = await pool.query("SELECT data FROM order_operation_events WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.type')) = 'paused'")
    events = rows.map((row) => typeof row.data === 'string' ? JSON.parse(row.data) : row.data)
  } else events = ((await readStore()).orders || []).flatMap((order) => (order.operationEvents || []).filter((event) => event.type === 'paused'))
  const counts = new Map()
  for (const event of events) if (event.reason) counts.set(event.reason, (counts.get(event.reason) || 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, 'pt-BR'))
}

// `fields`: text fields besides the name ([key, limit]); `sameKey` tells which fields make two registrations the same.
function registryRoutes(router, { path, key, label, requireAdmin, readAccess = requireAdmin, inUse, decorate = async (items) => items, fields = [], sameKey = (row) => row.name, check = () => '', onSave = () => {}, afterChange = async () => {} }) {
  const handle = (task) => async (request, response, next) => {
    try { await task(request, response) } catch (error) { error.status ? response.status(error.status).json({ message: error.message }) : next(error) }
  }
  router.get(path, readAccess, handle(async (_request, response) => {
    if (key === 'pauseReasons') await ensurePauseReasons()
    if (key === 'cfops') await ensureCfops()
    const items = ((await readStore())[key] || []).slice().sort(byName)
    response.set('Cache-Control', 'no-store').json({ items: await decorate(items) })
  }))
  for (const method of ['post', 'put']) router[method](method === 'post' ? path : `${path}/:id`, requireAdmin, handle(async (request, response) => {
    const name = clean(request.body?.name)
    if (!name) fail(400, 'Informe o nome.')
    const problem = check(name)
    if (problem) fail(400, problem)
    if (key === 'cfops') await ensureCfops()
    if (key === 'pauseReasons' && sameName(name, SWITCH_PAUSE_REASON)) fail(409, `"${SWITCH_PAUSE_REASON}" é registrado pelo sistema quando o operador muda de OS.`)
    if (key === 'pauseReasons' && sameName(name, EDIT_PAUSE_REASON)) fail(409, `"${EDIT_PAUSE_REASON}" é registrado pelo sistema quando uma alteração da OS pausa o trabalho de um funcionário.`)
    const extra = Object.fromEntries(fields.map(([field, limit]) => [field, clean(request.body?.[field], limit)]))
    const item = await mutateStore((store) => {
      store[key] ||= []
      if (store[key].some((row) => row.id !== request.params.id && sameName(String(sameKey(row)), String(sameKey({ name, ...extra }))))) fail(409, `${label} já cadastrado.`)
      let row = store[key].find((entry) => entry.id === request.params.id)
      if (method === 'put' && !row) fail(404, `${label} não encontrado.`)
      const before = row ? { ...row } : null
      if (!row) { row = { id: randomUUID(), createdAt: new Date().toISOString() }; store[key].push(row) }
      const previous = row.name
      Object.assign(row, { name, ...extra })
      onSave(store, row, previous)
      recordRegistryChange(store, { registry: key, recordId: row.id, type: before ? 'edited' : 'created', actor: actorOf(request), before, after: row })
      return row
    })
    await afterChange()
    response.status(method === 'post' ? 201 : 200).json({ item })
  }))
  router.delete(`${path}/:id`, requireAdmin, handle(async (request, response) => {
    const current = ((await readStore())[key] || []).find((row) => row.id === request.params.id)
    if (!current) fail(404, `${label} não encontrado.`)
    const used = await inUse(current)
    if (used) fail(409, used)
    await mutateStore((store) => {
      store[key] = (store[key] || []).filter((row) => row.id !== current.id)
      recordRegistryChange(store, { registry: key, recordId: current.id, type: 'deleted', actor: actorOf(request), before: current })
    })
    await afterChange()
    response.status(204).end()
  }))
}

export default function createRegistriesRouter(requireAdmin, pool) {
  const router = express.Router()
  // Who uses a sector: employees and stages (Etapas) by id, machines and labor services by name.
  const usage = async (sector) => {
    const store = await readStore()
    const named = (rows) => (rows || []).filter((row) => namesOf(row).some((name) => sameName(clean(name), sector.name))).length
    return { employees: (await employeeRecords(pool)).filter((employee) => employee.sectorIds.includes(sector.id)).length, machines: named(store.machines), laborServices: named(store.laborServices), stages: (store.stageCatalog?.stages || []).filter((row) => row.sectorId === sector.id).length }
  }
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
  registryRoutes(router, {
    path: '/sectors', key: 'sectors', label: 'Setor', requireAdmin,
    decorate: async (items) => Promise.all(items.map(async (item) => ({ ...item, ...await usage(item) }))),
    inUse: async (sector) => {
      const { employees, machines, laborServices, stages } = await usage(sector)
      const parts = [employees && plural(employees, 'funcionário', 'funcionários'), machines && plural(machines, 'máquina', 'máquinas'), laborServices && plural(laborServices, 'serviço', 'serviços'), stages && plural(stages, 'etapa', 'etapas')].filter(Boolean)
      return parts.length ? `Este setor está vinculado a ${sectorText(parts)}. Troque o setor deles antes de excluir.` : null
    },
    // Renaming a sector renames it in the machines and services that use it (the employees and the stages keep its id;
    // the groups of the stages are then read again).
    afterChange: refreshStageCatalog,
    onSave: (store, row, previous) => {
      if (!previous || previous === row.name) return
      for (const item of [...(store.machines || []), ...(store.laborServices || [])]) {
        const names = namesOf(item).map((name) => clean(name)).filter(Boolean)
        if (!names.some((name) => sameName(name, previous))) continue
        const renamed = [...new Set(names.map((name) => sameName(name, previous) ? row.name : name))]
        Object.assign(item, { sectors: renamed, sector: sectorText(renamed) })
      }
    },
  })
  // The operator account reads the reasons to pause; removing one keeps the pauses already recorded with it.
  registryRoutes(router, {
    path: '/pause-reasons', key: 'pauseReasons', label: 'Razão de pausa', requireAdmin, readAccess: requireAdminOrOperator,
    inUse: async () => ((await readStore()).pauseReasons || []).length <= 1 ? 'Mantenha pelo menos uma razão de pausa para os operadores.' : null,
  })
  // Banks: the name with branch and account; the same bank may have several accounts.
  registryRoutes(router, {
    path: '/banks', key: 'banks', label: 'Banco', requireAdmin, fields: [['agency', 20], ['account', 30]],
    sameKey: (row) => [row.name, row.agency || '', row.account || ''].join('|'),
    decorate: async (items) => { const store = await readStore(); return items.map((item) => ({ ...item, settlements: bankInUse(store, item.id) })) },
    inUse: async (bank) => { const count = bankInUse(await readStore(), bank.id); return count ? `Este banco está em ${count} ${count === 1 ? 'baixa' : 'baixas'} de contas. Ele continua no histórico e não pode ser excluído.` : null },
  })
  // CFOP de entrada: the code is the name. The records keep the code as it was chosen, so one removed here stays in them.
  registryRoutes(router, { path: '/cfops', key: 'cfops', label: 'CFOP', requireAdmin, fields: [['description', 120]], check: validCfopName, inUse: async () => null })
  router.get('/pause-reasons/stats', requireAdmin, async (_request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json({ items: await pauseReasonStats(pool) }) } catch (error) { next(error) }
  })
  // The "i" of a reason (2026-12-22): every pause made with it, also under the names it had before (server/pauseUsage.js).
  router.get('/pause-reasons/:id/usage', requireAdmin, async (request, response, next) => {
    try {
      const store = await readStore()
      const reason = (store.pauseReasons || []).find((row) => row.id === request.params.id)
      if (!reason) return response.status(404).json({ message: 'Razão de pausa não encontrada.' })
      const names = reasonNames(store, reason)
      response.set('Cache-Control', 'no-store').json({ items: await pauseUsage(pool, store, (event) => names.some((name) => sameReason(name, event.reason))), names })
    } catch (error) { next(error) }
  })
  return router
}
