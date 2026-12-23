import { useMemo, useState } from 'react'
import { FilterChips, FilterFlag, FilterToggle, FilterWindow, FiltersButton, MultiChoice } from './FilterWindow.jsx'
import { asksSettled, authorLists, clearFinanceFilter, describeFinanceFilters, emptyFinanceFilters, financeChoices, financeFiltersProblem, financeFilterScreens, flagLabels, normalizeFinanceFilters, yesNoFlags } from '../server/financeFilterRules.js'
import { classificationLabel } from '../server/accountPlanRules.js'
import { bankOptionLabel } from './BankSelect.jsx'
import { upper } from './displayCase.js'

// "Filtros" of Contas a Pagar, Contas a Receber, Tesouraria (2026-12-18) and Notas fiscais recebidas (2026-12-19), as in the
// Operação screens: the button opens the window with every filter and the ones in use show as chips. The rules are in
// server/financeFilterRules.js, the same of the file exported.

// The choices of the lists, from every row of the screen: suppliers and clients in capital letters, the classifications by group
// and in the order of their codes, and the banks with the name of today.
export function useFinanceChoices(rows, reads, { classifications, banks }) {
  return useMemo(() => {
    const choices = financeChoices(rows, reads, { banks: new Map((banks || []).map((bank) => [bank.id, bankOptionLabel(bank)])) }), codes = new Map((classifications || []).map((item) => [item.id, item]))
    const code = (choice) => codes.get(choice.value) ? `${codes.get(choice.value).groupCode || ''} ${classificationLabel(codes.get(choice.value))}` : '~'
    return {
      ...choices,
      people: choices.people.map((choice) => ({ ...choice, label: upper(choice.label) })),
      classifications: choices.classifications.map((choice) => { const item = codes.get(choice.value); return item ? { value: choice.value, name: item.name, label: classificationLabel(item), group: `${item.groupCode} · ${item.groupName || 'Sem grupo'}` } : choice })
        .sort((left, right) => code(left).localeCompare(code(right), 'pt-BR', { numeric: true })),
    }
  }, [rows, reads, classifications, banks])
}

// `shortcut`: the quick filters of the screen already show this period (or this Origem), so it is not repeated in the chips.
const inUseOf = (filters, screen, choices, shortcut) => describeFinanceFilters(filters, screen, { choices }).filter((chip) => !shortcut?.(chip.key))

export function FinanceFiltersButton({ screen, filters, initial, choices, shortcut, preview, onChange }) {
  const [open, setOpen] = useState(false)
  return <>
    <FiltersButton count={inUseOf(filters, screen, choices, shortcut).length} onClick={() => setOpen(true)} />
    {open && <FinanceFiltersWindow screen={screen} filters={filters} initial={initial} choices={choices} preview={preview} onClose={() => setOpen(false)} onApply={(next) => { onChange(next); setOpen(false) }} />}
  </>
}

export function FinanceFilterChips({ screen, filters, choices, shortcut, onChange, onClear }) {
  return <div className="finance-filter-chips"><FilterChips chips={inUseOf(filters, screen, choices, shortcut)} onRemove={(key) => onChange(clearFinanceFilter(filters, key, screen))} onClear={onClear} /></div>
}

const listTitles = { payables: 'Fornecedor, classificação e pagamento', receivables: 'Cliente, classificação e recebimento', treasury: 'Favorecido, classificação e banco' }
const settledNames = { payables: 'contas pagas', receivables: 'contas recebidas' }
function FinanceFiltersWindow({ screen, filters, initial, choices, preview, onClose, onApply }) {
  const config = financeFilterScreens[screen], [draft, setDraft] = useState(() => normalizeFinanceFilters(filters, screen))
  const problem = financeFiltersProblem(draft, screen)
  const put = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  const set = (field) => (event) => put(field, event.target.value)
  const setHas = (key, value) => setDraft((current) => { const has = { ...current.has }; if (value) has[key] = value; else delete has[key]; return { ...current, has } })
  const { state } = config, authorKeys = new Set(authorLists.map(([key]) => key))
  const listsOf = (rows) => <div className="finance-filter-lists">{rows.map(([key, label, all]) => <MultiChoice key={key} label={label} all={all} options={choices[key] || []} value={draft[key]} onChange={(value) => put(key, value)} />)}</div>
  const authors = config.lists.filter(([key]) => authorKeys.has(key))
  return <FilterWindow description="Valem junto com a busca. Deixe em branco o que não quiser filtrar." problem={problem} preview={problem ? null : preview(draft)} onClose={onClose} onApply={() => onApply(draft)} onClear={() => setDraft((current) => ({ ...emptyFinanceFilters(screen), ...initial, search: current.search }))}>
    <section className="work-filters-section">
      <h3>Período</h3>
      <div className="work-filter-dates">
        <label className="work-filter-field">Tipo de data<select value={draft.dateField} onChange={set('dateField')}>{Object.entries(config.dates).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="work-filter-field">De<input type="date" value={draft.start} onChange={set('start')} /></label>
        <label className="work-filter-field">Até<input type="date" value={draft.end} min={draft.start || undefined} onChange={set('end')} /></label>
      </div>
      {config.dateNotes?.[draft.dateField] && <p className="work-filter-hint">{config.dateNotes[draft.dateField]}</p>}
    </section>
    <section className="work-filters-section">
      <h3>{config.valueLabel}</h3>
      <div className="finance-filter-values">
        <label className="work-filter-field">Valor mínimo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMin} onChange={set('valueMin')} /></label>
        <label className="work-filter-field">Valor máximo (R$)<input type="text" inputMode="decimal" placeholder="0,00" value={draft.valueMax} onChange={set('valueMax')} /></label>
      </div>
    </section>
    <section className="work-filters-section">
      <h3>{state.label}</h3>
      <FilterToggle className="finance-filter-state" label={state.label} options={state.options} value={draft[state.key]} onChange={(value) => put(state.key, value)} />
      {settledNames[screen] && !draft[state.key] && asksSettled(draft) && <p className="work-filter-hint">Com banco, forma, data ou dados da baixa no filtro, a lista mostra as {settledNames[screen]}.</p>}
    </section>
    <section className="work-filters-section">
      <h3>{config.titles?.lists || listTitles[screen]}</h3>
      {listsOf(config.lists.filter(([key]) => !authorKeys.has(key)))}
    </section>
    {authors.length > 0 && <section className="work-filters-section">
      <h3>Lançamento e alteração</h3>
      {listsOf(authors)}
    </section>}
    <section className="work-filters-section">
      <h3>{config.titles?.flags || 'Documentos e baixa'}</h3>
      <div className="work-filter-flags">{config.flags.map((key) => <FilterFlag key={key} label={flagLabels[key]} words={yesNoFlags.has(key) ? ['Sim', 'Não'] : undefined} value={draft.has[key]} onChange={(value) => setHas(key, value)} />)}</div>
    </section>
  </FilterWindow>
}
