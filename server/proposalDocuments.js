import express from 'express'
import { randomUUID } from 'node:crypto'
import { readStore, mutateStore, changeOffer, stillCreating, deadlineRequired, quantityRequired } from './offers.js'
import { isTerm, printedTerm, termDays, termOf, writtenDays } from './executionTerm.js'
import { adminIdentity } from './accounts.js'
import { readFiscalCatalog, plain } from './fiscalCatalog.js'
import { defaultIssuers, nestleLabor, nestleMaterials, etiquetaLabor, etiquetaMaterials } from './proposalDefaults.js'
import { renderProposalDocument, tableTotals, letterTotal, round2 } from './proposalPdf.js'
import { letterAmounts } from './proposalMath.js'
import { todayBahia } from './payableRules.js'
import { materialUnit } from './materialUnits.js'
import { quantityUnitPdf } from './quantityUnits.js'
import { serviceChoicesPlace, serviceChoicesProblem, stagePlanPlace, stagePlanProblem, stageContractRow, stageLabel } from './serviceStages.js'
import { refreshStageCatalog, syncContractStages } from './stageCatalog.js'
import { documentDigits } from './clientDocument.js'
import { actorOf } from './registryHistory.js'
import { legacyPaymentDays, paymentDaysValue } from './clientPaymentTerm.js'
import { sameWorkText, sentenceText, upperText } from './workText.js'
import { MAIN_ITEM, documentScope, hasOwnTitle, hasPendingQuantity, isMultiItem, itemView, offerItemList, offerLocked, printsDescription, proposalItemShares, proposalTitle, titleScope } from './offerItems.js'
import { CHARGE_SITUATIONS, chargeSituationNames, SURCHARGE_MAX, surchargesOf } from './labelQuoteRules.js'
import { quoteFileName, replaceProposal } from './quoteHistory.js'
import { currentQuote, lastQuote, sentQuoteOf } from './quoteStatus.js'
import { withSystemOnly } from './systemOnlyChange.js'
import { changesPrice, quoteBasis, quoteDifferences } from './quoteData.js'
import { taxClassificationOf, taxRegimes } from './taxClassification.js'
import { documentProposal, quoteChoices, quoteStages, withItemShares } from './quoteChoice.js'

export { documentProposal, withItemShares }

export const documentModels = ['model-a', 'model-b', 'nestle', 'etiqueta']
const tableModels = ['nestle', 'etiqueta']
const situations = ['normal', 'night', 'holiday']

// Texts of the original proposals; only the Portuguese was corrected ("- O", "meio ambiente", final period).
export const defaultImportant = [
  '- Antecipadamente, expressamos nossa satisfação pela oportunidade desta proposta para prestação de serviço/fabricação;',
  '- O valor global é fixo dentro da validade da proposta e inclui todos os impostos pertinentes;',
  '- O serviço/fabricação tem previsão de realização em _horário comercial_. Caso se caracterize a necessidade de extra pelo cliente, elas serão apuradas e as diferenças para as horas extras serão cobradas à parte com percentuais conforme convenção coletiva vigente da nossa categoria;',
  '- O serviço/fabricação será executado obedecendo às normas técnicas, legislações aplicáveis e práticas industriais de segurança e meio ambiente.',
]
// Settings saved before the correction are read with the corrected texts.
const legacyImportant = [
  '- Antecipadamente, expressamos nossa satisfação pela oportunidade desta proposta para prestação de serviço/fabricação;',
  '- O valor global é fixo dentro da validade da proposta e inclui todos os impostos pertinentes;',
  '-O serviço/fabricação tem previsão de realização em _horário comercial_. Caso se caracterize a necessidade de extra pelo cliente, elas serão apuradas e as diferenças para as horas extras serão cobradas à parte com percentuais conforme convenção coletiva vigente da nossa categoria;',
  '- O serviço/fabricação será executado obedecendo às normas técnicas, legislações aplicáveis e práticas industriais de segurança e meio-ambiente;',
]
const defaultObservation = 'OS SERVIÇOS DEVEM SER REALIZADOS FORA DAS INSTALAÇÕES DA FÁBRICA'
// Registered activities of both GMAC companies (Receita Federal), used until the fiscal catalog is synchronized.
const knownActivities = { '2512-8/00': 'Fabricação de esquadrias de metal', '2511-0/00': 'Fabricação de estruturas metálicas', '2539-0/01': 'Serviços de usinagem, tornearia e solda', '2542-0/00': 'Fabricação de artigos de serralheria, exceto esquadrias', '3312-1/02': 'Manutenção e reparação de aparelhos e instrumentos de medida, teste e controle', '3321-0/00': 'Instalação de máquinas e equipamentos industriais' }

export function proposalSettings(store) {
  const saved = store.proposalSettings || {}
  const table = (key, labor, materials, laborRows, materialRows, extra = {}) => ({ labor, materials, laborRows, materialRows, ...extra, ...(saved.tables?.[key] || {}) })
  return {
    issuers: defaultIssuers.map((issuer) => ({ ...issuer, ...(saved.issuers || []).find((item) => item.id === issuer.id) })),
    tables: {
      nestle: table('nestle', nestleLabor, nestleMaterials, 21, 30),
      etiqueta: table('etiqueta', etiquetaLabor, etiquetaMaterials, 19, 28, { freight: [{ name: 'BBA FAC', value: 100 }, { name: 'BBA FAI', value: 200 }] }),
    },
    important: !saved.important || JSON.stringify(saved.important) === JSON.stringify(legacyImportant) ? defaultImportant : saved.important,
    observation: saved.observation ?? defaultObservation,
    validityDays: saved.validityDays || 10,
    lastQuoteNumber: Number(saved.lastQuoteNumber) || 13482,
    // Nº da solicitação of the Nestlé sheet (FS-3055): 2022951 was the last one issued before the sequence was automatic.
    lastNestleNumber: Number(saved.lastNestleNumber) || 2022951,
    defaultIssuer: { 'model-a': 'usinagem', 'model-b': 'usinagem', nestle: 'metalurgica', etiqueta: 'usinagem', ...(saved.defaultIssuer || {}) },
    aliases: { nestle: {}, etiqueta: {}, ...(saved.aliases || {}) },
    // Surcharge (%) of each situation of the hours in the etiqueta quote of the models A and B (server/labelQuoteRules.js).
    surcharges: surchargesOf(saved.surcharges),
  }
}

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
// Up to 5 requesters of the offer come joined by ", " (server/offerRequesters.js).
const requesterLimit = 300
const text = (value, limit, label, { required = false } = {}) => {
  if (value != null && typeof value !== 'string' && typeof value !== 'number') fail(`${label} inválido.`)
  const result = String(value ?? '').trim()
  if (required && !result) fail(`Informe ${label}.`)
  if (result.length > limit) fail(`${label} deve ter no máximo ${limit} caracteres.`)
  return result
}
const amount = (value, label, { min = 0, max = 1e9, required = true } = {}) => {
  if ((value === '' || value == null) && !required) return null
  const number = typeof value === 'string' ? Number(value.replace(/\./g, '').replace(',', '.')) : Number(value)
  if (!Number.isFinite(number) || number < min || number > max) fail(`${label} inválido.`)
  return round2(number)
}
const quantity = (value, label) => {
  if (value === '' || value == null) return 0
  const number = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value)
  if (!Number.isFinite(number) || number < 0 || number > 100000) fail(`Quantidade inválida em ${label}.`)
  return Math.round(number * 100) / 100
}
const formatDocument = (value) => { const digits = String(value || '').replace(/\D/g, ''); return digits.length === 14 ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : digits.length === 11 ? digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : String(value || '').trim() }
// Default technician of the letter models: the one registered for the issuing company.
export const issuerTechnician = (issuer) => ({ name: issuer?.technician || '', registry: issuer?.technicianRegistry || '', phone: issuer?.technicianPhone || '' })
const isoDate = (value) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) || Number.isNaN(Date.parse(value))) fail('Data inválida.'); return value }

