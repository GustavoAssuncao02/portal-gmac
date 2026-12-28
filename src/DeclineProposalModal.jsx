import { useEffect, useId, useState } from 'react'
import { PayableModal } from './PayableModal.jsx'
import { declineReasons, osValueOf } from '../server/proposalMath.js'
import { formatQuantity } from '../server/materialUnits.js'
import { labelQuoteOffer } from '../server/labelQuoteRules.js'
import { upper } from './displayCase.js'
import { quantityLabel } from '../server/quantityUnits.js'
import { retroactiveOrderDay } from '../server/retroactiveEntry.js'
import { uploadPurchaseOrders } from './purchaseOrders.js'
import PurchaseOrderFields from './PurchaseOrderFields.jsx'
import { purchaseOrderNumbers, purchaseOrderText } from '../server/purchaseOrderNumbers.js'
import { REJECTION_TEXT_MAX } from '../server/offerRejection.js'
import { isMultiItem, itemCount, offerItemList, offerLocked, pendingOfferItems, workTitle } from '../server/offerItems.js'
import { changesItems } from '../server/quoteData.js'
import { acceptedDays } from '../server/executionTerm.js'
import { DeliveryDayField } from './ExecutionTerm.jsx'
import { payableRequest } from './payablesApi.js'
import { ChoiceList, DataChoice, QuoteDifferences, labelsOf, moment } from './quoteParts.jsx'
import { ApprovedItemsPicker, acceptedItemOrders } from './OfferItems.jsx'
import { quantityText } from './OfferQuantityModal.jsx'
import { offerStage } from '../server/offerAnalysis.js'
import { rejectedFrom } from '../server/offerRejection.js'

