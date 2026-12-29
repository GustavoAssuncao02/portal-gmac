import express from 'express'
import bcrypt from 'bcryptjs'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readStore, mutateStore } from './offers.js'
import { storePool } from './store.js'
import { notificationDefaults, notificationOptions, notificationSoundDefault, notesPreferenceDefaults, validNotificationSound } from './notificationRules.js'
import { dueNoticeDays } from './noteRules.js'
import { proposalNoticeDayKeys, proposalNoticeDefaults, proposalNoticeSwitches, validProposalNoticeDays } from './proposalDeadlineRules.js'
import { employeeRecords, isStaff, staffAccountId } from './employeeAccess.js'
import { clientContactKinds, clientRequesters } from './requesters.js'
import { recordPasswordChange } from './passwordReset.js'
import { actorOf, recordRegistryChange } from './registryHistory.js'
import { preRegisteredClientIds } from './sitePreRegistration.js'
import { blockedMessage, createLoginThrottle } from './loginThrottle.js'
import { paymentDaysValue } from './clientPaymentTerm.js'
import { cityOfCnpj } from './fiscalCatalog.js'
import { normalizeHomeLayout, validHomeLayout } from './homeWidgets.js'
import { isDefaultMenu, menuOrder, validMenuOrder } from './menuOrder.js'