const regimeOf = (value) => taxRegimes.includes(value) ? value : fail('Selecione o regime tributário da empresa.')

// ---------- Validation of the settings edited in "Modelos de proposta".
export function validateSettings(input, current) {
  const issuers = (input.issuers || current.issuers).map((issuer) => {
    const base = current.issuers.find((item) => item.id === issuer.id) || fail('Empresa emissora desconhecida.')
    const fields = ['letterName', 'tradeName', 'legalName', 'address', 'zip', 'city', 'state', 'phone', 'email', 'website', 'whatsapp', 'contact', 'technician', 'technicianRegistry', 'technicianPhone']
    return { ...base, ...Object.fromEntries(fields.map((field) => [field, text(issuer[field] ?? base[field], 160, `campo ${field} da empresa`)])), taxRegime: regimeOf(issuer.taxRegime ?? base.taxRegime) }
  })
  const rows = (list, kind, key) => {
    if (!Array.isArray(list) || list.length > 60) fail('Tabela de preços inválida.')
    const ids = new Set()
    return list.map((row, index) => {
      const id = text(row.id, 60, 'identificador') || `${key}-${kind}-${randomUUID().slice(0, 8)}`
      if (ids.has(id)) fail('Linha repetida na tabela de preços.')
      ids.add(id)
      const base = { id, ...(row.sap ? { sap: text(row.sap, 30, 'código SAP') } : {}), description: text(row.description, 160, `descrição da linha ${index + 1}`, { required: true }), unit: text(row.unit, 20, `unidade da linha ${index + 1}`, { required: true }) }
      return kind === 'l'
        ? { ...base, normal: amount(row.normal, `valor da hora normal (linha ${index + 1})`), night: amount(row.night, `valor da hora noturna (linha ${index + 1})`, { required: false }), holiday: amount(row.holiday, `valor da hora em domingos e feriados (linha ${index + 1})`, { required: false }) }
        : { ...base, price: amount(row.price, `valor unitário (linha ${index + 1})`) }
    })
  }
  const tables = Object.fromEntries(tableModels.map((key) => {
    const source = input.tables?.[key] || current.tables[key]
    const table = { labor: rows(source.labor, 'l', key), materials: rows(source.materials, 'm', key), laborRows: Math.min(60, Math.max(Number(source.laborRows) || 0, source.labor.length)), materialRows: Math.min(60, Math.max(Number(source.materialRows) || 0, source.materials.length)) }
    if (key === 'etiqueta') {
      const freight = source.freight || current.tables.etiqueta.freight
      if (!Array.isArray(freight) || freight.length < 1 || freight.length > 2) fail('Informe um ou dois locais de frete.')
      table.freight = freight.map((place, index) => ({ name: text(place.name, 30, `local de frete ${index + 1}`, { required: true }), value: amount(place.value, `valor do frete ${index + 1}`) }))
    }
    return [key, table]
  }))
  const important = (input.important || current.important).map((line) => text(line, 800, 'parágrafo de "Importante"')).filter(Boolean)
  if (important.length > 12) fail('Use no máximo 12 parágrafos em "Importante".')
  const lastQuoteNumber = input.lastQuoteNumber == null ? current.lastQuoteNumber : Number(input.lastQuoteNumber)
  if (!Number.isInteger(lastQuoteNumber) || lastQuoteNumber < 0) fail('Número da última cotação inválido.')
  const lastNestleNumber = input.lastNestleNumber == null ? current.lastNestleNumber : Number(input.lastNestleNumber)
  if (!Number.isInteger(lastNestleNumber) || lastNestleNumber < 0) fail('Número da última solicitação da Nestlé inválido.')
  const surcharges = { ...current.surcharges }
  for (const key of CHARGE_SITUATIONS.filter((item) => item !== 'normal' && input.surcharges && Object.hasOwn(input.surcharges, item))) {
    const value = input.surcharges[key], number = Number(value)
    if (value === '' || value == null || !Number.isFinite(number) || number < 0 || number > SURCHARGE_MAX) fail(`Acréscimo da hora "${chargeSituationNames[key]}" inválido: informe de 0 a ${SURCHARGE_MAX}%.`)
    surcharges[key] = Math.round(number * 100) / 100
  }
  return { issuers, tables, important, observation: text(input.observation ?? current.observation, 200, 'observação'), validityDays: Math.min(365, Math.max(1, Number(input.validityDays ?? current.validityDays) || 10)), lastQuoteNumber, lastNestleNumber, surcharges, defaultIssuer: current.defaultIssuer, aliases: current.aliases }
}

