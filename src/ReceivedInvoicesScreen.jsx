import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleCheck, Eye, FileCheck2, RefreshCw, Search, ShieldCheck, TriangleAlert } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import ExportMenu from './ExportMenu.jsx'
import { FinanceFilterChips, FinanceFiltersButton } from './FinanceFilters.jsx'
import { FilePreview } from './PayableModal.jsx'
import { CertificatesModal, InvoiceModal, RequestFilesModal, downloadFormats, downloadInvoices, invoiceKinds, isWhole, momentLabel, situationOf } from './ReceivedInvoiceModals.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { shortcutOf } from './financeFilters.js'
import { dateLabel, money, payableRequest } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { filterReceived, otherDate, receivedPeriods, receivedReads, receivedSearchText } from './receivedInvoiceFilters.js'
import { documentLabel } from './receivedInvoiceLabels.js'
import { useSavedState } from './savedListState.js'
import { upper } from './displayCase.js'
import { emptyFinanceFilters, financeChoices, financeFilterScreens, normalizeFinanceFilters } from '../server/financeFilterRules.js'
import './payables.css'
import './receivedInvoices.css'

// Gestão Financeira › Notas fiscais recebidas (2026-12-18): the NF-e and NFS-e issued to the companies. The server asks the tax
// authority when its hour comes (server/receivedInvoices.js) and the screen shows each note as soon as it arrives.
const SCREEN = 'received-invoices'
const situations = financeFilterScreens.received.state.options
const PAGE = 50
const columns = [
  { key: 'document', label: 'Documento', value: (row) => row.issuerName }, { key: 'number', label: 'Número', value: (row) => Number(row.number) || 0, numeric: true }, { key: 'issued', label: 'Emissão', value: (row) => row.issuedAt, numeric: true },
  { key: 'value', label: 'Valor', value: (row) => row.valueCents, numeric: true }, { key: 'situation', label: 'Situação', value: (row) => situationOf(row).label },
]
const noteCount = (count) => `${count} ${count === 1 ? 'nota' : 'notas'}`
// A cancelled note is not money.
const total = (rows) => rows.reduce((sum, row) => sum + (row.status === 'authorized' ? row.valueCents : 0), 0)
const clock = (value) => new Date(value).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' })
const expiresSoon = (company) => !company.expired && Date.parse(company.validTo) - Date.now() < 30 * 86400000

