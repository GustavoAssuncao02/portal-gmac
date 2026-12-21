import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, CircleCheck, HandHelping, History, PackageOpen, PackagePlus, PencilLine, Plus, Search, TriangleAlert, Undo2 } from 'lucide-react'
import AdminWorkspace from './AdminWorkspace.jsx'
import { DeliverModal, GroupModal, LeftoverButtons, ReturnModal, SeparateModal, SeparationHistoryModal } from './SeparationModals.jsx'
import { MaterialVisual } from './MaterialAppearance.jsx'
import { adminMaterialIcons, materialIcons } from '../server/materialIcons.js'
import { stockTitles, useStockCategories } from './StockCategories.jsx'
import { payableRequest, dateLabel } from './payablesApi.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { useSavedState } from './savedListState.js'
import { foldSearch, searchWords } from './workSearch.js'
import { upper } from './displayCase.js'
import { formatQuantity } from '../server/materialUnits.js'
import './separations.css'

// Almoxarifado › Separado (2026-12-18): the table of each OS. The material is in the stock, on the table of an OS or used in
// it; the three buttons move it (server/separations.js). One OS open at a time shows its materials. Beside the OS, which come
// by themselves, are the groups somebody makes ("Novo grupo"): any material, under a name, for the OS chosen or for none.
const SCREEN = 'separations'
const missing = (order) => order.lines.some((line) => line.missing > 0)
const onTable = (order) => order.lines.some((line) => line.table > 0)
const left = (order) => order.completed && onTable(order)
// Internas em cima e externas embaixo (21/12/2026): o material quase sempre é separado para as OS internas, então o bloco das
// externas vem fechado. Ele abre sozinho na busca ou com uma OS externa aberta. Os grupos ficam com as internas.
const isExternal = (order) => !order.group && order.serviceLocation === 'external'
const filters = [
  { key: 'all', label: 'Todas', tone: 'new', match: (order) => onTable(order) || !order.completed && !order.group },
  { key: 'missing', label: 'Falta separar', tone: 'review', match: missing },
  { key: 'table', label: 'Na mesa', tone: 'accepted', match: (order) => !order.completed && onTable(order) },
  { key: 'groups', label: 'Grupos', tone: 'saved', match: (order) => order.group && onTable(order) },
  { key: 'left', label: 'Sobra de OS concluída', tone: 'rejected', match: left },
  { key: 'done', label: 'Concluídas', tone: 'new', match: (order) => (order.completed || order.group) && !onTable(order) },
]
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const count = (order, field) => order.lines.filter((line) => line[field] > 0).length
// What is finished with something on the table first, then the groups (the newest first) and the nearest deadline.
const rank = (left, right) => Number(right.completed && onTable(right)) - Number(left.completed && onTable(left)) || Number(Boolean(right.group)) - Number(Boolean(left.group)) || Number(left.completed) - Number(right.completed) || String(left.deadline || '9999').localeCompare(String(right.deadline || '9999')) || right.code.localeCompare(left.code)
const doneText = {
  separate: (order) => order.group ? `Material separado no grupo ${upper(order.title)}.` : `Material separado para a ${order.code}.`,
  deliver: (order) => order.group ? `Material do grupo ${upper(order.title)} entregue.` : `Material da ${order.code} entregue.`,
  return: (order) => order.group ? `Devolução do grupo ${upper(order.title)} registrada.` : `Devolução da ${order.code} registrada.`,
}

