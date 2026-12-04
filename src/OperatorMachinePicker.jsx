import { useEffect, useId, useRef, useState } from 'react'
import { cachedResource } from './payablesApi.js'
import { upper } from './displayCase.js'

const sameName = (left, right) => String(left).localeCompare(String(right), 'pt-BR', { sensitivity: 'base' }) === 0
const kinds = [['machines', 'Máquinas'], ['laborServices', 'Serviços hora homem']]

// The machines and labor services of the sectors of the operator (all of them without a sector). Everything marked is kept as
// `null`: nothing is locked and the machines registered later are allowed too. What enters the list by a change of sector
// comes marked.
export default function OperatorMachinePicker({ sectorIds = [], value, onChange }) {
  const [lists, setLists] = useState({ machines: null, laborServices: null, sectors: null })
  const title = useId()
  useEffect(() => {
    let active = true
    const read = (path, key) => cachedResource(path, (data) => { if (active) setLists((current) => ({ ...current, [key]: data.items || [] })) }).catch(() => { if (active) setLists((current) => ({ ...current, [key]: current[key] ?? [] })) })
    read('/machines', 'machines'); read('/labor-services', 'laborServices'); read('/sectors', 'sectors')
    return () => { active = false }
  }, [])
  const ready = lists.machines && lists.laborServices && lists.sectors
  const shownFor = (chosen) => {
    const names = (lists.sectors || []).filter((sector) => chosen.includes(sector.id)).map((sector) => sector.name)
    const fits = (item) => !names.length || (item.sectors || []).some((sector) => names.some((name) => sameName(name, sector)))
    return Object.fromEntries(kinds.map(([key]) => [key, (lists[key] || []).filter(fits)]))
  }
  const shown = shownFor(sectorIds)
  const marked = (key, item) => !value || value[key].includes(String(item.id))
  const save = (next, visible) => onChange(kinds.every(([key]) => visible[key].every((item) => next[key].includes(String(item.id)))) ? null : next)
  const currentMarks = () => Object.fromEntries(kinds.map(([key]) => [key, shown[key].filter((item) => marked(key, item)).map((item) => String(item.id))]))
  function toggle(key, item) {
    const next = currentMarks(), id = String(item.id)
    next[key] = next[key].includes(id) ? next[key].filter((entry) => entry !== id) : [...next[key], id]
    save(next, shown)
  }
  const setAll = (on) => save(on ? Object.fromEntries(kinds.map(([key]) => [key, shown[key].map((item) => String(item.id))])) : { machines: [], laborServices: [] }, shown)
  const before = useRef(sectorIds)
  useEffect(() => {
    if (!ready) return
    const old = shownFor(before.current)
    before.current = sectorIds
    if (!value) return
    const next = Object.fromEntries(kinds.map(([key]) => [key, shown[key].filter((item) => marked(key, item) || !old[key].some((entry) => entry.id === item.id)).map((item) => String(item.id))]))
    if (kinds.some(([key]) => next[key].length !== value[key].length || next[key].some((id) => !value[key].includes(id)))) save(next, shown)
  }, [sectorIds.join(), Boolean(ready)])
  const total = shown.machines.length + shown.laborServices.length
  return <div className="machine-sector-picker operator-machine-picker" role="group" aria-labelledby={title}>
    <span className="machine-sector-title" id={title}>Máquinas liberadas</span>
    {!ready ? <p className="machine-sector-empty">Carregando máquinas...</p> : !total ? <p className="machine-sector-empty">Nenhuma máquina ou serviço cadastrado {sectorIds.length ? 'neste setor' : 'no sistema'}.</p> : <>
      <div className="operator-machine-all"><button type="button" onClick={() => setAll(true)} disabled={!value}>Marcar todas</button><button type="button" onClick={() => setAll(false)}>Desmarcar todas</button></div>
      {kinds.map(([key, label]) => shown[key].length > 0 && <div key={key} role="group" aria-label={label}><small>{label}</small><div className="machine-sector-options">{shown[key].map((item) => <button key={item.id} type="button" aria-pressed={marked(key, item)} onClick={() => toggle(key, item)}>{upper(item.name)}</button>)}</div></div>)}
    </>}
    <small>{value ? 'Só as marcadas: o operador não consegue iniciar nas outras, e a fila dele segue as marcadas.' : 'Todas marcadas: nada é travado e as máquinas cadastradas depois já entram liberadas.'}</small>
  </div>
}
