import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CircleCheck, Download, Pencil, Search } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import QuoteHistoryModal, { QuoteHistoryButton } from './QuoteHistoryModal.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { payableRequest } from './payablesApi.js'
import ExportMenu from './ExportMenu.jsx'
import { PayableModal } from './PayableModal.jsx'
import { AcceptOfferModal } from './DeclineProposalModal.jsx'
import { exportNestleSheet } from './nestleExport.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useSavedState } from './savedListState.js'
import { awaitingInvoice, concludedOrder } from './invoiceWaiting.js'
import { waitingInvoiceText } from '../server/labelQuoteRules.js'
import { upper } from './displayCase.js'
import { purchaseOrderNumbers, purchaseOrderText } from '../server/purchaseOrderNumbers.js'
import { dayText, earlierNumbers, findInSheet, lineText, nestleMarks, parseSheetSearch, wholeValue } from '../server/nestleSheet.js'
import './nestleQuotes.css'

// Operação › Orçamentos Nestlé (2026-12-12): the paper sheet "PEDIDOS DE ORÇAMENTO - NESTLÉ", with the same nine columns. Every
// Nestlé offer with a quote comes in by itself; only the PDC and the Status are filled in here. It fits the window: the title
// and the header of the table stay, the rows scroll.
const SCREEN = 'nestle-quotes'
const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const money = (value) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const total = (lines) => (lines || []).reduce((sum, line) => sum + line.quantity, 0) || null

function situationOf(row, order) {
  if (row.status === 'rejected') return { label: row.declined ? 'Recusada pelo cliente' : 'Recusada', tone: 'bad' }
  if (row.orderCode) return concludedOrder(order) ? { label: 'OS concluída', tone: 'good' } : awaitingInvoice(order) ? { label: waitingInvoiceText(order), tone: 'warning' } : { label: 'OS em andamento', tone: 'info' }
  if (row.status === 'review') return { label: 'Cotação não vale mais', tone: 'warning' }
  return { label: 'Aguardando aceite', tone: 'neutral' }
}
const refused = (row) => row.status === 'rejected'
const filters = [
  { key: 'all', label: 'Todas', tone: 'new', match: () => true },
  { key: 'waiting', label: 'Sem PDC', tone: 'review', match: (row) => !row.purchaseOrderNumber && !refused(row) },
  { key: 'received', label: 'Com PDC', tone: 'accepted', match: (row) => Boolean(row.purchaseOrderNumber) },
  { key: 'unsent', label: 'Não enviadas', tone: 'rejected', match: (row) => !row.quotes[0].sentAt && !refused(row) },
]
// The Status marked by hand. It adds to the filter above: "Com PDC" and "P/A" together show who has both.
const markFilters = [{ key: 'pa', label: 'P/A', name: 'Marcados com P/A' }, { key: 'done', label: '✓', name: 'Marcados com ✓' }]
const hasMark = (key) => (row) => row.mark?.value === key
const exports = [{ key: 'excel', label: 'Excel', format: 'excel' }, { key: 'pdf', label: 'PDF', format: 'pdf' }, { key: 'png', label: 'Imagem (PNG)', format: 'image' }]
const columns = [
  { key: 'day', label: 'Data', value: (row) => Date.parse(row.quotes[0].day) || null, numeric: true },
  { key: 'requester', label: 'Solicitante', value: (row) => row.requesters.join(', ') },
  { key: 'number', label: 'Cotação', value: (row) => Number(row.quotes[0].number) || null, numeric: true },
  { key: 'service', label: 'Descrição', value: (row) => row.service },
  { key: 'labor', label: 'Serviço', value: (row) => total(row.quotes[0].labor), numeric: true },
  { key: 'materials', label: 'Material', value: (row) => total(row.quotes[0].materials), numeric: true },
  { key: 'value', label: 'R$', value: (row) => row.quotes[0].total, numeric: true },
  { key: 'pdc', label: 'PDC', value: (row) => row.purchaseOrderNumber },
  { key: 'status', label: 'Status', value: (row) => ({ pa: 'A', done: 'B' })[row.mark?.value] || null },
]

