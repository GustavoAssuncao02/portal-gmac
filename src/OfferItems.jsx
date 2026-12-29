import { useId, useState } from 'react'
import { Paperclip, Plus, X } from 'lucide-react'
import { FilesField } from './OfferAttachments.jsx'
import PieceNameInput from './PieceNameInput.jsx'
import { QuantityUnitSelect, quantityText } from './OfferQuantityModal.jsx'
import { PayableModal } from './PayableModal.jsx'
import { upper } from './displayCase.js'
import { serviceChoicesProblem, stagePlanProblem } from '../server/serviceStages.js'
import { proposalCosts } from '../server/proposalMath.js'
import { MAX_OFFER_ITEMS, isMultiItem, itemCount, itemOrderCodes, offerItemList, offerLocked, ownAttachments, proposalItemShares, quantityTotalText } from '../server/offerItems.js'
import './offerItems.css'

// Vários itens numa cotação (2026-12-05, server/offerItems.js): as partes das telas de ofertas que mostram e editam os itens.
// Uma oferta de um item (todas as de antes) não mostra nada disto, além do "+ Adicionar item".

const brl = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const emptyItem = () => ({ service: '', quantity: '', quantityUnit: 'un', quantityPending: false, description: '', attachments: [] })

// "E MAIS 2 ITENS" beside the peça/serviço of the first item, on the list and on the proposal.
export const moreItemsText = (offer) => isMultiItem(offer) ? `e mais ${itemCount(offer) - 1} ${itemCount(offer) - 1 === 1 ? 'item' : 'itens'}` : ''
// The quantity of an offer with several items, on the list and on the proposal: "3 itens".
export const itemsCountText = (offer) => `${itemCount(offer)} itens`
// ... with the whole quantity below it: "5 peças e 1 conjunto".
export const ItemsQuantity = ({ offer }) => <>{itemsCountText(offer)}<small className="offer-items-total">{quantityTotalText(offerItemList(offer))}</small></>

// Stages, their times and their machines or services, and the mandatory choices (Tipo...): the same rule of "Fazer proposta", item by item.
export function itemFilled(item) {
  const stages = item?.resources?.stages || []
  return stages.length > 0 && !stagePlanProblem(stages, item.resources) && !serviceChoicesProblem(item.resources)
}

// The OS of the offer, each one of an item (an older offer: its single OS).
export const offerOrderCodes = (offer) => itemOrderCodes(offer)
// "Aceita em parte · 2 de 3 itens · 2 OS" or "Aceita · 3 OS" for an accepted offer with several items.
export function acceptedItemsText(offer) {
  const codes = itemOrderCodes(offer), count = itemCount(offer)
  return codes.length < count ? { title: 'Aceita em parte', detail: `${codes.length} de ${count} itens · ${codes.length} OS` } : { title: 'Aceita', detail: `${count} itens · ${codes.length} OS` }
}
// The items that became OS, in the order of the items: what "Ver OS (N)" and "Desfazer aceite" list.
export const acceptedItemOrders = (offer) => offerItemList(offer).flatMap((item, index) => item.orderCode ? [{ ...item, index, code: item.orderCode }] : [])

