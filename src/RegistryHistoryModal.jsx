import { useEffect, useId, useState } from 'react'
import { Info } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { documentLabel } from './RegistryList.jsx'
import './payables.css'

// Cadastros: the "i" next to the trash can opens who created, changed or deleted the registration and when, with each
// field before and after (server/registryHistory.js). Same look as the history of Contas a Pagar.
const typeLabels = { created: 'Cadastro criado', edited: 'Cadastro alterado', deleted: 'Cadastro excluído' }
const fieldLabels = { name: 'Nome', email: 'E-mail', document: 'CPF/CNPJ', documentType: 'Tipo de documento', notes: 'Observação', city: 'Cidade / UF', paymentDays: 'Prazo de pagamento (dias)', cpf: 'CPF', birthDate: 'Nascimento', agency: 'Agência', account: 'Conta', client: 'Cliente', phone: 'Telefone', description: 'Descrição', employeeType: 'Tipo de funcionário', sectors: 'Setores', resources: 'Máquinas e serviços liberados', panelAccount: 'Conta de painel (TV)', active: 'Situação', type: 'Tipo', sector: 'Setor', hourlyRate: 'Valor/hora' }
const nameLabels = { clients: 'Nome / razão social', suppliers: 'Nome / razão social', banks: 'Banco', sectors: 'Nome do setor', pauseReasons: 'Razão da pausa', cfops: 'CFOP', employees: 'Nome completo', machines: 'Nome da máquina', laborServices: 'Nome do serviço' }
const phoneLabel = (digits) => digits.length === 11 ? digits.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : digits.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3')
function valueLabel(field, value) {
  if (!value) return '—'
  if (field === 'birthDate') return value.split('-').reverse().join('/')
  if (field === 'documentType') return value.toUpperCase()
  if (field === 'document' || field === 'cpf') return documentLabel(value)
  if (field === 'phone') return phoneLabel(value)
  if (field === 'hourlyRate') return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  return value
}
const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })

// `label`: what the window shows ("Histórico, OS e ofertas" on the registrations that have tabs).
export function RegistryInfoButton({ name, onClick, label = 'Histórico de alterações' }) {
  return <button className="payable-icon" type="button" title={label} aria-label={`Ver ${label.charAt(0).toLocaleLowerCase('pt-BR')}${label.slice(1)} de ${name}`} onClick={onClick}><Info size={16} /></button>
}

// `tabs` (2026-12-22, Clientes, Fornecedores, Solicitantes, Compradores, Razões de pausas and Funcionários): the window grows and the history becomes the
// first of its tabs, beside what the registration has in the system: { key, label, count, render() }. The other registrations
// keep only the history. `title` replaces "Histórico · nome" when there are tabs. `historyLast` (2026-12-23, Máquinas and Serviços):
// the window opens on the first of `tabs` and the history closes the list. `scroll`: a tab that scrolls as a whole.
export default function RegistryHistoryModal({ registry, record, onClose, title = '', tabs = null, historyLast = false }) {
  const [items, setItems] = useState(null), [error, setError] = useState(''), [tab, setTab] = useState(historyLast && tabs ? tabs[0].key : 'history'), id = useId()
  // Closing gives the focus back to the "i" that opened the window (keyboard users go on from where they were). Read on the
  // first render: the window takes the focus as soon as it opens.
  const [opener] = useState(() => document.activeElement)
  useEffect(() => () => { if (opener?.isConnected) opener.focus({ preventScroll: true }) }, [opener])
  useEffect(() => {
    let active = true
    payableRequest(`/registry-history/${registry}/${encodeURIComponent(record.id)}`).then((result) => { if (active) setItems(result.items) }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [registry, record.id])
  const label = (field) => field === 'name' ? nameLabels[registry] || fieldLabels.name : fieldLabels[field] || field
  // The password and the access code of an employee: only that they changed.
  const secret = { password: 'Senha alterada', accessCode: 'Código de acesso alterado' }
  const line = (event, change) => secret[change.field] ? secret[change.field]
    : event.type === 'created' ? `${label(change.field)}: ${valueLabel(change.field, change.after)}`
      : `${label(change.field)}: ${valueLabel(change.field, change.before)} → ${valueLabel(change.field, change.after)}`
  const created = items?.some((event) => event.type === 'created')
  const history = error ? <p className="admin-tool-error" role="alert">{error}</p> : !items ? <p>Carregando histórico...</p> : <>
    <ol className="payable-history">{items.map((event) => <li key={event.id}>
      <div><strong>{typeLabels[event.type] || event.type}</strong></div>
      <small>{when(event.at)} · {event.userName}</small>
      {event.changes.filter((change) => secret[change.field] || change.before || change.after).map((change) => <p key={change.field}>{line(event, change)}</p>)}
      {event.note && <p className="registry-history-note">{event.note}</p>}
    </li>)}{!items.length && <li>Nenhuma alteração registrada.</li>}</ol>
    {!created && <p className="payable-hint registry-history-before">{record.createdAt ? `Cadastrado em ${new Date(record.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}, antes do histórico de alterações: quem cadastrou e as alterações anteriores não foram registradas.` : 'As alterações feitas antes do histórico de alterações não foram registradas.'}</p>}
  </>
  const footer = <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button>
  if (!tabs) return <PayableModal title={`Histórico · ${record.name}`} wide onClose={onClose} footer={footer}>{history}</PayableModal>
  const historyTab = { key: 'history', label: 'Histórico', scroll: true }, all = historyLast ? [...tabs, historyTab] : [historyTab, ...tabs]
  const current = all.find((item) => item.key === tab) || all[0]
  const tabId = (key) => `${id}-${key}`
  return <PayableModal title={title || record.name} wide className="registry-info-modal" onClose={onClose} footer={footer}>
    <div className="registry-info-tabs" role="tablist" aria-label="Informações do cadastro">{all.map((item) => <button key={item.key} id={tabId(item.key)} type="button" role="tab" aria-selected={item.key === current.key} aria-controls={`${id}-panel`} onClick={() => setTab(item.key)}>{item.label}{item.count != null && <> <span className="registry-info-count">{item.count}</span></>}</button>)}</div>
    <div id={`${id}-panel`} role="tabpanel" aria-labelledby={tabId(current.key)} className={`registry-info-panel${current.scroll ? '' : ' registry-info-panel--table'}`}>{current.key === 'history' ? history : current.render()}</div>
  </PayableModal>
}
