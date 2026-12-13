import express from 'express'
import { randomUUID } from 'node:crypto'
import { mutateStore, readStore } from './offers.js'
import { registerSectorNames } from './registries.js'
import { requireAdminOrOperator } from './access.js'
import { renamedStageName, seedStageCatalog, setStageCatalog } from './serviceStages.js'
import { nestleLabor, etiquetaLabor } from './proposalDefaults.js'
import { contractModels, contractStageCode, contractStageSuffix, contractTitles } from './contractTables.js'

// "Etapas" (below Máquinas and Serviços): the stages of the services. Each stage belongs to a sector of Cadastros ›
// Setores (its group), may be renamed (the old names stay as aliases, so the OS that kept a name still find it), and
// lists the machines and services it is made on (the first is the default of a new offer; with none, any of them).
// A stage already used by an offer or an OS is deactivated instead of deleted. Kept in the store as `stageCatalog`:
// { stages: [{ code, name, sectorId, active, resources: [{ type, id }], aliases }], groupOrder: [sectorId] }.
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const clean = (value, limit = 80) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
const sameText = (left, right) => ignoringAccents.compare(String(left ?? '').trim(), String(right ?? '').trim()) === 0
const MAX_RESOURCES = 30

// The first catalog: the stages the system always had, in their sectors (registered when missing).
function seededCatalog(store) {
  const seed = seedStageCatalog()
  registerSectorNames(store, seed.groups)
  const sectorId = (name) => store.sectors.find((row) => sameText(row.name, name))?.id
  const now = new Date().toISOString()
  return { stages: seed.stages.map((row) => ({ code: row.code, name: row.name, sectorId: sectorId(row.group), active: row.active, resources: [], aliases: [], createdAt: now, updatedAt: now })), groupOrder: seed.groups.map(sectorId) }
}

// Planilhas dos clientes (server/contractTables.js): cada linha de serviço da planilha da Nestlé e da Etiqueta é uma etapa
// do catálogo, no grupo da planilha e sem setor. O nome vem da descrição da linha (Modelos de proposta), com a planilha
// entre parênteses: as duas planilhas têm descrições iguais e a OS acha a etapa pelo nome. Mudar a descrição renomeia a
// etapa (o nome antigo fica nos aliases); uma linha retirada da planilha desativa a etapa e volta ativa se a linha voltar.
// Só as máquinas e serviços da etapa podem ser editados na tela Etapas.
const defaultContractLabor = { nestle: nestleLabor, etiqueta: etiquetaLabor }
const contractLabor = (store, model) => {
  const rows = store.proposalSettings?.tables?.[model]?.labor
  return (Array.isArray(rows) ? rows : defaultContractLabor[model]).filter((row) => row?.id && String(row.description ?? '').trim())
}
export function syncContractStages(store) {
  const catalog = store.stageCatalog
  if (!catalog) return false
  let changed = false
  const now = new Date().toISOString()
  for (const model of contractModels) {
    const codes = new Set()
    for (const row of contractLabor(store, model)) {
      const code = contractStageCode(model, row.id)
      codes.add(code)
      const taken = (name) => catalog.stages.some((other) => other.code !== code && [other.name, ...(other.aliases || [])].some((used) => sameText(used, name)))
      const description = clean(row.description, 60)
      let name = `${description} (${contractStageSuffix[model]})`
      if (taken(name)) name = clean(`${description} (${contractStageSuffix[model]} ${row.id})`)
      const existing = catalog.stages.find((entry) => entry.code === code)
      if (!existing) {
        catalog.stages.push({ code, name, sectorId: null, contract: model, rowId: String(row.id), active: true, resources: [], aliases: [], createdAt: now, updatedAt: now })
        changed = true
        continue
      }
      if (existing.name !== name) {
        existing.aliases = [...new Set([...(existing.aliases || []).filter((alias) => !sameText(alias, name)), existing.name])]
        existing.name = name
        existing.updatedAt = now
        changed = true
      }
      if (existing.removedFromSheet) { delete existing.removedFromSheet; existing.active = true; existing.updatedAt = now; changed = true }
    }
    for (const stage of catalog.stages) {
      if (stage.contract !== model || codes.has(stage.code) || stage.removedFromSheet) continue
      Object.assign(stage, { removedFromSheet: true, active: false, updatedAt: now })
      changed = true
    }
  }
  return changed
}
// Whether the saved catalog lacks a line of the sheets (or has an old description), without changing the store.
const contractStagesOutdated = (store) => Boolean(store.stageCatalog) && syncContractStages(structuredClone({ stageCatalog: store.stageCatalog, proposalSettings: store.proposalSettings }))