// ---------- Matching what the system recorded (machines, labor services, materials) to the customer's price list.
const synonyms = { fresagem: 'fresa', freza: 'fresa', fresadora: 'fresa', fresamento: 'fresa', tornearia: 'torno', torneiria: 'torno', torneamento: 'torno', tornearia2: 'torno', soldagem: 'solda', soldador: 'solda', soldas: 'solda', caldeireiro: 'caldeiraria', pintor: 'pintura', mecanico: 'mecanica', latao: 'latao', aluminio: 'aluminio', retifica: 'retifica', retificadora: 'retifica', balanceamento: 'balanceamento', eletroerosao: 'eletroerosao', galvanoplastia: 'galvanoplastia' }
const stopWords = new Set(['serv', 'sev', 'servico', 'servicos', 'de', 'da', 'do', 'em', 'e', 'a', 'o', 'restauracao', 'restaurac', 'usinagem', 'barra', 'metalica', 'metais', 'ligas', 'nao', '1m', '1kg', 'kg', 'mm', 'sae', 'aisi', 'aco', 'carbono', 'um', 'h', 'hora', 'horas', 'maquina'])
export function tokens(value) {
  return plain(value).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).flatMap((word) => {
    const alias = synonyms[word] || word
    // "sae1020" and "aisi304" carry the grade inside the word.
    const grade = alias.match(/^(?:sae|aisi)(\d+[a-z]?)$/)
    return grade ? [grade[1]] : [alias]
  }).filter((word) => !stopWords.has(word))
}
export function matchRow(name, rows, aliases = {}) {
  const known = aliases[plain(name).trim()]
  if (known && rows.some((row) => row.id === known)) return known
  const wanted = tokens(name)
  if (!wanted.length) return null
  let best = null, bestScore = 0, tie = false
  for (const row of rows) {
    const have = new Set(tokens(row.description))
    let score = 0
    for (const word of wanted) if (have.has(word)) score += /\d/.test(word) ? 3 : word === 'cnc' ? 2 : 1
    // A different steel grade or size is a different item.
    if ([...have].some((word) => /^\d{3,}/.test(word)) && wanted.some((word) => /^\d{3,}/.test(word)) && !wanted.some((word) => /^\d{3,}/.test(word) && have.has(word))) score = 0
    if (score > bestScore) { best = row.id; bestScore = score; tie = false } else if (score && score === bestScore) tie = true
  }
  return tie ? null : best
}

// Hours and materials planned in the offer. A stage that is a line of a client's price sheet, and a material chosen from
// the sheet, carry that line (`contractRow`): the sheet is filled by it, never by the name.
// The hours charged of an etiqueta (server/labelQuotes.js) carry their situation: `situation` is the column of the sheet,
// `chargeSituation` what was chosen in "Não faturado" (Sábado, Feriado...).
export function systemUsage(offer) {
  const usage = []
  const add = (kind, name, value, unit, source, contractRow = null, extra = {}) => {
    if (!(Number(value) > 0)) return
    const existing = usage.find((item) => item.kind === kind && item.name === name && (item.contractRow || null) === contractRow && item.situation === extra.situation && item.chargeSituation === extra.chargeSituation)
    if (existing) existing.quantity = round2(existing.quantity + Number(value))
    else usage.push({ id: `${kind}-${usage.length + 1}`, kind, name, quantity: round2(Number(value)), unit, source, ...(contractRow ? { contractRow } : {}), ...extra })
  }
  const resources = offer?.resources || {}
  for (const entry of resources.laborEntries || []) {
    const contractRow = entry.stageCode ? stageContractRow(entry.stageCode) : null
    add('labor', contractRow ? `${stageLabel(entry.stageCode)}${entry.resource ? ` · ${entry.resource}` : ''}` : entry.resource, entry.hours, 'h', 'Oferta (previsto)', contractRow, entry.situation ? { situation: entry.situation, chargeSituation: entry.chargeSituation || entry.situation } : {})
  }
  for (const material of resources.materials || []) add('material', [material.name, material.detail].filter(Boolean).join(' '), material.quantity, ({ kg: 'kg', m: 'm', un: 'Un', cj: 'Cj' })[materialUnit(material.unit)], 'Oferta', material.contractRow ? String(material.contractRow) : null)
  return usage
}

function suggestedActivity(offer, catalog, cnpj) {
  const words = plain([offer?.service, offer?.description, ...offerItemList(offer).map((item) => item.description)].filter(Boolean).join(' '))
  const code = /estrutura|cobertura|galpao|mezanino/.test(words) ? '2511-0/00' : /esquadria|portao|janela|porta/.test(words) ? '2512-8/00' : /serralheria|grade|corrimao|guarda.corpo/.test(words) ? '2542-0/00' : /instala|montagem de maquina/.test(words) ? '3321-0/00' : /calibra|instrumento|medicao/.test(words) ? '3312-1/02' : '2539-0/01'
  const activity = catalog.companies?.[String(cnpj).replace(/\D/g, '')]?.activities?.find((row) => row.code === code)
  return { code, description: activity?.description || knownActivities[code], registered: true }
}

// A contract may have several CNAE, NBS and NCM codes; the first CNAE is the main one.
const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []).filter((entry) => entry?.code)

function lastFiscal(store, offer) {
  const service = plain(offer?.service).trim()
  return store.offers.filter((item) => item.proposal?.document?.fiscal && plain(item.service).trim() === service).sort((a, b) => String(b.proposal.generatedAt).localeCompare(String(a.proposal.generatedAt)))[0]?.proposal.document.fiscal
}

export function nextQuoteNumber(store, settings) {
  const used = store.offers.map((item) => Number(item.proposal?.document?.quoteNumber)).filter(Number.isInteger)
  return String(Math.max(settings.lastQuoteNumber, ...used) + 1)
}

// Every generated PDF has a quote number of its own: a number already issued (the previous PDF of this same offer, or one
// taken by someone else while the form was open) moves to the next one. A higher number typed by hand is kept.
export function claimQuoteNumber(store, document) {
  if (!Number.isInteger(Number(document.quoteNumber))) return
  const next = nextQuoteNumber(store, proposalSettings(store))
  if (Number(document.quoteNumber) < Number(next)) document.quoteNumber = next
}

// Nestlé sheets follow their own sequence (Nº da solicitação): the form comes with the number after the last one issued,
// and the user may type another one.
// Every Nestlé number an offer had: the one of its quote, the ones in its history and the ones that left by e-mail before the
// history existed. A number that was in another quote is taken too (2026-12-12: 2022952 is of two offers).
const nestleNumbersOf = (offer) => [offer.proposal, ...(offer.quoteHistory || [])].map((quote) => quote?.document ? (quote.document.model === 'nestle' ? quote.document.number : null) : quote?.model === 'nestle' ? quote.number : null)
  .concat((offer.proposalEmails || []).flatMap((email) => email.attachments || []).map(sentQuoteOf).filter((quote) => quote?.model === 'nestle').map((quote) => quote.number))
  .map((number) => String(number ?? '').trim()).filter(Boolean)
