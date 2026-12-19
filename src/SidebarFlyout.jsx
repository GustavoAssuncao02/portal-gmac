import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'

// "Flyout menu" (2026-12-18, Configurações › Menu lateral › Estilo do menu): the groups stay closed in the side menu and
// the screens of each one open in a panel beside it, with the mouse over the group, a click, a touch or the keyboard. The
// other style, "Clássico" (the one of every account until it chooses), opens the screens inside the menu. On the phone the
// menu already covers the screen, so it always works as the classic one.
const PHONE = '(max-width: 760px)'
const OPEN_MS = 90, SWITCH_MS = 160, CLOSE_MS = 240, MARGIN = 8

export function usePhoneMenu() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => {
    const query = window.matchMedia(PHONE), change = () => setPhone(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return phone
}

// Which group is open, for the whole menu: one at a time. `held`: opened by a click, a touch or the keyboard, it stays when
// the mouse leaves; `focus`: opened by the keyboard, the focus goes to its first screen.
export function useSidebarFlyout(enabled) {
  const [open, setOpen] = useState(null)
  const timer = useRef(0)
  const stop = () => window.clearTimeout(timer.current)
  const close = () => { stop(); setOpen(null) }
  useEffect(() => stop, [])
  useEffect(() => { if (!enabled) close() }, [enabled])
  const opened = open?.key
  useEffect(() => {
    if (!opened) return undefined
    const inside = (target) => target instanceof Element && target.closest('.sidebar-flyout')
    const pointer = (event) => { if (!inside(event.target) && !event.target.closest?.('.sidebar-nav-group-toggle')) close() }
    // The panel follows the place of its group: the menu or the page scrolled, it would point somewhere else.
    const scroll = (event) => { if (!inside(event.target)) close() }
    const key = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (inside(document.activeElement)) document.querySelector(`[data-flyout-group="${opened}"]`)?.focus()
      close()
    }
    const focusin = (event) => { if (!inside(event.target) && event.target.dataset?.flyoutGroup !== opened) close() }
    document.addEventListener('pointerdown', pointer)
    document.addEventListener('focusin', focusin)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', pointer)
      document.removeEventListener('focusin', focusin)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [opened])
  return {
    open, close,
    // The mouse over a group. With another one open it waits a little more, so the way to a panel can cross other groups.
    hover(key) {
      stop()
      if (open?.key === key) return
      timer.current = window.setTimeout(() => setOpen((current) => ({ key, held: Boolean(current?.held) })), open ? SWITCH_MS : OPEN_MS)
    },
    leave() {
      stop()
      if (open && !open.held) timer.current = window.setTimeout(() => setOpen(null), CLOSE_MS)
    },
    // A click on the group opened by the mouse keeps it open; another one closes it.
    press(key, keyboard) {
      stop()
      if (open?.key === key && open.held) return setOpen(null)
      setOpen({ key, held: true, focus: keyboard })
    },
    enter(key) { stop(); setOpen({ key, held: true, focus: true }) },
  }
}

export function FlyoutGroup({ groupKey, id, label, Icon, active, flyout, children }) {
  const buttonRef = useRef(null)
  const state = flyout.open?.key === groupKey ? flyout.open : null
  // React sends the events of the panel through here too, although it is drawn outside the menu: the mouse going from the
  // group to its panel never left the group.
  return <div className="sidebar-nav-group" onPointerEnter={(event) => { if (event.pointerType === 'mouse') flyout.hover(groupKey) }}
    onPointerMove={(event) => { if (event.pointerType === 'mouse' && !state && event.movementX > 0 && flyout.open) flyout.hover(groupKey) }}
    onPointerLeave={(event) => { if (event.pointerType === 'mouse') flyout.leave() }}>
    <button ref={buttonRef} data-flyout-group={groupKey} className={`nav-item sidebar-nav-group-toggle${active ? ' nav-item--active' : ''}`} type="button" aria-label={label} aria-expanded={Boolean(state)} aria-controls={id}
      onClick={(event) => flyout.press(groupKey, event.detail === 0)}
      onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); flyout.enter(groupKey) } }}>
      <Icon className="icon nav-icon" size={20} aria-hidden="true" /><span>{label}</span><ChevronRight className="sidebar-group-chevron" size={15} aria-hidden="true" />
    </button>
    {state && <FlyoutPanel id={id} label={label} anchor={buttonRef} focus={state.focus} onClose={flyout.close}>{children}</FlyoutPanel>}
  </div>
}

function FlyoutPanel({ id, label, anchor, focus, onClose, children }) {
  const ref = useRef(null)
  const [place, setPlace] = useState(null)
  // Beside the menu, in line with its group; near the bottom of the screen it goes up as much as it needs.
  useLayoutEffect(() => {
    const button = anchor.current.getBoundingClientRect(), menu = anchor.current.closest('.sidebar').getBoundingClientRect()
    const height = ref.current.offsetHeight
    setPlace({ left: menu.right, top: Math.max(MARGIN, Math.min(button.top - 6, window.innerHeight - MARGIN - height)) })
  }, [])
  const items = () => [...ref.current.querySelectorAll('button')]
  useEffect(() => { if (place && focus) items()[0]?.focus() }, [Boolean(place), focus])
  function keyDown(event) {
    const list = items(), at = list.indexOf(document.activeElement)
    const go = { ArrowDown: list[(at + 1) % list.length], ArrowUp: list.at(at - 1), Home: list[0], End: list.at(-1) }[event.key]
    if (go) { event.preventDefault(); go.focus(); return }
    if (event.key === 'ArrowLeft') { event.preventDefault(); anchor.current.focus(); onClose() }
    // Out of the panel, the Tab goes on from the group in the menu.
    if (event.key === 'Tab') { anchor.current.focus(); onClose() }
  }
  return createPortal(<div ref={ref} id={id} className="sidebar-flyout" role="group" aria-label={label} style={place ? { left: place.left, top: place.top } : { visibility: 'hidden' }} onKeyDown={keyDown} onClick={(event) => { if (event.target.closest('button')) onClose() }}>
    <div className="sidebar-flyout-card"><p className="sidebar-flyout-title" aria-hidden="true">{label}</p>{children}</div>
  </div>, document.body)
}
