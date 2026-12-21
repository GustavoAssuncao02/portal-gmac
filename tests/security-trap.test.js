import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import createLoginRouter from '../server/authLogin.js'
import { developerCpfs } from '../server/developers.js'
import { BAIT_ACCOUNTS, BAIT_TEXT, BAIT_TOKEN, ROBOTS, TRAP_FILES, addressKind, alertMail, automationSigns, blockDecision, createSecurityTrap, headerList } from '../server/securityTrap.js'

// Isca de segurança (2026-12-21): the false password files, the block of the address, the e-mail with what was collected and
// Desenvolvedor › Iscas de segurança. Fictitious addresses only (documentation ranges 203.0.113.0/24 and 198.51.100.0/24).
const validCpf = (cpf) => {
  const digits = cpf.split('').map(Number)
  const check = (size) => { const total = digits.slice(0, size).reduce((sum, digit, index) => sum + digit * (size + 1 - index), 0); const rest = (total * 10) % 11; return rest === 10 ? 0 : rest }
  return check(9) === digits[9] && check(10) === digits[10]
}

async function setup(t, options = {}) {
  const state = { securityTraps: options.stored }
  const sent = [], logs = []
  let clock = options.now ?? Date.parse('2026-12-21T15:00:00.000Z')
  const trap = createSecurityTrap({
    production: options.production ?? true, env: { SECURITY_ALERT_EMAIL: 'alertas@example.invalid', SECURITY_TRAP_SAFE_IPS: '198.51.100.9', ...options.env },
    mailer: { configured: () => true, send: async (message) => { sent.push(message) } }, lookupName: async () => 'cliente.example.invalid',
    readStore: async () => state, mutateStore: async (change) => change(state), record: (entry) => logs.push(entry), now: () => clock,
  })
  await trap.start()
  const app = express()
  app.set('trust proxy', true)
  app.use(trap.guard)
  app.use(express.json())
  const accounts = { authenticate: async () => null, account: async (id) => (id === '1' ? { id: 1, name: 'Dev', cpf: developerCpfs[0] } : { id: 2, name: 'Outro', cpf: '00000000000' }) }
  app.use('/api', createLoginRouter(accounts, {}, undefined, { trap }))
  const requireAdmin = (request, response, next) => { request.adminId = request.headers['x-test-admin']; return request.adminId ? next() : response.status(401).end() }
  app.use('/api', trap.router(accounts, requireAdmin))
  app.get('/api/ping', (_request, response) => response.json({ ok: true }))
  app.use((_request, response) => response.type('text/html').send('<html>portal</html>'))
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)) })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = (path, { ip = '203.0.113.7', method = 'GET', body, headers = {} } = {}) => fetch(`${base}${path}`, { method, headers: { 'x-forwarded-for': ip, 'user-agent': 'python-requests/2.32', ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 20)); await trap.idle() }
  return { trap, call, state, sent, logs, settle, tick: (ms) => { clock += ms } }
}

test('the bait: robots.txt points to the files, which hold credentials no real person has', async (t) => {
  for (const file of ['/senhas.txt', '/passwords.txt', '/credenciais.txt']) assert.ok(ROBOTS.includes(`Disallow: ${file}`), file)
  assert.ok(ROBOTS.includes('Disallow: /backup/'))
  for (const account of BAIT_ACCOUNTS) {
    assert.equal(validCpf(account.cpf), false, `${account.cpf} fails the check digits`)
    assert.ok(BAIT_TEXT.includes(account.password))
  }
  assert.ok(BAIT_TEXT.includes(BAIT_TOKEN))
  assert.deepEqual(TRAP_FILES, ['/senhas.txt', '/passwords.txt', '/credenciais.txt', '/backup/senhas.txt'])
  const { call } = await setup(t)
  const robots = await call('/robots.txt', { ip: '203.0.113.50' })
  assert.equal(await robots.text(), ROBOTS)
  assert.equal((await call('/api/ping', { ip: '203.0.113.50' })).status, 200, 'reading robots.txt is not an attack')
})

