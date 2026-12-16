import { useEffect, useMemo, useRef, useState } from 'react'
import { SlidersHorizontal, X } from 'lucide-react'
import { lockPageScroll } from './scrollLock.js'
import { backdropClose } from './dialogBackdrop.js'
import { clearWorkFilter, dateLabels, describeWorkFilters, emptyWorkFilters, hasLabels, listLabels, normalizeWorkFilters, workFilterOptions, workFilterScreens, workFiltersProblem } from './workFilters.js'
import './workFilters.css'

// "Filtros" of Ofertas e serviços, Serviços em andamento and Serviços concluídos (2026-12-15): the button says how many are
// in use and opens the window; below the list tools, a chip for each one, with its "×", and "Limpar filtros".
// `facts`: the facts of every record of the screen (src/workFilters.js), for the choices of the lists; `preview(draft)`: how
// many records the screen would show with the filters being typed (the tab and the search kept).
export function WorkFiltersButton({ screen, filters, onChange, facts, preview, disabled = false }) {
  const [open, setOpen] = useState(false)
  const inUse = describeWorkFilters(filters, screen).length
  return <>
    <button type="button" className={`admin-tool-button work-filters-button${inUse ? ' work-filters-button--active' : ''}`} disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <SlidersHorizontal size={16} aria-hidden="true" />Filtros{inUse > 0 && <span className="work-filters-count" aria-label={`${inUse} em uso`}>{inUse}</span>}
    </button>
    {open && <WorkFiltersModal screen={screen} filters={filters} facts={facts} preview={preview} onClose={() => setOpen(false)} onApply={(next) => { onChange(next); setOpen(false) }} />}
  </>
}

export function WorkFilterChips({ screen, filters, onChange }) {
  const chips = describeWorkFilters(filters, screen)
  if (!chips.length) return null
  return <div className="work-filter-chips" role="group" aria-label="Filtros em uso">
    <span className="work-filter-chips-title">Filtros:</span>
    {chips.map((chip) => <span className="work-filter-chip" key={chip.key}>{chip.text}<button type="button" aria-label={`Tirar o filtro ${chip.text}`} title="Tirar este filtro" onClick={() => onChange(clearWorkFilter(filters, chip.key))}><X size={13} aria-hidden="true" /></button></span>)}
    <button type="button" className="work-filter-clear" onClick={() => onChange({ ...emptyWorkFilters, dateField: filters.dateField })}>Limpar filtros</button>
  </div>
}

// The words of the three choices: documents "Com"/"Sem", the others "Sim"/"Não".
const yesNo = new Set(['emailed', 'order', 'emergency', 'pendingMaterial', 'multiItem'])

