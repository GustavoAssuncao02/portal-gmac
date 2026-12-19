import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { lockPageScroll } from './scrollLock.js'
import { backdropClose } from './dialogBackdrop.js'
import { fold, listText } from '../server/filterValues.js'
import './workFilters.css'

// The window "Filtros avançados", its button and the chips of the filters in use: one look for the Operação screens
// (src/WorkFilters.jsx) and for Contas a Pagar, Contas a Receber and Tesouraria (src/FinanceFilters.jsx).
export const FiltersButton = ({ count, disabled = false, onClick }) => <button type="button" className={`admin-tool-button work-filters-button${count ? ' work-filters-button--active' : ''}`} disabled={disabled} aria-haspopup="dialog" onClick={onClick}>
  <SlidersHorizontal size={16} aria-hidden="true" />Filtros{count > 0 && <span className="work-filters-count" aria-label={`${count} em uso`}>{count}</span>}
</button>

// `chips`: [{ key, text }]; `onClear`, only where the screen has no "Limpar filtros" of its own.
export function FilterChips({ chips, onRemove, onClear }) {
  if (!chips.length) return null
  return <div className="work-filter-chips" role="group" aria-label="Filtros em uso">
    <span className="work-filter-chips-title">Filtros:</span>
    {chips.map((chip) => <span className="work-filter-chip" key={chip.key}>{chip.text}<button type="button" aria-label={`Tirar o filtro ${chip.text}`} title="Tirar este filtro" onClick={() => onRemove(chip.key)}><X size={13} aria-hidden="true" /></button></span>)}
    {onClear && <button type="button" className="work-filter-clear" onClick={onClear}>Limpar filtros</button>}
  </div>
}

// `preview`: what the screen would show with the filters being chosen; `problem`: what is typed wrong (nothing is applied).
export function FilterWindow({ description, problem, preview, onClear, onApply, onClose, children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current, previousFocus = document.activeElement
    element.showModal()
    const unlock = lockPageScroll()
    return () => { element.close(); unlock(); previousFocus?.focus?.({ preventScroll: true }) }
  }, [])
  return <dialog ref={dialog} className="work-filters-modal" aria-labelledby="work-filters-title" onCancel={(event) => { event.preventDefault(); onClose() }} {...backdropClose(onClose)}>
    <form onSubmit={(event) => { event.preventDefault(); if (!problem) onApply() }}>
      <header className="work-filters-heading">
        <div><h2 id="work-filters-title">Filtros avançados</h2><p>{description}</p></div>
        <button type="button" className="work-filters-close" onClick={onClose} aria-label="Fechar" title="Fechar">×</button>
      </header>
      <div className="work-filters-body">{children}</div>
      <footer className="work-filters-actions">
        <button type="button" className="work-filter-clear" onClick={onClear}>Limpar tudo</button>
        {problem ? <p className="work-filter-problem" role="alert">{problem}</p> : <span className="work-filter-preview" aria-live="polite">{preview}</span>}
        <button type="button" className="admin-tool-button" onClick={onClose}>Cancelar</button>
        <button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(problem)}>Aplicar filtros</button>
      </footer>
    </form>
  </dialog>
}

// One choice among a few, all visible: [[value, label], ...].
export const FilterToggle = ({ label, options, value, onChange, className = '' }) => <div className={`work-filter-toggle ${className}`.trim()} role={label ? 'radiogroup' : undefined} aria-label={label}>{options.map(([key, text]) => <button key={key || 'any'} type="button" role="radio" aria-checked={value === key} onClick={() => onChange(key)}>{text}</button>)}</div>

// "Com"/"Sem" (or "Sim"/"Não") of something that a record may have; "Todos" filters nothing.
export const FilterFlag = ({ label, words = ['Com', 'Sem'], value = '', onChange }) => <div className="work-filter-flag" role="radiogroup" aria-label={label}>
  <span>{label}</span>
  <FilterToggle options={[['', 'Todos'], ['yes', words[0]], ['no', words[1]]]} value={value} onChange={onChange} />