export default function ReceivedInvoicesScreen(props) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState('')
  const [kind, setKind] = useSavedState(SCREEN, 'kind', 'all'), [period, setPeriod] = useSavedState(SCREEN, 'period', '90'), [own, setOwn] = useSavedState(SCREEN, 'filters', () => emptyFinanceFilters('received'))
  const [page, setPage] = useState(1), [picked, setPicked] = useState(() => new Set()), [open, setOpen] = useState(null)
  const [read] = useState(() => latestOnly(() => payableRequest('/received-invoices')))
  const load = () => read((result) => { setData(result); setError('') }).catch((caught) => setError(caught.message))
  useEffect(() => { load(); return pollWhileVisible(load, 10000, ['finance']) }, [])
  useEffect(() => { if (!notice) return undefined; const timer = setTimeout(() => setNotice(''), 7000); return () => clearTimeout(timer) }, [notice])

  const items = data?.items || [], companies = data?.companies || [], periods = receivedPeriods(), quick = periods.find(([key]) => key === period) || (own.start || own.end ? null : periods[0])
  // The quick periods follow the day of today; "custom" is the period chosen in the window, of any of the dates.
  const filters = useMemo(() => { const saved = normalizeFinanceFilters(own, 'received'); return quick ? { ...saved, dateField: 'issue', start: quick[2], end: quick[3] } : saved }, [own, quick?.[0], quick?.[2], quick?.[3]])
  const setFilters = (next) => { setOwn(next); setPeriod(next.start || next.end ? shortcutOf(next, periods, 'issue') || 'custom' : 'all') }
  const clearFilters = () => { setOwn(emptyFinanceFilters('received')); setPeriod('90'); setKind('all') }
  // The name of each company is the one of its certificate or, without it, the one written on its notes.
  const companyNames = useMemo(() => new Map([...[...items].reverse().filter((row) => row.recipient).map((row) => [row.cnpj, upper(row.recipient)]), ...companies.map((company) => [company.cnpj, company.name])]), [data])
  const choices = useMemo(() => financeChoices(items, receivedReads, { companies: companyNames }), [data])
  const texts = useMemo(() => new Map(items.map((row) => [row.id, receivedSearchText(row, invoiceKinds[row.kind].name)])), [data]), textOf = (row) => texts.get(row.id)
  const financeFilters = { screen: 'received', filters, choices, shortcut: (key) => key === 'date' && Boolean(quick), onChange: setFilters }
  const ofKind = (rows) => rows.filter((row) => kind === 'all' || row.kind === kind)
  const found = useMemo(() => filterReceived(items, filters, textOf), [data, filters])
  const rows = useMemo(() => ofKind(found), [found, kind])
  const list = useTableSort(rows, columns, null, SCREEN), pages = Math.max(1, Math.ceil(rows.length / PAGE)), current = Math.min(page, pages), shown = list.rows.slice((current - 1) * PAGE, current * PAGE)
  useEffect(() => setPage(1), [JSON.stringify(filters), kind])
  // Only what the filter shows can be picked: nothing hidden goes in a download.
  const chosen = rows.filter((row) => picked.has(row.id))
  const requestable = (row) => !isWhole(row) && row.status === 'authorized' && !row.requestedAt
  const toggle = (ids, on) => setPicked((before) => { const next = new Set(before); for (const id of ids) on ? next.add(id) : next.delete(id); return next })
  const severalCompanies = new Set([...companies.map((item) => item.cnpj), ...items.map((item) => item.cnpj)]).size > 1

  async function refresh() {
    setBusy('refresh'); setError('')
    try { const result = await payableRequest('/received-invoices/refresh', 'POST', {}); setNotice(result.message); await load() } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  async function download(entries, format) {
    const ready = entries.filter(isWhole), without = entries.length - ready.length
    if (!ready.length) return setError(entries.length === 1 ? 'O arquivo completo desta nota ainda não foi entregue pela SEFAZ.' : 'O arquivo completo destas notas ainda não foi entregue pela SEFAZ.')
    setBusy('download'); setError('')
    try { await downloadInvoices(ready.map((row) => row.id), format); setNotice(without ? `${ready.length} ${ready.length === 1 ? 'nota baixada' : 'notas baixadas'}. ${without} ${without === 1 ? 'ficou de fora, sem o arquivo completo' : 'ficaram de fora, sem o arquivo completo'}.` : `${ready.length} ${ready.length === 1 ? 'nota baixada' : 'notas baixadas'}.`) } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  const preview = (row) => setOpen({ kind: 'file', row, back: open?.kind === 'note' ? open : null })
  const asking = busy === 'refresh' || companies.some((company) => company.running)
  const allShown = shown.length > 0 && shown.every((row) => picked.has(row.id))

  return <AdminWorkspace {...props} title="Notas fiscais recebidas" actions={<div className="received-heading">
    {companies.length > 0 && <button type="button" className="admin-tool-button" disabled={asking} onClick={refresh}><RefreshCw size={16} className={asking ? 'received-spin' : ''} aria-hidden="true" />{asking ? 'Consultando...' : 'Atualizar'}</button>}
    <button type="button" className="admin-tool-button" disabled={!data} onClick={() => setOpen({ kind: 'certificates' })}><ShieldCheck size={16} aria-hidden="true" />Certificados</button>
  </div>}>
    <div className="received-screen">
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Carregando...</p>}
      {data && !companies.length && <section className="received-start"><ShieldCheck size={30} aria-hidden="true" /><h2>Certificado digital não cadastrado</h2><p>As notas emitidas para a empresa passam a ser consultadas na SEFAZ assim que o certificado digital for cadastrado no portal.</p></section>}
      {companies.length > 0 && <ul className="received-companies" aria-label="Consulta das empresas">{companies.map((company) => {
        const warnings = [company.expired ? 'Certificado vencido' : expiresSoon(company) ? `Certificado vence em ${momentLabel(company.validTo).slice(0, 10)}` : '', company.nfe.message, company.nfse.message].filter(Boolean)
        return <li key={company.cnpj} className={warnings.length ? 'received-company--warning' : ''}><strong>{company.name}</strong>
          <span>{company.running ? 'Consultando...' : company.nfe.lastAt ? `NF-e consultada às ${clock(company.nfe.lastAt)} · próxima às ${clock(company.nfe.nextAt)}` : 'Primeira consulta em instantes'}</span>
          {warnings.map((text) => <em key={text}><TriangleAlert size={14} aria-hidden="true" />{text}</em>)}</li>
      })}</ul>}
      {data && (companies.length > 0 || items.length > 0) && <>
        <div className="received-filters">
          <label className="received-search"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Buscar nota" placeholder="Buscar por emitente, CNPJ, número, chave ou valor..." value={filters.search} onChange={(event) => setOwn({ ...own, search: event.target.value })} /></label>
          <label>Período<select value={quick ? quick[0] : 'custom'} onChange={(event) => setPeriod(event.target.value)}>{periods.map(([key, label]) => <option key={key} value={key}>{label}</option>)}{!quick && <option value="custom">Datas escolhidas</option>}</select></label>
          <label>Situação<select value={filters.status} onChange={(event) => setOwn({ ...own, status: event.target.value })}>{situations.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <FinanceFiltersButton {...financeFilters} initial={{ start: periods[0][2] }} preview={(draft) => { const rows = ofKind(filterReceived(items, draft, textOf)); return `${noteCount(rows.length)} · ${money(total(rows))}` }} />
          <div className="payable-status-filters" role="group" aria-label="Tipo de nota">{[['all', 'Todas'], ['nfe', 'NF-e'], ['nfse', 'NFS-e']].map(([key, label]) => <button key={key} type="button" className="admin-tool-button" aria-pressed={kind === key} onClick={() => setKind(key)}>{label}<span>{key === 'all' ? found.length : found.filter((row) => row.kind === key).length}</span></button>)}</div>
        </div>
        <FinanceFilterChips {...financeFilters} onClear={clearFilters} />
        <div className={`received-selection${chosen.length ? ' received-selection--on' : ''}`} role="status">{chosen.length
          ? <><strong>{chosen.length} {chosen.length === 1 ? 'nota selecionada' : 'notas selecionadas'} · {money(total(chosen))}</strong>
            <ExportMenu label="Baixar" options={downloadFormats} disabled={busy === 'download'} busy={busy === 'download' ? 'Baixando...' : ''} onExport={(format) => download(chosen, format)} />
            {chosen.some(requestable) && <button type="button" className="admin-tool-button" onClick={() => setOpen({ kind: 'request', rows: chosen.filter(requestable) })}><FileCheck2 size={16} aria-hidden="true" />Solicitar arquivo completo</button>}
            <button type="button" className="payable-link" onClick={() => setPicked(new Set())}>Limpar seleção</button></>
          : <span>{noteCount(rows.length)} · <strong>{money(total(rows))}</strong></span>}</div>
        <div className="payable-table-scroll"><table className="payable-table received-table"><thead><tr>
          <th><input type="checkbox" aria-label="Selecionar as notas da página" checked={allShown} disabled={!shown.length} onChange={(event) => toggle(shown.map((row) => row.id), event.target.checked)} /></th>
          {columns.map((column) => <SortHeader key={column.key} column={column} list={list} className={column.key === 'value' ? 'received-value' : undefined} />)}<th><span className="sr-only">Ações</span></th></tr></thead>
        <tbody>{shown.map((row) => {
          const state = situationOf(row), other = otherDate(row, filters)
          return <tr key={row.id} className={row.status === 'authorized' ? '' : 'received-row--cancelled'} onClick={() => setOpen({ kind: 'note', row })}>
            <td onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Selecionar a nota ${row.number} de ${row.issuerName}`} checked={picked.has(row.id)} onChange={(event) => toggle([row.id], event.target.checked)} /></td>
            <td data-label="Documento" className="received-document"><button type="button" onClick={(event) => { event.stopPropagation(); setOpen({ kind: 'note', row }) }}>{upper(row.issuerName)}</button><small><i className={`received-kind received-kind--${row.kind}`}>{invoiceKinds[row.kind].name}</i>{documentLabel(row.issuerDocument)}{severalCompanies && ` · para ${companyNames.get(row.cnpj) || documentLabel(row.cnpj)}`}</small></td>
            <td data-label="Número" className="received-number">{row.number}</td><td data-label="Emissão" className="received-date">{dateLabel(row.issuedOn)}{other && <small>{other}</small>}</td><td data-label="Valor" className="received-value">{money(row.valueCents)}</td>
            <td data-label="Situação"><span className={`payable-status payable-status--${state.tone}`}><strong>{state.label}</strong></span></td>
            <td className="received-actions" onClick={(event) => event.stopPropagation()}><span>{isWhole(row)
              ? <><button type="button" className="admin-tool-button" aria-label={`Visualizar a nota ${row.number}`} onClick={() => preview(row)}><Eye size={15} aria-hidden="true" />Visualizar</button><ExportMenu label="Baixar" size={15} options={downloadFormats} disabled={busy === 'download'} onExport={(format) => download([row], format)} /></>
              : requestable(row) && <button type="button" className="admin-tool-button" aria-label={`Solicitar o arquivo completo da nota ${row.number}`} onClick={() => setOpen({ kind: 'request', rows: [row] })}><FileCheck2 size={15} aria-hidden="true" />Solicitar arquivo</button>}</span></td>
          </tr>
        })}
        {!shown.length && <tr className="received-empty"><td colSpan={7} className="payable-empty">{items.length ? 'Nenhuma nota encontrada com estes filtros.' : asking ? 'Consultando as notas...' : 'Nenhuma nota recebida até agora. A SEFAZ entrega as notas a partir da primeira consulta da empresa.'}</td></tr>}</tbody></table></div>
        {pages > 1 && <div className="payable-pagination"><span>{rows.length} notas</span><button type="button" className="payable-icon" title="Página anterior" aria-label="Página anterior" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={18} /></button><span>{current} / {pages}</span><button type="button" className="payable-icon" title="Próxima página" aria-label="Próxima página" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={18} /></button></div>}
      </>}
    </div>
    {notice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{notice}</p>}
    {open?.kind === 'note' && <InvoiceModal key={open.row.id} id={open.row.id} row={items.find((row) => row.id === open.row.id) || open.row} onPreview={() => preview(open.row)} onRequest={() => setOpen({ kind: 'request', rows: [open.row] })} onClose={() => setOpen(null)} />}
    {open?.kind === 'file' && <FilePreview url={`/api/received-invoices/${open.row.id}/file.pdf`} file={{ name: `${invoiceKinds[open.row.kind].name} ${open.row.number} - ${upper(open.row.issuerName)}.pdf`, contentType: 'application/pdf' }} onClose={() => setOpen(open.back)} />}
    {open?.kind === 'request' && <RequestFilesModal rows={open.rows} companyNames={companyNames} onClose={() => setOpen(null)} onDone={async (text) => { setOpen(null); setPicked(new Set()); setNotice(text); await load() }} />}
    {open?.kind === 'certificates' && <CertificatesModal companies={companies} onClose={() => setOpen(null)} />}
  </AdminWorkspace>
}
