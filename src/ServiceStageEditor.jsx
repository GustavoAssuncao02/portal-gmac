import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useState } from 'react'
import { GripVertical, Repeat, X } from 'lucide-react'
import { baseStageCode, passagesInOrder, passagesOrderMessage, stageActive, stageGroupLabel, stageLabel, stagePassage, stageResourceChoices } from '../server/serviceStages.js'
import { bySector } from './machineSectors.js'
import { minutesLabel, stageTotal } from '../server/entryMode.js'
import { stageGroupTone } from './serviceProgress.js'
import { PayableModal } from './PayableModal.jsx'
import { upper } from './displayCase.js'

function SortableStageItem({ id, label, disabled, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useSortable({ id, disabled, transition: null })
  return <li ref={setNodeRef} data-stage-id={id} className={`offer-stage-item offer-stage-item--selected${isDragging ? ' offer-stage-dragging' : ''}`} style={{ transform: CSS.Transform.toString(transform) }}>
    <button type="button" ref={setActivatorNodeRef} className="offer-stage-drag" {...attributes} {...listeners} disabled={disabled} aria-label={`Reordenar etapa ${label}`} title={`Reordenar ${label}`}><GripVertical size={16} /></button>
    {children}
  </li>
}

// Planned time of a checked stage, typed as hours and minutes and saved in minutes when the field is left. It is
// mandatory (the planning is made from it): while empty it is marked.
// With `pieces`, it is the time of one piece: minutes can have decimals and the total of the order shows beside it.
function StageTimeInput({ label, minutes, disabled, onChange, pieces }) {
  const missing = !(minutes > 0)
  const split = (value) => ({ hours: value ? String(Math.floor(value / 60)) : '', mins: value ? String(Math.round(value % 60 * 100) / 100) : '' })
  const [draft, setDraft] = useState(() => split(minutes))
  useEffect(() => { setDraft(split(minutes)) }, [minutes])
  const commit = () => {
    const typedMinutes = Math.max(0, Number(draft.mins) || 0)
    const total = Math.max(0, Math.floor(Number(draft.hours) || 0)) * 60 + (pieces ? typedMinutes : Math.floor(typedMinutes))
    if (total !== (minutes || 0)) onChange(total || null)
  }
  // The box grows with the number: 140 hours show whole (the arrows of the field take part of it).
  const boxWidth = (value) => ({ width: `max(46px, calc(${String(value).length}ch + 36px))` })
  return <span className={`offer-stage-time${missing ? ' offer-stage-time--missing' : ''}`} title={missing ? `Obrigatório: informe o tempo previsto desta etapa ${pieces ? 'para uma peça' : 'na OS inteira'}` : `Tempo previsto para esta etapa ${pieces ? 'em uma peça' : 'na OS inteira'}`} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) commit() }}>
    <input type="number" min="0" step="1" inputMode="numeric" style={boxWidth(draft.hours)} value={draft.hours} disabled={disabled} aria-label={`Horas previstas de ${label}`} aria-invalid={missing || undefined} placeholder="0" onChange={(event) => setDraft({ ...draft, hours: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit() } }} /><small>h</small>
    <input type="number" min="0" max="59" step={pieces ? 'any' : '1'} inputMode={pieces ? 'decimal' : 'numeric'} style={boxWidth(draft.mins)} value={draft.mins} disabled={disabled} aria-label={`Minutos previstos de ${label}`} aria-invalid={missing || undefined} placeholder="00" onChange={(event) => setDraft({ ...draft, mins: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit() } }} /><small>min{pieces ? ' por peça' : ''}</small>{pieces && !missing && <small className="offer-stage-total">{minutesLabel(stageTotal(minutes, pieces))} no total</small>}
  </span>
}

