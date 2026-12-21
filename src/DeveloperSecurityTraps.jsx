import { useCallback, useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { payableRequest } from './payablesApi.js'

// Desenvolvedor › Iscas de segurança (server/securityTrap.js): who opened the false password files or used their
// credentials, what was collected, whether the e-mail went, and "Desbloquear" for an address blocked by mistake.
const moment = (value) => value ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—'
const mailText = { sent: 'Enviado', failed: 'Falhou', skipped: 'Não enviado', off: 'Não enviado', pending: 'Enviando...' }

function situation(item) {
  if (item.active) return { text: `Bloqueado até ${moment(item.blockedUntil)}`, tone: 'bad' }
  if (item.unblockedAt) return { text: `Desbloqueado por ${item.unblockedBy} em ${moment(item.unblockedAt)}`, tone: '' }
  if (item.blocked) return { text: `Bloqueio encerrado em ${moment(item.blockedUntil)}`, tone: '' }
  return { text: 'Não bloqueado', tone: '' }
}

function Details({ item }) {
  const d = item.details
  const rows = [
    ['Motivo de não bloquear', item.reason], ['Nome do IP (DNS reverso)', d.hostname], ['Cadeia X-Forwarded-For', d.forwardedFor], ['Conexão recebida de', d.socket],
    ['Navegador ou programa', d.userAgent], ['Dispositivo', d.device], ['Indícios de automação ou IA', d.signs?.join(' ')], ['Idioma', d.language], ['Veio de (Referer)', d.referer],
    ['Sessão do portal', d.account ? `${d.account.name} (${d.account.role})` : ''], ['E-mail', item.email?.status === 'sent' ? `Enviado para ${item.email.to} em ${moment(item.email.at)}` : item.email?.message],
  ].filter(([, value]) => value)
  return <div className="developer-trap-details">
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <h4>O que aconteceu</h4>
    <ul>{item.events.map((event, index) => <li key={index}>{moment(event.at)} · {event.text} <code>{event.method} {event.url}</code>{event.login && <> · CPF <code>{event.login.cpf || '—'}</code>, senha <code>{event.login.password || '—'}</code></>}</li>)}</ul>
    {item.hits > 0 && <><h4>Tentativas depois do bloqueio ({item.hits})</h4><ul>{item.lastHits.map((hit, index) => <li key={index}>{moment(hit.at)} <code>{hit.method} {hit.url}</code></li>)}</ul></>}
    <h4>Pedidos anteriores deste IP</h4>
    {d.previous?.length ? <ul>{d.previous.map((entry, index) => <li key={index}>{moment(entry.at)} <code>{entry.method} {entry.url}</code></li>)}</ul> : <p>Nenhum desde que o servidor foi iniciado.</p>}
    <h4>Cabeçalhos</h4>
    <dl>{d.headers.map(([name, value]) => <div key={name}><dt><code>{name}</code></dt><dd>{value}</dd></div>)}</dl>
  </div>
}

export default function DeveloperSecurityTraps({ refreshKey }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(''), [open, setOpen] = useState(null)
  const load = useCallback(() => payableRequest('/developer/security-traps').then((result) => { setData(result); setError('') }).catch((caught) => setError(caught.message)), [])
  useEffect(() => { load() }, [load, refreshKey])
  async function unblock(item) {
    setBusy(item.id); setError('')
    try { setData(await payableRequest(`/developer/security-traps/${encodeURIComponent(item.id)}/unblock`, 'POST')) } catch (caught) { setError(caught.message) } finally { setBusy('') }
  }
  const blockedNow = data?.items.filter((item) => item.active).length || 0
  return <section className="developer-section" aria-labelledby="developer-traps-title">
    <div className="developer-section-heading"><h2 id="developer-traps-title">Iscas de segurança</h2>{blockedNow > 0 && <span className="developer-outdated-count"><ShieldAlert size={13} aria-hidden="true" />{blockedNow} {blockedNow === 1 ? 'IP bloqueado' : 'IPs bloqueados'}</span>}</div>
    {data && <p className="developer-update-note">
      Arquivos-isca: {data.files.map((file, index) => <span key={file}>{index ? ', ' : ''}<code>{file}</code></span>)}. Quem abre um deles, ou usa as credenciais falsas que eles contêm, é bloqueado por {data.blockDays} dias em todo o portal.{' '}
      {data.alertEmail ? `Alertas por e-mail para ${data.alertEmail}${data.mailReady ? '.' : ', mas o SMTP não está configurado.'}` : 'O e-mail de alerta não está configurado (SECURITY_ALERT_EMAIL).'}
      {data.safe.length > 0 && ` Nunca bloqueados: ${data.safe.join(', ')}.`}
    </p>}
    {error && <p className="admin-tool-error" role="alert">{error}</p>}
    {!data && !error && <p className="developer-empty" role="status">Carregando...</p>}
    {data?.items.length === 0 && <p className="developer-empty">Nenhuma isca acionada.</p>}
    {data?.items.length > 0 && <div className="developer-table-wrap"><table className="developer-table developer-trap-table"><thead><tr><th>Data</th><th>IP</th><th>O que aconteceu</th><th>Situação</th><th>E-mail</th><th><span className="sr-only">Ações</span></th></tr></thead>
      <tbody>{data.items.map((item) => {
        const state = situation(item), expanded = open === item.id
        return [<tr key={item.id}>
          <td data-label="Data">{moment(item.createdAt)}</td>
          <td data-label="IP"><code>{item.ip}</code></td>
          <td data-label="O que aconteceu">{item.events[0]?.text}{item.events.length > 1 && <small> e mais {item.events.length - 1}</small>}{item.details.signs?.some((sign) => sign.startsWith('Agente de IA')) && <small className="developer-tone--bad">{item.details.signs.find((sign) => sign.startsWith('Agente de IA'))}</small>}</td>
          <td data-label="Situação" className={state.tone ? `developer-tone--${state.tone}` : undefined}>{state.text}{item.hits > 0 && <small>{item.hits} {item.hits === 1 ? 'tentativa' : 'tentativas'} depois</small>}</td>
          <td data-label="E-mail">{mailText[item.email?.status] || '—'}</td>
          <td data-label="Ações" className="developer-trap-actions">
            <button type="button" className="admin-tool-button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : item.id)}>{expanded ? 'Ocultar detalhes' : 'Detalhes'}</button>
            {item.active && <button type="button" className="admin-tool-button" disabled={Boolean(busy)} onClick={() => unblock(item)}>{busy === item.id ? 'Desbloqueando...' : 'Desbloquear'}</button>}
          </td>
        </tr>, expanded && <tr key={`${item.id}-details`} className="developer-trap-row"><td colSpan={6}><Details item={item} /></td></tr>]
      })}</tbody></table></div>}
  </section>
}
