import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowRightLeft, Check, HandHelping, PackageCheck, PackageOpen, RotateCcw, ShoppingCart, TriangleAlert, X } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { stockTitles } from './StockCategories.jsx'
import { foldSearch, searchWords } from './workSearch.js'
import { newId } from './newId.js'
import { upper } from './displayCase.js'
import { formatQuantity, quantityStep, validQuantityFor, wholeUnit } from '../server/materialUnits.js'
import { lineKey, separationTypes } from '../server/separationRules.js'
import './separations.css'

// The windows of Almoxarifado › Separado: separate (stock → table), the groups somebody makes ("Novo grupo"), deliver (table →
// who works on the OS) and give back,
// plus what was left over on the table of an OS being finished, also used where the OS is concluded.
export const separationAction = (code, kind, body) => payableRequest(`/separations/${encodeURIComponent(code)}/${kind}`, 'POST', body).then((result) => result.item)
const moment = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const typed = (quantity) => String(Number(Number(quantity).toFixed(3)))

// One window sends once: the same press repeated (a connection that dropped) carries the same id, and the server does it once.
function useSend(code, kind, onDone) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), id = useRef(newId())
  async function send(body) {
    if (busy) return
    setBusy(true); setError('')
    try { await onDone(await separationAction(code, kind, { ...body, requestId: id.current })) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return { busy, error, setError, send }
}
function Footer({ busy, disabled, label, busyLabel = 'Salvando...', onClose, onConfirm }) {
  return <><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || disabled} onClick={onConfirm}><Check size={16} aria-hidden="true" />{busy ? busyLabel : label}</button></>
}
function Quantity({ value, unit, max, label, disabled, onChange }) {
  return <span className="separation-quantity"><input type="number" min={quantityStep(unit)} max={max ?? undefined} step={quantityStep(unit)} inputMode={wholeUnit(unit) ? 'numeric' : 'decimal'} aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} /><i>{unit}</i></span>
}
const problemOf = (quantity, unit, max, where) => {
  const number = Number(quantity)
  if (quantity === '' || !(number > 0)) return 'Informe a quantidade.'
  if (!validQuantityFor(number, unit)) return 'Este material aceita só quantidades inteiras.'
  if (max != null && number > max + 1e-6) return `${where} ${formatQuantity(max, unit)}.`
  return ''
}

// Something found while typing, one at a time: a material of either stock, or an OS by its number, name or client.
function Picker({ items, textOf, keyOf, label, placeholder, empty, disabled, onPick, children }) {
  const [query, setQuery] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0), closing = useRef(0)
  const words = searchWords(query)
  const found = useMemo(() => items.filter((item) => words.every((word) => foldSearch(textOf(item)).includes(word))).slice(0, 30), [items, query])
  const pick = (item) => { if (!item) return; onPick(item); setQuery(''); setOpen(false); setActive(0) }
  return <div className="separation-picker">
    <input type="search" role="combobox" aria-expanded={open} aria-label={label} placeholder={placeholder} value={query} disabled={disabled} autoComplete="off" onFocus={() => { clearTimeout(closing.current); setOpen(true) }} onBlur={() => { closing.current = setTimeout(() => setOpen(false), 150) }} onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0) }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive((current) => Math.max(0, Math.min(found.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))) }
        if (event.key === 'Enter') { event.preventDefault(); if (open) pick(found[active]) }
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) }
      }} />
    {open && <ul role="listbox" aria-label={label}>{found.map((item, index) => <li key={keyOf(item)} role="option" aria-selected={index === active} onMouseDown={(event) => { event.preventDefault(); pick(item) }}>{children(item)}</li>)}
      {!found.length && <li className="separation-picker-empty">{empty}</li>}</ul>}
  </div>
}
const materialKey = (item) => lineKey(item.stock, item.id)
function MaterialPicker({ materials, taken, ...props }) {
  const items = useMemo(() => materials.filter((item) => !taken.has(materialKey(item))), [materials, taken])
  return <Picker {...props} items={items} textOf={(item) => item.name} keyOf={materialKey} empty="Nenhum material encontrado.">{(item) => <><strong>{upper(item.name)}</strong><small>{stockTitles[item.stock]} · {formatQuantity(item.quantity, item.unit)}</small></>}</Picker>
}