</div>

const PANEL_HEIGHT = 300
// A list that accepts several choices: the button says what is chosen and opens the list, with a search when it is long.
// `options`: [{ value, label, name, group }]; `name`, a shorter text for the button and the chips.
export function MultiChoice({ label, all = 'Todos', options, value, onChange }) {
  const id = useId(), button = useRef(null), panel = useRef(null)
  const [place, setPlace] = useState(null), [search, setSearch] = useState('')
  const open = Boolean(place), known = new Map(options.map((option) => [option.value, option]))
  // A choice saved before that no record has now stays in the list, so it can be seen and taken back.
  const list = [...options, ...value.filter((item) => !known.has(item)).map((item) => ({ value: item, label: 'Não encontrado' }))]
  const names = value.map((item) => known.get(item)?.name || known.get(item)?.label || 'Não encontrado')
  const shown = list.filter((option) => !search.trim() || fold(`${option.group || ''} ${option.label}`).includes(fold(search)))
  // Over the window, next to its button and never cut by its scroll: below it or, without room there, above.
  function measure() {
    const box = button.current.getBoundingClientRect(), below = window.innerHeight - box.bottom - 12, above = box.top - 12, up = below < Math.min(PANEL_HEIGHT, 220) && above > below
    const width = Math.min(Math.max(box.width, 260), window.innerWidth - 16)
    return { left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), width, maxHeight: Math.min(PANEL_HEIGHT, up ? above : below), ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }) }
  }
  const close = (focus = false) => { setPlace(null); setSearch(''); if (focus) button.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => { if (!panel.current?.contains(event.target) && !button.current?.contains(event.target)) close() }
    const move = (event) => { if (event.type === 'resize' || !panel.current?.contains(event.target)) setPlace(measure()) }
    document.addEventListener('mousedown', outside)
    window.addEventListener('resize', move)
    window.addEventListener('scroll', move, true)
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('resize', move); window.removeEventListener('scroll', move, true) }
  }, [open])
  const toggle = (item) => onChange(value.includes(item) ? value.filter((other) => other !== item) : [...value, item])
  const escape = (event) => { if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) } }
  let group = null
  return <div className="work-filter-field multi-choice" onKeyDown={escape}>
    <span id={`${id}-label`}>{label}</span>
    <button ref={button} type="button" className={`multi-choice-button${value.length ? ' multi-choice-button--chosen' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} title={names.length > 1 ? names.join(', ') : undefined} onClick={() => open ? close() : setPlace(measure())}>
      <span id={`${id}-value`}>{names.length ? names.length > 2 ? `${names.length} selecionados` : listText(names) : all}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={panel} className="multi-choice-panel" role="group" aria-label={`Opções de ${label}`} style={place} onKeyDown={escape}>
      {list.length > 7 && <label className="multi-choice-search"><Search size={15} aria-hidden="true" /><input type="text" autoFocus aria-label={`Buscar em ${label}`} placeholder="Buscar" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (shown.length === 1) toggle(shown[0].value) } }} /></label>}
      <div className="multi-choice-list">
        {shown.map((option) => { const title = option.group && option.group !== group ? option.group : null; group = option.group; return <div key={option.value}>{title && <strong className="multi-choice-group">{title}</strong>}<label className="multi-choice-option"><input type="checkbox" checked={value.includes(option.value)} onChange={() => toggle(option.value)} /><span>{option.label}</span></label></div> })}
        {!shown.length && <p className="work-filter-hint">{list.length ? 'Nenhuma opção encontrada.' : 'Nenhuma opção nos lançamentos.'}</p>}
      </div>
      <footer><button type="button" className="work-filter-clear" disabled={!value.length} onClick={() => onChange([])}>Limpar seleção</button><button type="button" className="admin-tool-button" onClick={() => close(true)}>Concluir</button></footer>
    </div>, button.current.closest('dialog') || document.body)}
  </div>
}