// What the screens and the rules read: the sector names as groups, only the machines and services still registered.
export function catalogView(store) {
  const draft = store.stageCatalog ? store : structuredClone({ sectors: store.sectors || [] })
  const catalog = store.stageCatalog || seededCatalog(draft)
  const sectors = draft.sectors || []
  const sectorName = (id) => sectors.find((row) => row.id === id)?.name || 'Sem setor'
  const registered = (choice) => (choice.type === 'machine' ? store.machines : choice.type === 'labor-service' ? store.laborServices : null)?.some((item) => String(item.id) === String(choice.id))
  const stages = catalog.stages.map((row) => ({ ...row, group: row.contract ? contractTitles[row.contract] || row.contract : sectorName(row.sectorId), resources: (row.resources || []).filter(registered) }))
  const ordered = (catalog.groupOrder || []).map(sectorName)
  // The groups of the price sheets come last, in their own order.
  const sheets = contractModels.map((model) => contractTitles[model]).filter((name) => stages.some((row) => row.contract && row.group === name))
  const others = [...new Set(stages.filter((row) => !row.contract).map((row) => row.group))].filter((name) => !ordered.includes(name)).sort((left, right) => left.localeCompare(right, 'pt-BR'))
  return { stages, groups: [...new Set([...ordered.filter((name) => !sheets.includes(name)), ...others, ...sheets])] }
}

export async function refreshStageCatalog() {
  const view = catalogView(await readStore())
  setStageCatalog(view)
  return view
}

// At startup: the first catalog is saved once; afterwards the saved one is loaded. The lines of the price sheets join it
// (or follow the sheets) whenever they changed.
export async function ensureStageCatalog() {
  const store = await readStore()
  if (!store.stageCatalog || contractStagesOutdated(store)) await mutateStore((draft) => { draft.stageCatalog ||= seededCatalog(draft); syncContractStages(draft) })
  return refreshStageCatalog()
}

// A stage is used once an offer or an OS has it (by code) or an OS production kept its name.
function stageInUse(store, row) {
  const names = [row.name, ...(row.aliases || [])]
  const withStage = (item) => [item.resources?.stages, item.proposal?.stages].some((list) => list?.includes(row.code))
  const produced = (order) => (order.operation?.stages || []).some((stage) => names.some((name) => sameText(name, stage.name)))
  // The other items of an offer with several (server/offerItems.js) have their own stages.
  return (store.offers || []).some((offer) => withStage(offer) || (offer.extraItems || []).some(withStage)) || [...(store.orders || []), ...(store.cancelledOrders || [])].some((order) => withStage(order) || produced(order))
}

function stageFields(body, store, current) {
  const name = clean(body?.name)
  if (!name) fail(400, 'Informe o nome da etapa.')
  const others = store.stageCatalog.stages.filter((row) => row.code !== current?.code)
  if (others.some((row) => [row.name, ...(row.aliases || [])].some((used) => sameText(used, name)))) fail(409, 'Já existe uma etapa com esse nome (ou que já teve esse nome).')
  const sectorId = String(body?.sectorId ?? '')
  if (!(store.sectors || []).some((row) => row.id === sectorId)) fail(400, 'Escolha o setor da etapa (Cadastros › Setores).')
  return { name, sectorId, resources: stageResourcesOf(body, store, current) }
}

// The machines and services of a stage (the first is the default of a new offer).
function stageResourcesOf(body, store, current) {
  if (body?.resources !== undefined && !Array.isArray(body.resources)) fail(400, 'Máquinas e serviços da etapa inválidos.')
  const seen = new Set(), resources = []
  for (const choice of (body?.resources ?? current?.resources ?? []).slice(0, MAX_RESOURCES)) {
    const type = choice?.type, id = String(choice?.id ?? '')
    const catalog = type === 'machine' ? store.machines : type === 'labor-service' ? store.laborServices : null
    const found = catalog?.find((item) => String(item.id) === id)
    if (!found) fail(400, 'Escolha máquinas e serviços cadastrados para a etapa.')
    if (!seen.has(`${type}:${id}`)) { seen.add(`${type}:${id}`); resources.push({ type, id: found.id }) }
  }
  return resources
}

