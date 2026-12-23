import { useEffect, useMemo, useState } from 'react'
import { ArrowUpDown, Boxes, ChevronLeft, ChevronRight, Plus, QrCode, Search, Tags, X } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import ExportMenu from './ExportMenu.jsx'
import { AssetDetails, AssetForm, LabelsModal, RestoreModal, SituationBadge, WriteOffModal, assetRequest, downloadAssets } from './FixedAssetModals.jsx'
import { AssetVisual, useMiniPhotos } from './FixedAssetPhoto.jsx'
import { FilterChips, FilterFlag, FilterToggle, FilterWindow, FiltersButton, MultiChoice } from './FilterWindow.jsx'
import { SortHeader, useTableSort } from './RegistryList.jsx'
import { StockCategoriesModal } from './StockCategories.jsx'
import { assetAuthorLists, assetChoices, assetFiltersProblem, assetFlags, assetLists, assetTabs, clearAssetFilter, describeAssetFilters, emptyAssetFilters, inTab, matchesAsset, normalizeAssetFilters, searchAssets, warrantyFilters } from './fixedAssetFilters.js'
import { takeAsset } from './fixedAssetLink.js'
import { money } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useResetOnChange, useSavedState } from './savedListState.js'
import { upper } from './displayCase.js'
import { WRITTEN_OFF, numberRange, situationLabel, situationOf, totalCents } from '../server/fixedAssetRules.js'
import './payables.css'
import './fixedAssets.css'

// Patrimônio (2026-12-19, right below Configurações): what the company owns, each thing with its number, its photo and where and
// with whom it is. Nothing here changes the other screens (server/fixedAssets.js).
const SCREEN = 'fixed-assets'
const exportOptions = [{ key: 'pdf', label: 'PDF', format: 'pdf' }, { key: 'xlsx', label: 'Excel', detail: 'Todas as colunas', format: 'excel' }]
const count = (value) => `${value} ${value === 1 ? 'patrimônio' : 'patrimônios'}`
const columns = [
  { key: 'number', label: 'Número', value: (row) => row.number }, { key: 'name', label: 'Patrimônio', value: (row) => row.name }, { key: 'place', label: 'Setor ou local', value: (row) => row.place },
  { key: 'responsible', label: 'Responsável', value: (row) => row.responsible }, { key: 'value', label: 'Valor', value: (row) => row.valueCents, numeric: true }, { key: 'situation', label: 'Situação', value: (row) => situationLabel(situationOf(row)) },
]

