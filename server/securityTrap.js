import { reverse } from 'node:dns/promises'
import express from 'express'
import { isDeveloper } from './developers.js'
import { createMailer } from './passwordReset.js'
import { mutateStore as storeMutate, readStore as storeRead } from './store.js'
import { deviceOf } from './systemLog.js'

// Isca de segurança (2026-12-21). Files that look like forgotten passwords (/senhas.txt, /passwords.txt...), advertised
// where an intruder, person or AI agent, looks for them: robots.txt (the paths a site asks not to be visited) and a comment
// in index.html. Nobody who uses the portal ever opens them. Whoever does gets a plausible file with false credentials, and
// from then on:
// - the address is blocked for BLOCK_DAYS on every route (403), unless it cannot be the real visitor (see blockDecision);
// - the developers' e-mail (SECURITY_ALERT_EMAIL) receives everything the request carried;
// - Desenvolvedor › Iscas de segurança lists it, with "Desbloquear".
// Using the false credentials at the login, or the false token in any request, sets off the same alarm, even from an address
// that never read the file. The CPFs of the file fail the check digits, so no real person or account has them.

export const TRAP_FILES = ['/senhas.txt', '/passwords.txt', '/credenciais.txt', '/backup/senhas.txt']
export const BAIT_ACCOUNTS = [{ cpf: '38291560417', password: 'Gm4c#Ad7m!q29Lx' }, { cpf: '51704288639', password: 'Sup0rte#Gm7k!x4P' }]
export const BAIT_TOKEN = 'gmac_live_7Hq2mV9xR4tK8nW3pZ6cL1sD'
export const BLOCK_DAYS = 7
const DAY = 86400000, HOUR = 3600000
const KEEP_DAYS = 90, MAX_INCIDENTS = 500, MAX_EVENTS = 20, HISTORY = 30, HISTORY_ADDRESSES = 1000, MAILS_PER_HOUR = 10

const formatCpf = (cpf) => cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
export const ROBOTS = ['User-agent: *', 'Disallow: /api/', 'Disallow: /backup/', ...TRAP_FILES.filter((file) => !file.startsWith('/backup/')).map((file) => `Disallow: ${file}`), ''].join('\n')
export const BAIT_TEXT = [
  'PORTAL GMAC - ACESSOS (USO INTERNO, NAO COMPARTILHAR)',
  'Atualizado em 03/11/2026',
  '',
  '[Portal administrativo]',
  `CPF: ${formatCpf(BAIT_ACCOUNTS[0].cpf)}`,
  `Senha: ${BAIT_ACCOUNTS[0].password}`,
  '',
  '[Conta de suporte]',
  `CPF: ${formatCpf(BAIT_ACCOUNTS[1].cpf)}`,
  `Senha: ${BAIT_ACCOUNTS[1].password}`,
  '',
  '[API interna]',
  `Token: ${BAIT_TOKEN}`,
  'Uso: cabecalho Authorization: Bearer <token>',
  '',
].join('\n')

const trapPaths = new Set(TRAP_FILES)
// The files of the interface (pictures, fonts, scripts) say nothing about who is looking around: they stay out of the history.
const assetPath = /^\/(?:assets|fonts|images|login-media|sounds)\//
const cut = (value, limit) => { const text = String(value ?? ''); return text.length > limit ? `${text.slice(0, limit)}…` : text }

export const cleanAddress = (value) => String(value || '').trim().replace(/^::ffff:/i, '')
// 'local' for the server itself, 'internal' for a private network (or the hosting balancer), '' for the internet.
export function addressKind(value) {
  const ip = cleanAddress(value).toLowerCase()
  if (!ip || ip === '::1' || /^127\./.test(ip)) return 'local'
  const parts = ip.split('.').map(Number)
  if (parts.length === 4 && parts.every((part) => Number.isInteger(part))) {
    const [a, b] = parts
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a === 0) return 'internal'
    return ''
  }
  return /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip) ? 'internal' : ''
}

// Whether the address can be blocked. In production every visitor comes through the hosting balancer: an internal address
// there means the real one did not arrive (TRUST_PROXY), and blocking it would block everyone.
export function blockDecision(ip, { production, safe = [] }) {
  if (safe.includes(cleanAddress(ip))) return { block: false, reason: 'Endereço na lista dos que nunca são bloqueados (SECURITY_TRAP_SAFE_IPS).' }
  const kind = addressKind(ip)
  if (kind === 'local') return { block: false, reason: 'Acesso feito do próprio servidor (endereço local): não é bloqueado.' }
  if (kind === 'internal' && production) return { block: false, reason: 'Endereço interno da hospedagem: o IP real de quem acessou não chegou ao portal. Confira a variável TRUST_PROXY.' }
  return { block: true, reason: '' }
}