export default function NestleQuotesScreen({ Sidebar, WorkspaceTabs, navigationProps, offers = [], orders = [], onRefresh, onSelectOrder, onSelectOffer, onViewOffer }) {
  const [items, setItems] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [history, setHistory] = useState(null), [pdc, setPdc] = useState(null), [exporting, setExporting] = useState('')
  const [query, setQuery] = useSavedState(SCREEN, 'search', ''), [filter, setFilter] = useSavedState(SCREEN, 'filter', 'all')
  const [mark, setMark] = useSavedState(SCREEN, 'mark', '')
  const [read] = useState(() => latestOnly(() => payableRequest('/nestle-quotes')))
  const load = () => read((result) => { setItems(result.items); setError('') }).catch((caught) => setError(caught.message))
  useEffect(() => {
    load()
    return pollWhileVisible(load, 30000)
  }, [])
  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const all = items || []
  const orderOf = (row) => row.orderCode ? orders.find((order) => order.code === row.orderCode) : null
  const tokens = useMemo(() => parseSheetSearch(query), [query])
  const chosen = filters.find((item) => item.key === filter) || filters[0]
  const found = new Map()
  const chosenMark = markFilters.find((item) => item.key === mark)
  for (const row of all.filter((item) => chosen.match(item) && (!chosenMark || hasMark(chosenMark.key)(item)))) {
    const result = findInSheet(row, tokens, [situationOf(row, orderOf(row)).label])
    if (result) found.set(row.offerId, result)
  }
  const list = useTableSort(all.filter((row) => found.has(row.offerId)), columns, 'number', SCREEN, -1)

  async function save(row, change, done) {
    setError('')
    try {
      const { item } = await payableRequest(`/nestle-quotes/${encodeURIComponent(row.offerId)}`, 'PUT', change)
      setItems((current) => current.map((entry) => entry.offerId === item.offerId ? item : entry))
      if (done) setNotice(done(item))
      return true
    } catch (caught) { setError(caught.message); return false }
  }
  // The first PDC of an offer still without OS is the client's approval (2026-12-14): it is saved, and the acceptance opens
  // with it. Without a valid quote, the screen says so first. A correction, or an offer already with its OS, only saves.
  const asksAcceptance = (row, value) => Boolean(value) && !row.purchaseOrderNumber && !row.orderCode && ['proposed', 'review'].includes(row.status)
  async function savePdc(row, value) {
    const asks = asksAcceptance(row, value)
    const saved = await save(row, { purchaseOrderNumber: value }, asks ? null : (item) => !value ? 'PDC removido.' : purchaseOrderNumbers(value).length > 1 ? `PDC salvos${item.orderCode ? ` também na ${item.orderCode}` : '. No aceite da oferta eles já vêm preenchidos'}.` : item.orderCode ? `PDC salvo também na ${item.orderCode}.` : 'PDC salvo. No aceite da oferta ele já vem preenchido.')
    if (!saved || !asks) return saved
    await onRefresh?.().catch(() => {})
    setPdc({ offerId: row.offerId, offerCode: row.offerCode, number: value, step: row.status === 'review' ? 'no-quote' : 'accept' })
    return true
  }
  const closePdc = () => { setNotice('PDC salvo. No aceite da oferta ele já vem preenchido.'); setPdc(null) }
  const reload = async () => { await onRefresh?.(); await load() }
  const pdcOffer = pdc && offers.find((offer) => offer.id === pdc.offerId)
  const saveMark = (row, value) => save(row, { mark: row.mark?.value === value ? null : value })
  const filtersText = [chosen.key === 'all' ? '' : chosen.label, chosenMark?.label, query.trim() && `busca "${query.trim()}"`].filter(Boolean).join(' · ')
  async function exportSheet(kind) {
    setExporting(kind === 'png' ? 'Gerando a imagem...' : 'Baixando...'); setError('')
    try {
      const message = await exportNestleSheet(kind, { ids: list.rows.map((row) => row.offerId), filters: filtersText })
      if (message) setNotice(message)
    } catch (caught) { setError(caught.message) } finally { setExporting('') }
  }
  const openOffer = (row) => row.status === 'rejected' || row.orderCode ? onViewOffer(row.offerId) : onSelectOffer(row.offerId)

  const toolbar = <div className="nestle-toolbar">
    <label className="nestle-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar nos orçamentos Nestlé" placeholder="Busque por tudo: cotação, PDC, solicitante, peça, 11,2h 12kg, valor, data..." title="Junte o que souber: horas e material do pedido (11,2h 12kg ou (11) 9h), número da cotação, PDC, solicitante, peça, valor ou data. Procura também nas cotações anteriores." /></label>
    <div className="nestle-tools"><div className="nestle-filters" role="group" aria-label="Filtros">{filters.map((item) => {
      const on = chosen.key === item.key && (item.key !== 'all' || !chosenMark)
      return <button key={item.key} type="button" className={`offer-filter offer-filter--${item.tone}${on ? ' offer-filter--selected' : ''}`} aria-pressed={on} onClick={() => { if (item.key === 'all') setMark(''); setFilter(chosen.key === item.key ? 'all' : item.key) }}><span>{item.label}</span><strong>{all.filter(item.match).length}</strong></button>
    })}{markFilters.map((item) => <button key={item.key} type="button" className={`offer-filter offer-filter--new nestle-filter-mark${chosenMark === item ? ' offer-filter--selected' : ''}`} aria-label={`${item.name}: ${all.filter(hasMark(item.key)).length}`} title={`${item.name}. Junta com os outros filtros.`} aria-pressed={chosenMark === item} onClick={() => setMark(chosenMark === item ? '' : item.key)}><span>{item.label}</span><strong>{all.filter(hasMark(item.key)).length}</strong></button>)}</div>
    <ExportMenu label="Exportar" icon={Download} options={exports} busy={exporting} disabled={Boolean(exporting) || !list.rows.length} title="Baixa as linhas que estão na tela, na mesma ordem, no modelo da planilha" onExport={exportSheet} /></div>
  </div>
  return <AdminWorkspace Sidebar={Sidebar} WorkspaceTabs={WorkspaceTabs} navigationProps={navigationProps} title="Orçamentos Nestlé" actions={toolbar}>
    <div className="nestle-screen">
      {error && <p className="admin-tool-error nestle-error" role="alert">{error}</p>}
      <div className="nestle-sheet" tabIndex={0} role="region" aria-label="Planilha de orçamentos Nestlé">
        <table className="nestle-table">
          <thead><tr>{columns.map((column) => <SortHeader key={column.key} column={column} list={list} className={`nestle-col-${column.key}`} />)}</tr></thead>
          <tbody>
            {list.rows.map((row) => <SheetRow key={row.offerId} row={row} found={found.get(row.offerId)} searching={tokens.length > 0} situation={situationOf(row, orderOf(row))} onHistory={() => setHistory(row)} onOffer={() => openOffer(row)} onOrder={() => onSelectOrder(row.orderCode)} onPdc={(value) => savePdc(row, value)} onMark={(value) => saveMark(row, value)} />)}
            {items && !list.rows.length && <tr className="nestle-empty"><td colSpan={columns.length}>{!all.length ? 'Nenhuma oferta da Nestlé com cotação ainda. Quando a primeira for gerada, ela aparecerá aqui automaticamente.' : query.trim() ? 'Nenhum orçamento encontrado para a busca.' : 'Nenhum orçamento neste filtro.'}</td></tr>}
            {!items && !error && <tr className="nestle-empty"><td colSpan={columns.length}>Carregando...</td></tr>}
          </tbody>
        </table>
      </div>
      {items && all.length > 0 && <p className="nestle-count" role="status">{list.rows.length === all.length ? `${all.length} ${all.length === 1 ? 'orçamento' : 'orçamentos'}` : `${list.rows.length} de ${all.length} orçamentos`}</p>}
    </div>
    {notice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{notice}</p>}
    {history && <QuoteHistoryModal offerId={history.offerId} orderCode={history.offerCode} onClose={() => setHistory(null)} onChanged={reload} />}
    {pdc?.step === 'no-quote' && <PayableModal title="Esta oferta não tem cotação válida" onClose={closePdc} footer={<>
      <button className="admin-tool-button" type="button" onClick={closePdc}>Fechar</button>
      <button className="admin-tool-button" type="button" onClick={() => { setPdc(null); onSelectOffer(pdc.offerId) }}>Abrir a oferta</button>
      <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={() => setPdc({ ...pdc, step: 'choose' })}>Escolher uma cotação antiga</button>
    </>}>
      <p>O PDC <strong>{pdc.number}</strong> foi salvo na {pdc.offerCode}.</p>
      <p>A cotação desta oferta deixou de valer porque os dados dela mudaram depois. Para aceitar a oferta e gerar a OS, escolha uma das cotações que ela já teve ou abra a oferta para gerar outra.</p>
    </PayableModal>}
    {pdc?.step === 'choose' && <QuoteHistoryModal offerId={pdc.offerId} orderCode={pdc.offerCode} onClose={closePdc} onChanged={async () => { await reload(); setPdc({ ...pdc, step: 'accept' }) }} />}
    {pdc?.step === 'accept' && pdcOffer?.proposal && <AcceptOfferModal offer={{ ...pdcOffer, purchaseOrderNumber: pdc.number }} onConfirm={(body) => payableRequest(`/offers/${encodeURIComponent(pdc.offerId)}/accept`, 'POST', body)} onAccepted={async (order) => { await reload(); setNotice(`PDC salvo e ${order.code} gerada.`) }} onOnlySave={closePdc} onClose={() => setPdc(null)} />}
  </AdminWorkspace>
}