const otherOffers = (store, exceptOfferId) => store.offers.filter((item) => item.id !== exceptOfferId)
const nestleNumbers = (store, exceptOfferId = null) => otherOffers(store, exceptOfferId).flatMap(nestleNumbersOf).filter((number) => /^\d{1,15}$/.test(number)).map(Number)
// The numbers of the other Nestlé proposals and the offer of each one: the form warns before repeating one (2026-12-03).
export const usedNestleNumbers = (store, exceptOfferId = null) => Object.fromEntries(otherOffers(store, exceptOfferId).flatMap((item) => nestleNumbersOf(item).map((number) => [number, item.code])))
// Made again, a quote that never left keeps its number (2026-12-12): a new one each time left gaps in the control of the
// office (2022960 and 2022967). Once sent, the next quote takes a new number, as the client has the one before.
export function unsentNestleNumber(offer) {
  const quote = currentQuote(offer) || lastQuote(offer)
  return quote?.model === 'nestle' && !quote.sentAt && quote.number ? quote.number : null
}
export function nextNestleNumber(store, settings = proposalSettings(store)) {
  return String(Math.max(settings.lastNestleNumber, ...nestleNumbers(store)) + 1)
}
// A number another proposal already has (someone generated one while this form was open) moves to the next free one.
// Any other number typed by hand is kept, also a lower one; the same offer may keep its own number. `repeated` is the number
// the person was warned about on the form and chose to repeat: it is kept too.
export function claimNestleNumber(store, document, offerId, repeated = null) {
  if (repeated != null && String(repeated).trim() === String(document.number ?? '').trim()) return
  if (document.model !== 'nestle' || !/^\d{1,15}$/.test(String(document.number || '').trim())) return
  if (nestleNumbers(store, offerId).includes(Number(document.number))) document.number = nextNestleNumber(store)
}

// "Gerar nova cotação com os dados do sistema" (2026-12-14): whoever makes it chooses between a new number and the one of the
// quote before, the client's reference. Both quotes stay in the history, each one with its own PDF. The number of the last
// quote of the offer, when it is of the sequence of this model (the letters share one, the Nestlé sheet has its own).
const sequenceOf = (model) => ({ nestle: 'nestle', etiqueta: 'etiqueta' }[model] || 'letter')
export function ownQuoteNumber(offer, model) {
  const quote = currentQuote(offer) || lastQuote(offer)
  return quote?.model && quote.number && sequenceOf(quote.model) === sequenceOf(model) && model !== 'etiqueta' ? String(quote.number) : null
}
const numberOf = (document) => String((document.model === 'nestle' ? document.number : document.quoteNumber) ?? '').trim()

// `client`: the registered client of the offer (Cadastros › Clientes); its payment term fills the letter models.
// Peça/serviço and descrição are kept in capitals; the form opens with them as the client will read them, first letter in
// capital and the rest in small letters (server/workText.js), and the PDF prints what the form has.
// Every model opens only with the title of the offer (titleScope and proposalTitle, server/offerItems.js): the descrição is
// internal. `proposalScope` is what was typed in the form of the last proposal of the offer (rememberScope).
export async function buildDraft({ model, store, offer, value, deadline, client = null, discountValue = 0 }) {
  if (!documentModels.includes(model)) fail('Modelo de proposta inválido.')
  const settings = proposalSettings(store)
  const source = offer
  const issuerId = settings.defaultIssuer[model]
  const issuer = settings.issuers.find((item) => item.id === issuerId)
  const base = { model, issuerId, date: todayBahia() }
  const typedScope = isMultiItem(source) ? '' : String(source?.proposalScope || '').trim()
  if (!tableModels.includes(model)) {
    const catalog = await readFiscalCatalog()
    const previous = lastFiscal(store, source)
    const total = Number(value) > 0 ? round2(value) : 0
    const quantityValue = Number(source?.quantity) > 0 ? Number(source.quantity) : 1
    return {
      ...base, quoteNumber: nextQuoteNumber(store, settings), customer: source?.company || '', customerDocument: formatDocument(source?.cnpj), requester: String(source?.requester || '').slice(0, requesterLimit), attention: String(source?.buyer || '').slice(0, 80), subject: proposalTitle(source).slice(0, 300),
      scope: typedScope ? typedScope.split('\n') : titleScope(source),
      items: [{ description: sentenceText(source?.service) || 'Serviço', quantity: quantityValue, unit: quantityUnitPdf(source?.quantityUnit), unitPrice: round2(total / quantityValue) }],
      ...(isMultiItem(source) ? severalItemsDraft(source, model, total) : {}),
      deliveryTerm: printedTerm(deadline), paymentDays: client?.paymentDays || null, validityDays: settings.validityDays, important: settings.important,
      fiscal: { cnae: asList(previous?.cnae).length ? asList(previous.cnae) : asList(suggestedActivity(source, catalog, issuer.cnpj)), nbs: asList(previous?.nbs), ncm: asList(previous?.ncm) },
      technician: issuerTechnician(issuer),
      // The items at full price and the discount of the option apart (2026-12-22), printed below the Preço global.
      ...(Number(discountValue) > 0 && Number(discountValue) < total ? { discountValue: round2(discountValue) } : {}),
    }
  }
  const table = settings.tables[model]
  const rowsOf = (item) => item.kind === 'labor' ? table.labor : table.materials
  // The line chosen in the offer when it belongs to this sheet; otherwise (older offers, other sheet) the name decides.
  const usage = systemUsage(offer).map((item) => ({ ...item, rowId: item.contractRow && rowsOf(item).some((row) => row.id === item.contractRow) ? item.contractRow : matchRow(item.name, rowsOf(item), settings.aliases[model]) }))
  const totalOf = (rowId) => round2(usage.filter((item) => item.rowId === rowId).reduce((total, item) => total + item.quantity, 0))
  // The hours of a line by situation (an etiqueta charged on Saturday goes to "Noturna semanal e sábados"); a situation the
  // line has no rate for stays normal. More than one situation opens the line divided (Dividir horas).
  const laborRow = (row) => {
    const parts = situations.map((situation) => ({ situation, quantity: round2(usage.filter((item) => item.kind === 'labor' && item.rowId === row.id && ((row[item.situation] == null ? 'normal' : item.situation || 'normal') === situation)).reduce((total, item) => total + item.quantity, 0)) })).filter((part) => part.quantity > 0)
    if (parts.length > 1) return { id: row.id, quantity: round2(parts.reduce((total, part) => total + part.quantity, 0)), situation: parts[0].situation, parts }
    return { id: row.id, quantity: parts[0]?.quantity || null, situation: parts[0]?.situation || 'normal' }
  }
  return {
    ...base, number: model === 'nestle' ? nextNestleNumber(store, settings) : source?.labelNumber || '', labelNumber: source?.labelNumber || '', componentName: sentenceText(source?.service), description: model !== 'nestle' && typedScope ? typedScope.slice(0, 600) : proposalTitle(source).slice(0, 600), quantity: source?.quantity || 1, quantityUnit: quantityUnitPdf(source?.quantityUnit),
    requester: String(source?.requester || '').slice(0, requesterLimit), responsible: '', equipment: '', component: '', contact: issuer.contact,
    labor: table.labor.map(laborRow),
    materials: table.materials.map((row) => ({ id: row.id, quantity: totalOf(row.id) || null })),
    ...(model === 'etiqueta' ? { freight: { place: table.freight.at(-1)?.name || '', charge: false } } : {}),
    observation: settings.observation, usage,
  }
}

