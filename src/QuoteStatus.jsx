import { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, FilePlus2, FileText, MailCheck } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import QuoteHistoryModal from './QuoteHistoryModal.jsx'
import { payableRequest } from './payablesApi.js'
import { ChoiceList, QuoteDifferences, by, labelsOf, moment, money, quoteName, shortDay } from './quoteParts.jsx'
import { upper } from './displayCase.js'
import { offerLocked } from '../server/offerItems.js'
import { changesPrice, mainDifferences, shownDifferences } from '../server/quoteData.js'
import { currentQuote, lastQuote } from '../server/quoteStatus.js'
import './quoteStatus.css'

// The quote of an offer, always in sight (2026-12-12, OF-2026-0117: a quote already sent was erased by a correction in the
// descrição and the screens said nothing): which one is valid, who made it, if it was sent and when. Without a valid one, the
// last that was, and how it stopped being valid. Every quote opens from here, with its PDF, and any may be the main one again.
// Where the system is different from the valid one, a yellow note lists it, with the two ways to put them together: the system
// takes the data of the quote, or another quote is made with the data of the system.
const named = (quote) => quote.number ? `Cotação nº ${quote.number}` : 'Proposta'
// What the main quote has of different from the system. The list of the offers already brings it (server/quoteHistory.js); a
// quote from before 1.0.47 is compared here.
export const quoteChangesOf = (offer) => offer?.proposal ? offer.proposal.differences ?? shownDifferences(offer, mainDifferences(offer)) : []

// `onChanged(offer)`: another quote was chosen or the system took the data of the quote; `onAgain(number)`: another quote will
// be made with the data of the system, with the number "keep" or "new". `again`: it is already being made, nothing to ask.
export function QuoteStatusNote({ offer, onChanged = null, onAgain = null, again = null }) {
  const [open, setOpen] = useState(false), [asking, setAsking] = useState('')
  const quote = currentQuote(offer), last = quote ? null : lastQuote(offer)
  if (!quote && !last) return null
  const Mark = last ? CircleAlert : quote.sentAt ? MailCheck : FileText
  const changes = quote && !again ? quoteChangesOf(offer) : [], inOrder = changes.filter((row) => row.inOrder)
  const canTake = onChanged && offer.status !== 'rejected' && inOrder.length < changes.length, canMake = onAgain && offer.status !== 'rejected' && !offerLocked(offer)
  return <><div className={`quote-status${last ? ' quote-status--lost' : quote.sentAt ? ' quote-status--sent' : ''}`} role="status">
    <Mark size={18} aria-hidden="true" />
    {quote ? <p><strong>{named(quote)}</strong>{quote.total > 0 && ` · ${money(quote.total)}`}{quote.generatedAt && <> · gerada em {moment(quote.generatedAt)}{by(quote.generatedByName)}</>} · {quote.sentAt ? <><strong>enviada em {moment(quote.sentAt)}</strong>{by(quote.sentByName)}</> : 'ainda não enviada por e-mail pelo portal'}{quote.chosenAt && <> · voltou a valer em {moment(quote.chosenAt)}{by(quote.chosenByName)}</>}</p>
      : <p><strong>{named(last)} não vale mais</strong>{last.replacedAt && <> desde {moment(last.replacedAt)}{last.replacedByName && <> ({upper(last.replacedByName)} mudou a oferta)</>}</>}. {last.sentAt ? <>Ela foi enviada em {moment(last.sentAt)}{by(last.sentByName)}.</> : 'Ela não foi enviada por e-mail pelo portal.'}{offer.status === 'review' && `${offer.quoteHistory?.length && onChanged ? ' Gere outra ou escolha uma em “Ver cotações”' : ' Gere outra'} para aceitar a oferta.`}</p>}
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>Ver cotações</button>
  </div>
  {changes.length > 0 && <div className="quote-system-only" role="note"><p><strong>O sistema está diferente desta cotação.</strong> {quote.chosenAt ? 'Ela vale assim mesmo, com o valor e o PDF que tem.' : 'A correção foi feita só no portal; o PDF da cotação continua como estava.'}</p><QuoteDifferences changes={changes} />
    {(canTake || canMake) && <div className="quote-system-actions">{canTake && <button type="button" aria-haspopup="dialog" onClick={() => setAsking('take')}>Usar os dados da cotação no sistema</button>}{canMake && <button type="button" aria-haspopup="dialog" onClick={() => setAsking('again')}>Gerar nova cotação com os dados do sistema</button>}</div>}
  </div>}
  {asking === 'take' && <TakeDataConfirm offer={offer} quote={quote} changes={changes.filter((row) => !row.inOrder)} onClose={() => setAsking('')} onTaken={async (item) => { await onChanged(item); setAsking('') }} />}
  {asking === 'again' && <QuoteNumberModal quote={quote} changes={changes} onClose={() => setAsking('')} onConfirm={(number) => { setAsking(''); onAgain(number) }} />}
  {open && <QuoteHistoryModal offerId={offer.id} orderCode={offer.code} onClose={() => setOpen(false)} onChanged={onChanged} />}</>
}

