import { upper } from './displayCase.js'
import './quoteStatus.css'

// What the windows about the quotes of an offer share (2026-12-14, "cotação principal"): the moments, the list of what is
// different between a quote and the system, and the choices, always in full words, one under the other.
const zone = { timeZone: 'America/Bahia' }
export const moment = (at) => `${new Date(at).toLocaleDateString('pt-BR', zone)} às ${new Date(at).toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit' })}`
export const shortDay = (at) => new Date(at).toLocaleDateString('pt-BR', { ...zone, day: '2-digit', month: '2-digit' })
export const by = (name) => name ? ` por ${upper(name)}` : ''
export const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const quoteName = (quote) => quote?.number ? `nº ${quote.number}` : 'sem número'
export const joined = (names) => names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] || ''
// "Peça/serviço" in the middle of a sentence; "CNPJ/CPF" stays in capitals. Only commas: "materiais, etapas e horas".
export const labelsOf = (rows) => rows.map(({ label }) => label.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase())).join(', ')

// What the quote says beside what the system has (server/quoteData.js). `inOrder`: with the OS, only Editar OS changes it.
export function QuoteDifferences({ changes }) {
  return <ul className="quote-differences">{changes.map(({ field, itemId, label, quoted, now, at, byName, inOrder }) => <li key={`${field}-${itemId || ''}-${label}`}>
    <strong>{label}{at && <small>mudado em {moment(at)}{by(byName)}</small>}{inOrder && <small>muda só em Editar OS</small>}</strong>
    <span><small>Na cotação</small>{quoted === null ? <em>não sai impresso</em> : quoted || <em>em branco</em>}</span>
    <span><small>No sistema</small>{now || <em>em branco</em>}</span>
  </li>)}</ul>
}

// `options`: [{ value, label, detail }]. Nothing comes chosen when the answer changes data: `value` null.
export function ChoiceList({ legend, name, value, options, onChange, disabled = false }) {
  return <fieldset className="quote-choices" disabled={disabled}><legend>{legend}</legend>{options.map((option) => <label key={String(option.value)} className={value === option.value ? 'quote-choice--on' : undefined}>
    <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} /><span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
  </label>)}</fieldset>
}

// Which side stays, when a quote is chosen and the system is different from it.
export const DataChoice = ({ name, value, onChange, disabled }) => <ChoiceList legend="Com quais dados o sistema fica?" name={name} value={value} onChange={onChange} disabled={disabled} options={[
  { value: true, label: 'Usar os dados da cotação', detail: 'O sistema passa a ter o que está em “Na cotação”.' },
  { value: false, label: 'Manter os dados do sistema', detail: 'A cotação vale assim mesmo, e a oferta continua mostrando o que está diferente.' },
]} />
