import { useEffect, useId, useRef, useState } from 'react'
import { Check, Layers, Link2, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { SortHeader, SortableRows } from './RegistryList.jsx'
import { money, dateLabel, payableRequest } from './payablesApi.js'
import { matchesSearch } from '../server/payableRules.js'
import { LOT_NAME_MAX, lotLabels, lotOrigins, lotTitle } from '../server/settlementLotRules.js'
import './settlementLots.css'

// Lotes (2026-12-18, server/settlementLots.js): the settlements made together, with their number. The field of an account
// ("Lote 3" or "Nenhum lote" with the two ways of putting it in one), the window of a lot and the list of Tesouraria.
const items = (total) => `${total} ${total === 1 ? 'lançamento' : 'lançamentos'}`
const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const signed = (row) => `${row.type === 'in' ? '+' : '−'} ${money(row.cents)}`
const balance = (cents) => `${cents < 0 ? '− ' : ''}${money(Math.abs(cents))}`
const keyOf = (row) => `${row.kind}:${row.id}`
const period = (lot) => !lot.firstDate ? '—' : lot.firstDate === lot.lastDate ? dateLabel(lot.firstDate) : `${dateLabel(lot.firstDate)} a ${dateLabel(lot.lastDate)}`
const netOf = (rows) => rows.reduce((total, row) => total + (row.type === 'in' ? row.cents : -row.cents), 0)

// `kind`: 'payable' or 'receivable'; `row`: the settled account. The details are read again after a change.
export function LotField({ kind, row, onChanged }) {
  const [open, setOpen] = useState(null), close = () => setOpen(null)
  const done = async () => { close(); await onChanged() }
  return <div className="lot-field">
    {row.lot ? <button type="button" className="payable-link" title="Ver os lançamentos do lote" onClick={() => setOpen('details')}>{lotTitle(row.lot)}</button> : <><span>Nenhum lote</span><button type="button" className="admin-tool-button" onClick={() => setOpen('create')}><Plus size={14} />Criar lote</button><button type="button" className="admin-tool-button" onClick={() => setOpen('associate')}><Link2 size={14} />Associar a um lote</button></>}
    {open === 'details' && <LotDetails id={row.lot.id} onClose={close} onChanged={onChanged} />}
    {(open === 'create' || open === 'associate') && <LotForm mode={open} preset={[{ kind, id: row.id }]} onClose={close} onSaved={done} />}
  </div>
}

function ItemText({ row, onOpen }) {
  const title = `${row.id} · ${row.name}`
  return <span className="lot-item-text">{onOpen ? <button type="button" onClick={() => onOpen(row)}>{title}</button> : <strong>{title}</strong>}<small>{[dateLabel(row.date), row.description, row.documentNumber && `Doc. ${row.documentNumber}`, row.bankName].filter(Boolean).join(' · ')}{row.inactive ? ' (D)' : ''}</small></span>
}

// `onOpenAccount(row)`: opens the details of an account of the lot (Tesouraria).
export function LotDetails({ id, onClose, onChanged = async () => {}, onOpenAccount }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [name, setName] = useState(null), [adding, setAdding] = useState(false), [asking, setAsking] = useState(null)
  useEffect(() => { let active = true; payableRequest(`/settlement-lots/${id}`).then((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) }); return () => { active = false } }, [id])
  async function run(action) { setBusy(true); setError(''); try { await action() } catch (caught) { setError(caught.message) } finally { setBusy(false) } }
  const lot = data?.item, tied = lot?.reconciliation, locked = busy || Boolean(tied)
  const rename = (event) => { event.preventDefault(); run(async () => { setData(await payableRequest(`/settlement-lots/${id}`, 'PUT', { name })); setName(null); await onChanged() }) }
  const remove = (row) => run(async () => { setData(await payableRequest(`/settlement-lots/${id}/remove`, 'POST', { items: [{ kind: row.kind, id: row.id }] })); setAsking(null); await onChanged() })
  const removeLot = () => run(async () => { await payableRequest(`/settlement-lots/${id}`, 'DELETE'); await onChanged(); onClose() })
  const groups = data ? [['Contas a pagar', data.payables, lot.outCents], ['Contas a receber', data.receivables, lot.inCents]].filter(([, rows]) => rows.length) : []
  return <PayableModal title={lot ? lotTitle(lot) : 'Lote'} wide busy={busy} onClose={onClose} className="lot-modal" footer={lot && <div className="payable-detail-actions">
    <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={locked} onClick={() => setAdding(true)}><Plus size={15} />Adicionar lançamentos</button>
    <button type="button" className="admin-tool-button" disabled={busy || name !== null} onClick={() => setName(lot.name)}><Pencil size={15} />{lot.name ? 'Alterar nome' : 'Dar um nome'}</button>
    <button type="button" className="admin-tool-button" disabled={locked} onClick={() => setAsking('lot')}><Trash2 size={15} />Excluir lote</button></div>}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!lot ? !error && <p>Carregando lote...</p> : <>
      <section>
        {name !== null && <form className="lot-name" onSubmit={rename}><label>Nome do lote (opcional)<input aria-label="Nome do lote" autoFocus maxLength={LOT_NAME_MAX} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label><button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={busy}><Check size={15} />Salvar nome</button><button type="button" className="admin-tool-button" disabled={busy} onClick={() => setName(null)}>Cancelar</button></form>}
        <dl className="lot-summary">{[['Saídas', money(lot.outCents)], ['Entradas', money(lot.inCents)], ['Saldo do lote', balance(lot.balanceCents)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <dl className="payable-facts">{[['Origem', lotOrigins[lot.origin] || lotOrigins.manual], ['Criado em', `${moment(lot.createdAt)} por ${lot.createdByName}`], ['Data das baixas', period(lot)], ['Banco', lot.banks.join(', ') || '—'], ['Lançamentos', String(lot.count)], ['Conciliação bancária', tied ? `Conciliado com a movimentação de ${dateLabel(tied.bankDate)} (${money(Math.abs(tied.amountCents))})` : 'Não conciliado']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {tied && <p className="payable-muted">Para alterar ou excluir o lote, é preciso desfazer antes a conciliação em Conciliação bancária.</p>}
        {asking === 'lot' && <div className="lot-move" role="alert"><p>{lot.count ? `Excluir o Lote ${lot.number}? ${lot.count === 1 ? 'O lançamento continua baixado e fica' : `Os ${lot.count} lançamentos continuam baixados e ficam`} sem lote. O número ${lot.number} não é usado de novo.` : `Excluir o Lote ${lot.number}? O número não é usado de novo.`}</p><div className="lot-field"><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={removeLot}>Confirmar exclusão</button><button type="button" className="admin-tool-button" disabled={busy} onClick={() => setAsking(null)}>Cancelar</button></div></div>}
      </section>
      <section>{groups.map(([title, rows, total]) => <div className="lot-group" key={title}><h3>{title}<span>{items(rows.length)} · {money(total)}</span></h3><ul className="lot-items">{rows.map((row) => <li key={keyOf(row)}><ItemText row={row} onOpen={onOpenAccount} /><span className={`lot-item-value lot-item-value--${row.type}`}>{signed(row)}</span><button type="button" className="payable-icon" title={tied ? 'Lote conciliado: a conciliação precisa ser desfeita antes' : 'Remover do lote'} aria-label={`Remover ${row.id} do lote`} disabled={locked} onClick={() => setAsking(row)}><X size={16} /></button>{asking === row && <div className="lot-move" style={{ gridColumn: '1 / -1' }} role="alert"><p>Remover {row.id} do Lote {lot.number}? A baixa continua valendo.</p><div className="lot-field"><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => remove(row)}>Remover do lote</button><button type="button" className="admin-tool-button" disabled={busy} onClick={() => setAsking(null)}>Cancelar</button></div></div>}</li>)}</ul></div>)}{!groups.length && <p className="payable-muted">Nenhum lançamento neste lote.</p>}</section>
      <section><h3>Histórico do lote</h3><ol className="payable-history">{data.history.map((event) => <li key={event.id}><div><strong>{lotLabels[event.type] || event.type}</strong><span>{event.accountId}</span></div><small>{moment(event.at)} · {event.userName}</small>{event.details?.text && <p>{event.details.text}</p>}</li>)}</ol></section>
    </>}
    {adding && <LotForm mode="add" lot={lot} onClose={() => setAdding(false)} onSaved={async (result) => { setAdding(false); setData(result); await onChanged() }} />}
  </PayableModal>
}

// `mode`: 'create' (a new lot), 'associate' (choose one that exists) or 'add' (more accounts in `lot`). `preset`: the accounts
// already chosen. An account that is in another lot moves only after the question.
const PAGE = 40
export function LotForm({ mode, preset = [], lot = null, onClose, onSaved }) {
  const formId = useId(), [data, setData] = useState(null), [lots, setLots] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [name, setName] = useState(''), [chosenLot, setChosenLot] = useState(lot?.id || ''), [lotSearch, setLotSearch] = useState(''), [chosen, setChosen] = useState(preset.map(keyOf)), [moves, setMoves] = useState(null)
  const [search, setSearch] = useState(''), [type, setType] = useState(''), [freeOnly, setFreeOnly] = useState(true), [limit, setLimit] = useState(PAGE), [picking, setPicking] = useState(mode === 'add')
  useEffect(() => {
    let active = true
    Promise.all([payableRequest('/settlement-lots/movements'), payableRequest('/settlement-lots')]).then(([movements, list]) => { if (active) { setData(movements.items); setLots(list) } }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [])
  useEffect(() => { setMoves(null) }, [chosen, chosenLot])
  // The question about the accounts of other lots is at the end of the form: it comes into view.
  const question = useRef(null)
  useEffect(() => { if (moves) question.current?.scrollIntoView({ block: 'end' }) }, [moves])
  useEffect(() => { setLimit(PAGE) }, [search, type, freeOnly])
  const rows = data || [], selected = rows.filter((row) => chosen.includes(keyOf(row)))
  // What was already chosen is in the list above (the window "Adicionar ao lote" has only this list).
  const options = rows.filter((row) => (lot ? row.lot?.id !== lot.id : !chosen.includes(keyOf(row))) && (!type || row.type === type) && (!freeOnly || !row.lot || chosen.includes(keyOf(row))) && matchesSearch({ id: row.id, supplierName: row.name, supplierDocument: row.document, description: `${row.description} ${row.classificationName} ${lotTitle(row.lot)}`, documentNumber: row.documentNumber, orderCode: row.orderCode, valueCents: row.cents }, search))
  const toggle = (row) => setChosen(chosen.includes(keyOf(row)) ? chosen.filter((key) => key !== keyOf(row)) : [...chosen, keyOf(row)])
  const lotRows = (lots?.items || []).filter((item) => !item.reconciliation && `${lotTitle(item)} ${dateLabel(item.lastDate)}`.toLowerCase().includes(lotSearch.trim().toLowerCase()))
  const next = lots?.nextNumber, ready = chosen.length > 0 && (mode !== 'associate' || chosenLot) && !busy && data
  async function save(move = false) {
    setBusy(true); setError('')
    const body = { items: chosen.map((key) => { const [kind, id] = key.split(':'); return { kind, id } }), ...(move ? { move: true } : {}) }
    try { await onSaved(await payableRequest(mode === 'create' ? '/settlement-lots' : `/settlement-lots/${chosenLot}/items`, 'POST', mode === 'create' ? { ...body, name } : body)) }
    catch (caught) { if (caught.data?.code === 'LOT_MOVE') setMoves(caught.data.moves); else setError(caught.message); setBusy(false) }
  }
  const title = mode === 'create' ? `Criar lote${next ? ` ${next}` : ''}` : mode === 'associate' ? 'Associar a um lote' : `Adicionar ao ${lotTitle(lot)}`
  return <PayableModal title={title} wide busy={busy} onClose={onClose} className="lot-modal" footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="submit" form={formId} className="admin-tool-button admin-tool-button--primary" disabled={!ready || Boolean(moves)}><Check size={16} />{busy ? 'Salvando...' : mode === 'create' ? 'Criar lote' : mode === 'associate' ? 'Associar ao lote' : 'Adicionar ao lote'}</button></>}>
    <form id={formId} className="lot-picker" onSubmit={(event) => { event.preventDefault(); save() }}>
      {mode === 'create' && <label>Nome do lote (opcional)<input aria-label="Nome do lote" maxLength={LOT_NAME_MAX} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /><small className="payable-hint">O número é definido pelo sistema{next ? `: este será o Lote ${next}` : ''}.</small></label>}
      {mode === 'associate' && <section className="lot-picker"><h3>Lote de destino</h3><label className="payable-search"><Search size={18} /><input aria-label="Buscar lote" placeholder="Número, nome ou data" value={lotSearch} onChange={(event) => setLotSearch(event.target.value)} /></label>
        {!lots ? !error && <p>Carregando...</p> : <ul className="lot-items" aria-label="Lotes">{lotRows.map((item) => <li key={item.id}><label className="lot-pick"><input type="radio" name={`${formId}-lot`} checked={chosenLot === item.id} onChange={() => setChosenLot(item.id)} /><span className="lot-item-text"><strong>{lotTitle(item)}</strong><small>{[lotOrigins[item.origin], period(item), items(item.count)].filter(Boolean).join(' · ')}</small></span><span className="lot-item-value">{balance(item.balanceCents)}</span></label></li>)}{!lotRows.length && <li className="payable-empty">{lots.items.length ? 'Nenhum lote encontrado. Lotes conciliados não aceitam lançamentos.' : 'Nenhum lote criado.'}</li>}</ul>}</section>}
      {mode !== 'add' && <section className="lot-picker"><h3>Lançamentos</h3>{data && <ul className="lot-items" aria-label="Lançamentos escolhidos">{selected.map((row) => <li key={keyOf(row)}><label className="lot-pick"><input type="checkbox" checked aria-label={`Remover ${row.id} da seleção`} onChange={() => toggle(row)} /><ItemText row={row} /><span className={`lot-item-value lot-item-value--${row.type}`}>{signed(row)}</span></label></li>)}{!selected.length && <li className="payable-empty">Nenhum lançamento escolhido.</li>}</ul>}
        {!picking && <button type="button" className="admin-tool-button" style={{ width: 'fit-content' }} disabled={!data} onClick={() => setPicking(true)}><Plus size={15} />Adicionar outros lançamentos</button>}</section>}
      {picking && <section className="lot-picker"><h3>{mode === 'add' ? 'Lançamentos baixados' : 'Outros lançamentos baixados'}</h3>
        <div className="lot-picker-bar"><label className="payable-search"><Search size={18} /><input aria-label="Buscar lançamentos" placeholder="ID, nome, CNPJ, valor, descrição ou documento" value={search} onChange={(event) => setSearch(event.target.value)} /></label><div className="payable-status-filters" role="group" aria-label="Tipo de lançamento">{[['', 'Todos'], ['in', 'Entradas'], ['out', 'Saídas']].map(([key, label]) => <button type="button" className="admin-tool-button" aria-pressed={type === key} key={key} onClick={() => setType(key)}>{label}</button>)}</div><label className="lot-check"><input type="checkbox" checked={freeOnly} onChange={(event) => setFreeOnly(event.target.checked)} />Somente sem lote</label></div>
        {!data ? !error && <p>Carregando...</p> : <><ul className="lot-items" aria-label="Lançamentos disponíveis">{options.slice(0, limit).map((row) => <li key={keyOf(row)}><label className="lot-pick"><input type="checkbox" aria-label={`Escolher ${row.id}`} checked={chosen.includes(keyOf(row))} onChange={() => toggle(row)} /><span className="lot-item-text"><strong>{row.id} · {row.name}</strong><small>{[dateLabel(row.date), row.description, row.documentNumber && `Doc. ${row.documentNumber}`].filter(Boolean).join(' · ')}</small>{row.lot && <span className="lot-mark">{lotTitle(row.lot)}</span>}</span><span className={`lot-item-value lot-item-value--${row.type}`}>{signed(row)}</span></label></li>)}{!options.length && <li className="payable-empty">Nenhum lançamento encontrado.</li>}</ul>{options.length > limit && <button type="button" className="payable-link" onClick={() => setLimit(limit + PAGE)}>Mostrar mais ({options.length - limit} restantes)</button>}</>}</section>}
      <p className="lot-total"><span>{items(chosen.length)} no total</span><strong>Saldo: {balance(netOf(selected))}</strong></p>
      {moves && <div ref={question} className="lot-move" role="alert"><p>{moves.length === 1 ? 'Este lançamento já está em outro lote e vai mudar de lote:' : 'Estes lançamentos já estão em outro lote e vão mudar de lote:'}</p><ul>{moves.map((move) => <li key={move.id}>{move.id} · {move.name}: {lotTitle(move.lot)}</li>)}</ul><div className="lot-field"><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => save(true)}>Confirmar a mudança</button><button type="button" className="admin-tool-button" disabled={busy} onClick={() => setMoves(null)}>Cancelar</button></div></div>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </form>
  </PayableModal>
}

// Tesouraria › Lotes: the lots in place of the movements.
export function LotsTable({ lots, onOpen }) {
  return <SortableRows rows={lots} columns={[{ key: 'number', label: 'Lote', value: (row) => row.number, numeric: true }, { key: 'date', label: 'Data das baixas', value: (row) => row.lastDate || '', numeric: true }, { key: 'origin', label: 'Origem', value: (row) => lotOrigins[row.origin] || '' }, { key: 'count', label: 'Lançamentos', value: (row) => row.count, numeric: true }, { key: 'in', label: 'Entradas', value: (row) => row.inCents, numeric: true }, { key: 'out', label: 'Saídas', value: (row) => row.outCents, numeric: true }, { key: 'balance', label: 'Saldo', value: (row) => row.balanceCents, numeric: true }]}>{(sorted) => <table className="payable-table lot-table"><thead><tr>{sorted.columns.map((column) => <SortHeader key={column.key} column={column} list={sorted} className={['in', 'out', 'balance'].includes(column.key) ? 'treasury-value' : undefined} />)}</tr></thead><tbody>{sorted.rows.map((lot) => <tr key={lot.id} tabIndex={0} onClick={() => onOpen(lot)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(lot) }}>
    <td className="payable-id"><Layers size={15} aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 6 }} />Lote {lot.number}{lot.name && <small>{lot.name}</small>}</td><td data-label="Data das baixas">{period(lot)}</td><td data-label="Origem">{lotOrigins[lot.origin] || lotOrigins.manual}{lot.reconciliation && <small>Conciliado com o extrato</small>}</td><td data-label="Lançamentos">{lot.count}</td><td data-label="Entradas" className="payable-value treasury-value">{lot.inCents ? money(lot.inCents) : '—'}</td><td data-label="Saídas" className="payable-value treasury-value">{lot.outCents ? money(lot.outCents) : '—'}</td><td data-label="Saldo" className={`payable-value treasury-value treasury-value--${lot.balanceCents < 0 ? 'out' : 'in'}`}>{balance(lot.balanceCents)}</td></tr>)}{!lots.length && <tr><td colSpan={7} className="payable-empty">Nenhum lote neste período.</td></tr>}</tbody></table>}</SortableRows>
}