function Lines({ lines }) {
  if (!lines) return <span className="nestle-none" title="Desta cotação só ficou guardado o PDF enviado por e-mail">Só no PDF</span>
  if (!lines.length) return <span className="nestle-none">—</span>
  return <span className="nestle-lines">{lines.map((line, index) => <span key={`${line.line}${line.situation || ''}`} title={line.description}>{index > 0 && <i>+</i>}<b>({line.line})</b>{lineText(line).slice(lineText(line).indexOf(')') + 1)}</span>)}</span>
}

function SheetRow({ row, found, searching, situation, onHistory, onOffer, onOrder, onPdc, onMark }) {
  const [quote] = row.quotes, earlier = earlierNumbers(row)
  const other = searching && found?.quote > 0 ? row.quotes[found.quote] : null
  const about = [quote.generatedAt && `Gerada em ${when(quote.generatedAt)}${quote.generatedByName ? ` por ${upper(quote.generatedByName)}` : ''}`, quote.sentAt && `Enviada em ${when(quote.sentAt)}${quote.sentByName ? ` por ${upper(quote.sentByName)}` : ''}`].filter(Boolean).join('\n')
  return <tr className={`${row.purchaseOrderNumber ? 'nestle-row--pdc' : ''}${refused(row) ? ' nestle-row--refused' : ''}`}>
    <td className="nestle-col-day" data-label="Data"><strong>{dayText(quote.day)}</strong>{row.requestedDay && row.requestedDay !== quote.day && <small title="Data da solicitação">Solicitada em {dayText(row.requestedDay).slice(0, 5)}</small>}</td>
    <td className="nestle-col-requester" data-label="Solicitante">{row.requesters.length ? row.requesters.map((name) => <span key={name}>{upper(name)}</span>) : <span className="nestle-none">—</span>}</td>
    <td className="nestle-col-number" data-label="Cotação"><span className="nestle-number"><strong title={about}>{quote.number || 'S/N'}</strong><QuoteHistoryButton onClick={onHistory} /></span>
      {earlier.length > 0 && <span className="nestle-earlier">{earlier.map((number) => <small key={number} className={other?.number === number ? 'nestle-earlier--found' : ''}>{number}</small>)}</span>}
      {!quote.sentAt && <em className="nestle-unsent" title="A cotação foi gerada, mas não foi enviada por e-mail pelo portal">Não enviada</em>}</td>
    <td className="nestle-col-service" data-label="Descrição"><span className="nestle-service">{row.service}</span><span className="nestle-codes"><button type="button" onClick={onOffer} title="Abrir a oferta">{row.offerCode}</button>{row.orderCode && <button type="button" onClick={onOrder} title="Abrir a OS">{row.orderCode}</button>}</span>
      {other && <small className="nestle-found">Está na cotação anterior {other.number}{other.labor && <>: {[...other.labor, ...(other.materials || [])].map(lineText).join(' + ')}</>}{other.total != null && ` · R$ ${wholeValue(other.total)}`}</small>}</td>
    <td className="nestle-col-labor" data-label="Serviço"><Lines lines={quote.labor} /></td>
    <td className="nestle-col-materials" data-label="Material"><Lines lines={quote.materials} /></td>
    <td className="nestle-col-value" data-label="R$">{quote.total == null ? <span className="nestle-none">—</span> : <strong title={money(quote.total)}>{wholeValue(quote.total)}</strong>}</td>
    <td className="nestle-col-pdc" data-label="PDC"><PdcField value={row.purchaseOrderNumber} label={`PDC da cotação ${quote.number}`} onSave={onPdc} /></td>
    <td className="nestle-col-status" data-label="Status"><span className="nestle-marks" role="group" aria-label={`Status da cotação ${quote.number}`}>{Object.entries(nestleMarks).map(([key, text]) => <button key={key} type="button" aria-pressed={row.mark?.value === key} aria-label={key === 'done' ? 'Marcar ✓' : 'Marcar P/A'} title={row.mark?.value === key ? `Marcado em ${when(row.mark.at)}${row.mark.byName ? ` por ${upper(row.mark.byName)}` : ''}. Clique para desmarcar.` : undefined} onClick={() => onMark(key)}><i aria-hidden="true">{row.mark?.value === key ? '×' : ''}</i>{text}</button>)}</span><small className={`nestle-situation nestle-situation--${situation.tone}`}>{situation.label}</small></td>
  </tr>
}

