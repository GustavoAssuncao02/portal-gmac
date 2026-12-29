import { randomUUID } from 'node:crypto'
import { serviceChoices, serviceDetails, stageLabel } from './serviceStages.js'
import { serviceLocationLabel } from './serviceLocation.js'
import { quantityLabel, quantityUnitOf } from './quantityUnits.js'
import { termLabel } from './executionTerm.js'
import { upperText } from './workText.js'
import { requestDay } from './retroactiveEntry.js'
import { MAIN_ITEM, attachmentItemId, isMultiItem, itemOrderCodes, offerItemList, offerLocked } from './offerItems.js'
import { amountWithPercent, quoteTotalOf } from './proposalMath.js'
import { quotesOf } from './quoteHistory.js'
import { materialText, minutesText } from './quoteData.js'
import { inAnalysis } from './offerAnalysis.js'
import { offerEditors } from './recordAuthors.js'
import { purchaseOrderLabel } from './purchaseOrderNumbers.js'

// Histórico da oferta (2026-12-12, "Ver oferta"): what happened to an offer until it became an OS: created, filled in,
// changed, quoted, sent by e-mail, accepted, refused. Every route that changes an offer goes through changeOffer
// (server/offers.js), which compares the offer before and after the change and records the difference here, so no route needs
// to describe what it did. After the acceptance the production is in the history of the OS; only the quotes, the
// e-mails (an etiqueta is quoted at the end) and the files of the offer, which "Ver oferta" lists and adds, are still recorded.
// An offer from before this history (no `history`) shows what its own fields still tell (oldEvents) and is marked as partial.

// The details save by themselves at each change: what the same person does in sequence is one line of the history.
const SEQUENCE_MS = 10 * 60 * 1000
const TEXT_MAX = 300

