import { useEffect, useId, useState } from 'react'
import { ArrowRightLeft, CalendarClock, Check, Info, Pencil, Plus, Power, Save, Search, Trash2, Undo2 } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { ConfirmAction } from './PayablesScreen.jsx'
import BankSelect from './BankSelect.jsx'
import MoneyInput from './MoneyInput.jsx'
import { LimitMeter } from './CardCharts.jsx'
import { cardName } from './CardField.jsx'
import { FilterChips, FilterToggle, FilterWindow, FiltersButton, MultiChoice } from './FilterWindow.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { clearPurchaseFilter, describePurchaseFilters, emptyPurchaseFilters, installmentText, matchesPurchase, purchaseAuthors, purchaseChoices, purchaseColumns, purchaseFiltersProblem, purchaseLists, purchaseSituations, searchPurchases } from './cardPurchases.js'
import { dateLabel, decimal, money, payableRequest } from './payablesApi.js'
import { upper } from './displayCase.js'
import { settlementMethods, todayBahia } from '../server/payableRules.js'
import { CARD_NAME_MAX, INVOICE_METHODS, expiryLabel, invoiceDueDate, invoiceFor, invoiceLabel, invoiceStates, shiftInvoice } from '../server/cardRules.js'

// The windows of Cartões: the cards themselves (Gerenciar cartões), one invoice, its payment and what can be corrected in it.
const purchases = (count) => `${count} ${count === 1 ? 'compra' : 'compras'}`
const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const stateClass = { paid: 'paid', overdue: 'overdue', closed: 'soon', open: 'pending', future: 'inactive' }
export const InvoiceState = ({ state }) => <span className={`payable-status payable-status--${stateClass[state]}`}><strong>{invoiceStates[state]}</strong></span>

// A form of a window: the server answers with the whole screen updated; the error stays in the window.
function useSending(onDone) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function send(task) { setBusy(true); setError(''); try { await onDone(await task()) } catch (caught) { setError(caught.message); setBusy(false) } }
  return { busy, error, send }
}
const Footer = ({ form, busy, disabled, label, icon: Icon = Check, onClose, children }) => <>{children}<button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="submit" form={form} className="admin-tool-button admin-tool-button--primary" disabled={busy || disabled}><Icon size={16} />{busy ? 'Salvando...' : label}</button></>

