import { randomUUID } from 'node:crypto'
import { stageKnown, passagesInOrder, passagesOrderMessage, stageLabel, stageActive, stageCodeOf, readStageLayout, validStageLayout, serviceDetails, stagePlanProblem } from './serviceStages.js'
import { contractOf } from './contractTables.js'
import { cleanStagePerPiece, cleanStageResources, cleanStageTimes } from './pieces.js'
import { validEntryMode, withEntryMode } from './entryMode.js'
import { realChangedFields } from './orderHistory.js'
import { activeSessions, EDIT_PAUSE_REASON, endSession, sessionResourceName } from './operationSessions.js'
import { isClientDocument } from './clientDocument.js'
import { coveredQuantity } from './orderMaterials.js'
import { invalidUnitMessage, materialUnit, unitPriceLabel, validMaterialUnit, validQuantityFor } from './materialUnits.js'
import { quantityUnitMessage, quantityUnitOf, validQuantityUnit } from './quantityUnits.js'
import { upperText } from './workText.js'
import { hasOwnTitle } from './offerItems.js'
import { orderDiscountPercent, orderDiscountShare, orderDiscountValue } from './proposalMath.js'

// `logDetails`: what the refusal involved, for the system logs (never shown on the screen).
const fail = (status, message, logDetails) => { const error = new Error(message); error.status = status; if (logDetails) error.logDetails = logDetails; throw error }
// The value received by a field, for the logs: numbers and dates only, never a typed text.
const logValue = (value) => typeof value === 'number' || typeof value === 'boolean' || value == null ? value ?? null : typeof value === 'string' ? (/^[\d\s.,:+%eE-]{0,30}$/.test(value) ? value : `(texto com ${value.length} caracteres)`) : `(${Array.isArray(value) ? 'lista' : typeof value})`
const text = (value, limit = 160) => {
  if (typeof value !== 'string' || value.length > limit) fail(400, 'Confira os textos informados e seus limites de tamanho.')
  return value.trim()
}
// `percent` fields say the accepted range in the message.
const numeric = (value, label, { integer = false, min = 0, max = 1e12, percent = false } = {}) => {
  const result = Number(value)
  if (value === '' || value == null || !Number.isFinite(result) || result < min || result > max || integer && !Number.isInteger(result)) fail(400, percent ? `${label}: informe um valor de ${min} a ${max}%.` : `${label}: informe um valor válido.`, { validacao: { campo: label, recebido: logValue(value), aceito: `${integer ? 'inteiro' : 'número'} de ${min} a ${max}${percent ? '%' : ''}` } })
  return result
}
// Offers accept margins up to 1000% (server/offers.js); the OS keeps the same range so an accepted proposal stays editable.
const percentLimits = { margin: 1000, discount: 100 }
const date = (value, label) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(400, `${label}: informe uma data válida.`, { validacao: { campo: label, recebido: logValue(value), aceito: 'data AAAA-MM-DD' } })
  return value
}

export function operationVersion(state) {
  return { status: state.status, stages: state.stages, stageCounts: state.stageCounts, activeSessionIds: activeSessions(state).map((session) => session.id) }
}

const planKey = (choice) => choice ? `${choice.type}:${choice.id}` : ''
const samePlans = (left = {}, right = {}) => [...new Set([...Object.keys(left), ...Object.keys(right)])].every((code) => planKey(left[code]) === planKey(right[code]))

// The machine or service of each stage of the OS: the ones already in it stay as they are (even if the machine left the
// registry), a new or changed one must be registered. A stage that left the OS loses its plan.
function editedStagePlans(previous, sent, stages, catalog) {
  const result = {}
  for (const [code, choice] of Object.entries(sent ?? previous)) {
    if (!choice || !stages.includes(code)) continue
    if (planKey(choice) === planKey(previous[code])) result[code] = previous[code]
    else Object.assign(result, cleanStageResources({ [code]: choice }, stages, catalog))
  }
  return result
}

