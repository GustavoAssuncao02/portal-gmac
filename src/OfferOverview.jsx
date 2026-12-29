import { useEffect, useRef, useState } from 'react'
import { BadgeCheck, Ban, CircleCheck, FileText, Hand, Mail, PencilLine, Plus, RotateCcw, Search, Trash2 } from 'lucide-react'
import { FilePreview } from './PayableModal.jsx'
import DownloadLink from './DownloadLink.jsx'
import { attachmentScope, sendFiles } from './OfferAttachments.jsx'
import QuoteHistoryModal, { QuoteHistoryButton, quoteModels } from './QuoteHistoryModal.jsx'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'
import { useClientCity } from './clientCity.js'
import { upper } from './displayCase.js'
import { quantityText } from './OfferQuantityModal.jsx'
import { inAnalysis, offerStage } from '../server/offerAnalysis.js'
import { documentKind } from '../server/clientDocument.js'
import { offerRequesterNames, requestersLabel } from '../server/offerRequesters.js'
import { isMultiItem, itemOrderCodes, offerItemList, hasOwnTitle, titleItemsText, workTitle } from '../server/offerItems.js'
import { labelQuotePendingText } from '../server/labelQuoteRules.js'
import { formatQuantity, materialUnit } from '../server/materialUnits.js'
import { amountWithPercent, orderDiscountValue, osValueOf, proposalCosts } from '../server/proposalMath.js'
import { quoteNumberOf } from '../server/workNumbers.js'
import { purchaseOrderLabel } from '../server/purchaseOrderNumbers.js'
import { lastQuote } from '../server/quoteStatus.js'
import { requestDay } from '../server/retroactiveEntry.js'
import { stageLabel } from '../server/serviceStages.js'
import { isDay, termLabel, termText } from '../server/executionTerm.js'
import './orderDetails.css'
import './orderEditing.css'
import './offerOverview.css'

// "Ver oferta" (2026-12-12): one offer, only to read: its details, the quotes and everything that happened to it, with who
// did it and when (server/offerHistory.js). Opened from the list on the offers accepted or refused and, while the offer is
// still being worked on, from "Histórico da oferta" in its details and in Fazer proposta. Editing stays in those screens; an
// accepted offer opens only here, so here it takes new attachments, for all its OS (2026-12-29).
const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const number = (value) => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
const day = (value) => value ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' }) : null
const zone = { timeZone: 'America/Bahia' }
const dayOf = (at) => new Date(at).toLocaleDateString('pt-BR', zone)
const hourOf = (at) => new Date(at).toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit' })
// "09/12/2026, 08:56" and, for what a person did in sequence, "09/12/2026, 08:56 às 09:02".
const when = ({ at, until }) => `${dayOf(at)}, ${hourOf(at)}${until && hourOf(until) !== hourOf(at) ? ` às ${dayOf(until) === dayOf(at) ? '' : `${dayOf(until)}, `}${hourOf(until)}` : ''}`
const minutesText = (minutes) => minutes ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h` : ''}${minutes % 60 ? ` ${Math.round(minutes % 60)}min` : ''}`.trim() : 'Não informado'

// [icon, tone] of each kind of event.
const marks = { created: [Plus, 'info'], taken: [Hand, 'info'], edited: [PencilLine, ''], finished: [CircleCheck, 'info'], analysis: [Search, 'warning'], 'analysis-note': [PencilLine, ''], 'analysis-ended': [RotateCcw, ''], quote: [FileText, 'info'], 'quote-discarded': [Trash2, 'warning'], 'quote-restored': [RotateCcw, 'good'], email: [Mail, 'info'], accepted: [BadgeCheck, 'good'], unaccepted: [RotateCcw, 'warning'], declined: [Ban, 'bad'], rejected: [Ban, 'bad'], unrejected: [RotateCcw, 'warning'], reason: [PencilLine, ''] }
const LINES_SHOWN = 6

