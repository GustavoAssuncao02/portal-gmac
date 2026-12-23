import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { FileUp, Plus, Search, RotateCcw, Info, ArrowUpDown, ChevronLeft, ChevronRight, Check, Power, Pencil, Trash2, X } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import { RegistryToolbar, SortHeader, documentLabel, useRegistryList, useTableSort } from './RegistryList.jsx'
import { PayableModal } from './PayableModal.jsx'
import RegistryHistoryModal, { RegistryInfoButton } from './RegistryHistoryModal.jsx'
import { RecordsSummary, RecordsTable, workDate } from './RegistryWorkModal.jsx'
import PayableForm from './PayableForm.jsx'
import { noteInstallments, readSupplierNotes } from './InvoiceReading.jsx'
import PayablePayment from './PayablePayment.jsx'
import PayableDetails, { HistoryRows } from './PayableDetails.jsx'
import { money, dateLabel, decimal, payableRequest, downloadPayables } from './payablesApi.js'
import { filterPayables, todayBahia, shiftMonth, validDate, dueLabel, payableReads } from '../server/payableRules.js'
import { payableAnalytics } from './payableAnalytics.js'
import FinanceTrendChart from './FinanceTrendChart.jsx'
import { sumOf, dueShortcuts, shortcutOf } from './financeFilters.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import './payables.css'
import { readListState, saveListState, useListState, useResetOnChange } from './savedListState.js'
import { useBanks, bankNameOf, bankOptionLabel } from './BankSelect.jsx'
import DeleteAccountModal, { DeleteRowButton } from './DeleteAccountModal.jsx'
import ClassificationSelect from './ClassificationSelect.jsx'
import AccountsExportMenu from './AccountsExportMenu.jsx'
import FinanceExport from './FinanceExport.jsx'
import { analyticsReport } from './financeReports.js'
import BulkActionModal, { BulkActionButtons } from './BulkAccountActions.jsx'
import { upper } from './displayCase.js'
import { newId } from './newId.js'
import { CardMark, useCards } from './CardField.jsx'
import { FinanceFilterChips, FinanceFiltersButton, useFinanceChoices } from './FinanceFilters.jsx'
import { emptyFinanceFilters, normalizeFinanceFilters } from '../server/financeFilterRules.js'

// `chosen`: the filters of a card of Início; without them, the ones left in the list.
const openingFilters = (chosen) => normalizeFinanceFilters(chosen || readListState('payables', 'filters', null), 'payables')

