import { Fragment, useEffect, useState } from 'react'
import { Check, Eye, FileCheck2, ShieldCheck, TriangleAlert } from 'lucide-react'
import ExportMenu from './ExportMenu.jsx'
import { PayableModal } from './PayableModal.jsx'
import { dateLabel, downloadBlob, fileNameOf, money, payableRequest } from './payablesApi.js'
import { upper } from './displayCase.js'

// The windows of Notas fiscais recebidas: everything a note says, the request of the whole file and the certificates in use.
export const invoiceKinds = { nfe: { name: 'NF-e', title: 'Nota fiscal eletrônica' }, nfse: { name: 'NFS-e', title: 'Nota fiscal de serviço' } }
export const downloadFormats = [{ key: 'pdf', label: 'PDF', format: 'pdf' }, { key: 'xml', label: 'XML', detail: 'Arquivo fiscal da nota' }, { key: 'both', label: 'PDF e XML' }]
export const isWhole = (row) => row.complete
export const situationOf = (row) => row.status === 'cancelled' ? { label: 'Cancelada', tone: 'overdue' } : row.status === 'denied' ? { label: 'Denegada', tone: 'overdue' } : row.complete ? { label: 'Autorizada', tone: 'paid' } : row.requestedAt ? { label: 'Arquivo solicitado', tone: 'pending' } : { label: 'Só o resumo', tone: 'soon' }
export const documentLabel = (text = '') => /^[0-9A-Z]{14}$/.test(text) ? text.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5') : /^\d{11}$/.test(text) ? text.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : text
export const momentLabel = (value) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : ''
// The date and time written on the note, in the time of who issued it.
const noteMoment = (value = '') => /^\d{4}-\d{2}-\d{2}/.test(value) ? `${dateLabel(value.slice(0, 10))}${/T(\d{2}:\d{2})/.test(value) ? ` ${value.slice(11, 16)}` : ''}` : ''
const amount = (value, max = 4) => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: max })
const unitMoney = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })
const zip = (text = '') => text.replace(/^(\d{5})(\d{3})$/, '$1-$2')