function CardForm({ source, onClose, onSaved }) {
  const id = useId(), today = todayBahia(), thisYear = Number(today.slice(0, 4))
  const [draft, setDraft] = useState(source ? { ...source, limit: decimal(source.limitCents), bankId: source.bankId || '' } : { name: '', last4: '', expiryMonth: '', expiryYear: '', closingDay: '', paymentDay: '', limit: '', bankId: '' })
  const { busy, error, send } = useSending(onSaved), set = (key) => (event) => setDraft({ ...draft, [key]: event.target.value }), digits = (key, size) => (event) => setDraft({ ...draft, [key]: event.target.value.replace(/\D/g, '').slice(0, size) })
  const isDay = (value) => Number(value) >= 1 && Number(value) <= 31, days = isDay(draft.closingDay) && isDay(draft.paymentDay) ? { closingDay: Number(draft.closingDay), paymentDay: Number(draft.paymentDay), closings: source?.closings } : null
  const changedDays = source && days && (days.closingDay !== source.closingDay || days.paymentDay !== source.paymentDay), sample = days && invoiceFor(days, today)
  const years = Array.from({ length: 16 }, (_, index) => thisYear + index), yearList = draft.expiryYear && !years.includes(Number(draft.expiryYear)) ? [Number(draft.expiryYear), ...years] : years
  const fields = () => ({ name: draft.name, last4: draft.last4, expiryMonth: draft.expiryMonth, expiryYear: draft.expiryYear, closingDay: draft.closingDay, paymentDay: draft.paymentDay, limit: draft.limit, bankId: draft.bankId })
  return <PayableModal title={source ? `Editar ${upper(source.name)}` : 'Novo cartão'} busy={busy} onClose={onClose} footer={<Footer form={id} busy={busy} icon={Save} label="Salvar cartão" onClose={onClose} />}>
    <form id={id} className="payable-form card-form" onSubmit={(event) => { event.preventDefault(); send(() => payableRequest(source ? `/credit-cards/${source.id}` : '/credit-cards', source ? 'PUT' : 'POST', fields())) }}><fieldset disabled={busy}>
      <label className="card-form-wide">Nome do cartão<input required autoFocus maxLength={CARD_NAME_MAX} placeholder="Nubank Gustavo" value={draft.name} onChange={set('name')} /></label>
      <label>4 últimos dígitos<input required inputMode="numeric" pattern="[0-9]{4}" title="Informe os 4 últimos dígitos do cartão" value={draft.last4} onChange={digits('last4', 4)} /></label>
      <label>Limite<MoneyInput aria-label="Limite" required positive value={draft.limit} onChange={(limit) => setDraft({ ...draft, limit })} /></label>
      <label>Mês de expiração<select required value={draft.expiryMonth} onChange={set('expiryMonth')}><option value="">Selecione</option>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{String(index + 1).padStart(2, '0')}</option>)}</select></label>
      <label>Ano de expiração<select required value={draft.expiryYear} onChange={set('expiryYear')}><option value="">Selecione</option>{yearList.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
      <label>Dia de fechamento<input type="number" required min={1} max={31} value={draft.closingDay} onChange={digits('closingDay', 2)} /></label>
      <label>Dia de pagamento<input type="number" required min={1} max={31} value={draft.paymentDay} onChange={digits('paymentDay', 2)} /></label>
      <BankSelect className="card-form-wide" value={draft.bankId} onChange={(bankId) => setDraft({ ...draft, bankId })} />
      {days && <p className="payable-muted card-form-wide">As compras do dia {days.closingDay} em diante entram na fatura seguinte. Uma compra de hoje entra na fatura {invoiceLabel(sample)}, com pagamento em {dateLabel(invoiceDueDate(days, sample))}.</p>}
      {changedDays && source.openCount > 0 && <p className="card-warning card-form-wide" role="status">As compras em aberto deste cartão acompanham os novos dias. As faturas pagas não mudam.</p>}
      {error && <p className="admin-tool-error card-form-wide" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

const eventLabels = { created: 'Cartão cadastrado', edited: 'Cartão alterado', deactivated: 'Cartão desativado', reactivated: 'Cartão reativado', deleted: 'Cartão removido', closing_changed: 'Fechamento alterado', invoice_paid: 'Fatura paga', invoice_reversed: 'Pagamento estornado', moved: 'Compra movida' }
function CardHistory({ card, onClose }) {
  const [items, setItems] = useState(null), [error, setError] = useState('')
  useEffect(() => { let active = true; payableRequest(`/credit-cards/${card.id}/history`).then((result) => { if (active) setItems(result.items) }).catch((caught) => { if (active) setError(caught.message) }); return () => { active = false } }, [card.id])
  return <PayableModal title={`Histórico · ${upper(card.name)}`} onClose={onClose}>{error && <p className="admin-tool-error" role="alert">{error}</p>}{!items ? !error && <p>Carregando...</p> : <ol className="payable-history">{items.map((item, index) => <li key={item.id || index}><div><strong>{eventLabels[item.type] || item.type}</strong></div><small>{moment(item.at)} · {item.userName}</small>{item.text && <p>{item.text}</p>}</li>)}</ol>}</PayableModal>
}

export function CardsManager({ cards, onChanged, onClose }) {
  const [form, setForm] = useState(null), [confirm, setConfirm] = useState(null), [history, setHistory] = useState(null)
  // Without any card, the form opens right away: after this window, so it stays on top of it.
  useEffect(() => { if (!cards.length) setForm({}) }, [])
  const closeForm = () => { setForm(null); if (!cards.length) onClose() }
  const activation = (card) => setConfirm({ title: card.inactive ? 'Reativar cartão' : 'Desativar cartão', text: card.inactive ? `${cardName(card)} volta a aparecer nas contas a pagar.` : `${cardName(card)} deixa de aparecer nas outras partes do sistema.${card.openCount ? ` As faturas em aberto (${purchases(card.openCount)}) continuam em Cartões até o pagamento.` : ''}`, onConfirm: async () => { onChanged(await payableRequest(`/credit-cards/${card.id}/activation`, 'POST', { inactive: !card.inactive })); setConfirm(null) } })
  const remove = (card) => setConfirm({ title: 'Remover cartão', text: `Remover ${cardName(card)}? O cartão não tem lançamentos.`, onConfirm: async () => { onChanged(await payableRequest(`/credit-cards/${card.id}`, 'DELETE')); setConfirm(null) } })
  return <PayableModal title="Gerenciar cartões" wide onClose={onClose} footer={<button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => setForm({})}><Plus size={16} />Novo cartão</button>}>
    {!cards.length ? <p className="payable-muted">Nenhum cartão cadastrado.</p> : <ul className="cards-list">{cards.map((card) => <li key={card.id} className={card.inactive ? 'cards-list-off' : undefined}>
      <div className="cards-list-name"><strong>{upper(card.name)}{card.inactive ? <span className="card-badge">Desativado</span> : card.expired && <span className="card-badge card-badge--alert">Expirado</span>}</strong><small>Final {card.last4} · expira em {expiryLabel(card)}{card.bankName ? ` · ${card.bankName}` : ''}</small></div>
      <div className="cards-list-actions">
        <button type="button" className="payable-icon" title="Histórico" aria-label={`Histórico de ${card.name}`} onClick={() => setHistory(card)}><Info size={17} /></button>
        <button type="button" className="payable-icon" title="Editar" aria-label={`Editar ${card.name}`} onClick={() => setForm({ source: card })}><Pencil size={16} /></button>
        <button type="button" className="payable-icon" title={card.inactive ? 'Reativar' : 'Desativar'} aria-label={`${card.inactive ? 'Reativar' : 'Desativar'} ${card.name}`} onClick={() => activation(card)}><Power size={16} /></button>
        <button type="button" className="payable-icon payable-danger" title={card.count ? 'Cartão com lançamentos: pode ser desativado, não removido.' : 'Remover'} aria-label={`Remover ${card.name}`} disabled={card.count > 0} onClick={() => remove(card)}><Trash2 size={16} /></button>
      </div>
      <dl className="cards-list-facts">{[['Fechamento', `Dia ${card.closingDay}`], ['Pagamento', `Dia ${card.paymentDay}`], ['Limite', money(card.limitCents)], ['Disponível', `${card.availableCents < 0 ? '−\u00a0' : ''}${money(Math.abs(card.availableCents))}`]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <LimitMeter usedCents={card.usedCents} limitCents={card.limitCents} /></li>)}</ul>}
    {form && <CardForm source={form.source} onClose={closeForm} onSaved={(result) => { onChanged(result); setForm(null) }} />}
    {confirm && <ConfirmAction title={confirm.title} onClose={() => setConfirm(null)} onConfirm={confirm.onConfirm}><p>{confirm.text}</p></ConfirmAction>}
    {history && <CardHistory card={history} onClose={() => setHistory(null)} />}
  </PayableModal>
}

export function PayInvoiceModal({ invoice, card, onClose, onPaid }) {
  const id = useId(), today = todayBahia(), [draft, setDraft] = useState({ date: today, method: 'boleto', bankId: card.bankId || '' }), { busy, error, send } = useSending(onPaid)
  return <PayableModal title={`Pagar fatura ${invoiceLabel(invoice.month)}`} busy={busy} onClose={onClose} footer={<Footer form={id} busy={busy} label="Confirmar pagamento" onClose={onClose} />}>
    <form id={id} className="payable-form" onSubmit={(event) => { event.preventDefault(); send(() => payableRequest(`/credit-cards/${card.id}/invoices/${invoice.month}/pay`, 'POST', { ...draft, totalCents: invoice.openCents })) }}><fieldset disabled={busy}>
      <div className="payable-final"><span>{cardName(card)} · {purchases(invoice.openCount)}</span><strong>{money(invoice.openCents)}</strong></div>
      <p className="payable-muted">{invoice.openCount === 1 ? 'A compra da fatura é baixada' : 'Todas as compras da fatura são baixadas'} pelo valor integral, em um lote.</p>
      {['open', 'future'].includes(invoice.state) && <p className="card-warning" role="status">Esta fatura fecha em {dateLabel(invoice.closing)}. As compras lançadas depois do pagamento ficam em aberto.</p>}
      <label>Data do pagamento<input type="date" required max={today} value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
      <label>Forma de pagamento<select aria-label="Forma de pagamento" value={draft.method} onChange={(event) => setDraft({ ...draft, method: event.target.value })}>{INVOICE_METHODS.map((key) => <option key={key} value={key}>{settlementMethods[key]}</option>)}</select></label>
      <BankSelect value={draft.bankId} onChange={(bankId) => setDraft({ ...draft, bankId })} />
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

// The bank sometimes closes an invoice on another day: the open purchases follow the new date.
function ClosingModal({ invoice, card, onClose, onSaved }) {
  const id = useId(), [date, setDate] = useState(invoice.closing), { busy, error, send } = useSending(onSaved)
  const save = (value) => send(() => payableRequest(`/credit-cards/${card.id}/invoices/${invoice.month}/closing`, 'PUT', { date: value }))
  return <PayableModal title={`Fechamento da fatura ${invoiceLabel(invoice.month)}`} busy={busy} onClose={onClose} footer={<Footer form={id} busy={busy} disabled={date === invoice.closing} label="Salvar" onClose={onClose}>{invoice.closingAdjusted && <button type="button" className="admin-tool-button" disabled={busy} onClick={() => save(null)}><Undo2 size={15} />Usar o dia do cartão</button>}</Footer>}>
    <form id={id} className="payable-form" onSubmit={(event) => { event.preventDefault(); save(date) }}><fieldset disabled={busy}>
      <label>Data de fechamento<input type="date" required max={invoice.dueDate} value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <p className="payable-muted">Pelo cadastro do cartão, o fechamento é em {dateLabel(invoice.regularClosing)}. As compras em aberto são distribuídas pela nova data, exceto as que foram movidas para outra fatura.</p>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

function MoveModal({ row, card, rows, onClose, onSaved }) {
  const id = useId(), following = row.groupId && row.kind === 'installment' ? rows.filter((item) => item.groupId === row.groupId && !item.paidOn && item.installmentNumber > row.installmentNumber).length : 0
  const [invoice, setInvoice] = useState(shiftInvoice(row.cardInvoice, 1)), [all, setAll] = useState(following > 0), { busy, error, send } = useSending(onSaved)
  const options = Array.from({ length: 16 }, (_, index) => shiftInvoice(row.cardInvoice, index - 3)).filter((month) => month !== row.cardInvoice)
  return <PayableModal title={`Mover ${row.id}`} busy={busy} onClose={onClose} footer={<Footer form={id} busy={busy} icon={ArrowRightLeft} label="Mover compra" onClose={onClose} />}>
    <form id={id} className="payable-form" onSubmit={(event) => { event.preventDefault(); send(() => payableRequest(`/credit-cards/${card.id}/move`, 'POST', { ids: [row.id], invoice, following: all && following > 0 })) }}><fieldset disabled={busy}>
      <p className="payable-muted">{row.supplierName} · {money(row.valueCents)} · fatura {invoiceLabel(row.cardInvoice)}</p>
      <label>Nova fatura<select aria-label="Nova fatura" value={invoice} onChange={(event) => setInvoice(event.target.value)}>{options.map((month) => <option key={month} value={month}>{invoiceLabel(month)} · pagamento em {dateLabel(invoiceDueDate(card, month))}</option>)}</select></label>
      {following > 0 && <label className="card-check"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} /><span>Mover também {following === 1 ? 'a parcela seguinte' : `as ${following} parcelas seguintes`}</span></label>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}

function PurchaseFilters({ choices, filters, preview, onApply, onClose }) {
  const [draft, setDraft] = useState(filters), problem = purchaseFiltersProblem(draft), put = (key, value) => setDraft({ ...draft, [key]: value }), set = (key) => (event) => put(key, event.target.value)
  const lists = (rows) => <div className="work-filter-lists card-purchase-lists">{rows.map(([key, label, every]) => <MultiChoice key={key} label={label} all={every} options={choices[key]} value={draft[key]} onChange={(value) => put(key, value)} />)}</div>
  return <FilterWindow description="Compras desta fatura. Os campos em branco não filtram." problem={problem} preview={problem ? null : preview(draft)} onClose={onClose} onApply={() => onApply(draft)} onClear={() => setDraft(emptyPurchaseFilters())}>
    <section className="work-filters-section"><h3>Fornecedor, classificação e tipo</h3>{lists(purchaseLists)}</section>
    <section className="work-filters-section"><h3>Emissão e valor</h3><div className="card-purchase-ranges">
      <label className="work-filter-field">Emissão de<input type="date" value={draft.start} onChange={set('start')} /></label><label className="work-filter-field">Emissão até<input type="date" value={draft.end} min={draft.start || undefined} onChange={set('end')} /></label>
      <label className="work-filter-field">Valor mínimo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMin} onChange={set('valueMin')} /></label><label className="work-filter-field">Valor máximo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMax} onChange={set('valueMax')} /></label>
    </div></section>
    <section className="work-filters-section"><h3>Situação</h3><FilterToggle className="card-purchase-situation" label="Situação" options={purchaseSituations} value={draft.situation} onChange={(value) => put('situation', value)} /></section>
    <section className="work-filters-section"><h3>Lançamento e alteração</h3>{lists(purchaseAuthors)}</section>
  </FilterWindow>
}

// The purchases of the invoice: the titles order them, and the search and "Filtros" stay on the line of the title.
function InvoicePurchases({ rows, query, onQuery, filters, choices, onFilters, onFiltering, onOpen, onMove }) {
  const latest = [...rows].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.id.localeCompare(a.id)), chips = describePurchaseFilters(filters, choices)
  const list = useTableSort(searchPurchases(latest.filter((row) => matchesPurchase(row, filters)), query), purchaseColumns), shown = list.rows.length, total = money(list.rows.reduce((sum, row) => sum + row.valueCents, 0))
  return <section className="card-purchases" aria-label="Compras">
    <header><h3>Compras</h3><span className="registry-count" role="status">{shown === rows.length ? purchases(shown) : `${shown} de ${purchases(rows.length)} · ${total}`}</span>
      {rows.length > 0 && <div className="card-purchases-tools"><label className="card-purchases-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Buscar compras" placeholder="Buscar conta, fornecedor, parcela ou valor" value={query} onChange={(event) => onQuery(event.target.value)} /></label><FiltersButton count={chips.length} onClick={onFiltering} /></div>}</header>
    <FilterChips chips={chips} onRemove={(key) => onFilters(clearPurchaseFilter(filters, key))} onClear={() => onFilters(emptyPurchaseFilters())} />
    {!rows.length ? <p className="payable-muted">Nenhuma compra nesta fatura.</p> : <div className="payable-table-scroll"><table className="payable-table card-table card-purchases-table"><thead><tr>{purchaseColumns.map((column) => <SortHeader key={column.key} column={column} list={list} className={column.key === 'value' ? 'treasury-value' : undefined} />)}<th className="card-actions-col"><span className="sr-only">Ações</span></th></tr></thead><tbody>
      {list.rows.map((row) => <tr key={row.id} tabIndex={0} onClick={() => onOpen(row.id)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(row.id) }}>
        <td className="payable-id">{row.id}</td><td data-label="Emissão" className="card-purchase-day">{dateLabel(row.issueDate)}</td><td data-label="Fornecedor" className="card-purchase-supplier">{row.supplierName}</td>
        <td data-label="Descrição" className="card-purchase-text">{row.description || '—'}{row.documentNumber && <small>Documento {row.documentNumber}</small>}</td><td data-label="Classificação" className="card-purchase-text">{row.classificationName || '—'}</td><td data-label="Parcela" className="card-purchase-part">{installmentText(row) || '—'}</td>
        <td data-label="Valor" className="treasury-value">{money(row.valueCents)}</td><td className="card-actions-col" onClick={(event) => event.stopPropagation()}>{row.paidOn ? <span className="payable-status payable-status--paid"><strong>Paga</strong></span> : <button type="button" className="payable-icon" title="Mover para outra fatura" aria-label={`Mover ${row.id} para outra fatura`} onClick={() => onMove(row)}><ArrowRightLeft size={16} /><span className="card-move-label">Mover para outra fatura</span></button>}</td></tr>)}
      {!shown && <tr><td colSpan={purchaseColumns.length + 1} className="payable-empty">Nenhuma compra encontrada.</td></tr>}</tbody></table></div>}
  </section>
}

export function InvoiceModal({ invoice, card, rows, all, onChanged, onPay, onOpenAccount, onClose }) {
  const [closing, setClosing] = useState(false), [moving, setMoving] = useState(null), [reversing, setReversing] = useState(null), [notice, setNotice] = useState('')
  const [query, setQuery] = useState(''), [filters, setFilters] = useState(emptyPurchaseFilters), [filtering, setFiltering] = useState(false), choices = purchaseChoices(rows)
  const preview = (draft) => `Mostrando ${searchPurchases(rows.filter((row) => matchesPurchase(row, draft)), query).length} de ${purchases(rows.length)}`
  const told = (result, text) => { onChanged(result); setNotice(text) }, moved = (count) => count ? `${purchases(count)} ${count === 1 ? 'mudou' : 'mudaram'} de fatura.` : ''
  const paid = invoice.payments.length > 0
  return <><PayableModal title={`Fatura ${invoiceLabel(invoice.month)} · ${upper(card.name)}`} wide className="card-invoice-modal" onClose={onClose} footer={<div className="payable-detail-actions"><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={!invoice.openCents} onClick={onPay}><Check size={15} />Pagar fatura</button><button type="button" className="admin-tool-button" disabled={paid} title={paid ? 'Fatura com pagamento: o fechamento não muda.' : undefined} onClick={() => setClosing(true)}><CalendarClock size={15} />Ajustar fechamento</button></div>}>
    {notice && <p className="bank-notice" role="status">{notice}</p>}
    <section><dl className="lot-summary">{[['Total da fatura', invoice.totalCents], ['Em aberto', invoice.openCents], ['Pago', invoice.paidCents]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
      <dl className="payable-facts">{[['Situação', <InvoiceState state={invoice.state} />], ['Cartão', cardName(card)], ['Fechamento', `${dateLabel(invoice.closing)}${invoice.closingAdjusted ? ' (ajustado)' : ''}`], ['Pagamento', dateLabel(invoice.dueDate)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
    {paid && <section><h3>Pagamentos</h3><ul className="lot-items">{invoice.payments.map((item) => <li key={item.lot?.id || 'alone'}><span className="lot-item-text"><strong>{dateLabel(item.date)} · {settlementMethods[item.method]}{item.lot ? ` · Lote ${item.lot.number}` : ''}</strong><small>{purchases(item.count)}{item.bankName ? ` · ${item.bankName}` : ''}</small></span><span className="lot-item-value">{money(item.totalCents)}</span>{item.lot && <button type="button" className="admin-tool-button" onClick={() => setReversing(item)}><Undo2 size={14} />Estornar</button>}</li>)}</ul></section>}
    <InvoicePurchases rows={rows} query={query} onQuery={setQuery} filters={filters} choices={choices} onFilters={setFilters} onFiltering={() => setFiltering(true)} onOpen={onOpenAccount} onMove={setMoving} />
    {closing && <ClosingModal invoice={invoice} card={card} onClose={() => setClosing(false)} onSaved={(result) => { setClosing(false); told(result, `Fechamento alterado. ${moved(result.moved)}`.trim()) }} />}
    {moving && <MoveModal row={moving} card={card} rows={all} onClose={() => setMoving(null)} onSaved={(result) => { setMoving(null); told(result, moved(result.moved)) }} />}
    {reversing && <ConfirmAction title="Estornar pagamento da fatura" reasonRequired onClose={() => setReversing(null)} onConfirm={async (reason) => { const result = await payableRequest(`/credit-cards/${card.id}/invoices/${invoice.month}/reverse`, 'POST', { lotId: reversing.lot.id, reason }); setReversing(null); told(result, `Pagamento estornado: ${purchases(result.count)} em aberto novamente.`) }}><p>{purchases(reversing.count)} ({money(reversing.totalCents)}) {reversing.count === 1 ? 'volta' : 'voltam'} a ficar em aberto.</p></ConfirmAction>}
  </PayableModal>
    {filtering && <PurchaseFilters choices={choices} filters={filters} preview={preview} onClose={() => setFiltering(false)} onApply={(value) => { setFilters(value); setFiltering(false) }} />}
  </>
}