// A document generated before 2026-12-11 came with the descrição of the offer: reopened, it comes with the title. Anything
// else typed there is kept.
export const savedTitle = (saved, source) => !printsDescription(source, saved) ? {} : Array.isArray(saved.scope) ? { scope: titleScope(source) } : { description: proposalTitle(source).slice(0, 600) }

// An offer with several items (server/offerItems.js): the Objeto names the items, the Escopo one per line (titleScope) and the
// model B one line of composition per item, with its part of the value (in the proportion of its cost); the model A keeps
// its single line, for the whole.
function severalItemsDraft(offer, model, total) {
  const list = offerItemList(offer)
  const shares = proposalItemShares(offer, { osValue: total })
  const subject = proposalTitle(offer).slice(0, 300)
  const items = model === 'model-b'
    ? list.map((item, index) => { const quantity = Number(item.quantity) > 0 ? Number(item.quantity) : 1; return { description: sentenceText(item.service) || `Item ${index + 1}`, quantity, unit: quantityUnitPdf(item.quantityUnit), unitPrice: round2(shares[index].osValue / quantity) } })
    : [{ description: `Serviços conforme escopo (${list.length} itens)`, quantity: 1, unit: 'Cj', unitPrice: round2(total) }]
  return { subject, items }
}

// ---------- Normalization of what the user confirmed in the form; prices always come from the saved price list.
export async function normalizeDocument(model, input, store, { labelOptional = false } = {}) {
  if (!documentModels.includes(model)) fail('Modelo de proposta inválido.')
  if (!input || typeof input !== 'object') fail('Preencha os dados do documento.')
  const settings = proposalSettings(store)
  const issuer = settings.issuers.find((item) => item.id === input.issuerId) || fail('Selecione a empresa emissora.')
  // `descriptionInternal`: what goes printed is the title or was typed in the form, never the descrição by itself (server/offerItems.js).
  const common = { model, issuerId: issuer.id, issuer, date: isoDate(input.date), descriptionInternal: true }
  if (tableModels.includes(model)) {
    const table = settings.tables[model]
    const pick = (rows, list, kind) => {
      const given = new Map((Array.isArray(list) ? list : []).map((row) => [row?.id, row]))
      for (const id of given.keys()) if (!rows.some((row) => row.id === id)) fail('A tabela de preços mudou. Abra o documento novamente.', 409)
      return rows.flatMap((row) => {
        const entry = given.get(row.id) || {}
        if (kind !== 'labor') return [{ ...row, quantity: quantity(entry.quantity, row.description) }]
        // A divided line (Dividir horas) is printed once per situation with hours, in the order of the sheet's columns; the
        // same situation typed twice is added up. Without hours it stays one line with the situation chosen.
        const parts = (Array.isArray(entry.parts) && entry.parts.length ? entry.parts.slice(0, 6) : [entry]).map((part) => ({ situation: situations.includes(part?.situation) ? part.situation : 'normal', quantity: quantity(part?.quantity, row.description) }))
        const filled = situations.map((situation) => ({ situation, quantity: Math.round(parts.filter((part) => part.situation === situation).reduce((total, part) => total + part.quantity, 0) * 100) / 100 })).filter((part) => part.quantity > 0)
        return (filled.length ? filled : [{ situation: parts[0].situation, quantity: 0 }]).map((part) => ({ ...row, ...part }))
      })
    }
    const document = {
      ...common,
      labor: pick(table.labor, input.labor, 'labor'), materials: pick(table.materials, input.materials, 'material'), laborRows: table.laborRows, materialRows: table.materialRows,
      description: text(input.description, 600, 'a descrição do serviço', { required: true }), quantity: quantity(input.quantity, 'quantidade da peça') || 1, quantityUnit: text(input.quantityUnit || 'Un', 10, 'a unidade'),
      requester: upperText(text(input.requester, requesterLimit, 'o solicitante')), contact: text(input.contact ?? issuer.contact, 80, 'o contato'), observation: text(input.observation ?? settings.observation, 200, 'a observação'),
    }
    if (model === 'nestle') document.number = text(input.number, 40, 'o número da solicitação', { required: true })
    else {
      Object.assign(document, { labelNumber: text(input.labelNumber, 40, 'o número da etiqueta', { required: !labelOptional }), componentName: text(input.componentName, 120, 'o nome do componente', { required: true }), equipment: text(input.equipment, 120, 'o equipamento'), component: text(input.component, 120, 'o componente'), responsible: text(input.responsible, 80, 'o responsável') })
      const place = text(input.freight?.place, 30, 'o local do frete')
      if (place && !table.freight.some((item) => item.name === place)) fail('Local de frete inválido.')
      document.freight = { places: table.freight, place, charge: Boolean(input.freight?.charge && place) }
    }
    const totals = tableTotals(document)
    if (!(totals.total > 0)) fail('Informe a quantidade de pelo menos um serviço ou material.')
    document.totals = totals
    document.total = totals.total
    return document
  }
  const catalog = await readFiscalCatalog()
  const fiscalEntry = (entry, kind, pattern, label) => {
    if (!entry?.code) return null
    const code = String(entry.code).trim()
    if (!pattern.test(code)) fail(`Código ${label} inválido: ${code}.`)
    const found = (catalog[kind] || []).find((row) => row.code === code)
    return { code, description: found?.description || text(entry.description, 300, `a descrição do ${label}`) }
  }
  // Each kind is a list without repeated codes; the order is kept (the first CNAE is the main one).
  const fiscalList = (value, kind, pattern, label) => {
    const entries = asList(value).map((entry) => fiscalEntry(entry, kind, pattern, label)).filter(Boolean).filter((entry, index, list) => list.findIndex((other) => other.code === entry.code) === index)
    if (entries.length > 10) fail(`Informe no máximo 10 códigos ${label}.`)
    return entries
  }
  const cnae = fiscalList(input.fiscal?.cnae, 'cnae', /^\d{4}-\d\/\d{2}$/, 'CNAE')
  if (!cnae.length) fail('Informe o CNAE (código de atividade) da proposta.')
  const activities = catalog.companies?.[issuer.cnpj.replace(/\D/g, '')]?.activities
  for (const entry of cnae) entry.registered = activities ? activities.some((row) => row.code === entry.code) : Object.hasOwn(knownActivities, entry.code)
  // Each NBS goes with its classificação tributária (server/taxClassification.js): the only one it accepts, or the one chosen.
  const chosenClass = new Map(asList(input.fiscal?.nbs).map((entry) => [String(entry.code).trim(), entry.classification]))
  const nbs = fiscalList(input.fiscal?.nbs, 'nbs', /^\d\.\d{4}\.\d{2}\.\d{2}$/, 'NBS').map((entry) => ({ ...entry, classification: taxClassificationOf({ code: entry.code, classification: chosenClass.get(entry.code) }) || fail(`Selecione a classificação tributária do NBS ${entry.code}.`) }))
  const ncm = fiscalList(input.fiscal?.ncm, 'ncm', /^\d{4}\.\d{2}\.\d{2}$/, 'NCM')
  if (!nbs.length && !ncm.length) fail('Informe o NBS (serviço) ou o NCM (produto) da proposta.')
  const scope = (Array.isArray(input.scope) ? input.scope : []).map((line) => text(line, 600, 'linha do escopo')).filter(Boolean)
  if (!scope.length) fail('Descreva o escopo da proposta.')
  if (scope.length > 40) fail('O escopo aceita no máximo 40 linhas.')
  const items = (Array.isArray(input.items) ? input.items : []).map((item, index) => ({
    description: text(item?.description, 300, `a descrição do item ${index + 1}`, { required: true }),
    quantity: (() => { const value = quantity(item?.quantity, `item ${index + 1}`); if (!value) fail(`Informe a quantidade do item ${index + 1}.`); return value })(),
    unit: { un: 'Un', unidade: 'Un', par: 'Par', pares: 'Par', kg: 'kg', m: 'm', metro: 'm', cj: 'Cj', conjunto: 'Cj' }[text(item?.unit, 20, `a unidade do item ${index + 1}`).toLowerCase()] || fail(`Escolha a unidade do item ${index + 1}: unidade, par, kg, metro ou conjunto.`), unitPrice: amount(item?.unitPrice, `valor unitário do item ${index + 1}`),
    ...(model === 'model-b' && text(item?.group, 60, `o grupo do item ${index + 1}`) ? { group: text(item.group, 60, 'o grupo') } : {}),
  }))
  if (!items.length) fail('Inclua pelo menos um item na composição.')
  if (model === 'model-a' && items.length > 1) fail('O modelo A tem uma única linha de composição. Use o modelo B para detalhar os itens.')
  if (items.length > 30) fail('A composição aceita no máximo 30 itens.')
  const document = {
    ...common, city: issuer.city, quoteNumber: text(input.quoteNumber, 20, 'o número da cotação', { required: true }), customer: text(input.customer, 160, 'o cliente', { required: true }), customerDocument: text(input.customerDocument, 20, 'o CNPJ do cliente'),
    requester: upperText(text(input.requester, requesterLimit, 'o solicitante')), attention: upperText(text(input.attention, 80, 'o comprador')), subject: text(input.subject, 300, 'o objeto da proposta', { required: true }),
    scope, items, deliveryTerm: text(input.deliveryTerm, 200, 'o prazo de entrega'), paymentDays: paymentDaysValue(input.paymentDays),
    validityDays: Math.min(365, Math.max(1, Number(input.validityDays) || settings.validityDays)), important: settings.important, fiscal: { cnae, nbs, ncm },
    technician: input.technician && typeof input.technician === 'object' ? { name: text(input.technician.name, 120, 'o técnico responsável'), registry: text(input.technician.registry, 60, 'o registro do técnico'), phone: text(input.technician.phone, 40, 'o contato do técnico') } : issuerTechnician(issuer),
  }
  // The gross profit chosen in the price of an etiqueta quote (server/labelQuotes.js), so the form reopens with it. Not printed.
  if (input.labelPricing && typeof input.labelPricing === 'object') {
    const margin = Number(input.labelPricing.margin)
    if (!Number.isFinite(margin) || margin < 0 || margin > 1000) fail('Informe o lucro bruto do orçamento entre 0 e 1000%.')
    document.labelPricing = { margin: Math.round(margin * 100) / 100 }
  }
  // Desconto e juros (2026-12-22), in R$ over the items at full price; zero is not printed. The client pays the Valor final.
  document.originalTotal = letterTotal(document)
  const discountValue = amount(input.discountValue, 'Desconto', { required: false }) || 0, interestValue = amount(input.interestValue, 'Juros', { required: false }) || 0
  // Each one is printed only when marked (2026-12-23); otherwise it goes inside the price of the items (printedLetter).
  if (discountValue) Object.assign(document, { discountValue, showDiscount: input.showDiscount === true })
  if (interestValue) Object.assign(document, { interestValue, showInterest: input.showInterest === true })
  if (!(document.originalTotal > 0)) fail('O valor total da proposta deve ser maior que zero.')
  if (discountValue >= document.originalTotal) fail('O desconto deve ser menor que o valor original da proposta.')
  document.total = letterAmounts(document).total
  return document
}