// A renamed stage: the OS that kept the old name in their production and records show the new one, its passages too
// ("Corte e dobra · 2ª vez", server/serviceStages.js).
async function renameInOrders(pool, from, to) {
  const renameStages = (state) => {
    let changed = false
    for (const stage of state?.stages || []) {
      const renamed = renamedStageName(stage.name, from, to)
      if (renamed) { stage.name = renamed; changed = true }
    }
    return changed
  }
  const renameEvent = (event) => {
    const renamed = renamedStageName(event.stageName, from, to)
    if (renamed) event.stageName = renamed
    return Boolean(renamed)
  }
  if (pool) {
    const [states] = await pool.execute('SELECT order_code, data FROM order_operations WHERE data LIKE ?', [`%${from}%`])
    for (const row of states) {
      const state = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
      if (renameStages(state)) await pool.execute('UPDATE order_operations SET data = ? WHERE order_code = ?', [JSON.stringify(state), row.order_code])
    }
    const [events] = await pool.execute('SELECT id, data FROM order_operation_events WHERE data LIKE ?', [`%${from}%`])
    for (const row of events) {
      const event = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
      if (renameEvent(event)) await pool.execute('UPDATE order_operation_events SET data = ? WHERE id = ?', [JSON.stringify(event), row.id])
    }
  }
  await mutateStore((store) => {
    for (const order of [...(store.orders || []), ...(store.cancelledOrders || [])]) {
      renameStages(order.operation)
      for (const event of order.operationEvents || []) renameEvent(event)
    }
  })
}

// Who did what in the catalog, with the date, kept in the store as `stageEvents` (the "i" of the Etapas screen).
function recordStage(store, request, type, row, changes = []) {
  store.stageEvents ||= []
  store.stageEvents.push({ id: randomUUID(), at: new Date().toISOString(), type, stageCode: row?.code ?? null, stageName: row?.name ?? null, userId: request.adminId ?? null, userName: request.adminName || 'Administrador', changes })
}
// What an edit changed, in words.
function stageChanges(store, before, after) {
  const sector = (id) => (store.sectors || []).find((row) => row.id === id)?.name || 'Sem setor'
  const resource = (choice) => (choice.type === 'machine' ? store.machines : store.laborServices)?.find((item) => String(item.id) === String(choice.id))?.name || 'Não cadastrado'
  const resources = (list) => (list || []).map(resource).join(', ') || 'Qualquer máquina ou serviço'
  const changes = []
  if (before.name !== after.name) changes.push(`Nome: ${before.name} → ${after.name}`)
  if (before.sectorId !== after.sectorId) changes.push(`Setor: ${sector(before.sectorId)} → ${sector(after.sectorId)}`)
  if (resources(before.resources) !== resources(after.resources)) changes.push(`Máquinas e serviços: ${resources(before.resources)} → ${resources(after.resources)}`)
  return changes
}

