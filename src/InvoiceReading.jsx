import { FileText, TriangleAlert, UserPlus } from 'lucide-react'
import { documentLabel } from './RegistryList.jsx'
import { decimal } from './payablesApi.js'
import { readBody } from './responseBody.js'

// The PDF of a supplier's note read by the server (Contas a Pagar and Dar entrada). Nothing is saved by reading: the form
// opens filled in and the person checks it.
export async function readSupplierNotes(file) {
  if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error('Selecione o PDF da nota.')
  const response = await fetch(`/api/supplier-invoices/read?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/octet-stream' }, body: file })
  const result = await readBody(response)
  if (!response.ok) throw new Error(result.message || `Não foi possível ler ${file.name}.`)
  if (!result.items?.length) throw new Error('Nenhuma nota foi encontrada neste PDF.')
  return result.items
}
export const noteInstallments = (note) => (note.installments || []).map((row) => ({ dueDate: row.dueDate || '', value: row.valueCents ? decimal(row.valueCents) : '' }))
export const noteTitle = (note) => `Nota ${note.documentNumber || 'sem número'}${note.supplierName ? ` · ${note.supplierName}` : ''}`

// What the person must know about the note read: what was missing, a supplier not registered, the same note already posted.
export default function InvoiceReading({ note, supplierId, onRegister, disabled = false }) {
  const missing = !supplierId && (note.supplierName || note.supplierDocument)
  return <div className="invoice-reading payable-form-wide" role="status">
    <p className="invoice-reading-file"><FileText size={15} aria-hidden="true" /><span><strong>{note.fileName}</strong> foi lido. Confira os campos antes de salvar.</span></p>
    {missing && <p className="invoice-import-client invoice-import-client--missing"><span>Fornecedor não cadastrado:</span><strong>{note.supplierName || 'Fornecedor da nota'}</strong>{note.supplierDocument && <small>{documentLabel(note.supplierDocument)}</small>}<button type="button" className="admin-tool-button" disabled={disabled} onClick={() => onRegister({ name: note.supplierName || '', document: note.supplierDocument || '' })}><UserPlus size={15} />Cadastrar fornecedor</button></p>}
    {note.repeated && <p className="invoice-import-warning"><TriangleAlert size={15} aria-hidden="true" /><span>{note.repeated.message}</span></p>}
    {(note.warnings || []).map((text) => <p className="invoice-import-warning" key={text}><TriangleAlert size={15} aria-hidden="true" /><span>{text}</span></p>)}
  </div>
}
