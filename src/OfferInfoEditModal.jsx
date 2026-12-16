import { useEffect, useState } from 'react'
import ClientNameInput from './ClientNameInput.jsx'
import RequesterNameInput, { RequesterListInput } from './RequesterNameInput.jsx'
import { offerRequesterNames, requesterSeparator } from '../server/offerRequesters.js'
import PieceNameInput from './PieceNameInput.jsx'
import { contactKinds } from './RequestersScreen.jsx'
import { payableRequest } from './payablesApi.js'
import { documentDigits, maskClientDocument } from '../server/clientDocument.js'
import { QuantityUnitSelect } from './OfferQuantityModal.jsx'
import { quantityUnitOf } from '../server/quantityUnits.js'
import { ProposalDeadlineField } from './ProposalDeadline.jsx'
import { requestDay } from '../server/retroactiveEntry.js'
import { contractModelFor, contractOf, contractTitles } from '../server/contractTables.js'
import { serviceDescriptionText } from '../server/serviceStages.js'
import { sameWorkText } from '../server/workText.js'
import { MAIN_ITEM, isMultiItem } from '../server/offerItems.js'
import { currentQuote } from '../server/quoteStatus.js'
import { systemOnlyLabels } from '../server/systemOnlyChange.js'
import { useQuoteDiscard, withQuoteChoice } from './QuoteStatus.jsx'

// Informações do serviço of an offer not yet accepted: corrects the client, requester, buyer, piece, description, request date, requested
// deadline, quantity and label without creating the offer again (PUT /api/offers/:id). What goes printed on the proposal
// touches a generated one: the screen says so and, when saving, asks if the change stays only in the system or if another
// quote is made (src/QuoteStatus.jsx). The description is internal and never does.
const printed = ['cnpj', 'company', 'requester', 'buyer', 'title', 'service', 'labelNumber', 'deadline', 'quantity', 'quantityUnit']
// The Descrição da oferta and the Descrição do item are the same texts of Etapas do serviço, in the details screen.
const formOf = (offer) => ({ title: offer.title || '', proposalDeadline: offer.proposalDeadline || '', cnpj: maskClientDocument(offer.cnpj || ''), company: offer.company || '', requesters: offerRequesterNames(offer).length ? offerRequesterNames(offer) : [''], buyer: offer.buyer || '', service: offer.service || '', description: serviceDescriptionText(offer.description, offer.resources?.serviceDescription), itemDescription: offer.itemDescription || '', requestedAt: requestDay(offer.requestedAt), deadline: offer.deadline || '', quantity: offer.quantityPending ? '' : String(offer.quantity ?? ''), quantityPending: Boolean(offer.quantityPending), quantityUnit: quantityUnitOf(offer.quantityUnit), labelNumber: offer.labelNumber || '', notes: offer.notes || '' })

