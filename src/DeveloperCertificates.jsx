import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, ShieldCheck, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { payableRequest } from './payablesApi.js'
import { momentLabel } from './ReceivedInvoiceModals.jsx'
import { documentLabel } from './receivedInvoiceLabels.js'
import './receivedInvoices.css'

// Desenvolvedor › Certificados digitais (server/receivedInvoices.js): the A1 certificate of each company, used to ask the tax
// authority for the notes issued to it. Added, renewed and removed only here; Notas fiscais recebidas just lists them.
const base64 = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.')); reader.readAsDataURL(file) })

export default function DeveloperCertificates({ refreshKey }) {
  const [companies, setCompanies] = useState(null), [file, setFile] = useState(null), [password, setPassword] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [message, setMessage] = useState(''), [removing, setRemoving] = useState(null), input = useRef(null)
  const load = useCallback(() => payableRequest('/received-invoices/certificates').then((result) => setCompanies(result.companies)).catch((caught) => setError(caught.message)), [])
  useEffect(() => { load() }, [load, refreshKey])
  async function run(name, task, done) { setBusy(name); setError(''); setMessage(''); try { const result = await task(); setCompanies(result.companies); done?.(result) } catch (caught) { setError(caught.message) } finally { setBusy('') } }
  function add(event) {
    event.preventDefault()
    run('add', async () => payableRequest('/received-invoices/certificates', 'POST', { file: await base64(file), password }), (result) => { const item = result.companies.find((company) => company.cnpj === result.cnpj); setFile(null); setPassword(''); setMessage(`Certificado de ${item?.name || 'empresa'} adicionado. A primeira consulta já começou.`) })
  }
  return <section className="developer-section received-certificates" aria-labelledby="developer-certificates-title">
    <div className="developer-section-heading"><h2 id="developer-certificates-title">Certificados digitais</h2></div>
    <p className="developer-update-note">Certificado A1 de cada empresa, usado na consulta das notas fiscais recebidas. Em Notas fiscais recebidas aparece somente a lista dos certificados em uso.</p>
    {!companies && !error && <p className="developer-empty" role="status">Carregando...</p>}
    {companies?.length === 0 && <p className="developer-empty">Nenhum certificado cadastrado.</p>}
    {companies?.length > 0 && <ul aria-label="Certificados das empresas">{companies.map((company) => <li key={company.cnpj}>
      <div className="received-certificate"><ShieldCheck size={22} aria-hidden="true" /><div><strong>{company.name}</strong><small>{documentLabel(company.cnpj)} · {company.expired ? 'vencido em' : 'válido até'} {momentLabel(company.validTo).slice(0, 10)}{company.addedBy ? ` · adicionado por ${company.addedBy}` : ''}</small></div>
        <button type="button" className="payable-icon" title="Remover certificado" aria-label={`Remover o certificado de ${company.name}`} disabled={Boolean(busy)} onClick={() => setRemoving(company.cnpj)}><Trash2 size={17} aria-hidden="true" /></button></div>
      {company.expired && <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />As consultas desta empresa estão paradas até a inclusão do certificado em vigor.</p>}
      {removing === company.cnpj ? <div className="received-remove"><p>Remover o certificado? As notas já recebidas continuam no portal e a empresa deixa de ser consultada.</p><button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => setRemoving(null)}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--danger" disabled={Boolean(busy)} onClick={() => run('remove', () => payableRequest(`/received-invoices/certificates/${company.cnpj}`, 'DELETE'), () => setRemoving(null))}>Remover</button></div>
        : <label className="received-automatic"><input type="checkbox" checked={company.autoRequest} disabled={Boolean(busy)} onChange={(event) => run('auto', () => payableRequest(`/received-invoices/certificates/${company.cnpj}`, 'PUT', { autoRequest: event.target.checked }))} /><span><strong>Solicitar o arquivo completo automaticamente</strong><small>Envia a Ciência da Operação de cada NF-e nova em nome da empresa.</small></span></label>}
    </li>)}</ul>}
    <form onSubmit={add} aria-label="Adicionar certificado"><h3>{companies?.length ? 'Adicionar ou renovar certificado' : 'Adicionar certificado'}</h3>
      <div className="received-certificate-file"><button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => input.current.click()}><Upload size={16} aria-hidden="true" />{file ? 'Trocar arquivo' : 'Selecionar arquivo (.pfx)'}</button><span>{file ? file.name : 'Certificado digital A1 da empresa'}</span><input ref={input} type="file" hidden accept=".pfx,.p12,application/x-pkcs12" aria-label="Arquivo do certificado" onChange={(event) => { setFile(event.target.files[0] || null); event.target.value = ''; setError('') }} /></div>
      <label>Senha do certificado<input type="password" autoComplete="off" value={password} disabled={Boolean(busy)} onChange={(event) => setPassword(event.target.value)} /></label>
      <p className="developer-update-note">O certificado fica criptografado no banco de dados do portal. A senha não é guardada.</p>
      <button type="submit" className="admin-tool-button admin-tool-button--primary" disabled={!file || !password || Boolean(busy)}><Plus size={16} aria-hidden="true" />{busy === 'add' ? 'Adicionando...' : 'Adicionar certificado'}</button>
    </form>
    {message && <p className="developer-notice" role="status">{message}</p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </section>
}