// A saved document is reopened on the current price list: rows removed since then are dropped, new ones start empty.
export function fromSaved(document, settings) {
  if (!tableModels.includes(document.model)) { const { payment, ...rest } = document; return { ...rest, paymentDays: document.paymentDays || legacyPaymentDays(payment), technician: document.technician || issuerTechnician(settings.issuers.find((item) => item.id === document.issuerId) || document.issuer) } }
  const table = settings.tables[document.model]
  const find = (list, id) => (list || []).find((row) => row.id === id)
  return {
    ...document,
    // A line printed once per situation (Dividir horas) reopens divided.
    labor: table.labor.map((row) => {
      const lines = (document.labor || []).filter((entry) => entry.id === row.id)
      if (lines.length > 1) return { id: row.id, quantity: round2(lines.reduce((total, entry) => total + (Number(entry.quantity) || 0), 0)) || null, situation: lines[0].situation || 'normal', parts: lines.map((entry) => ({ situation: entry.situation || 'normal', quantity: Number(entry.quantity) || null })) }
      return { id: row.id, quantity: lines[0]?.quantity || null, situation: lines[0]?.situation || 'normal' }
    }),
    materials: table.materials.map((row) => ({ id: row.id, quantity: find(document.materials, row.id)?.quantity || null })),
    ...(document.freight ? { freight: { place: document.freight.place, charge: document.freight.charge } } : {}),
  }
}