export default function FixedAssetsScreen(props) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(null)
  const [query, setQuery] = useSavedState(SCREEN, 'search', ''), [tab, setTab] = useSavedState(SCREEN, 'tab', 'active'), [saved, setFilters] = useSavedState(SCREEN, 'filters', null), [page, setPage] = useSavedState(SCREEN, 'page', 1), [pageSize, setPageSize] = useSavedState(SCREEN, 'pageSize', 20)
  const [selected, setSelected] = useState([]), [filtering, setFiltering] = useState(false), [detailId, setDetailId] = useState(null), [action, setAction] = useState(null), [exporting, setExporting] = useState(false)
  const [read] = useState(() => latestOnly(() => assetRequest()))
  const load = () => read((result) => { setData(result); setError('') }).catch((caught) => setError(caught.message))
  useEffect(() => { load(); return pollWhileVisible(load, 20000) }, [])
  // The label read by a phone opens its asset, whatever the list was showing.
  const [asked] = useState(() => ({ number: takeAsset() }))
  useEffect(() => {
    if (!data || !asked.number) return
    const asset = data.items.find((item) => item.number === asked.number.toLocaleUpperCase('pt-BR'))
    if (asset) setDetailId(asset.id); else setNotice({ text: `O patrimônio ${asked.number} não foi encontrado.`, problem: true })
    asked.number = null
  }, [data])

  const items = data?.items || [], categories = data?.categories || [], today = data?.today, filters = useMemo(() => normalizeAssetFilters(saved), [saved])
  const choices = useMemo(() => assetChoices(items, categories), [data]), chips = describeAssetFilters(filters, choices)
  const found = useMemo(() => searchAssets(items, categories, query), [data, query]), inFilters = found.filter((asset) => matchesAsset(asset, filters, today)), rows = inFilters.filter((asset) => inTab(asset, tab))
  const list = useTableSort(rows, columns, 'number', SCREEN), pages = Math.max(1, Math.ceil(rows.length / pageSize)), current = Math.min(page, pages), visible = list.rows.slice((current - 1) * pageSize, current * pageSize)
  useResetOnChange([query, tab, saved, pageSize], () => { setPage(1); setSelected([]) })
  const photoOf = useMiniPhotos(visible.map((asset) => asset.photoId)), categoryOf = new Map(categories.map((item) => [item.key, item]))
  // What left the list meanwhile (written off by somebody else) leaves the selection too.
  const chosen = list.rows.filter((asset) => selected.includes(asset.number)), pageSelected = visible.length > 0 && visible.every((asset) => selected.includes(asset.number))
  const select = (number, on) => setSelected((before) => on ? [...before, number] : before.filter((other) => other !== number))
  const selectPage = (on) => setSelected((before) => on ? [...new Set([...before, ...visible.map((asset) => asset.number)])] : before.filter((number) => !visible.some((asset) => asset.number === number)))
  const detail = items.find((asset) => asset.id === detailId), acting = items.find((asset) => asset.id === action?.id)

  const apply = (result) => setData((before) => ({ ...before, ...Object.fromEntries(['items', 'categories', 'nextNumber', 'today'].filter((key) => result[key]).map((key) => [key, result[key]])) }))
  // The notice is on top of the list, with the labels of what was just registered at hand.
  const created = (result) => { apply(result); setAction(null); setNotice({ text: result.created.length === 1 ? `${result.created[0]} cadastrado.` : `${numberRange(result.created)} cadastrados.`, labels: result.created }); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const changed = (text) => (result) => { apply(result); setAction(null); setNotice({ text }) }
  async function exportList(format) {
    setExporting(true); setError('')
    const notes = [`Situação: ${assetTabs.find(([key]) => key === tab)[1]}`, ...(query.trim() ? [`Busca: ${query.trim()}`] : []), ...chips.map((chip) => chip.text)]
    try { await downloadAssets('/export', { format, numbers: list.rows.map((asset) => asset.number), filters: notes }) } catch (caught) { setError(caught.message) } finally { setExporting(false) }
  }
  const clear = () => { setQuery(''); setFilters(null) }

  return <AdminWorkspace {...props} title="Patrimônio">
    <div className="payable-heading-actions"><button type="button" className="admin-tool-button" disabled={!data} onClick={() => setAction({ kind: 'categories' })}><Tags size={16} aria-hidden="true" />Categorias</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={!data} onClick={() => { setNotice(null); setAction({ kind: 'form' }) }}><Plus size={17} aria-hidden="true" />Novo patrimônio</button></div>
    {error && <p className="admin-tool-error" role="alert">{error}<button type="button" className="admin-tool-button" onClick={load}>Tentar novamente</button></p>}
    {notice && <p className={`asset-notice${notice.problem ? ' asset-notice--problem' : ''}`} role="status"><span>{notice.text}</span>{notice.labels && <button type="button" className="admin-tool-button" onClick={() => setAction({ kind: 'labels', numbers: notice.labels })}><QrCode size={15} aria-hidden="true" />{notice.labels.length === 1 ? 'Imprimir etiqueta' : 'Imprimir etiquetas'}</button>}<button type="button" className="asset-notice-close" aria-label="Fechar aviso" title="Fechar aviso" onClick={() => setNotice(null)}><X size={16} aria-hidden="true" /></button></p>}
    {!data ? !error && <p>Carregando...</p> : !items.length ? <div className="asset-empty"><Boxes size={34} strokeWidth={1.5} aria-hidden="true" /><h2>Nenhum patrimônio cadastrado</h2><p>Notebooks, ferramentas, máquinas, móveis e veículos da empresa, cada um com o seu número.</p></div> : <>
      <div className="payable-toolbar"><label className="payable-search"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Buscar patrimônio" placeholder="Número, nome, marca, responsável ou local" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <FiltersButton count={chips.length} onClick={() => setFiltering(true)} />
        <button type="button" className="admin-tool-button" disabled={!rows.length} onClick={() => setAction({ kind: 'labels', numbers: (chosen.length ? chosen : list.rows).map((asset) => asset.number), filtered: !chosen.length })}><QrCode size={16} aria-hidden="true" />Etiquetas</button>
        <ExportMenu options={exportOptions} disabled={exporting || !rows.length} onExport={exportList} /></div>
      <div className="payable-status-filters" role="group" aria-label="Situação">{assetTabs.map(([key, label]) => <button type="button" className="admin-tool-button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}<span>{inFilters.filter((asset) => inTab(asset, key)).length}</span></button>)}</div>
      {chips.length > 0 && <div className="asset-chips"><FilterChips chips={chips} onRemove={(key) => setFilters(clearAssetFilter(filters, key))} onClear={() => setFilters(null)} /></div>}
      {chosen.length > 0 && <div className="payable-bulk-actions"><strong>{chosen.length} {chosen.length === 1 ? 'selecionado' : 'selecionados'} · {money(totalCents(chosen))}</strong>{chosen.length < rows.length && <button type="button" className="payable-link" onClick={() => setSelected(rows.map((asset) => asset.number))}>Selecionar todos da lista ({rows.length})</button>}<button type="button" className="admin-tool-button" onClick={() => setAction({ kind: 'labels', numbers: chosen.map((asset) => asset.number) })}><QrCode size={15} aria-hidden="true" />{chosen.length === 1 ? 'Imprimir etiqueta' : 'Imprimir etiquetas'}</button><button type="button" className="admin-tool-button" onClick={() => setSelected([])}>Limpar seleção</button></div>}
      <div className="payable-mobile-controls"><label>Ordenar por<select aria-label="Ordenar por" value={list.sort.key} onChange={(event) => list.sortBy(event.target.value)}>{columns.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}</select></label><button type="button" className="payable-icon" aria-label="Inverter ordenação" title="Inverter ordenação" onClick={() => list.sortBy(list.sort.key)}><ArrowUpDown size={18} /></button><label className="payable-mobile-select"><input type="checkbox" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} />Selecionar a página</label></div>
      <div className="payable-table-scroll"><table className="payable-table asset-table"><thead><tr><th><input type="checkbox" aria-label="Selecionar patrimônios da página" checked={pageSelected} onChange={(event) => selectPage(event.target.checked)} /></th>{columns.map((column) => <SortHeader key={column.key} column={column} list={list} className={column.key === 'value' ? 'asset-value' : undefined} />)}</tr></thead><tbody>
        {visible.map((asset) => {
          const category = categoryOf.get(asset.category), open = () => setDetailId(asset.id)
          return <tr key={asset.id} tabIndex={0} className={asset.writeOff ? 'asset-row--off' : undefined} onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) open() }}>
            <td onClick={(event) => event.stopPropagation()}><label className="payable-row-select"><input type="checkbox" aria-label={`Selecionar ${asset.number}`} checked={selected.includes(asset.number)} onChange={(event) => select(asset.number, event.target.checked)} /></label></td>
            <td className="payable-id">{asset.number}</td>
            <td className="asset-name"><span className="asset-cell"><AssetVisual url={photoOf(asset.photoId)} icon={category?.icon} name={upper(asset.name)} /><span><strong>{upper(asset.name)}</strong><small>{[category?.label, upper([asset.brand, asset.model].filter(Boolean).join(' '))].filter(Boolean).join(' · ')}</small></span></span></td>
            <td data-label="Setor ou local">{upper(asset.place) || '—'}</td><td data-label="Responsável">{upper(asset.responsible) || '—'}</td>
            <td data-label="Valor" className="payable-value asset-value">{asset.valueCents == null ? '—' : money(asset.valueCents)}</td><td data-label="Situação" className="asset-state"><SituationBadge asset={asset} /></td>
          </tr>
        })}
        {!visible.length && <tr><td colSpan={7} className="payable-empty">{query.trim() || chips.length ? <>Nenhum patrimônio encontrado. <button type="button" className="payable-link" onClick={clear}>Limpar busca e filtros</button></> : tab === WRITTEN_OFF ? 'Nenhum patrimônio baixado.' : `Nenhum patrimônio em “${assetTabs.find(([key]) => key === tab)[1]}”.`}</td></tr>}
      </tbody></table></div>
      <div className="payable-pagination"><span><strong>{count(rows.length)}</strong> · valor total de <strong>{money(totalCents(rows))}</strong></span><label>Por página<select aria-label="Por página" value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>{[20, 50, 100].map((size) => <option key={size}>{size}</option>)}</select></label><button type="button" className="payable-icon" title="Página anterior" aria-label="Página anterior" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={18} /></button><span>{current} / {pages}</span><button type="button" className="payable-icon" title="Próxima página" aria-label="Próxima página" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={18} /></button></div>
    </>}
    {filtering && <AssetFiltersWindow filters={filters} choices={choices} preview={(draft) => { const left = found.filter((asset) => matchesAsset(asset, draft, today) && inTab(asset, tab)); return `${count(left.length)} · ${money(totalCents(left))}` }} onClose={() => setFiltering(false)} onApply={(next) => { setFilters(next); setFiltering(false) }} />}
    {detail && <AssetDetails key={detail.id} asset={detail} categories={categories} today={today} onClose={() => setDetailId(null)} onAction={(kind) => setAction(kind === 'labels' ? { kind, numbers: [detail.number] } : { kind: kind === 'edit' ? 'form' : kind, id: detail.id })} />}
    {action?.kind === 'form' && <AssetForm asset={acting} categories={categories} nextNumber={data.nextNumber} today={today} onCategories={(next) => apply({ categories: next })} onSaved={acting ? changed(`${acting.number} alterado.`) : created} onClose={() => setAction(null)} />}
    {action?.kind === 'write-off' && acting && <WriteOffModal asset={acting} today={today} onDone={changed(`${acting.number} baixado.`)} onClose={() => setAction(null)} />}
    {action?.kind === 'restore' && acting && <RestoreModal asset={acting} onDone={changed(`Baixa de ${acting.number} desfeita.`)} onClose={() => setAction(null)} />}
    {action?.kind === 'labels' && <LabelsModal numbers={action.numbers} filtered={action.filtered} onDone={() => setAction(null)} onClose={() => setAction(null)} />}
    {action?.kind === 'categories' && <StockCategoriesModal stock="assets" onClose={() => setAction(null)} onChanged={async (result) => { apply({ categories: result.items }); await load() }} />}
  </AdminWorkspace>
}

