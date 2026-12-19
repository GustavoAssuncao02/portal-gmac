import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Gauge } from 'lucide-react'
import { DEFAULT_QUALITY, QUALITIES, qualityOf, setFps } from './factoryMotion.js'

// "Qualidade das animações", ao lado do Modo de exibição: quantos quadros por segundo o mapa desenha. A escolha fica guardada
// no computador, porque depende dele, e não da conta.
const KEY = 'gmac-factory-map-quality'
const saved = () => { try { return qualityOf(localStorage.getItem(KEY)).key } catch { return DEFAULT_QUALITY } }

export default function FactoryQuality() {
  const [quality, setQuality] = useState(saved), [open, setOpen] = useState(false), box = useRef(null)
  useEffect(() => { setFps(qualityOf(quality).fps) }, [quality])
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => { if (!box.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  const choose = (key) => { setOpen(false); setQuality(key); try { localStorage.setItem(KEY, key) } catch { /* só não lembra a escolha */ } }
  return <span className="excel-menu factory-quality" ref={box}>
    <button type="button" className="admin-tool-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Gauge size={16} aria-hidden="true" />Qualidade das animações<span className="excel-menu-caret" aria-hidden="true"><ChevronDown size={14} /></span></button>
    {open && <span className="excel-menu-list" role="menu" aria-label="Qualidade das animações">
      <p className="factory-quality-note">Em caso de lentidão ou travamento do sistema, selecionar uma qualidade menor. A escolha vale somente para este computador.</p>
      {QUALITIES.map((item) => <button type="button" role="menuitemradio" key={item.key} aria-checked={item.key === quality} onClick={() => choose(item.key)}>
        {item.key === quality ? <Check size={16} aria-hidden="true" /> : <span />}
        <span className="excel-menu-text">{item.label}<small>{item.detail} · {item.fps} quadros por segundo</small></span>
      </button>)}
    </span>}
  </span>
}
