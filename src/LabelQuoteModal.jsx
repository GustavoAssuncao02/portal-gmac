import { useEffect, useRef, useState } from 'react'
import { Check, FileText, Mail, Plus, Save, Split, X } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { downloadFile, payableRequest } from './payablesApi.js'
import DownloadLink from './DownloadLink.jsx'
import ProposalDocumentModal, { proposalModels } from './ProposalDocumentModal.jsx'
import ProposalEmailModal from './ProposalEmailModal.jsx'
import { EmailAgainConfirm, ProposalAgainConfirm } from './ProposalRepeatConfirm.jsx'
import { formatQuantity, validQuantityFor } from '../server/materialUnits.js'
import './labelQuote.css'
import { quantityLabel } from '../server/quantityUnits.js'
import { upper } from './displayCase.js'
import SeparationLeftovers from './SeparationModals.jsx'
import { deferredText } from './OrderInvoiceModal.jsx'
import { CHARGE_SITUATIONS, chargeSituationNames, labelApprovedText, partsHours, sameParts } from '../server/labelQuoteRules.js'

// "Não faturado" (formerly "Aguardando NF-e") of an etiqueta OS (server/labelQuotes.js): the OS, the hours really worked against the estimate and
// the material used, which is corrected here (less returns to the stock, more leaves it). Then the quote is generated,
// sent by e-mail and the OS is concluded, which opens the receivable as in every OS.
// 2026-12-07: beside the real hours, the hours to charge ("Cobrar"), which may be changed and divided by situation (hora
// extra, noturna, sábado, domingo, feriado); "Gerar orçamento" lets the model be chosen (A, B or Etiqueta).
// 2026-12-29: "Salvar orçamento" keeps the hours and the material together and approves them: the OS goes to "Etiqueta
// aprovada" and whoever generates the PDF and sends it is told in the bell.
const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const hours = (value) => `${Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} h`
const dateTime = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const day = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value).split('-').reverse().join('/') : '—'
const decimal = (value) => String(value ?? '').replace('.', ',')
const parse = (text) => { const value = String(text ?? '').trim().replace(/\./g, '').replace(',', '.'); return value === '' ? NaN : Number(value) }
const typedCharge = (result) => Object.fromEntries(result.hours.map((row) => [row.code, row.charged.map((part) => ({ situation: part.situation, text: decimal(part.hours) }))]))
const typedParts = (list = []) => list.map((part) => ({ situation: part.situation, hours: parse(part.text) }))

// The hours to charge of one stage: one line per situation; "Dividir horas" adds another situation.
function ChargeCell({ row, parts, disabled, onChange }) {
  const free = CHARGE_SITUATIONS.filter((key) => !parts.some((part) => part.situation === key))
  const divided = parts.length > 1
  const set = (index, change) => onChange(parts.map((part, position) => position === index ? { ...part, ...change } : part))
  return <div className="label-quote-charge" role="group" aria-label={`Cobrar: ${row.stage}`}>
    {parts.map((part, index) => <div className="label-quote-charge-line" key={part.situation}>
      <span className="label-quote-quantity"><input inputMode="decimal" aria-label={`Horas a cobrar de ${row.stage}${divided ? ` (${chargeSituationNames[part.situation]})` : ''}`} value={part.text} placeholder="0" disabled={disabled} onChange={(event) => set(index, { text: event.target.value })} /><span>h</span></span>
      <select aria-label={`Situação das horas de ${row.stage}${divided ? ` ${index + 1}` : ''}`} value={part.situation} disabled={disabled} onChange={(event) => set(index, { situation: event.target.value })}>{CHARGE_SITUATIONS.filter((key) => key === part.situation || !parts.some((item) => item.situation === key)).map((key) => <option key={key} value={key}>{chargeSituationNames[key]}</option>)}</select>
      {divided && <button type="button" className="payable-icon" disabled={disabled} aria-label={`Tirar as horas ${chargeSituationNames[part.situation].toLowerCase()} de ${row.stage}`} title="Tirar esta situação" onClick={() => onChange(parts.filter((_, position) => position !== index))}><X size={14} /></button>}
    </div>)}
    {!disabled && free.length > 0 && <button type="button" className="payable-link label-quote-split" onClick={() => onChange([...parts, { situation: free[0], text: '' }])}>{divided ? <Plus size={13} aria-hidden="true" /> : <Split size={13} aria-hidden="true" />}{divided ? 'Outra situação' : 'Dividir horas'}</button>}
  </div>
}