// Typed on the sheet itself: a click opens the field, Enter (or leaving it) saves, Esc gives up. More than one PDC: separated
// by a comma in the field and one per line on the sheet.
function PdcField({ value, label, onSave }) {
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), button = useRef(null), leaving = useRef(false), hint = useId(), numbers = purchaseOrderNumbers(value)
  const close = (focus) => { leaving.current = true; setDraft(null); if (focus) requestAnimationFrame(() => button.current?.focus()) }
  async function save(focus) {
    if (busy || leaving.current) return
    const typed = purchaseOrderText(draft)
    if (typed === value) return close(focus)
    setBusy(true)
    const saved = await onSave(typed)
    setBusy(false)
    if (saved) close(focus)
  }
  if (draft == null) return <button ref={button} type="button" className={`nestle-pdc${value ? '' : ' nestle-pdc--empty'}`} aria-label={`${value ? 'Alterar' : 'Informar'} ${label}`} onClick={() => { leaving.current = false; setDraft(value) }}><span>{numbers.join('\n') || 'Informar'}</span><Pencil size={12} aria-hidden="true" /></button>
  return <><input className="nestle-pdc-input" aria-label={label} aria-describedby={hint} value={draft} maxLength={300} autoFocus readOnly={busy} placeholder="Nº do pedido" onFocus={(event) => event.target.select()} onChange={(event) => setDraft(event.target.value)} onBlur={() => save(false)}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); save(true) } if (event.key === 'Escape') { event.preventDefault(); close(true) } }} /><small id={hint} className="nestle-pdc-hint">Mais de um: separar por vírgula</small></>
}