function WorkFiltersModal({ screen, filters, facts, preview, onClose, onApply }) {
  const config = workFilterScreens[screen] || workFilterScreens.offers
  const [draft, setDraft] = useState(() => normalizeWorkFilters(filters, screen))
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current, previousFocus = document.activeElement
    element.showModal()
    const unlock = lockPageScroll()
    return () => { element.close(); unlock(); previousFocus?.focus?.({ preventScroll: true }) }
  }, [])
  const options = useMemo(() => workFilterOptions(facts), [facts])
  const problem = workFiltersProblem(draft)
  const shown = problem ? null : preview?.(draft)
  const set = (field) => (event) => setDraft((current) => ({ ...current, [field]: event.target.value }))
  const setHas = (key, value) => setDraft((current) => { const has = { ...current.has }; if (value) has[key] = value; else delete has[key]; return { ...current, has } })
  const toggleStage = (code) => setDraft((current) => ({ ...current, stages: current.stages.includes(code) ? current.stages.filter((item) => item !== code) : [...current.stages, code] }))
  const apply = (event) => { event.preventDefault(); if (!problem) onApply(draft) }
  const range = (fact, label, unit, hint) => <fieldset className="work-filter-range">
    <legend>{label}{unit && <small> ({unit})</small>}</legend>
    <input type="text" inputMode="decimal" aria-label={`${label}: mínimo`} placeholder="Mínimo" value={draft[`${fact}Min`]} onChange={set(`${fact}Min`)} />
    <span aria-hidden="true">a</span>
    <input type="text" inputMode="decimal" aria-label={`${label}: máximo`} placeholder="Máximo" value={draft[`${fact}Max`]} onChange={set(`${fact}Max`)} />
    {hint && <small className="work-filter-hint">{hint}</small>}
  </fieldset>
  const select = (key, choices) => <label className="work-filter-field" key={key}>{listLabels[key]}
    <select value={draft[key]} onChange={set(key)}>
      <option value="">Todos</option>
      {choices.map((choice) => Array.isArray(choice) ? <option key={choice[0]} value={choice[0]}>{choice[1]}</option> : <option key={choice} value={choice}>{choice}</option>)}
      {/* A choice saved before that no record has now stays visible, so it can be seen and taken back. */}
      {draft[key] && !choices.some((choice) => (Array.isArray(choice) ? choice[0] : choice) === draft[key]) && <option value={draft[key]}>{draft[key]}</option>}
    </select>
  </label>
  return <dialog ref={dialog} className="work-filters-modal" aria-labelledby="work-filters-title" onCancel={(event) => { event.preventDefault(); onClose() }} {...backdropClose(onClose)}>
    <form onSubmit={apply}>
      <header className="work-filters-heading">
        <div><h2 id="work-filters-title">Filtros avançados</h2><p>Valem junto com a aba escolhida e com a busca. Deixe em branco o que não quiser filtrar.</p></div>
        <button type="button" className="work-filters-close" onClick={onClose} aria-label="Fechar" title="Fechar">×</button>
      </header>
      <div className="work-filters-body">
        <section className="work-filters-section">
          <h3>Período</h3>
          <div className="work-filter-dates">
            <label className="work-filter-field">Data<select value={draft.dateField} onChange={set('dateField')}>{config.dates.map((key) => <option key={key} value={key}>{dateLabels[key]}</option>)}</select></label>
            <label className="work-filter-field">De<input type="date" value={draft.from} onChange={set('from')} /></label>
            <label className="work-filter-field">Até<input type="date" value={draft.to} min={draft.from || undefined} onChange={set('to')} /></label>
          </div>
        </section>
        <section className="work-filters-section">
          <h3>Valores e quantidade</h3>
          <div className="work-filter-ranges">
            {range('value', config.valueLabel, 'R$')}
            {range('margin', 'Margem de lucro', '%', 'A margem da proposta, como em “Proposta aceita”.')}
            {range('quantity', 'Quantidade')}
          </div>
        </section>
        <section className="work-filters-section">
          <div className="work-filters-section-title"><h3>Etapas</h3>
            {draft.stages.length > 1 && <div className="work-filter-toggle" role="radiogroup" aria-label="Como combinar as etapas">
              {[['all', 'Todas as marcadas'], ['any', 'Qualquer uma']].map(([key, label]) => <button key={key} type="button" role="radio" aria-checked={draft.stagesMode === key} onClick={() => setDraft((current) => ({ ...current, stagesMode: key }))}>{label}</button>)}
            </div>}
          </div>
          {options.stages.length ? options.stages.map(([group, stages]) => <div className="work-filter-stage-group" key={group || 'outras'} role="group" aria-label={group || 'Outras etapas'}>
            {group && <span>{group}</span>}
            <div>{stages.map(([code, name]) => <button type="button" key={code} className="work-filter-stage" aria-pressed={draft.stages.includes(code)} onClick={() => toggleStage(code)}>{name}</button>)}</div>
          </div>) : <p className="work-filter-hint">Nenhuma etapa nas {screen === 'offers' ? 'ofertas' : 'OS'} desta tela.</p>}
        </section>
        <section className="work-filters-section">
          <h3>Números, notas e anexos</h3>
          <div className="work-filter-flags">
            {config.has.map((key) => <div className="work-filter-flag" key={key} role="radiogroup" aria-label={hasLabels[key]}>
              <span>{hasLabels[key]}</span>
              <div className="work-filter-toggle">{[['', 'Todos'], ['yes', yesNo.has(key) ? 'Sim' : 'Com'], ['no', yesNo.has(key) ? 'Não' : 'Sem']].map(([value, label]) => <button key={value || 'any'} type="button" role="radio" aria-checked={(draft.has[key] || '') === value} onClick={() => setHas(key, value)}>{label}</button>)}</div>
            </div>)}
          </div>
        </section>
        <section className="work-filters-section">
          <h3>Cliente, pessoas e proposta</h3>
          <div className="work-filter-lists">{config.lists.map((key) => select(key, options[key] || []))}</div>
        </section>
      </div>
      <footer className="work-filters-actions">
        <button type="button" className="work-filter-clear" onClick={() => setDraft({ ...emptyWorkFilters, dateField: draft.dateField })}>Limpar tudo</button>
        {problem ? <p className="work-filter-problem" role="alert">{problem}</p> : <span className="work-filter-preview" aria-live="polite">{shown == null ? '' : shown === 1 ? '1 resultado' : `${shown} resultados`}</span>}
        <button type="button" className="admin-tool-button" onClick={onClose}>Cancelar</button>
        <button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(problem)}>Aplicar filtros</button>
      </footer>
    </form>
  </dialog>
}
