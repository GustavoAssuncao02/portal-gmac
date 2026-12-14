import { useId, useState } from 'react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'
import { DataChoice, QuoteDifferences, by, joined, labelsOf, moment, money, quoteName } from './quoteParts.jsx'

// "Usar esta cotação" (2026-12-14, server/quoteChoice.js): an old quote becomes the main one again. Before it, the window shows
// which one is valid today and which one will be, what the system has of different from it and what happens to the OS.
function Fact({ label, quote }) {
  return <div><dt>{label}</dt><dd>{quote ? <>{quote.number ? `Nº ${quote.number}` : 'Sem número'}{quote.total != null && ` · ${money(quote.total)}`}<small>{quote.generatedAt && `Gerada em ${moment(quote.generatedAt)}${by(quote.generatedByName)}`}{quote.sentAt && `${quote.generatedAt ? ' · ' : ''}enviada em ${moment(quote.sentAt)}${by(quote.sentByName)}`}</small></> : 'Nenhuma cotação válida'}</dd></div>
}

export default function ChooseQuoteModal({ offerId, quote, current, orders = [], onChosen, onClose }) {
  const name = useId(), [takeData, setTakeData] = useState(null), [differences, setDifferences] = useState(quote.differences || []), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const asked = differences.some((row) => !row.inOrder), inOrder = differences.filter((row) => row.inOrder)
  const billed = orders.filter((order) => order.invoices || order.receivables), several = orders.length > 1
  async function choose() {
    setBusy(true); setError('')
    try {
      const { item } = await payableRequest(`/offers/${encodeURIComponent(offerId)}/quotes/${encodeURIComponent(quote.id)}/main`, 'POST', asked ? { takeData } : {})
      await onChosen(item)
    } catch (caught) {
      // Somebody changed the offer with this window open: what is different now is shown, and asked again.
      if (caught.data?.code === 'QUOTE_DATA') { setDifferences(caught.data.differences || []); setTakeData(null) }
      setError(caught.message); setBusy(false)
    }
  }
  return <PayableModal title={`Usar a cotação ${quoteName(quote)}?`} className="quote-choose-modal" busy={busy} onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={busy || (asked && takeData === null)} title={asked && takeData === null ? 'Escolha com quais dados o sistema fica' : undefined} onClick={choose}>{busy ? 'Trocando...' : 'Usar esta cotação'}</button>
  </>}>
    <dl className="quote-discard-facts"><Fact label="Vale hoje" quote={current} /><Fact label="Vai valer" quote={quote} /></dl>
    {differences.length > 0 && <><p>O sistema está diferente desta cotação:</p><QuoteDifferences changes={differences} /></>}
    {asked && <DataChoice name={name} value={takeData} onChange={setTakeData} disabled={busy} />}
    {!quote.dataKept && !orders.length && <p className="payable-hint">Desta cotação só ficaram guardados os dados que saem no PDF: os materiais e as horas continuam os do sistema.</p>}
    {orders.length > 0 && <ul className="quote-choose-order">
      <li>{several ? <>As OS {joined(orders.map((order) => order.code))} passam a ter o número desta cotação, cada uma com a sua parte do valor.</> : <>A {orders[0].code} passa a ter o número e o valor desta cotação.</>}</li>
      {inOrder.length > 0 && <li>{labelsOf(inOrder).replace(/^./, (letter) => letter.toUpperCase())}: {several ? 'nas OS' : 'na OS'} não muda nada por aqui. Se precisar, use Editar OS.</li>}
      {billed.length > 0 && <li className="quote-choose-billed">{joined(billed.map((order) => order.code))} já tem {billed.some((order) => order.invoices) ? billed.some((order) => order.receivables) ? 'nota fiscal e conta a receber' : 'nota fiscal' : 'conta a receber'}, que <strong>não mudam</strong> com a troca. Confira o valor em Contas a Receber.</li>}
    </ul>}
    {current && <p className="payable-hint">A cotação {quoteName(current)} não é apagada: fica em “Ver cotações”, com o PDF, e pode voltar a valer. O histórico mostra quem trocou.</p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}