const sessions = new Map()
const safe = ({ id, name, birthDate, cpf, email, createdAt, role, panelAccount }) => ({ id, name, birthDate, cpf, email, createdAt, role: role || 'admin', ...(panelAccount ? { panelAccount: true } : {}) })
const digits = (value) => String(value || '').replace(/\D/g, '')
const fail = (status, message) => { const error = new Error(message); error.status = status; throw error }
// Login com um CPF desconhecido faz uma comparação bcrypt contra este hash fixo, para a resposta levar quase o mesmo tempo
// de uma senha errada de uma conta real: o tempo nunca revela se um CPF está cadastrado. O valor não corresponde a senha alguma.
const timingHash = bcrypt.hashSync('gmac-timing-equalizer', 12)
// Notices that come off for everybody and on for the CPFs of a list in the server environment (comma separated: the
// repository is public): the Prazo para enviar a proposta (TCK-0012, PROPOSAL_DEADLINE_NOTICE_CPFS) and Ofertas recusadas
// (2026-11-29, OPEN_OFFER_DEFAULT_CPFS: whoever registers the offers for the team passes the refusals on to the clients).
// Etiquetas aprovadas (2026-12-29) follows the same list: that person generates the PDF of the etiqueta and sends it.
const listedCpf = (account, list) => {
  const own = digits(account?.cpf)
  return own.length === 11 && String(list || '').split(',').map((item) => digits(item)).includes(own)
}
export const proposalNoticesOnByDefault = (account, env = process.env) => listedCpf(account, env.PROPOSAL_DEADLINE_NOTICE_CPFS)
export const rejectedOffersOnByDefault = (account, env = process.env) => listedCpf(account, env.OPEN_OFFER_DEFAULT_CPFS)
const officeSwitches = ['rejectedOffers', 'labelApproved']
const cpfDefaultSwitches = (account) => [...(proposalNoticesOnByDefault(account) ? proposalNoticeSwitches : []), ...(rejectedOffersOnByDefault(account) ? officeSwitches : [])]
// Those accounts keep the switches they never touched written as on, so every reading of their settings (the bell
// included, which knows only the id) sees them on. Returns whether something was written.
const unseeded = (store, account) => {
  const keys = cpfDefaultSwitches(account)
  if (!keys.length) return []
  const preference = store.adminNotificationPreferences?.find((item) => String(item.userId) === String(account.id))
  return keys.filter((key) => preference?.[key] === undefined)
}
export const proposalNoticeSeedNeeded = (store, persons) => persons.some((person) => unseeded(store, person).length > 0)
export function seedProposalNoticeDefaults(store, persons) {
  let written = false
  for (const person of persons) {
    const keys = unseeded(store, person)
    if (!keys.length) continue
    store.adminNotificationPreferences ||= []
    let preference = store.adminNotificationPreferences.find((item) => String(item.userId) === String(person.id))
    if (!preference) { preference = { userId: person.id }; store.adminNotificationPreferences.push(preference) }
    for (const key of keys) preference[key] = true
    written = true
  }
  return written
}
// `account` (optional, with its CPF): for the default of the notices of the Prazo para enviar a proposta.
export function notificationSettings(store, userId, account = null) {
  const preference = store.adminNotificationPreferences?.find((item) => String(item.userId) === String(userId))
  return { payableReminderDays: preference?.payableReminderDays ?? 3, receivableReminderDays: preference?.receivableReminderDays ?? 3, sound: validNotificationSound(preference?.sound) ? preference.sound : notificationSoundDefault, emailNotifications: preference?.emailNotifications !== false, ...Object.fromEntries(notificationOptions.map(([key]) => [key,preference?.[key] ?? notificationDefaults[key]])), ...Object.fromEntries(['notesButton', 'notesNotifications', 'notesDueReminder'].map((key) => [key, preference?.[key] ?? notesPreferenceDefaults[key]])), notesDueDays: dueNoticeDays.includes(preference?.notesDueDays) ? preference.notesDueDays : notesPreferenceDefaults.notesDueDays,
    // Ofertas recusadas e Etiquetas aprovadas: on for the CPFs of OPEN_OFFER_DEFAULT_CPFS until the person changes them.
    ...(rejectedOffersOnByDefault(account) ? Object.fromEntries(officeSwitches.filter((key) => preference?.[key] === undefined).map((key) => [key, true])) : {}),
    // Prazo para enviar a proposta (TCK-0012): 1º e 2º aviso (dias antes) e o aviso no dia do vencimento.
    ...proposalSettings(preference, proposalNoticeDefaults(proposalNoticesOnByDefault(account))) }
}
function proposalSettings(preference, defaults) {
  return { ...Object.fromEntries(proposalNoticeSwitches.map((key) => [key, preference?.[key] ?? defaults[key]])),
    ...Object.fromEntries(proposalNoticeDayKeys.map((key) => [key, validProposalNoticeDays(preference?.[key]) ? preference[key] : defaults[key]])) }
}
// "Notificações do sistema por e-mail": false when the account turned off the e-mails the system sends by itself.
export const wantsEmail = (store, userId) => notificationSettings(store, userId).emailNotifications
export function appearanceSettings(store, userId) {
  const preference = store.adminAppearancePreferences?.find((item) => String(item.userId) === String(userId))
  return { theme: ['dark', 'black'].includes(preference?.theme) ? preference.theme : 'light', fontSize: ['small', 'large'].includes(preference?.fontSize) ? preference.fontSize : 'default', fontFamily: ['system', 'verdana', 'tahoma', 'inter', 'roboto', 'open-sans', 'montserrat', 'source-sans-3'].includes(preference?.fontFamily) ? preference.fontFamily : 'default', menuStyle: preference?.menuStyle === 'flyout' ? 'flyout' : 'classic' }
}
// A ordem do menu lateral of the account (Configurações › Menu lateral), or the default one (see menuOrder.js).
export function menuOrderSettings(store, userId) {
  const saved = store.adminMenuOrders?.find((item) => String(item.userId) === String(userId))
  return menuOrder(saved)
}
// Início personalizado: the layout saved by the account, or the default one while it has none (see homeWidgets.js).
export function homeLayoutSettings(store, userId, role) {
  const saved = store.adminHomeLayouts?.find((item) => String(item.userId) === String(userId))
  return { layout: normalizeHomeLayout(saved ? saved.layout : null, role), customized: Boolean(saved) }
}
// Administrator logins last 12 hours and survive a restart of the API: each one is a row of admin_sessions, which keeps
// only a hash of the token. This process keeps a copy of the open ones (`sessions`, by hash) to check every request
// without a query; the copy is loaded when the API starts (loadAdminSessions) and every login and revocation writes
// both. One API process is assumed, as for the request limit. Without the database (some tests) only the copy exists.
const SESSION_MS = 12 * 3600000
const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex')
let sessionTable = null
function sessionDatabase() {
  let pool
  try { pool = storePool() } catch { return null }
  sessionTable ||= pool.query(`CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_key VARCHAR(64) NOT NULL,
    user_id VARCHAR(80) NOT NULL,
    user_name VARCHAR(200) NULL,
    role VARCHAR(20) NOT NULL,
    expires_at BIGINT NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY admin_sessions_user (user_key),
    KEY admin_sessions_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).then(() => pool, (error) => { sessionTable = null; throw error })
  return sessionTable
}
export async function loadAdminSessions() {
  const database = sessionDatabase()
  if (!database) return 0
  const pool = await database
  await pool.query('DELETE FROM admin_sessions WHERE expires_at < ?', [Date.now()])
  const [rows] = await pool.query('SELECT token_hash, user_id, user_name, role, expires_at FROM admin_sessions')
  sessions.clear()
  // The id keeps its type (a number for administrators, text for administrative employees).
  for (const row of rows) sessions.set(row.token_hash, { id: JSON.parse(row.user_id), name: row.user_name ?? undefined, role: row.role, expires: Number(row.expires_at) })
  return rows.length
}
export async function issueAdminToken(user) {
  const now = Date.now()
  for (const [key, session] of sessions) if (session.expires < now) sessions.delete(key)
  const token = randomUUID()
  const session = { id: user.id, name: user.name, role: user.role || 'admin', expires: now + SESSION_MS }
  const database = sessionDatabase()
  if (database) {
    const pool = await database
    await pool.query('DELETE FROM admin_sessions WHERE expires_at < ?', [now])
    await pool.query('INSERT INTO admin_sessions (token_hash, user_key, user_id, user_name, role, expires_at) VALUES (?, ?, ?, ?, ?, ?)', [tokenHash(token), String(user.id), JSON.stringify(user.id ?? null), user.name ?? null, session.role, session.expires])
  }
  sessions.set(tokenHash(token), session)
  return token
}
// Leaving ("Sair") ends this login only.
export async function endAdminSession(token) {
  sessions.delete(tokenHash(token))
  const database = sessionDatabase()
  if (database) await (await database).query('DELETE FROM admin_sessions WHERE token_hash = ?', [tokenHash(token)])
}
export async function revokeAccountSessions(id) {
  for (const [key, session] of sessions) if (String(session.id) === String(id)) sessions.delete(key)
  const database = sessionDatabase()
  if (database) await (await database).query('DELETE FROM admin_sessions WHERE user_key = ?', [String(id)])
}
export function adminIdentity(request) {
  const token = String(request.headers.authorization || '').replace(/^Bearer /, '')
  const session = token ? sessions.get(tokenHash(token)) : null
  return session && session.expires >= Date.now() ? { ...session, token } : null
}
export function requireAdmin(request, response, next) {
  const session = adminIdentity(request)
  if (!session || session.expires < Date.now()) return response.status(401).json({ message: 'Entre novamente como administrador.' })
  request.adminId = session.id
  request.adminName = session.name
  request.adminRole = session.role
  request.adminToken = session.token
  next()
}

// Administrative employees keep the finance steps embedded in other screens (OS costs and completion, stock purchases),
// but not the Gestão Financeira screens themselves. Express matches routes without regard to case (/api/DRE reaches
// /dre), so these patterns ignore case too: otherwise an upper-case letter in the address would skip the block.
const financeArea = /^\/(payables|receivables|classifications|account-groups|dre|dre-adjustments|bank-statements|ai-reconciliations|finance-export|received-invoices|settlement-lots|credit-cards)(\/|$)/i
const staffFinanceRoutes = [['GET', /^\/payables(\/cards)?$/i], ['POST', /^\/payables(\/uploads)?$/i], ['GET', /^\/payables\/order-costs\/[^/]+$/i], ['GET', /^\/receivables\/order\/[^/]+$/i], ['POST', /^\/receivables$/i]]
export function restrictStaffFinance(request, response, next) {
  if (!financeArea.test(request.path) || adminIdentity(request)?.role !== 'staff') return next()
  if (staffFinanceRoutes.some(([method, route]) => request.method === method && route.test(request.path))) return next()
  response.status(403).json({ message: 'Seu acesso não inclui a Gestão Financeira.' })
}

export function createAccountService(pool, env = process.env) {
  async function admins(privateFields = false) {
    let rows
    if (pool) [rows] = await pool.execute(`SELECT id, name, DATE_FORMAT(birth_date, '%Y-%m-%d') AS birthDate, cpf, email, created_at AS createdAt${privateFields ? ', password_hash AS passwordHash' : ''} FROM users WHERE role = 'admin' ORDER BY name`)
    else {
      const store = await readStore()
      rows = store.admins || []
      if (env.DEMO_ADMIN_CPF && env.DEMO_ADMIN_PASSWORD) rows = [{ id: 0, name: store.demoAdmin?.name || env.DEMO_ADMIN_NAME?.trim() || 'Administrador de demonstração', cpf: digits(env.DEMO_ADMIN_CPF), ...store.demoAdmin }, ...rows]
    }
    return privateFields ? rows : rows.map(safe)
  }
  async function staff() {
    return (await employeeRecords(pool)).filter((item) => isStaff(item) && item.active !== false).map((item) => ({ ...item, id: staffAccountId(item.id), employeeId: item.id, role: 'staff' }))
  }
  // Everyone who signs in with CPF and password: administrators first, then administrative employees.
  async function accounts() {
    return [...await admins(true), ...await staff()]
  }
  async function account(id) {
    const user = (await accounts()).find((item) => String(item.id) === String(id))
    return user ? safe(user) : null
  }
  // The account of a CPF (administrator or active administrative employee): the test login enters it without password,
  // and "Esqueci minha senha" sends the code to its e-mail.
  async function accountByCpf(cpf) {
    const user = (await accounts()).find((item) => digits(item.cpf) === digits(cpf))
    return user ? safe(user) : null
  }
  // A senha definida ou alterada vira sempre um hash bcrypt (updateAccount/save). O DEMO_ADMIN_PASSWORD serve só como
  // bootstrap da conta local principal (id 0) enquanto ela ainda não tem hash: comparação de tempo constante e nunca com
  // valor em branco, para não vazar o tempo da comparação nem aceitar senha vazia.
  const plainMatches = (left, right) => {
    const a = createHash('sha256').update(String(left)).digest(), b = createHash('sha256').update(String(right)).digest()
    return timingSafeEqual(a, b)
  }
  const passwordMatches = async (user, password) => user.passwordHash
    ? bcrypt.compare(password, user.passwordHash)
    : user.id === 0 && Boolean(env.DEMO_ADMIN_PASSWORD) && plainMatches(password, env.DEMO_ADMIN_PASSWORD)
  async function authenticate(cpf, password) {
    const matching = (await accounts()).filter((item) => digits(item.cpf) === cpf)
    for (const user of matching) if (await passwordMatches(user, password)) return safe(user)
    // Nenhuma conta acima gastou uma comparação bcrypt (CPF desconhecido, ou só a conta local sem hash): gasta uma mesmo
    // assim, para uma senha errada e um CPF inexistente levarem quase o mesmo tempo (sem revelar quem tem conta).
    if (!matching.some((user) => user.passwordHash)) await bcrypt.compare(String(password ?? ''), timingHash)
    return null
  }
  async function updateAccount(id, fields) {
    const current = (await accounts()).find((item) => String(item.id) === String(id))
    if (!current) fail(404, 'Conta não encontrada.')
    if (!String(fields.name || '').trim()) fail(400, 'Informe seu nome.')
    if (!await passwordMatches(current, fields.currentPassword || '')) fail(403, 'Senha atual incorreta.')
    if (fields.password && (typeof fields.password !== 'string' || fields.password.length < 6 || fields.password.length > 72)) fail(400, 'A nova senha deve ter entre 6 e 72 caracteres.')
    const changes = { name: fields.name.trim().slice(0, 120), ...(fields.password ? { passwordHash: await bcrypt.hash(fields.password, 12) } : {}) }
    if (current.role === 'staff') {
      if (pool) await pool.execute('UPDATE employees SET name = ?, password_hash = ? WHERE id = ?', [changes.name, changes.passwordHash || current.passwordHash, current.employeeId])
      else await mutateStore((store) => { Object.assign(store.employees.find((item) => String(item.id) === String(current.employeeId)), changes) })
    } else if (pool) await pool.execute('UPDATE users SET name = ?, password_hash = ? WHERE id = ? AND role = \'admin\'', [changes.name, changes.passwordHash || current.passwordHash, id])
    else await mutateStore((store) => {
      if (Number(id) === 0) store.demoAdmin = { ...store.demoAdmin, ...changes }
      else Object.assign(store.admins.find((item) => String(item.id) === String(id)), changes)
    })
    if (fields.password) await revokeAccountSessions(id)
    return safe({ ...current, ...changes })
  }
  // "Esqueci minha senha": the code sent to the e-mail stands for the current password. Ends every open session.
  async function setPassword(id, password) {
    const current = (await accounts()).find((item) => String(item.id) === String(id))
    if (!current) fail(404, 'Conta não encontrada.')
    if (typeof password !== 'string' || password.length < 6 || password.length > 72) fail(400, 'A nova senha deve ter entre 6 e 72 caracteres.')
    const passwordHash = await bcrypt.hash(password, 12)
    if (current.role === 'staff') {
      if (pool) await pool.execute('UPDATE employees SET password_hash = ? WHERE id = ?', [passwordHash, current.employeeId])
      else await mutateStore((store) => { Object.assign(store.employees.find((item) => String(item.id) === String(current.employeeId)), { passwordHash }) })
    } else if (pool) await pool.execute("UPDATE users SET password_hash = ? WHERE id = ? AND role = 'admin'", [passwordHash, id])
    else await mutateStore((store) => {
      if (Number(id) === 0) store.demoAdmin = { ...store.demoAdmin, passwordHash }
      else Object.assign(store.admins.find((item) => String(item.id) === String(id)), { passwordHash })
    })
    await revokeAccountSessions(id)
    return safe(current)
  }
  // The free note of a client was added later: databases created before get the column once (existing clients stay blank).
  // If the database user cannot change tables (common on shared hosting), the clients keep working without the note and
  // the server logs how to add the column by hand. Resolves to whether the column exists.
  // The e-mail of a client became optional (the customer list has none): the column is made nullable the same way.
  let notesColumn = null
  const ensureClientNotes = () => notesColumn ||= (async () => {
    try {
      const [email] = await pool.execute("SELECT IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'email'")
      if (email[0]?.nullable === 'NO') await pool.execute('ALTER TABLE clients MODIFY email VARCHAR(160) NULL')
    } catch (error) { console.error(`O e-mail dos clientes continua obrigatório no banco (${error.code || error.message}). Rode no banco: ALTER TABLE clients MODIFY email VARCHAR(160) NULL`) }
    try {
      const [columns] = await pool.execute("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'notes'")
      if (columns.length) return true
      try { await pool.execute('ALTER TABLE clients ADD COLUMN notes VARCHAR(1000) NULL') } catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error }
      return true
    } catch (error) {
      console.error(`A observação dos clientes ficará indisponível: não foi possível criar a coluna (${error.code || error.message}). Rode no banco: ALTER TABLE clients ADD COLUMN notes VARCHAR(1000) NULL`)
      return false
    }
  })()
  // The payment term in days (server/clientPaymentTerm.js) came later too: the column is added the same way.
  let paymentColumn = null
  const ensureClientPaymentDays = () => paymentColumn ||= (async () => {
    try {
      const [columns] = await pool.execute("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'payment_days'")
      if (columns.length) return true
      try { await pool.execute('ALTER TABLE clients ADD COLUMN payment_days SMALLINT UNSIGNED NULL') } catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error }
      return true
    } catch (error) {
      console.error(`O prazo de pagamento dos clientes ficará indisponível: não foi possível criar a coluna (${error.code || error.message}). Rode no banco: ALTER TABLE clients ADD COLUMN payment_days SMALLINT UNSIGNED NULL`)
      return false
    }
  })()
  // Cidade / UF (TCK-0013), shown to tell apart branches with the same name: the column is added the same way.
  let cityColumn = null
  const ensureClientCity = () => cityColumn ||= (async () => {
    try {
      const [columns] = await pool.execute("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'city'")
      if (columns.length) return true
      try { await pool.execute('ALTER TABLE clients ADD COLUMN city VARCHAR(120) NULL') } catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error }
      return true
    } catch (error) {
      console.error(`A cidade dos clientes ficará indisponível: não foi possível criar a coluna (${error.code || error.message}). Rode no banco: ALTER TABLE clients ADD COLUMN city VARCHAR(120) NULL`)
      return false
    }
  })()
  async function clients() {
    if (pool) {
      const notes = await ensureClientNotes(), payment = await ensureClientPaymentDays(), city = await ensureClientCity()
      const [rows] = await pool.execute(`SELECT id, name, document_type AS documentType, document, email, ${notes ? "COALESCE(notes, '')" : "''"} AS notes, ${payment ? 'payment_days' : 'NULL'} AS paymentDays, ${city ? "COALESCE(city, '')" : "''"} AS city, created_at AS createdAt FROM clients ORDER BY name`)
      return rows
    }
    return (await readStore()).clients || []
  }
  // Who wants to know that a client was saved (clientCities.js fills the city of a client saved without one).
  const clientListeners = []
  const onClientSaved = (listener) => { clientListeners.push(listener) }
  // Cidade / UF found by the CNPJ (clientCities.js): only a client still without a city gets it (a person may have typed
  // one meanwhile). The history of Cadastros shows it as done by the system.
  async function setClientCity(id, city) {
    const value = String(city || '').trim().slice(0, 120)
    const current = (await clients()).find((item) => String(item.id) === String(id))
    if (!value || !current || String(current.city || '').trim()) return false
    const change = { registry: 'clients', recordId: id, type: 'edited', before: registryView('clients', current), after: registryView('clients', { ...current, city: value }), note: 'Cidade / UF preenchida pela consulta do CNPJ.' }
    if (pool) {
      if (!await ensureClientCity()) return false
      const [result] = await pool.execute("UPDATE clients SET city = ? WHERE id = ? AND (city IS NULL OR city = '')", [value, id])
      if (!result.affectedRows) return false
      await recordHistory(change)
      return true
    }
    return mutateStore((store) => {
      const row = (store.clients || []).find((item) => String(item.id) === String(id))
      if (!row || String(row.city || '').trim()) return false
      row.city = value
      recordRegistryChange(store, change)
      return true
    })
  }
  // What the history of Cadastros shows of a client or an administrator (never the password).
  // The client or administrator is already saved in its own table: a failure to record the history is logged, not raised.
  const recordHistory = (change) => mutateStore((store) => recordRegistryChange(store, change)).catch((error) => console.error('Falha ao registrar o histórico do cadastro:', error.message))
  const registryView = (kind, row) => row && (kind === 'clients'
    ? { name: row.name, documentType: row.documentType, document: row.document, email: row.email || '', notes: row.notes || '', paymentDays: row.paymentDays ? String(row.paymentDays) : '', city: row.city || '' }
    : { name: row.name, cpf: row.cpf, email: row.email || '', birthDate: row.birthDate || '' })
  // `audit`: who saved ({ actor }) and, when the change came from elsewhere, why ({ note }).
  async function save(kind, id, body, audit = {}) {
    const name = String(body.name || '').trim().slice(0, 120)
    const isClient = kind === 'clients'
    // A client may have no e-mail (stored as NULL, so several blanks do not collide in the unique index); administrators need one.
    const email = String(body.email || '').trim().slice(0, 160) || (isClient ? null : '')
    if (!name || (email || !isClient) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Informe nome e e-mail válidos.')
    const fields = isClient ? { name, email, documentType: body.documentType, document: digits(body.document), notes: String(body.notes ?? '').trim().slice(0, 1000) } : { name, email, birthDate: body.birthDate, cpf: digits(body.cpf) }
    if (isClient ? !['cnpj', 'cpf'].includes(fields.documentType) || fields.document.length !== (fields.documentType === 'cnpj' ? 14 : 11) : !/^\d{11}$/.test(fields.cpf) || !/^\d{4}-\d{2}-\d{2}$/.test(fields.birthDate || '')) fail(400, 'Confira documento e data de nascimento.')
    const rows = isClient ? await clients() : await admins(true)
    const current = id == null ? null : rows.find((item) => String(item.id) === String(id))
    if (id != null && !current) fail(404, 'Cadastro não encontrado.')
    if (!isClient && Number(id) === 0 && id != null) fail(409, 'Edite esta conta em Configurações.')
    // A save that does not send the term (an older screen, another part of the portal) keeps the registered one.
    if (isClient) fields.paymentDays = Object.hasOwn(body, 'paymentDays') ? paymentDaysValue(body.paymentDays) : current?.paymentDays ?? null
    if (isClient) fields.city = Object.hasOwn(body, 'city') ? String(body.city ?? '').trim().slice(0, 120) : current?.city || ''
    if (!isClient && (!id || body.password)) {
      if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 72) fail(400, 'A senha deve ter entre 6 e 72 caracteres.')
      fields.passwordHash = await bcrypt.hash(body.password, 12)
    }
    if (rows.some((item) => String(item.id) !== String(id) && (email && item.email === email || (isClient ? item.document === fields.document : digits(item.cpf) === fields.cpf)))) fail(409, 'Documento ou e-mail já cadastrado.')
    // History of Cadastros: in MySQL it is recorded after the save; without MySQL the registration lives in the store and
    // its history goes in the same change.
    const historyOf = (saved) => ({ registry: kind, recordId: saved.id, type: current ? 'edited' : 'created', actor: audit.actor, before: registryView(kind, current), after: registryView(kind, saved), note: audit.note || '', extra: !isClient && current && body.password ? [{ field: 'password', before: '', after: '' }] : [] })
    let item
    if (pool) {
      const table = isClient ? 'clients' : 'users'
      const notes = isClient && await ensureClientNotes(), payment = isClient && await ensureClientPaymentDays(), city = isClient && await ensureClientCity()
      const columns = isClient ? ['name', 'email', 'document_type', 'document', ...(notes ? ['notes'] : []), ...(payment ? ['payment_days'] : []), ...(city ? ['city'] : [])] : ['name', 'email', 'birth_date', 'cpf', 'password_hash']
      const values = isClient ? [name, email, fields.documentType, fields.document, ...(notes ? [fields.notes || null] : []), ...(payment ? [fields.paymentDays] : []), ...(city ? [fields.city || null] : [])] : [name, email, fields.birthDate, fields.cpf, fields.passwordHash || current.passwordHash]
      if (id == null) {
        const [result] = await pool.execute(`INSERT INTO ${table} (${columns.join(', ')}${isClient ? '' : ', role'}) VALUES (${columns.map(() => '?').join(', ')}${isClient ? '' : ", 'admin'"})`, values)
        item = { id: result.insertId, ...fields }
      } else {
        await pool.execute(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ?${isClient ? '' : " AND role = 'admin'"}`, [...values, id])
        item = { ...current, ...fields }
      }
    } else item = await mutateStore((store) => {
      store[kind] ||= []
      if (id != null) {
        const row = store[kind].find((entry) => String(entry.id) === String(id))
        Object.assign(row, fields)
        recordRegistryChange(store, historyOf(row))
        return row
      }
      const row = { id: isClient ? randomUUID() : Math.max(0, ...store.admins.map((entry) => Number(entry.id) || 0)) + 1, ...fields, createdAt: new Date().toISOString() }
      if (store[kind].some((entry) => email && entry.email === email || (isClient ? entry.document === fields.document : entry.cpf === fields.cpf))) fail(409, 'Cadastro duplicado.')
      store[kind].push(row)
      recordRegistryChange(store, historyOf(row))
      return row
    })
    if (!isClient && body.password && id != null) await revokeAccountSessions(id)
    if (pool) await recordHistory(historyOf(item))
    if (isClient) for (const listener of clientListeners) listener(item)
    return isClient ? item : safe(item)
  }
  async function remove(kind, id, audit = {}) {
    if (kind === 'admins' && String(id) === '0') fail(409, 'A conta local principal não pode ser excluída.')
    const current = (kind === 'clients' ? await clients() : await admins()).find((item) => String(item.id) === String(id))
    if (kind === 'clients') {
      const store = await readStore()
      for (const [contacts, { singular, plural, screen }] of Object.entries(clientContactKinds)) {
        const count = clientRequesters(store, id, contacts)
        if (count) fail(409, `Este cliente tem ${count} ${count === 1 ? `${singular} vinculado` : `${plural} vinculados`}. Exclua ou troque o cliente deles em Cadastros > ${screen} antes de excluir.`)
      }
    }
    if (pool) {
      const [result] = await pool.execute(kind === 'clients' ? 'DELETE FROM clients WHERE id = ?' : "DELETE FROM users WHERE id = ? AND role = 'admin'", [id])
      if (!result.affectedRows) fail(404, 'Cadastro não encontrado.')
    } else await mutateStore((store) => {
      const index = (store[kind] || []).findIndex((item) => String(item.id) === String(id))
      if (index < 0) fail(404, 'Cadastro não encontrado.')
      store[kind].splice(index, 1)
      if (current) recordRegistryChange(store, { registry: kind, recordId: id, type: 'deleted', actor: audit.actor, before: registryView(kind, current) })
      if (kind === 'admins' && store.adminNotificationPreferences) store.adminNotificationPreferences = store.adminNotificationPreferences.filter((item) => String(item.userId) !== String(id))
      if (kind === 'admins' && store.adminHomeLayouts) store.adminHomeLayouts = store.adminHomeLayouts.filter((item) => String(item.userId) !== String(id))
    })
    if (pool && kind === 'admins') await mutateStore((store) => {
      if (store.adminNotificationPreferences) store.adminNotificationPreferences = store.adminNotificationPreferences.filter((item) => String(item.userId) !== String(id))
      if (store.adminHomeLayouts) store.adminHomeLayouts = store.adminHomeLayouts.filter((item) => String(item.userId) !== String(id))
    })
    if (kind === 'admins') await revokeAccountSessions(id)
    if (pool && current) await recordHistory({ registry: kind, recordId: id, type: 'deleted', actor: audit.actor, before: registryView(kind, current) })
  }
  async function getNotificationSettings(id) {
    const own = await account(id)
    if (!own) fail(404, 'Conta não encontrada.')
    return notificationSettings(await readStore(), id, own)
  }
  async function updateNotificationSettings(id, fields) {
    // The switches of Anotações e Tarefas are saved like the bell options: true or false.
    const keys = [...notificationOptions.map(([key]) => key), 'notesButton', 'notesNotifications', 'notesDueReminder', ...proposalNoticeSwitches]
    if (!fields || fields.payableReminderDays === undefined && fields.receivableReminderDays === undefined && fields.sound === undefined && fields.emailNotifications === undefined && fields.notesDueDays === undefined && ![...keys, ...proposalNoticeDayKeys].some((key) => fields[key] !== undefined)) fail(400, 'Informe uma preferencia de notificacoes.')
    if (fields.notesDueDays !== undefined && !dueNoticeDays.includes(fields.notesDueDays)) fail(400, 'Escolha 1, 2, 3, 5 ou 7 dias antes.')
    if (proposalNoticeDayKeys.some((key) => fields[key] !== undefined && !validProposalNoticeDays(fields[key]))) fail(400, 'Escolha de 1 a 30 dias antes do prazo para enviar a proposta.')
    for (const key of ['payableReminderDays', 'receivableReminderDays']) if (fields[key] !== undefined && ![3, 5, 7, 'never'].includes(fields[key])) fail(400, 'Escolha 3, 5, 7 dias ou nunca.')
    if ([...keys, 'emailNotifications'].some((key) => fields[key] !== undefined && typeof fields[key] !== 'boolean')) fail(400, 'Informe verdadeiro ou falso para as notificacoes.')
    if (fields.sound !== undefined && !validNotificationSound(fields.sound)) fail(400, 'Escolha um dos sons de notificação ou desligue o som.')
    const own = await account(id)
    if (!own) fail(404, 'Conta não encontrada.')
    return mutateStore((store) => {
      seedProposalNoticeDefaults(store, [own])
      store.adminNotificationPreferences ||= []
      let preference = store.adminNotificationPreferences.find((item) => String(item.userId) === String(id))
      if (!preference) { preference = { userId: id }; store.adminNotificationPreferences.push(preference) }
      if (fields.payableReminderDays !== undefined) preference.payableReminderDays = fields.payableReminderDays
      if (fields.receivableReminderDays !== undefined) preference.receivableReminderDays = fields.receivableReminderDays
      if (fields.sound !== undefined) preference.sound = fields.sound
      if (fields.emailNotifications !== undefined) preference.emailNotifications = fields.emailNotifications
      for (const key of keys) if (fields[key] !== undefined) preference[key] = fields[key]
      if (fields.notesDueDays !== undefined) preference.notesDueDays = fields.notesDueDays
      for (const key of proposalNoticeDayKeys) if (fields[key] !== undefined) preference[key] = fields[key]
      return notificationSettings(store, id, own)
    })
  }
  async function getAppearanceSettings(id) {
    if (!await account(id)) fail(404, 'Conta não encontrada.')
    return appearanceSettings(await readStore(), id)
  }
  async function updateAppearanceSettings(id, fields) {
    if (fields?.theme === undefined && fields?.fontSize === undefined && fields?.fontFamily === undefined && fields?.menuStyle === undefined) fail(400, 'Informe uma preferência de aparência.')
    if (fields.theme !== undefined && !['light', 'dark', 'black'].includes(fields.theme)) fail(400, 'Escolha o modo claro, escuro ou escuro intenso.')
    if (fields.fontSize !== undefined && !['small', 'default', 'large'].includes(fields.fontSize)) fail(400, 'Escolha a fonte pequena, padrão ou grande.')
    if (fields.fontFamily !== undefined && !['default', 'system', 'verdana', 'tahoma', 'inter', 'roboto', 'open-sans', 'montserrat', 'source-sans-3'].includes(fields.fontFamily)) fail(400, 'Escolha uma das fontes disponíveis.')
    if (fields.menuStyle !== undefined && !['classic', 'flyout'].includes(fields.menuStyle)) fail(400, 'Escolha o menu lateral Clássico ou Flyout menu.')
    await getAppearanceSettings(id)
    return mutateStore((store) => {
      store.adminAppearancePreferences ||= []
      let preference = store.adminAppearancePreferences.find((item) => String(item.userId) === String(id))
      if (!preference) { preference = { userId: id }; store.adminAppearancePreferences.push(preference) }
      if (fields.theme !== undefined) preference.theme = fields.theme
      if (fields.fontSize !== undefined) preference.fontSize = fields.fontSize
      if (fields.fontFamily !== undefined) preference.fontFamily = fields.fontFamily
      if (fields.menuStyle !== undefined) preference.menuStyle = fields.menuStyle
      return appearanceSettings(store, id)
    })
  }
  async function getHomeLayout(id, role) {
    if (!await account(id)) fail(404, 'Conta não encontrada.')
    return homeLayoutSettings(await readStore(), id, role)
  }
  // `layout: null` goes back to the default home screen (Restaurar padrão).
  async function updateHomeLayout(id, role, fields) {
    const layout = fields?.layout
    if (layout !== null && !validHomeLayout(layout, role)) fail(400, 'Layout do Início inválido. Atualize a página e tente novamente.')
    if (!await account(id)) fail(404, 'Conta não encontrada.')
    return mutateStore((store) => {
      store.adminHomeLayouts = (store.adminHomeLayouts || []).filter((item) => String(item.userId) !== String(id))
      if (layout !== null) store.adminHomeLayouts.push({ userId: id, layout: layout.map(({ id: widget, w, h, period }) => ({ id: widget, w, h, ...(period !== undefined ? { period } : {}) })), updatedAt: new Date().toISOString() })
      return homeLayoutSettings(store, id, role)
    })
  }
  async function getMenuOrder(id) {
    if (!await account(id)) fail(404, 'Conta não encontrada.')
    return menuOrderSettings(await readStore(), id)
  }
  // The default order is not kept: the account then follows the menu of the portal as it is.
  async function updateMenuOrder(id, fields) {
    const order = validMenuOrder(fields)
    if (!order) fail(400, 'Ordem do menu inválida. Atualize a página e tente novamente.')
    if (!await account(id)) fail(404, 'Conta não encontrada.')
    return mutateStore((store) => {
      store.adminMenuOrders = (store.adminMenuOrders || []).filter((item) => String(item.userId) !== String(id))
      if (!isDefaultMenu(order)) store.adminMenuOrders.push({ userId: id, ...order, updatedAt: new Date().toISOString() })
      return menuOrderSettings(store, id)
    })
  }
  // Everyone who signs in to the administrative portal (administrators and administrative employees), without the
  // password: the people an annotation or task can be shared with (Anotações e Tarefas).
  async function people() {
    return (await accounts()).map(safe)
  }
  return { admins, clients, account, accountByCpf, people, authenticate, updateAccount, setPassword, getNotificationSettings, updateNotificationSettings, getAppearanceSettings, updateAppearanceSettings, getHomeLayout, updateHomeLayout, getMenuOrder, updateMenuOrder, setClientCity, onClientSaved, save, remove }
}