export default function SeparationsScreen({ Sidebar, WorkspaceTabs, navigationProps, onSelectOrder }) {
  const [items, setItems] = useState(null), [options, setOptions] = useState({ employees: [], materials: [], orders: [] }), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [query, setQuery] = useSavedState(SCREEN, 'search', ''), [filter, setFilter] = useSavedState(SCREEN, 'filter', 'all'), [open, setOpen] = useSavedState(SCREEN, 'open', '')
  const [action, setAction] = useState(null), [externalOpen, setExternalOpen] = useState(null)
  const [factory] = useStockCategories('factory', materialIcons), [admin] = useStockCategories('admin', adminMaterialIcons)
  const [read] = useState(() => latestOnly(() => payableRequest('/separations')))
  const load = () => read((result) => { setItems(result.items); setError('') }).catch((caught) => setError(caught.message))
  const loadOptions = () => payableRequest('/separations/options').then((result) => { setOptions(result); return result })
  useEffect(() => { load(); loadOptions().catch(() => {}); return pollWhileVisible(load, 10000) }, [])
  useEffect(() => { if (!notice) return undefined; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer) }, [notice])

  const all = items || [], words = searchWords(query), chosen = filters.find((item) => item.key === filter) || filters[0]
  const texts = useMemo(() => new Map(all.map((order) => [order.code, foldSearch([order.code, order.title, order.service, order.company, order.labelNumber, ...(order.orders || []).flatMap((item) => [item.code, item.title, item.company]), ...order.lines.flatMap((line) => [line.name, ...line.details])].filter(Boolean).join(' '))])), [items])
  const shown = all.filter((order) => chosen.match(order) && words.every((word) => texts.get(order.code).includes(word))).sort(rank)
  const inside = shown.filter((order) => !isExternal(order)), outside = shown.filter(isExternal)
  const outsideShown = externalOpen ?? (words.length > 0 || outside.some((order) => order.code === open))

  // The balances of the window are read when it opens: somebody else may have moved the stock meanwhile.
  const opening = useRef(false)
  async function start(kind, order, lines) {
    if (opening.current) return
    opening.current = true; setError('')
    try { await loadOptions(); setAction({ kind, order, lines }) } catch (caught) { setError(caught.message) } finally { opening.current = false }
  }
  // A new group shows up open, whatever was being searched for.
  async function saved(item) {
    setAction(null); setNotice(action.order ? `Grupo ${upper(item.title)} alterado.` : `Grupo ${upper(item.title)} criado.`)
    if (!action.order) { setQuery(''); setFilter('all'); setOpen(item.code) }
    await load()
  }
  const done = (kind) => async (item) => { setAction(null); setNotice(doneText[kind](item)); apply(item); await load() }
  const apply = (item) => setItems((current) => current?.map((order) => order.code === item.code ? { ...order, ...item } : order) || current)

  const card = (order) => <OrderCard key={order.code} order={order} icons={{ factory, admin }} open={open === order.code} onToggle={() => setOpen(open === order.code ? '' : order.code)} onStart={start} onOrder={onSelectOrder} onHistory={() => setAction({ kind: 'history', order })}
    onLeftovers={(item, answer) => { apply(item); setNotice(answer === 'return' ? `Sobra da ${item.code} devolvida ao estoque.` : `Sobra da ${item.code} marcada como usada.`); load() }} />

  const toolbar = <div className="separation-toolbar">
    <label className="separation-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setExternalOpen(null) }} aria-label="Buscar em Separado" placeholder="Buscar por OS, serviço, cliente ou material..." /></label>
    <button type="button" className="admin-tool-button admin-tool-button--primary separation-new" onClick={() => start('group', null)}><Plus size={16} aria-hidden="true" />Novo grupo</button>
    <div className="separation-filters" role="group" aria-label="Filtros">{filters.map((item) => <button key={item.key} type="button" className={`offer-filter offer-filter--${item.tone}${chosen === item ? ' offer-filter--selected' : ''}`} aria-pressed={chosen === item} onClick={() => setFilter(chosen === item ? 'all' : item.key)}><span>{item.label}</span><strong>{all.filter(item.match).length}</strong></button>)}</div>
  </div>
  return <AdminWorkspace Sidebar={Sidebar} WorkspaceTabs={WorkspaceTabs} navigationProps={navigationProps} title="Separado" actions={toolbar}>
    <div className="separation-screen">
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
      {!items && !error && <p role="status">Carregando...</p>}
      {items && !shown.length && <p className="separation-empty">{query.trim() ? 'Nenhuma OS ou grupo encontrado para a busca.' : chosen.key === 'all' ? 'Nenhuma OS em andamento com material.' : chosen.key === 'groups' ? 'Nenhum grupo com material separado.' : 'Nenhuma OS neste filtro.'}</p>}
      {items && shown.length > 0 && <>
        <section className="separation-block" aria-label="Serviços internos">
          <h2 className="separation-block-title"><span>Serviços internos</span><strong>{inside.length}</strong></h2>
          {inside.map(card)}
          {!inside.length && <p className="separation-empty">{query.trim() ? 'Nenhuma OS interna encontrada para a busca.' : 'Nenhuma OS interna neste filtro.'}</p>}
        </section>
        <section className="separation-block" aria-label="Serviços externos">
          <h2 className="separation-block-title"><button type="button" aria-expanded={outsideShown} onClick={() => setExternalOpen(!outsideShown)}><span>Serviços externos</span><strong>{outside.length}</strong><ChevronDown className="separation-card-arrow" size={20} aria-hidden="true" /></button></h2>
          {outsideShown && outside.map(card)}
          {outsideShown && !outside.length && <p className="separation-empty">{query.trim() ? 'Nenhuma OS externa encontrada para a busca.' : 'Nenhuma OS externa neste filtro.'}</p>}
        </section>
      </>}
    </div>
    {notice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{notice}</p>}
    {action?.kind === 'group' && <GroupModal group={action.order} orders={options.orders} materials={options.materials} onDone={saved} onClose={() => setAction(null)} />}
    {action?.kind === 'separate' && <SeparateModal order={action.order} lines={action.lines} materials={options.materials} onDone={done('separate')} onClose={() => setAction(null)} />}
    {action?.kind === 'deliver' && <DeliverModal order={action.order} lines={action.lines} employees={options.employees} onDone={done('deliver')} onClose={() => setAction(null)} />}
    {action?.kind === 'return' && <ReturnModal order={action.order} line={action.lines[0]} onDone={done('return')} onClose={() => setAction(null)} />}
    {action?.kind === 'history' && <SeparationHistoryModal order={action.order} onClose={() => setAction(null)} />}
  </AdminWorkspace>
}

