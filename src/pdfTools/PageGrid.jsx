import { Fragment, useState } from 'react'
import { closestCenter, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { PageCanvas } from './shared.jsx'

// Ferramentas PDF: the pages as thumbnails, in a grid. With `onReorder(next, from, to)` they are dragged to another place
// (mouse, touch, or keyboard: space, arrows, space). `actions(item, position)`: buttons over the thumbnail;
// `between(position)`: what goes between two thumbnails (the scissors of Separar); `selected` / `onSelect`: thumbnails
// that can be marked (click, or Enter/space on the page; on a draggable thumbnail the page itself takes the focus).
export const SOURCE_COLORS = ['#0c4c91', '#c2410c', '#15803d', '#7e22ce', '#b91c1c', '#0f766e', '#a16207', '#be185d']

function Thumb({ item, position, width, actions, selected, onSelect, sortable, dragging, label, navigate }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key, disabled: !sortable })
  const style = { transform: CSS.Transform.toString(transform), transition }
  const select = onSelect ? () => onSelect(item, position) : undefined
  return <li ref={setNodeRef} style={style} className={`pdf-thumb${isDragging || dragging ? ' pdf-thumb--dragging' : ''}${selected ? ' pdf-thumb--selected' : ''}${sortable ? ' pdf-thumb--sortable' : ''}`} {...(sortable ? attributes : {})} {...(sortable ? listeners : {})} aria-roledescription={sortable ? 'página arrastável' : undefined} aria-label={label}>
    <div className="pdf-thumb-page" style={{ borderColor: item.color }} onClick={select} onKeyDown={select ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); select() } } : undefined} role={select ? (navigate ? 'button' : 'checkbox') : undefined} aria-checked={select && !navigate ? Boolean(selected) : undefined} aria-current={navigate && selected ? 'page' : undefined} tabIndex={select ? 0 : undefined}>
      <PageCanvas docId={item.docId} index={item.index} page={item.page} width={width} rotate={item.rotate || 0} version={item.version || 0} alt={label} />
      {selected && !navigate && <span className="pdf-thumb-check" aria-hidden="true">✓</span>}
    </div>
    <div className="pdf-thumb-footer">
      <span className="pdf-thumb-number">{position + 1}</span>
      {item.source && <span className="pdf-thumb-source" style={{ color: item.color }} title={item.source}>{item.source}</span>}
    </div>
    {actions && <div className="pdf-thumb-actions" onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>{actions(item, position)}</div>}
  </li>
}

export default function PageGrid({ items, onReorder, width = 150, actions, between, selected, onSelect, labelOf, navigate = false }) {
  const [dragged, setDragged] = useState(null)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const label = (item, position) => labelOf ? labelOf(item, position) : `Página ${position + 1}${item.source ? `, ${item.source}` : ''}`
  const grid = <ol className={`pdf-grid${between ? ' pdf-grid--between' : ''}${navigate ? ' pdf-grid--list' : ''}`} style={{ '--pdf-thumb-width': `${width}px` }}>
    {items.map((item, position) => <Fragment key={item.key}>
      <Thumb item={item} position={position} width={width} actions={actions} selected={selected?.has(item.key)} onSelect={onSelect} sortable={Boolean(onReorder)} label={label(item, position)} navigate={navigate} />
      {between && position < items.length - 1 && <li className="pdf-grid-between">{between(position)}</li>}
    </Fragment>)}
  </ol>
  if (!onReorder) return grid
  const draggedItem = dragged && items.find((item) => item.key === dragged)
  return <DndContext sensors={sensors} collisionDetection={closestCenter}
    onDragStart={({ active }) => setDragged(active.id)}
    onDragCancel={() => setDragged(null)}
    onDragEnd={({ active, over }) => {
      setDragged(null)
      if (!over || active.id === over.id) return
      const from = items.findIndex((item) => item.key === active.id), to = items.findIndex((item) => item.key === over.id)
      if (from >= 0 && to >= 0) onReorder(arrayMove(items, from, to), from, to)
    }}
    accessibility={{ screenReaderInstructions: { draggable: 'Para mover a página, pressione espaço, use as setas e pressione espaço novamente para soltar.' } }}>
    <SortableContext items={items.map((item) => item.key)} strategy={rectSortingStrategy}>{grid}</SortableContext>
    <DragOverlay>{draggedItem ? <div className="pdf-thumb pdf-thumb--overlay"><div className="pdf-thumb-page" style={{ borderColor: draggedItem.color }}><PageCanvas docId={draggedItem.docId} index={draggedItem.index} page={draggedItem.page} width={width} rotate={draggedItem.rotate || 0} version={draggedItem.version || 0} priority={10} /></div></div> : null}</DragOverlay>
  </DndContext>
}
