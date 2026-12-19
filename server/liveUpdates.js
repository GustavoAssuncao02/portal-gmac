import express from 'express'
import { headerValue } from './systemLog.js'

// Live updates: instead of every open screen asking the server every 10 seconds whether something changed, each tab keeps
// one connection open (GET /api/live, Server-Sent Events) and the server tells it, in a fraction of a second, which kind
// of data changed. The screen then fetches what it shows, as it already did on its timer. Only the kind of change
// travels, never the data: every screen still reads through its own routes and permissions.
// The kinds ("topics"):
// - notifications: the bell (notifications, their read marks and preferences);
// - finance: Gestão Financeira (payables, receivables, banks, statements, DRE, plan of accounts, suppliers);
// - data: everything else (offers, OS, operation, stock, machines, registrations, planning...).
// - notes: Anotações e Tarefas (personal: each screen reads only what is its person's, the others are not refreshed by it).
// - release-notes: the published release notes.
// One API process is assumed, as for the sessions and the request limit: the connections live in its memory.
export const topics = ['notifications', 'finance', 'data', 'notes', 'release-notes']
const COALESCE_MS = 80
const HEARTBEAT_MS = 25000

// The store names (store.js) and the first part of the API address of a change, by kind. A name that is nobody's view
// (appearance preferences, internal sequences of the migrations) changes nothing on the screens.
const notificationNames = /^(operationalNotifications|payableNotifications|receivableNotifications|adminNotificationPreferences|notificationInventory\w*)$/
const financeNames = /^(payable|receivable|bank|dre|account(Groups|PlanVersion)|classification|supplier|settlementLot|creditCard)/
// The history of Cadastros is read only when its "i" is opened: recording it does not refresh the open screens.
const quietNames = /^(adminAppearancePreferences|adminHomeLayouts|migrations|registryEvents)$/
export function topicOfName(name) {
  if (quietNames.test(name)) return null
  if (notificationNames.test(name)) return 'notifications'
  if (name === 'noteItems') return 'notes'
  if (name === 'releaseNoteEdits') return 'release-notes'
  return financeNames.test(name) ? 'finance' : 'data'
}
const financeRoutes = new Set(['payables', 'receivables', 'bank-statements', 'dre', 'dre-adjustments', 'classifications', 'account-groups', 'suppliers', 'ai-reconciliations', 'received-invoices', 'settlement-lots', 'credit-cards'])
// The logs of the browser and the Desenvolvedor screen change nothing the other screens show. The presence beats of
// "Criando oferta" (offerPresence.js) neither: the screens are told only when somebody starts or stops, by the store.
// Nor what Planejar OS asks before saving (planning-preview).
const quietRoutes = new Set(['auth', 'account', 'live', 'password-resets', 'client-logs', 'developer', 'presence', 'planning-preview'])
export function topicOfRoute(path) {
  const first = String(path).split('/').filter(Boolean)[0]?.toLowerCase()
  if (!first || quietRoutes.has(first)) return null
  if (first === 'notifications') return 'notifications'
  if (first === 'notes') return 'notes'
  return financeRoutes.has(first) ? 'finance' : 'data'
}
// Clients are a registration ("data") that Contas a Receber and the Tesouraria also list ("finance").
export function topicsOfRoute(path) {
  const topic = topicOfRoute(path)
  if (!topic) return []
  return String(path).split('/').filter(Boolean)[0].toLowerCase() === 'clients' ? [topic, 'finance'] : [topic]
}

export function createLiveUpdates({ coalesceMs = COALESCE_MS, heartbeatMs = HEARTBEAT_MS } = {}) {
  const clients = new Set()
  // Who holds each connection (Desenvolvedor › online users): the account of the session, or the operator's tablet.
  const peers = new Set()
  let pending = new Set(), timer = null
  // Changes close together (a save that touches offers, OS and notifications; several operators at once) go as one message.
  function publish(list) {
    for (const topic of list) if (topics.includes(topic)) pending.add(topic)
    if (!pending.size || timer) return
    timer = setTimeout(() => {
      const message = `data: ${JSON.stringify({ topics: [...pending] })}\n\n`
      pending = new Set()
      timer = null
      for (const client of clients) client(message)
    }, coalesceMs)
  }

  // Changes saved in the store, by whatever made them (a screen, the operator, the reminders and stock checks of the server).
  const fromStore = (names) => publish(names.map(topicOfName).filter(Boolean))

  // Changes saved through the API outside the store (OS operation, stock, employees and administrators live in their own
  // tables): every write answered with success.
  function fromRequests(request, response, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next()
    const changed = topicsOfRoute(request.path)
    if (changed.length) response.once('finish', () => { if (response.statusCode < 400) publish(changed) })
    next()
  }

  function router(requireSession) {
    const live = express.Router()
    live.get('/live', requireSession, (request, response) => {
      // no-transform keeps the compression (webServer.js) from holding the messages back; X-Accel-Buffering does the same
      // for an nginx in front of the portal.
      response.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' })
      response.flushHeaders()
      const send = (text) => response.write(text)
      send(': aberto\n\n')
      clients.add(send)
      const peer = { since: Date.now(), userId: request.adminId ?? null, name: request.adminName ?? null, role: request.adminRole ?? (request.adminId == null ? 'operator' : 'admin'), ip: request.ip, userAgent: String(request.headers['user-agent'] || '').slice(0, 300), version: headerValue(request.headers['x-portal-release'], 20), build: headerValue(request.headers['x-portal-version'], 40) }
      peers.add(peer)
      // A comment every 25 s keeps the hosting balancer from closing a connection that has been quiet.
      const beat = setInterval(() => send(': ok\n\n'), heartbeatMs)
      request.on('close', () => { clearInterval(beat); clients.delete(send); peers.delete(peer) })
    })
    return live
  }

  return { publish, fromStore, fromRequests, router, get connections() { return clients.size }, get peers() { return [...peers] } }
}