function OrderCard({ order, icons, open, onToggle, onStart, onOrder, onHistory, onLeftovers }) {
  const { group } = order
  const wanted = order.lines.filter((line) => line.missing > 0), table = order.lines.filter((line) => line.table > 0)
  // What the stock has first; a planned material without a stock item still needs its item chosen, so it only opens alone.
  const inStock = wanted.filter((line) => line.materialId != null && line.balance > 0), available = inStock.length ? inStock : wanted.filter((line) => line.materialId == null)
  const chips = [
    !order.completed && wanted.length && { tone: 'missing', text: `Falta separar ${plural(wanted.length, 'material', 'materiais')}` },
    table.length && { tone: order.completed ? 'left' : 'table', text: group ? plural(table.length, 'material separado', 'materiais separados') : `${plural(table.length, 'material', 'materiais')} na mesa` },
    count(order, 'used') && { tone: 'used', text: `${plural(count(order, 'used'), 'material usado', 'materiais usados')}` },
    !order.completed && !wanted.length && !table.length && (group ? !count(order, 'used') && { tone: 'ready', text: 'Tudo devolvido' } : { tone: 'ready', text: 'Nada a separar' }),
  ].filter(Boolean)
  return <article className={`separation-card${open ? ' separation-card--open' : ''}${left(order) ? ' separation-card--left' : ''}${group ? ' separation-card--group' : ''}`} aria-label={order.code}>
    <button type="button" className="separation-card-heading" aria-expanded={open} onClick={onToggle}>
      <span className="separation-card-work"><strong>{upper(order.title)}</strong><small>{group ? `Grupo ${order.code} · ${order.orders.map((item) => item.code).join(', ') || 'sem OS'}` : `${order.code} · ${order.company || 'Sem cliente'}`}</small></span>
      <span className="separation-card-deadline">{group ? <><small>Criado em</small>{dateLabel(bahiaDay(order.createdAt))}</> : <><small>Prazo</small>{order.deadline ? dateLabel(order.deadline) : '—'}</>}</span>
      <span className="separation-chips">{order.urgency === 'emergency' && <em className="separation-chip separation-chip--emergency">Emergência</em>}{order.completed && <em className="separation-chip">OS concluída</em>}{chips.map((chip) => <em key={chip.tone} className={`separation-chip separation-chip--${chip.tone}`}>{chip.text}</em>)}</span>
      <ChevronDown className="separation-card-arrow" size={20} aria-hidden="true" />
    </button>
    {open && <div className="separation-card-body">
      {left(order) && <div className="separation-leftovers" role="note"><h3><TriangleAlert size={17} aria-hidden="true" />A OS foi concluída com material na mesa</h3><LeftoverButtons code={order.code} onDone={onLeftovers} /></div>}
      <div className="separation-card-actions">
        {!order.completed && !group && <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={!available.length} title={available.length ? undefined : wanted.length ? 'O estoque não tem o material que falta' : 'Nada a separar'} onClick={() => onStart('separate', order, available)}><PackageOpen size={16} aria-hidden="true" />Separar o que falta</button>}
        {!order.completed && <button type="button" className="admin-tool-button" disabled={!table.length} onClick={() => onStart('deliver', order, table)}><HandHelping size={16} aria-hidden="true" />{group ? 'Entregar o que está separado' : 'Entregar o que está na mesa'}</button>}
        {!order.completed && <button type="button" className="admin-tool-button" onClick={() => onStart('separate', order, [])}><PackagePlus size={16} aria-hidden="true" />Separar outro material</button>}
        {group && <button type="button" className="admin-tool-button" onClick={() => onStart('group', order)}><PencilLine size={16} aria-hidden="true" />Editar grupo</button>}
        <button type="button" className="admin-tool-button" disabled={!order.lastAt} onClick={onHistory}><History size={16} aria-hidden="true" />Histórico</button>
        {!group && <button type="button" className="admin-tool-button" onClick={() => onOrder(order.code)}>Ver OS</button>}
      </div>
      {group && order.orders.length > 0 && <ul className="separation-group-list" aria-label="OS do grupo">{order.orders.map((item) => <li key={item.code}><button type="button" onClick={() => onOrder(item.code)}>{item.code}</button> {upper(item.title)}{item.completed && <em className="separation-tag">OS concluída</em>}</li>)}</ul>}
      {group ? <table className="separation-table"><thead><tr><th>Material</th><th>OS</th><th>Separado</th><th>Usado</th><th>No estoque</th><th>Ações</th></tr></thead><tbody>{order.lines.map((line) => <GroupRow key={line.key} order={order} line={line} icons={icons} onStart={onStart} />)}
        {!order.lines.length && <tr><td colSpan={6} className="separation-empty">Todo o material deste grupo foi devolvido.</td></tr>}</tbody></table> : <table className="separation-table"><thead><tr><th>Material</th><th>Previsto</th><th>Falta separar</th><th>Na mesa</th><th>Usado</th><th>No estoque</th><th>Ações</th></tr></thead><tbody>{order.lines.map((line) => <MaterialRow key={line.key} order={order} line={line} icons={icons} onStart={onStart} />)}
        {!order.lines.length && <tr><td colSpan={7} className="separation-empty">Esta OS não tem material previsto.</td></tr>}</tbody></table>}
    </div>}
  </article>
}

