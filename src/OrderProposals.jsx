import { useEffect, useId, useState } from 'react'
import { FilePlus2, Info, Mail } from 'lucide-react'
import { FilePreview, PayableModal } from './PayableModal.jsx'
import ProposalDocumentModal from './ProposalDocumentModal.jsx'
import ProposalEmailModal from './ProposalEmailModal.jsx'
import { QuoteRow, quoteModels } from './QuoteHistoryModal.jsx'
import { RecordsSummary, RecordsTable } from './RegistryWorkModal.jsx'
import { ChoiceList } from './quoteParts.jsx'
import { downloadFile, payableRequest } from './payablesApi.js'
import './quoteHistory.css'

// Propostas da OS (2026-12-22, server/orderProposals.js): below the Nota de retorno of Ver OS, the quotes of the offer, a new
// proposal at any time ("do zero" or with the one of now as the model, keeping its number or taking a new one), the "i" with
// who did what with the proposal and the e-mail of the proposal, as in Fazer proposta.
const when = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })
const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const quoteText = (current) => current ? `${quoteModels[current.model] || 'Proposta'}${current.number ? ` nº ${current.number}` : ''}` : ''

// How the new proposal starts and which number it has.
function NewProposalModal({ view, onConfirm, onClose }) {
  const baseName = useId(), numberName = useId()
  const usable = Boolean(view.current?.usable), numbered = Boolean(view.current?.number) && view.current.model !== 'etiqueta'
  const [base, setBase] = useState(usable ? null : 'fresh'), [number, setNumber] = useState(numbered ? null : 'new')
  const ready = base && number
  return <PayableModal title="Gerar nova proposta" className="quote-choose-modal order-new-proposal" onClose={onClose} footer={<>
    <button className="admin-tool-button" type="button" onClick={onClose}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" disabled={!ready} title={ready ? undefined : 'Escolha como a nova proposta começa'} onClick={() => onConfirm({ base, number })}>Continuar</button>
  </>}>
    <p>{view.current ? <>A proposta de hoje é a <strong>{quoteText(view.current)}</strong>, de {currency(view.current.total)}. </> : 'Esta OS ainda não tem proposta gerada. '}A nova passa a valer para {view.orders > 1 ? `as ${view.orders} OS desta oferta` : 'esta OS'}; a anterior fica guardada na lista, com o PDF.</p>
    <ChoiceList legend="Como a nova proposta começa?" name={baseName} value={base} onChange={setBase} options={[
      { value: 'fresh', label: 'Do zero', detail: view.kind === 'label' ? 'Com as horas cobradas e o material da OS.' : 'Com os dados da OS e o preço calculado de novo com os materiais e as horas de hoje, com o % de lucro bruto aceito.' },
      ...(usable ? [{ value: 'current', label: 'Usar a proposta atual como modelo', detail: 'Uma cópia da proposta atual, com a data de hoje, para alterar o que for preciso.' }] : []),
    ]} />
    {numbered && <ChoiceList legend="Qual número a nova proposta vai ter?" name={numberName} value={number} onChange={setNumber} options={[
      { value: 'keep', label: `Manter o nº ${view.current.number}`, detail: 'O cliente continua com a mesma referência. As duas cotações ficam guardadas, cada uma com o seu PDF.' },
      { value: 'new', label: 'Criar um número novo', detail: 'O próximo da sequência.' },
    ]} />}
    <p className="payable-hint">O Valor da OS passa a ser o da nova proposta. Notas fiscais e contas a receber já lançadas não mudam.</p>
  </PayableModal>
}

// The "i": who did what with the proposal of the OS, and when.
function ProposalHistoryModal({ code, onClose }) {
  const [items, setItems] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    let active = true
    payableRequest(`/orders/${encodeURIComponent(code)}/proposal-history`).then((result) => { if (active) setItems(result.items.map((item, index) => ({ ...item, key: `${item.at}-${index}` }))) }).catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [code])
  const columns = [
    { key: 'at', label: 'Data e hora', value: (row) => Date.parse(row.at), numeric: true, cell: (row) => when(row.at) },
    { key: 'byName', label: 'Quem', value: (row) => row.byName || 'Sistema' },
    { key: 'action', label: 'O que fez', wide: true, value: (row) => row.action, cell: (row) => <span className="order-proposal-action"><strong>{row.action}</strong>{row.lines.filter(Boolean).map((line, index) => <small key={index}>{line}</small>)}</span> },
  ]
  return <PayableModal title={`Histórico das propostas · ${code}`} wide className="order-proposal-history" onClose={onClose} footer={<button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onClose}>Fechar</button>}>
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!items ? !error && <p role="status">Carregando o histórico...</p> : <>
      <RecordsSummary>{items.length} {items.length === 1 ? 'registro' : 'registros'}</RecordsSummary>
      <RecordsTable rows={items} columns={columns} label={`Histórico das propostas da ${code}`} empty="Nenhuma alteração registrada." />
    </>}
  </PayableModal>
}

