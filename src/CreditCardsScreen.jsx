import { useEffect, useState } from 'react'
import { ChevronRight, CreditCard, Settings2, WalletMinimal } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import FinanceExport from './FinanceExport.jsx'
import PayableDetails from './PayableDetails.jsx'
import { ConfirmAction } from './PayablesScreen.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { ClassificationChart, LimitMeter, SpendingChart } from './CardCharts.jsx'
import { CardsManager, InvoiceModal, InvoiceState, PayInvoiceModal } from './CardModals.jsx'
import { cardTotals, spendingByClassification, spendingByInvoice } from './cardAnalytics.js'
import { cardsReport } from './financeReports.js'
import { downloadPayables, dateLabel, money, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useSavedState } from './savedListState.js'
import { upper } from './displayCase.js'
import { expiryLabel, invoiceFor, invoiceLabel } from '../server/cardRules.js'
import './payables.css'
import './creditCards.css'

// Gestão Financeira › Cartões (2026-12-18): the credit cards of the company. The purchases are accounts payable with a card
// (chosen below the due date), so nothing is posted here: the screen shows the invoices, pays them whole and keeps the cards.
const SCREEN = 'credit-cards'
const filters = [['pending', 'A pagar'], ['future', 'Futuras'], ['paid', 'Pagas'], ['all', 'Todas']]
const inFilter = (invoice, filter) => filter === 'all' || (filter === 'pending' ? ['open', 'closed', 'overdue'].includes(invoice.state) : invoice.state === filter)
const purchases = (count) => `${count} ${count === 1 ? 'compra' : 'compras'}`
const openedFromBell = () => { try { return JSON.parse(sessionStorage.getItem('gmac-card-open')) } catch { return null } }

function CardTile({ selected, onClick, title, detail, usedCents, limitCents, badge }) {
  return <button type="button" className="card-tile" aria-pressed={selected} onClick={onClick}>
    <span className="card-tile-name"><strong>{title}</strong>{badge}</span><small>{detail}</small>
    <LimitMeter usedCents={usedCents} limitCents={limitCents} />
    <span className="card-tile-limit">{money(usedCents)} de {money(limitCents)}</span>
  </button>
}

