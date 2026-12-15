import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download, FileText, Image as ImageIcon, Sheet } from 'lucide-react'

// The one "Exportar" of the system: wherever there is more than one way to export, a single button with an arrow opens
// the list and the person picks one. Closes on a click outside or Escape.
// `options`: [{ key, label, detail, format }]; `detail`, a line below the name, only where the name does not say enough;
// `format` ('pdf', 'excel' or 'image') gives the option its file icon.
const formats = { pdf: FileText, excel: Sheet, image: ImageIcon }
export default function ExportMenu({ label = 'Exportar', icon: Icon = Download, options, onExport, disabled = false, size = 16, busy = '', title }) {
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
    <button type="button" className="admin-tool-button" disabled={disabled} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon size={size} aria-hidden="true" />{busy || label}<span className="excel-menu-caret" aria-hidden="true"><ChevronDown size={14} /></span></button>
    {open && <span className="excel-menu-list" role="menu" aria-label={label}>
      {options.map((option) => {
        const File = formats[option.format]
        return <button type="button" role="menuitem" key={option.key} className={File ? 'excel-menu-option' : undefined} onClick={() => choose(option.key)}>
          {File && <span className={`excel-menu-file excel-menu-file--${option.format}`} aria-hidden="true"><File size={15} /></span>}
          <span className="excel-menu-text">{option.label}{option.detail && <small>{option.detail}</small>}</span>
        </button>
      })}
    </span>}
  </span>
}