// One item of "Inserir oferta". `first`: the item 1, whose values are the ones of the form itself.
function ItemCard({ index, item, onChange, onRemove, pieces }) {
  const first = index === 0, named = (text) => `${text} do item ${index + 1}`
  return <fieldset className="offer-item-card">
    <legend>Item {index + 1}</legend>
    {onRemove && <button className="offer-item-remove" type="button" onClick={onRemove}>Remover item</button>}
    <div className="offer-item-card-row">
      <label>Peça/Serviço *<PieceNameInput label={first ? 'Peça/Serviço *' : named('Peça/Serviço')} value={item.service} onChange={(value) => onChange('service', value)} pieces={pieces} required upperCase /></label>
      <label>{item.quantityPending ? 'Quantidade' : 'Quantidade *'}<input type="number" min="1" step="1" aria-label={first ? undefined : named('Quantidade')} value={item.quantityPending ? '' : item.quantity} onChange={(event) => onChange('quantity', event.target.value)} disabled={item.quantityPending} placeholder={item.quantityPending ? 'A definir' : undefined} required={!item.quantityPending} /></label>
      <label>Medida<QuantityUnitSelect aria-label={first ? undefined : named('Medida')} value={item.quantityUnit} onChange={(value) => onChange('quantityUnit', value)} /></label>
    </div>
    {/* "Sem quantidade definida": somebody goes to the client to count the pieces; it is asked before the proposal. */}
    <label className="offer-quantity-pending"><input type="checkbox" aria-label={first ? undefined : `Item ${index + 1} sem quantidade definida`} checked={Boolean(item.quantityPending)} onChange={(event) => onChange('quantityPending', event.target.checked)} />Sem quantidade definida</label>
    <label>Descrição do item<textarea className="upper-input" aria-label={named('Descrição')} rows="2" maxLength={5000} placeholder="Opcional: só o que é deste item" value={item.description} onChange={(event) => onChange('description', event.target.value)} /></label>
    <FilesField label="Anexos do item" inputLabel={named('Anexos')} listLabel={`Arquivos do item ${index + 1}`} files={item.attachments} onChange={(files) => onChange('attachments', files)} />
  </fieldset>
}

// "Itens da oferta" of "Inserir oferta": the item 1 always open and the others below it. What is of the whole offer (client,
// people, dates, Descrição da oferta) is above them, in the form.
export function ItemsFields({ first, onFirst, items, onChange, pieces, blocked = '' }) {
  const change = (index, field, value) => onChange(items.map((item, position) => position === index ? { ...item, [field]: value } : item))
  const count = 1 + items.length, total = quantityTotalText([first, ...items])
  return <section className="offer-form-field--full offer-items-fields" aria-label="Itens da oferta">
    <div className="offer-items-fields-head"><h3>Itens da oferta</h3>{items.length > 0 && <strong className="offer-items-strip-total">{count} itens{total ? ` · ${total}` : ''}</strong>}</div>
    {items.length > 0 && <p className="offer-items-shared">O que está acima vale para todos os itens. Os anexos de cada item ficam só com ele. Cada item vira uma linha da proposta e, se o cliente aprovar, uma OS própria.</p>}
    <ItemCard index={0} item={first} onChange={onFirst} pieces={pieces} />
    {items.map((item, index) => <ItemCard key={index} index={index + 1} item={item} onChange={(field, value) => change(index, field, value)} onRemove={() => onChange(items.filter((_, position) => position !== index))} pieces={pieces} />)}
    <div className="offer-items-add">
      <button type="button" className="offer-items-add-button" disabled={Boolean(blocked) || count >= MAX_OFFER_ITEMS} onClick={() => onChange([...items, emptyItem()])}><Plus size={15} aria-hidden="true" />Adicionar outro item <small>({count}/{MAX_OFFER_ITEMS})</small></button>
      {blocked && <small className="offer-items-blocked">{blocked}</small>}
    </div>
  </section>
}

// The Descrição do item of the items that have one, below the Descrição da oferta (Fazer proposta).
export function ItemDescriptions({ offer }) {
  const list = offerItemList(offer), several = list.length > 1
  return list.map((item, index) => item.description ? <p className="offer-item-description" key={item.id}><b>{several ? `Item ${index + 1}` : 'Descrição do item'}:</b> {upper(item.description)}</p> : null)
}

