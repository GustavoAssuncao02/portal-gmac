import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, GripVertical, Lock, RotateCcw } from 'lucide-react'
import { groupOf, isDefaultMenu, menuItemLabel, menuOrder, moveItem, pageAllowed } from '../server/menuOrder.js'
import { isDeveloper } from '../server/developers.js'

// Configurações › Menu lateral (2026-12-04): the items of the menu and the screens inside each group, in the order the
// person wants, with the arrows or dragging a line. Início stays first. Every change is saved at once (accountMenu.js).
// What the person does not see in the menu (Gestão Financeira and Produtividade for the administrative staff, Desenvolvedor) is not listed;
// it keeps its place among the others.
export default function MenuOrderSettings({ user, menu }) {
  const order = menu?.order || menuOrder(null)
  const [opened, setOpened] = useState([])
  const [dragging, setDragging] = useState(null)
  const [over, setOver] = useState(null)
  const shown = (item) => !(item === 'Desenvolvedor' && !isDeveloper(user)) && !(groupOf(item) === 'finance' && user?.role === 'staff') && pageAllowed(item, user?.role)
  const pagesOf = (group) => order.groups[group].filter(shown)
  const top = order.top.filter(shown)
  const full = (list) => list === 'top' ? order.top : order.groups[list]
  const save = (list, next) => menu?.change(list === 'top' ? { ...order, top: next } : { ...order, groups: { ...order.groups, [list]: next } })
  function step(list, visible, item, by) {
    const target = visible[visible.indexOf(item) + by]
    if (target) save(list, moveItem(full(list), item, target, by > 0))
  }
  function drop(list, visible, target) {
    const item = dragging?.list === list ? dragging.item : null
    setDragging(null); setOver(null)
    if (item && item !== target) save(list, moveItem(full(list), item, target, visible.indexOf(item) < visible.indexOf(target)))
  }
  const toggle = (group) => setOpened((current) => current.includes(group) ? current.filter((item) => item !== group) : [...current, group])
  function row(list, visible, item, index) {
    const label = menuItemLabel(item), group = groupOf(item), open = opened.includes(group)
    const mine = dragging?.list === list
    return <li key={item} className={`menu-order-item${mine && dragging.item === item ? ' menu-order-item--dragging' : ''}${mine && over === item && dragging.item !== item ? ' menu-order-item--over' : ''}`}
      onDragOver={(event) => { if (!mine) return; event.preventDefault(); event.stopPropagation(); setOver(item) }}
      onDrop={(event) => { if (!mine) return; event.preventDefault(); event.stopPropagation(); drop(list, visible, item) }}>
      <div className="menu-order-row" draggable onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', label); setDragging({ list, item }) }} onDragEnd={() => { setDragging(null); setOver(null) }}>
        <GripVertical className="menu-order-grip" size={16} aria-hidden="true" />
        {group
          ? <button type="button" className="menu-order-group" aria-expanded={open} onClick={() => toggle(group)}>{open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}<strong>{label}</strong><small>{pagesOf(group).length} telas</small></button>
          : <span className="menu-order-label">{label}</span>}
        <span className="menu-order-arrows">
          <button type="button" className="payable-icon" title="Subir" aria-label={`Subir ${label}`} disabled={index === 0} onClick={() => step(list, visible, item, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
          <button type="button" className="payable-icon" title="Descer" aria-label={`Descer ${label}`} disabled={index === visible.length - 1} onClick={() => step(list, visible, item, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
        </span>
      </div>
      {group && open && <ol className="menu-order-list menu-order-list--inner" aria-label={`Telas de ${label}`}>{pagesOf(group).map((page, pageIndex, pages) => row(group, pages, page, pageIndex))}</ol>}
    </li>
  }
  function reset() {
    if (window.confirm('Voltar o menu lateral para a ordem padrão?')) menu?.change(menuOrder(null))
  }
  return <div className="account-card-body menu-order">
    <ol className="menu-order-list" aria-label="Ordem do menu lateral">
      <li className="menu-order-item menu-order-item--fixed"><div className="menu-order-row"><Lock className="menu-order-grip" size={15} aria-hidden="true" /><span className="menu-order-label">Início</span><small>Sempre em primeiro</small></div></li>
      {top.map((item, index) => row('top', top, item, index))}
    </ol>
    <button className="admin-tool-button" type="button" disabled={isDefaultMenu(order)} onClick={reset}><RotateCcw size={16} aria-hidden="true" />Voltar à ordem padrão</button>
  </div>
}
