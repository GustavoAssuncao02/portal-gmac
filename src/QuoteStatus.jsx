import { useEffect, useRef, useState } from 'react'
import { CircleAlert, FileText, MailCheck } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import QuoteHistoryModal from './QuoteHistoryModal.jsx'
import { upper } from './displayCase.js'
import { currentQuote, lastQuote } from '../server/quoteStatus.js'
import './quoteStatus.css'

// The quote of an offer, always in sight (2026-12-12, OF-2026-0117: a quote already sent was erased by a correction in the
// descrição and the screens said nothing): which one is valid, who made it, if it was sent and when. Without a valid one, the
// last that was, and how it stopped being valid. Every quote opens from here, with its PDF.
const zone = { timeZone: 'America/Bahia' }
const moment = (at) => `${new Date(at).toLocaleDateString('pt-BR', zone)} às ${new Date(at).toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit' })}`
const shortDay = (at) => new Date(at).toLocaleDateString('pt-BR', { ...zone, day: '2-digit', month: '2-digit' })
const by = (name) => name ? ` por ${upper(name)}` : ''
const named = (quote) => quote.number ? `Cotação nº ${quote.number}` : 'Proposta'

export function QuoteStatusNote({ offer }) {
  const [open, setOpen] = useState(false)
  const quote = currentQuote(offer), last = quote ? null : lastQuote(offer)
  if (!quote && !last) return null
  const Mark = last ? CircleAlert : quote.sentAt ? MailCheck : FileText
  return <><div className={`quote-status${last ? ' quote-status--lost' : quote.sentAt ? ' quote-status--sent' : ''}`} role="status">
    <Mark size={18} aria-hidden="true" />
    {quote ? <p><strong>{named(quote)}</strong>{quote.generatedAt && <> · gerada em {moment(quote.generatedAt)}{by(quote.generatedByName)}</>} · {quote.sentAt ? <><strong>enviada em {moment(quote.sentAt)}</strong>{by(quote.sentByName)}</> : 'ainda não enviada por e-mail pelo portal'}</p>
      : <p><strong>{named(last)} não vale mais</strong>{last.replacedAt && <> desde {moment(last.replacedAt)}{last.replacedByName && <> ({upper(last.replacedByName)} mudou a oferta)</>}</>}. {last.sentAt ? <>Ela foi enviada em {moment(last.sentAt)}{by(last.sentByName)}.</> : 'Ela não foi enviada por e-mail pelo portal.'}{offer.status === 'review' && ' Gere outra para aceitar a oferta.'}</p>}
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>Ver cotações</button>
  </div>
  {open && <QuoteHistoryModal offerId={offer.id} orderCode={offer.code} onClose={() => setOpen(false)} />}</>
}

// The line of the offers list for an offer whose quote is no longer valid: what the client already has is not forgotten.
export function LostQuoteLine({ offer }) {
  const last = lastQuote(offer)
  if (!last) return null
  const title = `${named(last)}${last.sentAt ? `, enviada em ${moment(last.sentAt)}${by(last.sentByName)}` : `, gerada em ${moment(last.generatedAt)}${by(last.generatedByName)}`}${last.replacedAt ? ` · deixou de valer em ${moment(last.replacedAt)}${by(last.replacedByName)}` : ' · não vale mais'}`
  return <span className="offer-sent-since offer-sent-since--lost" title={title}><CircleAlert size={12} aria-hidden="true" />{last.sentAt ? `Enviada em ${shortDay(last.sentAt)}` : `Gerada em ${shortDay(last.generatedAt)}`}, não vale mais</span>
}

// Before a change that makes the quote no longer valid: which one it is, if the client already has it and what happens.
export function QuoteDiscardConfirm({ quote, onCancel, onConfirm }) {
  // Enter keeps the quote: the focus goes there once the window is open.
  const keep = useRef(null)
  useEffect(() => { keep.current?.focus() }, [])
  return <PayableModal title={quote.sentAt ? 'Esta oferta já tem uma cotação enviada' : 'Esta oferta já tem uma cotação gerada'} className="quote-discard-modal" onClose={onCancel} footer={<>
    <button className="admin-tool-button" type="button" onClick={onConfirm}>Mudar mesmo assim</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" ref={keep} onClick={onCancel}>Manter a cotação</button>
  </>}>
    <dl className="quote-discard-facts">
      <div><dt>Cotação</dt><dd>{quote.number ? `Nº ${quote.number}` : 'Sem número'}{quote.total ? ` · ${Number(quote.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''}</dd></div>
      {quote.generatedAt && <div><dt>Gerada</dt><dd>{moment(quote.generatedAt)}{by(quote.generatedByName)}</dd></div>}
      <div><dt>Enviada</dt><dd>{quote.sentAt ? <>{moment(quote.sentAt)}{by(quote.sentByName)}{quote.sentTo?.length > 0 && <small>para {quote.sentTo.join(', ')}</small>}</> : 'Ainda não enviada por e-mail pelo portal'}</dd></div>
    </dl>
    <p>O que você mudou faz parte desta cotação. Se continuar, <strong>ela deixa de valer</strong> e será preciso gerar outra para aceitar a oferta.</p>
    <p className="payable-hint">A cotação atual não é apagada: fica guardada em “Ver cotações”, com o PDF, e o histórico da oferta mostra quem mudou.</p>
  </PayableModal>
}

// `[guarded, dialog]`: guarded(send) runs `send(key)`; refused because of the quote (server/quoteHistory.js), it shows the
// window and, confirmed, sends again with the key of that quote. Kept: an error with `quoteKept`, nothing was saved.
export function useQuoteDiscard() {
  const [asking, setAsking] = useState(null)
  async function guarded(send) {
    let key = null
    for (;;) {
      try { return await send(key) } catch (error) {
        const quote = error.data?.code === 'QUOTE_DISCARD' ? error.data.quote : null
        if (!quote) throw error
        const confirmed = await new Promise((resolve) => setAsking({ quote, resolve }))
        setAsking(null)
        if (!confirmed) throw Object.assign(new Error(`Nada foi mudado: a ${quote.number ? `cotação nº ${quote.number}` : 'proposta'} continua valendo.`), { quoteKept: true })
        key = quote.key
      }
    }
  }
  return [guarded, asking && <QuoteDiscardConfirm quote={asking.quote} onCancel={() => asking.resolve(false)} onConfirm={() => asking.resolve(true)} />]
}
// The address of a request with the confirmation, if there is one.
export const withQuoteKey = (url, key) => key ? `${url}${url.includes('?') ? '&' : '?'}discardQuote=${encodeURIComponent(key)}` : url
