import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, rectSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { stageActive, stageLabel, stageResourceChoices, orderedStageSelection } from '../server/serviceStages.js'
import { bySector } from './machineSectors.js'
import { minutesLabel, stageTotal } from '../server/entryMode.js'
import { upper } from './displayCase.js'

function SortableStageItem({ id, label, disabled, group = false, selected = false, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useSortable({ id, disabled, transition: null })
  const handle = <button type="button" ref={setActivatorNodeRef} className="offer-stage-drag" {...attributes} {...listeners} disabled={disabled} aria-label={`Reordenar ${group ? 'grupo' : 'etapa'} ${label}`} title={`Reordenar ${label}`}><GripVertical size={16} /></button>
  return <div ref={setNodeRef} data-stage-id={id} className={`${group ? 'offer-stage-group' : 'offer-stage-item'}${selected ? ' offer-stage-item--selected' : ''}${isDragging ? ' offer-stage-dragging' : ''}`} style={{ transform: CSS.Transform.toString(transform) }}>
    {group ? <div className="offer-stage-heading">{handle}<h3>{upper(label)}</h3>{children[0]}</div> : handle}{group ? children.slice(1) : children}
  </div>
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

function SortableStages({ ids, onMove, vertical = false, children }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(active.id), to = ids.indexOf(over.id)
    if (from !== -1 && to !== -1) onMove(arrayMove(ids, from, to))
  }}>
    <SortableContext items={ids} strategy={vertical ? verticalListSortingStrategy : rectSortingStrategy}>{children}</SortableContext>
  </DndContext>
}

// The stages are a stack read from top to bottom: each checked stage shows its position in the execution (1, 2, 3…),
// counted across the groups in their order. Dragging a stage or a group renumbers everything at once.
const rateText = (value) => `${Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/h`

// `sheet` (offers of the Nestlé and etiquetas of the Belgo, server/contractTables.js): { title, rates } — the stages are the
// service lines of the client's price sheet, each one with the normal rate of the sheet beside its name.
export default function ServiceStageEditor({ layout, stages, onLayoutChange, onToggle, disabled, stageTimes, onStageTime, stageResources, resourceOptions, onStageResource, pieces, sheet = null }) {
  // A deactivated stage (Etapas) shows only where it is checked; it can be unchecked, not checked again.
  const shown = (key) => stageActive(key) || stages.includes(key)
  const visibleGroups = layout.filter((entry) => entry.stages.some(shown))
  const sequence = orderedStageSelection(layout, stages), position = (key) => sequence.indexOf(key) + 1
  return <fieldset><legend>Etapas do serviço</legend>
    {sheet && <p className="offer-stage-hint offer-stage-sheet"><strong>Planilha {sheet.title}:</strong> as etapas são as linhas de serviço da planilha do cliente, com o valor da hora normal. Marque as que vão ser feitas e escolha em cada uma a <strong>máquina ou o serviço</strong> do portal que vai executar: é por ele que o operador e o planejamento acompanham a produção. O PDF sai com a linha escolhida.</p>}
    <p className="offer-stage-hint">As etapas marcadas são feitas <strong>de cima para baixo</strong>, na ordem dos números. Arraste <GripVertical size={13} aria-hidden="true" /> para mudar a ordem de uma etapa ou de um grupo.{onStageTime && <> Ao lado de cada etapa marcada, informe o <strong>tempo previsto</strong> {pieces ? 'de uma peça' : 'para a OS inteira'} (obrigatório): é a meta que o operador vê e a base do planejamento das máquinas.</>}{onStageResource && <> Escolha também a <strong>máquina ou o serviço</strong> de cada etapa (obrigatório): o operador não escolhe no tablet, a etapa já vem com ele.</>}</p>
    <div className="offer-stage-groups">
    <SortableStages ids={visibleGroups.map(({ group }) => group)} vertical onMove={(groups) => {
      let index = 0
      onLayoutChange(layout.map((entry) => {
        if (!groups.includes(entry.group)) return entry
        const group = groups[index++]
        return layout.find((item) => item.group === group)
      }))
    }}>
      {visibleGroups.map((entry) => {
        const options = entry.stages.filter(shown)
        const numbers = options.filter((key) => stages.includes(key)).map(position)
        return <SortableStageItem key={entry.group} id={entry.group} label={entry.group} group disabled={disabled}>
        <span className="offer-stage-range">{numbers.length ? numbers.length === 1 ? `Etapa ${numbers[0]}` : `Etapas ${numbers[0]} a ${numbers.at(-1)}` : 'Nenhuma etapa marcada'}</span>
        <SortableStages ids={options} vertical onMove={(keys) => {
          let index = 0
          onLayoutChange(layout.map((item) => item.group === entry.group ? { ...item, stages: item.stages.map((key) => keys.includes(key) ? keys[index++] : key) } : item))
        }}>
          <div className="offer-stage-options offer-stage-stack">{options.map((key) => <SortableStageItem key={key} id={key} label={stageLabel(key)} disabled={disabled} selected={stages.includes(key)}>
            <span className="offer-stage-number" aria-hidden="true">{stages.includes(key) ? position(key) : ''}</span>
            {stages.includes(key) && <span className="sr-only" id={`stage-order-${key}`}>Etapa {position(key)} da execução</span>}
            <label><input type="checkbox" checked={stages.includes(key)} disabled={disabled} aria-describedby={stages.includes(key) ? `stage-order-${key}` : undefined} onChange={() => onToggle(key)} />{upper(stageLabel(key))}{sheet?.rates?.[key] != null && <span className="offer-stage-rate" title="Valor da hora normal na planilha do cliente">{rateText(sheet.rates[key])}</span>}{!stageActive(key) && <span className="offer-stage-inactive" title="Desativada em Etapas: some das ofertas novas. Pode ser desmarcada, mas não marcada de novo.">desativada</span>}</label>
            {onStageTime && stages.includes(key) && <StageTimeInput label={stageLabel(key)} minutes={stageTimes?.[key]} disabled={disabled} pieces={pieces} onChange={(minutes) => onStageTime(key, minutes)} />}
            {onStageResource && stages.includes(key) && <StageResourceSelect code={key} label={stageLabel(key)} value={stageResources?.[key]} options={resourceOptions} disabled={disabled} onChange={(choice) => onStageResource(key, choice)} />}
          </SortableStageItem>)}</div>
        </SortableStages>
      </SortableStageItem>})}
    </SortableStages>
  </div></fieldset>
}
