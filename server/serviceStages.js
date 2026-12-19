// The stages of the services come from the "Etapas" screen (server/stageCatalog.js): each one has a fixed code (what
// offers and OS keep), a name that can change (the former names stay as `aliases`, so OS that kept a name still find
// their stage), the sector it belongs to (the group: Usinagem, Pintura, Caldeiraria\u2026), whether it is still offered and
// the machines and services it is made on (the first is the default). The server and the screens load the catalog with
// setStageCatalog; until then, and as the first catalog of a new portal, these are the stages of the company.
export const seedStageGroups = [
  ['Usinagem', [['turning', 'Tornearia'], ['milling', 'Freza'], ['planing', 'Plaina'], ['cnc-turning', 'Torno CMC'], ['machining-center', 'C.usinagem'], ['assembly', 'Montagem'], ['disassembly', 'Desmontagem']]],
  ['Pintura', [['painting', 'Pintura']]],
  ['Caldeiraria', [['cut-bend', 'Corte e dobra'], ['torch-cut', 'Corte com Ma\u00e7arico'], ['plasma-cut', 'Corte a plasma'], ['grinding', 'Esmirilhamento'], ['structural-assembly', 'Montagem Estruturada'], ['mechanical-assembly', 'Montagem mec\u00e2nica'], ['polishing', 'Polimento']]],
]
// Stages of the first registration, kept for the OS that still have them: they come deactivated.
export const legacyStages = [['cutting', 'Corte'], ['machining', 'Usinagem'], ['welding', 'Soldagem'], ['boiler', 'Caldeiraria']]
const legacyGroup = { machining: 'Usinagem' }
export const seedStageCatalog = () => ({
  groups: seedStageGroups.map(([group]) => group),
  stages: [
    ...seedStageGroups.flatMap(([group, stages]) => stages.map(([code, name]) => ({ code, name, group, active: true, resources: [], aliases: [] }))),
    ...legacyStages.map(([code, name]) => ({ code, name, group: legacyGroup[code] || 'Caldeiraria', active: false, resources: [], aliases: [] })),
  ],
})

// Live bindings: every module that imports them sees the catalog loaded last.
export let stageCatalog = []
export let stageGroupOrder = []
// Active stages by group, in the order of the "Etapas" screen: what a new offer offers.
export let serviceStageGroups = []
// Every stage, active or not: [code, name].
export let productionStages = []
const listeners = new Set()
export function setStageCatalog({ stages = [], groups = [] } = {}) {
  stageCatalog = stages.map((row) => ({ code: String(row.code), name: String(row.name), group: String(row.group || ''), active: row.active !== false, resources: Array.isArray(row.resources) ? row.resources : [], aliases: Array.isArray(row.aliases) ? row.aliases : [], ...(row.contract ? { contract: String(row.contract), rowId: String(row.rowId ?? '') } : {}) }))
  stageGroupOrder = [...new Set([...groups, ...stageCatalog.map((row) => row.group)])].filter(Boolean)
  serviceStageGroups = stageGroupOrder.map((group) => [group, stageCatalog.filter((row) => row.group === group && row.active && !row.contract).map((row) => [row.code, row.name])]).filter(([, stages]) => stages.length)
  productionStages = stageCatalog.map((row) => [row.code, row.name])
  for (const listener of listeners) listener()
}
export const onStageCatalogChange = (listener) => { listeners.add(listener); return () => listeners.delete(listener) }
setStageCatalog(seedStageCatalog())

// Accents and capitals ignored. One comparer for every call: localeCompare with options creates another one each time.
const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
const sameText = (left, right) => ignoringAccents.compare(String(left ?? '').trim(), String(right ?? '').trim()) === 0

// Etapa repetida (2026-12-07): the piece goes back to a stage later in the order ("Corte e dobra · 2ª vez"). Each passage
// is a stage of its own in the offer and in the OS, with its own time, machine or service, pieces and planning: its code is
// the code of the stage with "#2", "#3"… Name, sector, machines, price sheet line and whether it is active come from the
// stage itself. The passages of a stage always come in their order (the 2ª vez after the 1ª).
const PASSAGE_CODE = /^(.+)#([1-9]\d*)$/
const PASSAGE_NAME = /^(.+?) · ([1-9]\d*)ª vez$/i
export function stagePassage(code) {
  const match = PASSAGE_CODE.exec(String(code ?? ''))
  return match && Number(match[2]) > 1 ? { base: match[1], number: Number(match[2]) } : { base: code, number: 1 }
}
export const baseStageCode = (code) => stagePassage(code).base
export const passageCode = (code, number) => number > 1 ? `${baseStageCode(code)}#${number}` : baseStageCode(code)
const passageName = (name, number) => number > 1 ? `${name} · ${number}ª vez` : name
// The code of the next passage of a stage in a list of stages (the 2ª vez when only the 1ª is there).
export const nextPassageCode = (stages, code) => passageCode(code, Math.max(0, ...stages.filter((key) => baseStageCode(key) === baseStageCode(code)).map((key) => stagePassage(key).number)) + 1)
// Whether the passages of each stage are in their order and without gaps: the 1ª, then the 2ª vez, then the 3ª…
export function passagesInOrder(stages = []) {
  const seen = new Map()
  return stages.every((code) => {
    const { base, number } = stagePassage(code)
    if (number !== (seen.get(base) || 0) + 1) return false
    seen.set(base, number)
    return true
  })
}
export const passagesOrderMessage = 'A repetição de uma etapa precisa ficar depois da vez anterior dessa etapa.'
// A stage renamed in Etapas: the name kept by an OS for a passage ("Corte e dobra · 2ª vez") follows it. Null: another stage.
export function renamedStageName(name, from, to) {
  if (sameText(name, from)) return to
  const match = PASSAGE_NAME.exec(String(name ?? '').trim())
  return match && sameText(match[1], from) ? passageName(to, Number(match[2])) : null
}