// The fields of one item, for "+ Adicionar item" in the details.
function ItemFields({ value, onChange, pieces }) {
  const set = (field, next) => onChange({ ...value, [field]: next })
  return <>
    <label>Peça/Serviço *<PieceNameInput label="Peça/Serviço do novo item" value={value.service} onChange={(next) => set('service', next)} pieces={pieces} required upperCase historyHint={false} /></label>
    <div className="offer-item-modal-row">
      <label>{value.quantityPending ? 'Quantidade' : 'Quantidade *'}<input type="number" min="1" step="1" value={value.quantityPending ? '' : value.quantity} onChange={(event) => set('quantity', event.target.value)} disabled={value.quantityPending} placeholder={value.quantityPending ? 'A definir' : undefined} required={!value.quantityPending} /></label>
      <label>Medida<QuantityUnitSelect value={value.quantityUnit} onChange={(next) => set('quantityUnit', next)} /></label>
    </div>
    <label className="offer-quantity-pending"><input type="checkbox" checked={Boolean(value.quantityPending)} onChange={(event) => set('quantityPending', event.target.checked)} />Sem quantidade definida</label>
    <label>Descrição do item<textarea className="upper-input" rows="3" maxLength={5000} placeholder="Opcional: só o que é deste item" value={value.description} onChange={(event) => set('description', event.target.value)} /></label>
    <FilesField label="Anexos do item" inputLabel="Anexos do novo item" files={value.attachments} onChange={(files) => set('attachments', files)} />
  </>
}

export function AddOfferItemModal({ offer, pieces = [], onConfirm, onClose }) {
  const formId = useId(), [value, setValue] = useState(emptyItem), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onConfirm(value); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title={`Adicionar item · ${offer.code}`} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}>{busy ? 'Adicionando...' : 'Adicionar item'}</button></>}>
    <form id={formId} className="payable-form offer-item-modal" onSubmit={submit}><fieldset disabled={busy}>
      <p className="payable-hint">O item {itemCount(offer) + 1} tem as suas etapas, materiais e mão de obra. Cliente, solicitantes, comprador, datas, prazos, descrição e anexos da oferta são os mesmos para todos.{offer.proposal ? ' A proposta gerada é descartada: gere novamente com o novo item.' : ''}</p>
      <ItemFields value={value} onChange={setValue} pieces={pieces} />
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