// "Usar os dados da cotação no sistema": the quote stays as it is, the system is corrected by it.
function TakeDataConfirm({ offer, quote, changes, onTaken, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function take() {
    setBusy(true); setError('')
    try { await onTaken((await payableRequest(`/offers/${encodeURIComponent(offer.id)}/quote-data`, 'POST', { quote: quote.key })).item) } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title={`Usar os dados da cotação ${quoteName(quote)} no sistema?`} className="quote-choose-modal" busy={busy} onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy} onClick={take}>{busy ? 'Mudando...' : 'Sim, usar os dados da cotação'}</button>
  </>}>
    <p>O sistema passa a ter o que está em “Na cotação”:</p>
    <QuoteDifferences changes={changes} />
    <p>A cotação continua a mesma, com o mesmo número, valor e PDF.{changesPrice(changes) && !offerLocked(offer) && ' O custo e o lucro da oferta são calculados novamente.'}{offerLocked(offer) && ' A OS recebe a mesma correção.'}</p>
    <p className="payable-hint">O histórico da oferta mostra quem mudou e o que estava antes.</p>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// "Gerar nova cotação com os dados do sistema": with the number of the quote before it, the client's reference, or a new one.
export function QuoteNumberModal({ quote, changes = [], onConfirm, onClose }) {
  const name = useId(), [number, setNumber] = useState(null)
  return <PayableModal title="Gerar nova cotação com os dados do sistema" className="quote-choose-modal" onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={!number} title={number ? undefined : 'Escolha o número da nova cotação'} onClick={() => onConfirm(number)}>Continuar</button>
  </>}>
    <p>Esta oferta já tem a cotação <strong>{quoteName(quote)}</strong>{quote.generatedAt && `, gerada em ${moment(quote.generatedAt)}${by(quote.generatedByName)}`}{quote.sentAt ? <> e <strong>enviada em {moment(quote.sentAt)}</strong>{by(quote.sentByName)}</> : ''}.{changes.length > 0 && ` A nova sai com os dados do sistema: ${labelsOf(changes)}.`}</p>
    <ChoiceList legend="Qual número a nova cotação vai ter?" name={name} value={number} onChange={setNumber} options={[
      { value: 'keep', label: `Manter o ${quoteName(quote)}`, detail: 'O cliente continua com a mesma referência. Ficam guardadas duas cotações com este número, cada uma com o seu PDF.' },
      { value: 'new', label: 'Criar um número novo', detail: 'O próximo da sequência.' },
    ]} />
    <p className="payable-hint">A cotação de hoje vale até a nova ser gerada. Depois fica em “Ver cotações”, com o número e o PDF dela.</p>
  </PayableModal>
}

// In Fazer proposta, while the new quote is not made yet.
export function QuoteAgainNote({ offer, number, onStop }) {
  const quote = currentQuote(offer)
  return <div className="quote-status quote-status--again" role="status">
    <FilePlus2 size={18} aria-hidden="true" />
    <p><strong>Nova cotação com os dados do sistema, {number === 'keep' && quote?.number ? `com o mesmo nº ${quote.number}` : 'com número novo'}.</strong> Confira a opção e o valor e clique em “Gerar proposta em PDF”.</p>
    <button type="button" onClick={onStop}>Desistir</button>
  </div>
}

// The line of the offers list for an offer whose quote is no longer valid: what the client already has is not forgotten.
export function LostQuoteLine({ offer }) {
  const last = lastQuote(offer)
  if (!last) return null
  const title = `${named(last)}${last.sentAt ? `, enviada em ${moment(last.sentAt)}${by(last.sentByName)}` : `, gerada em ${moment(last.generatedAt)}${by(last.generatedByName)}`}${last.replacedAt ? ` · deixou de valer em ${moment(last.replacedAt)}${by(last.replacedByName)}` : ' · não vale mais'}`
  return <span className="offer-sent-since offer-sent-since--lost" title={title}><CircleAlert size={12} aria-hidden="true" />{last.sentAt ? `Enviada em ${shortDay(last.sentAt)}` : `Gerada em ${shortDay(last.generatedAt)}`}, não vale mais</span>
}