// The materials being separated. `orders`: in a group, the OS each one may be for ("Sem OS" too); null in the window of an OS.
const NO_ORDER = 'none'
function useMaterialRows(initial, materials, orders) {
  const [rows, setRows] = useState(initial)
  const stockOf = (row) => row.materialId == null ? null : materials.find((item) => item.stock === row.stock && Number(item.id) === Number(row.materialId))
  // With a single OS in the group, its materials are for it unless somebody says otherwise; with several, it is asked.
  const orderOf = (row) => !orders?.length ? NO_ORDER : row.order === NO_ORDER || orders.some((order) => order.code === row.order) ? row.order : orders.length === 1 ? orders[0].code : ''
  const place = (row) => `${lineKey(row.stock, row.materialId)}|${orderOf(row)}`
  const problems = rows.map((row, index) => {
    if (row.materialId == null) return 'Escolha o material do estoque.'
    const balance = stockOf(row)?.quantity ?? 0, problem = problemOf(row.quantity, row.unit, balance, 'O estoque tem')
    if (problem) return problem
    if (!orderOf(row)) return 'Informe para qual OS é este material.'
    if (rows.some((other, position) => position < index && place(other) === place(row))) return 'Este material já está na lista para o mesmo destino.'
    const all = rows.filter((other) => other.stock === row.stock && other.materialId === row.materialId).reduce((sum, other) => sum + (Number(other.quantity) || 0), 0)
    return all > balance + 1e-6 ? `O estoque tem ${formatQuantity(balance, row.unit)} ao todo.` : ''
  })
  return {
    rows, problems, stockOf, orderOf, ready: rows.length > 0 && !problems.some(Boolean),
    update: (key, patch) => setRows((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row)),
    remove: (key) => setRows((current) => current.filter((row) => row.key !== key)),
    add: (row) => setRows((current) => [...current, row]),
    items: () => rows.map((row) => ({ stock: row.stock, materialId: row.materialId, quantity: Number(row.quantity), plannedId: row.plannedId, ...(orders ? { orderCode: orderOf(row) === NO_ORDER ? null : orderOf(row) } : {}) })),
  }
}
function MaterialRows({ list, materials, orders, busy, addLabel, onAdd }) {
  const { rows, problems, stockOf, orderOf, update, remove } = list
  // In a group with OS the same material may be chosen again, for another one.
  const taken = useMemo(() => new Set(orders?.length ? [] : rows.filter((row) => row.materialId != null).map((row) => lineKey(row.stock, row.materialId))), [rows, orders])
  return <>
    <ul className="separation-lines" aria-label="Materiais a separar">{rows.map((row, index) => {
      const item = stockOf(row), chosen = orderOf(row)
      return <li key={row.key}>
        <div className="separation-line-name"><strong>{upper(row.name)}</strong><small>{row.materialId == null ? 'Sem vínculo com o estoque' : `${stockTitles[row.stock]}: ${formatQuantity(item?.quantity ?? 0, row.unit)}`}{row.missing > 0 && ` · falta separar ${formatQuantity(row.missing, row.unit)}`}</small>{row.outside && <em className="separation-tag separation-tag--outside">Fora do previsto</em>}</div>
        {row.materialId == null ? <MaterialPicker materials={materials} taken={taken} label={`Material do estoque para ${row.name}`} placeholder="Escolher no estoque" disabled={busy} onPick={(picked) => update(row.key, { stock: picked.stock, materialId: picked.id, unit: picked.unit, name: picked.name, quantity: row.missing > 0 && picked.quantity > 0 ? typed(Math.min(row.missing, picked.quantity)) : '' })} />
          : <Quantity value={row.quantity} unit={row.unit} max={item?.quantity} label={`Quantidade de ${row.name}`} disabled={busy} onChange={(quantity) => update(row.key, { quantity })} />}
        <button type="button" className="payable-icon" aria-label={`Tirar ${row.name} da lista`} title="Tirar da lista" disabled={busy} onClick={() => remove(row.key)}><X size={17} aria-hidden="true" /></button>
        {orders?.length > 0 && <label className="separation-line-order">Para<select aria-label={`OS de ${row.name}`} value={chosen} disabled={busy} onChange={(event) => update(row.key, { order: event.target.value })}>{!chosen && <option value="">Selecione a OS</option>}{orders.map((order) => <option key={order.code} value={order.code}>{order.code} · {upper(order.title)}</option>)}<option value={NO_ORDER}>Sem OS</option></select></label>}
        {problems[index] && row.quantity !== '' && <p className="separation-problem" role="alert">{problems[index]}</p>}
      </li>
    })}{!rows.length && <li className="separation-lines-empty">Escolha abaixo o material a separar.</li>}</ul>
    <div className="separation-add"><span>{addLabel}</span><MaterialPicker materials={materials} taken={taken} label={addLabel} placeholder="Nome do material, nos dois estoques" disabled={busy} onPick={onAdd} /></div>
  </>
}
const chosenMaterial = (item, extra = {}) => ({ key: newId(), stock: item.stock, materialId: item.id, name: item.name, unit: item.unit, missing: 0, plannedId: null, quantity: '', outside: false, ...extra })