const bahiaDay = (at) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Bahia' })
const amountOf = (value, unit) => value > 0 ? formatQuantity(value, unit) : '—'
function RowActions({ order, line, onStart }) {
  return <>
    {line.table > 0 && <button type="button" className="admin-tool-button" aria-label={`Entregar ${line.name}`} onClick={() => onStart('deliver', order, [line])}><HandHelping size={15} aria-hidden="true" />Entregar</button>}
    {(line.table > 0 || line.used > 0) && <button type="button" className="admin-tool-button" aria-label={`Devolver ${line.name}`} onClick={() => onStart('return', order, [line])}><Undo2 size={15} aria-hidden="true" />Devolver</button>}
  </>
}
const Leftover = ({ line }) => line.leftover > 0 && <small>Sobra devolvida: {formatQuantity(line.leftover, line.unit)}</small>

function GroupRow({ order, line, icons, onStart }) {
  return <tr>
    <td data-label="Material"><span className="separation-material-cell">{line.icon && <MaterialVisual icon={line.icon} photo={line.photo} name={line.name} iconSet={icons[line.stock]} />}<span><strong>{upper(line.name)}</strong>{line.stock === 'admin' && <span className="separation-tags"><em className="separation-tag">{stockTitles.admin}</em></span>}</span></span></td>
    <td data-label="OS">{line.orderCode ? <><span className="separation-line-code">{line.orderCode}</span><small>{upper(line.orderTitle)}</small></> : 'Sem OS'}</td>
    <td data-label="Separado" className={line.table > 0 ? 'separation-number--table' : ''}>{amountOf(line.table, line.unit)}</td>
    <td data-label="Usado">{amountOf(line.used, line.unit)}<Leftover line={line} /></td>
    <td data-label="No estoque">{line.balance == null ? <small>Fora do estoque</small> : formatQuantity(line.balance, line.unit)}</td>
    <td data-label="Ações"><span className="separation-row-actions"><RowActions order={order} line={line} onStart={onStart} /></span></td>
  </tr>
}