export default function OrderProposals({ order, offer, offerOrders = [], onChanged }) {
  const [view, setView] = useState(null), [quotes, setQuotes] = useState(null), [error, setError] = useState(''), [version, setVersion] = useState(0)
  const [asking, setAsking] = useState(false), [making, setMaking] = useState(null), [historyOpen, setHistoryOpen] = useState(false), [emailOpen, setEmailOpen] = useState(false), [pdf, setPdf] = useState(null), [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    Promise.all([payableRequest(`/orders/${encodeURIComponent(order.code)}/proposals`), payableRequest(`/offers/${encodeURIComponent(order.offerId)}/quotes`)])
      .then(([next, list]) => { if (active) { setView(next); setQuotes(list.items); setError('') } })
      .catch((caught) => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [order.code, order.offerId, version, order.proposal?.generatedAt])
  const pending = Boolean(view?.pending)
  const orders = Math.max(1, offerOrders.length)
  async function saved() {
    setMaking(null)
    setNotice('Nova proposta gerada. O Valor da OS foi atualizado e a proposta anterior ficou na lista.')
    await onChanged?.()
    setVersion((value) => value + 1)
    downloadFile(`/api/offers/${encodeURIComponent(order.offerId)}/proposal.pdf`, `proposta-${order.code}.pdf`).catch((caught) => setError(caught.message))
  }
  async function sent({ email }) {
    setEmailOpen(false)
    setNotice(`E-mail enviado para ${[...email.to, ...email.cc].join(', ')}.`)
    await onChanged?.()
    setVersion((value) => value + 1)
  }
  const label = view?.kind === 'label'
  // The new one opens in the model of the proposal of now; "Trocar modelo" goes to the others the OS accepts.
  const firstModel = view?.current && view.models.includes(view.current.model) ? view.current.model : label ? 'etiqueta' : view?.models.length === 1 ? view.models[0] : null
  return <section className="os-section os-proposals"><div className="os-section-heading"><h3>Propostas</h3><span>{quotes ? `${quotes.length} ${quotes.length === 1 ? 'cotação' : 'cotações'}` : ''}</span>
    <button className="quote-history-button" type="button" title="Histórico das propostas: quem fez, quando e o que fez" aria-label="Ver o histórico das propostas" aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}><Info size={15} aria-hidden="true" /></button>
    <button type="button" className="os-purchase-add" aria-haspopup="dialog" disabled={!view || pending || !offer} title={pending ? 'O orçamento da etiqueta é gerado em Serviços em andamento, depois que todas as peças são concluídas.' : undefined} onClick={() => { setNotice(''); setError(''); setAsking(true) }}><FilePlus2 size={14} aria-hidden="true" />Gerar nova proposta</button></div>
    <p className="os-purchase-hint">{pending ? 'O orçamento da etiqueta é gerado em Serviços em andamento, depois que todas as peças são concluídas.' : 'A proposta que vale para a OS e as anteriores, com o PDF de cada uma. Uma nova proposta muda o Valor da OS; notas fiscais e contas a receber já lançadas não mudam.'}</p>
    {notice && <p className="quote-history-notice" role="status">{notice}</p>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {!quotes ? !error && <p className="os-empty">Carregando propostas...</p> : quotes.length ? <div className="order-proposal-list">{quotes.map((quote) => <div key={quote.id} className={`order-proposal-entry${quote.current ? ' order-proposal-entry--current' : ''}`}>{quote.current && <span className="order-proposal-badge">Vale para a OS</span>}<QuoteRow quote={quote} onOpen={setPdf} /></div>)}</div> : <p className="os-empty">Nenhuma proposta gerada.</p>}
    {view?.current && offer && <div className="order-proposal-actions"><button type="button" className="os-button" aria-haspopup="dialog" onClick={() => { setNotice(''); setEmailOpen(true) }}><Mail size={15} aria-hidden="true" />Enviar por e-mail</button></div>}
    {asking && view && <NewProposalModal view={{ ...view, orders }} onClose={() => setAsking(false)} onConfirm={(choice) => { setAsking(false); setMaking(choice) }} />}
    {making && offer && (label
      ? <ProposalDocumentModal offer={offer} orderCode={order.code} fromOrder={{ code: order.code, ...making }} models={view.models} initialModel={firstModel} onClose={() => setMaking(null)} onSaved={saved} />
      : <ProposalDocumentModal offer={offer} fromOrder={{ code: order.code, ...making }} models={view.models} initialModel={firstModel} onClose={() => setMaking(null)} onSaved={saved} />)}
    {historyOpen && <ProposalHistoryModal code={order.code} onClose={() => setHistoryOpen(false)} />}
    {emailOpen && offer && <ProposalEmailModal offer={offer} onClose={() => setEmailOpen(false)} onSent={sent} />}
    {pdf && <FilePreview url={pdf.file.url} file={{ name: pdf.file.name, contentType: 'application/pdf' }} onClose={() => setPdf(null)} />}
  </section>
}