// Machine or labor service of the stage. A stage configured in Etapas offers only its machines and services (the first is
// the default); without configuration, every one of Máquinas and Serviços. It is mandatory (the operator's
// tablet takes it from the stage): while empty it is marked.
function StageResourceSelect({ code, label, value, options: all, disabled, onChange }) {
  const choices = new Set(stageResourceChoices(code).map((choice) => `${choice.type}:${choice.id}`))
  const allowed = (type) => (item) => !choices.size || choices.has(`${type}:${item.id}`)
  const options = { machines: all.machines.filter(allowed('machine')), laborServices: all.laborServices.filter(allowed('labor-service')) }
  const selected = value ? `${value.type}:${value.id}` : ''
  const known = !value || [...options.machines.map((item) => `machine:${item.id}`), ...options.laborServices.map((item) => `labor-service:${item.id}`)].includes(selected)
  return <select className={`offer-stage-resource${value ? '' : ' offer-stage-resource--missing'}`} value={selected} disabled={disabled} aria-label={`Máquina ou serviço de ${label}`} aria-invalid={!value || undefined} title={value ? 'Máquina ou serviço desta etapa' : 'Obrigatório: escolha a máquina ou o serviço desta etapa'} onChange={(event) => {
    const [type, ...rest] = event.target.value.split(':'), id = rest.join(':')
    onChange(event.target.value ? { type, id } : null)
  }}>
    <option value="">Máquina / serviço</option>
    {!known && <option value={selected}>{upper(value.name)} ({[...all.machines.map((item) => `machine:${item.id}`), ...all.laborServices.map((item) => `labor-service:${item.id}`)].includes(selected) ? 'fora das opções da etapa' : 'fora do cadastro'})</option>}
    {/* Machines come by sector: the same name (Bancada) can exist in more than one, and the group tells them apart. */}
    {bySector(options.machines).map(([sector, group]) => <optgroup key={sector} label={`Máquinas · ${sector}`}>{group.map((item) => <option key={item.id} value={`machine:${item.id}`}>{upper(item.name)}{item.maintenance ? ' (em manutenção)' : ''}</option>)}</optgroup>)}
    {options.laborServices.length > 0 && <optgroup label="Serviços (hora homem)">{options.laborServices.map((item) => <option key={item.id} value={`labor-service:${item.id}`}>{upper(item.name)}</option>)}</optgroup>}
  </select>
}

function SortableStages({ ids, onMove, children }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(active.id), to = ids.indexOf(over.id)
    if (from !== -1 && to !== -1) onMove(arrayMove(ids, from, to))
  }}>
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
  </DndContext>
}

const rateText = (value) => `${Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/h`
// Most stages a service can have (server/orderEditing.js), the repetitions included.
const MAX_STAGES = 32

