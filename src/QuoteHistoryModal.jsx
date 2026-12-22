import { useEffect, useState } from 'react'
import { ChevronRight, CircleCheck, Info } from 'lucide-react'
import { FilePreview, PayableModal } from './PayableModal.jsx'
import ChooseQuoteModal from './ChooseQuoteModal.jsx'
import { labelsOf, quoteName } from './quoteParts.jsx'
import { payableRequest } from './payablesApi.js'
import './payables.css'
import './quoteHistory.css'

// Histórico das cotações (2026-12-11, server/quoteHistory.js): the "i" beside the Nº da cotação opens every quote of the
// offer, the main one and the others; a click on a quote shows its PDF. Any of the others may be the main one again
// (2026-12-14), where the screen says what to do after it (`onChanged(offer)`).
export const quoteModels = { 'model-a': 'Modelo A', 'model-b': 'Modelo B', nestle: 'Nestlé FS-3055', etiqueta: 'Etiqueta' }
const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const by = (name) => name ? ` por ${name}` : ''

export function QuoteHistoryButton({ onClick }) {
  return <button className="quote-history-button" type="button" title="Ver as cotações anteriores" aria-label="Ver as cotações anteriores" aria-haspopup="dialog" onClick={onClick}><Info size={15} aria-hidden="true" /></button>
}

export function QuoteRow({ quote, onOpen }) {
  const details = <>
    <span className="quote-row-main"><strong>{quote.number ? `Nº ${quote.number}` : 'Sem número'}</strong>{quote.model && <span>{quoteModels[quote.model]}</span>}</span>
    <span className="quote-row-dates">
      {quote.generatedAt && <small>Gerada em {when(quote.generatedAt)}{by(quote.generatedByName)}</small>}
      {quote.sentAt && <small>Enviada por e-mail em {when(quote.sentAt)}{by(quote.sentByName)}</small>}
      {quote.chosenAt && <small>Voltou a valer em {when(quote.chosenAt)}{by(quote.chosenByName)}</small>}
      {quote.replacedAt && <small>Deixou de valer em {when(quote.replacedAt)}{by(quote.replacedByName)}</small>}
    </span>
    {quote.total != null && <b className="quote-row-total">{currency(quote.total)}</b>}
  </>
  if (!quote.file) return <div className="quote-row quote-row--nofile">{details}<span className="quote-row-open">PDF não guardado</span></div>
  return <button type="button" className="quote-row" aria-haspopup="dialog" aria-label={`Ver o PDF da cotação ${quote.number}`} onClick={() => onOpen(quote)}>{details}<span className="quote-row-open">Ver PDF<ChevronRight size={16} aria-hidden="true" /></span></button>
}

// One of the other quotes, with the choice under it, or why it cannot be chosen.
function OtherQuote({ quote, blocked, onOpen, onChoose }) {
  const row = <QuoteRow quote={quote} onOpen={onOpen} />
  if (!onChoose || (!quote.choosable && !blocked)) return row
  return <div className="quote-entry">{row}<div className="quote-entry-choice">
    {quote.choosable ? <><span>{quote.differences.length ? `Diferente do sistema: ${labelsOf(quote.differences)}` : 'Mesmos dados do sistema'}</span><button type="button" aria-haspopup="dialog" aria-label={`Usar a cotação ${quoteName(quote)}`} onClick={() => onChoose(quote)}>Usar esta cotação</button></> : <span>{blocked}</span>}
  </div></div>
}

export default function QuoteHistoryModal({ offerId, orderCode, onClose, onChanged = null }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [open, setOpen] = useState(null), [choosing, setChoosing] = useState(null), [notice, setNotice] = useState(''), [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    payableRequest(`/offers/${encodeURIComponent(offerId)}/quotes`).then((result) => { if (active) { setData(result); setError('') } }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [offerId, version])
  const current = data?.items.find((quote) => quote.current), others = data?.items.filter((quote) => !quote.current) || []
  // The same reason for all of them (an offer refused, an etiqueta) is said once.
  const reason = onChanged && others.length > 0 && others.every((quote) => quote.blocked === others[0].blocked) ? others[0].blocked : ''
  return <><PayableModal title={`Cotações · ${orderCode}`} wide className="quote-history" onClose={onClose} footer={<button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button>}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!data ? !error && <p role="status">Carregando cotações...</p> : <>
      {notice && <p className="quote-history-notice" role="status"><CircleCheck size={16} aria-hidden="true" />{notice}</p>}
      {(current || others.length > 0) && <section><h3>Cotação principal</h3>{current ? <QuoteRow quote={current} onOpen={setOpen} /> : <p className="quote-history-empty">Nenhuma: esta oferta está sem cotação válida.</p>}</section>}
      <section><h3>Outras cotações</h3>
        {others.length ? others.map((quote) => <OtherQuote key={quote.id} quote={quote} blocked={reason ? '' : quote.blocked} onOpen={setOpen} onChoose={onChanged && ((chosen) => { setNotice(''); setChoosing(chosen) })} />) : <p className="quote-history-empty">Nenhuma cotação anterior.</p>}
        {reason && <p className="payable-hint">{reason}</p>}
        {data.olderMissing && <p className="payable-hint">Antes de 12/12/2026 as cotações trocadas não ficavam guardadas: dessas, só aparecem as recuperadas dos backups e as enviadas por e-mail pelo portal.</p>}
      </section>
    </>}
  </PayableModal>
  {choosing && <ChooseQuoteModal offerId={offerId} quote={choosing} current={current} orders={data.orders || []} onClose={() => setChoosing(null)} onChosen={async (item) => { await onChanged(item); setChoosing(null); setNotice(`Pronto: a cotação ${quoteName(choosing)} é a principal agora.`); setVersion((value) => value + 1) }} />}
  {open && <FilePreview url={open.file.url} file={{ name: open.file.name, contentType: 'application/pdf' }} onClose={() => setOpen(null)} />}</>
}