export function remember(store, model, document, assignments) {
  const saved = store.proposalSettings ||= {}
  if (document.quoteNumber && Number.isInteger(Number(document.quoteNumber))) saved.lastQuoteNumber = Math.max(Number(saved.lastQuoteNumber) || 13482, Number(document.quoteNumber))
  if (model === 'nestle' && /^\d{1,15}$/.test(String(document.number || '').trim())) saved.lastNestleNumber = Math.max(Number(saved.lastNestleNumber) || 2022951, Number(document.number))
  if (tableModels.includes(model) && Array.isArray(assignments)) {
    const settings = proposalSettings(store)
    const rows = [...settings.tables[model].labor, ...settings.tables[model].materials]
    saved.aliases ||= {}
    saved.aliases[model] ||= {}
    for (const { name, rowId } of assignments.slice(0, 200)) if (typeof name === 'string' && name.trim() && rows.some((row) => row.id === rowId)) saved.aliases[model][plain(name).trim()] = rowId
  }
}

// What was corrected in the proposal becomes the offer's own text (2026-11-30): the Objeto is its peça/serviço (in the
// sheets, the Nome do componente of the Etiqueta and the Descrição do serviço of the Nestlé, which prints only the title).
// Saved in capitals like every peça/serviço, so the screens, the OS and a proposal made again come corrected. Only a
// different text counts: letter case, spaces and blank lines are not a correction. An Objeto longer than the peça/serviço
// allows (160) stays only in the proposal. The descrição is internal (2026-12-11): the proposal never changes it.
// With a Título da oferta (2026-12-16) the Objeto (and the Descrição do serviço of the Nestlé) is the title: the correction goes
// to it. The Nome do componente of the Etiqueta is always the peça.
export function proposalTextCorrections(offer, document) {
  const title = { nestle: document.description, etiqueta: document.componentName }[document.model] ?? document.subject
  const field = hasOwnTitle(offer) && document.model !== 'etiqueta' ? 'title' : 'service'
  const text = upperText(title).replace(/\s+/g, ' ').trim()
  return text && text.length <= 160 && !sameWorkText(text, offer[field]) ? { [field]: text } : {}
}
// The Escopo typed in the form (the Descrição do serviço of the Etiqueta sheet) stays with the offer, so a proposal
// discarded by a change in the offer and made again comes with it. Left as the title, there is nothing to keep.
export function rememberScope(offer, document) {
  if (document.model === 'nestle') return
  const typed = documentScope(document).trim()
  if (typed && !sameWorkText(typed, titleScope(offer).join('\n'))) offer.proposalScope = typed
  else delete offer.proposalScope
}

// The registered client of an offer, by its CNPJ/CPF (as the proposal e-mail finds it).
export async function clientOfOffer(accounts, offer) {
  const digits = documentDigits(offer?.cnpj)
  if (!accounts || !digits) return null
  return (await accounts.clients()).find((client) => documentDigits(client.document) === digits) || null
}
// What the letter form says about the term: the client's name and the term it has (null when the client is not registered).
export const paymentClientView = (client) => (client ? { name: client.name, paymentDays: client.paymentDays || null } : null)
// The term typed in a proposal goes to a client that has none yet, as the e-mail typed for a client without one: the next
// proposal comes filled. A term already registered is kept (it is changed in Cadastros › Clientes). Never fails the PDF.
export async function rememberClientPaymentDays({ accounts, offer, document, actor }) {
  if (!document?.paymentDays || !accounts) return null
  try {
    const client = await clientOfOffer(accounts, offer)
    if (!client || client.paymentDays) return null
    await accounts.save('clients', client.id, { ...client, paymentDays: document.paymentDays }, { actor, note: `Prazo de pagamento informado na proposta ${document.quoteNumber || offer.code}` })
    return { name: client.name, paymentDays: document.paymentDays }
  } catch (error) {
    console.error('Falha ao salvar o prazo de pagamento no cadastro do cliente:', error.message)
    return null
  }
}

// The discount of the option card goes to the document reopened (it is edited in both places). A document saved before
// 2026-12-22 has the discount already inside the prices of its items: it is not taken off again.
function reopenedDiscount(saved, query) {
  if (tableModels.includes(saved.model) || query === undefined) return {}
  if (saved.originalTotal == null) return { discountValue: 0 }
  const value = round2(Number(query) || 0)
  return { discountValue: value > 0 && value < letterTotal(saved) ? value : 0 }
}

// The valid quote was made with another quantity, other materials or hours (an old quote chosen again, server/quoteChoice.js):
// made again, the form comes with what the system has in everything that makes or names the service. What was typed besides it
// (validity, technician, CNAE, observation...) is kept.
const systemPart = ({ customer, customerDocument, requester, attention, subject, scope, items, deliveryTerm, componentName, labelNumber, description, quantity, quantityUnit, labor, materials, model }) => ['nestle', 'etiqueta'].includes(model)
  ? { componentName, labelNumber, description, quantity, quantityUnit, requester, labor, materials }
  : { customer, customerDocument, requester, attention, subject, scope, items, deliveryTerm }