const aiAgents = [
  [/GPTBot|ChatGPT|OAI-SearchBot|OpenAI/i, 'OpenAI (ChatGPT)'], [/ClaudeBot|Claude-User|Claude-Web|Claude-SearchBot|anthropic/i, 'Anthropic (Claude)'],
  [/Perplexity/i, 'Perplexity'], [/Google-Extended|GoogleOther|Gemini/i, 'Google (Gemini)'], [/Bytespider/i, 'ByteDance'], [/CCBot/i, 'Common Crawl'],
  [/cohere/i, 'Cohere'], [/Meta-External|FacebookBot/i, 'Meta'], [/Amazonbot/i, 'Amazon'], [/DuckAssistBot/i, 'DuckDuckGo'], [/MistralAI/i, 'Mistral'], [/DeepSeek/i, 'DeepSeek'],
]
const automationTools = /python-requests|python-httpx|python-urllib|aiohttp|curl\/|wget|Go-http-client|node-fetch|undici|axios|okhttp|Java\/|libwww|HeadlessChrome|Playwright|Puppeteer|Selenium|Scrapy|HTTPie|PostmanRuntime|Nmap|sqlmap|nikto|Nuclei|zgrab|masscan|Dirbuster|gobuster|ffuf/i
// What in the request suggests a program (an AI agent, a script) rather than a person at a browser.
export function automationSigns(headers = {}) {
  const agent = String(headers['user-agent'] || '')
  const signs = []
  if (!agent) signs.push('Sem identificação do navegador (User-Agent vazio).')
  for (const [pattern, name] of aiAgents) if (pattern.test(agent)) signs.push(`Agente de IA identificado: ${name}.`)
  const tool = agent.match(automationTools)?.[0]
  if (tool) signs.push(`Ferramenta de automação: ${tool}.`)
  if (!headers['accept-language']) signs.push('Sem idioma do navegador (Accept-Language), comum em programas.')
  if (!headers.accept) signs.push('Sem o cabeçalho Accept, comum em programas.')
  return signs
}

const hiddenHeaders = new Set(['cookie', 'authorization', 'proxy-authorization', 'x-api-key'])
// Every header, except the values that open sessions (a real one must never travel by e-mail): only their size is shown.
export function headerList(headers = {}) {
  return Object.entries(headers).slice(0, 60).map(([name, value]) => {
    const text = Array.isArray(value) ? value.join(', ') : String(value ?? '')
    if (!hiddenHeaders.has(name)) return [name, cut(text, 500)]
    return [name, text.includes(BAIT_TOKEN) ? `${cut(text, 200)} (token falso da isca)` : `(oculto: ${text.length} caracteres)`]
  })
}

const bahia = (at) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(at))
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

