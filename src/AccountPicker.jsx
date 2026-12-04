import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { money, dateLabel, payableRequest } from './payablesApi.js'
import { normalizeSearch } from './offerResources.js'

// "Já foi lançada": the accounts of Contas a Pagar (or Tesouraria) not linked to another stock entry yet. The installments
// of a plan are one choice: they are linked together.
const statusText = { pending: 'Pendente', overdue: 'Vencida', paid: 'Paga' }
export function accountChoices(items) {
  const groups = new Map()
  for (const row of items) {
    if (row.inactive || row.stockEntryId || row.partialOf) continue
    const key = row.groupId || row.id
    groups.set(key, [...(groups.get(key) || []), row])
  }
  return [...groups.values()].map((rows) => {
    const sorted = [...rows].sort((left, right) => String(left.dueDate).localeCompare(String(right.dueDate))), [first] = sorted
    return { id: first.id, ids: sorted.map((row) => row.id), supplierId: first.supplierId, supplierName: first.supplierName, documentNumber: first.documentNumber || '', description: first.description || '', issueDate: first.issueDate, createdAt: first.createdAt, valueCents: sorted.reduce((sum, row) => sum + (row.fullValueCents ?? row.valueCents), 0), dueDate: first.dueDate, count: sorted.length, status: sorted.every((row) => row.status === 'paid') ? 'paid' : sorted.some((row) => row.status === 'overdue') ? 'overdue' : 'pending' }
  }).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))
}

export default function AccountPicker({ supplierId = '', selected, onChange, disabled = false }) {
  const [rows, setRows] = useState(null), [error, setError] = useState(''), [search, setSearch] = useState(''), [all, setAll] = useState(!supplierId)
  useEffect(() => { let active = true; payableRequest('/payables').then((result) => { if (active) setRows(accountChoices(result.items)) }).catch((caught) => { if (active) setError(caught.message) }); return () => { active = false } }, [])
  useEffect(() => { setAll(!supplierId) }, [supplierId])
  if (error) return <p className="admin-tool-error" role="alert">{error}</p>
  if (!rows) return <p className="payable-muted">Carregando contas...</p>
  const term = normalizeSearch(search)
  const matches = rows.filter((row) => row.ids.some((id) => selected.includes(id)) || (all || String(row.supplierId) === String(supplierId)) && (!term || [row.ids.join(' '), row.supplierName, row.documentNumber, row.description, money(row.valueCents)].some((value) => normalizeSearch(value || '').includes(term))))
  const shown = matches.slice(0, 40)
  const toggle = (row, checked) => onChange(checked ? [...selected, ...row.ids] : selected.filter((id) => !row.ids.includes(id)))
  return <div className="account-picker">
    <div className="account-picker-tools"><label className="payable-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Buscar conta" placeholder="Número da conta, nota, fornecedor ou valor" value={search} onChange={(event) => setSearch(event.target.value)} /></label>{supplierId && <label className="account-picker-all"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />Mostrar de todos os fornecedores</label>}</div>
    {shown.length ? <ul>{shown.map((row) => <li key={row.id}><label><input type="checkbox" aria-label={`Vincular ${row.id}`} disabled={disabled} checked={row.ids.every((id) => selected.includes(id))} onChange={(event) => toggle(row, event.target.checked)} /><span><strong>{row.id}{row.count > 1 ? ` · ${row.count} parcelas` : ''}</strong><small>{[row.supplierName, row.documentNumber && `Nota ${row.documentNumber}`, row.description].filter(Boolean).join(' · ')}</small></span><span className="account-picker-value"><strong>{money(row.valueCents)}</strong><small>{statusText[row.status]} · {dateLabel(row.dueDate)}</small></span></label></li>)}</ul> : <p className="payable-muted">{rows.length ? 'Nenhuma conta encontrada. Mude a busca ou mostre as contas de todos os fornecedores.' : 'Nenhuma conta sem entrada vinculada.'}</p>}
    {matches.length > shown.length && <p className="payable-hint">Mostrando 40 de {matches.length}. Use a busca para achar a conta.</p>}
  </div>
}