// `lines`: the materials of the OS already chosen (one, or everything that is missing). More can be added, planned or not. In a
// group (`order.group`) any material goes, for one of its OS or for none.
export function SeparateModal({ order, lines, materials, onDone, onClose }) {
  const { busy, error, send } = useSend(order.code, 'separate', onDone), orders = order.group ? order.orders.filter((item) => !item.completed) : null
  const list = useMaterialRows(() => lines.map((line) => {
    if (order.group) return chosenMaterial({ ...line, id: line.materialId }, { order: line.orderCode || NO_ORDER })
    const balance = line.balance, wanted = balance == null ? line.missing : Math.min(line.missing, balance)
    return { key: line.key, stock: line.stock, materialId: line.materialId, name: line.name, unit: line.unit, missing: line.missing, plannedId: line.materialId == null ? line.plannedIds[0] : null, quantity: wanted > 0 ? typed(wanted) : '', outside: line.outside }
  }), materials, orders)
  const add = (item) => {
    if (order.group) return list.add(chosenMaterial(item))
    const planned = order.lines.find((line) => line.stock === item.stock && Number(line.materialId) === Number(item.id) && !line.outside)
    list.add(chosenMaterial(item, { missing: planned?.missing || 0, quantity: planned?.missing ? typed(Math.min(planned.missing, item.quantity)) : '', outside: !planned }))
  }
  return <PayableModal title="Separar material" className="separation-modal" wide busy={busy} onClose={onClose} footer={<Footer busy={busy} disabled={!list.ready} label="Separar" busyLabel="Separando..." onClose={onClose} onConfirm={() => send({ items: list.items() })} />}>
    <OrderName order={order} />
    <p className="payable-hint">O material sai do estoque e fica {order.group ? 'neste grupo' : 'na mesa desta OS'} até ser entregue.</p>
    <MaterialRows list={list} materials={materials} orders={orders} busy={busy} addLabel="Adicionar outro material" onAdd={add} />
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// "Novo grupo": a name, the OS it is for (none, one or several) and the materials, all chosen by whoever separates. With a
// `group`, only its name and its OS are changed.
export function GroupModal({ group = null, orders, materials, onDone, onClose }) {
  const [name, setName] = useState(group?.title || ''), [chosen, setChosen] = useState(group?.orders || []), [busy, setBusy] = useState(false), [error, setError] = useState(''), id = useRef(newId())
  const list = useMaterialRows([], materials, chosen)
  const free = useMemo(() => orders.filter((order) => !chosen.some((item) => item.code === order.code)), [orders, chosen])
  async function save() {
    if (busy) return
    setBusy(true); setError('')
    const body = { name, orders: chosen.map((order) => order.code) }
    try { await onDone((await (group ? payableRequest(`/separations/groups/${encodeURIComponent(group.code)}`, 'PUT', body) : payableRequest('/separations/groups', 'POST', { ...body, items: list.items(), requestId: id.current }))).item) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title={group ? 'Editar grupo' : 'Novo grupo de separação'} className="separation-modal" wide busy={busy} onClose={onClose} footer={<Footer busy={busy} disabled={!name.trim() || !group && !list.ready} label={group ? 'Salvar' : 'Separar'} busyLabel={group ? 'Salvando...' : 'Separando...'} onClose={onClose} onConfirm={save} />}>
    <label className="separation-field">Nome do grupo *<input value={name} maxLength={80} disabled={busy} autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
    <div className="separation-field separation-group-orders"><span>OS do grupo (opcional)</span>
      {chosen.length > 0 && <ul aria-label="OS do grupo">{chosen.map((order) => <li key={order.code}><span><strong>{order.code}</strong> · {upper(order.title)}{order.company && <small>{order.company}</small>}</span><button type="button" className="payable-icon" aria-label={`Retirar ${order.code} do grupo`} title="Retirar do grupo" disabled={busy} onClick={() => setChosen((current) => current.filter((item) => item.code !== order.code))}><X size={16} aria-hidden="true" /></button></li>)}</ul>}
      <Picker items={free} textOf={(order) => `${order.code} ${order.title} ${order.company}`} keyOf={(order) => order.code} label="Adicionar OS ao grupo" placeholder="Número da OS, nome do serviço ou cliente" empty="Nenhuma OS em andamento encontrada." disabled={busy} onPick={(order) => setChosen((current) => [...current, order])}>{(order) => <><strong>{order.code} · {upper(order.title)}</strong><small>{order.company || 'Sem cliente'}</small></>}</Picker>
    </div>
    {!group && <MaterialRows list={list} materials={materials} orders={chosen} busy={busy} addLabel="Adicionar material" onAdd={(item) => list.add(chosenMaterial(item))} />}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

export function DeliverModal({ order, lines, employees, onDone, onClose }) {
  const { busy, error, send } = useSend(order.code, 'deliver', onDone)
  const [rows, setRows] = useState(() => lines.map((line) => ({ ...line, quantity: typed(line.table), on: true }))), [employeeId, setEmployeeId] = useState(''), [notes, setNotes] = useState('')
  const chosen = rows.filter((row) => row.on), update = (key, patch) => setRows((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row))
  const problem = (row) => row.on ? problemOf(row.quantity, row.unit, row.table, 'A mesa tem') : ''
  return <PayableModal title="Entregar material" className="separation-modal" busy={busy} onClose={onClose} footer={<Footer busy={busy} disabled={!chosen.length || !employeeId || rows.some(problem)} label="Entregar" busyLabel="Entregando..." onClose={onClose} onConfirm={() => send({ employeeId, notes, items: chosen.map((row) => ({ stock: row.stock, materialId: row.materialId, quantity: Number(row.quantity), orderCode: row.orderCode })) })} />}>
    <OrderName order={order} />
    <label className="separation-field">Entregue para *<select value={employeeId} disabled={busy} onChange={(event) => setEmployeeId(event.target.value)}><option value="">Selecione o funcionário</option>{employees.map((person) => <option key={person.id} value={person.id}>{upper(person.name)}</option>)}</select></label>
    <ul className="separation-lines" aria-label="Materiais a entregar">{rows.map((row) => <li key={row.key} className={row.on ? '' : 'separation-line--off'}>
      <label className="separation-line-name separation-line-check">{rows.length > 1 && <input type="checkbox" checked={row.on} disabled={busy} onChange={(event) => update(row.key, { on: event.target.checked })} />}<span><strong>{upper(row.name)}</strong><small>Na mesa: {formatQuantity(row.table, row.unit)}{row.orderCode && ` · ${row.orderCode}`}</small></span></label>
      <Quantity value={row.quantity} unit={row.unit} max={row.table} label={`Quantidade de ${row.name}`} disabled={busy || !row.on} onChange={(quantity) => update(row.key, { quantity })} />
      {problem(row) && row.quantity !== '' && <p className="separation-problem" role="alert">{problem(row)}</p>}
    </li>)}</ul>
    <label className="separation-field">Observação<input value={notes} maxLength={300} disabled={busy} onChange={(event) => setNotes(event.target.value)} /></label>
    <p className="payable-hint">O que é entregue conta como usado{order.group ? '' : ' na OS'}. Se algo voltar, a opção é “Devolver”.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

const returns = [
  { key: 'table', from: 'table', to: 'stock', label: 'Da mesa para o estoque', text: 'Foi separado e não vai ser usado agora.' },
  { key: 'used', from: 'used', to: 'stock', label: 'Sobrou: do serviço para o estoque', text: 'Foi entregue e voltou sem uso.' },
  { key: 'wrong', from: 'used', to: 'table', label: 'Corrigir a entrega: volta para a mesa', text: 'A entrega foi lançada com a quantidade errada.' },
]
export function ReturnModal({ order, line, onDone, onClose }) {
  const { busy, error, send } = useSend(order.code, 'return', onDone)
  const options = returns.filter((item) => line[item.from] > 0), [choice, setChoice] = useState(options[0].key), chosen = options.find((item) => item.key === choice)
  const [quantity, setQuantity] = useState(chosen.from === 'table' ? typed(line.table) : ''), [notes, setNotes] = useState('')
  const problem = problemOf(quantity, line.unit, line[chosen.from], chosen.from === 'table' ? 'A mesa tem' : 'Foram entregues')
  return <PayableModal title="Devolver material" className="separation-modal" busy={busy} onClose={onClose} footer={<Footer busy={busy} disabled={Boolean(problem)} label="Devolver" busyLabel="Devolvendo..." onClose={onClose} onConfirm={() => send({ notes, items: [{ stock: line.stock, materialId: line.materialId, quantity: Number(quantity), from: chosen.from, to: chosen.to, orderCode: line.orderCode }] })} />}>
    <OrderName order={order} />
    <p className="separation-material"><strong>{upper(line.name)}</strong><span>Na mesa {formatQuantity(line.table, line.unit)} · entregue {formatQuantity(line.used, line.unit)}{line.orderCode && ` · ${line.orderCode}`}</span></p>
    <fieldset className="separation-choices" disabled={busy}><legend>O que está voltando</legend>{options.map((item) => <label key={item.key}><input type="radio" name="separation-return" checked={choice === item.key} onChange={() => { setChoice(item.key); setQuantity(item.from === 'table' ? typed(line.table) : '') }} /><span><strong>{item.label}</strong><small>{item.text}</small></span></label>)}</fieldset>
    <div className="separation-field"><span>Quantidade *</span><Quantity value={quantity} unit={line.unit} max={line[chosen.from]} label="Quantidade devolvida" disabled={busy} onChange={setQuantity} /></div>
    {problem && quantity !== '' && <p className="separation-problem" role="alert">{problem}</p>}
    <label className="separation-field">Observação<input value={notes} maxLength={300} disabled={busy} onChange={(event) => setNotes(event.target.value)} /></label>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

const icons = { separated: PackageOpen, purchased: ShoppingCart, delivered: HandHelping, undelivered: RotateCcw, returned: ArrowDownToLine, leftover: ArrowDownToLine, 'purchase-undone': RotateCcw, used: PackageCheck }
export function SeparationHistoryModal({ order, onClose }) {
  const [events, setEvents] = useState(null), [error, setError] = useState('')
  useEffect(() => { let open = true; payableRequest(`/separations/${encodeURIComponent(order.code)}`).then(({ item }) => { if (open) setEvents(item.events) }).catch((caught) => { if (open) setError(caught.message) }); return () => { open = false } }, [order.code, order.lastAt])
  return <PayableModal title="Histórico do material" className="separation-modal" onClose={onClose} footer={<button type="button" className="admin-tool-button" onClick={onClose}>Fechar</button>}>
    <OrderName order={order} />
    {error ? <p className="admin-tool-error" role="alert">{error}</p> : !events ? <p role="status">Carregando...</p> : !events.length ? <p className="payable-muted">Nenhum material foi separado {order.group ? 'neste grupo' : 'para esta OS'}.</p> : <ol className="separation-history">{events.map((event) => {
      const Symbol = icons[event.type] || ArrowRightLeft
      return <li key={event.id} className={`separation-event separation-event--${event.type}`}><Symbol size={18} aria-hidden="true" /><div><strong>{separationTypes[event.type]}</strong><span>{upper(event.name)} · {formatQuantity(event.quantity, event.unit)}</span>{(event.orderCode || event.groupName) && <span>{event.orderCode || `Grupo ${upper(event.groupName)}`}</span>}{event.receiverName && <span>Para {upper(event.receiverName)}</span>}{event.notes && <span>{event.notes}</span>}<small>{moment(event.at)} · {upper(event.byName) || 'Sistema'}</small></div></li>
    })}</ol>}
  </PayableModal>
}
const OrderName = ({ order }) => <p className="separation-order-name"><strong>{order.code}</strong> · {upper(order.title)}{order.group ? order.orders.length > 0 && <small>{order.orders.map((item) => item.code).join(', ')}</small> : order.company && <small>{order.company}</small>}</p>

// The two answers for what is still on the table of an OS being concluded, or already concluded.
export function LeftoverButtons({ code, disabled = false, onDone }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  async function answer(action) {
    setBusy(action); setError('')
    try { await onDone(await separationAction(code, 'leftovers', { action, requestId: newId() }), action) } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  return <><span className="separation-leftover-actions">
    <button type="button" className="admin-tool-button" disabled={disabled || Boolean(busy)} onClick={() => answer('return')}><ArrowDownToLine size={15} aria-hidden="true" />{busy === 'return' ? 'Devolvendo...' : 'Devolver ao estoque'}</button>
    <button type="button" className="admin-tool-button" disabled={disabled || Boolean(busy)} onClick={() => answer('use')}><PackageCheck size={15} aria-hidden="true" />{busy === 'use' ? 'Salvando...' : 'Marcar como usado'}</button>
  </span>{error && <p className="admin-tool-error" role="alert">{error}</p>}</>
}
// Ver OS › Materiais necessários: where the material of the OS is, when something was already separated.
export function OrderSeparation({ code }) {
  const [item, setItem] = useState(null)
  useEffect(() => { let open = true; payableRequest(`/separations/${encodeURIComponent(code)}`).then((result) => { if (open) setItem(result.item) }).catch(() => {}); return () => { open = false } }, [code])
  if (!item?.events.length) return null
  const parts = [['Na mesa', (line) => line.table], ['Usado', (line) => line.used + line.taken], ['Falta separar', (line) => item.completed ? 0 : line.missing]]
  return <section className="os-separation" aria-label="Separação do material"><h4>Separação do material</h4>{parts.map(([label, amount]) => {
    const list = item.lines.filter((line) => amount(line) > 0)
    return list.length ? <p key={label}><strong>{label}:</strong> {list.map((line) => `${upper(line.name)} (${formatQuantity(amount(line), line.unit)})`).join(', ')}</p> : null
  })}</section>
}
// Where an OS is concluded: shown only when there is material on its table.
export default function SeparationLeftovers({ code, disabled = false }) {
  const [item, setItem] = useState(null)
  useEffect(() => { let open = true; payableRequest(`/separations/${encodeURIComponent(code)}`).then((result) => { if (open) setItem(result.item) }).catch(() => {}); return () => { open = false } }, [code])
  const left = item?.lines.filter((line) => line.table > 0) || []
  if (!left.length) return null
  return <section className="separation-leftovers" role="alert" aria-label="Material na mesa desta OS"><h3><TriangleAlert size={17} aria-hidden="true" />Ainda há material na mesa desta OS</h3>
    <ul>{left.map((line) => <li key={line.key}>{upper(line.name)} · {formatQuantity(line.table, line.unit)}</li>)}</ul>
    <LeftoverButtons code={code} disabled={disabled} onDone={setItem} />
  </section>
}