// Two parts (2026-12-07). Above, the stages are checked by sector. Below, "Ordem de execução" has the checked stages in the
// order they are made, read from top to bottom: dragged from any sector to any place, each with its time and its machine
// or service. "Repetir" makes the piece go back to a stage later ("Corte e dobra · 2ª vez", server/serviceStages.js): the
// new passage comes at the end of the order, with its own time, machine, pieces and planning.
// `sheet` (offers of the Nestlé and etiquetas of the Belgo, server/contractTables.js): { title, rates } — the stages are the
// service lines of the client's price sheet, each one with the normal rate of the sheet beside its name.
export default function ServiceStageEditor({ layout, stages, onToggle, onOrderChange, onRepeat, onRemove, disabled, stageTimes, onStageTime, stageResources, resourceOptions, onStageResource, pieces, sheet = null }) {
  const [confirming, setConfirming] = useState(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  const passages = (key) => stages.filter((code) => baseStageCode(code) === key).length
  // A deactivated stage (Etapas) shows only where it is checked; it can be unchecked, not checked again.
  const shown = (key) => stageActive(key) || passages(key) > 0
  const visibleGroups = layout.filter((entry) => entry.stages.some(shown))
  // A stage repeated in the order is unchecked with all its passages, after a confirmation.
  const toggle = (key) => passages(key) > 1 ? setConfirming(key) : onToggle(key)
  const move = (next) => {
    if (!passagesInOrder(next)) return setNotice(passagesOrderMessage)
    setNotice('')
    onOrderChange(next)
  }
  // Only the last passage of a stage is removed on its own, so the passages keep their numbers. "Repetir" shows only on
  // active stages: a deactivated one (or one an older OS kept by a name out of Etapas) is not checked again.
  const lastPassage = (code) => stagePassage(code).number > 1 && stagePassage(code).number === passages(baseStageCode(code))
  return <fieldset><legend>Etapas do serviço</legend>
    {sheet && <p className="offer-stage-hint offer-stage-sheet"><strong>Planilha {sheet.title}:</strong> as etapas são as linhas de serviço da planilha do cliente, com o valor da hora normal. Marque as que vão ser feitas e escolha em cada uma a <strong>máquina ou o serviço</strong> do portal que vai executar: é por ele que o operador e o planejamento acompanham a produção. O PDF sai com a linha escolhida.</p>}
    <p className="offer-stage-hint offer-stage-hint--text">Marque as etapas que vão ser feitas. A ordem fica em <strong>Ordem de execução</strong>, logo abaixo.</p>
    <div className="offer-stage-groups offer-stage-picker">
      {visibleGroups.map((entry) => <div key={entry.group} className="offer-stage-group" data-stage-id={entry.group}>
        <div className="offer-stage-heading"><h3>{upper(entry.group)}</h3></div>
        <div className="offer-stage-options offer-stage-picks">{entry.stages.filter(shown).map((key) => {
          const count = passages(key)
          return <label key={key} data-stage-id={key} className={`offer-stage-item offer-stage-pick${count ? ' offer-stage-item--selected' : ''}`}>
            <input type="checkbox" checked={count > 0} disabled={disabled} onChange={() => toggle(key)} />{upper(stageLabel(key))}
            {count > 1 && <span className="offer-stage-count" title={`Está ${count} vezes na ordem de execução`}>{count}×</span>}
            {sheet?.rates?.[key] != null && <span className="offer-stage-rate" title="Valor da hora normal na planilha do cliente">{rateText(sheet.rates[key])}</span>}
            {!stageActive(key) && <span className="offer-stage-inactive" title="Desativada em Etapas: some das ofertas novas. Pode ser desmarcada, mas não marcada novamente.">desativada</span>}
          </label>
        })}</div>
      </div>)}
    </div>
    <h3 className="offer-stage-sequence-title">Ordem de execução</h3>
    <p className="offer-stage-hint offer-stage-hint--text">As etapas são feitas <strong>de cima para baixo</strong>, na ordem dos números. Arraste <GripVertical size={13} aria-hidden="true" /> para mudar a ordem, também entre setores. <strong>Repetir</strong> faz a peça voltar a uma etapa: a nova passagem entra no fim, com tempo e máquina próprios.{onStageTime && <> Em cada etapa, informe o <strong>tempo previsto</strong> {pieces ? 'de uma peça' : 'para a OS inteira'} (obrigatório): é a meta que o operador vê e a base do planejamento das máquinas.</>}{onStageResource && <> Escolha também a <strong>máquina ou o serviço</strong> de cada etapa (obrigatório): o operador não escolhe no tablet, a etapa já vem com ele.</>}</p>
    {stages.length ? <SortableStages ids={stages} onMove={move}>
      <ol className="offer-stage-sequence">{stages.map((code, index) => {
        const label = stageLabel(code), group = stageGroupLabel(code)
        return <SortableStageItem key={code} id={code} label={label} disabled={disabled}>
          <span className="offer-stage-number" aria-hidden="true">{index + 1}</span>
          <span className="sr-only">Etapa {index + 1} da execução:</span>
          <span className="offer-stage-name">{group && <span className={`offer-stage-sector offer-stage-sector--${stageGroupTone(group)}`}>{upper(group)}</span>}<strong>{upper(label)}</strong></span>
          <span className="offer-stage-actions">
            {stageActive(code) && <button type="button" className="offer-stage-repeat" disabled={disabled || stages.length >= MAX_STAGES} aria-label={`Repetir ${upper(label)}`} title={stages.length >= MAX_STAGES ? `Um serviço tem no máximo ${MAX_STAGES} etapas` : 'Fazer a peça voltar a esta etapa depois: entra no fim da ordem'} onClick={() => onRepeat(code)}><Repeat size={14} aria-hidden="true" />Repetir</button>}
            {lastPassage(code) && <button type="button" className="offer-stage-remove" disabled={disabled} aria-label={`Remover ${upper(label)}`} title="Remover esta passagem" onClick={() => onRemove(code)}><X size={15} aria-hidden="true" /></button>}
          </span>
          {(onStageTime || onStageResource) && <span className="offer-stage-plan">
            {onStageTime && <StageTimeInput label={label} minutes={stageTimes?.[code]} disabled={disabled} pieces={pieces} onChange={(minutes) => onStageTime(code, minutes)} />}
            {onStageResource && <StageResourceSelect code={code} label={label} value={stageResources?.[code]} options={resourceOptions} disabled={disabled} onChange={(choice) => onStageResource(code, choice)} />}
          </span>}
        </SortableStageItem>
      })}</ol>
    </SortableStages> : <p className="offer-stage-empty">Nenhuma etapa marcada.</p>}
    {notice && <p className="offer-stage-notice" role="status">{notice}</p>}
    {confirming && <PayableModal title={`Desmarcar ${upper(stageLabel(confirming))}?`} onClose={() => setConfirming(null)} className="offer-stage-confirm" footer={<><button type="button" className="admin-tool-button" onClick={() => setConfirming(null)}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => { onToggle(confirming); setConfirming(null) }}>Desmarcar todas</button></>}>
      <p>{upper(stageLabel(confirming))} está {passages(confirming)} vezes na ordem de execução. Desmarcar tira todas as passagens, com o tempo e a máquina de cada uma.</p>
    </PayableModal>}
  </fieldset>
}
