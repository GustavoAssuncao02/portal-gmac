import { documentKind, maskClientDocument } from '../server/clientDocument.js'
import { upper } from './displayCase.js'

export const ClientOptionsHeader = () => <div className="client-options-header" aria-hidden="true"><span>Nome</span><span>CNPJ / CPF</span><span>Cidade</span><span>Observação</span></div>

export function ClientOption({ client }) {
  return <><strong>{client.name}</strong><small>{documentKind(client.document)} {maskClientDocument(client.document)}</small><small className="client-option-city">{upper(client.city) || '—'}</small><small className="client-option-notes" title={client.notes || undefined}>{client.notes || '—'}</small></>
}
