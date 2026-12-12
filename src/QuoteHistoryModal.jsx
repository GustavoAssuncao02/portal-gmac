import { useEffect, useState } from 'react'
import { ChevronRight, Info } from 'lucide-react'
import { FilePreview, PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import './payables.css'
import './quoteHistory.css'

// Histórico das cotações (2026-12-11, server/quoteHistory.js): the "i" beside the Nº da cotação opens every quote of the
// offer, the current one and the ones before it; a click on a quote shows its PDF.
export const quoteModels = { 'model-a': 'Modelo A', 'model-b': 'Modelo B', nestle: 'Nestlé FS-3055', etiqueta: 'Etiqueta' }
const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const by = (name) => name ? ` por ${name}` : ''

export function QuoteHistoryButton({ onClick }) {
  return <button className="quote-history-button" type="button" title="Ver as cotações anteriores" aria-label="Ver as cotações anteriores" aria-haspopup="dialog" onClick={onClick}><Info size={15} aria-hidden="true" /></button>
}

function QuoteRow({ quote, onOpen }) {
  const details = <>
    <span className="quote-row-main"><strong>{quote.number ? `Nº ${quote.number}` : 'Sem número'}</strong>{quote.model && <span>{quoteModels[quote.model]}</span>}</span>
    <span className="quote-row-dates">
      {quote.generatedAt && <small>Gerada em {when(quote.generatedAt)}{by(quote.generatedByName)}</small>}
      {quote.sentAt && <small>Enviada por e-mail em {when(quote.sentAt)}{by(quote.sentByName)}</small>}
      {quote.replacedAt && <small>Deixou de valer em {when(quote.replacedAt)}{by(quote.replacedByName)}</small>}
    </span>
    {quote.total != null && <b className="quote-row-total">{currency(quote.total)}</b>}
  </>
  if (!quote.file) return <div className="quote-row quote-row--nofile">{details}<span className="quote-row-open">PDF não guardado</span></div>
  return <button type="button" className="quote-row" aria-haspopup="dialog" aria-label={`Ver o PDF da cotação ${quote.number}`} onClick={() => onOpen(quote)}>{details}<span className="quote-row-open">Ver PDF<ChevronRight size={16} aria-hidden="true" /></span></button>
}

export default function QuoteHistoryModal({ offerId, orderCode, onClose }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [open, setOpen] = useState(null)
  useEffect(() => {
    let active = true
    payableRequest(`/offers/${encodeURIComponent(offerId)}/quotes`).then((result) => { if (active) setData(result) }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [offerId])
  const current = data?.items.find((quote) => quote.current), previous = data?.items.filter((quote) => !quote.current) || []
  return <><PayableModal title={`Cotações · ${orderCode}`} wide className="quote-history" onClose={onClose} footer={<button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button>}>
    {error ? <p className="admin-tool-error" role="alert">{error}</p> : !data ? <p role="status">Carregando cotações...</p> : <>
      {current && <section><h3>Cotação atual</h3><QuoteRow quote={current} onOpen={setOpen} /></section>}
      <section><h3>Cotações anteriores</h3>
        {previous.length ? previous.map((quote) => <QuoteRow key={quote.id} quote={quote} onOpen={setOpen} />) : <p className="quote-history-empty">Nenhuma cotação anterior.</p>}
        {data.olderMissing && <p className="payable-hint">Antes de 12/12/2026 as cotações trocadas não ficavam guardadas: dessas, só aparecem as recuperadas dos backups e as enviadas por e-mail pelo portal.</p>}
      </section>
    </>}
  </PayableModal>
  {open && <FilePreview url={open.file.url} file={{ name: open.file.name, contentType: 'application/pdf' }} onClose={() => setOpen(null)} />}</>
}