export default function createStageCatalogRouter(requireAdmin, pool) {
  const router = express.Router()
  const handle = (task) => async (request, response, next) => {
    try { await task(request, response) } catch (error) { error.status ? response.status(error.status).json({ message: error.message }) : next(error) }
  }
  const answer = async (response, status = 200) => {
    const store = await readStore()
    const view = catalogView(store)
    setStageCatalog(view)
    const raw = new Map((store.stageCatalog?.stages || []).map((row) => [row.code, row]))
    response.status(status).set('Cache-Control', 'no-store').json({ ...view, stages: view.stages.map((row) => ({ ...row, inUse: stageInUse(store, raw.get(row.code) || row) })), sectors: (store.sectors || []).map(({ id, name }) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')) })
  }
  // The catalog is read by every screen (and by the operator's tablet, for the names and groups).
  router.get('/stages', requireAdminOrOperator, handle(async (_request, response) => {
    if (!(await readStore()).stageCatalog) await ensureStageCatalog()
    await answer(response)
  }))
  router.get('/stages/history', requireAdmin, handle(async (request, response) => {
    const events = (await readStore()).stageEvents || []
    const code = request.query.code ? String(request.query.code) : null
    response.set('Cache-Control', 'no-store').json({ items: events.filter((row) => !code || row.stageCode === code).reverse() })
  }))
  router.post('/stages', requireAdmin, handle(async (request, response) => {
    await mutateStore((store) => {
      store.stageCatalog ||= seededCatalog(store)
      const now = new Date().toISOString()
      const row = { code: `stage-${randomUUID().slice(0, 8)}`, ...stageFields(request.body, store), active: true, aliases: [], createdAt: now, updatedAt: now }
      store.stageCatalog.stages.push(row)
      recordStage(store, request, 'created', row)
    })
    await answer(response, 201)
  }))
  router.put('/stages/:code', requireAdmin, handle(async (request, response) => {
    const renamed = await mutateStore((store) => {
      store.stageCatalog ||= seededCatalog(store)
      const row = store.stageCatalog.stages.find((entry) => entry.code === request.params.code)
      if (!row) fail(404, 'Etapa não encontrada.')
      // A line of a price sheet keeps the name and the group of the sheet: only its machines and services change.
      const fields = row.contract ? { name: row.name, sectorId: row.sectorId ?? null, resources: stageResourcesOf(request.body, store, row) } : stageFields(request.body, store, row)
      const before = row.name
      const changes = stageChanges(store, row, fields)
      if (changes.length) recordStage(store, request, 'edited', { code: row.code, name: fields.name }, changes)
      if (!sameText(before, fields.name)) row.aliases = [...new Set([...(row.aliases || []).filter((alias) => !sameText(alias, fields.name)), before])]
      Object.assign(row, fields, { updatedAt: new Date().toISOString() })
      return before !== fields.name ? { from: before, to: fields.name } : null
    })
    if (renamed) await renameInOrders(pool, renamed.from, renamed.to)
    await answer(response)
  }))
  router.patch('/stages/:code/active', requireAdmin, handle(async (request, response) => {
    if (typeof request.body?.active !== 'boolean') fail(400, 'Informe se a etapa fica ativa.')
    await mutateStore((store) => {
      store.stageCatalog ||= seededCatalog(store)
      const row = store.stageCatalog.stages.find((entry) => entry.code === request.params.code)
      if (!row) fail(404, 'Etapa não encontrada.')
      if (row.active !== request.body.active) recordStage(store, request, request.body.active ? 'activated' : 'deactivated', row)
      Object.assign(row, { active: request.body.active, updatedAt: new Date().toISOString() })
    })
    await answer(response)
  }))
  router.delete('/stages/:code', requireAdmin, handle(async (request, response) => {
    await mutateStore((store) => {
      store.stageCatalog ||= seededCatalog(store)
      const row = store.stageCatalog.stages.find((entry) => entry.code === request.params.code)
      if (!row) fail(404, 'Etapa não encontrada.')
      if (row.contract) fail(409, `A etapa ${row.name} é uma linha da planilha do cliente: desative-a em vez de excluir (ou retire a linha em Modelos de proposta).`)
      if (stageInUse(store, row)) fail(409, `A etapa ${row.name} já foi usada em ofertas ou OS: desative-a em vez de excluir.`)
      store.stageCatalog.stages = store.stageCatalog.stages.filter((entry) => entry !== row)
      recordStage(store, request, 'deleted', row)
    })
    await answer(response)
  }))
  // The order of the "Etapas" screen: the groups (sectors) and the stages; it is the order of every new offer.
  router.put('/stages-order', requireAdmin, handle(async (request, response) => {
    const { groups, stages } = request.body || {}
    if (!Array.isArray(groups) || !Array.isArray(stages)) fail(400, 'Ordem das etapas inválida.')
    await mutateStore((store) => {
      store.stageCatalog ||= seededCatalog(store)
      const rank = (list, value) => { const index = list.indexOf(value); return index === -1 ? Infinity : index }
      const rows = store.stageCatalog.stages.map((row, index) => ({ row, index }))
      store.stageCatalog.stages = rows.sort((left, right) => rank(stages, left.row.code) - rank(stages, right.row.code) || left.index - right.index).map(({ row }) => row)
      store.stageCatalog.groupOrder = [...new Set(groups.map(String).filter((id) => (store.sectors || []).some((row) => row.id === id)))]
      recordStage(store, request, 'reordered', null)
    })
    await answer(response)
  }))
  return router
}