export default function CreditCardsScreen(props) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [cardId, setCardId] = useSavedState(SCREEN, 'card', ''), [filter, setFilter] = useSavedState(SCREEN, 'filter', 'pending'), [month, setMonth] = useState(null)
  const [managing, setManaging] = useState(false), [opened, setOpened] = useState(null), [paying, setPaying] = useState(null), [detailId, setDetailId] = useState(''), [recurring, setRecurring] = useState([])
  const [read] = useState(() => latestOnly(() => payableRequest('/credit-cards')))
  const load = () => read((result) => { setData(result); setError('') }).catch((caught) => setError(caught.message))
  useEffect(() => { load(); return pollWhileVisible(load, 20000, ['finance']) }, [])
  // A notice of the bell opens its invoice.
  useEffect(() => {
    const open = () => { const target = openedFromBell(); sessionStorage.removeItem('gmac-card-open'); if (!target) return; setCardId(target.cardId); setOpened(target.month ? target : null) }
    open(); window.addEventListener('gmac-card-open', open)
    return () => window.removeEventListener('gmac-card-open', open)
  }, [])

  // A deactivated card only shows while it has something to pay; its past purchases stay in the totals of all the cards.
  const cards = (data?.cards || []).filter((item) => !item.inactive || item.openCount), card = cards.find((item) => item.id === cardId) || null
  const shown = card ? [card] : cards, shownIds = new Set(shown.map((item) => item.id))
  const invoices = (data?.invoices || []).filter((item) => shownIds.has(item.cardId)), bought = (data?.purchases || []).filter((item) => !card || item.cardId === card.id)
  const totals = cardTotals(shown, invoices), [next] = totals.next, everything = cardTotals(cards, data?.invoices || [])
  const current = shown.length ? shown.map((item) => invoiceFor(item, data.today)).sort().at(-1) : null
  const evolution = current ? spendingByInvoice(bought, current) : [], months = [...new Set(bought.map((row) => row.cardInvoice))].sort().reverse()
  // The classifications start at the invoice of the moment; without purchases in it, they show the whole period.
  const period = month === null ? (months.includes(current) ? current : '') : months.includes(month) ? month : '', inPeriod = period ? bought.filter((row) => row.cardInvoice === period) : bought
  const cardById = new Map((data?.cards || []).map((item) => [item.id, item])), nameOf = (invoice) => upper(cardById.get(invoice.cardId)?.name)
  const columns = [
    { key: 'month', label: 'Fatura', value: (row) => row.month }, ...(card ? [] : [{ key: 'card', label: 'Cartão', value: nameOf }]),
    { key: 'closing', label: 'Fechamento', value: (row) => row.closing }, { key: 'due', label: 'Pagamento', value: (row) => row.dueDate },
    { key: 'count', label: 'Compras', value: (row) => row.count }, { key: 'total', label: 'Valor', value: (row) => row.totalCents }, { key: 'state', label: 'Situação', value: (row) => row.state },
  ]
  // What is to pay reads from the nearest payment; what was paid, from the latest one.
  const backwards = ['paid', 'all'].includes(filter) ? -1 : 1
  const rows = invoices.filter((invoice) => inFilter(invoice, filter)).sort((a, b) => backwards * a.dueDate.localeCompare(b.dueDate) || nameOf(a).localeCompare(nameOf(b), 'pt-BR'))
  const list = useTableSort(rows, columns, null, SCREEN)
  const invoiceOf = (key) => key && (data?.invoices || []).find((item) => item.cardId === key.cardId && item.month === key.month)
  const openedInvoice = invoiceOf(opened), payingInvoice = invoiceOf(paying)
  // What a window changed: the notice of a payment made before may not be true anymore.
  const apply = (result) => { setData(result); setNotice('') }
  // The notice is on top of the screen, and the invoice may have been paid from the end of the list.
  const paid = (result) => {
    setData(result); setPaying(null); setOpened(null); setNotice(`Fatura ${invoiceLabel(paying.month)} paga: ${purchases(result.count)}, ${money(result.totalCents)}, no Lote ${result.lot.number}.`); window.scrollTo({ top: 0, behavior: 'smooth' })
    // The subscriptions of the invoice without the next account: the same offer Contas a Pagar makes after "Dar baixa".
    setRecurring(data.purchases.filter((row) => row.cardId === paying.cardId && row.cardInvoice === paying.month && !row.paidOn && row.kind === 'recurring' && !(row.seriesId && result.purchases.some((other) => other.seriesId === row.seriesId && other.dueDate > row.dueDate))))
  }

  function accountAction(key, detail) {
    if (key === 'open') return setDetailId(detail.item.id)
    if (key === 'pdf') return downloadPayables({ format: 'pdf', filters: {}, id: detail.item.id }).catch((caught) => setError(caught.message))
    // Editing and the other actions are the ones of Contas a Pagar, with the account open there.
    sessionStorage.setItem('gmac-payable-open', detail.item.id); props.navigationProps.onNavigate('Contas a Pagar')
  }
  async function nextRecurring() { sessionStorage.setItem('gmac-payable-recurrences', JSON.stringify(recurring.map((row) => row.id))); props.navigationProps.onNavigate('Contas a Pagar') }
  const report = (variant) => cardsReport(variant, { cards: shown, card, invoices: [...invoices].sort((a, b) => a.month.localeCompare(b.month)), purchases: bought, names: cardById, classifications: spendingByClassification(inPeriod), period })

  return <AdminWorkspace {...props} title="Cartões">
    <div className="payable-heading-actions">{cards.length > 0 && <FinanceExport onError={setError} build={report} />}<button type="button" className="admin-tool-button admin-tool-button--primary" disabled={!data} onClick={() => setManaging(true)}><Settings2 size={17} />Gerenciar cartões</button></div>
    {error && <p className="admin-tool-error" role="alert">{error}<button type="button" className="admin-tool-button" onClick={load}>Tentar novamente</button></p>}
    {notice && <p className="bank-notice" role="status">{notice}</p>}
    {!data ? !error && <p>Carregando...</p> : !cards.length ? <div className="card-empty"><WalletMinimal size={34} strokeWidth={1.5} aria-hidden="true" /><h2>{data.cards.length ? 'Nenhum cartão ativo' : 'Nenhum cartão cadastrado'}</h2><p>Depois do cadastro, o cartão pode ser escolhido em cada conta a pagar, logo abaixo do vencimento.</p><button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => setManaging(true)}><CreditCard size={16} />{data.cards.length ? 'Ver cartões' : 'Cadastrar cartão'}</button></div>
      : <div className="cards-layout">
        <div className="card-tiles" role="group" aria-label="Cartão">
          {cards.length > 1 && <CardTile selected={!card} onClick={() => setCardId('')} title="TODOS OS CARTÕES" detail={`${cards.length} cartões`} usedCents={everything.usedCents} limitCents={everything.limitCents} />}
          {cards.map((item) => <CardTile key={item.id} selected={card?.id === item.id || cards.length === 1} onClick={() => setCardId(item.id)} title={upper(item.name)} detail={`Final ${item.last4} · fecha dia ${item.closingDay}, paga dia ${item.paymentDay}`} usedCents={item.usedCents} limitCents={item.limitCents} badge={item.inactive ? <span className="card-badge">Desativado</span> : item.expired ? <span className="card-badge card-badge--alert">Expirado em {expiryLabel(item)}</span> : null} />)}
        </div>
        <section className="card-metrics" aria-label="Resumo">
          <article className="payable-metric payable-metric--soon"><span>A pagar</span><strong>{money(totals.nextCents)}</strong><small>{!next ? 'Nenhuma fatura em aberto' : totals.next.length > 1 ? `Próxima fatura de ${totals.next.length} cartões` : `Fatura ${invoiceLabel(next.month)} · ${dateLabel(next.dueDate)}`}</small></article>
          <article className="payable-metric"><span>Total em aberto</span><strong>{money(totals.openCents)}</strong><small>Com as parcelas das próximas faturas</small></article>
          <article className="payable-metric"><span>Limite utilizado</span><strong>{money(totals.usedCents)}</strong><small>{totals.limitCents ? `${Math.round(totals.usedCents / totals.limitCents * 100)}% de ${money(totals.limitCents)}` : 'Sem limite ativo'}</small></article>
          <article className={`payable-metric ${totals.availableCents < 0 ? 'payable-metric--overdue' : 'payable-metric--paid'}`}><span>Limite disponível</span><strong>{totals.availableCents < 0 ? '−\u00a0' : ''}{money(Math.abs(totals.availableCents))}</strong><small>{totals.availableCents < 0 ? 'Limite ultrapassado' : 'Para novas compras'}</small></article>
        </section>
        <section className="card-panel card-invoices" aria-label="Faturas">
          <header><h2>Faturas</h2><div className="payable-status-filters" role="group" aria-label="Situação das faturas">{filters.map(([key, label]) => <button type="button" className="admin-tool-button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}<span>{invoices.filter((invoice) => inFilter(invoice, key)).length}</span></button>)}</div></header>
          <div className="payable-table-scroll"><table className="payable-table card-table"><thead><tr>{columns.map((column) => <SortHeader key={column.key} column={column} list={list} className={column.key === 'total' ? 'treasury-value' : undefined} />)}<th className="card-actions-col"><span className="sr-only">Ações</span></th></tr></thead><tbody>
            {list.rows.map((invoice) => {
              const key = { cardId: invoice.cardId, month: invoice.month }, open = () => setOpened(key)
              return <tr key={`${invoice.cardId}:${invoice.month}`} tabIndex={0} onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) open() }}>
                <td className="payable-id">{invoiceLabel(invoice.month)}{invoice.current && <small>Atual</small>}</td>{!card && <td data-label="Cartão" className="card-name">{nameOf(invoice)}</td>}
                <td data-label="Fechamento">{dateLabel(invoice.closing)}{invoice.closingAdjusted && <small>Ajustado</small>}</td><td data-label="Pagamento">{dateLabel(invoice.dueDate)}</td><td data-label="Compras">{invoice.count}</td>
                <td data-label="Valor" className="treasury-value">{money(invoice.totalCents)}{invoice.paidCents > 0 && invoice.openCents > 0 && <small>{money(invoice.openCents)} em aberto</small>}</td><td data-label="Situação" className="card-state"><InvoiceState state={invoice.state} /></td>
                <td className="card-actions-col" onClick={(event) => event.stopPropagation()}>{invoice.openCents > 0 && invoice.state !== 'future' ? <button type="button" className="admin-tool-button" onClick={() => setPaying(key)}>Pagar fatura</button> : <button type="button" className="payable-icon" title="Ver fatura" aria-label={`Ver fatura ${invoiceLabel(invoice.month)}`} onClick={open}><ChevronRight size={17} /></button>}</td></tr>
            })}
            {!rows.length && <tr><td colSpan={columns.length + 1} className="payable-empty">Nenhuma fatura nesta situação.</td></tr>}</tbody></table></div>
        </section>
        <div className="card-charts"><SpendingChart rows={evolution} selected={period} onSelect={setMonth} /><ClassificationChart rows={spendingByClassification(inPeriod, 8)} months={months} month={period} onMonth={setMonth} /></div>
      </div>}
    {managing && data && <CardsManager cards={data.cards} onChanged={apply} onClose={() => setManaging(false)} />}
    {openedInvoice && <InvoiceModal key={`${opened.cardId}:${opened.month}`} invoice={openedInvoice} card={cardById.get(opened.cardId)} rows={data.purchases.filter((row) => row.cardId === opened.cardId && row.cardInvoice === opened.month)} all={data.purchases} onChanged={apply} onPay={() => setPaying(opened)} onOpenAccount={setDetailId} onClose={() => setOpened(null)} />}
    {payingInvoice && <PayInvoiceModal invoice={payingInvoice} card={cardById.get(paying.cardId)} onClose={() => setPaying(null)} onPaid={paid} />}
    {recurring.length > 0 && <ConfirmAction title={recurring.length === 1 ? 'Criar próxima conta recorrente?' : 'Criar próximas contas recorrentes?'} onClose={() => setRecurring([])} onConfirm={nextRecurring}><p>{recurring.length === 1 ? 'Esta compra da fatura é recorrente e ainda não tem a próxima conta:' : 'Estas compras da fatura são recorrentes e ainda não têm a próxima conta:'}</p><ul className="card-recurring">{recurring.map((row) => <li key={row.id}><strong>{row.id}</strong> · {row.supplierName} · {money(row.valueCents)}</li>)}</ul><p className="payable-muted">Os dados podem ser revisados em Contas a Pagar antes de salvar.</p></ConfirmAction>}
    {detailId && <PayableDetails id={detailId} key={detailId} onClose={() => { setDetailId(''); load() }} onAction={accountAction} />}
  </AdminWorkspace>
}