export function RemoveOfferItemModal({ offer, item, index, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), files = ownAttachments(offer, item.id)
  async function confirm() {
    setBusy(true); setError('')
    try { await onConfirm(); onClose() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title={`Remover o item ${index + 1}?`} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary admin-tool-button--danger" type="button" disabled={busy} onClick={confirm}>{busy ? 'Removendo...' : 'Sim, remover'}</button></>}>
    <p><strong>{offer.code} · item {index + 1} · {upper(item.service)}</strong></p>
    <p>O item sai da oferta com as suas etapas, materiais e mão de obra.{index === 0 ? ' O item 2 passa a ser o item 1.' : ''}{offer.proposal ? ' A proposta gerada é descartada: gere novamente sem este item.' : ''}</p>
    {files.length > 0 && <p>{files.length === 1 ? 'O anexo deste item também é excluído' : `Os ${files.length} anexos deste item também são excluídos`}: {files.map((file) => file.name).join(', ')}.</p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// "Itens da oferta" on top of the details: one card per item (click to fill it in), its state and "+ Adicionar item". An
// offer of one item shows only "+ Adicionar item" (when it can have more), so it looks as before.
export function OfferItemsStrip({ offer, selectedId, onSelect, onAdd, onRemove, addBlocked = '' }) {
  const list = offerItemList(offer)
  const locked = offerLocked(offer) || offer.status === 'rejected'
  const canAdd = !locked && !addBlocked && list.length < MAX_OFFER_ITEMS
  if (list.length === 1) return canAdd ? <div className="offer-items-single"><button type="button" className="offer-items-add-card" onClick={onAdd}><Plus size={15} aria-hidden="true" />Adicionar item</button><small>Outra peça na mesma cotação: cada item vira uma linha da proposta e, aprovado, uma OS própria.</small></div> : null
  const filled = list.filter(itemFilled).length
  return <section className="offer-items-strip" aria-label="Itens da oferta">
    <div className="offer-items-strip-head"><span className="offer-details-section-title">Itens da oferta</span><strong className="offer-items-strip-total">{list.length} itens · {quantityTotalText(list)}</strong><small>Cada item tem as suas etapas, materiais e mão de obra. Clique no item para preencher.</small></div>
    <div className="offer-items-strip-row">
      {list.map((item, index) => {
        const selected = item.id === selectedId, files = ownAttachments(offer, item.id).length
        const state = offer.status === 'accepted' ? (item.orderCode ? ['os', item.orderCode] : ['not-approved', 'Não aprovado']) : selected ? ['open', 'Aberto agora'] : itemFilled(item) ? ['filled', '✓ Preenchido'] : ['missing', 'Falta preencher']
        return <div className={`offer-item-tab${selected ? ' offer-item-tab--selected' : ''}`} key={item.id}>
          <button type="button" className="offer-item-tab-main" aria-pressed={selected} onClick={() => onSelect(item.id)}>
            <strong>{index + 1} · {upper(item.service)}</strong>
            <span>{quantityText(item)} · <em className={`offer-item-state offer-item-state--${state[0]}`}>{state[1]}</em>{files > 0 && <b className="offer-item-tab-files" title={`${files} ${files === 1 ? 'anexo deste item' : 'anexos deste item'}`}><Paperclip size={12} aria-hidden="true" />{files}<span className="sr-only"> {files === 1 ? 'anexo' : 'anexos'}</span></b>}</span>
          </button>
          {!locked && <button type="button" className="offer-item-tab-remove" aria-label={`Remover o item ${index + 1}`} title="Remover item" onClick={() => onRemove(item, index)}><X size={14} aria-hidden="true" /></button>}
        </div>
      })}
      {canAdd && <button type="button" className="offer-items-add-card" onClick={onAdd}><Plus size={15} aria-hidden="true" />Adicionar item</button>}
      {!locked && <p className="offer-items-progress">{filled === list.length ? <>Fazer proposta liberado<strong>os {list.length} itens estão preenchidos</strong></> : <>Fazer proposta libera<strong>com os {list.length} itens preenchidos</strong></>}</p>}
    </div>
    {addBlocked && !locked && <small className="offer-items-blocked">{addBlocked}</small>}
  </section>
}

// "Valor de cada item" on the proposal: the cost of each item and its value in the option chosen (same % and discount).
export function ItemValuesTable({ offer, option, printedShares = null }) {
  const list = offerItemList(offer)
  const shares = printedShares && printedShares.length === list.length ? printedShares : proposalItemShares(offer, { margin: option.margin, discount: option.discount })
  const totalCost = list.reduce((total, item) => { const costs = proposalCosts(item.resources || {}); return total + costs.materials + costs.labor }, 0)
  const totalValue = shares.reduce((total, share) => total + share.osValue, 0)
  return <section className="proposal-item-values" aria-label="Valor de cada item">
    <h2>Valor de cada item</h2>
    <div className="proposal-item-values-table" role="table">
      <div role="row" className="proposal-item-values-head"><span role="columnheader">Item</span><span role="columnheader">Quantidade</span><span role="columnheader">Custo (materiais + mão de obra)</span><span role="columnheader">Valor na opção escolhida ({option.key} · {String(Number(option.margin)).replace('.', ',')}%)</span><span role="columnheader">Valor por unidade</span></div>
      {list.map((item, index) => {
        const costs = proposalCosts(item.resources || {}), value = shares[index]?.osValue || 0
        return <div role="row" key={item.id}><strong role="cell">{index + 1} · {upper(item.service)}</strong><span role="cell">{quantityText(item, { short: true })}</span><span role="cell">{brl(costs.materials + costs.labor)}</span><b role="cell">{brl(value)}</b><span role="cell">{brl(value / (Number(item.quantity) || 1))}</span></div>
      })}
      <div role="row" className="proposal-item-values-total"><strong role="cell">Total da proposta</strong><strong role="cell">{quantityTotalText(list)}</strong><strong role="cell">{brl(totalCost)}</strong><strong role="cell">{brl(totalValue)}</strong><span role="cell" /></div>
    </div>
    <p>As opções A, B, C e D somam os itens. A margem e o desconto da opção escolhida valem para todos os itens; o PDF (modelo B) sai com uma linha por item.</p>
  </section>
}

// "Quais itens o cliente aprovou?" in the acceptance: the items still without OS, all checked at first.
// `shares`: the value of each item in another quote, chosen in the acceptance.
export function ApprovedItemsPicker({ offer, checked, onChange, shares: chosenShares = null }) {
  const list = offerItemList(offer), pending = list.filter((item) => !item.orderCode)
  const shares = chosenShares || (Array.isArray(offer.proposal?.items) ? offer.proposal.items : [])
  const valueOf = (item) => shares.find((share) => share.id === item.id)?.osValue ?? 0
  const approved = pending.filter((item) => checked.includes(item.id))
  const done = list.filter((item) => item.orderCode)
  return <div className="offer-approved-items">
    <h3>Quais itens o cliente aprovou?</h3>
    {done.length > 0 && <p className="payable-hint">Já aceitos: {done.map((item) => `${upper(item.service)} (${item.orderCode})`).join(', ')}.</p>}
    <div className="offer-approved-table" role="table">
      <div role="row" className="offer-approved-head"><span role="columnheader" /><span role="columnheader">Item</span><span role="columnheader">Qtd.</span><span role="columnheader">Valor</span><span role="columnheader">Ao aceitar</span></div>
      {pending.map((item) => {
        const index = list.indexOf(item), on = checked.includes(item.id)
        return <label role="row" key={item.id} className={on ? undefined : 'offer-approved-off'}><span role="cell"><input type="checkbox" checked={on} aria-label={`Item ${index + 1} aprovado`} onChange={(event) => onChange(event.target.checked ? [...checked, item.id] : checked.filter((id) => id !== item.id))} /></span><strong role="cell">{index + 1} · {upper(item.service)}</strong><span role="cell">{quantityText(item, { short: true })}</span><span role="cell">{brl(valueOf(item))}</span><span role="cell"><em className={`offer-item-chip${on ? ' offer-item-chip--os' : ''}`}>{on ? 'Gera OS' : 'Fica “Não aprovado”'}</em></span></label>
      })}
      <div role="row" className="offer-approved-total"><span role="cell" /><strong role="cell">Aprovado: {approved.length} de {pending.length} {pending.length === 1 ? 'item' : 'itens'}{approved.length > 0 && <small>{quantityTotalText(approved)}</small>}</strong><span role="cell" /><strong role="cell">{brl(approved.reduce((total, item) => total + valueOf(item), 0))}</strong><span role="cell" /></div>
    </div>
  </div>
}

// "Ver OS (N)" of an offer with several OS: which one to open. The items not approved are listed too, without a link.
export function OfferOrdersModal({ offer, onSelect, onClose }) {
  const list = offerItemList(offer)
  return <PayableModal title="Qual OS deseja ver?" onClose={onClose} footer={<button className="admin-tool-button" type="button" onClick={onClose}>Fechar</button>}>
    <p><strong>{offer.code} · {itemCount(offer)} itens · {upper(offer.company)}</strong></p>
    <div className="offer-orders-choice" role="list">
      {list.map((item, index) => item.orderCode
        ? <button type="button" role="listitem" className="offer-orders-choice-row" key={item.id} onClick={() => onSelect(item.orderCode)}><strong>{item.orderCode}</strong><span>Item {index + 1} · {upper(item.service)} · {quantityText(item, { short: true })}</span><em className="offer-item-chip offer-item-chip--os">Ver OS</em></button>
        : <div role="listitem" className="offer-orders-choice-row offer-orders-choice-row--off" key={item.id}><strong>Sem OS</strong><span>Item {index + 1} · {upper(item.service)} · {quantityText(item, { short: true })}</span><em className="offer-item-chip">Não aprovado</em></div>)}
    </div>
  </PayableModal>
}