// What saving the hours or the material alone undid.
const afterChange = ({ discarded, withdrawn, undeferred }) => `${discarded ? ' O orçamento gerado antes foi descartado: gere novamente.' : ''}${withdrawn ? ' A etiqueta voltou para “Não faturado”.' : ''}${undeferred ? ' A OS deixou de estar concluída sem faturar.' : ''}`

export default function LabelQuoteModal({ code, onClose, onConclude }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [typed, setTyped] = useState({}), [charge, setCharge] = useState({}), [quoting, setQuoting] = useState(false), [emailing, setEmailing] = useState(false)
  // A quote already generated, or an e-mail already sent: confirmed first (2026-12-04).
  const [againAsked, setAgainAsked] = useState(false), [emailAgainAsked, setEmailAgainAsked] = useState(false)
  const show = (result) => { setData(result); setTyped(Object.fromEntries(result.materials.map((row) => [row.id, decimal(row.quantity)]))); setCharge(typedCharge(result)) }
  const load = () => payableRequest(`/orders/${encodeURIComponent(code)}/label-quote`).then(show)
  useEffect(() => { load().catch((caught) => setError(caught.message)) }, [code])
  // The answer stands at the end of the window: on a phone it would be below what is on screen.
  const outcome = useRef(null)
  useEffect(() => { if (message || error) outcome.current?.scrollIntoView({ block: 'nearest' }) }, [message, error])

  const changed = data ? data.materials.filter((row) => parse(typed[row.id]) !== row.quantity) : []
  const invalid = data ? data.materials.find((row) => { const value = parse(typed[row.id]); return !Number.isFinite(value) || value < 0 || !validQuantityFor(value, row.unit) }) : null
  async function saveMaterials() {
    if (invalid) return setError(`${invalid.name}: informe a quantidade usada${['un', 'cj'].includes(invalid.unit) ? ' (número inteiro)' : ''}.`)
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await payableRequest(`/orders/${encodeURIComponent(code)}/label-quote/materials`, 'PUT', { materials: changed.map((row) => ({ id: row.id, quantity: parse(typed[row.id]) })) })
      setData(result); setTyped(Object.fromEntries(result.materials.map((row) => [row.id, decimal(row.quantity)])))
      setMessage(`Material salvo.${afterChange(result)}`)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }

  // The hours to charge: a stage counts as changed when what is typed differs from what is saved (an empty line is ignored).
  const hoursChanged = data ? data.hours.filter((row) => charge[row.code] && !sameParts(typedParts(charge[row.code]).map((part) => ({ ...part, hours: Number.isFinite(part.hours) ? part.hours : 0 })), row.charged)) : []
  const wrongHours = (rows) => {
    const wrong = rows.find((row) => typedParts(charge[row.code]).some((part) => !Number.isFinite(part.hours) || part.hours < 0))
    return wrong ? `${wrong.stage}: informe as horas a cobrar de cada situação (ou tire a situação sem horas).` : ''
  }
  async function saveHours() {
    const wrong = wrongHours(hoursChanged)
    if (wrong) return setError(wrong)
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await payableRequest(`/orders/${encodeURIComponent(code)}/label-quote/hours`, 'PUT', { hours: hoursChanged.map((row) => ({ code: row.code, parts: typedParts(charge[row.code]) })) })
      setData(result); setCharge(typedCharge(result))
      setMessage(`Horas a cobrar salvas.${afterChange(result)}`)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  // "Salvar orçamento": everything as it is in the window, also what was not changed (somebody else may have saved meanwhile).
  async function saveQuote() {
    if (invalid) return setError(`${invalid.name}: informe a quantidade usada${['un', 'cj'].includes(invalid.unit) ? ' (número inteiro)' : ''}.`)
    const wrong = wrongHours(data.hours)
    if (wrong) return setError(wrong)
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await payableRequest(`/orders/${encodeURIComponent(code)}/label-quote/approval`, 'POST', { hours: data.hours.map((row) => ({ code: row.code, parts: typedParts(charge[row.code]) })), materials: data.materials.map((row) => ({ id: row.id, quantity: parse(typed[row.id]) })) })
      show(result)
      setMessage(`Orçamento salvo. A OS está em “${labelApprovedText}”.${result.discarded ? ' O orçamento gerado antes foi descartado: gere novamente.' : ''}`)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  const unsaved = changed.length > 0 || hoursChanged.length > 0
  const unsavedText = changed.length && hoursChanged.length ? 'Salve as horas e o material antes de gerar o orçamento.' : hoursChanged.length ? 'Salve as horas a cobrar antes de gerar o orçamento.' : 'Salve o material antes de gerar o orçamento.'
  const total = (list) => list.reduce((sum, value) => sum + (Number(value) || 0), 0)

  // `deferred`: "Concluir OS sem faturar" (server/partialBilling.js), the OS waits in "Não faturado" for the date of its NF-e.
  const quote = data?.quote, approved = data?.approved, deferred = data?.deferred
  // Beside "Salvar horas" and "Salvar material": what saving only that part undoes.
  const undoes = data && !quote.pending || approved ? <p className="payable-hint" role="status">{quote.pending ? '' : 'O orçamento já gerado será descartado e precisará ser gerado novamente.'}{deferred ? ' A OS deixará de estar concluída sem faturar.' : approved ? ' Salvar somente esta parte devolve a etiqueta para “Não faturado”; “Salvar orçamento” mantém a aprovação.' : ''}</p> : null
  const ready = data && !quote.pending
  const footer = data && <>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Fechar</button>
    {!data.concluded && <button className="admin-tool-button" type="button" disabled={busy || Boolean((approved || deferred) && !unsaved)} title={(approved || deferred) && !unsaved ? 'O orçamento já está salvo.' : `Salva as horas e o material e coloca a OS em “${labelApprovedText}”`} onClick={saveQuote}><Save size={16} aria-hidden="true" />Salvar orçamento</button>}
    <button className="admin-tool-button" type="button" disabled={busy || unsaved} title={unsaved ? unsavedText : undefined} onClick={() => { setError(''); setMessage(''); if (ready) setAgainAsked(true); else setQuoting(true) }}><FileText size={16} aria-hidden="true" />{ready ? 'Gerar orçamento novamente' : 'Gerar orçamento'}</button>
    <button className="admin-tool-button" type="button" disabled={busy || !ready} title={ready ? undefined : 'Gere o orçamento antes de enviar.'} onClick={() => data.emails.length ? setEmailAgainAsked(true) : setEmailing(true)}><Mail size={16} aria-hidden="true" />Enviar por e-mail</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy || !ready || unsaved} title={!ready ? 'Gere o orçamento antes de concluir a OS.' : unsaved ? 'Salve as alterações antes de concluir a OS.' : undefined} onClick={() => onConclude(code)}><Check size={16} aria-hidden="true" />Concluir OS</button>
  </>
  return <>
    <PayableModal title={data ? `${approved && !deferred ? labelApprovedText : 'Não faturado'} · ${data.order.code}` : 'Não faturado'} wide busy={busy} onClose={onClose} footer={footer} className="label-quote-modal">
      {!data && !error && <p className="payable-muted">Carregando OS...</p>}
      {data && <>
        <dl className="payable-facts receivable-order-facts">{[['OS', data.order.code], ['Etiqueta', data.order.labelNumber || 'Sem número'], ['Cliente', data.order.company], ['Serviço', upper(data.order.service)], ['Quantidade', quantityLabel(data.order.quantity, data.order.quantityUnit, { short: true })], ['Prazo acordado', day(data.order.deadline)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>

        <section className="label-quote-section" aria-labelledby="label-quote-hours"><h3 id="label-quote-hours">Horas trabalhadas</h3>
          <p className="payable-hint">Em <strong>Cobrar</strong> ficam as horas que vão para o orçamento: começam iguais às reais e podem ser mudadas. Se parte foi em hora extra, noturna, sábado, domingo ou feriado, escolha a situação ou use <strong>Dividir horas</strong>. As horas reais não mudam.</p>
          <div className="payable-table-scroll"><table className="payable-table label-quote-table label-quote-hours-table"><thead><tr><th>Etapa</th><th>Máquina ou serviço</th><th>Previsto</th><th>Real</th><th>Cobrar</th></tr></thead>
            <tbody>{data.hours.map((row) => <tr key={row.code}><td>{row.stage}</td><td data-label="Máquina ou serviço">{row.resource || '—'}</td><td data-label="Previsto">{hours(row.estimatedHours)}</td><td data-label="Real"><strong>{hours(row.realHours)}</strong></td>
              <td data-label="Cobrar"><ChargeCell row={row} parts={charge[row.code] || []} disabled={busy || data.concluded} onChange={(parts) => { setCharge({ ...charge, [row.code]: parts }); setMessage('') }} /></td></tr>)}
              {!data.hours.length && <tr><td colSpan={5} className="payable-empty">Nenhuma etapa registrada.</td></tr>}</tbody>
            {data.hours.length > 0 && <tfoot><tr className="label-quote-total"><td colSpan={2}>Total</td><td data-label="Previsto">{hours(total(data.hours.map((row) => row.estimatedHours)))}</td><td data-label="Real"><strong>{hours(total(data.hours.map((row) => row.realHours)))}</strong></td><td data-label="Cobrar"><strong>{hours(total(data.hours.map((row) => partsHours(typedParts(charge[row.code]).map((part) => ({ ...part, hours: Number.isFinite(part.hours) ? part.hours : 0 }))))))}</strong></td></tr></tfoot>}</table></div>
          {hoursChanged.length > 0 && <div className="label-quote-save">{undoes}<button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy} onClick={saveHours}><Save size={16} aria-hidden="true" />{busy ? 'Salvando...' : 'Salvar horas'}</button></div>}
        </section>

        <section className="label-quote-section" aria-labelledby="label-quote-materials"><h3 id="label-quote-materials">Material consumido</h3>
          <p className="payable-hint">Corrija a quantidade realmente usada antes de gerar o orçamento. {data.materials.some((row) => row.fromStock > 0) ? ' O que já tinha saído do estoque e não foi usado volta para ele.' : ''} O aumento não tira material do estoque: o que ele não cobrir fica como pedido de material.</p>
          <div className="payable-table-scroll"><table className="payable-table label-quote-table"><thead><tr><th>Material</th><th>Previsto</th><th>Usado</th></tr></thead>
            <tbody>{data.materials.map((row) => <tr key={row.id}><td><strong>{row.name}</strong>{row.detail && <small>{row.detail}</small>}{row.pending > 0 && <small className="label-quote-pending">{formatQuantity(row.pending, row.unit)} aguardando compra</small>}</td><td data-label="Previsto">{formatQuantity(row.estimated, row.unit)}</td>
              <td data-label="Usado"><span className="label-quote-quantity"><input inputMode="decimal" aria-label={`Quantidade usada de ${row.name}`} value={typed[row.id] ?? ''} disabled={busy || data.concluded} onChange={(event) => { setTyped({ ...typed, [row.id]: event.target.value }); setMessage('') }} /><span>{row.unit}</span></span></td></tr>)}
              {!data.materials.length && <tr><td colSpan={3} className="payable-empty">Nenhum material nesta OS.</td></tr>}</tbody></table></div>
          {changed.length > 0 && <div className="label-quote-save">{undoes}<button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy} onClick={saveMaterials}><Save size={16} aria-hidden="true" />{busy ? 'Salvando...' : 'Salvar material'}</button></div>}
        </section>

        {!data.concluded && <SeparationLeftovers code={code} disabled={busy} />}
        <section className="label-quote-section" aria-labelledby="label-quote-status"><h3 id="label-quote-status">Orçamento</h3>
          {approved && <p className="label-quote-state">Orçamento salvo por <strong>{upper(approved.byName)}</strong> em {dateTime(approved.at)}.{quote.pending ? ' Falta gerar o PDF e enviar por e-mail.' : ''}</p>}
          {deferred && <p className="label-quote-state">{deferredText(deferred)}</p>}
          {quote.pending ? !approved && <p className="label-quote-state label-quote-state--pending">Orçamento pendente: gere o orçamento com as horas e o material acima.</p>
            : <p className="label-quote-state">{proposalModels.find((item) => item.key === quote.document?.model)?.title || 'Orçamento'}{quote.document?.number ? ` nº ${quote.document.number}` : ''} · <strong>{money(quote.total)}</strong> · gerado em {dateTime(quote.generatedAt)} por {quote.generatedByName}
              {' '}<DownloadLink url={`/api/offers/${encodeURIComponent(data.order.offerId)}/proposal.pdf`} name={`Orcamento-etiqueta-${data.order.labelNumber || data.order.code}.pdf`}>Baixar PDF</DownloadLink></p>}
          {data.emails.length > 0 && <ul className="label-quote-emails">{data.emails.map((email) => <li key={email.id}><Mail size={14} aria-hidden="true" />{email.subject} · {dateTime(email.sentAt)} · por {email.sentByName} · para {email.to.join(', ')}</li>)}</ul>}
        </section>
      </>}
      {(message || error) && <div ref={outcome} className="label-quote-outcome">
        {message && <p className="admin-tool-success" role="status">{message}</p>}
        {error && <p className="admin-tool-error" role="alert">{error}</p>}
      </div>}
    </PayableModal>
    {quoting && data && <ProposalDocumentModal offer={{ id: data.order.offerId, deadline: data.order.deadline, proposal: null, labelWithoutNumber: data.order.labelWithoutNumber }} orderCode={code} models={data.models} onClose={() => setQuoting(false)} onSaved={(result) => { setData(result); setQuoting(false); setMessage('Orçamento gerado. Envie por e-mail e conclua a OS.')
      // As with the commercial proposal, the PDF is saved right away (it needs the session, so it is fetched).
      downloadFile(`/api/offers/${encodeURIComponent(result.order.offerId)}/proposal.pdf`, `Orcamento-etiqueta-${result.order.labelNumber || result.order.code}.pdf`).catch((caught) => setError(caught.message)) }} />}
    {againAsked && data && <ProposalAgainConfirm quote proposal={{ generatedAt: quote.generatedAt, generatedBy: quote.generatedByName, document: quote.document }} emails={data.emails} onCancel={() => setAgainAsked(false)} onConfirm={() => { setAgainAsked(false); setQuoting(true) }} />}
    {emailAgainAsked && data && <EmailAgainConfirm quote emails={data.emails} onCancel={() => setEmailAgainAsked(false)} onConfirm={() => { setEmailAgainAsked(false); setEmailing(true) }} />}
    {emailing && data && <ProposalEmailModal offer={{ id: data.order.offerId, company: data.order.company }} onClose={() => setEmailing(false)} onSent={async () => { setEmailing(false); await load(); setMessage('E-mail enviado.') }} />}
  </>
}
