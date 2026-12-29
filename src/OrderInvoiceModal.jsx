import { useEffect, useId, useRef, useState } from 'react'
import { CalendarClock, Check, CircleOff, FileText, TriangleAlert, Upload } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { money, dateLabel, decimal, payableRequest } from './payablesApi.js'
import { cents, todayBahia } from '../server/payableRules.js'
import { InvoiceCard, blockOf, documentLabel, invoiceDrafts } from './ReceivableInvoiceImport.jsx'
import { classificationOptions } from './ClassificationSelect.jsx'
import ClientQuickForm from './ClientQuickForm.jsx'
import './payables.css'
import './partialBilling.css'
import { upper } from './displayCase.js'
import SeparationLeftovers from './SeparationModals.jsx'
import { activeInvoices, billingDeferredText, BILLING_NOTE_MAX, finishesBilling, isPartialInvoice, partialInvoices, piecesText, proportionalCents, remainingBilling, returnsToBilling } from '../server/partialBilling.js'
import { readBody } from './responseBody.js'

// NF-e da OS (server/orderInvoices.js): "Aguardando NF-e" and Ver OS › NF-e open this window. The PDF of the invoice is read
// in the layouts Contas a Receber already reads; the user checks each note (as in "Importar notas (PDF)") and "Concluir
// OS" attaches it, generates the account receivable and concludes the OS. Administrative employees use it too.
const token = () => ({ Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}` })
const safeCents = (value) => { try { return cents(value || '0') } catch { return 0 } }
const plainDocument = (value) => String(value || '').replace(/\D/g, '')
const base = (code) => `/orders/${encodeURIComponent(code)}/invoices`
export const invoiceNotCompleted = 'A OS não está concluída, não é possível importar a NF-e.'
const accountLine = (row) => `${row.id} · ${money(row.valueCents)}${row.installments > 1 ? ` em ${row.installments} parcelas` : ''} · vence em ${dateLabel(row.dueDate)}`
// A possible duplicate (409 of the server): "substitui a nota 57?" when the account is of a note cancelled on this OS.
const duplicateAsk = (data, row, list) => data.replace ? { kind: 'replace', row, replace: data.replace, list } : { kind: 'duplicate', row, matches: data.matches || [], list }
// A note that replaces the cancelled one says so on its card until it is saved, with "desfazer".
const undoReplace = { mode: 'post', replaceId: null, replacing: null, allowDuplicate: false }
function ReplaceMark({ row, onUndo }) {
  return <em className="order-invoice-mode">No lugar da {row.replacing?.documentNumber ? `nota ${row.replacing.documentNumber}` : 'nota anterior'} ({row.replaceId}) <button type="button" className="payable-link" onClick={onUndo}>desfazer</button></em>
}
// The name of an NF-e on the OS: its kind and number or, for a PDF the portal could not read (2026-11-30), the file name.
export const invoiceTitle = (invoice) => invoice.number ? `${invoice.label} ${invoice.number}` : invoice.name || invoice.label || 'NF-e'
// An NF-e attached without an account receivable of its own and without one posted before ("Só anexar na OS"): its
// account is pending and can be generated in Ver OS › NF-e. A cancelled note asks for none.
export const receivablePending = (view) => Boolean(view) && !view.cancelledAt && !view.accounts?.length && !view.existing?.length

// `partial`: the note of "Faturar peças prontas", read while the OS is still in progress.
async function readPdf(code, file, partial = false) {
  const response = await fetch(`/api${base(code)}/read?name=${encodeURIComponent(file.name)}${partial ? '&partial=1' : ''}`, { method: 'POST', headers: { ...token(), 'Content-Type': 'application/octet-stream' }, body: file })
  const result = await readBody(response)
  if (!response.ok) throw new Error(`${file.name}: ${result.message || 'não foi possível ler o arquivo.'}`)
  return result
}

// Nota de retorno of the pieces billed in parts (the same route as Ver OS › Nota de retorno): the number read from the PDF.
const returnNotesUrl = (code) => `/api/orders/${encodeURIComponent(code)}/return-notes`
async function returnNoteRequest(url, file) {
  const response = await fetch(url, { method: 'POST', headers: { ...token(), 'Content-Type': 'application/octet-stream' }, body: file })
  const result = await readBody(response, 'POST')
  if (!response.ok) throw new Error(result.message || 'Não foi possível anexar a nota de retorno.')
  return result
}

// The questions asked before attaching: a possible duplicate, a note of another company, concluding without NF-e.
// `partial`: "Faturar peças prontas", where nothing concludes the OS.
function Question({ ask, order, busy, partial = false, onAnswer, onClose }) {
  // "A NF-e 969 substitui a nota 57?" (2026-12-11): the note matches the open account of a note cancelled on this OS, the same
  // sale. Substituir hands that account to this note (server/receivables.js replaceInvoiceAccount); nothing is created.
  if (ask.kind === 'replace') {
    const previous = ask.replace.documentNumber ? `nota ${ask.replace.documentNumber}` : 'nota anterior', note = `${ask.row.label} ${ask.row.documentNumber}`
    return <PayableModal title={`A ${note} substitui a ${previous}?`} busy={busy} onClose={onClose} footer={<>
      <button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button>
      <button type="button" className="admin-tool-button" disabled={busy} onClick={() => onAnswer('post')}>Criar outra conta</button>
      <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('replace')}>{busy ? 'Salvando...' : 'Substituir'}</button>
    </>}>
      <p>A {previous} não vale mais nesta OS, mas a conta a receber dela continua aberta:</p>
      <ul className="order-invoice-matches"><li><strong>{accountLine(ask.replace)}</strong></li></ul>
      <p>Ao substituir, a conta passa a ser da <strong>{note}</strong>, com o número, o PDF e a classificação desta nota.</p>
    </PayableModal>
  }
  if (ask.kind === 'duplicate') return <PayableModal title="Possível lançamento duplicado" busy={busy} onClose={onClose} footer={<>
    <button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button>
    {!ask.later && <button type="button" className="admin-tool-button" disabled={busy} onClick={() => onAnswer('attach')}>Só anexar na OS</button>}
    <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('post')}>Lançar mesmo assim</button>
  </>}>
    <p>A <strong>{ask.row.label} {ask.row.documentNumber}</strong> pode já estar lançada no Contas a Receber:</p>
    <ul className="order-invoice-matches">{ask.matches.map((row) => <li key={row.id}><strong>{accountLine(row)}</strong><small>{row.customerName}{row.documentNumber ? ` · documento ${row.documentNumber}` : ''}{row.orderCode ? ` · ${row.orderCode}` : ''}</small></li>)}</ul>
    <p className="payable-hint"><strong>Lançar mesmo assim</strong> cria outra conta a receber.{!ask.later && <> <strong>Só anexar na OS</strong> guarda a NF-e na OS sem criar conta.</>}</p>
  </PayableModal>
  // A PDF the portal could not read is attached without an account receivable: asked first (2026-11-30).
  if (ask.kind === 'unread') {
    const many = ask.rows.length > 1
    // In "Faturar peças prontas" the OS goes on, unless the note finishes the billing (`closes`).
    const attachOnly = order.concluded || (partial && !ask.closes)
    return <PayableModal title="Anexar sem gerar conta a receber" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('unread')}>{busy ? 'Salvando...' : attachOnly ? 'Anexar NF-e' : 'Anexar e concluir OS'}</button></>}>
      <p><strong>Nenhuma conta a receber será gerada {many ? 'para estes PDFs' : 'para este PDF'}.</strong></p>
      <p>O portal não conseguiu ler a nota {many ? 'destes arquivos' : 'deste arquivo'}:</p>
      <ul className="order-invoice-matches">{ask.rows.map((row) => <li key={row.key}><strong>{row.fileName}</strong></li>)}</ul>
      <p>{many ? 'Eles serão anexados' : 'Ele será anexado'} na {order.code}{attachOnly ? '' : ' e a OS será concluída'}{partial ? `, com as ${piecesText(ask.pieces)} desta nota` : ''}. A conta a receber pode ser gerada depois, em Ver OS › NF-e (<strong>Gerar conta a receber</strong>), ou em Contas a Receber.</p>
      <p>Tem certeza que deseja continuar?</p>
    </PayableModal>
  }
  // Another NF-e for an OS that already has an account receivable (2026-12-05): asked, note by note, before posting.
  if (ask.kind === 'again') return <PayableModal title="Esta OS já tem conta a receber" busy={busy} onClose={onClose} footer={<>
    <button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button type="button" className="admin-tool-button" disabled={busy} onClick={() => onAnswer('again-attach')}>Só anexar na OS</button>
    <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('again-post')}>Gerar conta a receber</button>
  </>}>
    <p>A {order.code} já tem {ask.posted.length === 1 ? 'a' : 'as'} {ask.posted.map((file, index) => <span key={file.id}>{index ? index === ask.posted.length - 1 ? ' e ' : ', ' : ''}<strong>{invoiceTitle(file)}</strong> ({file.accounts.map((row) => row.id).join(', ')} · {money(file.accounts.reduce((sum, row) => sum + (Number(row.valueCents) || 0), 0))})</span>)}.</p>
    <p>Deseja gerar outra conta a receber para a <strong>{ask.row.label} {ask.row.documentNumber}</strong> ({money(safeCents(ask.row.value))})?</p>
    <p className="payable-hint"><strong>Só anexar na OS</strong> guarda a NF-e na OS sem criar conta; ela pode ser gerada depois, em Ver OS › NF-e.</p>
  </PayableModal>
  if (ask.kind === 'client') return <PayableModal title="NF-e de outra empresa" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('confirm')}>Continuar</button></>}>
    <p>A <strong>{ask.row.label} {ask.row.documentNumber}</strong> é de <strong>{ask.row.customerName || 'outro cliente'}</strong> ({documentLabel(ask.row.customerDocument)}), e a OS é de <strong>{order.company}</strong> ({documentLabel(order.cnpj)}).</p>
    <p>Deseja anexar esta nota na {order.code} mesmo assim?</p>
  </PayableModal>
  return <PayableModal title="Concluir sem NF-e" busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={() => onAnswer('skip')}>{busy ? 'Concluindo...' : 'Concluir sem NF-e'}</button></>}>
    {/* An OS billed in parts keeps the notes it has; only what is left goes without a note. */}
    {ask.remaining ? <>
      <p><strong>Nenhuma conta a receber será gerada para as {piecesText(ask.remaining.pieces)} que faltam faturar.</strong></p>
      <p>A {order.code} fica concluída só com as notas já lançadas. Uma nota pode ser importada depois, em Ver OS › NF-e, e então gera a conta a receber.</p>
    </> : <>
      <p><strong>Nenhuma conta a receber será gerada.</strong></p>
      <p>A {order.code} fica concluída com a marca «Sem NF-e». A nota pode ser importada depois, em Ver OS › NF-e, e então gera a conta a receber.</p>
    </>}
    <p>Deseja concluir a OS sem NF-e?</p>
  </PayableModal>
}

// "Concluir OS sem faturar" (2026-12-29, server/partialBilling.js): the pieces are ready and the NF-e is issued later. The OS stays
// in "Não faturado" with a short observation, which appears in Pendências; opened again, the observation is changed.
export const deferredText = (deferred) => `${billingDeferredText} por ${deferred.by} em ${new Date(deferred.at).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}.${deferred.note ? ` Observação: ${deferred.note}` : ''}`
function DeferBillingModal({ order, onClose, onDone }) {
  const current = order.billingDeferred, form = useId()
  const [note, setNote] = useState(current?.note || ''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const typed = note.replace(/\s+/g, ' ').trim(), unchanged = Boolean(current) && typed === current.note
  async function save(event) {
    event.preventDefault()
    if (busy || unchanged) return
    setBusy(true); setError('')
    try { await payableRequest(`/operations/orders/${encodeURIComponent(order.code)}/defer-billing`, 'POST', { note: typed }) } catch (caught) { setError(caught.message); setBusy(false); return }
    await onDone()
  }
  return <PayableModal title={current ? 'Alterar observação' : 'Concluir OS sem faturar'} busy={busy} onClose={onClose} footer={<><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="submit" form={form} className="admin-tool-button admin-tool-button--primary" disabled={busy || unchanged}><Check size={16} />{busy ? 'Salvando...' : current ? 'Salvar observação' : 'Concluir OS sem faturar'}</button></>}>
    <form id={form} className="billing-note-form" onSubmit={save}>
      {!current && <p>A {order.code} está pronta e será faturada em outra data. Ela permanece em <strong>Não faturado</strong> até a NF-e ser anexada, e nenhuma conta a receber é gerada agora.</p>}
      <label>Observação (opcional)<input autoFocus value={note} maxLength={BILLING_NOTE_MAX} autoComplete="off" disabled={busy} placeholder="Ex.: Faturar a partir de 05/01" onChange={(event) => setNote(event.target.value)} /><small>{note.length} de {BILLING_NOTE_MAX} caracteres. Aparece em Pendências, no bloco Não faturado.</small></label>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </form>
  </PayableModal>
}

// `partial` (2026-12-05, server/partialBilling.js): "Faturar peças prontas". While the OS is in progress, one note bills the
// pieces that already passed every stage: its account receivable is generated now and the OS goes on. Without it, the
// window of always, which shows what was already billed in parts ("Já faturado") above the last note.
export default function OrderInvoiceModal({ code, partial = false, onClose, onDone }) {
  const [info, setInfo] = useState(null), [loadError, setLoadError] = useState(''), [rows, setRows] = useState([]), [problems, setProblems] = useState([])
  const [reading, setReading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState(null)
  const [registering, setRegistering] = useState(null), [newClients, setNewClients] = useState([]), [deferring, setDeferring] = useState(false)
  const [pieces, setPieces] = useState(''), [returnFile, setReturnFile] = useState(null), [returnNumber, setReturnNumber] = useState(''), [returnReading, setReturnReading] = useState(false)
  const input = useRef(null), returnTyped = useRef(false)
  const load = () => payableRequest(base(code)).then((result) => { setInfo(result); return result })
  useEffect(() => { load().then((result) => { if (partial) setPieces(String(Math.max(0, result.order.readyPieces - result.order.billedPieces))) }).catch((caught) => setLoadError(caught.message)) }, [code])
  // A cancelled note does not count: the OS is billed as if it were not there.
  const order = info?.order, attached = activeInvoices(info)
  const allClients = [...(info?.clients || []), ...newClients]
  const clientOf = (row) => row.customerDocument ? allClients.find((item) => plainDocument(item.document) === row.customerDocument) : null
  const update = (key, patch) => setRows((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row))
  // Faturamento em partes: the ready pieces still without a note, the pieces of this note and their value.
  const available = order ? Math.max(0, order.readyPieces - order.billedPieces) : 0
  const piecesCount = Math.floor(Number(pieces) || 0)
  const piecesValid = piecesCount >= 1 && piecesCount <= available
  const proportional = order && piecesValid ? proportionalCents(order, order.valueCents, piecesCount) : 0
  const billedNotes = partialInvoices({ quantity: order?.quantity, invoices: attached })
  // The note that finishes the billing (server/partialBilling.js): every piece of the OS has its note with it, and the OS is
  // concluded right after, as with Importar NF-e. With every piece in it, it is the NF-e of the whole OS, not a part.
  const closes = Boolean(order && piecesValid && finishesBilling({ quantity: order.quantity, invoices: attached }, piecesCount))
  const wholeNote = closes && !isPartialInvoice({ partial: true, pieces: piecesCount }, order)
  const working = order?.working || []
  const remaining = order ? remainingBilling({ quantity: order.quantity, invoices: attached }, order.valueCents) : null
  const onlyPartial = billedNotes.length > 0 && billedNotes.length === attached.length
  const partialBlock = !order ? '' : order.completed ? 'A OS já foi concluída: anexe a NF-e final em Importar NF-e.' : order.labelQuote ? 'A OS de etiqueta é faturada no fim, com o orçamento.' : !available ? 'Esta OS não tem peças prontas sem nota.' : ''
  const ready = order && (partial ? !partialBlock : order.completed && !order.labelQuotePending)

  async function chooseReturn(file) {
    setReturnFile(file)
    if (returnTyped.current) return
    // The number read from the file chosen before does not stay with another one.
    setReturnNumber('')
    if (!file) return
    setReturnReading(true)
    try { const result = await returnNoteRequest(`${returnNotesUrl(code)}/read?name=${encodeURIComponent(file.name)}`, file); if (!returnTyped.current && result.number) setReturnNumber(result.number) } catch { /* the number is typed */ } finally { setReturnReading(false) }
  }

  async function choose(files) {
    setReading(true); setError('')
    const results = [], failed = []
    for (const file of files) { try { results.push(await readPdf(code, file, partial)) } catch (caught) { failed.push(caught.message) } }
    // A PDF without a note the portal reads waits to be attached without an account receivable.
    const unread = results.flatMap((result) => (result.unread || []).map((item) => ({ key: item.file.id, unread: true, fileId: item.file.id, fileName: item.file.name, message: item.message, confirmed: false })))
    if (unread.length) setRows((current) => [...current, ...unread])
    if (results.some((result) => result.items.length)) {
      const found = new Map(results.flatMap((result) => result.items.map((note) => [note.file.id, note])))
      const drafts = invoiceDrafts(results, info.classifications).map((row) => {
        const note = found.get(row.fileId), otherClient = Boolean(order.cnpj && row.customerDocument && row.customerDocument !== order.cnpj)
        const warnings = [...row.warnings,
          ...(note.replaces ? [`Parece substituir a ${note.replaces.documentNumber ? `nota ${note.replaces.documentNumber}` : 'nota anterior'}, que não vale mais nesta OS (conta ${note.replaces.id}). Ao concluir, você escolhe o que fazer.`]
            : note.duplicates?.length ? [`Possível lançamento duplicado: esta nota pode já estar em ${note.duplicates.map((item) => item.id).join(', ')}. Ao concluir, você escolhe o que fazer.`] : []),
          ...(otherClient ? [`A nota é de ${documentLabel(row.customerDocument)}, e a OS é de ${order.company} (${documentLabel(order.cnpj)}).`] : [])]
        return { ...row, selected: true, duplicateOf: null, warnings, duplicates: note.duplicates || [], otherClient, clientConfirmed: false, mode: 'post', allowDuplicate: false }
      })
      setRows((current) => [...current, ...drafts])
      setProblems((current) => [...current, ...results.flatMap((result) => result.problems.map((item) => ({ ...item, source: result.source })))])
    }
    if (failed.length) setError(failed.join(' '))
    setReading(false)
  }
  // The PDFs read and not attached are let go.
  const discard = (ids) => { if (ids.length) payableRequest(`${base(code)}/discard`, 'POST', { ids }).catch(() => {}) }
  function takeOut(row) { discard([row.fileId]); setRows((current) => current.filter((item) => item.key !== row.key)) }
  function close() { if (busy) return; discard(rows.map((row) => row.fileId)); onClose() }

  async function conclude(list = rows) {
    setError('')
    if (partial) return billPart(list)
    if (!list.length && !attached.length) return setError('Selecione o PDF da NF-e.')
    const blocked = list.filter((row) => !row.unread).map((row) => [row, blockOf(row, clientOf(row))]).filter(([, message]) => message)
    if (blocked.length) {
      setRows((current) => current.map((row) => { const found = blocked.find(([item]) => item.key === row.key); return found ? { ...row, error: found[1] } : row }))
      return setError(`Confira ${blocked.length === 1 ? 'a nota' : `as ${blocked.length} notas`} abaixo.`)
    }
    const other = list.find((row) => row.otherClient && !row.clientConfirmed)
    if (other) return setAsk({ kind: 'client', row: other })
    // The OS already has an NF-e with its account receivable: each new note asks before generating another one. The notes of
    // the billing in parts are expected: the last note bills what they left.
    const posted = attached.filter((file) => file.accounts?.length && !isPartialInvoice(file, order))
    const again = posted.length ? list.find((row) => !row.unread && !['attach', 'replace'].includes(row.mode) && !row.againConfirmed) : null
    if (again) return setAsk({ kind: 'again', row: again, posted, list })
    const unread = list.filter((row) => row.unread)
    if (unread.some((row) => !row.confirmed)) return setAsk({ kind: 'unread', rows: unread, list })
    setBusy(true)
    let attachedNow = false
    try {
      if (list.length) {
        await payableRequest(base(code), 'POST', { notes: list.map((row) => row.unread ? { fileId: row.fileId, unread: true, mode: 'attach' } : ({ fileId: row.fileId, kind: row.kind, clientId: clientOf(row).id, documentNumber: row.documentNumber.trim(), issueDate: row.issueDate, description: row.description, value: row.value, iss: row.iss || '', classificationId: row.classificationId, installments: row.installments, mode: row.mode, replaceId: row.replaceId, allowDuplicate: row.allowDuplicate })) })
        attachedNow = true
        setRows([])
        await load().catch(() => {})
      }
      if (!order.concluded) await payableRequest(`/operations/orders/${encodeURIComponent(code)}/acknowledge-completion`, 'POST', {})
      await onDone()
    } catch (caught) {
      if (caught.data?.duplicate) {
        const row = list.find((item) => item.fileId === caught.data.fileId)
        if (row) setAsk(duplicateAsk(caught.data, row, list))
        else setError(caught.message)
      } else setError(attachedNow ? `A NF-e foi anexada, mas a OS não foi concluída: ${caught.message} Clique em Concluir OS para tentar novamente.` : caught.message)
    } finally { setBusy(false) }
  }
  // "Lançar faturamento parcial": one note, the pieces it bills and, when there is one, the nota de retorno of those pieces.
  async function billPart(list) {
    if (!list.length) return setError('Selecione o PDF da NF-e.')
    if (list.length > 1) return setError('No faturamento parcial, anexe uma nota por vez: tire as outras da lista.')
    if (!piecesValid) return setError(`Informe as peças desta nota: de 1 a ${available} (prontas e ainda sem nota).`)
    if (returnFile && !returnNumber.trim()) return setError('Informe o número da nota de retorno, ou tire o arquivo.')
    if (!returnFile && returnNumber.trim()) return setError('Selecione o arquivo da nota de retorno, ou apague o número.')
    const [row] = list
    if (!row.unread) {
      const message = blockOf(row, clientOf(row))
      if (message) { update(row.key, { error: message }); return setError('Confira a nota abaixo.') }
      if (row.otherClient && !row.clientConfirmed) return setAsk({ kind: 'client', row })
    } else if (!row.confirmed) return setAsk({ kind: 'unread', rows: [row], list, pieces: piecesCount, closes })
    setBusy(true)
    let posted = false
    try {
      await payableRequest(base(code), 'POST', { partial: { pieces: piecesCount }, notes: [row.unread ? { fileId: row.fileId, unread: true, mode: 'attach' } : { fileId: row.fileId, kind: row.kind, clientId: clientOf(row).id, documentNumber: row.documentNumber.trim(), issueDate: row.issueDate, description: row.description, value: row.value, iss: row.iss || '', classificationId: row.classificationId, installments: row.installments, mode: row.mode, replaceId: row.replaceId, allowDuplicate: row.allowDuplicate }] })
      posted = true
      setRows([])
      if (returnFile) {
        try { await returnNoteRequest(`${returnNotesUrl(code)}?name=${encodeURIComponent(returnFile.name)}&type=${encodeURIComponent(returnFile.type || 'application/octet-stream')}&number=${encodeURIComponent(returnNumber.trim())}`, returnFile) } catch (caught) { window.alert(`${closes ? 'A nota foi lançada' : 'O faturamento parcial foi lançado'}, mas a nota de retorno não foi anexada: ${caught.message} Anexe-a em Ver OS › Nota de retorno.`) }
      }
      if (closes) {
        try { await concludeOrder() } catch (caught) { window.alert(`A nota foi lançada, mas a OS não foi concluída: ${caught.message} Conclua a OS em Serviços em andamento.`) }
      }
      await onDone()
    } catch (caught) {
      if (caught.data?.duplicate) setAsk(duplicateAsk(caught.data, row, list))
      else setError(posted ? `O faturamento parcial foi lançado: ${caught.message}` : caught.message)
    } finally { setBusy(false) }
  }
  // The OS concluded with the note that finished the billing: by the portal (sessions still open end with it) and then
  // acknowledged, as Concluir OS and Importar NF-e do. Concluded meanwhile on the tablet, only the acknowledgement is left.
  async function concludeOrder() {
    const route = `/operations/orders/${encodeURIComponent(code)}`
    let failed = null
    try { await payableRequest(`${route}/admin-complete`, 'POST', {}) } catch (caught) { failed = caught }
    try { await payableRequest(`${route}/acknowledge-completion`, 'POST', {}) } catch (caught) { throw failed || caught }
  }
  async function answer(choice) {
    const current = ask
    setAsk(null)
    if (choice === 'skip') {
      setBusy(true); setError('')
      try { await payableRequest(`/operations/orders/${encodeURIComponent(code)}/acknowledge-completion`, 'POST', { withoutInvoice: true }); await onDone() } catch (caught) { setError(caught.message) } finally { setBusy(false) }
      return
    }
    if (choice === 'unread') {
      const next = (current.list || rows).map((row) => row.unread ? { ...row, confirmed: true } : row)
      setRows(next)
      return conclude(next)
    }
    const patch = choice === 'replace' ? { mode: 'replace', replaceId: current.replace.id, replacing: current.replace, allowDuplicate: false } : choice === 'confirm' ? { clientConfirmed: true } : choice === 'again-post' ? { againConfirmed: true } : choice === 'attach' || choice === 'again-attach' ? { mode: 'attach', allowDuplicate: false } : { mode: 'post', allowDuplicate: true }
    const next = (current.list || rows).map((row) => row.key === current.row.key ? { ...row, ...patch } : row)
    setRows(next)
    await conclude(next)
  }

  // The total of the notes counts only the notes with a value (a PDF not read has none yet).
  const readRows = rows.filter((row) => !row.unread), valued = attached.filter((file) => Number(file.valueCents) > 0)
  const notesCents = valued.reduce((sum, file) => sum + (Number(file.valueCents) || 0), 0) + readRows.reduce((sum, row) => sum + safeCents(row.value), 0)
  const differs = order && order.valueCents > 0 && (readRows.length || valued.length) && notesCents !== order.valueCents
  // Billed in parts and still with pieces to bill: "Concluir OS" waits for the last note, or "Concluir sem NF-e" leaves the
  // rest without one. Every piece already billed: the OS is concluded with the notes it has.
  const missingLast = onlyPartial && remaining?.pieces > 0
  // Without a note to conclude with: the two ways out are no note at all, or the note on another day.
  const withoutNote = ready && !order.concluded && (!attached.length || missingLast) && !rows.length
  const footer = info && (partial ? <>
    <button type="button" className="admin-tool-button" disabled={busy} onClick={close}>Cancelar</button>
    {ready && <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || reading || returnReading || !rows.length} onClick={() => conclude()}><Check size={16} />{busy ? 'Salvando...' : closes ? 'Lançar NF-e e concluir OS' : 'Lançar faturamento parcial'}</button>}
  </> : <>
    <button type="button" className="admin-tool-button" disabled={busy} onClick={close}>Cancelar</button>
    {withoutNote && <button type="button" className="admin-tool-button" disabled={busy || reading} onClick={() => setAsk({ kind: 'skip', remaining: missingLast ? remaining : null })}><CircleOff size={16} />Concluir sem NF-e</button>}
    {withoutNote && <button type="button" className="admin-tool-button" disabled={busy || reading} onClick={() => { setError(''); setDeferring(true) }}><CalendarClock size={16} />{order.billingDeferred ? 'Alterar observação' : 'Concluir OS sem faturar'}</button>}
    {ready && <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || reading || (!rows.length && (!attached.length || order.concluded || missingLast))} onClick={() => conclude()}><Check size={16} />{busy ? 'Salvando...' : order.concluded ? 'Anexar NF-e' : 'Concluir OS'}</button>}
  </>)
  if (partial) return <PayableModal title={`Faturar peças prontas · ${code}`} className="payable-modal--form invoice-import-modal order-invoice-modal partial-billing-modal" wide={rows.length > 0} busy={busy} onClose={close} footer={footer}>
    {loadError && <p className="admin-tool-error" role="alert">{loadError}</p>}
    {!info ? !loadError && <p role="status">Carregando OS...</p> : <>
      <dl className="partial-billing-facts">{[['Serviço', upper(order.service) || '—'], ['Valor da OS', `${order.valueCents ? money(order.valueCents) : '—'} · ${piecesText(order.quantity)}`], ['Peças prontas', `${order.readyPieces} de ${order.quantity} · ${order.billedPieces} ${order.billedPieces === 1 ? 'faturada' : 'faturadas'}`]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {partialBlock ? <p className="bank-warning bank-warning--warning" role="alert"><TriangleAlert size={16} aria-hidden="true" />{partialBlock}</p> : <>
        <div className="partial-billing-fields">
          <label>Peças nesta nota<input type="number" min="1" max={available} step="1" inputMode="numeric" value={pieces} disabled={busy} onChange={(event) => setPieces(event.target.value)} /><small>No máximo {available}: {order.billedPieces ? 'as peças prontas que ainda não têm nota.' : 'só as peças que já passaram por todas as etapas.'}</small></label>
          <div><span>Valor proporcional</span><strong aria-label="Valor proporcional">{piecesValid ? money(proportional) : '—'}</strong><small>{piecesValid ? `${piecesText(piecesCount)} de ${order.quantity} × ${money(proportionalCents(order, order.valueCents, 1))} por peça.` : `Informe de 1 a ${available} peças.`}</small></div>
        </div>
        <div className="order-invoice-pick"><button type="button" className="admin-tool-button" disabled={busy || reading || rows.length > 0} onClick={() => input.current.click()}><Upload size={16} />{reading ? 'Lendo a nota...' : 'Selecionar PDF da NF-e'}</button><input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-label="PDF da NF-e" onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) choose(list) }} /></div>
        {problems.length > 0 && <ul className="invoice-import-problems" aria-label="Páginas não lidas">{problems.map((item, index) => <li key={`${item.source}-${item.page}-${index}`}><TriangleAlert size={14} aria-hidden="true" />{item.source}{item.page ? `, página ${item.page}` : ''}: {item.message}</li>)}</ul>}
        <div className="invoice-import">{rows.map((row) => row.unread ? <article key={row.key} className="invoice-import-card order-invoice-unread" aria-label={`PDF não reconhecido: ${row.fileName}`}>
          <header><strong>{row.fileName}</strong><small><FileText size={13} aria-hidden="true" />PDF não reconhecido</small><span className="order-invoice-card-actions"><button type="button" className="payable-link" disabled={busy} onClick={() => takeOut(row)}>Tirar da lista</button></span></header>
          <p className="invoice-import-warning" role="note"><TriangleAlert size={14} aria-hidden="true" />{row.message}</p>
          <p className="order-invoice-unread-note">Será anexado na OS com as peças desta nota, <strong>sem gerar conta a receber</strong>. A conta pode ser gerada depois, em Ver OS › NF-e.</p>
        </article> : <InvoiceCard key={row.key} row={row} client={clientOf(row)} classifications={info.classifications} disabled={busy} selectable={false} onChange={(patch) => update(row.key, patch)} onRegister={() => setRegistering(row)}
          extra={<span className="order-invoice-card-actions">{row.mode === 'replace' && <ReplaceMark row={row} onUndo={() => update(row.key, undoReplace)} />}<button type="button" className="payable-link" disabled={busy} onClick={() => takeOut(row)}>Tirar da lista</button></span>} />)}</div>
        {rows.length > 1 && <p className="bank-warning bank-warning--warning" role="alert"><TriangleAlert size={16} aria-hidden="true" />No faturamento parcial, anexe uma nota por vez: tire as outras da lista.</p>}
        {readRows.length === 1 && piecesValid && (safeCents(readRows[0].value) === proportional
          ? <p className="partial-billing-check" role="status"><Check size={15} aria-hidden="true" />Confere com o valor {piecesCount === 1 ? 'da peça' : `das ${piecesCount} peças`}</p>
          : <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />O valor da nota ({money(safeCents(readRows[0].value))}) é diferente do valor proporcional {piecesCount === 1 ? 'da peça' : `das ${piecesCount} peças`} ({money(proportional)}). Vale o valor da nota.</p>)}
        <fieldset className="partial-billing-return" disabled={busy}><legend>Nota de retorno destas peças (opcional)</legend>
          <div><label>Número da nota de retorno<input value={returnNumber} maxLength={60} autoComplete="off" onChange={(event) => { returnTyped.current = Boolean(event.target.value.trim()); setReturnNumber(event.target.value) }} placeholder={returnReading ? 'Lendo o número do PDF...' : 'Digite o número da nota'} /></label>
            <label>Arquivo da nota de retorno<input type="file" onChange={(event) => chooseReturn(event.target.files[0] || null)} /></label></div>
          <small>Quando o material do cliente volta junto com as peças. Com a nota anexada, o número é obrigatório.</small>
        </fieldset>
        {closes ? <p className="payable-hint">Gera a conta a receber {piecesCount === 1 ? 'da peça' : `das ${piecesCount} peças`} agora. {wholeNote ? 'São todas as peças da OS: esta é a NF-e da OS inteira, e a OS é' : 'São as últimas peças da OS: com esta nota, a OS fica toda faturada e é'} <strong>concluída</strong> e vai para <strong>Faturado</strong>.</p>
          : <p className="payable-hint">Gera a conta a receber {piecesValid ? `${piecesCount === 1 ? 'da peça' : `das ${piecesCount} peças`}` : 'destas peças'} agora. A OS continua em andamento{piecesValid && order.quantity - order.billedPieces - piecesCount > 0 ? ` com as outras ${order.quantity - order.billedPieces - piecesCount}` : ''}; quando a produção terminar, a OS vai para <strong>Não faturado</strong> com o que falta.</p>}
        {closes && <SeparationLeftovers code={code} disabled={busy} />}
        {closes && working.length > 0 && <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />Com a OS concluída, {working.length === 1 ? `a sessão de ${working[0]} é encerrada` : `as sessões de ${working.slice(0, -1).join(', ')} e ${working.at(-1)} são encerradas`}.</p>}
      </>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </>}
    {ask && <Question ask={ask} order={order} busy={busy} partial onAnswer={answer} onClose={() => setAsk(null)} />}
    {registering && <ClientQuickForm initial={{ name: registering.customerName, document: registering.customerDocument }} onClose={() => setRegistering(null)} onCreated={async (client) => { setNewClients((current) => [...current, { id: String(client.id), name: client.name, document: plainDocument(client.document) }]); setRegistering(null) }} />}
  </PayableModal>
  return <PayableModal title={`NF-e · ${code}`} className="payable-modal--form invoice-import-modal order-invoice-modal" wide={rows.length > 0} busy={busy} onClose={close} footer={footer}>
    {loadError && <p className="admin-tool-error" role="alert">{loadError}</p>}
    {!info ? !loadError && <p role="status">Carregando OS...</p> : <>
      <dl className="payable-facts receivable-order-facts">{[['OS', order.code], ['Cliente', order.company || '—'], ['Serviço', upper(order.service) || '—'], ['Valor da OS', order.valueCents ? money(order.valueCents) : '—']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {!order.completed ? <p className="bank-warning bank-warning--warning" role="alert"><TriangleAlert size={16} aria-hidden="true" />{invoiceNotCompleted}</p>
        : order.labelQuotePending ? <p className="bank-warning bank-warning--warning" role="alert"><TriangleAlert size={16} aria-hidden="true" />Gere o orçamento da etiqueta antes de importar a NF-e.</p> : <>
          {billedNotes.length > 0 && <section className="partial-billing-billed" aria-label="Já faturado"><h3>Já faturado</h3>
            <ul>{billedNotes.map((file) => <li key={file.id}><span>{invoiceTitle(file)}{file.uploadedAt ? ` · ${new Date(file.uploadedAt).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}` : ''}</span><span>{piecesText(file.pieces)}</span><span>{file.valueCents ? money(file.valueCents) : 'sem valor'}</span></li>)}
              <li className="partial-billing-billed-left"><span>Falta faturar</span><span>{piecesText(remaining.pieces)}</span><span>{money(remaining.valueCents)}</span></li></ul>
            {onlyPartial && <p>{remaining.pieces > 0 ? `A nota anexada agora fica com ${remaining.pieces === 1 ? 'a peça que falta' : `as ${remaining.pieces} peças que faltam`}.${order.concluded ? '' : ` Ao concluir, a OS vai para Faturado com ${billedNotes.length + 1 === 2 ? 'as duas notas' : `as ${billedNotes.length + 1} notas`}.`}` : `Todas as peças já foram faturadas${order.concluded ? '.' : ': conclua a OS sem outra nota.'}`}</p>}
          </section>}
          <p className="payable-hint">{order.concluded ? 'Anexe o PDF da NF-e emitida para este serviço: cada nota vira uma conta a receber da OS, com o PDF anexado.' : 'Anexe o PDF da NF-e emitida para este serviço. Cada nota vira uma conta a receber da OS, com o PDF anexado, e a OS é concluída.'} Um PDF que o portal não consegue ler também pode ser anexado, sem gerar conta a receber.</p>
          {order.billingDeferred ? <p className="order-invoice-deferred" role="note">{deferredText(order.billingDeferred)}</p>
            : withoutNote && <p className="payable-hint"><strong>Concluir OS sem faturar</strong> é para a nota que será emitida em outra data: a OS permanece em Não faturado, com uma observação. <strong>Concluir sem NF-e</strong> é para o serviço que não terá nota: a OS vai para Faturado com a marca “Sem NF-e”.</p>}
          {!order.concluded && <SeparationLeftovers code={code} disabled={busy} />}
          {attached.length > 0 && <div className="order-invoice-attached"><span>{attached.length === 1 ? 'NF-e já anexada' : 'NF-e já anexadas'}</span><ul>{attached.map((file) => <li key={file.id}><FileText size={14} aria-hidden="true" /><strong>{invoiceTitle(file)}</strong><small>{file.accounts.length ? file.accounts.map((row) => row.id).join(', ') : file.existing.length ? `já lançada em ${file.existing.map((row) => row.id).join(', ')}` : 'sem conta a receber'}</small></li>)}</ul></div>}
          <div className="order-invoice-pick"><button type="button" className="admin-tool-button" disabled={busy || reading} onClick={() => input.current.click()}><Upload size={16} />{reading ? 'Lendo a nota...' : rows.length || attached.length ? 'Adicionar outra NF-e' : 'Selecionar PDF da NF-e'}</button><input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden aria-label="PDF da NF-e" onChange={(event) => { const list = [...event.target.files]; event.target.value = ''; if (list.length) choose(list) }} /></div>
          {problems.length > 0 && <ul className="invoice-import-problems" aria-label="Páginas não lidas">{problems.map((item, index) => <li key={`${item.source}-${item.page}-${index}`}><TriangleAlert size={14} aria-hidden="true" />{item.source}{item.page ? `, página ${item.page}` : ''}: {item.message}</li>)}</ul>}
          <div className="invoice-import">{rows.map((row) => row.unread ? <article key={row.key} className="invoice-import-card order-invoice-unread" aria-label={`PDF não reconhecido: ${row.fileName}`}>
            <header><strong>{row.fileName}</strong><small><FileText size={13} aria-hidden="true" />PDF não reconhecido</small><span className="order-invoice-card-actions"><button type="button" className="payable-link" disabled={busy} onClick={() => takeOut(row)}>Tirar da lista</button></span></header>
            <p className="invoice-import-warning" role="note"><TriangleAlert size={14} aria-hidden="true" />{row.message}</p>
            <p className="order-invoice-unread-note">Será anexado na OS <strong>sem gerar conta a receber</strong>. A conta pode ser gerada depois, em Ver OS › NF-e, ou em Contas a Receber.</p>
          </article> : <InvoiceCard key={row.key} row={row} client={clientOf(row)} classifications={info.classifications} disabled={busy} selectable={false} onChange={(patch) => update(row.key, patch)} onRegister={() => setRegistering(row)}
            extra={<span className="order-invoice-card-actions">{row.mode === 'attach' && <em className="order-invoice-mode">Só anexar, sem conta a receber <button type="button" className="payable-link" onClick={() => update(row.key, { mode: 'post', allowDuplicate: false, againConfirmed: false })}>desfazer</button></em>}{row.mode === 'replace' && <ReplaceMark row={row} onUndo={() => update(row.key, undoReplace)} />}<button type="button" className="payable-link" disabled={busy} onClick={() => takeOut(row)}>Tirar da lista</button></span>} />)}</div>
          {differs ? <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />O total {rows.length + attached.length > 1 ? 'das notas' : 'da nota'} ({money(notesCents)}) é diferente do valor da OS ({money(order.valueCents)}). Vale o valor {rows.length + attached.length > 1 ? 'das notas' : 'da nota'}.</p> : null}
        </>}
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </>}
    {ask && <Question ask={ask} order={order} busy={busy} onAnswer={answer} onClose={() => setAsk(null)} />}
    {deferring && <DeferBillingModal order={order} onClose={() => setDeferring(false)} onDone={onDone} />}
    {registering && <ClientQuickForm initial={{ name: registering.customerName, document: registering.customerDocument }} onClose={() => setRegistering(null)} onCreated={async (client) => { setNewClients((current) => [...current, { id: String(client.id), name: client.name, document: plainDocument(client.document) }]); setRegistering(null) }} />}
  </PayableModal>
}

// "Gerar conta a receber" (2026-11-30): the account of an NF-e attached without one (a PDF the portal could not read, or
// one whose account was deleted). The same card as a note read, filled with the data of the OS: client, value and the
// number when the NF-e has one. The account is linked to the OS and to this NF-e, with its PDF attached.
const DEFAULT_CODES = { nfse: '7.02', nfe: '7.04' }
function laterDraft(order, file, classifications) {
  // A note of the billing in parts charges its pieces: the proportional value.
  const valueCents = file.partial && Number(file.pieces) > 0 ? proportionalCents(order, order.valueCents, file.pieces) : order.valueCents
  const value = valueCents ? decimal(valueCents) : ''
  return {
    key: file.id, label: file.label || 'NF-e', kind: file.kind, source: file.name, pages: [], fileId: file.id, fileName: file.name,
    customerName: order.company || '', customerDocument: order.cnpj || '', documentNumber: file.number || '', issueDate: todayBahia(), description: [order.code, order.service].filter(Boolean).join(' · '),
    classificationId: classificationOptions(classifications, 'receivable').find((item) => item.code === DEFAULT_CODES[file.kind])?.id || '', value, iss: '',
    installments: [{ dueDate: '', value }], warnings: [], duplicateOf: null, selected: true, saved: null, error: '',
  }
}
export function OrderInvoiceReceivableModal({ code, file, onClose, onDone }) {
  const [info, setInfo] = useState(null), [row, setRow] = useState(null), [newClients, setNewClients] = useState([]), [registering, setRegistering] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState(null)
  useEffect(() => { payableRequest(base(code)).then((result) => { setInfo(result); setRow(laterDraft(result.order, result.invoices.find((item) => item.id === file.id) || file, result.classifications)) }).catch((caught) => setError(caught.message)) }, [code, file.id])
  const clients = [...(info?.clients || []), ...newClients]
  const client = row?.customerDocument ? clients.find((item) => plainDocument(item.document) === plainDocument(row.customerDocument)) : null
  // `replaceId`: "Substituir" in "A NF-e 969 substitui a nota 57?"; `allowDuplicate`: "Lançar mesmo assim" / "Criar outra conta".
  async function save({ allowDuplicate = false, replaceId = null } = {}) {
    const block = blockOf(row, client)
    if (block) { setRow({ ...row, error: block }); return }
    setBusy(true); setError('')
    try {
      await payableRequest(`${base(code)}/${encodeURIComponent(file.id)}/receivable`, 'POST', { note: { clientId: client.id, documentNumber: row.documentNumber.trim(), issueDate: row.issueDate, description: row.description, value: row.value, iss: row.iss || '', classificationId: row.classificationId, installments: row.installments, allowDuplicate, ...(replaceId ? { mode: 'replace', replaceId } : {}) } })
      await onDone()
    } catch (caught) {
      if (caught.data?.duplicate) setAsk({ ...duplicateAsk(caught.data, row, null), later: true })
      else setError(caught.message)
    } finally { setBusy(false) }
  }
  const footer = <><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy || !row} onClick={() => save()}><Check size={16} />{busy ? 'Gerando...' : 'Gerar conta a receber'}</button></>
  return <PayableModal title={`Gerar conta a receber · ${invoiceTitle(file)}`} className="payable-modal--form invoice-import-modal order-invoice-modal" wide busy={busy} onClose={onClose} footer={footer}>
    {!row ? !error && <p role="status">Carregando OS...</p> : <>
      <p className="payable-hint">A conta a receber fica ligada à {code} e a esta NF-e, com o PDF anexado. Confira os dados da nota: o valor vem da OS.</p>
      <div className="invoice-import"><InvoiceCard row={row} client={client} classifications={info.classifications} disabled={busy} selectable={false} onChange={(patch) => setRow((current) => ({ ...current, ...patch }))} onRegister={() => setRegistering(true)} /></div>
    </>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {ask && <Question ask={ask} order={info?.order} busy={busy} onAnswer={(choice) => { const current = ask; setAsk(null); save(choice === 'replace' ? { replaceId: current.replace.id } : { allowDuplicate: true }) }} onClose={() => setAsk(null)} />}
    {registering && row && <ClientQuickForm initial={{ name: row.customerName, document: plainDocument(row.customerDocument) }} onClose={() => setRegistering(false)} onCreated={async (created) => { setNewClients((current) => [...current, { id: String(created.id), name: created.name, document: plainDocument(created.document) }]); setRegistering(false) }} />}
  </PayableModal>
}

// "Cancelar" (2026-12-18): the note is not valid anymore. It stays on the OS, marked as cancelled and always available to
// download, and can be reactivated. The window asks whether the account receivable it generated is deleted: each answer
// cancels the note. Without an account, or with one that cannot be deleted (a receipt, reconciled), there is no question.
// When the OS is left without a valid note, the window says it goes back to "Não faturado".
export function OrderInvoiceCancelModal({ code, file, onClose, onDone }) {
  const [info, setInfo] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState('')
  useEffect(() => { payableRequest(base(code)).then((result) => setInfo({ ...(result.invoices.find((item) => item.id === file.id) || { accounts: [], existing: [] }), returns: result.order.concluded && returnsToBilling({ quantity: result.order.quantity, invoices: result.invoices }, file.id) })).catch((caught) => setError(caught.message)) }, [code, file.id])
  const accounts = info?.accounts || [], existing = info?.existing || [], many = accounts.length > 1, title = invoiceTitle(file)
  const asks = accounts.length > 0 && !info.deleteBlock
  async function cancel(receivables) {
    setBusy(receivables ? 'delete' : 'keep'); setError('')
    try { await payableRequest(`${base(code)}/${encodeURIComponent(file.id)}/cancel`, 'POST', { receivables }); await onDone() } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  const footer = <><button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={onClose}>Voltar</button>
    {info && (asks ? <><button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => cancel(false)}>{busy === 'keep' ? 'Cancelando...' : 'Não apagar'}</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={() => cancel(true)}>{busy === 'delete' ? 'Cancelando...' : 'Apagar'}</button></>
      : <button type="button" className="admin-tool-button admin-tool-button--primary" disabled={Boolean(busy)} onClick={() => cancel(false)}>{busy ? 'Cancelando...' : 'Cancelar NF-e'}</button>)}</>
  return <PayableModal title={`Cancelar ${title}`} busy={Boolean(busy)} onClose={onClose} footer={footer}>
    <p>A <strong>{title}</strong> fica registrada como cancelada na {code}, continua disponível para baixar e deixa de contar no faturamento da OS.</p>
    {!info ? !error && <p role="status">Verificando a conta a receber...</p> : <>
      {asks && <p><strong>Deseja apagar {many ? 'as contas a receber vinculadas' : 'a conta a receber vinculada'} a esta NF-e?</strong></p>}
      {accounts.length > 0 && <ul className="order-invoice-matches">{accounts.map((row) => <li key={row.id}><strong>{accountLine(row)}</strong></li>)}</ul>}
      {info.deleteBlock && <p className="payable-hint">{many ? 'As contas a receber vinculadas a esta NF-e serão mantidas, porque não podem ser apagadas.' : 'A conta a receber vinculada a esta NF-e será mantida, porque não pode ser apagada.'} {info.deleteBlock}</p>}
      {!accounts.length && <p className="payable-hint">{existing.length ? `A conta a receber ${existing.map((row) => row.id).join(', ')}, lançada separadamente, não será alterada.` : 'Esta NF-e não tem conta a receber vinculada.'}</p>}
      {info.returns && <p className="payable-hint">A {code} volta para “Não faturado”, para receber a nova NF-e.</p>}
    </>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}