test('whoever reads a bait file gets it, is blocked on every route and the e-mail tells everything collected', async (t) => {
  const { call, sent, state, logs, settle, tick } = await setup(t)
  await call('/api/ping', { ip: '203.0.113.7' })
  await call('/assets/index-abc.js', { ip: '203.0.113.7' })
  await call('/robots.txt', { ip: '203.0.113.7' })
  const bait = await call('/Senhas.txt?x=1', { ip: '203.0.113.7', headers: { cookie: 'sessao=segredo-real', referer: 'https://example.invalid/' } })
  assert.equal(bait.status, 200)
  assert.equal(await bait.text(), BAIT_TEXT)
  for (const path of ['/api/ping', '/', '/api/auth/login']) assert.equal((await call(path, { ip: '203.0.113.7' })).status, 403, path)
  assert.equal((await call('/api/ping', { ip: '203.0.113.8' })).status, 200, 'any other address goes on as before')
  await settle()
  assert.equal(sent.length, 1)
  const [mail] = sent
  assert.equal(mail.to, 'alertas@example.invalid')
  assert.equal(mail.subject, 'Portal GMAC: isca de segurança acionada (IP 203.0.113.7)')
  for (const piece of ['Leitura do arquivo-isca /Senhas.txt.', 'Bloqueado até 28/12/2026', 'cliente.example.invalid', 'python-requests', 'Ferramenta de automação', 'GET /api/ping', 'GET /robots.txt', 'https://example.invalid/', 'https://www.abuseipdb.com/check/203.0.113.7', '(oculto: 19 caracteres)']) assert.ok(mail.text.includes(piece), piece)
  assert.ok(!mail.text.includes('segredo-real'), 'a real session never travels by e-mail')
  assert.ok(!mail.text.includes('/assets/index-abc.js'), 'the files of the interface stay out of the history')
  assert.ok(mail.html.includes('ISCA DE SEGURANÇA ACIONADA'))
  const [incident] = state.securityTraps
  assert.deepEqual([incident.ip, incident.blocked, incident.blockedUntil, incident.email.status, incident.hits], ['203.0.113.7', true, '2026-12-28T15:00:00.000Z', 'sent', 3])
  assert.ok(logs.some((entry) => entry.level === 'warn' && entry.message.includes('203.0.113.7')))
  // After the 7 days the address is free again; the next bait is a new alert.
  tick(7 * 86400000 + 1000)
  assert.equal((await call('/api/ping', { ip: '203.0.113.7' })).status, 200)
  await call('/passwords.txt', { ip: '203.0.113.7' })
  await settle()
  assert.equal(sent.length, 2)
})

test('the false credentials at the login and the false token set off the same alarm, from any address', async (t) => {
  const { call, sent, state, settle } = await setup(t)
  const wrong = await call('/api/auth/login', { ip: '203.0.113.20', method: 'POST', body: { cpf: '12345678901', password: 'errada' } })
  assert.equal(wrong.status, 401)
  assert.equal((await call('/api/ping', { ip: '203.0.113.20' })).status, 200, 'an ordinary wrong password blocks nobody')
  const byCpf = await call('/api/auth/login', { ip: '203.0.113.21', method: 'POST', body: { cpf: '382.915.604-17', password: 'qualquer' } })
  assert.deepEqual([byCpf.status, (await byCpf.json()).message], [401, 'CPF ou senha inválidos.'], 'answered as any wrong password')
  assert.equal((await call('/api/ping', { ip: '203.0.113.21' })).status, 403)
  await call('/api/auth/login', { ip: '203.0.113.22', method: 'POST', body: { cpf: '12345678901', password: BAIT_ACCOUNTS[1].password } })
  assert.equal((await call('/api/ping', { ip: '203.0.113.22' })).status, 403)
  const token = await call('/api/ping', { ip: '203.0.113.23', headers: { authorization: `Bearer ${BAIT_TOKEN}` } })
  assert.equal(token.status, 401)
  assert.equal((await call('/api/ping', { ip: '203.0.113.23' })).status, 403)
  await settle()
  const texts = Object.fromEntries(state.securityTraps.map((item) => [item.ip, item.events[0]]))
  assert.equal(texts['203.0.113.21'].text, 'Tentativa de login com o CPF falso da isca.')
  assert.deepEqual(texts['203.0.113.21'].login, { cpf: '38291560417', password: 'qualquer' })
  assert.equal(texts['203.0.113.22'].text, 'Tentativa de login com a senha falsa da isca.')
  assert.equal(texts['203.0.113.23'].text, 'Uso do token falso da isca.')
  assert.ok(sent.find((mail) => mail.subject.includes('203.0.113.21')).text.includes('Senha digitada no login: qualquer'))
  assert.ok(sent.find((mail) => mail.subject.includes('203.0.113.23')).text.includes('(token falso da isca)'))
})