const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')
const percent = (value) => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
const day = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value).split('-').reverse().join('/') : String(value || '')
const moment = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const excerpt = (value) => { const text = String(value ?? '').trim(); return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1).trimEnd()}…` : text }
const modelNames = { 'model-a': 'Modelo A', 'model-b': 'Modelo B', nestle: 'Nestlé FS-3055', etiqueta: 'Etiqueta' }

const quantityOf = (item) => item.quantityPending ? 'A definir' : quantityLabel(item.quantity, item.quantityUnit)
const quoteNumber = (document) => String((document?.model === 'nestle' ? document.number : document?.model === 'etiqueta' ? document.labelNumber : document?.quoteNumber) ?? '').trim()

// What the history compares, in a short and regular form: defaults filled in, so a field saved for the first time with its
// default value is not a change. It is also what stays in the last event (`base`) while the same person goes on changing.
function picture(offer) {
  const quote = offer.proposal
  return {
    // The Descrição da oferta, with the separate details an older offer still has; each item has its own below.
    description: [offer.description, offer.resources?.serviceDescription].filter(Boolean).join('\n'),
    title: offer.title || '', company: offer.company || '', cnpj: offer.cnpj || '', requester: offer.requester || '', buyer: offer.buyer || '', labelNumber: String(offer.labelNumber ?? ''),
    requestedAt: requestDay(offer.requestedAt), deadline: String(offer.deadline || ''), proposalDeadline: offer.proposalDeadline || '', notes: offer.notes || '', purchaseOrderNumber: offer.purchaseOrderNumber || '',
    items: offerItemList(offer).map((item) => {
      const resources = item.resources || {}, details = serviceDetails(resources), choices = serviceChoices(resources)
      return {
        id: item.id, service: item.service || '', description: item.description || '', quantity: quantityOf(item),
        materials: (resources.materials || []).map((row) => ({ id: row.id, text: materialText(row) })),
        labor: (resources.laborEntries || []).filter((row) => !row.stageCode).map((row) => ({ id: row.id, text: `${upperText(row.resource || row.type)} · ${Number(row.hours || 0).toLocaleString('pt-BR')} h` })),
        stages: resources.stages || [],
        times: Object.fromEntries((resources.stages || []).map((code) => [code, Number(resources.stageTimes?.[code]) || 0])),
        machines: Object.fromEntries((resources.stages || []).map((code) => [code, resources.stageResources?.[code]?.name || ''])),
        details: {
          'Forma de lançamento': resources.entryMode === 'piece' ? 'Por peça' : 'Total do pedido', Tipo: { service: 'Serviço', product: 'Produto' }[choices.kind] || '',
          'Fabricado a partir de': { sample: 'Amostra', drawing: 'Desenho' }[details.manufacturedFrom] || '', 'Têmpera': details.tempering == null ? '' : details.tempering ? 'Sim' : 'Não',
          'Tipo de proposta': { normal: 'Normal', emergency: 'Emergencial' }[choices.urgency] || '', 'Tipo de serviço': choices.serviceLocation ? serviceLocationLabel(choices.serviceLocation) : '',
          Processo: details.strictProcess ? 'Sequência obrigatória' : 'Etapas livres', 'Cor/Tipo': details.paintColor,
        },
      }
    }),
    attachments: (offer.attachments || []).map((file) => ({ id: file.id, name: file.name, itemId: attachmentItemId(offer, file) })),
    options: offer.proposalDraft?.options ? { selectedKey: offer.proposalDraft.selectedKey, options: offer.proposalDraft.options.map(({ key, margin, discount, discountValue, deadline }) => ({ key, margin: Number(margin) || 0, discount: Number(discount) || 0, ...(discountValue != null ? { discountValue: Number(discountValue) || 0 } : {}), deadline: deadline || '' })) } : null,
    quote: quote ? { number: quoteNumber(quote.document), generatedAt: quote.generatedAt || null, keptAt: quote.systemOnly?.map((entry) => entry.at).sort().at(-1) || null, takenAt: quote.dataTakenAt || null } : null,
  }
}

const offerFields = { title: 'Título da oferta', company: 'Cliente', cnpj: 'CNPJ/CPF', requester: 'Solicitante', buyer: 'Comprador', labelNumber: 'Número da etiqueta', requestedAt: 'Data da solicitação', deadline: 'Prazo de execução', proposalDeadline: 'Prazo para enviar a proposta', notes: 'Observação', purchaseOrderNumber: 'Nº do pedido de compra' }
const namedFields = ['title', 'company', 'requester', 'buyer', 'notes']
const dayFields = ['requestedAt', 'deadline', 'proposalDeadline']
const fieldText = (key, value) => dayFields.includes(key) ? day(value) : excerpt(namedFields.includes(key) ? upperText(value) : value)

// Rows added, removed and changed, found by their id.
function rowLines(label, before, after, area) {
  const lines = []
  for (const row of after) {
    const old = before.find((item) => item.id === row.id)
    if (!old) lines.push({ area, label: `${label[0]} ${label[1]}`, to: row.text })
    else if (old.text !== row.text) lines.push({ area, label: `${label[0]} ${label[3]}`, from: old.text, to: row.text })
  }
  for (const row of before) if (!after.some((item) => item.id === row.id)) lines.push({ area, label: `${label[0]} ${label[2]}`, from: row.text })
  return lines
}

function stageLines(before, after) {
  const lines = [], name = (code) => upperText(stageLabel(code))
  const plan = (item, code) => [name(code), minutesText(item.times[code]), upperText(item.machines[code])].filter(Boolean).join(' · ')
  const kept = after.stages.filter((code) => before.stages.includes(code))
  const push = (line) => lines.push({ area: 'stages', ...line })
  for (const code of after.stages) if (!before.stages.includes(code)) push({ label: 'Etapa incluída', to: plan(after, code) })
  for (const code of before.stages) if (!after.stages.includes(code)) push({ label: 'Etapa removida', from: name(code) })
  const order = (codes) => codes.map(name).join(' > ')
  if (kept.join() !== before.stages.filter((code) => kept.includes(code)).join()) push({ label: 'Ordem das etapas', from: order(before.stages), to: order(after.stages) })
  for (const code of kept) {
    if (before.times[code] !== after.times[code]) push({ label: `Tempo de ${name(code)}`, from: minutesText(before.times[code]) || 'sem tempo', to: minutesText(after.times[code]) || 'sem tempo' })
    if (before.machines[code] !== after.machines[code]) push({ label: `Máquina ou serviço de ${name(code)}`, from: upperText(before.machines[code]) || 'nenhum', to: upperText(after.machines[code]) || 'nenhum' })
  }
  return lines
}

// The files added, taken out and moved between the items (2026-12-29). `pairs`: the item each one of now comes from, so a file
// that follows the second item to the first place was not moved.
function fileLines(before, after, pairs, several) {
  const named = (items, id) => { const index = items.findIndex((item) => item.id === id); return index < 0 ? '' : `Item ${index + 1} (${upperText(items[index].service)})` }
  const came = (id) => id ? pairs.find((pair) => pair.after.id === id)?.before?.id ?? id : null
  const line = (label, items, file, rest) => { const item = several && named(items, file.itemId); return { area: 'attachments', label, ...rest, ...(item ? { item } : {}) } }
  const lines = []
  for (const file of after.attachments) {
    const old = before.attachments.find((item) => item.id === file.id)
    if (!old) lines.push(line('Anexo incluído', after.items, file, { to: file.name }))
    else if (several && (old.itemId || null) !== came(file.itemId)) lines.push({ area: 'attachments', label: `Anexo ${file.name}`, from: named(before.items, old.itemId) || 'Todos os itens', to: named(after.items, file.itemId) || 'Todos os itens' })
  }
  for (const file of before.attachments) if (!after.attachments.some((item) => item.id === file.id)) lines.push(line('Anexo removido', before.items, file, { from: file.name }))
  return lines
}

function itemLines(before, after) {
  const lines = []
  if (before.service !== after.service) lines.push({ area: 'info', label: 'Peça/serviço', from: upperText(before.service), to: upperText(after.service) })
  if (before.quantity !== after.quantity) lines.push({ area: 'info', label: 'Quantidade', from: before.quantity, to: after.quantity })
  if (upperText(before.description).trim() !== upperText(after.description).trim()) lines.push({ area: 'info', label: 'Descrição do item', from: excerpt(upperText(before.description)) || 'vazio', to: excerpt(upperText(after.description)) || 'vazio' })
  lines.push(...rowLines(['Material', 'incluído', 'removido', 'alterado'], before.materials, after.materials, 'materials'), ...stageLines(before, after), ...rowLines(['Mão de obra', 'incluída', 'removida', 'alterada'], before.labor, after.labor, 'stages'))
  for (const key of Object.keys(after.details)) if (before.details[key] !== after.details[key]) lines.push({ area: 'service', label: key, from: upperText(before.details[key]) || 'não informado', to: upperText(after.details[key]) || 'não informado' })
  return lines
}

// Removing the first item puts the second one in its place (DELETE /offers/:id/items/main): the one that left is the first.
function pairItems(before, after) {
  const oldMain = before.find((item) => item.id === MAIN_ITEM), nextMain = after.find((item) => item.id === MAIN_ITEM)
  const promoted = before.length === after.length + 1 && oldMain && nextMain ? before.find((item) => item.id !== MAIN_ITEM && !after.some((entry) => entry.id === item.id) && item.service === nextMain.service && oldMain.service !== nextMain.service) : null
  const sourceOf = (item) => item.id === MAIN_ITEM && promoted ? promoted : before.find((entry) => entry.id === item.id) || null
  return { pairs: after.map((item) => ({ after: item, before: sourceOf(item) })), removed: before.filter((item) => !after.some((entry) => sourceOf(entry) === item)) }
}

// Until 1.0.46 the picture kept the descrição of the offer in its first item: the last event of an offer may still have it so.
const readPicture = (picture) => picture.description !== undefined ? picture : { ...picture, description: picture.items.find((item) => item.id === MAIN_ITEM)?.description || '', items: picture.items.map((item) => item.id === MAIN_ITEM ? { ...item, description: '' } : item) }

// The lines of a change between two pictures: { area, label, from, to }.
export function pictureChanges(older, newer) {
  const lines = [], before = readPicture(older), after = readPicture(newer)
  if (upperText(before.description).trim() !== upperText(after.description).trim()) lines.push({ area: 'info', label: 'Descrição da oferta', from: excerpt(upperText(before.description)) || 'vazio', to: excerpt(upperText(after.description)) || 'vazio' })
  for (const [key, label] of Object.entries(offerFields)) if (before[key] !== after[key] && fieldText(key, before[key]) !== fieldText(key, after[key])) lines.push({ area: 'info', label: key === 'deadline' ? termLabel(after[key] || before[key]) : label, from: fieldText(key, before[key]) || 'vazio', to: fieldText(key, after[key]) || 'vazio' })
  const { pairs, removed } = pairItems(before.items, after.items)
  const several = before.items.length > 1 || after.items.length > 1
  for (const [index, pair] of pairs.entries()) {
    if (!pair.before) { lines.push({ area: 'items', label: 'Item incluído', to: `${upperText(pair.after.service)} · ${pair.after.quantity}` }); continue }
    lines.push(...itemLines(pair.before, pair.after).map((line) => several ? { ...line, item: `Item ${index + 1} (${upperText(pair.after.service)})` } : line))
  }
  for (const item of removed) lines.push({ area: 'items', label: 'Item removido', from: `${upperText(item.service)} · ${item.quantity}` })
  lines.push(...fileLines(before, after, pairs, several))
  if (after.options && JSON.stringify(before.options) !== JSON.stringify(after.options)) {
    // The discount in R$ (2026-12-22) with its %; an option saved before has only the %.
    const discountText = (option) => option?.discountValue != null ? amountWithPercent(option.discountValue, option.discount) : percent(option?.discount)
    const chosen = (value) => { const option = value.options.find((item) => item.key === value.selectedKey); return `${value.selectedKey} · lucro bruto ${percent(option?.margin)}${option?.discountValue || option?.discount ? ` · desconto ${discountText(option)}` : ''}` }
    if (!before.options) lines.push({ area: 'options', label: 'Opção escolhida', to: chosen(after.options) })
    else {
      if (before.options.selectedKey !== after.options.selectedKey) lines.push({ area: 'options', label: 'Opção escolhida', from: chosen(before.options), to: chosen(after.options) })
      for (const option of after.options.options) {
        const old = before.options.options.find((item) => item.key === option.key) || option
        if (old.margin !== option.margin) lines.push({ area: 'options', label: `Opção ${option.key} · lucro bruto`, from: percent(old.margin), to: percent(option.margin) })
        if ((old.discountValue ?? old.discount) !== (option.discountValue ?? option.discount) && discountText(old) !== discountText(option)) lines.push({ area: 'options', label: `Opção ${option.key} · desconto`, from: discountText(old), to: discountText(option) })
        // An option without its deadline takes the requested one by itself, and one with the requested date follows it: only a
        // date changed by hand is a change.
        const followed = old.deadline === before.deadline && option.deadline === after.deadline
        if (old.deadline && old.deadline !== option.deadline && !followed) lines.push({ area: 'options', label: `Opção ${option.key} · prazo`, from: day(old.deadline), to: day(option.deadline) || 'vazio' })
      }
    }
  }
  if (lines.length && before.quote && !after.quote) lines.push({ area: 'quote', label: 'Cotação descartada', to: `${before.quote.number ? `Nº ${before.quote.number}` : 'A proposta gerada'}, que deixou de valer com esta mudança` })
  // "Mudar só no sistema" (server/systemOnlyChange.js): the same quote, still valid.
  if (lines.length && after.quote?.keptAt && after.quote.generatedAt === before.quote?.generatedAt && after.quote.keptAt !== (before.quote.keptAt || null)) lines.push({ area: 'quote', label: 'Cotação mantida', to: `${after.quote.number ? `Nº ${after.quote.number}` : 'A proposta gerada'} continua valendo: a mudança foi feita só no sistema` })
  // "Usar os dados da cotação no sistema" (server/quoteChoice.js).
  if (lines.length && after.quote?.takenAt && after.quote.takenAt !== (before.quote?.takenAt || null)) lines.push({ area: 'quote', label: 'Dados da cotação', to: `O sistema ficou com os dados da ${after.quote.number ? `cotação nº ${after.quote.number}` : 'proposta gerada'}` })
  return lines
}

const areaTitles = { info: ['Dados da oferta alterados', 'dados da oferta'], materials: ['Materiais alterados', 'materiais'], stages: ['Etapas alteradas', 'etapas'], service: ['Características do serviço alteradas', 'características do serviço'], items: ['Itens da oferta alterados', 'itens'], attachments: ['Anexos alterados', 'anexos'], options: ['Proposta salva', 'opções da proposta'] }
function editTitle(lines) {
  const areas = Object.keys(areaTitles).filter((area) => lines.some((line) => line.area === area))
  const only = (label) => lines.every((line) => line.area === 'quote' || line.label === label)
  if (only('Material incluído')) return lines.filter((line) => line.area === 'materials').length > 1 ? 'Materiais incluídos' : 'Material incluído'
  if (only('Material removido')) return lines.filter((line) => line.area === 'materials').length > 1 ? 'Materiais removidos' : 'Material removido'
  if (only('Anexo incluído')) return lines.filter((line) => line.area === 'attachments').length > 1 ? 'Anexos incluídos' : 'Anexo incluído'
  if (only('Anexo removido')) return lines.filter((line) => line.area === 'attachments').length > 1 ? 'Anexos removidos' : 'Anexo removido'
  if (areas.length === 1) return areaTitles[areas[0]][0]
  const names = areas.map((area) => areaTitles[area][1])
  return `Oferta alterada: ${names.slice(0, -1).join(', ')} e ${names.at(-1)}`
}

const event = (type, at, name, title, rest = {}) => ({ id: randomUUID(), type, at, byName: name || null, title, ...rest })
const codesText = (codes) => codes.length > 1 ? `${codes.slice(0, -1).join(', ')} e ${codes.at(-1)}` : codes[0] || ''

const quoteEvent = (proposal, at, name, previous) => {
  const number = quoteNumber(proposal.document)
  return event('quote', at, name, number ? `Cotação nº ${number} gerada` : 'Proposta gerada', {
    lines: [...(proposal.document ? [{ label: 'Modelo', to: modelNames[proposal.document.model] || proposal.document.model }] : []), ...(proposal.key && proposal.document?.model !== 'etiqueta' ? [{ label: 'Opção', to: proposal.key }] : []), { label: 'Valor', to: money(quoteTotalOf(proposal)) }, ...(previous ? [{ label: 'No lugar da cotação', to: previous === number ? 'Anterior, com o mesmo número' : `Nº ${previous}` }] : [])],
    quoteAt: proposal.generatedAt || at,
  })
}
// Another quote of the offer became the main one (server/quoteChoice.js).
const dataChoices = { same: 'Iguais aos da cotação', quote: 'Trocados pelos da cotação', part: 'Título e pessoas trocados pelos da cotação; o resto continua como está na OS', system: 'Mantidos, diferentes dos da cotação' }
const chosenEvent = (proposal, at, name, previous) => event('quote-chosen', at, name, previous ? 'Cotação principal trocada' : 'Cotação anterior voltou a valer', {
  lines: [{ label: 'Cotação principal', from: previous ? `${quoteNumber(previous.document) ? `Nº ${quoteNumber(previous.document)}` : 'Sem número'} · ${money(quoteTotalOf(previous))}` : 'nenhuma', to: `${quoteNumber(proposal.document) ? `Nº ${quoteNumber(proposal.document)}` : 'Sem número'} · ${money(quoteTotalOf(proposal))}` }, { label: 'Dados do sistema', to: dataChoices[proposal.dataChoice] || dataChoices.same }],
  quoteAt: proposal.generatedAt || at,
})
const emailEvent = (email) => event('email', email.sentAt, email.sentByName, 'Proposta enviada por e-mail', {
  lines: [{ label: 'Para', to: (email.to || []).join(', ') }, ...(email.cc?.length ? [{ label: 'Cópia', to: email.cc.join(', ') }] : []), { label: 'Assunto', to: excerpt(email.subject) }, ...(email.attachments?.length ? [{ label: 'Anexos', to: email.attachments.map((file) => file.name).join(', ') }] : [])],
})
const declineEvent = (decline) => event('declined', decline.at, decline.byName, 'Cliente recusou a proposta', {
  lines: [...(decline.key ? [{ label: 'Opção', to: decline.key }] : []), ...(decline.reason ? [{ label: 'Motivo', to: decline.reason }] : []), ...(decline.note ? [{ label: 'Justificativa', to: excerpt(decline.note) }] : [])],
})
const rejectEvent = (at, name, justification) => event('rejected', at, name, 'Oferta recusada', { lines: [{ label: 'Justificativa', to: excerpt(justification) || 'Sem justificativa' }] })
const acceptEvent = (orders, at, name) => event('accepted', at, name, 'Oferta aceita', {
  orderCodes: orders.map((order) => order.code),
  lines: [{ label: orders.length > 1 ? 'OS geradas' : 'OS gerada', to: codesText(orders.map((order) => order.code)) }, ...(orders[0]?.purchaseOrderNumber ? [{ label: purchaseOrderLabel(orders[0].purchaseOrderNumber), to: orders[0].purchaseOrderNumber }] : []), ...(orders[0]?.entryInvoiceNumber ? [{ label: 'Nota de entrada', to: orders[0].entryInvoiceNumber }] : [])],
})
const undoAcceptEvent = (rows) => event('unaccepted', rows[0].undoneAt, rows[0].undoneByName, 'Aceite desfeito', { lines: [{ label: rows.length > 1 ? 'OS canceladas' : 'OS cancelada', to: codesText(rows.map((row) => row.orderCode)) }] })

// What changed of state between the offer before and after: the steps with a name of their own.
function steps(store, before, after, at, name) {
  const events = []
  if (before.status === 'creating' && after.status !== 'creating' && after.creationFinishedAt && after.creationFinishedAt !== before.creationFinishedAt) events.push(event('finished', at, name, 'Cadastro da oferta concluído', { lines: before.analysis ? [] : [{ label: 'Situação', from: 'Criando oferta', to: 'Em aberto' }] }))
  if (before.status === 'creating' && after.status === 'creating' && after.editingBy && String(after.editingBy.id ?? '') !== String(before.editingBy?.id ?? '')) events.push(event('taken', at, name, 'Oferta assumida', { lines: before.editingBy?.name ? [{ label: 'Antes com', to: upperText(before.editingBy.name) }] : [] }))
  // "Colocar em análise" (server/offerAnalysis.js). Ended by the proposal or by the OS, the event is the one of that step.
  const note = (offer) => offer.analysis?.note || ''
  if (!before.analysis && after.analysis) events.push(event('analysis', at, name, 'Oferta colocada em análise', { lines: note(after) ? [{ label: 'Observação', to: excerpt(note(after)) }] : [] }))
  else if (inAnalysis(after) && note(before) !== note(after)) events.push(event('analysis-note', at, name, 'Observação da análise alterada', { lines: [{ label: 'Observação', from: excerpt(note(before)) || 'vazio', to: excerpt(note(after)) || 'vazio' }] }))
  else if (inAnalysis(before) && !after.analysis && before.status === after.status && !after.proposalDraft) events.push(event('analysis-ended', at, name, 'Oferta de volta para em aberto', { lines: [{ label: 'Em análise desde', to: `${moment(before.analysis.at)}, por ${upperText(before.analysis.byName)}` }] }))
  if (after.proposal?.chosenAt && after.proposal.chosenAt !== before.proposal?.chosenAt) events.push(chosenEvent(after.proposal, at, name, before.proposal))
  else if (after.proposal && after.proposal.generatedAt !== before.proposal?.generatedAt) events.push(quoteEvent(after.proposal, at, name, quoteNumber(before.proposal?.document)))
  if (before.proposal && !after.proposal && offerLocked(before)) events.push(event('quote-discarded', at, name, 'Orçamento da etiqueta descartado', { lines: [{ label: 'Por quê', to: 'O material ou as horas a cobrar foram alterados em Não faturado' }] }))
  const sent = (after.proposalEmails || []).filter((email) => !(before.proposalEmails || []).some((item) => item.id === email.id))
  events.push(...sent.map(emailEvent))
  if (before.status === 'rejected' && after.status !== 'rejected') events.push(event('unrejected', at, name, before.proposalDecline ? 'Recusa do cliente desfeita' : 'Recusa desfeita'))
  else if (before.status !== 'rejected' && after.status === 'rejected') events.push(after.proposalDecline ? declineEvent({ ...after.proposalDecline, at, byName: name }) : rejectEvent(at, name, after.rejection?.justification))
  else if (after.status === 'rejected') {
    const text = (offer) => offer.proposalDecline ? offer.proposalDecline.note || '' : offer.rejection?.justification || ''
    if (text(before) !== text(after)) events.push(event('reason', at, name, 'Justificativa da recusa alterada', { lines: [{ label: 'Justificativa', from: excerpt(text(before)) || 'vazio', to: excerpt(text(after)) || 'vazio' }] }))
  }
  const codesBefore = itemOrderCodes(before), codesAfter = itemOrderCodes(after)
  const opened = codesAfter.filter((code) => !codesBefore.includes(code))
  if (opened.length) events.push(acceptEvent(opened.map((code) => (store.orders || []).find((order) => order.code === code) || { code }), at, name))
  const undone = (after.acceptHistory || []).slice((before.acceptHistory || []).length)
  if (undone.length) events.push({ ...undoAcceptEvent(undone), at, byName: name })
  return events
}

// What the fields of an offer from before the history still tell, until `until`. The changes of that time were not kept.
export function oldEvents(store, offer, until = '9999') {
  const events = []
  const codes = itemOrderCodes(offer)
  const orders = (store.orders || []).filter((order) => order.offerId === offer.id && codes.includes(order.code))
  const acceptedAt = (order) => (order.auditEvents || []).find((row) => row.type === 'order_created')?.at || order.registeredAt || order.createdAt
  const firstAccept = orders.length ? orders.map(acceptedAt).sort()[0] : '9999'
  // The materials still on the offer, with who added them and when: one line for what a person added in sequence.
  const added = offerItemList(offer).flatMap((item, index) => (item.resources?.materials || []).map((row) => ({ at: row.requestedAt, name: row.requestedByName || null, line: { area: 'materials', label: 'Material incluído', to: materialText(row), ...(isMultiItem(offer) ? { item: `Item ${index + 1} (${upperText(item.service)})` } : {}) } })))
    .filter((row) => row.at && row.at < firstAccept).sort((a, b) => a.at.localeCompare(b.at))
  for (const row of added) {
    const last = events.at(-1)
    if (last && last.byName === row.name && Date.parse(row.at) - Date.parse(last.until || last.at) <= SEQUENCE_MS) { last.lines.push(row.line); last.until = row.at; last.title = editTitle(last.lines) }
    else events.push(event('edited', row.at, row.name, editTitle([row.line]), { lines: [row.line] }))
  }
  if (offer.creationFinishedAt) events.push(event('finished', offer.creationFinishedAt, offer.creationFinishedByName, 'Cadastro da oferta concluído', { lines: [{ label: 'Situação', from: 'Criando oferta', to: 'Em análise' }] }))
  if (offer.quantityDefinedAt) events.push(event('edited', offer.quantityDefinedAt, offer.quantityDefinedByName, 'Quantidade definida'))
  for (const quote of quotesOf(store, offer).items) if (quote.generatedAt) events.push(event('quote', quote.generatedAt, quote.generatedByName, quote.number ? `Cotação nº ${quote.number} gerada` : 'Proposta gerada', { lines: [...(quote.model ? [{ label: 'Modelo', to: modelNames[quote.model] || quote.model }] : []), ...(quote.total != null ? [{ label: 'Valor', to: money(quote.total) }] : [])], quoteAt: quote.generatedAt }))
  if (offer.proposal?.generatedAt && !offer.proposal.document) events.push(quoteEvent(offer.proposal, offer.proposal.generatedAt, offer.proposal.generatedBy))
  if (offer.proposalDraft?.savedAt) events.push(event('edited', offer.proposalDraft.savedAt, offer.proposalDraft.savedByName, 'Proposta salva', { lines: [{ area: 'options', label: 'Opção escolhida', to: offer.proposalDraft.selectedKey }] }))
  events.push(...(offer.proposalEmails || []).map(emailEvent))
  for (const row of offer.declineHistory || []) events.push(declineEvent(row), event('unrejected', row.undoneAt, row.undoneByName, 'Recusa do cliente desfeita'))
  for (const row of offer.rejectionHistory || []) events.push(...(row.rejectedAt ? [rejectEvent(row.rejectedAt, row.rejectedByName, row.justification)] : []), event('unrejected', row.undoneAt, row.undoneByName, 'Recusa desfeita'))
  if (offer.status === 'rejected') events.push(offer.proposalDecline ? declineEvent(offer.proposalDecline) : rejectEvent(offer.rejection?.at || offer.rejectedAt, offer.rejection?.byName, offer.rejection?.justification))
  // The OS of one acceptance (an offer with several items) come together.
  const batchOf = (order) => order.offerItem?.batch || order.code
  for (const group of [...new Set(orders.map(batchOf))].map((batch) => orders.filter((order) => batchOf(order) === batch))) events.push(acceptEvent(group, acceptedAt(group[0]), (group[0].auditEvents || []).find((row) => row.type === 'order_created')?.employeeName))
  for (const row of offer.acceptHistory || []) {
    const order = (store.cancelledOrders || []).find((item) => item.code === row.orderCode)
    if (order) events.push(acceptEvent([order], acceptedAt(order), (order.auditEvents || []).find((item) => item.type === 'order_created')?.employeeName))
    events.push(undoAcceptEvent([row]))
  }
  // What was recovered by hand from the backups and the log of the system (2026-12-12: quotes erased without a word).
  events.push(...(offer.pastEvents || []).map(({ type, at, byName, title, lines }) => event(type, at, byName, title, { lines: lines || [] })))
  return events.filter((row) => row.at && row.at < until).sort((a, b) => String(a.at).localeCompare(String(b.at)))
}

// Records what a change did to the offer. `before`: a copy of it taken before the change.
export function recordOfferHistory(store, before, after, actor, startedAt = new Date().toISOString()) {
  const at = new Date().toISOString(), name = actor?.name || 'Administrador', by = actor?.id ?? null
  const events = steps(store, before, after, at, name)
  const pictureBefore = picture(before), pictureAfter = picture(after)
  // Accepted, the number of the purchase order goes to the OS: it was not removed.
  if (offerLocked(after)) pictureAfter.purchaseOrderNumber = pictureBefore.purchaseOrderNumber
  // Accepted, the offer follows its OS: those changes are in the history of the OS. Only the files stay in both (2026-12-29).
  const changesOf = (older, newer) => offerLocked(before) ? pictureChanges(older, newer).filter((line) => line.area === 'attachments') : pictureChanges(older, newer)
  const lines = changesOf(pictureBefore, pictureAfter)
  if (!events.length && !lines.length) return
  if (!Array.isArray(after.history)) { after.history = oldEvents(store, before, startedAt); after.historyPartial = true }
  const last = after.history.at(-1)
  if (events.length) {
    // Saved together with a step (the title corrected in the quote): the lines go with it.
    if (lines.length) events[0].lines = [...(events[0].lines || []), ...lines.filter((line) => line.area !== 'quote')]
    delete last?.base
    after.history.push(...events.map((row) => ({ ...row, by })))
    return
  }
  // A file added in the same sequence and taken out is not "put back as it was": the document was here, so both stay recorded.
  const fileGone = last?.base && pictureBefore.attachments.some((file) => !last.base.attachments.some((item) => item.id === file.id) && !pictureAfter.attachments.some((item) => item.id === file.id))
  if (last?.base && !fileGone && String(last.by ?? '') === String(by ?? '') && Date.parse(at) - Date.parse(last.until || last.at) <= SEQUENCE_MS) {
    const all = changesOf(last.base, pictureAfter)
    // Everything put back as it was: nothing happened.
    if (!all.length) after.history.pop()
    else Object.assign(last, { title: editTitle(all), lines: all, until: at })
    return
  }
  delete last?.base
  after.history.push({ ...event('edited', at, name, editTitle(lines), { lines }), by, base: pictureBefore })
}

// The history as the screen shows it, the newest first. The creation comes from the fields of the offer itself.
export function offerHistory(store, offer) {
  // Read again at every update of the screen: the events of an old offer keep the same id.
  const recorded = Array.isArray(offer.history) ? offer.history : oldEvents(store, offer).map((row, index) => ({ ...row, id: `${offer.id}:${index}` }))
  const typed = requestDay(offer.requestedAt), createdAt = offer.createdAt || offer.requestedAt
  const site = offer.origin === 'Site'
  const created = event('created', createdAt, site ? 'Site' : offer.createdByName, site ? 'Oferta recebida pelo site' : 'Oferta inserida', {
    lines: [...(offer.openForTeam ? [{ label: 'Situação', to: 'Deixada em aberto para a equipe' }] : []), ...(typed && typed < requestDay(createdAt) ? [{ label: 'Data da solicitação', to: `${day(typed)} (lançamento retroativo)` }] : [])],
  })
  const files = new Map(quotesOf(store, offer).items.filter((quote) => quote.generatedAt && quote.file).map((quote) => [quote.generatedAt, quote.file]))
  const items = [{ ...created, id: `${offer.id}:created` }, ...recorded].map(({ base: _base, by: _by, quoteAt, ...row }) => ({ ...row, lines: row.lines || [], ...(quoteAt && files.has(quoteAt) ? { file: files.get(quoteAt) } : {}) }))
  return { items: items.reverse(), partial: !Array.isArray(offer.history) || offer.historyPartial === true }
}

// The list of the offers goes to every screen: the history stays on the server, read only by "Ver oferta"; of it, only who
// changed the offer goes along (`changedBy`, for the filter "Alterado por").
export const withoutHistory = (offer) => { const { history: _history, historyPartial: _partial, pastEvents: _past, ...rest } = offer, changedBy = offerEditors(offer); return changedBy.length ? { ...rest, changedBy } : rest }
