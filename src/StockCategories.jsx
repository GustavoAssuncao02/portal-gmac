import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { CategorySymbol } from './MaterialAppearance.jsx'
import './stockCategories.css'

// Categorias do estoque (2026-12-05, server/stockCategories.js): each stock has its own list, managed on its screen
// ("Categorias") and in the entry window ("+ Nova categoria"). The category of a material is its `icon` key.
// Patrimônio (2026-12-19, server/fixedAssets.js) keeps its own list with the same window.
export const stockTitles = { factory: 'Estoque', admin: 'Estoque Administrativo', assets: 'Patrimônio' }
const route = (stock) => stock === 'assets' ? '/fixed-assets/categories' : `/stock-categories/${stock}`
const stockWords = { one: 'material', many: 'materiais', none: 'Nenhum material', example: 'Ex.: Conexões', last: 'O estoque precisa de pelo menos uma categoria.' }
const assetWords = { one: 'patrimônio', many: 'patrimônios', none: 'Nenhum patrimônio', example: 'Ex.: Equipamentos de solda', last: 'O patrimônio precisa de pelo menos uma categoria.' }
const wordsOf = (stock) => stock === 'assets' ? assetWords : stockWords

// The categories of a stock: the fixed list until the server answers. `apply(result)` takes an answer of the routes.
export function useStockCategories(stock, fallback) {
  const [state, setState] = useState({ items: fallback, icons: [] })
  useEffect(() => {
    let alive = true
    payableRequest(route(stock)).then((result) => { if (alive) setState(result) }).catch(() => {})
    return () => { alive = false }
  }, [stock])
  return [state.items, state.icons, (result) => setState(result)]
}

// Name + icon of a category. Enter saves it (it may sit inside the form of the entry window, which must not be sent).
export function CategoryForm({ icons, example = stockWords.example, initial = null, busy = false, error = '', saveLabel = 'Salvar', onCancel, onSave }) {
  const [label, setLabel] = useState(initial?.label || ''), [icon, setIcon] = useState(initial?.icon || icons[0] || 'Archive')
  const save = () => { if (label.trim() && !busy) onSave({ label: label.trim(), icon }) }
  return <div className="stock-category-form">
    <label>Nome da categoria<input value={label} maxLength={40} autoFocus disabled={busy} placeholder={example} onChange={(event) => setLabel(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); save() } }} /></label>
    <fieldset disabled={busy}><legend>Ícone</legend>
      <div className="stock-category-icons">{icons.map((name, index) => <button key={name} type="button" aria-label={`Ícone ${index + 1}`} aria-pressed={icon === name} onClick={() => setIcon(name)}><CategorySymbol icon={name} size={18} /></button>)}</div>
    </fieldset>
    {error && <p className="workflow-error" role="alert">{error}</p>}
    <div className="stock-category-form-actions"><button type="button" className="admin-tool-button" disabled={busy} onClick={onCancel}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || !label.trim()} onClick={save}>{busy ? 'Salvando...' : saveLabel}</button></div>
  </div>
}