const catalogRow = (code) => { const base = baseStageCode(code); return stageCatalog.find((row) => row.code === base) }
export const stageLabel = (key) => passageName(catalogRow(key)?.name || baseStageCode(key), stagePassage(key).number)
export const stageActive = (key) => catalogRow(key)?.active === true
// A stage of the catalog (active or not) or a passage of one.
export const stageKnown = (key) => Boolean(catalogRow(key))
// Etapas que são linhas de serviço da planilha de um cliente (server/contractTables.js): a planilha (nestle, etiqueta) e a
// linha dela. As demais etapas não têm planilha.
export const stageContract = (key) => catalogRow(key)?.contract || null
export const stageContractRow = (key) => catalogRow(key)?.contract ? catalogRow(key).rowId : null
// The code of a stage kept by name in an OS (operation.stages, events): the current name or one it had before. A passage
// ("Corte e dobra · 2ª vez") gives the code of its passage.
const codeByName = (name) => (stageCatalog.find((row) => sameText(row.name, name)) ?? stageCatalog.find((row) => row.aliases.some((alias) => sameText(alias, name))))?.code ?? null
export function stageCodeOf(stage) {
  const name = typeof stage === 'string' ? stage : stage?.name
  if (!name) return null
  const code = codeByName(name)
  if (code) return code
  const match = PASSAGE_NAME.exec(String(name).trim())
  const base = match && Number(match[2]) > 1 && codeByName(match[1])
  return base ? passageCode(base, Number(match[2])) : null
}
// The machines and services configured for a stage ({ type, id }, the default first); empty means any of them.
export const stageResourceChoices = (key) => catalogRow(key)?.resources || []
// The default of a stage among the registered machines and services ({ type, id, name }), or null.
export function defaultStageResource(key, { machines = [], laborServices = [] } = {}) {
  for (const choice of stageResourceChoices(key)) {
    const item = (choice.type === 'machine' ? machines : choice.type === 'labor-service' ? laborServices : []).find((entry) => String(entry.id) === String(choice.id))
    if (item) return { type: choice.type, id: item.id, name: item.name }
  }
  return null
}
// Every stage needs its planned time: the planning of the machines is made from it. Without it the proposal is not
// generated, the offer does not become an OS and an OS cannot be left with a stage without time.
export const missingStageTimes = (stages = [], stageTimes = {}) => stages.filter((code) => !(Number(stageTimes?.[code]) > 0))
export const missingStageTimesMessage = (codes) => `Informe o tempo previsto de ${codes.length === 1 ? 'a etapa' : 'cada etapa'}: ${codes.map(stageLabel).join(', ')}.`
// Every stage also needs the machine or the labor service it is made on: the operator's tablet takes it from the stage
// and never asks for it. Without it the proposal is not generated and the offer does not become an OS.
export const missingStageResources = (stages = [], stageResources = {}) => stages.filter((code) => !stageResources?.[code])
export const missingStageResourcesMessage = (codes) => `Escolha a máquina ou o serviço ${codes.length === 1 ? 'da etapa' : 'de cada etapa'}: ${codes.map(stageLabel).join(', ')}.`
// What still holds the offer back: the time first, then the machine or service. Empty when every stage is planned.
export function stagePlanProblem(stages, resources) {
  const times = missingStageTimes(stages, resources?.stageTimes)
  if (times.length) return missingStageTimesMessage(times)
  const unplanned = missingStageResources(stages, resources?.stageResources)
  return unplanned.length ? missingStageResourcesMessage(unplanned) : ''
}
export const stagePlanPlace = 'O tempo e a máquina ou o serviço ficam nos detalhes da oferta, ao lado de cada etapa.'
// The group (sector) of a stage given by its code, its name or an OS stage ({ key: 'stage-1', name }).
export function stageGroupLabel(stage) {
  const key = typeof stage === 'string' ? stage : stage?.key
  return (catalogRow(key) ?? catalogRow(stageCodeOf(stage)))?.group ?? null
}
// The order of an offer: the groups and, inside each, the stages (every stage of the catalog, active or not: the screens
// show the inactive ones only where they are checked). New stages and groups come at the end, in the catalog order.
export const defaultStageLayout = () => stageGroupOrder.map((group) => ({ group, stages: stageCatalog.filter((row) => row.group === group).map((row) => row.code) })).filter((entry) => entry.stages.length)
// A layout sent by a screen: named groups and stage codes, each once. readStageLayout then fits it to the catalog.
export function validStageLayout(layout) {
  if (!Array.isArray(layout) || !layout.length || layout.length > 100) return false
  if (new Set(layout.map((entry) => entry?.group)).size !== layout.length) return false
  const codes = layout.flatMap((entry) => Array.isArray(entry?.stages) ? entry.stages : [null])
  return layout.every((entry) => typeof entry?.group === 'string' && Array.isArray(entry.stages)) && codes.length <= 500 && new Set(codes).size === codes.length && codes.every((code) => typeof code === 'string' && code.length <= 80)
}
// The saved order of an offer over the current catalog: a stage moved to another sector goes with it, removed groups go
// away, and what the order does not have yet comes at the end. Stages that are no longer registered keep their place.
// `contract` (server/contractTables.js): an offer of a client's price sheet shows only the lines of that sheet; any other
// offer never shows them. A stage already checked always stays where it is.
export function readStageLayout(resources, contract = null) {
  const checked = resources?.stages || []
  const belongs = (row) => (row.contract || null) === (contract || null) || checked.includes(row.code)
  const saved = Array.isArray(resources?.stageLayout) ? resources.stageLayout.filter((entry) => typeof entry?.group === 'string' && Array.isArray(entry.stages)) : []
  const savedOrder = saved.flatMap((entry) => entry.stages)
  const rank = (code) => { const index = savedOrder.indexOf(code); return index === -1 ? Infinity : index }
  const groups = [...new Set([...saved.map((entry) => entry.group).filter((group) => stageGroupOrder.includes(group)), ...stageGroupOrder])]
  const layout = groups.map((group) => {
    const rows = stageCatalog.filter((row) => row.group === group && belongs(row)).map((row, index) => ({ code: row.code, index }))
    return { group, stages: rows.sort((left, right) => rank(left.code) - rank(right.code) || left.index - right.index).map((row) => row.code) }
  }).filter((entry) => entry.stages.length)
  const unknown = (resources?.stages || []).filter((code) => !catalogRow(code))
  return unknown.length ? [...layout, { group: 'Outras etapas', stages: unknown }] : layout
}
export function orderedStageSelection(layout, selected) {
  const keys = layout.flatMap((entry) => entry.stages)
  return [...keys.filter((key) => selected.includes(key)), ...selected.filter((key) => !keys.includes(key))]
}
export const serviceDetails = (resources = {}) => ({ manufacturedFrom: resources.manufacturedFrom ?? null, tempering: resources.tempering ?? null, urgency: resources.urgency === 'emergency' ? 'emergency' : 'normal', serviceLocation: resources.serviceLocation === 'external' ? 'external' : 'internal', paintColor: resources.paintColor || '', serviceDescription: resources.serviceDescription || '', strictProcess: resources.strictProcess !== false })
// Tipo, Tipo de proposta and Tipo de serviço are chosen by whoever fills the offer in (2026-12-18): nothing comes checked and
// the proposal waits for the three. null is "not chosen yet". An offer saved before one of these fields existed keeps what
// it always showed (Serviço, Normal, Interno): it has a type or stages, but not the field.
const requiredChoices = [['kind', 'Tipo', 'service'], ['urgency', 'Tipo de proposta', 'normal'], ['serviceLocation', 'Tipo de serviço', 'internal']]
export function serviceChoices(resources) {
  const older = resources?.kind != null || resources?.stages?.length > 0
  return Object.fromEntries(requiredChoices.map(([key, , before]) => [key, resources?.[key] === undefined && older ? before : resources?.[key] ?? null]))
}
// The ones of an offer (or of one of its items): a very old one has its type only in the proposal.
export const offerServiceChoices = (offer) => serviceChoices(offer?.resources?.kind === undefined && offer?.proposal?.kind ? { ...offer.resources, kind: offer.proposal.kind } : offer?.resources)
// What is still to be chosen, as a sentence; empty when the three are.
export function serviceChoicesProblem(resources) {
  const choices = serviceChoices(resources), missing = requiredChoices.filter(([key]) => choices[key] == null).map(([, label]) => label)
  if (!missing.length) return ''
  return missing.length === 1 ? `Selecione o campo obrigatório: ${missing[0]}.` : `Selecione os campos obrigatórios: ${missing.slice(0, -1).join(', ')} e ${missing.at(-1)}.`
}
export const serviceChoicesPlace = 'A seleção é feita nos detalhes da oferta, abaixo das etapas.'
// The service description of an offer is a single text: the one typed when it was created. Older offers kept a second
// text in resources.serviceDescription; it is read at the end of the description, so nothing typed there is lost.
export function serviceDescriptionText(description, details) {
  const main = String(description ?? '').trim(), extra = String(details ?? '').trim()
  if (!extra || main.includes(extra)) return main
  return main ? `${main}\n\n${extra}` : extra
}