function offerSituation(offer, orders) {
  if (offer.status === 'accepted') return orders.length && orders.every((order) => order.operation?.status === 'completed') ? ['OS concluída', 'good'] : ['Aceita', 'good']
  if (offer.status === 'rejected') return [offer.proposalDecline ? 'Proposta recusada pelo cliente' : 'Recusada', 'bad']
  if (offer.status === 'proposed') return ['Proposta gerada', 'info']
  return [offerStage(offer) || 'Em aberto', inAnalysis(offer) ? 'warning' : 'info']
}

function Facts({ items, className = '' }) {
  return <dl className={`os-facts ${className}`}>{items.filter(Boolean).map(([label, value, detail, action]) => <div key={label}><dt>{label}{action}</dt><dd>{value || 'Não informado'}{detail && <small>{detail}</small>}</dd></div>)}</dl>
}

function EventLine({ line }) {
  return <li>{line.item && <em>{line.item}</em>}<b>{line.label}:</b> {line.from && <span className={line.to ? 'offer-event-from' : undefined}>{line.from}</span>}{line.from && line.to && <i aria-label="mudou para"> → </i>}{line.to && <span>{line.to}</span>}</li>
}

function OfferEvent({ event, onOpenFile, onSelectOrder, orders }) {
  const [all, setAll] = useState(false)
  const [Mark, tone] = marks[event.type] || marks.edited
  const lines = all ? event.lines : event.lines.slice(0, LINES_SHOWN)
  const codes = (event.orderCodes || []).filter((code) => orders.some((order) => order.code === code))
  return <li className={`offer-event${tone ? ` offer-event--${tone}` : ''}`}>
    <span className="offer-event-mark" aria-hidden="true"><Mark size={15} /></span>
    <div>
      <strong>{event.title}</strong>
      <p className="offer-event-when"><time dateTime={event.at}>{when(event)}</time>{event.byName ? <> · {upper(event.byName)}</> : null}</p>
      {lines.length > 0 && <ul>{lines.map((line, index) => <EventLine key={index} line={line} />)}</ul>}
      {event.lines.length > LINES_SHOWN && <button type="button" className="offer-event-link" aria-expanded={all} onClick={() => setAll((value) => !value)}>{all ? 'Mostrar menos' : `Mostrar mais ${event.lines.length - LINES_SHOWN}`}</button>}
      {event.file && <button type="button" className="offer-event-link" aria-haspopup="dialog" aria-label={`Ver o PDF: ${event.title}`} onClick={() => onOpenFile(event.file)}>Ver PDF</button>}
      {codes.map((code) => <button key={code} type="button" className="offer-event-link" onClick={() => onSelectOrder(code)}>Abrir {code}</button>)}
    </div>
  </li>
}