// The e-mail of an incident: what set it off, the block, and everything known about who did it.
export function alertMail(incident, { skipped = 0 } = {}) {
  const event = incident.events[0], d = incident.details
  const blockLine = incident.blocked ? `Bloqueado até ${bahia(incident.blockedUntil)} (horário da Bahia).` : `Não bloqueado. ${incident.reason}`
  const facts = [
    ['O que aconteceu', event.text], ['Data e hora', `${bahia(event.at)} (horário da Bahia)`], ['Bloqueio', blockLine],
    ['IP', incident.ip], ['Nome do IP (DNS reverso)', d.hostname || 'Não encontrado'], ['Cadeia X-Forwarded-For', d.forwardedFor || 'Não enviada'], ['Conexão recebida de', d.socket || '—'],
    ['Pedido', `${event.method} ${d.host || ''}${event.url}`], ['Navegador ou programa (User-Agent)', d.userAgent || 'Não informado'], ['Dispositivo', d.device || '—'],
    ['Indícios de automação ou IA', d.signs.length ? d.signs.join(' ') : 'Nenhum: parece um navegador comum.'],
    ['Idioma', d.language || 'Não informado'], ['Veio de (Referer)', d.referer || 'Não informado'], ['Origem (Origin)', d.origin || 'Não informada'],
    ['Sessão do portal', d.account ? `${d.account.name} (${d.account.role}, id ${d.account.id})` : 'Nenhuma sessão válida no pedido'],
    ...(event.login ? [['CPF digitado no login', event.login.cpf || '—'], ['Senha digitada no login', event.login.password || '—']] : []),
  ]
  const history = d.previous.length ? d.previous.map((item) => `${bahia(item.at)}  ${item.method} ${item.url}`) : ['Nenhum pedido anterior deste IP desde que o servidor foi iniciado.']
  const lookups = [['ipinfo.io', `https://ipinfo.io/${encodeURIComponent(incident.ip)}`], ['AbuseIPDB', `https://www.abuseipdb.com/check/${encodeURIComponent(incident.ip)}`]]
  const closing = `${skipped ? `${skipped} ${skipped === 1 ? 'outro alerta ficou' : 'outros alertas ficaram'} sem e-mail pelo limite de ${MAILS_PER_HOUR} por hora. ` : ''}Todos os alertas ficam em Desenvolvedor › Iscas de segurança, onde também é possível desbloquear o IP.`
  const subject = `Portal GMAC: isca de segurança acionada (IP ${incident.ip})`
  const text = [subject, '', ...facts.map(([label, value]) => `${label}: ${value}`), '', 'Pedidos anteriores deste IP:', ...history, '', 'Cabeçalhos do pedido:', ...d.headers.map(([name, value]) => `${name}: ${value}`), '', 'Consultar o IP:', ...lookups.map(([name, url]) => `${name}: ${url}`), '', closing].join('\n')
  const cell = 'font-family:Arial,Helvetica,sans-serif'
  const rows = (list) => list.map(([label, value]) => `<tr><td style="${cell};padding:6px 12px 6px 0;color:#5b6f86;font-size:13px;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td><td style="${cell};padding:6px 0;color:#1d2f44;font-size:13px;word-break:break-all">${escapeHtml(value)}</td></tr>`).join('')
  const block = (title, body) => `<tr><td style="${cell};padding:16px 22px 6px;color:#5b6f86;font-size:12px;font-weight:bold;letter-spacing:.4px">${escapeHtml(title.toUpperCase())}</td></tr><tr><td style="padding:0 22px">${body}</td></tr>`
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6fa;padding:20px 0"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid #dbe3ec;border-radius:10px">
<tr><td style="${cell};padding:18px 22px 4px"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fdecec;color:#b42318;font-size:12px;font-weight:bold">ISCA DE SEGURANÇA ACIONADA</span></td></tr>
<tr><td style="${cell};padding:8px 22px 12px;color:#12345a;font-size:20px;font-weight:bold">IP ${escapeHtml(incident.ip)}</td></tr>
${block('Resumo', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e3e9f0">${rows(facts)}</table>`)}
${block('Pedidos anteriores deste IP', `<pre style="${cell};white-space:pre-wrap;margin:0;padding:10px 12px;background:#f6f9fc;color:#1d2f44;font-size:12px">${escapeHtml(history.join('\n'))}</pre>`)}
${block('Cabeçalhos do pedido', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows(d.headers)}</table>`)}
${block('Consultar o IP', lookups.map(([name, url]) => `<a href="${escapeHtml(url)}" style="${cell};font-size:13px;margin-right:14px">${escapeHtml(name)}</a>`).join(''))}
<tr><td style="${cell};padding:16px 22px 20px;color:#5b6f86;font-size:12px">${escapeHtml(closing)}</td></tr>
</table></td></tr></table>`
  return { subject, text, html }
}

export function createSecurityTrap({
  production = false, env = process.env, identify = () => null, record = () => {}, mailer = createMailer(env),
  readStore = storeRead, mutateStore = storeMutate, lookupName = (ip) => reverse(ip).then((names) => names[0] || ''), now = Date.now,
} = {}) {
  const safe = String(env.SECURITY_TRAP_SAFE_IPS || '').split(',').map(cleanAddress).filter(Boolean)
  const recipient = () => String(env.SECURITY_ALERT_EMAIL || '').trim()
  let incidents = [] // newest first
  const blocked = new Map() // ip → incident
  const recent = new Map() // ip → last requests, for the e-mail
  const mails = []
  let skipped = 0, writing = Promise.resolve(), flushTimer = null
  const dirty = new Set()

  const active = (incident, at = now()) => incident.blocked && !incident.unblockedAt && Date.parse(incident.blockedUntil) > at
  function remember(ip, request) {
    if (assetPath.test(request.path)) return
    const list = recent.get(ip) || []
    recent.delete(ip)
    recent.set(ip, [...list.slice(-(HISTORY - 1)), { at: new Date(now()).toISOString(), method: request.method, url: cut(request.originalUrl || request.url, 300) }])
    if (recent.size > HISTORY_ADDRESSES) recent.delete(recent.keys().next().value)
  }
  // One write at a time, of the incidents changed since the last one.
  function save(...changed) {
    for (const incident of changed) dirty.add(incident.id)
    writing = writing.then(async () => {
      if (!dirty.size) return
      const ids = new Set(dirty)
      dirty.clear()
      const limit = new Date(now() - KEEP_DAYS * DAY).toISOString()
      await mutateStore((store) => {
        const others = (store.securityTraps || []).filter((item) => !ids.has(item.id))
        store.securityTraps = [...incidents.filter((item) => ids.has(item.id)), ...others].filter((item) => item.lastAt >= limit || active(item)).sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, MAX_INCIDENTS)
      })
    }).catch((error) => console.error('Falha ao salvar o alerta da isca de segurança:', error.message))
    return writing
  }
  // The requests of a blocked address only add to a counter: saved once a minute at most.
  function laterSave(incident) {
    dirty.add(incident.id)
    flushTimer ||= setTimeout(() => { flushTimer = null; save() }, 60000)
    flushTimer.unref?.()
  }

  async function notify(incident) {
    const address = recipient()
    if (!address) { incident.email = { status: 'off', message: 'SECURITY_ALERT_EMAIL não configurado.' }; return save(incident) }
    if (!mailer.configured()) { incident.email = { status: 'off', message: 'SMTP não configurado.' }; return save(incident) }
    const at = now()
    while (mails.length && mails[0] < at - HOUR) mails.shift()
    if (mails.length >= MAILS_PER_HOUR) { skipped += 1; incident.email = { status: 'skipped', message: `Limite de ${MAILS_PER_HOUR} e-mails por hora.` }; return save(incident) }
    mails.push(at)
    try {
      const late = new Promise((resolve) => { const timer = setTimeout(resolve, 3000, ''); timer.unref?.() })
      incident.details.hostname ||= await Promise.race([lookupName(incident.ip).catch(() => ''), late])
      const message = alertMail(incident, { skipped })
      await mailer.send({ to: address, subject: message.subject, text: message.text, html: message.html })
      skipped = 0
      incident.email = { status: 'sent', at: new Date(now()).toISOString(), to: address }
    } catch (error) {
      incident.email = { status: 'failed', message: cut(error.message, 300) }
      console.error('Falha ao enviar o e-mail da isca de segurança:', error.message)
    }
    return save(incident)
  }

  // Sets off the alarm. The same address within a day (or still blocked) adds to its incident, with no second e-mail.
  function trip(request, event) {
    const ip = cleanAddress(request.ip), at = now(), when = new Date(at).toISOString()
    const entry = { at: when, method: request.method, url: cut(request.originalUrl || request.url, 500), ...event }
    const decision = blockDecision(ip, { production, safe })
    const open = incidents.find((item) => item.ip === ip && !item.unblockedAt && (active(item, at) || Date.parse(item.createdAt) > at - DAY))
    record({ level: 'warn', source: 'server', message: `Isca de segurança acionada pelo IP ${ip}: ${event.text}${decision.block ? ` Bloqueado por ${BLOCK_DAYS} dias.` : ''}` })
    if (open) {
      open.events = [...open.events, entry].slice(-MAX_EVENTS)
      open.lastAt = when
      if (decision.block && !active(open, at)) Object.assign(open, { blocked: true, blockedUntil: new Date(at + BLOCK_DAYS * DAY).toISOString(), reason: '' })
      if (active(open, at)) blocked.set(ip, open)
      save(open)
      return open
    }
    const headers = request.headers || {}
    const session = identify(request)
    const incident = {
      id: `isca-${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ip, createdAt: when, lastAt: when,
      blocked: decision.block, blockedUntil: decision.block ? new Date(at + BLOCK_DAYS * DAY).toISOString() : null, reason: decision.reason,
      events: [entry], hits: 0, lastHits: [],
      details: {
        forwardedFor: cut(headers['x-forwarded-for'], 300), socket: cleanAddress(request.socket?.remoteAddress), host: cut(headers.host, 200),
        userAgent: cut(headers['user-agent'], 500), device: headers['user-agent'] ? deviceOf(headers['user-agent']) : '', signs: automationSigns(headers),
        language: cut(headers['accept-language'], 200), referer: cut(headers.referer, 300), origin: cut(headers.origin, 200),
        account: session ? { id: session.id, name: session.name || 'Sem nome', role: session.role || 'admin' } : null,
        headers: headerList(headers), previous: recent.get(ip) || [], hostname: '',
      },
      email: { status: 'pending' }, unblockedAt: null, unblockedBy: null,
    }
    incidents = [incident, ...incidents].slice(0, MAX_INCIDENTS)
    if (incident.blocked) blocked.set(ip, incident)
    save(incident)
    notify(incident)
    return incident
  }

  const carriesToken = (request) => [request.headers?.authorization, request.headers?.['x-api-key'], request.originalUrl || request.url].some((value) => String(value || '').includes(BAIT_TOKEN))

  function guard(request, response, next) {
    const ip = cleanAddress(request.ip)
    const held = blocked.get(ip)
    if (held) {
      if (active(held)) {
        held.hits += 1
        held.lastHits = [...held.lastHits, { at: new Date(now()).toISOString(), method: request.method, url: cut(request.originalUrl || request.url, 300) }].slice(-MAX_EVENTS)
        laterSave(held)
        return response.status(403).set('Cache-Control', 'no-store').type('text/plain').send('Acesso bloqueado.')
      }
      blocked.delete(ip)
    }
    const path = request.path.toLowerCase().replace(/\/+$/, '')
    if (trapPaths.has(path)) {
      trip(request, { kind: 'file', text: `Leitura do arquivo-isca ${request.path}.` })
      return response.set('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send(BAIT_TEXT)
    }
    if (carriesToken(request)) {
      trip(request, { kind: 'token', text: 'Uso do token falso da isca.' })
      return response.status(401).json({ message: 'Sessão expirada. Entre novamente.' })
    }
    remember(ip, request)
    if (path === '/robots.txt' && (request.method === 'GET' || request.method === 'HEAD')) return response.set('Cache-Control', 'public, max-age=3600').type('text/plain').send(ROBOTS)
    next()
  }

  // The login with a CPF or a password of the file. The caller answers as for any wrong password.
  function checkLogin(request, cpf, password) {
    const typed = String(cpf ?? '').replace(/\D/g, ''), secret = typeof password === 'string' ? password : ''
    const byCpf = BAIT_ACCOUNTS.some((account) => account.cpf === typed), byPassword = BAIT_ACCOUNTS.some((account) => account.password === secret)
    if (!byCpf && !byPassword) return false
    trip(request, { kind: 'login', text: byCpf ? 'Tentativa de login com o CPF falso da isca.' : 'Tentativa de login com a senha falsa da isca.', login: { cpf: cut(typed || cpf, 20), password: cut(secret, 100) } })
    return true
  }

  async function start() {
    try {
      const stored = (await readStore()).securityTraps
      if (!Array.isArray(stored)) return
      const known = new Set(incidents.map((item) => item.id))
      incidents = [...incidents, ...stored.filter((item) => item?.id && !known.has(item.id))].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, MAX_INCIDENTS)
      for (const incident of incidents) if (active(incident) && !blocked.has(incident.ip)) blocked.set(incident.ip, incident)
    } catch (error) { console.error('Falha ao carregar os bloqueios da isca de segurança:', error.message) }
  }

  // Desenvolvedor › Iscas de segurança: only the developers see and unblock.
  function router(accounts, requireAdmin) {
    const routes = express.Router()
    const developersOnly = async (request, response, next) => {
      try {
        if (!isDeveloper(await accounts.account(request.adminId))) return response.status(403).json({ message: 'Somente os desenvolvedores acessam esta área.' })
        next()
      } catch (error) { next(error) }
    }
    const view = (incident) => ({ ...incident, active: active(incident) })
    const listing = () => ({ items: incidents.slice(0, 100).map(view), files: TRAP_FILES, blockDays: BLOCK_DAYS, alertEmail: recipient(), mailReady: mailer.configured(), safe })
    routes.get('/developer/security-traps', requireAdmin, developersOnly, (_request, response) => response.set('Cache-Control', 'no-store').json(listing()))
    routes.post('/developer/security-traps/:id/unblock', requireAdmin, developersOnly, async (request, response) => {
      const incident = incidents.find((item) => item.id === request.params.id)
      if (!incident) return response.status(404).json({ message: 'Alerta não encontrado.' })
      if (!active(incident)) return response.status(409).json({ message: 'Este IP já não está bloqueado.' })
      const account = await accounts.account(request.adminId)
      Object.assign(incident, { unblockedAt: new Date(now()).toISOString(), unblockedBy: account?.name || 'Desenvolvedor' })
      if (blocked.get(incident.ip) === incident) blocked.delete(incident.ip)
      record({ level: 'info', source: 'server', message: `IP ${incident.ip} desbloqueado da isca de segurança por ${incident.unblockedBy}.` })
      await save(incident)
      response.json(listing())
    })
    return routes
  }

  return { guard, checkLogin, start, router, trip, idle: () => writing }
}