export function createAccountsRouter(service, { userActivity } = {}) {
  const router = express.Router()
  router.use(['/admins', '/clients', '/account', '/auth/logout', '/auth/session'], requireAdmin)
  // Administrative employees see the list of administrators, but only an administrator session (the role kept by the
  // server, never one sent by the browser) creates, edits or deletes one: otherwise an employee could create an
  // administrator or set the password or e-mail of one and sign in with it, Gestão Financeira included.
  const onlyAdministrators = (request, response, next) => request.adminRole === 'admin' ? next() : response.status(403).json({ message: 'Somente administradores criam, alteram ou excluem administradores.' })
  router.get('/auth/session', async (request, response, next) => {
    try {
      const user = await service.account(request.adminId)
      if (!user) return response.status(401).json({ message: 'Entre novamente como administrador.' })
      response.json({ user })
    } catch (error) { next(error) }
  })
  router.post('/auth/logout', async (request, response, next) => {
    try { await endAdminSession(request.adminToken); response.json({ ok: true }) } catch (error) { next(error) }
  })
  router.get('/account/notifications', async (request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json({ settings: await service.getNotificationSettings(request.adminId) }) } catch (error) { next(error) }
  })
  router.patch('/account/notifications', async (request, response, next) => {
    try { response.json({ settings: await service.updateNotificationSettings(request.adminId, request.body) }) } catch (error) { next(error) }
  })
  router.get('/account/appearance', async (request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json({ settings: await service.getAppearanceSettings(request.adminId) }) } catch (error) { next(error) }
  })
  router.patch('/account/appearance', async (request, response, next) => {
    try { response.json({ settings: await service.updateAppearanceSettings(request.adminId, request.body) }) } catch (error) { next(error) }
  })
  router.get('/account/home-layout', async (request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json(await service.getHomeLayout(request.adminId, request.adminRole)) } catch (error) { next(error) }
  })
  router.put('/account/home-layout', async (request, response, next) => {
    try { response.json(await service.updateHomeLayout(request.adminId, request.adminRole, request.body)) } catch (error) { next(error) }
  })
  router.get('/account/menu-order', async (request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json({ order: await service.getMenuOrder(request.adminId) }) } catch (error) { next(error) }
  })
  router.put('/account/menu-order', async (request, response, next) => {
    try { response.json({ order: await service.updateMenuOrder(request.adminId, request.body) }) } catch (error) { next(error) }
  })
  // The current password asked in Configurações is a password check too: a session left open (or stolen) could try
  // passwords there. 5 wrong ones per hour for the account, as on the login; saving with the right one clears the count.
  const currentPasswords = createLoginThrottle()
  router.patch('/account', async (request, response, next) => {
    const key = String(request.adminId)
    const blocked = currentPasswords.check(key)
    if (blocked.blocked) return response.status(429).json({ message: blockedMessage(blocked.retryAfterMs, 'Muitas tentativas com a senha atual errada.') })
    try {
      const user = await service.updateAccount(request.adminId, request.body)
      currentPasswords.succeed(key)
      if (request.body?.password) await recordPasswordChange('self', user)
      const token = await issueAdminToken(user)
      userActivity?.register(request, token, user, request.adminToken)
      response.json({ user, token })
    } catch (error) {
      // The only 403 of updateAccount is "Senha atual incorreta."
      if (error.status === 403) currentPasswords.fail(key)
      next(error)
    }
  })
  // Without an administrator session the list of administrators keeps only who they are: no CPF, e-mail or birth date.
  const visible = (request, kind, items) => kind === 'admins' && request.adminRole !== 'admin' ? items.map(({ id, name }) => ({ id, name })) : items
  // "Buscar pelo CNPJ" on the client registration: only the CNPJ goes to the public service.
  router.get('/clients/city/:cnpj', async (request, response, next) => {
    try { response.set('Cache-Control', 'no-store').json({ city: await cityOfCnpj(request.params.cnpj) }) } catch (error) { next(error) }
  })
  for (const kind of ['admins', 'clients']) {
    const changes = kind === 'admins' ? [onlyAdministrators] : []
    router.get(`/${kind}`, async (request, response, next) => {
      try {
        let items = await service[kind]()
        // A etiqueta "Pré-cadastro" dos clientes criados pelo site: some quando alguém salva o cadastro (o histórico
        // ganha um "edited"), sem nada novo no banco.
        if (kind === 'clients') {
          const pre = preRegisteredClientIds(await readStore())
          if (pre.size) items = items.map((item) => pre.has(String(item.id)) ? { ...item, preRegistered: true } : item)
        }
        response.json({ items: visible(request, kind, items) })
      } catch (error) { next(error) }
    })
    for (const method of ['post', 'put']) router[method](method === 'post' ? `/${kind}` : `/${kind}/:id`, ...changes, async (request, response, next) => {
      try {
        const item = await service.save(kind, request.params.id, request.body, { actor: actorOf(request) })
        if (kind === 'admins' && method === 'put' && request.body?.password) await recordPasswordChange('admin', item, { id: request.adminId, name: request.adminName })
        response.json({ item })
      } catch (error) { next(error) }
    })
    router.delete(`/${kind}/:id`, ...changes, async (request, response, next) => {
      try {
        if (kind === 'admins' && String(request.adminId) === request.params.id) fail(409, 'Você não pode excluir sua própria conta.')
        await service.remove(kind, request.params.id, { actor: actorOf(request) })
        response.json({ ok: true })
      } catch (error) { next(error) }
    })
  }
  return router
}
