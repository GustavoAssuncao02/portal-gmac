import { PayableModal } from './PayableModal.jsx'

// 2026-12-04 (a proposal already sent was made and sent again by another person): before a new proposal PDF, or another
// e-mail of the proposal, the screen says what already exists and asks to confirm. Shared by the proposal screen of the
// offer and the quote of an etiqueta OS (`quote`).
const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }).replace(', ', ' às ')
const numberOf = (document) => document?.number || document?.quoteNumber || ''
const emailLine = (email) => `${moment(email.sentAt)} · por ${email.sentByName || 'alguém da equipe'} · para ${(email.to || []).join(', ')}`

function RepeatConfirm({ title, confirmLabel, onCancel, onConfirm, children }) {
  return <PayableModal title={title} className="proposal-repeat-modal" onClose={onCancel} footer={<>
    <button className="admin-tool-button" type="button" onClick={onCancel}>Cancelar</button>
    <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={onConfirm}>{confirmLabel}</button>
  </>}>{children}</PayableModal>
}

// `proposal`: { generatedAt, generatedBy, document }; `emails`: the e-mails sent, newest first.
export function ProposalAgainConfirm({ proposal, emails = [], quote = false, onCancel, onConfirm }) {
  const number = numberOf(proposal?.document)
  const made = `${number ? ` (nº ${number})` : ''}${proposal?.generatedAt ? `, ${quote ? 'gerado' : 'gerada'} em ${moment(proposal.generatedAt)}` : ''}${proposal?.generatedBy ? ` por ${proposal.generatedBy}` : ''}`
  return <RepeatConfirm title={quote ? 'Já existe um orçamento gerado' : 'Já existe uma proposta gerada'} confirmLabel={quote ? 'Gerar novo orçamento' : 'Gerar nova proposta'} onCancel={onCancel} onConfirm={onConfirm}>
    <p>{quote ? 'Esta OS já tem um orçamento em PDF' : 'Esta oferta já tem uma proposta em PDF'}{made}.</p>
    {emails.length > 0 && <p>{quote ? 'Ele já foi enviado' : 'Ela já foi enviada'} por e-mail: {emailLine(emails[0])}.</p>}
    <p><strong>{quote ? 'Se gerar outro, ele substitui o orçamento atual. Deseja gerar um novo orçamento?' : 'Se gerar outra, ela substitui a proposta atual. Deseja gerar uma nova proposta?'}</strong></p>
  </RepeatConfirm>
}

export function EmailAgainConfirm({ emails, quote = false, onCancel, onConfirm }) {
  const what = quote ? 'o orçamento desta OS' : 'a proposta desta oferta'
  return <RepeatConfirm title={quote ? 'Orçamento já enviado por e-mail' : 'Proposta já enviada por e-mail'} confirmLabel="Enviar outro e-mail" onCancel={onCancel} onConfirm={onConfirm}>
    <p>{emails.length > 1 ? `Já foram enviados ${emails.length} e-mails com ${what}:` : `Já foi enviado um e-mail com ${what}:`}</p>
    <ul className="proposal-repeat-list">{emails.slice(0, 3).map((email) => <li key={email.id || email.sentAt}>{emailLine(email)}</li>)}</ul>
    <p><strong>Tem certeza que deseja enviar outro e-mail?</strong></p>
  </RepeatConfirm>
}
