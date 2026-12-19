import { downloadBlob } from './payablesApi.js'
import { upper } from './displayCase.js'
import { quantityText } from './OfferQuantityModal.jsx'
import { itemsCountText, moreItemsText } from './OfferItems.jsx'
import { isMultiItem, itemOrderCodes, offerItemList, quantityTotalText, hasOwnTitle, titleItemsText, workTitle } from '../server/offerItems.js'
import { offerRequesterNames } from '../server/offerRequesters.js'
import { rejectionDetails } from '../server/offerRejection.js'
import { workNumbers } from '../server/workNumbers.js'
import { proposalDeadlineBadge } from '../server/proposalDeadlineRules.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { termText } from '../server/executionTerm.js'

// Ofertas de serviços › Exportar (2026-12-15): the offers on the screen, in its order, in PDF completo, PDF simplificado or
// PNG. The texts are the ones of the list (status, quantity, city, the badge of "Proposta até"); the server lays them out
// (server/offerListExport.js). The picture is the PDF simplificado drawn here by the engine of Ferramentas PDF, as in
// Orçamentos Nestlé.
const NAME = 'Ofertas de serviços'
const PICTURE_WIDTH = 3840
const LIST_TYPE = 'application/vnd.gmac.offer-list+json'
const day = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value.split('-').reverse().join('/') : ''

// One offer as the list shows it. `status`: { title, details } of the column Status; `order`: the OS of the offer, when
// there is one (its purchase order and nota de entrada go with the numbers).
export function offerExportRow(offer, { status, order = null, city = '', today }) {
  const badge = proposalDeadlineBadge(offer, today)
  const rejection = rejectionDetails(offer)
  const multi = isMultiItem(offer)
  return {
    code: offer.code, service: upper(workTitle(offer)), more: upper(hasOwnTitle(offer) ? titleItemsText(offer) : moreItemsText(offer)),
    items: multi ? offerItemList(offer).map((item) => ({ text: `${upper(item.service)} · ${upper(quantityText(item, { short: true }))}`, description: item.description || '', order: item.orderCode || (offer.status === 'accepted' ? 'Não aprovado' : '') })) : [],
    company: upper(offer.company), city: upper(city), document: offer.cnpj || '',
    // The number of the label is already one of the numbers; only "Sem número" is said apart.
    label: !offer.labelNumber && offer.labelWithoutNumber ? 'Sem número' : '',
    quantity: upper(multi ? `${itemsCountText(offer)} · ${quantityTotalText(offerItemList(offer))}` : quantityText(offer, { short: true })),
    requested: day(requestDay(offer.requestedAt)), deadline: termText(offer.deadline) || (offer.desiredDate ? `Desejado: ${day(offer.desiredDate)}` : ''), proposalDeadline: day(offer.proposalDeadline), proposalNote: badge?.label || '',
    status: status.title, statusDetail: status.details.filter(Boolean).join(' · '), origin: upper(offer.origin || ''),
    requesters: offerRequesterNames(offer).map(upper).join(', '), buyer: upper(offer.buyer || ''),
    numbers: workNumbers(offer, order).map(([label, number]) => `${label}: ${number}`).join(' · '),
    orders: itemOrderCodes(offer).join(', '), description: offer.description || '',
    rejection: rejection ? [rejection.reason, rejection.justification].filter(Boolean).join(' · ') : '',
  }
}

// The file of a list (shared with Serviços em andamento and concluídos, src/serviceListExport.js): the PDF downloaded, or each
// page drawn as a PNG 4K wide. `route` and `type`: the address and the JSON type of its server route; `name`: the file name
// without extension. Returns what to tell the person ('' when the download speaks for itself).
export async function exportListFile({ route, type, name, kind, body }) {
  const picture = kind === 'png'
  const response = await fetch(route, { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': type }, body: JSON.stringify({ ...body, kind: kind === 'full' ? 'full' : 'simple', picture }) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível gerar o arquivo.')
  const blob = await response.blob()
  if (!picture) { downloadBlob(blob, `${name}${kind === 'simple' ? ' (simplificado)' : ''}.pdf`); return '' }
  const [{ call }, { saveFiles }] = await Promise.all([import('./pdfTools/engine/client.js'), import('./pdfTools/shared.jsx')])
  const id = await call('open', [new Uint8Array(await blob.arrayBuffer()), ''])
  try {
    const { pages } = await call('info', [id])
    const files = []
    for (const [index, page] of pages.entries()) {
      const { bytes } = await call('picture', [id, index, { scale: PICTURE_WIDTH / page.width, type: 'image/png' }])
      files.push({ bytes, name: pages.length > 1 ? `${name} - página ${index + 1}.png` : `${name}.png` })
    }
    const done = await saveFiles(files, 'image/png')
    return files.length > 1 ? `Imagens baixadas: ${done}` : ''
  } finally { call('close', [id]).catch(() => {}) }
}

// `kind`: full, simple or png.
export const exportOfferList = (kind, { offers, filters }) => exportListFile({ route: '/api/offer-list/export', type: LIST_TYPE, name: NAME, kind, body: { offers, filters } })