// "Categorias" of a stock screen: create, edit and delete. Deleting one with materials asks where they go.
export function StockCategoriesModal({ stock, onClose, onChanged }) {
  const [data, setData] = useState(null), [form, setForm] = useState(null), [removing, setRemoving] = useState(null), [moveTo, setMoveTo] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { payableRequest(route(stock)).then(setData).catch((caught) => setError(caught.message)) }, [stock])
  async function run(task) {
    setBusy(true); setError('')
    try { const result = await task(); setData(result); setForm(null); setRemoving(null); await onChanged?.(result) }
    catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const save = (values) => run(() => form.key ? payableRequest(`${route(stock)}/${encodeURIComponent(form.key)}`, 'PUT', values) : payableRequest(route(stock), 'POST', values))
  const remove = () => run(() => payableRequest(`${route(stock)}/${encodeURIComponent(removing.key)}`, 'DELETE', { moveTo }))
  const words = wordsOf(stock), plural = (count) => count === 0 ? words.none : `${count} ${count === 1 ? words.one : words.many}`
  const items = data?.items || [], others = removing ? items.filter((item) => item.key !== removing.key) : []
  return <PayableModal title={`Categorias · ${stockTitles[stock]}`} className="stock-categories-modal" busy={busy} onClose={onClose}>
    <p className="payable-hint">As categorias aparecem nos filtros do {stockTitles[stock]} e {stock === 'assets' ? 'no cadastro' : 'na entrada de material'}.</p>
    {!data ? !error && <p role="status">Carregando categorias...</p> : <>
      {form ? <CategoryForm key={form.key || 'new'} icons={data.icons} example={words.example} initial={form.key ? items.find((item) => item.key === form.key) : null} busy={busy} error={error} saveLabel={form.key ? 'Salvar' : 'Criar categoria'} onCancel={() => { setForm(null); setError('') }} onSave={save} />
        : <div className="stock-categories-top"><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => { setError(''); setRemoving(null); setForm({ key: null }) }}><Plus size={16} />Nova categoria</button></div>}
      <ul className="stock-categories-list" aria-label="Categorias">
        {items.map((item) => <li key={item.key}>
          <div className="stock-categories-row"><span className="stock-categories-icon"><CategorySymbol icon={item.icon} size={18} /></span><span className="stock-categories-name"><strong>{item.label}</strong><small>{plural(item.count)}</small></span>
            <button type="button" className="admin-tool-button" disabled={busy} aria-label={`Editar ${item.label}`} onClick={() => { setError(''); setRemoving(null); setForm({ key: item.key }) }}><Pencil size={14} />Editar</button>
            <button type="button" className="admin-tool-button" disabled={busy || items.length === 1} title={items.length === 1 ? words.last : undefined} aria-label={`Excluir ${item.label}`} onClick={() => { setError(''); setForm(null); setRemoving(item); setMoveTo(items.find((other) => other.key !== item.key)?.key || '') }}><Trash2 size={14} />Excluir</button></div>
          {removing?.key === item.key && <div className="stock-categories-remove" role="group" aria-label={`Excluir ${item.label}`}>
            <strong>Excluir a categoria “{item.label}”?</strong>
            {item.count > 0 ? <label>{item.count === 1 ? `O ${words.one} desta categoria vai para:` : `Os ${item.count} ${words.many} desta categoria vão para:`}<select value={moveTo} disabled={busy} onChange={(event) => setMoveTo(event.target.value)}>{others.map((other) => <option key={other.key} value={other.key}>{other.label}</option>)}</select></label> : <span>{words.none} está nela.</span>}
            {error && <p className="workflow-error" role="alert">{error}</p>}
            <div className="stock-category-form-actions"><button type="button" className="admin-tool-button" disabled={busy} onClick={() => setRemoving(null)}>Cancelar</button><button type="button" className="admin-tool-button stock-categories-delete" disabled={busy} onClick={remove}>{busy ? 'Excluindo...' : 'Excluir'}</button></div>
          </div>}
        </li>)}
      </ul>
    </>}
    {error && !form && !removing && <p className="workflow-error" role="alert">{error}</p>}
  </PayableModal>
}

// The "Categoria" of a material in the entry window: the categories of its stock with their icons, and "+ Nova categoria".
export function CategoryPicker({ stock, categories, icons, value, label, invalid = false, disabled = false, onChange, onCreated }) {
  const [open, setOpen] = useState(false), [creating, setCreating] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => { if (!box.current?.contains(event.target)) { setOpen(false); setCreating(false) } }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  const selected = categories.find((item) => item.key === value)
  async function create(values) {
    setBusy(true); setError('')
    try { const result = await payableRequest(route(stock), 'POST', values); onCreated(stock, result); onChange(result.item.key); setCreating(false); setOpen(false) }
    catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <div className="stock-category-picker" ref={box}>
    <button type="button" className={`stock-category-current${invalid ? ' is-invalid' : ''}`} aria-label={label} aria-haspopup="true" aria-expanded={open} disabled={disabled} onClick={() => { setOpen(!open); setCreating(false); setError('') }}>
      {selected ? <><CategorySymbol icon={selected.icon} size={16} /><span>{selected.label}</span></> : <span className="stock-category-placeholder">Selecione</span>}<ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="stock-category-menu">
      {creating ? <CategoryForm icons={icons} example={wordsOf(stock).example} busy={busy} error={error} saveLabel="Criar e usar" onCancel={() => { setCreating(false); setError('') }} onSave={create} />
        : <><div className="stock-category-options" role="group" aria-label={label}>{categories.map((item) => <button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => { onChange(item.key); setOpen(false) }}><CategorySymbol icon={item.icon} size={16} />{item.label}</button>)}</div>
          {icons.length > 0 && <button type="button" className="stock-category-new" onClick={() => setCreating(true)}><Plus size={15} />Nova categoria</button>}</>}
    </div>}
  </div>
}
