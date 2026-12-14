import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

// A button that opens the list of what can be downloaded. Closes on a click outside or Escape.
// `options`: [{ key, label, detail }]; `detail`, a line below the name, only where the name does not say enough.
export default function ExportMenu({ label, icon: Icon, options, onExport, disabled = false, size = 16, busy = '', title }) {
  const [open, setOpen] = useState(false), box = useRef(null)
  useEffect(() => {
    if (!open) return
    const outside = (event) => { if (!box.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  const choose = (key) => { setOpen(false); onExport(key) }
  return <span className="excel-menu" ref={box}>
    <button type="button" className="admin-tool-button" disabled={disabled} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon size={size} aria-hidden="true" />{busy || label}<ChevronDown size={14} aria-hidden="true" /></button>
    {open && <span className="excel-menu-list" role="menu" aria-label={label}>
      {options.map((option) => <button type="button" role="menuitem" key={option.key} onClick={() => choose(option.key)}>{option.label}{option.detail && <small>{option.detail}</small>}</button>)}
    </span>}
  </span>
}
