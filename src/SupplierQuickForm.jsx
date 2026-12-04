import { useId, useState } from 'react'
import { Save } from 'lucide-react'
import { PayableModal } from './PayableModal.jsx'
import { payableRequest } from './payablesApi.js'

// Created over another form (an account, a stock entry) so the draft is kept while a supplier is registered. `initial`: the
// name and CNPJ read from a note.
export default function SupplierQuickForm({ initial, onClose, onCreated }) {
  const formId = useId(), [draft, setDraft] = useState({ name: '', document: '', email: '', phone: '', ...initial }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { const result = await payableRequest('/suppliers', 'POST', draft); await onCreated(result.item) } catch (caught) { setError(caught.message) } finally { setBusy(false) }
  }
  return <PayableModal title="Novo fornecedor" busy={busy} onClose={onClose} footer={<><button className="admin-tool-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={busy}><Save size={16} />Salvar fornecedor</button></>}>
    <form id={formId} className="payable-form" onSubmit={save}><fieldset disabled={busy}>
      <label>Nome / razão social<input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>CPF/CNPJ<input required inputMode="numeric" maxLength={18} value={draft.document} onChange={(event) => setDraft({ ...draft, document: event.target.value.replace(/\D/g, '') })} /></label>
      <label>E-mail<input type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} /></label>
      <label>Telefone<input type="tel" maxLength={30} value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
      {error && <p className="admin-tool-error" role="alert">{error}</p>}
    </fieldset></form>
  </PayableModal>
}