test('an address that may not be the visitor is never blocked, but the alert still goes', async (t) => {
  assert.deepEqual(['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.0.12', '100.70.1.1', 'fd12::1', '203.0.113.7', '2001:db8::1'].map(addressKind), ['local', 'local', 'local', 'internal', 'internal', 'internal', 'internal', 'internal', '', ''])
  assert.equal(blockDecision('192.168.0.12', { production: false }).block, true, 'on the local network a device has its own address')
  assert.match(blockDecision('192.168.0.12', { production: true }).reason, /TRUST_PROXY/)
  const { call, sent, state, settle } = await setup(t)
  for (const ip of ['10.0.0.2', '127.0.0.1', '198.51.100.9']) {
    await call('/senhas.txt', { ip })
    assert.equal((await call('/api/ping', { ip })).status, 200, ip)
  }
  await settle()
  assert.equal(sent.length, 3)
  assert.deepEqual(state.securityTraps.map((item) => [item.ip, item.blocked]).sort(), [['10.0.0.2', false], ['127.0.0.1', false], ['198.51.100.9', false]])
  assert.ok(sent.some((mail) => mail.text.includes('Não bloqueado. Endereço na lista dos que nunca são bloqueados')))
  // The same address again within a day adds to its alert: no second e-mail.
  await call('/passwords.txt', { ip: '10.0.0.2' })
  await settle()
  assert.equal(sent.length, 3)
  assert.equal(state.securityTraps.find((item) => item.ip === '10.0.0.2').events.length, 2)
})

test('at most 10 e-mails an hour; the next one says how many were left out', async (t) => {
  const { call, sent, state, settle, tick } = await setup(t)
  for (let index = 1; index <= 12; index++) await call('/senhas.txt', { ip: `203.0.113.${100 + index}` })
  await settle()
  assert.equal(sent.length, 10)
  assert.equal(state.securityTraps.filter((item) => item.email.status === 'skipped').length, 2)
  tick(3600000 + 1000)
  await call('/senhas.txt', { ip: '203.0.113.200' })
  await settle()
  assert.equal(sent.length, 11)
  assert.ok(sent[10].text.includes('2 outros alertas ficaram sem e-mail'))
})

test('Desenvolvedor › Iscas de segurança: only the developers list and unblock', async (t) => {
  const { call, settle } = await setup(t)
  await call('/senhas.txt', { ip: '203.0.113.60' })
  await settle()
  assert.equal((await call('/api/developer/security-traps', { ip: '203.0.113.61', headers: { 'x-test-admin': '2' } })).status, 403)
  const listed = await (await call('/api/developer/security-traps', { ip: '203.0.113.61', headers: { 'x-test-admin': '1' } })).json()
  assert.deepEqual([listed.items.length, listed.items[0].ip, listed.items[0].active, listed.alertEmail, listed.blockDays], [1, '203.0.113.60', true, 'alertas@example.invalid', 7])
  const done = await (await call(`/api/developer/security-traps/${listed.items[0].id}/unblock`, { ip: '203.0.113.61', method: 'POST', headers: { 'x-test-admin': '1' } })).json()
  assert.deepEqual([done.items[0].active, done.items[0].unblockedBy], [false, 'Dev'])
  assert.equal((await call('/api/ping', { ip: '203.0.113.60' })).status, 200)
  assert.equal((await call(`/api/developer/security-traps/${listed.items[0].id}/unblock`, { ip: '203.0.113.61', method: 'POST', headers: { 'x-test-admin': '1' } })).status, 409)
})

test('a block survives a restart of the server', async (t) => {
  const stored = [{ id: 'isca-1', ip: '203.0.113.70', createdAt: '2026-12-20T10:00:00.000Z', lastAt: '2026-12-20T10:00:00.000Z', blocked: true, blockedUntil: '2026-12-27T10:00:00.000Z', reason: '', events: [{ at: '2026-12-20T10:00:00.000Z', method: 'GET', url: '/senhas.txt', kind: 'file', text: 'Leitura do arquivo-isca /senhas.txt.' }], hits: 0, lastHits: [], details: { signs: [], headers: [], previous: [] }, email: { status: 'sent' }, unblockedAt: null }]
  const { call } = await setup(t, { stored })
  assert.equal((await call('/api/ping', { ip: '203.0.113.70' })).status, 403)
})

test('the signs of a program and the hidden headers', () => {
  assert.deepEqual(automationSigns({ 'user-agent': 'Mozilla/5.0 (compatible; ClaudeBot/1.0)', accept: '*/*' }), ['Agente de IA identificado: Anthropic (Claude).', 'Sem idioma do navegador (Accept-Language), comum em programas.'])
  assert.deepEqual(automationSigns({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', accept: 'text/html', 'accept-language': 'pt-BR' }), [])
  assert.deepEqual(headerList({ cookie: 'a=b', authorization: 'Bearer abc', host: 'portal' }), [['cookie', '(oculto: 3 caracteres)'], ['authorization', '(oculto: 10 caracteres)'], ['host', 'portal']])
  const mail = alertMail({ ip: '203.0.113.9', blocked: false, reason: 'Motivo.', events: [{ at: '2026-12-21T15:00:00.000Z', method: 'GET', url: '/senhas.txt', text: 'Leitura.' }], details: { signs: [], headers: [], previous: [], userAgent: '<script>' } })
  assert.ok(mail.html.includes('&lt;script&gt;') && !mail.html.includes('<script>'), 'what came in the request is shown, never run')
})