// What happens to each employee working on the OS when the edit is saved (2026-12-09): they go on working, with the same
// key on the tablet, unless their stage left the OS ('stage-removed') or got every piece in the edit ('stage-complete'),
// which pauses them with EDIT_PAUSE_REASON. A stage that keeps all its pieces with the whole OS done keeps them working,
// as on the tablet, until the OS is concluded.
function sessionOutcome(session, { stages, counts, state, previousQuantity, quantity, allDone }) {
  if (!session.stageKey) return 'continue'
  const stage = stages.find((item) => item.key === session.stageKey)
  if (!stage) return 'stage-removed'
  const doneBefore = Number(state.stageCounts?.[stage.key] || 0) >= previousQuantity
  return !allDone && !doneBefore && counts[stage.key] >= quantity ? 'stage-complete' : 'continue'
}

// `catalog`: the registered machines and labor services ({ machines, laborServices }), for the plans of the stages.
export function editOrder(order, state, body, catalog = {}) {
  // The office edits while the factory works (2026-12-09): pieces registered and work started or paused on the tablet
  // while the window was open are kept. The edit is refused only when someone else changed the OS or its stages, when the
  // OS was concluded or reopened meanwhile, or when this edit changed the pieces of a stage that also got pieces on the tablet.
  const expected = body.expectedOperation
  const loadedCounts = expected?.stageCounts
  if (body.expectedUpdatedAt !== (order.updatedAt || order.createdAt) || !loadedCounts || typeof loadedCounts !== 'object' || JSON.stringify(expected.stages) !== JSON.stringify(state.stages) || (expected.status === 'completed') !== (state.status === 'completed')) fail(409, 'A OS foi alterada enquanto você editava. Feche a edição e abra novamente para carregar os dados atuais.')
  if (state.status === 'completed' && body.confirmCompleted !== true) fail(409, 'Confirme a edição desta OS finalizada.')
  const source = body.order || {}
  const fields = Object.fromEntries([['company', 160], ['service', 160], ['description', 5000], ['labelNumber', 80]].map(([key, limit]) => [key, text(source[key], limit)]))
  // The label number is optional.
  if (['company', 'service', 'description'].some((key) => !fields[key])) fail(400, 'Preencha cliente, serviço e descrição.')
  // Peça/serviço and descrição are kept in capitals (server/workText.js): the history only lists real changes.
  fields.service = upperText(fields.service)
  fields.description = upperText(fields.description)
  // Título da oferta (2026-12-19): corrected here once the offer became an OS, for the offer and every OS of it (the route).
  // As in the offer: one that has a title cannot be left without it, one from before it may get one. A screen of the previous
  // version does not send it and keeps it.
  const title = source.title === undefined ? order.title || '' : upperText(text(source.title, 160)).replace(/\s+/g, ' ')
  if (!title && hasOwnTitle(order)) fail(400, 'Preencha o título da oferta.')
  if (title) fields.title = title
  // Descrição do item (2026-12-14), optional: a screen of the previous version does not send it and keeps it.
  const itemDescription = source.itemDescription === undefined ? order.itemDescription || '' : upperText(text(source.itemDescription, 5000))
  if (itemDescription || order.itemDescription) fields.itemDescription = itemDescription
  fields.cnpj = text(source.cnpj, 18).replace(/\D/g, '')
  if (!isClientDocument(fields.cnpj)) fail(400, 'Informe o CNPJ (14 dígitos) ou o CPF (11 dígitos) do cliente.')
  // The same document keeps the way it was written.
  if (String(order.cnpj ?? '').replace(/\D/g, '') === fields.cnpj) fields.cnpj = order.cnpj
  fields.quantity = numeric(source.quantity, 'Quantidade da OS', { integer: true, min: 1, max: 1000000000 })
  // Unidades, pares ou conjuntos (TCK-0009): only how the quantity is written; a screen of the previous version keeps it.
  if (!validQuantityUnit(source.quantityUnit)) fail(400, quantityUnitMessage)
  fields.quantityUnit = quantityUnitOf(source.quantityUnit === undefined ? order.quantityUnit : source.quantityUnit)
  // An OS opened with a Prazo de execução (server/executionTerm.js) has one date, the one of the delivery.
  fields.deadline = date(source.deadline, order.executionDays ? 'Prazo de entrega' : 'Prazo solicitado')
  if (typeof source.requestedAt !== 'string' || !Number.isFinite(Date.parse(source.requestedAt))) fail(400, 'Informe uma data de solicitação válida.')
  date(source.requestedAt.slice(0, 10), 'Data da solicitação')
  fields.requestedAt = new Date(source.requestedAt).toISOString()
  // Launched per piece, materials and times follow the quantity of the OS. What the customer pays (the proposal) does not change.
  const entryMode = source.resources?.entryMode ?? order.resources?.entryMode
  if (entryMode !== undefined && !validEntryMode(entryMode)) fail(400, 'Forma de lançamento inválida.')
  if (entryMode === 'piece' && source.resources?.materials?.some((item) => item?.quantityPerPiece != null && !(Number(item.quantityPerPiece) > 0))) fail(400, 'Informe a quantidade por peça de cada material.')
  const resources = withEntryMode({ ...source.resources, entryMode }, fields.quantity)
  if (!Array.isArray(resources.stages) || !resources.stages.length || resources.stages.length > 32 || new Set(resources.stages).size !== resources.stages.length) fail(400, 'Selecione de 1 a 32 etapas sem repetições.')
  const existingNames = new Set(state.stages.map((stage) => stage.name))
  if (resources.stages.some((key) => typeof key !== 'string' || !stageKnown(key) && !existingNames.has(key))) fail(400, 'Etapa de serviço inválida.')
  // Etapa repetida (server/serviceStages.js): each passage after the previous one of its stage.
  if (!passagesInOrder(resources.stages)) fail(400, passagesOrderMessage)
  // A deactivated stage stays in the OS that has it, but cannot be added to another one.
  const current = new Set([...(order.resources?.stages || []), ...state.stages.map((stage) => stageCodeOf(stage) || stage.name)])
  const reactivated = resources.stages.filter((key) => stageKnown(key) && !current.has(key) && !stageActive(key))
  if (reactivated.length) fail(400, `A etapa ${reactivated.map(stageLabel).join(', ')} está desativada em Etapas: não pode ser marcada.`)
  if (!validStageLayout(resources.stageLayout)) fail(400, 'Ordem dos grupos ou subetapas inválida.')
  if (!['service', 'product'].includes(resources.kind) || typeof resources.strictProcess !== 'boolean' || resources.tempering != null && typeof resources.tempering !== 'boolean' || resources.manufacturedFrom != null && !['sample', 'drawing'].includes(resources.manufacturedFrom) || resources.urgency != null && !['normal', 'emergency'].includes(resources.urgency)) fail(400, 'Confira o tipo e as opções do processo.')
  const rows = (items, labor = false) => {
    if (!Array.isArray(items) || items.length > 200) fail(400, 'Lista de recursos inválida.')
    const ids = new Set()
    return items.map((item) => {
      const id = text(String(item.id || randomUUID()), 100)
      if (ids.has(id)) fail(400, 'Recursos duplicados.')
      ids.add(id)
      const previous = (labor ? order.resources?.laborEntries : order.resources?.materials)?.find((entry) => entry.id === id)
      if (labor) {
        const resource = text(item.resource)
        if (!resource || !['machine', 'person'].includes(item.type)) fail(400, 'Informe o recurso e o tipo da mão de obra.')
        return { ...previous, id, resource, type: item.type, machineId: item.type === 'machine' && previous?.resource === resource ? previous.machineId ?? null : null, laborServiceId: item.type === 'person' && previous?.resource === resource ? previous.laborServiceId ?? null : null, hours: numeric(item.hours, 'Horas previstas'), hourlyRate: numeric(item.hourlyRate, 'Valor por hora') }
      }
      const name = text(item.name)
      if (!name) fail(400, 'Informe o nome do material.')
      const detail = text(item.detail || '', 500)
      // A material linked to the stock keeps the unit of the stock; a new one uses the unit typed in the OS.
      const unit = materialUnit(previous?.inventoryId != null && previous.name === name ? previous.unit : item.unit)
      if (item.unit != null && !validMaterialUnit(item.unit)) fail(400, invalidUnitMessage)
      const unchangedMaterial = previous?.name === name && (previous.detail || '') === detail && materialUnit(previous.unit) === unit
      const quantity = numeric(item.quantity, 'Quantidade do material', { min: 0.001 })
      if (!validQuantityFor(quantity, unit)) fail(400, `${name}: material contado por unidade aceita só quantidades inteiras.`)
      // What needs no purchase stays so; an increase is pending until the stock is checked (coverOrderIncrease).
      const covered = coveredQuantity(previous)
      return { ...(unchangedMaterial ? previous : {}), id: previous && !unchangedMaterial ? randomUUID() : id, name, detail, unit, quantity, unitPrice: numeric(item.unitPrice, unitPriceLabel(unit)), ...(unchangedMaterial && previous.stockAvailable != null ? { purchaseQuantity: Math.max(0, Number((quantity - covered).toFixed(3))), stockStatus: previous.inventoryId == null ? 'unknown' : covered <= 0 ? 'missing' : covered < quantity ? 'partial' : 'available' } : {}) }
    })
  }
  fields.resources = { ...order.resources, materials: rows(resources.materials), laborEntries: rows(resources.laborEntries, true), stages: [...resources.stages], stageLayout: readStageLayout(resources, contractOf(order)), kind: resources.kind, ...serviceDetails(resources), serviceLocation: serviceDetails(order.resources).serviceLocation, paintColor: text(resources.paintColor || ''), serviceDescription: upperText(text(resources.serviceDescription || '', 5000)), stageTimes: cleanStageTimes(resources.stageTimes ?? order.resources?.stageTimes, resources.stages) }
  delete fields.resources.entryMode
  delete fields.resources.stageTimesPerPiece
  if (entryMode) fields.resources.entryMode = entryMode
  if (entryMode === 'piece') fields.resources.stageTimesPerPiece = cleanStagePerPiece(resources.stageTimesPerPiece, resources.stages)
  fields.resources.materials = fields.resources.materials.map(({ quantityPerPiece, ...material }, index) => {
    const typed = resources.materials[index]?.quantityPerPiece
    return entryMode === 'piece' && Number(typed) > 0 ? { ...material, quantityPerPiece: Number(typed) } : material
  })
  fields.resources.stageResources = editedStagePlans(order.resources?.stageResources || {}, resources.stageResources, fields.resources.stages, catalog)
  // An OS from before the planned times and resources were mandatory can still be edited; changing its stages, their
  // times or their machines and services asks for the time and the machine or service of every stage.
  const previousStages = state.stages.map((stage) => stageCodeOf(stage) || stage.name)
  const stagesTouched = JSON.stringify(fields.resources.stages) !== JSON.stringify(previousStages) || JSON.stringify(fields.resources.stageTimes) !== JSON.stringify(order.resources?.stageTimes || {}) || samePlans(fields.resources.stageResources, order.resources?.stageResources) === false
  const problem = stagePlanProblem(fields.resources.stages, fields.resources)
  if (stagesTouched && problem) fail(400, problem)
  const proposal = source.proposal || {}
  if (!['A', 'B', 'C', 'D'].includes(proposal.key)) fail(400, 'Selecione uma opção de proposta válida.')
  fields.proposal = { ...order.proposal, key: proposal.key, title: text(proposal.title || '', 160), deadline: date(proposal.deadline, 'Prazo acordado'), machine: text(proposal.machine || ''), serviceTime: text(proposal.serviceTime || ''), stages: [...resources.stages], kind: resources.kind, strictProcess: resources.strictProcess }
  for (const [key, label] of [['serviceValue', 'Valor do serviço'], ['materials', 'Valor de materiais'], ['labor', 'Valor de mão de obra'], ['margin', 'Margem'], ['discount', 'Desconto']]) fields.proposal[key] = numeric(proposal[key], label, percentLimits[key] ? { max: percentLimits[key], percent: true } : {})
  // Proposals with an OS value keep the service value as the cost; the profit is what the customer pays beyond it.
  // Older ones kept the price in the service value.
  if (proposal.osValue != null) fields.proposal.osValue = numeric(proposal.osValue, 'Valor da OS', { max: 1e12 })
  // A Valor da OS changed here is the one charged from now on, also when the OS has the PDF of a proposal (server/proposalMath.js).
  if (fields.proposal.osValue != null && Number(fields.proposal.osValue) !== Number(order.proposal?.osValue)) fields.proposal.osValueEdited = true
  // Desconto in R$ (2026-12-22): its % is worked out on the value before it (server/proposalMath.js).
  // Only a discount really changed is saved: the same value written again leaves the proposal (and its history) as it was.
  if (proposal.discountValue != null && proposal.discountValue !== '') {
    const typed = Math.round(numeric(proposal.discountValue, 'Desconto (R$)', { max: 1e12 }) * 100) / 100
    if (Math.abs(typed - orderDiscountValue(order.proposal || {})) >= 0.005) {
      fields.proposal.discountValue = Math.round(typed / orderDiscountShare(fields.proposal) * 100) / 100
      fields.proposal.discount = Math.min(100, orderDiscountPercent({ ...fields.proposal, discountValue: typed }))
    }
  }
  if (proposal.totalTime != null) fields.proposal.totalTime = text(proposal.totalTime)
  fields.proposal.profit = fields.proposal.osValue != null ? Math.round((fields.proposal.osValue - fields.proposal.serviceValue) * 100) / 100 : fields.proposal.serviceValue - fields.proposal.materials - fields.proposal.labor
  // The profit is only recalculated when a value of the proposal changes; older proposals kept it computed another way.
  if (['serviceValue', 'materials', 'labor', 'margin', 'discount', 'discountValue', 'osValue'].every((key) => Number(fields.proposal[key] ?? 0) === Number(order.proposal?.[key] ?? 0)) && order.proposal?.profit != null) fields.proposal.profit = order.proposal.profit
  const attachmentIds = source.attachmentIds
  if (!Array.isArray(attachmentIds) || new Set(attachmentIds).size !== attachmentIds.length || attachmentIds.some((id) => !order.attachments?.some((item) => item.id === id))) fail(400, 'Anexos inválidos.')
  fields.attachments = (order.attachments || []).filter((item) => attachmentIds.includes(item.id))
  const stages = resources.stages.map((code) => {
    const name = stageLabel(code)
    return state.stages.find((stage) => stage.name === name) || { key: `stage-${randomUUID()}`, name }
  })
  const counts = Object.fromEntries(stages.map((stage, index) => {
    const sent = body.stageCounts?.[resources.stages[index]], label = `Peças de ${stage.name}`
    if (!state.stages.some((item) => item.key === stage.key)) return [stage.key, numeric(sent, label, { integer: true, max: fields.quantity })]
    const loaded = Number(loadedCounts[stage.key] || 0), current = Number(state.stageCounts?.[stage.key] || 0)
    // Not changed in this edit: the count of now, with what the tablet registered while the window was open.
    if (sent !== '' && sent != null && Number(sent) === loaded) return [stage.key, numeric(current, label, { integer: true, max: fields.quantity })]
    if (current !== loaded && Number(sent) !== current) fail(409, `Enquanto você editava, foram registradas peças na etapa ${stage.name} no tablet (agora são ${current}). Feche a edição e abra novamente para ver as quantidades atuais.`)
    return [stage.key, numeric(sent, label, { integer: true, max: fields.quantity })]
  }))
  if (resources.strictProcess && stages.some((stage, index) => index > 0 && counts[stage.key] > counts[stages[index - 1].key])) fail(400, 'No processo sequencial, uma etapa não pode ter mais peças que a etapa anterior. Ajuste as quantidades ou desmarque Processo Injessado.')
  const productionChanged = fields.quantity !== Number(order.quantity) || resources.strictProcess !== serviceDetails(order.resources).strictProcess || JSON.stringify(stages) !== JSON.stringify(state.stages) || JSON.stringify(counts) !== JSON.stringify(state.stageCounts)
  // Employees working: the edit goes in without stopping them, once the office has seen who goes on and who is paused.
  // The answer is the list of [session, outcome] the window showed; another list (someone started or stopped meanwhile)
  // asks again.
  const working = productionChanged ? activeSessions(state) : []
  const allDone = stages.every((stage) => counts[stage.key] === fields.quantity)
  const outcomes = working.map((session) => ({ session, outcome: sessionOutcome(session, { stages, counts, state, previousQuantity: Number(order.quantity), quantity: fields.quantity, allDone }) }))
  if (outcomes.length && JSON.stringify(body.activeSessionsConfirmation) !== JSON.stringify(outcomes.map(({ session, outcome }) => [session.id, outcome]))) {
    const error = new Error('Há funcionários trabalhando nesta OS. Confirme as alterações com o serviço em andamento.')
    throw Object.assign(error, { status: 409, code: 'ACTIVE_SESSIONS', activeSessions: outcomes.map(({ session, outcome }) => ({ id: session.id, employeeName: session.employeeName || null, stageName: session.stageName || null, resource: sessionResourceName(session) || null, outcome })) })
  }
  const at = new Date().toISOString()
  const before = { ...Object.fromEntries(Object.keys(fields).map((key) => [key, structuredClone(order[key] ?? null)])), stages: structuredClone(state.stages), stageCounts: structuredClone(state.stageCounts) }
  // A new requested deadline must be justified; the last change stays on the OS and every change goes to the history.
  if (fields.deadline !== order.deadline) {
    const reason = text(body.deadlineReason || '', 1000)
    if (reason.length < 10) fail(400, `Justifique a alteração do prazo ${order.executionDays ? 'de entrega' : 'solicitado'} (pelo menos 10 caracteres).`)
    fields.deadlineChange = { from: order.deadline || null, to: fields.deadline, reason, by: body.actorName || 'Administrador', at }
  }
  Object.assign(order, fields, { updatedAt: at })
  state.stages = stages
  state.stageCounts = counts
  // The time of whoever is paused stays with the stage they were on, up to the moment of the edit.
  const paused = outcomes.filter(({ outcome }) => outcome !== 'continue')
  if (paused.length && !Array.isArray(state.activeSessions)) state.activeSessions = activeSessions(state)
  for (const { session } of paused) endSession(state, session, at)
  if (state.status !== 'completed') {
    state.status = activeSessions(state).length ? allDone ? 'finalizing' : 'running' : state.startedAt ? 'paused' : 'waiting'
    if (paused.length && !activeSessions(state).length) state.lastPauseReason = EDIT_PAUSE_REASON
  }
  const { deadlineChange: _deadlineChange, ...comparable } = fields
  const after = { ...comparable, stages: structuredClone(stages), stageCounts: structuredClone(counts) }
  const changed = realChangedFields({ before, after, changed: Object.keys(after) })
  // `continued` and `paused`: the employees working when the edit changed the production, for the history of the OS.
  return { before, after, changed, at, continued: outcomes.filter(({ outcome }) => outcome === 'continue').map(({ session }) => session), paused }
}