// The customer said no to the proposal sent. The offer is closed as declined and the option counts in its acceptance rate.
export default function DeclineProposalModal({ offer, onConfirm, onClose }) {
  const formId = useId(), [reason, setReason] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onConfirm({ reason: reason || null, note }); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title="Tem certeza que deseja recusar a oferta?" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" type="submit" form={formId} disabled={busy}>Sim, recusar</button></>}>
    <form id={formId} className="payable-form" onSubmit={submit}><fieldset disabled={busy}>
      <p><strong>{offer.code} · {upper(workTitle(offer))} · Proposta {offer.proposal?.key}</strong></p>
      <p>O cliente recusou esta proposta. A oferta vai para "Recusadas" e não poderá gerar uma OS enquanto estiver recusada. A recusa entra na taxa de aceite da opção {offer.proposal?.key}. Se for um engano, é possível desfazer depois.</p>
      <label>Motivo (opcional)<select value={reason} onChange={(event) => setReason(event.target.value)}><option value="">Não informado</option>{declineReasons.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Justificativa (opcional)<textarea rows={3} maxLength={REJECTION_TEXT_MAX} placeholder="O que o cliente disse sobre a proposta?" value={note} onChange={(event) => setNote(event.target.value)} /><small className="payable-hint">Fica em "Ver motivo", na lista de ofertas.</small></label>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

// Confirmation to undo a decline registered by mistake: the offer goes back to "Proposta gerada".
export function UndoDeclineModal({ offer, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function confirm() {
    setBusy(true); setError('')
    try { await onConfirm(); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title="Tem certeza que deseja desfazer a recusa?" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy} onClick={confirm}>Sim, desfazer</button></>}>
    <p><strong>{offer.code} · {upper(workTitle(offer))} · Proposta {offer.proposalDecline?.key || offer.proposal?.key}</strong></p>
    <p>A oferta volta para "Proposta gerada" e poderá ser aceita ou recusada novamente. A recusa deixa de contar na taxa de aceite{offer.proposalDecline?.reason ? ` (motivo registrado: ${offer.proposalDecline.reason})` : ''}.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// TCK-0006: undoes a "Recusar" clicked by mistake (an offer refused before any proposal): it goes back to where it was.
export function UndoRejectModal({ offer, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function confirm() {
    setBusy(true); setError('')
    try { await onConfirm(); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const back = offerStage({ ...offer, status: rejectedFrom(offer), editingBy: offer.rejection?.editingBy && { ...offer.rejection.editingBy, active: false } })
  return <PayableModal title={`Desfazer a recusa da ${offer.code}?`} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy} onClick={confirm}>{busy ? 'Desfazendo...' : 'Sim, desfazer'}</button></>}>
    <p><strong>{offer.code} · {upper(workTitle(offer))}</strong></p>
    <p>A oferta sai de "Recusadas" e volta para "{back}", com tudo o que já tinha: anexos, materiais, mão de obra e a proposta salva. A recusa desfeita fica registrada na oferta.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

const brl = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Accepting creates the OS right away and takes its material out of the stock, so it is confirmed first. It also asks
// for the client's documents: Nº do pedido de compra (one or more), Nota de entrada and their files (more than one, kept in "Anexos
// administrativos"). "Sim, aceitar e gerar a OS" needs both numbers; "Gerar OS com informações pendentes" keeps whatever
// was filled in and leaves the rest for Ver OS, where Serviços em andamento keeps pointing it out. The date of the OS is
// not asked: a retroactive offer opens its OS on its "Data da solicitação", the others on the day of the acceptance.
// onConfirm({ purchaseOrderNumber, entryInvoiceNumber }) accepts and returns the OS (or the answer with `item`, and `items`
// when an offer with several items generates several OS); onAccepted(order) refreshes and opens the first one.
// An offer with several items (server/offerItems.js) asks which items the client approved: each one becomes its own OS, with
// the same purchase order, nota de entrada and files; the others stay "Não aprovado" and can be accepted later here.
// With more than one quote that may be valid (2026-12-14, server/quoteChoice.js), it asks which one the client approved: the
// main one comes chosen; another one becomes the main one together with the acceptance.
// Prazo de execução (server/executionTerm.js): the date of the delivery comes worked out from today and may be corrected here;
// the offers from before, with a fixed date, show nothing.
// `onOnlySave`: opened by the PDC typed in Orçamentos Nestlé, which is already saved: "Só salvar o PDC" closes it.
export function AcceptOfferModal({ offer, onConfirm, onAccepted, onClose, onOnlySave = null }) {
  const formId = useId(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  // The PDC already typed in Orçamentos Nestlé comes filled in.
  const [purchaseOrders, setPurchaseOrders] = useState(() => purchaseOrderNumbers(offer.purchaseOrderNumber)), [entryInvoice, setEntryInvoice] = useState(''), [files, setFiles] = useState([]), [opened, setOpened] = useState(null)
  const several = isMultiItem(offer)
  const [approved, setApproved] = useState(() => pendingOfferItems(offer).map((item) => item.id))
  const chosen = several ? offerItemList(offer).filter((item) => !item.orderCode && approved.includes(item.id)) : []
  const asksQuote = !labelQuoteOffer(offer) && !offerLocked(offer) && offer.quoteHistory?.length > 0
  const [quotes, setQuotes] = useState(asksQuote ? null : []), [quoteId, setQuoteId] = useState('current'), [takeData, setTakeData] = useState(null)
  useEffect(() => {
    if (!asksQuote) return undefined
    let active = true
    payableRequest(`/offers/${encodeURIComponent(offer.id)}/quotes`).then(({ items }) => { if (active) setQuotes(items.filter((quote) => quote.current || quote.choosable)) })
      .catch((caught) => { if (active) { setQuotes([]); setError(`Não foi possível conferir as outras cotações desta oferta (${caught.message}). Se aceitar agora, vale a principal.`) } })
    return () => { active = false }
  }, [])
  const quote = quotes?.find((item) => item.id === quoteId), another = quote && !quote.current ? quote : null, differences = quote?.differences || []
  // A quote with other items is exchanged before: the acceptance asks item by item.
  const otherItems = another && changesItems(differences), dataAsked = another && !otherItems && differences.length > 0
  const quantityRow = differences.find((row) => row.field === 'quantity')
  const pickQuote = (id) => { setQuoteId(id); setTakeData(null); setError('') }
  const materials = (several ? chosen.flatMap((item) => item.resources?.materials || []) : offer.resources?.materials || []).filter((material) => Number(material.quantity) > 0)
  const retroDay = retroactiveOrderDay(offer)
  // The days of the quote the client approved, or of the offer. `delivery`: null while nobody touches the date.
  const [delivery, setDelivery] = useState(null)
  const days = another ? another.executionDays?.[dataAsked && takeData ? 'quote' : 'system'] ?? null : acceptedDays(offer)
  async function accept() {
    if (several && !chosen.length) { setError('Marque pelo menos um item aprovado pelo cliente.'); return }
    if (dataAsked && takeData === null) { setError(`Escolha com quais dados o sistema fica: os da cotação nº ${another.number} ou os de hoje.`); return }
    setBusy(true); setError('')
    try {
      const created = await onConfirm({ purchaseOrderNumber: purchaseOrderText(purchaseOrders), entryInvoiceNumber: entryInvoice.trim(), ...(days !== null && delivery ? { deliveryDay: delivery } : {}), ...(several ? { items: chosen.map((item) => item.id) } : {}), ...(another ? { quote: { id: another.id, takeData: dataAsked ? takeData : false } } : {}) })
      const orders = Array.isArray(created?.items) ? created.items : [created?.item ?? created]
      const order = orders[0]
      if (files.length) {
        try { for (const each of orders) await uploadPurchaseOrders(each.code, files) } catch (caught) {
          // The OS exists: the files can be attached again in Ver OS.
          setOpened(order); setError(`${orders.length > 1 ? `As OS ${orders.map((each) => each.code).join(', ')} foram geradas` : `A OS ${order.code} foi gerada`}, mas os anexos não foram enviados (${caught.message}). Anexe novamente em Ver OS › Anexos administrativos.`); return
        }
      }
      await onAccepted?.(order)
      onClose()
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const submit = (event) => { event.preventDefault(); accept() }
  const finish = async () => { await onAccepted?.(opened); onClose() }
  // An etiqueta opens its OS without proposal: the quote comes at the end, with what was really used.
  const label = labelQuoteOffer(offer)
  const pendingLabel = label ? 'Abrir OS com informações pendentes' : 'Gerar OS com informações pendentes'
  const footer = opened ? <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={finish}>Fechar</button>
    : <><button className="admin-tool-button" type="button" disabled={busy} onClick={onOnlySave || onClose}>{onOnlySave ? 'Só salvar o PDC' : 'Cancelar'}</button><button className="admin-tool-button" type="button" disabled={busy || !quotes} title="Gera a OS com o que foi preenchido. O que faltar pode ser informado depois em Ver OS." onClick={accept}>{pendingLabel}</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy || !quotes || (several && !chosen.length)}>{busy ? (label ? 'Abrindo...' : 'Aceitando...') : label ? 'Sim, abrir a OS' : several ? `Sim, aceitar e gerar ${chosen.length} OS` : 'Sim, aceitar e gerar a OS'}</button></>
  return <PayableModal title={label ? 'Abrir a OS da etiqueta?' : 'Tem certeza que deseja aceitar a oferta?'} busy={busy} onClose={opened ? finish : onClose} footer={footer}>
    <p><strong>{several ? `${offer.code} · ${itemCount(offer)} itens · ${upper(offer.company)}` : `${offer.code} · ${upper(workTitle(offer))}`}</strong></p>
    {onOnlySave && <p className="offer-accept-saved" role="status">{purchaseOrderNumbers(offer.purchaseOrderNumber).length > 1 ? <>Os PDC <strong>{offer.purchaseOrderNumber}</strong> já estão salvos.</> : <>O PDC <strong>{offer.purchaseOrderNumber}</strong> já está salvo.</>} Aproveite para aceitar a oferta e gerar a OS.</p>}
    {quotes?.length > 1 && <ChoiceList legend="Qual cotação o cliente aprovou?" name={`${formId}-quote`} value={quoteId} onChange={pickQuote} disabled={busy || Boolean(opened)} options={quotes.map((item) => ({ value: item.id, label: `${item.number ? `Nº ${item.number}` : 'Sem número'} · ${brl(item.total)}${item.current ? ' · principal' : ''}`, detail: [item.generatedAt && `Gerada em ${moment(item.generatedAt)}`, item.sentAt && `enviada em ${moment(item.sentAt)}`].filter(Boolean).join(' · ') }))} />}
    {!quotes && <p role="status">Conferindo as cotações desta oferta...</p>}
    {another && differences.length > 0 && <div className="offer-accept-differences">
      <p>O sistema está diferente desta cotação:</p>
      <QuoteDifferences changes={differences} />
      {dataAsked && <DataChoice name={`${formId}-data`} value={takeData} onChange={(value) => { setTakeData(value); setError('') }} disabled={busy || Boolean(opened)} />}
      {otherItems && <p>Os itens desta cotação são outros. Se aceitar agora, a OS é aberta com os itens do sistema. Para usar os da cotação, troque antes em “Ver cotações”, nos detalhes da oferta.</p>}
    </div>}
    {!another && differences.length > 0 && <p className="offer-accept-date-note offer-accept-note-above">A OS vai ser aberta com os dados do sistema, que estão diferentes da cotação: {labelsOf(differences)}.</p>}
    {several ? <ApprovedItemsPicker offer={offer} shares={another?.shares} checked={approved} onChange={setApproved} /> : label ? <dl className="offer-decision-facts"><div><dt>Etiqueta</dt><dd>{offer.labelNumber || 'Sem número'}</dd></div><div><dt>Valor da OS</dt><dd>Orçamento pendente</dd></div><div><dt>Quantidade</dt><dd>{quantityLabel(offer.quantity, offer.quantityUnit, { short: true })}</dd></div></dl>
      : <dl className="offer-decision-facts"><div><dt>{another ? 'Cotação' : 'Opção'}</dt><dd>{another ? `Nº ${another.number}` : `Proposta ${offer.proposal?.key}`}</dd></div><div><dt>Valor da OS</dt><dd>{brl(another ? another.total : osValueOf(offer.proposal))}</dd></div><div><dt>Quantidade</dt><dd>{takeData && quantityRow ? quantityRow.quoted : quantityLabel(offer.quantity, offer.quantityUnit, { short: true })}</dd></div></dl>}
    <form id={formId} className="payable-form offer-accept-po" onSubmit={submit}><fieldset disabled={busy || Boolean(opened)}>
      <div className="offer-accept-po-row">
        <PurchaseOrderFields values={purchaseOrders} onChange={setPurchaseOrders} required />
        <label>Nota de entrada<input value={entryInvoice} maxLength={80} onChange={(event) => setEntryInvoice(event.target.value)} placeholder="Número da nota de entrada" required /></label>
      </div>
      {days !== null && <DeliveryDayField days={days} value={delivery} onChange={setDelivery} min={retroDay} />}
      <label>Anexos (opcional)<input type="file" multiple aria-label="Anexos do pedido de compra e da nota de entrada" onChange={(event) => setFiles([...event.target.files])} /></label>
      <p className="offer-accept-po-note">Os anexos vão para os Anexos administrativos da OS. Sem algum destes dados agora? Use “{pendingLabel}”: o que faltar pode ser informado depois em Ver OS.</p>
    </fieldset></form>
    {several && <p className="offer-accept-items-note">{chosen.length ? <>Serão geradas <strong>{chosen.length} OS</strong> agora, uma para cada item aprovado, com {purchaseOrderNumbers(purchaseOrders).length > 1 ? 'os mesmos pedidos' : 'o mesmo pedido'} de compra.</> : 'Marque pelo menos um item aprovado pelo cliente.'}{chosen.length < pendingOfferItems(offer).length ? ` ${pendingOfferItems(offer).length - chosen.length === 1 ? 'O item não marcado fica' : 'Os itens não marcados ficam'} como “Não aprovado” e ${pendingOfferItems(offer).length - chosen.length === 1 ? 'pode' : 'podem'} ser aceito${pendingOfferItems(offer).length - chosen.length === 1 ? '' : 's'} depois.` : ''}</p>}
    {retroDay && <p className="offer-accept-date-note">Lançamento retroativo: a OS fica com a data da solicitação, {retroDay.split('-').reverse().join('/')}.</p>}
    {label && <p>A OS da etiqueta abre sem proposta, com a estimativa de material e horas. Quando os operadores concluírem todas as peças, o orçamento é gerado com as horas trabalhadas e o material realmente usado, no botão <strong>Não faturado</strong>.</p>}
    <p>A OS será gerada agora e aparecerá para os operadores.{takeData || !materials.length ? '' : ' Material previsto, que continua no estoque até a saída ser registrada:'}</p>
    {!takeData && materials.length > 0 && <ul className="offer-decision-list">{materials.map((material) => <li key={material.id}>{material.name}{material.detail ? ` (${material.detail})` : ''}: {formatQuantity(material.quantity, material.unit)}</li>)}</ul>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// Undoes an acceptance made by mistake, while nothing happened in the OS: the material goes back to the stock.
// `several`: an offer with several items (server/offerItems.js): "Quais itens terão o aceite desfeito?" lists its OS, with
// `initial` checked (the OS of Ver OS; none from the list), and onConfirm(codes) undoes only the ones checked.
export function UndoAcceptModal({ offer, orderCode, several = false, initial = [], onConfirm, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const choices = several ? acceptedItemOrders(offer) : []
  const [checked, setChecked] = useState(() => initial.filter((code) => choices.some((choice) => choice.code === code)))
  async function confirm() {
    if (several && !checked.length) { setError('Marque pelo menos uma OS para desfazer o aceite.'); return }
    setBusy(true); setError('')
    try { await onConfirm(several ? choices.map((choice) => choice.code).filter((code) => checked.includes(code)) : undefined); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const confirmText = busy ? 'Desfazendo...' : several && checked.length ? `Sim, desfazer o aceite de ${checked.length} OS` : 'Sim, desfazer o aceite'
  return <PayableModal title="Tem certeza que deseja desfazer o aceite?" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" type="button" disabled={busy || (several && !checked.length)} onClick={confirm}>{confirmText}</button></>}>
    <p><strong>{several ? `${offer.code} · ${choices.length} OS desta oferta` : `${offer?.code ? `${offer.code} · ` : ''}${orderCode}`}</strong></p>
    {several ? <>
      <div className="offer-approved-items">
        <h3>Quais itens terão o aceite desfeito?</h3>
        <div className="offer-approved-table" role="table">
          <div role="row" className="offer-approved-head"><span role="columnheader" /><span role="columnheader">Item</span><span role="columnheader">Qtd.</span><span role="columnheader">OS</span><span role="columnheader">Ao desfazer</span></div>
          {choices.map((choice) => {
            const on = checked.includes(choice.code)
            return <label role="row" key={choice.code} className={on ? undefined : 'offer-approved-off'}><span role="cell"><input type="checkbox" checked={on} aria-label={`Desfazer o aceite do item ${choice.index + 1} (${choice.code})`} onChange={(event) => setChecked((current) => event.target.checked ? [...current, choice.code] : current.filter((code) => code !== choice.code))} /></span><strong role="cell">{choice.index + 1} · {upper(choice.service)}</strong><span role="cell">{quantityText(choice, { short: true })}</span><span role="cell">{choice.code}</span><span role="cell"><em className={`offer-item-chip${on ? '' : ' offer-item-chip--os'}`}>{on ? 'Volta a ficar sem OS' : 'Continua com a OS'}</em></span></label>
          })}
          <div role="row" className="offer-approved-total"><span role="cell" /><strong role="cell">Desfazer: {checked.length} de {choices.length} OS</strong><span role="cell" /><span role="cell" /><span role="cell" /></div>
        </div>
      </div>
      <ul className="offer-decision-list">
        <li>O material que já tiver saído do estoque para as OS marcadas volta para o estoque.</li>
        <li>Os pedidos de compra abertos por essas OS deixam de valer.</li>
        <li>Os itens marcados voltam a ficar sem OS e podem ser aceitos novamente; as outras OS continuam. Sem nenhuma OS, a oferta volta para "Proposta gerada".</li>
        <li>As OS não são apagadas: ficam registradas como canceladas, e os números não serão usados novamente.</li>
      </ul>
    </> : <ul className="offer-decision-list">
      <li>O material que já tiver saído do estoque para a {orderCode} volta para o estoque.</li>
      <li>Os pedidos de compra abertos por essa OS deixam de valer.</li>
      <li>A oferta volta para "Proposta gerada" e pode ser aceita novamente ou recusada.</li>
      <li>A OS não é apagada: fica registrada como cancelada, e o número {orderCode} não será usado novamente.</li>
    </ul>}
    <p className="payable-muted">Só é possível enquanto nada aconteceu na OS: nenhum trabalho iniciado, nenhuma peça registrada, nenhum material de compra recebido e nenhuma conta a pagar ou a receber ligada a ela.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}