export default function createProposalDocumentsRouter(requireAdmin, accounts = null) {
  const router = express.Router()
  router.use((request, _response, next) => { const actor = adminIdentity(request); if (actor) { request.adminId = actor.id; request.adminName = actor.name } next() })
  const handle = (task) => async (request, response, next) => { try { await task(request, response) } catch (error) { if (error.status) return response.status(error.status).json({ message: error.message }); next(error) } }

  router.get('/proposal-settings', requireAdmin, handle(async (_request, response) => {
    const store = await readStore()
    const settings = proposalSettings(store)
    response.set('Cache-Control', 'no-store').json({ settings, nextQuoteNumber: nextQuoteNumber(store, settings) })
  }))
  router.put('/proposal-settings', requireAdmin, handle(async (request, response) => {
    const settings = await mutateStore((store) => {
      const next = validateSettings(request.body || {}, proposalSettings(store))
      const { aliases, defaultIssuer, ...editable } = next
      store.proposalSettings = { ...store.proposalSettings, ...editable }
      // The service lines of the Nestlé and Etiqueta sheets are stages (server/stageCatalog.js): they follow the table.
      syncContractStages(store)
      return proposalSettings(store)
    })
    await refreshStageCatalog()
    response.json({ settings })
  }))

  // Histórico das cotações (server/quoteHistory.js): every quote of the offer and the PDF of the ones replaced.
  router.get('/offers/:id/quotes', requireAdmin, handle(async (request, response) => {
    const store = await readStore()
    const offer = store.offers.find((item) => item.id === request.params.id) || fail('Oferta não encontrada.', 404)
    response.set('Cache-Control', 'no-store').json(quoteChoices(store, offer))
  }))
  router.get('/offers/:id/quotes/:quoteId/pdf', requireAdmin, handle(async (request, response) => {
    const offer = (await readStore()).offers.find((item) => item.id === request.params.id)
    const quote = offer?.quoteHistory?.find((item) => item.id === request.params.quoteId && item.document) || fail('Cotação não encontrada.', 404)
    response.type('pdf').attachment(quoteFileName(quote.document, offer)).send(await renderProposalDocument(quote.document))
  }))

  router.get('/offers/:id/proposal-draft', requireAdmin, handle(async (request, response) => {
    const store = await readStore()
    const offer = store.offers.find((item) => item.id === request.params.id) || fail('Oferta não encontrada.', 404)
    const model = String(request.query.model || '')
    const client = await clientOfOffer(accounts, offer)
    // "Recomeçar com dados do sistema" starts again from the title, without the Escopo typed before.
    const fresh = await buildDraft({ model, store, offer: request.query.fresh ? { ...offer, proposalScope: '' } : offer, value: request.query.value, deadline: request.query.deadline, client, discountValue: Number(request.query.discount) || 0 })
    // Reopening the saved document keeps what was typed, but a new PDF takes the next quote number and today's date
    // (2026-12-04: a proposal made again days later still printed the date of the first one), and what was corrected only in
    // the system comes corrected (server/systemOnlyChange.js).
    // `number`: "keep" or "new", chosen when another quote is made with the data of the system; without it, as always.
    const usedNumbers = model === 'nestle' ? usedNestleNumbers(store, offer.id) : null, nextNumber = fresh.number
    const unsent = usedNumbers && unsentNestleNumber(offer), own = request.query.number === 'keep' ? ownQuoteNumber(offer, model) : null
    const kept = own || (request.query.number !== 'new' && unsent && !usedNumbers[unsent] ? unsent : null)
    if (kept) Object.assign(fresh, model === 'nestle' ? { number: kept } : { quoteNumber: kept })
    const reopened = offer.proposal?.document?.model === model && !request.query.fresh
    const saved = reopened && withSystemOnly({ ...fromSaved(offer.proposal.document, proposalSettings(store)), ...savedTitle(offer.proposal.document, offer) }, offer, fresh)
    // Another term chosen in the option since that document: the form comes with it.
    const anotherTerm = reopened && saved.deliveryTerm !== undefined && request.query.deadline && String(request.query.deadline) !== String(offer.proposal.deadline || '')
    const draft = reopened ? { ...saved, ...(anotherTerm ? { deliveryTerm: fresh.deliveryTerm } : {}), ...(changesPrice(quoteDifferences(offer)) ? systemPart(fresh) : {}), date: fresh.date, ...(fresh.quoteNumber ? { quoteNumber: fresh.quoteNumber } : {}), ...(model === 'nestle' ? { number: fresh.number } : {}), ...reopenedDiscount(saved, request.query.discount), usage: fresh.usage } : fresh
    response.set('Cache-Control', 'no-store').json({ draft, settings: proposalSettings(store), paymentClient: paymentClientView(client), ...(own ? { ownNumber: own } : {}), ...(usedNumbers ? { usedNumbers, ...(kept && !own && kept !== nextNumber ? { keptNumber: kept, nextNumber } : {}) } : {}) })
  }))

  router.post('/offers/:id/proposal-document', requireAdmin, handle(async (request, response) => {
    const { model, document: input, option = {}, assignments, repeatNumber, keepNumber } = request.body || {}
    const before = await readStore()
    const offer = before.offers.find((item) => item.id === request.params.id)
    if (!offer || offerLocked(offer) || offer.status === 'rejected') fail('Oferta não encontrada, já aceita ou recusada.', 404)
    if (offer.status === 'creating') fail(stillCreating, 409)
    if (hasPendingQuantity(offer)) fail(quantityRequired, 409)
    if (!isTerm(offer.deadline)) fail(deadlineRequired)
    // Every item planned (one item: the offer itself, as before).
    for (const [index, entry] of offerItemList(offer).entries()) {
      const view = itemView(offer, entry.id)
      const label = isMultiItem(offer) ? `Item ${index + 1} (${entry.service}): ` : ''
      const itemStages = view.resources?.stages ?? (entry.id === MAIN_ITEM ? offer.proposal?.stages : null) ?? []
      if (!itemStages.length) fail(`${label}Defina as etapas nos detalhes da oferta antes de gerar a proposta.`)
      const problem = stagePlanProblem(itemStages, view.resources)
      if (problem) fail(`${label}${problem} ${stagePlanPlace}`)
      const choice = serviceChoicesProblem(view.resources)
      if (choice) fail(`${label}${choice} ${serviceChoicesPlace}`)
    }
    const stages = quoteStages(offer)
    const document = await normalizeDocument(model, input, before)
    await renderProposalDocument(document)
    const updated = await changeOffer(request, (store) => {
      const item = store.offers.find((entry) => entry.id === request.params.id)
      if (!item || offerLocked(item) || item.status === 'rejected') fail('Oferta não encontrada, já aceita ou recusada.', 404)
      if (item.status === 'creating') fail(stillCreating, 409)
      if (!isTerm(item.deadline)) fail(deadlineRequired)
      if (keepNumber !== true || numberOf(document) !== ownQuoteNumber(item, model)) {
        claimQuoteNumber(store, document)
        claimNestleNumber(store, document, item.id, repeatNumber)
      }
      // An option with no term takes the one of the offer: it is the one of the OS. Days typed in the document itself ("15 dias
      // após o pedido de compra") are what the client receives, so they are the ones that count on the acceptance.
      const chosen = option && typeof option === 'object' ? option : {}, typed = termDays(item.deadline) === null ? null : writtenDays(document.deliveryTerm)
      const agreed = typed !== null ? { ...chosen, deadline: termOf(typed) } : chosen.deadline == null || String(chosen.deadline).trim() === '' ? { ...chosen, deadline: item.deadline } : chosen
      replaceProposal(item, withItemShares(item, documentProposal({ item, option: agreed, document, model, stages, generatedBy: request.adminName || null })), request.adminName)
      item.status = 'proposed'
      // Generated together with the proposal, the correction does not discard it (as a change in Informações would). With
      // several items the Objeto and the Escopo name all of them: they are not the text of the first item.
      // With a Título da oferta, the Objeto is the title also with several items.
      if (!isMultiItem(item) || (hasOwnTitle(item) && document.model !== 'etiqueta')) Object.assign(item, proposalTextCorrections(item, document))
      if (!isMultiItem(item)) rememberScope(item, document)
      // What the system has now, for this quote to be compared and chosen again later (server/quoteData.js).
      item.proposal.basis = quoteBasis(item)
      remember(store, model, document, assignments)
      return item
    })
    const paymentRegistered = await rememberClientPaymentDays({ accounts, offer: updated, document, actor: actorOf(request) })
    response.json({ item: updated, paymentRegistered })
  }))

  return router
}