// `itemId`: with several items (server/offerItems.js), whose peça/serviço, quantidade, medida and descrição do item these are; the
// `offer` is then that item seen as the offer (itemView). The rest is of the whole offer.
export default function OfferInfoEditModal({ offer, itemId = null, onClose, onSaved }) {
  const several = isMultiItem(offer)
  const [form, setForm] = useState(() => formOf(offer)), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [clients, setClients] = useState([]), [requesters, setRequesters] = useState([]), [buyers, setBuyers] = useState([]), [pieces, setPieces] = useState([])
  useEffect(() => {
    payableRequest('/clients').then((data) => setClients(data.items || [])).catch(() => {})
    payableRequest('/requesters').then((data) => setRequesters(data.items || [])).catch(() => {})
    payableRequest('/buyers').then((data) => setBuyers(data.items || [])).catch(() => {})
    payableRequest('/pieces').then((data) => setPieces(data.items || [])).catch(() => {})
  }, [])
  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  // A document typed by hand also finds the registered client, filling the company while it is empty.
  const changeDocument = (value) => {
    const cnpj = maskClientDocument(value), client = clients.find((item) => documentDigits(item.document) === documentDigits(cnpj))
    setForm((current) => ({ ...current, cnpj, company: !current.company.trim() && client ? client.name : current.company }))
  }
  const client = documentDigits(form.cnpj) ? clients.find((item) => documentDigits(item.document) === documentDigits(form.cnpj)) : null
  const original = formOf(offer)
  // Several requesters go printed joined by ", ", as the server saves them.
  const printedValue = (values, key) => (key === 'requester' ? values.requesters.map((name) => name.trim()).filter(Boolean).join(requesterSeparator) : String(values[key]).trim())
  // Another letter case or spacing is the same text.
  const changedFields = printed.filter((key) => (key === 'cnpj' ? documentDigits(form.cnpj) !== documentDigits(original.cnpj) : !sameWorkText(printedValue(form, key), printedValue(original, key))))
  const changesProposal = Boolean(offer.proposal) && changedFields.length > 0
  const quote = changesProposal ? currentQuote(offer) : null
  const [guarded, quoteDialog] = useQuoteDiscard()
  const described = !sameWorkText(form.description, original.description) || !sameWorkText(form.itemDescription, original.itemDescription)
  // Nestlé and etiquetas of the Belgo (server/contractTables.js): another sheet (or none) clears the stages and materials
  // chosen for the previous one. Offers from before the sheets keep the normal flow.
  const nextSheet = contractModelFor({ cnpj: form.cnpj, labelNumber: form.labelNumber, labelWithoutNumber: offer.labelWithoutNumber })
  const sheetChange = offer.contract !== undefined && nextSheet !== contractOf(offer)
  // Without touching the price, the change may stay only in the system (server/systemOnlyChange.js).
  const mayKeepQuote = changesProposal && Boolean(offer.proposal.document) && !sheetChange && changedFields.every((key) => systemOnlyLabels[key])
  const sheetClears = sheetChange && Boolean(offer.resources?.stages?.length || offer.resources?.materials?.length)
  const resized = !form.quantityPending && offer.resources?.entryMode === 'piece' && Number(form.quantity) > 0 && Number(form.quantity) !== Number(offer.quantity)
  // "Sem quantidade definida" can be chosen (or kept) only while the offer has no proposal yet. With several items, it is the
  // item's own (the `offer` is the item).
  const canLeavePending = Boolean(offer.quantityPending) || (!offer.proposal && !offer.proposalDraft)
  async function save(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const result = await guarded((choice) => payableRequest(withQuoteChoice(`/offers/${offer.id}${itemId && itemId !== MAIN_ITEM ? `?item=${encodeURIComponent(itemId)}` : ''}`, choice), 'PUT', { ...form, quantity: form.quantityPending ? null : Number(form.quantity) }))
      await onSaved(result, { resized, described })
    } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <div className="modal-backdrop offer-modal-layer" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="offer-manual-modal" role="dialog" aria-modal="true" aria-labelledby="offer-info-edit-title" onMouseDown={(event) => event.stopPropagation()}>
      <div className="offer-modal-header"><div><span className="offers-kicker">{offer.code}</span><h2 id="offer-info-edit-title">Editar informações do serviço</h2><p>{several ? `Peça/serviço, quantidade e descrição do item são do item ${offer.itemIndex + 1} de ${offer.itemCount}; os outros dados valem para a oferta inteira.` : 'Corrija os dados da solicitação sem criar a oferta novamente.'}</p></div><button className="offer-modal-close" type="button" disabled={busy} onClick={onClose} aria-label="Fechar formulário">×</button></div>
      <form onSubmit={save}><fieldset className="offer-info-edit-fields" disabled={busy}><div className="offer-form-grid">
        <label>CNPJ/CPF *<input value={form.cnpj} onChange={(event) => changeDocument(event.target.value)} inputMode="numeric" placeholder="CNPJ ou CPF do cliente" required /></label>
        <label>Empresa *<ClientNameInput label="Empresa *" value={form.company} documentValue={form.cnpj} clients={clients} onChange={(value) => update('company', value)} onSelect={(chosen) => setForm((current) => ({ ...current, company: chosen.name, cnpj: maskClientDocument(chosen.document) }))} required /></label>
        <RequesterListInput values={form.requesters} client={client} requesters={requesters} onChange={(value) => update('requesters', value)} />
        <label>Comprador<RequesterNameInput label="Comprador" kind={contactKinds.buyers} who="quem compra o serviço" value={form.buyer} client={client} requesters={buyers} onChange={(value) => update('buyer', value)} /></label>
        {/* Título da oferta (2026-12-16): required once the offer has one; an offer from before it may get one here. */}
        <label className="offer-form-field--full">{original.title ? 'Título da oferta *' : 'Título da oferta'}<input className="upper-input" value={form.title} onChange={(event) => update('title', event.target.value)} maxLength={160} placeholder={original.title ? undefined : 'Opcional: sem título, a peça/serviço do item 1 continua como título'} required={Boolean(original.title)} /></label>
        <label>Peça/Serviço *<PieceNameInput label="Peça/Serviço *" value={form.service} onChange={(value) => update('service', value)} pieces={pieces} historyHint={false} required upperCase /></label>
        <label>Data da solicitação *<input type="date" value={form.requestedAt} onChange={(event) => update('requestedAt', event.target.value)} required /></label>
        {/* An offer that came without a description (older site offers) still saves the other fields without one. */}
        <label className="offer-form-field--full">{original.description ? 'Descrição da oferta *' : 'Descrição da oferta'}<textarea className="upper-input" rows={4} maxLength={5000} value={form.description} onChange={(event) => update('description', event.target.value)} required={Boolean(original.description)} /></label>
        <label className="offer-form-field--full">{several ? `Descrição do item ${offer.itemIndex + 1}` : 'Descrição do item'}<textarea className="upper-input" rows={2} maxLength={5000} placeholder="Opcional: só o que é deste item" value={form.itemDescription} onChange={(event) => update('itemDescription', event.target.value)} /></label>
        {/* Optional until the proposal PDF, which asks for it; after the PDF it can be changed but not left empty. */}
        <label>{offer.proposal ? 'Prazo solicitado *' : 'Prazo solicitado'}<input type="date" value={form.deadline} onChange={(event) => update('deadline', event.target.value)} required={Boolean(offer.proposal)} /></label>
        <div className="offer-quantity-cell">
          <div className="offer-quantity-row">
            <label>{form.quantityPending ? 'Quantidade' : 'Quantidade *'}<input type="number" min="1" step="1" value={form.quantityPending ? '' : form.quantity} onChange={(event) => update('quantity', event.target.value)} disabled={form.quantityPending} placeholder={form.quantityPending ? 'A definir' : undefined} required={!form.quantityPending} /></label>
            <label>Medida<QuantityUnitSelect value={form.quantityUnit} onChange={(value) => update('quantityUnit', value)} /></label>
          </div>
          {canLeavePending && <label className="offer-quantity-pending"><input type="checkbox" checked={form.quantityPending} onChange={(event) => update('quantityPending', event.target.checked)} />Sem quantidade definida</label>}
        </div>
        {/* An etiqueta has one item: an offer with several items has no label number. */}
        {!several && <label>Número da etiqueta<input value={form.labelNumber} onChange={(event) => update('labelNumber', event.target.value)} placeholder="Opcional" /></label>}
        {/* Prazo para enviar a proposta (TCK-0012): not printed, it never discards the proposal. */}
        <ProposalDeadlineField value={form.proposalDeadline} requestedDay={form.requestedAt} onChange={(value) => update('proposalDeadline', value)} />
        {/* Observação interna (ofertas do site): não sai no PDF da proposta, então mudá-la não descarta a proposta. */}
        <label className="offer-form-field--full">Observação<textarea rows={3} maxLength={2000} value={form.notes} onChange={(event) => update('notes', event.target.value)} placeholder="Interna: não sai na proposta" /></label>
      </div></fieldset>
      {(changesProposal || resized || sheetChange) && <div className="offer-info-edit-notes" role="note">
        {sheetChange && <p><strong>{nextSheet ? `A oferta passa a usar a planilha ${contractTitles[nextSheet]}.` : 'A oferta deixa de usar a planilha do cliente e segue o fluxo normal.'}</strong>{sheetClears ? ' Ao salvar, as etapas e os materiais já escolhidos serão limpos para serem escolhidos novamente.' : ''}</p>}
        {mayKeepQuote && <p><strong>{quote?.number ? `A cotação nº ${quote.number}` : 'A proposta já gerada'}{quote?.sentAt ? ', já enviada,' : ''} foi feita com os dados anteriores.</strong> Ao salvar, você escolhe: mudar só no sistema, e ela continua valendo, ou gerar outra cotação.</p>}
        {changesProposal && !mayKeepQuote && <p><strong>{quote?.number ? `A cotação nº ${quote.number}` : 'A proposta já gerada'}{quote?.sentAt ? ', já enviada,' : ''} deixa de valer com esta mudança.</strong> Estes dados vão impressos nela: ao salvar, o portal pede a confirmação. Ela fica guardada com o PDF, e as opções de preço salvas continuam.</p>}
        {resized && <p>Os materiais e tempos lançados por peça serão recalculados para {Number(form.quantity)} {Number(form.quantity) === 1 ? 'peça' : 'peças'}.</p>}
      </div>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
      <div className="offer-modal-actions"><button className="offer-modal-cancel" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="manual-offer-button" type="submit" disabled={busy}>{busy ? 'Salvando...' : 'Salvar alterações'}</button></div></form>
    </section>
    {quoteDialog}
  </div>
}