export async function downloadInvoices(ids, format) {
  const response = await fetch('/api/received-invoices/download', { method: 'POST', headers: { Authorization: `Bearer ${sessionStorage.getItem('gmac-admin-token') || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, format }) })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || 'Não foi possível baixar as notas.')
  downloadBlob(await response.blob(), fileNameOf(response) || 'Notas fiscais recebidas.zip')
}

function Facts({ items }) {
  const shown = items.filter(([, value]) => value)
  return shown.length ? <dl className="received-facts">{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null
}
const Section = ({ title, children }) => <section className="received-section"><h3>{title}</h3>{children}</section>
const addressText = (person) => [person.street, person.district, [person.city, person.state].filter(Boolean).join(' - '), person.zip && `CEP ${zip(person.zip)}`].filter(Boolean).join(', ')
const Person = ({ title, person }) => person && <Section title={title}><Facts items={[['Nome', upper(person.name)], ['CNPJ/CPF', documentLabel(person.document)], ['Inscrição estadual', person.stateRegistration], ['Inscrição municipal', person.cityRegistration], ['Endereço', addressText(person)], ['Telefone', person.phone], ['E-mail', person.email]]} /></Section>

export function InvoiceModal({ id, row, onPreview, onRequest, onClose }) {
  const [item, setItem] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), kind = invoiceKinds[row.kind]
  useEffect(() => { let open = true; payableRequest(`/received-invoices/${id}`).then((result) => { if (open) { setItem(result.item); setError('') } }).catch((caught) => { if (open) setError(caught.message) }); return () => { open = false } }, [id, row.complete, row.status])
  async function download(format) { setBusy(true); setError(''); try { await downloadInvoices([id], format) } catch (caught) { setError(caught.message) } finally { setBusy(false) } }
  const note = item?.details, situation = situationOf(row), transport = note?.transport
  return <PayableModal title={`${kind.name} ${row.number}`} wide className="received-modal" onClose={onClose} footer={<>
    <button type="button" className="admin-tool-button" onClick={onClose}>Fechar</button>
    {row.complete ? <><ExportMenu label="Baixar" options={downloadFormats} disabled={busy} busy={busy ? 'Baixando...' : ''} onExport={download} /><button type="button" className="admin-tool-button admin-tool-button--primary" onClick={onPreview}><Eye size={16} aria-hidden="true" />Visualizar NF</button></>
      : row.status === 'authorized' && !row.requestedAt && <button type="button" className="admin-tool-button admin-tool-button--primary" onClick={onRequest}><FileCheck2 size={16} aria-hidden="true" />Solicitar arquivo completo</button>}</>}>
    <header className="received-summary"><div><small>{kind.title}</small><strong>{upper(row.issuerName)}</strong><span className={`payable-status payable-status--${situation.tone}`}><strong>{situation.label}</strong></span></div><div><small>Valor da nota</small><strong>{money(row.valueCents)}</strong></div></header>
    <Facts items={[['Número', row.number], ['Série', row.series], ['Emissão', noteMoment(row.issuedAt)], ['Emitida para', item ? `${item.companyName || ''} ${documentLabel(row.cnpj)}`.trim() : ''], ['CNPJ/CPF do emitente', note ? '' : documentLabel(row.issuerDocument)], ['Natureza da operação', note?.operation], ['Saída/entrada', noteMoment(note?.leftAt)], ['Protocolo', note?.protocol?.number && `${note.protocol.number}${row.kind === 'nfe' ? ` · ${noteMoment(note.protocol.at)}` : ''}`], ['Recebida no portal', momentLabel(row.receivedAt)], ['Arquivo solicitado', row.requestedAt && `${momentLabel(row.requestedAt)}${row.requestedBy ? ` por ${row.requestedBy}` : ''}`]]} />
    <p className="received-key"><span>Chave de acesso</span><code>{row.accessKey.match(/.{1,4}/g)?.join(' ')}</code></p>
    {!row.complete && row.status === 'authorized' && <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />{row.requestedAt ? 'O arquivo completo já foi solicitado e chega na próxima consulta à SEFAZ.' : 'A SEFAZ entregou só o resumo desta nota. Os produtos, as parcelas e o arquivo ficam disponíveis depois da solicitação do arquivo completo.'}</p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!item && !error && <p role="status">Carregando...</p>}
    {note && <>
      <Person title={row.kind === 'nfse' ? 'Prestador' : 'Emitente'} person={note.issuer} />
      <Person title={row.kind === 'nfse' ? 'Tomador' : 'Destinatário'} person={note.recipient} />
      {note.service && <Section title="Serviço"><p className="received-text">{note.service.description}</p><Facts items={[['Código do serviço', [note.service.code, note.service.codeName].filter(Boolean).join(' - ')], ['Código no município', [note.service.cityCode, note.service.cityCodeName].filter(Boolean).join(' - ')], ['Local da prestação', note.service.place], ['Competência', dateLabel(note.service.competence)], ['ISS devido em', note.service.taxPlace], ['Tributação do ISS', note.service.issRule], ['Retenção do ISS', note.service.issRetention], ['Alíquota do ISS', note.service.issRate ? `${amount(note.service.issRate, 2)}%` : '']]} /></Section>}
      {note.items.length > 0 && <Section title={`Produtos (${note.items.length})`}><div className="payable-table-scroll"><table className="payable-table received-items"><thead><tr><th>Produto</th><th>NCM</th><th>CFOP</th><th>Quantidade</th><th>Valor unitário</th><th>Total</th></tr></thead><tbody>{note.items.map((product, index) => <tr key={index}>
        <td data-label="Produto"><strong>{product.description}</strong><small>{[product.code && `Código ${product.code}`, product.order && `Pedido ${product.order}`, product.discountCents && `Desconto ${money(product.discountCents)}`, product.information].filter(Boolean).join(' · ')}</small></td><td data-label="NCM">{product.ncm}</td><td data-label="CFOP">{product.cfop}</td><td data-label="Quantidade">{amount(product.quantity)} {product.unit}</td><td data-label="Valor unitário">{unitMoney(product.unitPrice)}</td><td data-label="Total">{money(product.totalCents)}</td></tr>)}</tbody></table></div></Section>}
      <Section title="Valores"><dl className="received-totals">{note.totals.map(([label, cents]) => <Fragment key={label}><dt>{label}</dt><dd>{money(cents)}</dd></Fragment>)}<dt className="received-total">Valor da nota</dt><dd className="received-total">{money(note.valueCents)}</dd>{note.netCents > 0 && note.netCents !== note.valueCents && <><dt className="received-total">Valor líquido</dt><dd className="received-total">{money(note.netCents)}</dd></>}</dl></Section>
      {(note.installments.length > 0 || note.payments.length > 0) && <Section title="Pagamento">{note.installments.length > 0 && <ul className="received-installments">{note.installments.map((part, index) => <li key={index}><span>{part.number ? `Parcela ${part.number}` : 'Parcela'}</span><strong>{dateLabel(part.dueDate)}</strong><span>{money(part.valueCents)}</span></li>)}</ul>}<Facts items={[['Forma de pagamento', note.payments.map((payment) => payment.label).join(', ')]]} /></Section>}
      {transport && <Section title="Transporte"><Facts items={[['Frete', transport.freight], ['Transportadora', upper(transport.name)], ['CNPJ/CPF', documentLabel(transport.document)], ['Placa', [transport.plate, transport.plateState].filter(Boolean).join(' - ')], ['Volumes', transport.volumes && [transport.volumes.quantity ? amount(transport.volumes.quantity, 0) : '', transport.volumes.kind].filter(Boolean).join(' ')], ['Peso bruto', transport.volumes?.grossWeight ? `${amount(transport.volumes.grossWeight, 3)} kg` : ''], ['Peso líquido', transport.volumes?.netWeight ? `${amount(transport.volumes.netWeight, 3)} kg` : '']]} /></Section>}
      {(note.notes || note.fiscalNotes) && <Section title="Informações complementares"><p className="received-text">{[note.notes, note.fiscalNotes].filter(Boolean).join('\n')}</p></Section>}
    </>}
    {item?.events.length > 0 && <Section title="Eventos"><ul className="received-events">{item.events.map((event, index) => <li key={index}><strong>{event.name}</strong><span>{noteMoment(event.at)}</span>{event.text && <p>{event.text}</p>}</li>)}</ul></Section>}
  </PayableModal>
}

// The whole file of an NF-e only comes after the "Ciência da Operação", a fiscal act in the name of the company: it goes when
// the person confirms here, saying what it is.
export function RequestFilesModal({ rows, companyNames, onDone, onClose }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [refused, setRefused] = useState([]), many = rows.length > 1
  const names = [...new Set(rows.map((row) => companyNames.get(row.cnpj) || documentLabel(row.cnpj)))]
  async function send() {
    setBusy(true); setError('')
    try {
      const { results } = await payableRequest('/received-invoices/request-files', 'POST', { ids: rows.slice(0, 50).map((row) => row.id) }), bad = results.filter((item) => !item.ok), arrived = results.filter((item) => item.arrived).length, sent = results.length - bad.length
      if (bad.length) { setRefused(bad.map((item) => ({ ...item, row: rows.find((row) => row.id === item.id) }))); setBusy(false); return }
      await onDone(arrived === sent ? (sent === 1 ? 'Arquivo completo recebido.' : `${sent} arquivos completos recebidos.`) : `Solicitação registrada. ${arrived ? `${arrived} de ${sent} arquivos já chegaram; os outros chegam` : 'O arquivo chega'} na próxima consulta.`)
    } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return <PayableModal title="Solicitar arquivo completo" busy={busy} onClose={onClose} footer={refused.length ? <button type="button" className="admin-tool-button" onClick={() => onDone('Solicitação concluída.')}>Fechar</button> : <><button type="button" className="admin-tool-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="button" className="admin-tool-button admin-tool-button--primary" disabled={busy} onClick={send}><Check size={16} aria-hidden="true" />{busy ? 'Enviando...' : 'Enviar ciência e solicitar'}</button></>}>
    {refused.length ? <div className="received-refused" role="alert"><p>A SEFAZ não aceitou a solicitação destas notas:</p><ul>{refused.map((item) => <li key={item.id}><strong>{item.row?.number}</strong> · {upper(item.row?.issuerName || '')}: {item.message}</li>)}</ul></div> : <div className="received-request">
      <p>{many ? `${Math.min(rows.length, 50)} notas` : <>NF-e <strong>{rows[0].number}</strong> · {upper(rows[0].issuerName)} · {money(rows[0].valueCents)}</>}</p>
      <p>A SEFAZ só entrega o arquivo completo depois que a empresa registra a <strong>Ciência da Operação</strong>, informando que sabe da existência da nota. O registro é feito em nome de <strong>{names.join(' e ')}</strong> e não pode ser desfeito.</p>
      <p className="payable-hint">A ciência não confirma a compra nem o recebimento da mercadoria. A manifestação final (confirmação, operação não realizada ou desconhecimento) continua sendo feita pela contabilidade, dentro do prazo legal.</p>
      {rows.length > 50 && <p className="payable-hint">São enviadas 50 notas por vez.</p>}
    </div>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
  </PayableModal>
}

// Only which certificates are in use; adding, renewing and removing them is in Desenvolvedor (DeveloperCertificates.jsx).
export function CertificatesModal({ companies, onClose }) {
  return <PayableModal title="Certificados" className="received-certificates" onClose={onClose} footer={<button type="button" className="admin-tool-button" onClick={onClose}>Fechar</button>}>
    {companies.length ? <ul aria-label="Certificados em uso">{companies.map((company) => <li key={company.cnpj}>
      <div className="received-certificate"><ShieldCheck size={22} aria-hidden="true" /><div><strong>{company.name}</strong><small>{documentLabel(company.cnpj)} · {company.expired ? 'vencido em' : 'válido até'} {momentLabel(company.validTo).slice(0, 10)}</small></div></div>
      {company.expired && <p className="bank-warning bank-warning--warning" role="note"><TriangleAlert size={16} aria-hidden="true" />As consultas desta empresa estão paradas até a inclusão do certificado em vigor.</p>}
    </li>)}</ul> : <p>Nenhum certificado cadastrado.</p>}
  </PayableModal>
}