function MaterialRow({ order, line, icons, onStart }) {
  const amount = (value) => amountOf(value, line.unit), used = line.used + line.taken, linked = line.materialId != null
  const over = !line.outside && line.planned > 0 && line.taken + line.used + line.table > line.planned + 1e-6
  return <tr>
    <td data-label="Material"><span className="separation-material-cell">{linked && line.icon && <MaterialVisual icon={line.icon} photo={line.photo} name={line.name} iconSet={icons[line.stock]} />}<span><strong>{upper(line.name)}</strong>{line.details.map((detail) => <small key={detail}>{detail}</small>)}
      <span className="separation-tags">{line.stock === 'admin' && <em className="separation-tag">{stockTitles.admin}</em>}{line.outside && <em className="separation-tag separation-tag--outside">Fora do previsto</em>}{over && <em className="separation-tag separation-tag--outside">Acima do previsto</em>}{line.toBuy > 0 && !order.completed && <em className="separation-tag separation-tag--buy">Aguardando compra: {formatQuantity(line.toBuy, line.unit)}</em>}</span></span></span></td>
    <td data-label="Previsto">{amount(line.planned)}</td>
    <td data-label="Falta separar" className={line.missing > 0 ? 'separation-number--missing' : ''}>{amount(line.missing)}</td>
    <td data-label="Na mesa" className={line.table > 0 ? 'separation-number--table' : ''}>{amount(line.table)}{line.inGroups.map((item) => <small key={item.name}>{formatQuantity(item.table, line.unit)} no grupo {upper(item.name)}</small>)}</td>
    <td data-label="Usado">{amount(used)}<Leftover line={line} /></td>
    <td data-label="No estoque">{line.balance == null ? <small>{linked ? 'Fora do estoque' : 'Sem vínculo'}</small> : formatQuantity(line.balance, line.unit)}</td>
    <td data-label="Ações"><span className="separation-row-actions">
      {!order.completed && <button type="button" className="admin-tool-button" disabled={linked && !(line.balance > 0)} title={linked && !(line.balance > 0) ? 'Sem saldo no estoque' : undefined} aria-label={`Separar ${line.name}`} onClick={() => onStart('separate', order, [line])}><PackageOpen size={15} aria-hidden="true" />Separar</button>}
      <RowActions order={order} line={line} onStart={onStart} />
    </span></td>
  </tr>
}