// Before a change that touches the quote: which one it is, if the client already has it and what happens. A correction that
// does not make the price may stay only in the system (2026-12-14); any other needs another quote.
export function QuoteDiscardConfirm({ quote, systemOnly, onCancel, onKeep, onConfirm }) {
  // Enter changes nothing: the focus goes to Cancelar once the window is open.
  const cancel = useRef(null)
  useEffect(() => { cancel.current?.focus() }, [])
  const changes = systemOnly?.changes, name = quote.number ? `a cotação nº ${quote.number}` : 'esta cotação'
  return <PayableModal title={quote.sentAt ? 'Esta oferta já tem uma cotação enviada' : 'Esta oferta já tem uma cotação gerada'} className="quote-discard-modal" onClose={onCancel} footer={<>
    <button className={`admin-tool-button${changes ? '' : ' admin-tool-button--primary'}`} type="button" ref={cancel} onClick={onCancel}>Cancelar</button>
    <button className="admin-tool-button" type="button" onClick={onConfirm}>Mudar e gerar outra cotação</button>
    {changes && <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onKeep}>Mudar só no sistema</button>}
  </>}>
    <dl className="quote-discard-facts">
      <div><dt>Cotação</dt><dd>{quote.number ? `Nº ${quote.number}` : 'Sem número'}{quote.total ? ` · ${money(quote.total)}` : ''}</dd></div>
      {quote.generatedAt && <div><dt>Gerada</dt><dd>{moment(quote.generatedAt)}{by(quote.generatedByName)}</dd></div>}
      <div><dt>Enviada</dt><dd>{quote.sentAt ? <>{moment(quote.sentAt)}{by(quote.sentByName)}{quote.sentTo?.length > 0 && <small>para {quote.sentTo.join(', ')}</small>}</> : 'Ainda não enviada por e-mail pelo portal'}</dd></div>
    </dl>
    {changes ? <>
      <p>O sistema vai ficar diferente da cotação:</p>
      <QuoteDifferences changes={changes} />
      <p><strong>Mudar só no sistema:</strong> {name} continua valendo, com o mesmo número, valor e PDF.</p>
      <p><strong>Mudar e gerar outra cotação:</strong> {name} <strong>deixa de valer</strong> e será preciso gerar outra para aceitar a oferta.</p>
    </> : <p>O que você mudou faz parte desta cotação. Se continuar, <strong>ela deixa de valer</strong> e será preciso gerar outra para aceitar a oferta.</p>}
    {systemOnly?.blocked && <p>{systemOnly.blocked}</p>}
    <p className="payable-hint">{changes ? 'Nos dois casos, o' : 'A cotação atual não é apagada: fica guardada em “Ver cotações”, com o PDF, e o'} histórico da oferta mostra quem mudou.</p>
  </PayableModal>
}

// `[guarded, dialog]`: guarded(send) runs `send(choice)`; refused because of the quote (server/quoteHistory.js), it shows the
// window and sends again with what was chosen for that quote. Canceled: an error with `quoteKept`, nothing was saved.
export function useQuoteDiscard() {
  const [asking, setAsking] = useState(null)
  async function guarded(send) {
    let choice = null
    for (;;) {
      try { return await send(choice) } catch (error) {
        const quote = error.data?.code === 'QUOTE_DISCARD' ? error.data.quote : null
        if (!quote) throw error
        const chosen = await new Promise((resolve) => setAsking({ quote, systemOnly: error.data.systemOnly, resolve }))
        setAsking(null)
        if (!chosen) throw Object.assign(new Error(`Nada foi mudado: a ${quote.number ? `cotação nº ${quote.number}` : 'proposta'} continua valendo.`), { quoteKept: true })
        choice = { [chosen]: quote.key }
      }
    }
  }
  return [guarded, asking && <QuoteDiscardConfirm quote={asking.quote} systemOnly={asking.systemOnly} onCancel={() => asking.resolve(null)} onKeep={() => asking.resolve('keepQuote')} onConfirm={() => asking.resolve('discardQuote')} />]
}
// The address of a request with what was chosen for the quote (discardQuote or keepQuote), if anything was.
export const withQuoteChoice = (url, choice) => choice ? `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(choice)}` : url