function AssetFiltersWindow({ filters, choices, preview, onApply, onClose }) {
  const [draft, setDraft] = useState(filters), problem = assetFiltersProblem(draft)
  const put = (field, value) => setDraft((current) => ({ ...current, [field]: value })), set = (field) => (event) => put(field, event.target.value)
  const setHas = (key, value) => setDraft((current) => { const has = { ...current.has }; if (value) has[key] = value; else delete has[key]; return { ...current, has } })
  const lists = (rows) => <div className="work-filter-lists">{rows.map(([key, label, all]) => <MultiChoice key={key} label={label} all={all} options={choices[key] || []} value={draft[key]} onChange={(value) => put(key, value)} />)}</div>
  return <FilterWindow description="Valem junto com a busca. Deixe em branco o que não quiser filtrar." problem={problem} preview={problem ? null : preview(draft)} onClose={onClose} onApply={() => onApply(draft)} onClear={() => setDraft(emptyAssetFilters())}>
    <section className="work-filters-section"><h3>Categoria, local, responsável e fornecedor</h3>{lists(assetLists)}</section>
    <section className="work-filters-section"><h3>Compra</h3><div className="asset-filter-purchase">
      <label className="work-filter-field">Comprado de<input type="date" value={draft.start} onChange={set('start')} /></label><label className="work-filter-field">Comprado até<input type="date" value={draft.end} min={draft.start || undefined} onChange={set('end')} /></label>
      <label className="work-filter-field">Valor mínimo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMin} onChange={set('valueMin')} /></label><label className="work-filter-field">Valor máximo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMax} onChange={set('valueMax')} /></label>
    </div></section>
    <section className="work-filters-section"><h3>Garantia</h3><FilterToggle className="asset-filter-warranty" label="Garantia" options={warrantyFilters} value={draft.warranty} onChange={(value) => put('warranty', value)} /></section>
    <section className="work-filters-section"><h3>Dados do cadastro</h3><div className="work-filter-flags">{assetFlags.map(([key, label]) => <FilterFlag key={key} label={label} value={draft.has[key]} onChange={(value) => setHas(key, value)} />)}</div></section>
    <section className="work-filters-section"><h3>Lançamento e alteração</h3>{lists(assetAuthorLists)}</section>
  </FilterWindow>
}