// Lote (2026-12-21): beside the ID, sorted by the lot number; accounts without a lot go last.
const sortValue = (row, key) => key === 'lot' ? row.lot?.number ?? Number.MAX_SAFE_INTEGER : row[key]
const sortFields = [['id', 'ID'], ['lot', 'Lote'], ['supplierName', 'Fornecedor'], ['documentNumber', 'Documento'], ['description', 'Descrição'], ['classificationName', 'Classificação'], ['valueCents', 'Valor'], ['dueDate', 'Vencimento'], ['status', 'Status'], ['installmentNumber', 'Parcela']]
export function PayableStatus({ row }) {
  const warning = row.status === 'pending' && row.daysUntil <= 3
  return <span className={`payable-status payable-status--${row.inactive ? 'inactive' : warning ? 'soon' : row.status}`}><strong>{row.inactive ? 'Desativada' : { pending: 'Pendente', paid: 'Pago', overdue: 'Vencido' }[row.status]}</strong>{row.partialPaidCents && !row.payment ? <small>Parcial · saldo</small> : null}{!row.payment && (row.daysUntil < 0 || warning) && <small>{dueLabel(row.daysUntil)}</small>}</span>
}
// Fornecedores › "i" (2026-12-22): the tab with every account payable of the supplier, paid, pending or deactivated.
const supplierAccountColumns = [
  { key: 'code', label: 'ID', value: (row) => row.id, numeric: true, cell: (row) => <strong className="registry-work-code">{row.id}</strong> },
  { key: 'documentNumber', label: 'Documento', value: (row) => row.documentNumber || '' },
  { key: 'description', label: 'Descrição', value: (row) => row.description || '', wide: true },
  { key: 'classificationName', label: 'Classificação', value: (row) => row.classificationName || '' },
  { key: 'issueDate', label: 'Emissão', value: (row) => row.issueDate || '', numeric: true, cell: (row) => workDate(row.issueDate) },
  { key: 'dueDate', label: 'Vencimento', value: (row) => row.dueDate || '', numeric: true, cell: (row) => workDate(row.dueDate) },
  { key: 'valueCents', label: 'Valor', value: (row) => row.valueCents, numeric: true, cell: (row) => money(row.valueCents), money: true },
  { key: 'status', label: 'Status', value: (row) => row.inactive ? 'Desativada' : { pending: 'Pendente', paid: 'Pago', overdue: 'Vencido' }[row.status] || '', cell: (row) => <PayableStatus row={row} /> },
  { key: 'paidAt', label: 'Pagamento', value: (row) => row.payment?.date || '', numeric: true, cell: (row) => workDate(row.payment?.date) },
  { key: 'installment', label: 'Parcela', value: (row) => row.groupId ? row.installmentNumber : '', numeric: true, cell: (row) => row.groupId ? `${row.installmentNumber} de ${row.installmentCount}` : '' },
]
function supplierAccountsTab(supplier, items, onOpen) {
  const rows = items.filter((row) => String(row.supplierId) === String(supplier.id)).map((row) => ({ ...row, key: row.id }))
  // A deactivated account (replaced by another, as in a renegotiation) stays on the list but out of the totals.
  const active = rows.filter((row) => !row.inactive), open = active.filter((row) => !row.payment)
  return { key: 'payables', label: 'Contas a pagar', count: rows.length, render: () => <>
    <RecordsSummary>{rows.length} {rows.length === 1 ? 'conta' : 'contas'}{rows.length > 0 && <> · Valor total: <strong>{money(sumOf(active))}</strong> · Em aberto: <strong>{money(sumOf(open))}</strong></>}</RecordsSummary>
    <RecordsTable rows={rows} columns={supplierAccountColumns} label={`Contas a pagar de ${supplier.name}`} empty="Nenhuma conta a pagar deste fornecedor." onOpen={(row) => onOpen(row.id)} openLabel={(row) => `Abrir a conta ${row.id} em Contas a Pagar`} />
  </> }
}
export function ConfirmAction({ title, children, reasonRequired, onClose, onConfirm }) {
  const id = useId(), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <PayableModal title={title} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={id} disabled={busy}>Confirmar</button></>}><form id={id} onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(''); try { await onConfirm(reason) } catch (caught) { setError(caught.message) } finally { setBusy(false) } }}>{children}{reasonRequired && <label>Motivo<textarea required minLength={10} maxLength={1000} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}{error && <p className="admin-tool-error" role="alert">{error}</p>}</form></PayableModal>
}
function SupplierForm({ source, onClose, onSave }) {
  const id = useId(), [draft, setDraft] = useState(source ? { notes: '', ...source } : { name: '', document: '', email: '', phone: '', notes: '' }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const endpoint = '/suppliers'
  return <PayableModal title={source ? 'Editar fornecedor' : 'Novo fornecedor'} busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" form={id} type="submit" disabled={busy}>Salvar</button></>}><form id={id} className="payable-form" onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(''); try { await payableRequest(`${endpoint}${source ? `/${source.id}` : ''}`, source ? 'PUT' : 'POST', draft); await onSave() } catch (caught) { setError(caught.message) } finally { setBusy(false) } }}><fieldset disabled={busy}><label>Nome / razão social<input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label><><label>CPF/CNPJ<input required inputMode="numeric" maxLength={18} value={draft.document} onChange={(event) => setDraft({ ...draft, document: event.target.value.replace(/\D/g, '') })} /></label><label>E-mail<input type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} /></label><label>Telefone<input type="tel" maxLength={30} value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label><label>Observação<textarea rows={3} maxLength={1000} value={draft.notes || ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="Opcional" /></label></>{error && <p className="admin-tool-error" role="alert">{error}</p>}</fieldset></form></PayableModal>
}
// The account of a note read from its PDF ("Importar nota (PDF)"): what was read goes filled in, the rest stays blank.
function noteForm(note, file) {
  const installments = noteInstallments(note), many = installments.length > 1, totalCents = note.totalCents || (note.installments || []).reduce((sum, row) => sum + (row.valueCents || 0), 0)
  return {
    reading: note, initialFiles: [file], single: true,
    prefill: { supplierId: note.supplierId || '', documentNumber: note.documentNumber || '', issueDate: note.issueDate || '', value: totalCents ? decimal(totalCents) : '', dueDate: installments[0]?.dueDate || '', ...(many ? { kind: 'installment', count: installments.length, installments } : {}) },
  }
}
function monthRange(mode) {
  const today = todayBahia(), first = `${today.slice(0, 7)}-01`, start = mode === 'previous' ? shiftMonth(first, -1) : first
  const next = shiftMonth(start, 1), end = new Date(Date.parse(next) - 86400000).toISOString().slice(0, 10)
  return { start, end }
}
// Business Intelligence: 20 OS per page in the margins, and 20 items in sight in each chart (the others by scrolling inside it).
const BI_LIMIT = 20
// The height of the first 20 items: a long name takes two lines, so it is measured, again whenever the width or the font changes.
function useChartHeight(rows) {
  const list = useRef(null)
  useLayoutEffect(() => {
    const box = list.current
    if (!box || rows.length <= BI_LIMIT) return undefined
    const inSight = [...box.children].slice(0, BI_LIMIT)
    const fit = () => box.style.setProperty('--chart-height', `${Math.ceil(inSight.at(-1).getBoundingClientRect().bottom - inSight[0].getBoundingClientRect().top)}px`)
    const observer = new ResizeObserver(fit)
    fit()
    inSight.forEach((item) => observer.observe(item))
    return () => observer.disconnect()
  }, [rows])
  return list
}
function BarChart({ title, rows, selected, onSelect, monthly = false }) {
  const max = Math.max(1, ...rows.map((r) => r.value)), list = useChartHeight(rows)
  return <section className="payable-chart"><h2>{title}</h2>{!rows.length ? <p className="payable-muted">Nenhum registro no período.</p> : <div ref={list} className={rows.length > BI_LIMIT ? 'payable-chart-scroll' : undefined}>{rows.map((row) => <button type="button" className="payable-chart-bar" key={row.id} aria-pressed={selected === row.id} onClick={() => onSelect(row.id)}><span>{monthly ? row.name.split('-').reverse().join('/') : row.name}</span><div><i style={{ width: `${Math.max(1, row.value / max * 100)}%` }} /></div><strong>{money(row.value)}</strong></button>)}</div>}{rows.length > BI_LIMIT && <p className="payable-muted payable-chart-total">{rows.length} itens no total</p>}</section>
}
// What moved the cost away from the proposal: the material at its real price and the extra costs linked to the OS.
function costDetail(row) {
  const material = (row.materialCostCents ?? 0) - (row.materialEstimatedCents ?? 0)
  const parts = [material ? `${material < 0 ? '−' : '+'} ${money(Math.abs(material))} no material` : '', row.payableCount ? `+ ${money(row.extraCostCents)} em ${row.payableCount} ${row.payableCount === 1 ? 'custo adicional' : 'custos adicionais'}${row.pendingCostCents ? ` · ${money(row.pendingCostCents)} a pagar` : ''}` : ''].filter(Boolean)
  return parts.length ? `Previsto ${parts.join(' ')}` : 'Igual ao previsto'
}
const marginTone = (row) => row.marginPercent == null ? '' : row.marginCents < 0 ? 'negative' : row.marginPercent < row.expectedMarginPercent ? 'below' : 'ok'
// Real cost per OS: linked payables against the OS price; the proposal estimate is shown for comparison. The rows are read by
// the screen, which also exports them.
function useOrderMargins() {
  const [rows, setRows] = useState(null), [error, setError] = useState(''), [extrasOnly, setExtrasOnly] = useState(false)
  useEffect(() => { payableRequest('/payables/order-costs').then((result) => setRows(result.items)).catch((caught) => setError(caught.message)) }, [])
  return { rows, error, extrasOnly, setExtrasOnly, visible: (rows || []).filter((row) => !extrasOnly || row.payableCount > 0).sort((a, b) => b.code.localeCompare(a.code)) }
}
const marginColumns = [{ key: 'OS', label: 'OS', value: (row) => row.code }, { key: 'Valor da OS', label: 'Valor da OS', value: (row) => row.valueCents, numeric: true }, { key: 'Custo previsto', label: 'Custo previsto', value: (row) => row.estimatedCostCents, numeric: true }, { key: 'Custos lançados', label: 'Custos lançados', value: (row) => row.costCents, numeric: true }, { key: 'Margem real', label: 'Margem real', value: (row) => row.marginCents, numeric: true }, { key: 'Margem prevista', label: 'Margem prevista', value: (row) => row.expectedMarginPercent, numeric: true }]
function OrderMargins({ rows, error, extrasOnly, setExtrasOnly, visible }) {
  const sorted = useTableSort(visible, marginColumns), table = useRef(null), [page, setPage] = useState(1)
  const pages = Math.max(1, Math.ceil(visible.length / BI_LIMIT)), current = Math.min(page, pages)
  useResetOnChange([extrasOnly, sorted.sort], () => setPage(1))
  // The buttons are below the 20 rows: the new page is read from its first row.
  const goTo = (next) => { setPage(next); requestAnimationFrame(() => { if (table.current?.getBoundingClientRect().top < 0) table.current.scrollIntoView({ block: 'start' }) }) }
  return <section className="payable-chart order-margins"><div className="order-margins-heading"><div><h2>Custo real e margem por OS</h2><p className="payable-muted">Os custos lançados já incluem o custo previsto na proposta (materiais + mão de obra), com o material pelo preço real: o do estoque quando a OS foi aberta e o pago quando foi comprado para ela. Os custos adicionados no Ver OS e as contas a pagar ligadas à OS, pagas ou não, entram como custos adicionais, menos a compra do pedido de material da OS, que já está no material. As margens são calculadas sobre o custo, como na proposta.</p></div><label className="payable-mobile-select"><input type="checkbox" checked={extrasOnly} onChange={(event) => setExtrasOnly(event.target.checked)} />Somente OS com custos adicionais</label></div>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!rows ? !error && <p className="payable-muted">Carregando...</p> : !visible.length ? <p className="payable-muted">{extrasOnly ? 'Nenhuma OS com custos adicionais. Para lançar um, abra o Ver OS e use "Adicionar custo".' : 'Nenhuma OS cadastrada.'}</p> : <><div className="payable-table-scroll" ref={table}><table className="payable-table order-margins-table"><thead><tr>{marginColumns.map((column) => <SortHeader key={column.key} column={column} list={sorted} />)}</tr></thead><tbody>{sorted.rows.slice((current - 1) * BI_LIMIT, current * BI_LIMIT).map((row) => <tr key={row.code}><td data-label="OS"><strong>{row.code}</strong><small>{upper(row.service)}{row.company ? ` · ${row.company}` : ''}</small></td><td data-label="Valor da OS">{money(row.valueCents)}</td><td data-label="Custo previsto">{money(row.estimatedCostCents)}</td><td data-label="Custos lançados">{money(row.costCents)}<small>{costDetail(row)}</small></td><td data-label="Margem real" className={`order-margin order-margin--${marginTone(row)}`}>{money(row.marginCents)}<small>{row.marginPercent == null ? '—' : `${String(row.marginPercent).replace('.', ',')}%`}</small></td><td data-label="Margem prevista">{String(row.expectedMarginPercent).replace('.', ',')}%</td></tr>)}</tbody></table></div>
      {pages > 1 && <div className="order-margins-pages"><span>{visible.length} OS</span><button type="button" className="payable-icon" title="Página anterior" aria-label="Página anterior" disabled={current === 1} onClick={() => goTo(current - 1)}><ChevronLeft size={18} /></button><span>{current} / {pages}</span><button type="button" className="payable-icon" title="Próxima página" aria-label="Próxima página" disabled={current === pages} onClick={() => goTo(current + 1)}><ChevronRight size={18} /></button></div>}</>}
  </section>
}
// A bank keeps only the accounts paid from it (pending accounts have no bank yet).
function MiniBI({ rows, banks, onOpen, onError }) {
  const margins = useOrderMargins()
  const [mode, setMode] = useState('current'), [range, setRange] = useState(() => monthRange('current')), [supplierId, setSupplierId] = useState(''), [classificationId, setClassificationId] = useState(''), [paymentMonth, setPaymentMonth] = useState(''), [bankId, setBankId] = useState('')
  const validRange = validDate(range.start) && validDate(range.end) && range.start <= range.end
  const result = payableAnalytics(validRange ? rows.filter((r) => (!paymentMonth || r.payment?.date.startsWith(paymentMonth)) && (!bankId || r.payment?.bankId === bankId)) : [], { ...range, supplierId, classificationId })
  const labels = { total: 'Total geral', paid: 'Total pago', pending: 'Total pendente', overdue: 'Total vencido', soon: 'Vence em até 3 dias' }
  const toggle = (setter, value, current) => setter(current === value ? '' : value)
  return <><div className="payable-bi-filters"><label>Período<select aria-label="Período" value={mode} onChange={(e) => { setMode(e.target.value); setPaymentMonth(''); if (e.target.value !== 'custom') setRange(monthRange(e.target.value)) }}><option value="current">Mês atual</option><option value="previous">Mês anterior</option><option value="custom">Período personalizado</option></select></label><label>Vencimento inicial<input type="date" required value={range.start} onChange={(e) => { setMode('custom'); setRange({ ...range, start: e.target.value }) }} /></label><label>Vencimento final<input type="date" required min={range.start} value={range.end} onChange={(e) => { setMode('custom'); setRange({ ...range, end: e.target.value }) }} /></label><label>Banco da baixa<select aria-label="Banco da baixa" value={bankId} onChange={(e) => setBankId(e.target.value)}><option value="">Todos</option>{(banks || []).map((bank) => <option key={bank.id} value={bank.id}>{bankOptionLabel(bank)}</option>)}</select></label><FinanceExport disabled={!result.selected.length} onError={onError} build={(variant) => analyticsReport(variant, { result, range, paymentMonth, orders: margins.visible, bankName: bankNameOf(banks, bankId), supplierName: rows.find((row) => row.supplierId === supplierId)?.supplierName, classificationName: result.classifications.find((row) => row.id === classificationId)?.name })} /></div>{(!range.start || !range.end || range.start > range.end) && <p className="admin-tool-error">Informe um período válido.</p>}<div className="payable-bi-active">{supplierId && <button className="admin-tool-button" onClick={() => setSupplierId('')}><X size={14} />{rows.find((r) => r.supplierId === supplierId)?.supplierName}</button>}{classificationId && <button className="admin-tool-button" onClick={() => setClassificationId('')}><X size={14} />{rows.find((r) => r.classificationId === classificationId)?.classificationName}</button>}{paymentMonth && <button className="admin-tool-button" onClick={() => setPaymentMonth('')}><X size={14} />{paymentMonth}</button>}</div>
    <section className="payable-bi-summary"><h2>Resumo financeiro</h2><div>{Object.entries(labels).map(([key, label]) => <article className={`payable-metric payable-metric--${key}`} key={key}><span>{label}</span><strong>{money(result.metrics[key].value)}</strong><small>{result.metrics[key].count} contas</small></article>)}</div></section>
    <FinanceTrendChart payables={rows} />
    <OrderMargins {...margins} />
    <div className="payable-bi-charts"><BarChart title="Gastos por classificação" rows={result.classifications} selected={classificationId} onSelect={(id) => toggle(setClassificationId, id, classificationId)} /><BarChart title="Gastos por fornecedor" rows={result.suppliers} selected={supplierId} onSelect={(id) => toggle(setSupplierId, id, supplierId)} /><BarChart title="Pagamentos por mês" rows={result.months} monthly selected={paymentMonth} onSelect={(id) => toggle(setPaymentMonth, id, paymentMonth)} /><section className="payable-chart"><h2>Juros / Descontos</h2><dl className="payable-facts"><div><dt>Juros pagos</dt><dd>{money(result.metrics.interest.value)}</dd></div><div><dt>Descontos obtidos</dt><dd>{money(result.metrics.discount.value)}</dd></div></dl></section></div>
    <div className="payable-bi-lists">{[['Próximas contas a pagar', result.upcoming], ['Contas vencidas', result.overdue]].map(([title, accounts]) => <section key={title}><h2>{title}</h2>{!accounts.length && <p className="payable-muted">Nenhuma conta.</p>}<div>{accounts.map((r) => <button type="button" key={r.id} onClick={() => onOpen(r.id)}><strong>{r.id} · {r.description || r.supplierName}{r.inactive ? ' (D)' : ''}</strong><span>{dateLabel(r.dueDate)} · {money(r.valueCents)}</span><PayableStatus row={r} /></button>)}</div></section>)}</div>
  </>
}
// `canSeeAccounts`: false for the administrative employees, who do not see Contas a Pagar (the "i" of a supplier keeps only its history).
export default function PayablesScreen({ mode = 'accounts', accountFilters, canSeeAccounts = true, ...props }) {
  const banks = useBanks()
  const [data, setData] = useState({ items: [], suppliers: [], classifications: [] }), [loading, setLoading] = useState(true), [error, setError] = useState(''), [version, setVersion] = useState(0)
  const [filters, setFilters] = useState(() => openingFilters(accountFilters)), [page, setPage] = useListState('payables', 'page', 1), [pageSize, setPageSize] = useListState('payables', 'pageSize', 20), [sort, setSort] = useListState('payables', 'sort', { key: 'dueDate', direction: 1 }), [selected, setSelected] = useState([])
  const [bulkAction, setBulkAction] = useState(null), cards = useCards(mode === 'accounts')
  const [detailId, setDetailId] = useState(() => sessionStorage.getItem('gmac-payable-open') || ''), [form, setForm] = useState(null), [payRows, setPayRows] = useState(null), [confirm, setConfirm] = useState(null), [supplierHistory, setSupplierHistory] = useState(null), [history, setHistory] = useState(null), [registry, setRegistry] = useState(null), [exporting, setExporting] = useState(false), [deleting, setDeleting] = useState(null), [notice, setNotice] = useState('')
  // Fornecedores: the same list as the other registrations (search, count, sortable headers, formatted document).
  const supplierColumns = [{ key: 'name', label: 'Nome / razão social', value: (row) => row.name, search: true }, { key: 'document', label: 'CPF/CNPJ', value: (row) => row.document, search: true }, { key: 'email', label: 'E-mail', value: (row) => row.email || '', search: true }, { key: 'phone', label: 'Telefone', value: (row) => row.phone || '', search: true }, { key: 'notes', value: (row) => row.notes || '', search: true, hidden: true }]
  const supplierList = useRegistryList(data.suppliers || [], supplierColumns, 'name', 'suppliers')
  // A line of the "i" of a supplier opens the account in Contas a Pagar (the same screen, so its details open there).
  const openAccount = (id) => { sessionStorage.setItem('gmac-payable-open', id); setSupplierHistory(null); setDetailId(id); props.navigationProps.onNavigate('Contas a Pagar') }
  useEffect(() => {
    if (mode !== 'accounts') return
    // A shortcut of the home screen is temporary; the menu goes back to what was chosen in the list.
    setFilters(openingFilters(accountFilters))
    if (accountFilters) setPage(1)
  }, [mode, accountFilters])
  useEffect(() => {
    if (mode !== 'accounts' || accountFilters) return
    saveListState('payables', 'filters', filters)
  }, [mode, accountFilters, filters])
  const [readPayables] = useState(() => latestOnly(() => payableRequest('/payables')))
  async function refresh() { const result = await readPayables(setData); setVersion((v) => v + 1); setError(''); return result }
  useEffect(() => {
    let active = true
    const load = () => readPayables((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) }).finally(() => { if (active) setLoading(false) })
    load(); const stopPolling = pollWhileVisible(load, 30000, ['finance'])
    const open = (event) => { setDetailId(event.detail); sessionStorage.removeItem('gmac-payable-open') }
    window.addEventListener('gmac-payable-open', open); sessionStorage.removeItem('gmac-payable-open')
    return () => { active = false; stopPolling(); window.removeEventListener('gmac-payable-open', open) }
  }, [mode])
  useResetOnChange([filters, pageSize], () => { setPage(1); setSelected([]) })
  useEffect(() => { setSelected([]) }, [mode])
  const filtered = filterPayables(data.items, filters).sort((a, b) => { const av = sortValue(a, sort.key) ?? '', bv = sortValue(b, sort.key) ?? ''; return sort.direction * (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'pt-BR')) })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(page, pages), visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const selection = data.items.filter((r) => selected.includes(r.id))
  const countsBase = filterPayables(data.items, filters, todayBahia(), false)
  const changeFilter = (key, value) => setFilters({ ...filters, [key]: value })
  const choices = useFinanceChoices(data.items, payableReads, { classifications: data.classifications, banks }), dueShortcut = shortcutOf(filters, dueShortcuts(), 'due')
  const financeFilters = { screen: 'payables', filters, choices, shortcut: (key) => key === 'date' && dueShortcut, onChange: setFilters }
  const previewOf = (draft) => { const rows = filterPayables(data.items, draft); return `${rows.length} ${rows.length === 1 ? 'conta' : 'contas'} · ${money(sumOf(rows))}` }
  const sortBy = (key) => setSort({ key, direction: sort.key === key ? -sort.direction : 1 })
  const pageSelected = visible.length > 0 && visible.every((row) => selected.includes(row.id))
  const selectPage = (checked) => setSelected(checked ? [...new Set([...selected, ...visible.map((row) => row.id)])] : selected.filter((id) => !visible.some((row) => row.id === id)))
  async function exportRows(format, ids, id, variant) { setExporting(true); setError(''); try { await downloadPayables({ format, filters, ids, id, variant }) } catch (caught) { setError(caught.message) } finally { setExporting(false) } }
  // `accepted`: the first one was already confirmed on another screen (Cartões, after "Pagar fatura").
  function offerRecurrences(candidates, accepted = false) {
    const rows = candidates?.filter((row) => !row.seriesId || !data.items.some((item) => item.seriesId === row.seriesId && item.dueDate > row.dueDate))
    if (!rows?.length) return false
    const [row, ...nextRows] = rows
    const step = row.recurrence === 'yearly' ? 12 : 1
    // A subscription on a credit card is charged on the same day of the next month: its invoice comes from that date.
    const create = () => setForm({ nextRows, formKey: newId(), source: { ...row, nextRecurrence: true, issueDate: row.cardId ? shiftMonth(row.issueDate, step) : todayBahia(), dueDate: shiftMonth(row.dueDate, step) } })
    if (accepted) { create(); return true }
    setConfirm({ title: 'Criar próxima conta recorrente?', text: `${row.id} · Revise os dados antes de salvar a próxima conta.`, onCancel: () => { setConfirm(null); offerRecurrences(nextRows) }, onConfirm: async () => { setConfirm(null); create() } })
    return true
  }
  useEffect(() => {
    if (loading || mode !== 'accounts') return
    const ids = JSON.parse(sessionStorage.getItem('gmac-payable-recurrences') || '[]')
    sessionStorage.removeItem('gmac-payable-recurrences')
    if (ids.length) offerRecurrences(data.items.filter((row) => ids.includes(row.id)), true)
  }, [loading])
  // Each note of the PDF opens its own account form, one after the other; nothing is saved before "Salvar conta".
  const noteInput = useRef(null), [notes, setNotes] = useState([]), [readingNote, setReadingNote] = useState(false)
  async function importNote(file) {
    if (!file) return
    setReadingNote(true); setError('')
    try { const [first, ...rest] = (await readSupplierNotes(file)).map((note) => noteForm(note, file)); setNotes(rest); setForm({ ...first, formKey: newId() }) } catch (caught) { setError(caught.message) } finally { setReadingNote(false) }
  }
  function nextNote() { const [next, ...rest] = notes; setNotes(rest); setForm(next ? { ...next, formKey: newId() } : null) }
  async function action(key, detail) {
    const row = detail.item
    if (key === 'open') return setDetailId(row.id)
    if (key === 'pdf') return exportRows('pdf', undefined, row.id)
    if (key === 'edit' || key === 'duplicate') { setDetailId(''); setForm({ source: row, edit: key === 'edit', siblings: detail.siblings, structureLocked: detail.structureLocked }); return }
    if (key === 'pay') { setDetailId(''); setPayRows({ rows: [row], bulk: false }); return }
    if (key === 'delete') return setDeleting(row.id)
    const titles = { reverse: 'Estornar baixa', delete: 'Excluir conta', deactivate: 'Desativar conta', reactivate: 'Reativar conta' }
    setConfirm({ title: titles[key], reasonRequired: key === 'reverse', text: key === 'reverse' ? '' : `${titles[key]} ${row.id}?`, onConfirm: async (reason) => { await payableRequest(`/payables/${row.id}${key === 'reverse' ? '/reverse' : key === 'delete' ? '' : '/activation'}`, key === 'delete' ? 'DELETE' : 'POST', key === 'reverse' ? { reason } : key === 'delete' ? undefined : { inactive: key === 'deactivate' }); await refresh(); setConfirm(null); if (key === 'delete') setDetailId(''); if (key === 'reverse' && row.partialOf) setDetailId(row.partialOf) } })
  }
  const title = { accounts: 'Contas a Pagar', bi: 'Business Intelligence', suppliers: 'Fornecedores' }[mode]
  return <AdminWorkspace {...props} title={title}>
    <div className="payable-heading-actions">{mode === 'accounts' && <><button type="button" className="payable-icon" title="Histórico geral" aria-label="Histórico geral" onClick={async () => { try { setHistory((await payableRequest('/payables/history')).items) } catch (caught) { setError(caught.message) } }}><Info size={21} /></button><button className="admin-tool-button" type="button" disabled={readingNote} onClick={() => noteInput.current.click()}><FileUp size={17} />{readingNote ? 'Lendo a nota...' : 'Importar nota (PDF)'}</button><input ref={noteInput} type="file" hidden accept="application/pdf,.pdf" aria-label="Nota em PDF" onChange={(event) => { const [file] = event.target.files; event.target.value = ''; importNote(file) }} /><button className="admin-tool-button admin-tool-button--primary" onClick={() => setForm({})}><Plus size={17} />Nova conta a pagar</button></>}{mode === 'suppliers' && <button className="admin-tool-button admin-tool-button--primary" onClick={() => setRegistry({})}><Plus size={17} />Novo fornecedor</button>}</div>
    {error && <p className="admin-tool-error" role="alert">{error}<button className="admin-tool-button" onClick={() => refresh().catch((caught) => setError(caught.message))}>Tentar novamente</button></p>}{notice && <p className="bank-notice" role="status">{notice}</p>}{loading ? <p>Carregando...</p> : <>
      {mode === 'accounts' && <><div className="payable-toolbar"><label className="payable-search"><Search size={18} /><input aria-label="Busca rápida" placeholder="ID, fornecedor, descrição ou documento" value={filters.search} onChange={(e) => changeFilter('search', e.target.value)} /></label><FinanceFiltersButton {...financeFilters} preview={previewOf} /><button className="admin-tool-button" onClick={() => setFilters(emptyFinanceFilters('payables'))}><RotateCcw size={16} />Limpar filtros</button><AccountsExportMenu disabled={exporting} onExport={(format, variant) => exportRows(format, undefined, undefined, variant)} /></div>
      <div className="payable-quick-filters"><div className="payable-status-filters" role="group" aria-label="Situação">{[['pending', 'Pendentes'], ['overdue', 'Vencidas'], ['paid', 'Pagas'], ['inactive', 'Desativadas'], ['all', 'Todas']].map(([key, label]) => { const group = key === 'all' ? countsBase : countsBase.filter((r) => key === 'inactive' ? r.inactive : !r.inactive && r.status === key); return <button className="admin-tool-button" aria-pressed={filters.status === key} key={key} onClick={() => changeFilter('status', filters.status === key ? '' : key)}>{label}<span>{group.length}</span><small>{money(sumOf(group))}</small></button> })}</div>
      <div className="payable-status-filters payable-due-filters" role="group" aria-label="Vencimento"><span className="payable-quick-label" aria-hidden="true">Vencimento:</span>{dueShortcuts().map(([key, label, start, end]) => { const active = dueShortcut === key; return <button className="admin-tool-button" aria-pressed={active} key={key} onClick={() => setFilters({ ...filters, dateField: 'due', start: active ? '' : start, end: active ? '' : end })}>{label}</button> })}</div></div>
      <FinanceFilterChips {...financeFilters} />
      {selected.length > 0 && <div className="payable-bulk-actions"><strong>{selection.length} selecionadas · {money(sumOf(selection))}</strong><button className="payable-link" onClick={() => setSelected(filtered.map((r) => r.id))}>Selecionar todas as contas do filtro atual ({filtered.length})</button><button className="admin-tool-button" disabled={!selection.length || selection.some((r) => r.payment || r.inactive || r.cardId)} title={selection.some((r) => r.cardId && !r.payment) ? 'Contas em cartão de crédito são pagas em Cartões, com “Pagar fatura”.' : undefined} onClick={() => setPayRows({ rows: selection, bulk: true })}><Check size={15} />Dar baixa</button><button className="admin-tool-button" disabled={!selection.length || selection.some((r) => !r.payment || r.inactive)} onClick={() => setConfirm({ title: 'Desativar contas selecionadas', text: `${selection.length} contas serão desativadas.`, onConfirm: async () => { await payableRequest('/payables/bulk', 'POST', { action: 'deactivate', ids: selected }); setConfirm(null); setSelected([]); await refresh() } })}><Power size={15} />Desativar</button><BulkActionButtons disabled={!selection.length} onChoose={setBulkAction} card={(cards || []).length > 0} /><AccountsExportMenu size={15} disabled={exporting} onExport={(format, variant) => exportRows(format, selected, undefined, variant)} /></div>}
      <div className="payable-mobile-controls"><label>Ordenar por<select aria-label="Ordenar por" value={sort.key} onChange={(event) => setSort({ ...sort, key: event.target.value })}>{sortFields.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><button className="payable-icon" type="button" aria-label={sort.direction === 1 ? 'Ordem crescente; inverter ordenação' : 'Ordem decrescente; inverter ordenação'} title="Inverter ordenação" onClick={() => setSort({ ...sort, direction: -sort.direction })}><ArrowUpDown size={18} /></button><label className="payable-mobile-select"><input type="checkbox" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} />Selecionar contas da página</label></div>
      <div className="payable-table-scroll"><table className="payable-table payable-table--lots"><thead><tr><th><input type="checkbox" aria-label="Selecionar contas da página" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} /></th>{sortFields.map(([key, label]) => <th key={key} aria-sort={sort.key === key ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => sortBy(key)}>{label}<ArrowUpDown size={12} /></button></th>)}<th className="payable-actions-col"><span className="sr-only">Excluir</span></th></tr></thead><tbody>{visible.map((row) => <tr key={row.id} tabIndex={0} onClick={() => setDetailId(row.id)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) setDetailId(row.id) }}><td onClick={(e) => e.stopPropagation()}><label className="payable-row-select"><input type="checkbox" aria-label={`Selecionar ${row.id}`} checked={selected.includes(row.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id))} /></label></td><td className="payable-id">{row.id}</td><td data-label="Lote" className={row.lot ? 'payable-lot' : 'payable-lot payable-lot--none'} title={row.lot?.name || undefined}>{row.lot ? `Lote ${row.lot.number}` : '—'}</td><td data-label="Fornecedor">{row.supplierName}</td><td data-label="Documento" title="Documento / boleto / NF">{row.documentNumber || '—'}</td><td data-label="Descrição">{row.description || '—'}{row.inactive ? ' (D)' : ''}</td><td data-label="Classificação" className="payable-classification">{row.classificationName}</td><td data-label="Valor" className="payable-value">{money(row.valueCents)}</td><td data-label="Vencimento">{dateLabel(row.dueDate)}<CardMark card={row.card} /></td><td data-label="Status"><PayableStatus row={row} /></td><td data-label="Parcela">{row.groupId ? `${row.installmentNumber} de ${row.installmentCount}` : '—'}</td><td className="payable-actions-col"><DeleteRowButton id={row.id} onClick={() => setDeleting(row.id)} /></td></tr>)}{!visible.length && <tr><td colSpan={12} className="payable-empty">Nenhuma conta encontrada.</td></tr>}</tbody></table></div>
      <div className="payable-pagination"><span>{filtered.length} {filtered.length === 1 ? 'conta' : 'contas'} · {money(sumOf(filtered))}</span><label>Por página<select aria-label="Por página" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>{[20, 50, 100, 500].map((n) => <option key={n}>{n}</option>)}</select></label><button className="payable-icon" title="Página anterior" aria-label="Página anterior" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={18} /></button><span>{currentPage} / {pages}</span><button className="payable-icon" title="Próxima página" aria-label="Próxima página" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={18} /></button></div></>}
      {mode === 'bi' && <MiniBI rows={data.items} banks={banks} onOpen={setDetailId} onError={setError} />}
      {mode === 'suppliers' && <><RegistryToolbar list={supplierList} total={data.suppliers.length} singular="fornecedor" plural="fornecedores" placeholder="Nome, CPF/CNPJ, e-mail ou telefone" />
        <div className="payable-table-scroll"><table className="payable-table payable-registry-table registry-table registry-table--suppliers"><thead><tr>{supplierColumns.filter((column) => !column.hidden).map((column) => <SortHeader key={column.key} column={column} list={supplierList} className={`registry-col-${column.key}`} />)}<th className="registry-col-actions">Ações</th></tr></thead><tbody>{supplierList.rows.map((row) => <tr key={row.id}><td className="registry-name"><strong>{row.name}</strong>{row.notes && <small title={row.notes}>{row.notes}</small>}</td><td data-label="CPF/CNPJ" className="registry-document"><span><span className="registry-doc-type">{String(row.document).length === 11 ? 'CPF' : 'CNPJ'}</span>{documentLabel(row.document)}</span></td><td data-label="E-mail">{row.email || <span className="registry-empty">—</span>}</td><td data-label="Telefone">{row.phone || <span className="registry-empty">—</span>}</td><td className="registry-actions"><div className="payable-registry-actions"><button className="payable-icon" title="Editar" aria-label={`Editar ${row.name}`} onClick={() => setRegistry({ source: row })}><Pencil size={16} /></button><button className="payable-icon payable-danger" title="Excluir" aria-label={`Excluir ${row.name}`} onClick={() => setConfirm({ title: 'Excluir cadastro', text: row.name, onConfirm: async () => { await payableRequest(`/suppliers/${row.id}`, 'DELETE'); await refresh(); setConfirm(null) } })}><Trash2 size={16} /></button><RegistryInfoButton name={row.name} label={canSeeAccounts ? 'Histórico e contas a pagar' : undefined} onClick={() => setSupplierHistory(row)} /></div></td></tr>)}{!supplierList.rows.length && <tr><td colSpan={5} className="payable-empty">{data.suppliers.length ? 'Nenhum fornecedor encontrado para a busca.' : 'Nenhum cadastro.'}</td></tr>}</tbody></table></div></>}
    </>}
    {detailId && <PayableDetails id={detailId} key={detailId} refreshVersion={version} onClose={() => setDetailId('')} onAction={action} />}
    {form && <PayableForm key={form.formKey || "form"} {...form} suppliers={data.suppliers} classifications={data.classifications} cfops={data.cfops} items={data.items} onClose={() => { if (form.reading) return nextNote(); setForm(null); offerRecurrences(form.nextRows) }} onSupplierCreated={() => refresh().catch(() => {})} onSaved={async (items, close) => { await refresh(); if (form.reading) return nextNote(); if (close) { setForm(null); if (form.edit) setDetailId(items[0].id); offerRecurrences(form.nextRows) } }} />}
    {payRows && <PayablePayment {...payRows} onClose={() => setPayRows(null)} onSaved={async (row, partial, lot) => { await refresh(); setNotice(lot ? `${payRows.rows.length} ${payRows.rows.length === 1 ? 'conta baixada' : 'contas baixadas'} no Lote ${lot.number}.` : ''); setPayRows(null); setSelected([]); const recurring = partial ? [] : payRows.rows.filter((r) => r.kind === 'recurring'); if (!(recurring.length && offerRecurrences(recurring)) && row) setDetailId(row.id) }} />}
    {deleting && <DeleteAccountModal type="payable" id={deleting} key={deleting} onClose={() => setDeleting(null)} onDeleted={async () => { setDeleting(null); setDetailId(''); setSelected(selected.filter((id) => id !== deleting)); await refresh() }} />}
    {bulkAction && <BulkActionModal type="payable" action={bulkAction} ids={selection.map((row) => row.id)} classifications={data.classifications} cards={cards} onClose={() => setBulkAction(null)} onDone={async () => { setBulkAction(null); setSelected([]); await refresh() }} />}
    {supplierHistory && <RegistryHistoryModal registry="suppliers" record={supplierHistory} title={canSeeAccounts ? `Fornecedor · ${supplierHistory.name}` : ''} tabs={canSeeAccounts ? [supplierAccountsTab(supplierHistory, data.items, openAccount)] : null} onClose={() => setSupplierHistory(null)} />}{confirm && <ConfirmAction {...confirm} onClose={confirm.onCancel || (() => setConfirm(null))}>{confirm.text && <p>{confirm.text}</p>}</ConfirmAction>}
    {history && <PayableModal title="Histórico geral · Contas a Pagar" wide onClose={() => setHistory(null)}><HistoryRows rows={history} /></PayableModal>}
    {registry && <SupplierForm {...registry} onClose={() => setRegistry(null)} onSave={async () => { await refresh(); setRegistry(null) }} />}
  </AdminWorkspace>
}