// The files of the offer. A file added here is of the whole offer: all its OS receive it. One of a single OS is added in Ver OS.
function OfferFiles({ offer, onUpload, onChanged }) {
  const input = useRef(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const files = offer.attachments || [], several = isMultiItem(offer), canAdd = Boolean(onUpload) && offer.status === 'accepted'
  async function upload(list) {
    setBusy(true); setError('')
    try {
      const failed = await sendFiles(list.map((file) => [file]), onUpload)
      await onChanged?.()
      if (failed.length) setError(`Não foi possível anexar: ${failed.join(', ')}.`)
    } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <section className="os-section os-attachments"><div className="os-section-heading"><h3>Anexos</h3><span>{files.length} {files.length === 1 ? 'arquivo' : 'arquivos'}</span>{canAdd && <><button type="button" className="os-purchase-add" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Enviando...' : 'Adicionar anexo'}</button><input ref={input} type="file" multiple hidden aria-label="Arquivo da oferta" onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) upload(list) }} /></>}</div>
    {canAdd && several && <p className="os-purchase-hint">Os anexos adicionados aqui ficam em todas as OS desta oferta.</p>}
    {files.length ? <ul>{files.map((item) => <li key={item.id}><DownloadLink className="os-attachment-download" url={`/api/offers/${encodeURIComponent(offer.id)}/attachments/${encodeURIComponent(item.id)}`} name={item.name}><FileText size={16} aria-hidden="true" /><span>{item.name}{several && <small className="os-attachment-scope">{attachmentScope(offer, item)}</small>}</span></DownloadLink></li>)}</ul> : <p className="os-empty">Nenhum anexo adicionado.</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
  </section>
}

function OfferItemDetails({ item, index, several }) {
  const materials = item.resources?.materials || [], stages = item.resources?.stages || [], resources = item.resources || {}
  const name = several ? ` · item ${index + 1}` : ''
  return <>
    {several && <h3 className="offer-overview-item">Item {index + 1}: {upper(item.service)} <small>{quantityText(item)}{item.orderCode ? ` · ${item.orderCode}` : ''}</small></h3>}
    {item.description && <section className="os-section"><div className="os-section-heading"><h3>Descrição do item{several ? ` ${index + 1}` : ''}</h3></div><p className="os-description">{upper(item.description)}</p></section>}
    <section className="os-section"><div className="os-section-heading"><h3>Materiais{name}</h3><span>{materials.length} {materials.length === 1 ? 'material' : 'materiais'}</span></div>
      {materials.length ? <div className="os-resource-table-wrap"><table className="os-resource-table"><thead><tr><th>Material / Especificação</th><th>Quantidade</th><th>Valor unitário</th><th>Valor total</th></tr></thead><tbody>{materials.map((row) => <tr key={row.id}>
        <td><strong>{upper(row.name)}</strong>{row.detail && <small>{upper(row.detail)}</small>}{row.requestedAt && row.requestedByName && <small>Incluído por {upper(row.requestedByName)} em {dayOf(row.requestedAt)}</small>}</td>
        <td>{formatQuantity(row.quantity, row.unit)}</td><td>{currency(row.unitPrice)}/{materialUnit(row.unit)}</td><td>{currency((Number(row.quantity) || 0) * (Number(row.unitPrice) || 0))}</td></tr>)}</tbody></table></div> : <p className="os-empty">Nenhum material adicionado.</p>}</section>
    <section className="os-section"><div className="os-section-heading"><h3>Etapas do serviço{name}</h3><span>{stages.length} {stages.length === 1 ? 'etapa' : 'etapas'}</span></div>
      {stages.length ? <div className="os-resource-table-wrap"><table className="os-resource-table offer-overview-stages"><thead><tr><th>Etapa</th><th>Máquina ou serviço</th><th>Tempo previsto</th></tr></thead><tbody>{stages.map((code, position) => <tr key={code}>
        <td><strong>{position + 1}. {upper(stageLabel(code))}</strong></td><td>{upper(resources.stageResources?.[code]?.name) || 'Não informado'}</td><td>{minutesText(Number(resources.stageTimes?.[code]) || 0)}</td></tr>)}</tbody></table></div> : <p className="os-empty">Nenhuma etapa escolhida.</p>}</section>
  </>
}

export default function OfferOverview({ offer, orders = [], showHistory = false, onSelectOrder, onUpload, onBack, onRefresh, BackIcon }) {
  const cityOf = useClientCity()
  const [history, setHistory] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0)
  const [quotesOpen, setQuotesOpen] = useState(false), [file, setFile] = useState(null)
  const historyRef = useRef(null)
  useEffect(() => {
    let active = true
    const load = () => payableRequest(`/offers/${encodeURIComponent(offer.id)}/history`).then((data) => { if (active) { setHistory(data); setError('') } }).catch((caught) => { if (active) setError(caught.message) })
    load()
    const stop = pollWhileVisible(load, 10000)
    return () => { active = false; stop() }
  }, [offer.id, attempt])
  // Opened by "Histórico da oferta": where the screen has one column, the history is below the details.
  useEffect(() => { if (showHistory && history && historyRef.current && window.matchMedia('(max-width: 1050px)').matches) historyRef.current.scrollIntoView({ block: 'start' }) }, [showHistory, Boolean(history)])

  const codes = itemOrderCodes(offer).filter((code) => orders.some((order) => order.code === code))
  const order = orders.find((item) => item.code === codes[0])
  const [situation, tone] = offerSituation(offer, orders.filter((item) => codes.includes(item.code)))
  const requesters = offerRequesterNames(offer), several = isMultiItem(offer), proposal = offer.proposal, document = proposal?.document
  const quote = quoteNumberOf(offer), pendingQuote = Boolean(offer.labelQuote?.pending)
  const costs = proposal ? { materials: Number(proposal.materials) || 0, labor: Number(proposal.labor) || 0 } : proposalCosts({ materials: offerItemList(offer).flatMap((item) => item.resources?.materials || []), laborEntries: offerItemList(offer).flatMap((item) => item.resources?.laborEntries || []) })
  const cost = costs.materials + costs.labor
  return <article className="order-detail-card os-detail offer-overview">
    <header className="os-detail-heading">
      <div className="os-detail-title"><button className="os-icon-button" type="button" onClick={onBack} aria-label="Voltar para a tela anterior" title="Voltar para a tela anterior">{BackIcon}</button><div><span>{offer.code}</span><h2>{upper(workTitle(offer))}{hasOwnTitle(offer) ? <small> {titleItemsText(offer)}</small> : several && <small> e mais {offerItemList(offer).length - 1}</small>}</h2><b className={`offer-overview-situation offer-overview-situation--${tone}`}>{situation}</b></div></div>
      <div className="os-detail-actions">
        {proposal && !pendingQuote && <button className="os-button" type="button" aria-haspopup="dialog" onClick={() => setFile({ url: `/api/offers/${encodeURIComponent(offer.id)}/proposal.pdf`, name: `${document ? `Cotação ${quote || offer.code}` : `Proposta ${offer.code}`}.pdf` })}><FileText size={16} aria-hidden="true" />Ver PDF da proposta</button>}
        {codes.map((code) => <button key={code} className="os-button offer-overview-order" type="button" onClick={() => onSelectOrder(code)}>Ver {code}</button>)}
      </div>
    </header>
    <Facts className="os-order-summary" items={[
      ['Cliente', upper(offer.company), [upper(cityOf(offer.cnpj)), `${documentKind(offer.cnpj)}: ${offer.cnpj || 'Não informado'}`].filter(Boolean).join(' · ')],
      [requestersLabel(requesters.length), requesters.map(upper).join(', ')], ['Comprador', upper(offer.buyer)],
      ['Nº da cotação', pendingQuote ? labelQuotePendingText : quote, !pendingQuote && quote ? quoteModels[document?.model] : null, history?.quotes > 0 ? <QuoteHistoryButton onClick={() => setQuotesOpen(true)} /> : null],
      ['Quantidade', several ? `${offerItemList(offer).length} itens` : quantityText(offer)],
      ['Solicitação', day(requestDay(offer.requestedAt))], [termLabel(offer.deadline), termText(offer.deadline)], offer.desiredDate && ['Data desejada pelo cliente', day(offer.desiredDate)], offer.proposalDeadline && ['Prazo para enviar a proposta', day(offer.proposalDeadline)],
      ['Número da etiqueta', upper(offer.labelNumber) || (offer.labelWithoutNumber ? 'Sem número' : '')],
      ['Origem', upper(offer.origin), offer.createdByName && offer.origin !== 'Site' ? `Por ${upper(offer.createdByName)}` : null],
      order && [purchaseOrderLabel(order.purchaseOrderNumber), order.purchaseOrderNumber], order && ['Nota de entrada', order.entryInvoiceNumber],
    ]} />
    <div className="os-detail-layout">
      <div className="os-detail-primary">
        <section className="os-section os-proposal"><div className="os-section-heading"><h3>Proposta</h3>{proposal?.key && !offer.labelQuote && <span className="os-proposal-option">Opção {proposal.key}</span>}</div>
          {proposal && !pendingQuote ? <><Facts className="os-proposal-summary" items={[['Valor', currency(osValueOf(proposal))], [isDay(offer.deadline) ? 'Prazo acordado' : 'Prazo de execução', termText(proposal.deadline)]]} />
            <Facts className="os-proposal-values offer-overview-values" items={[['Materiais', currency(costs.materials)], ['Mão de obra', currency(costs.labor)], ['Lucro bruto', currency(osValueOf(proposal) - cost)], ['Margem', `${number(proposal.margin)}%`], ['Desconto', orderDiscountValue(proposal) > 0 ? amountWithPercent(orderDiscountValue(proposal), proposal.discount) : `${number(proposal.discount)}%`], ...(Number(proposal.interestValue) > 0 ? [['Juros', amountWithPercent(proposal.interestValue, proposal.interest)]] : [])]} /></>
            : <><p className="os-empty offer-overview-noquote">{pendingQuote ? 'O orçamento da etiqueta é gerado no fim do serviço, com as horas e o material usados.' : lastQuote(offer) ? 'Nenhuma cotação vale hoje. As anteriores estão no “i” do Nº da cotação e no histórico ao lado.' : 'A proposta ainda não foi gerada.'}</p>
              <Facts className="os-proposal-values offer-overview-values" items={[['Materiais', currency(costs.materials)], ['Mão de obra', currency(costs.labor)], ['Total previsto', currency(cost)]]} /></>}
        </section>
        <section className="os-section"><div className="os-section-heading"><h3>Descrição da oferta</h3></div><p className="os-description">{upper(offer.description) || 'Nenhuma descrição informada.'}</p></section>
        {offerItemList(offer).map((item, index) => <OfferItemDetails key={item.id} item={item} index={index} several={several} />)}
        {offer.notes && <section className="os-section"><div className="os-section-heading"><h3>Observação</h3></div><p className="os-description">{upper(offer.notes)}</p></section>}
        <OfferFiles offer={offer} onUpload={onUpload} onChanged={onRefresh && (async () => { await onRefresh(); setAttempt((value) => value + 1) })} />
      </div>
      <div className="os-detail-secondary" ref={historyRef}>
        <section className="os-section offer-history" aria-labelledby="offer-history-title"><div className="os-section-heading"><h3 id="offer-history-title">Histórico da oferta</h3>{history && <span>Do mais recente para o mais antigo</span>}</div>
          {error ? <p className="workflow-error" role="alert">{error} <button type="button" className="offer-event-link" onClick={() => { setError(''); setAttempt((value) => value + 1) }}>Tentar novamente</button></p> : !history ? <p role="status">Carregando histórico...</p> : <>
            <ol>{history.items.map((event) => <OfferEvent key={event.id} event={event} orders={orders} onOpenFile={setFile} onSelectOrder={onSelectOrder} />)}</ol>
            {history.partial && <p className="offer-history-partial">Esta oferta é de antes do histórico existir. As edições feitas naquela época não foram guardadas: aparece só o que o sistema registrou.</p>}
          </>}
        </section>
      </div>
    </div>
    {quotesOpen && <QuoteHistoryModal offerId={offer.id} orderCode={offer.code} onClose={() => setQuotesOpen(false)} onChanged={onRefresh && (async () => { await onRefresh(); setAttempt((value) => value + 1) })} />}
    {file && <FilePreview url={file.url} file={{ name: file.name, contentType: 'application/pdf' }} onClose={() => setFile(null)} />}
  </article>
}
