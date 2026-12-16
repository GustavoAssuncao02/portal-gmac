import express from 'express'
import { readStore, mutateStore } from './offers.js'
import { emailRecipientGroups, emailTemplates } from './emailTemplates.js'
import { isDeveloper } from './developers.js'

// Contatos de e-mail (2026-12-16): while Para or Cc of "Enviar proposta por e-mail" is typed, the portal suggests the
// addresses that start with it. The book joins
// - every address that received an e-mail from the portal (Para and Cc): one typed for the first time is suggested from
//   the next e-mail on. Only once the e-mail went out, so an address typed wrong and given up is not kept;
// - the contacts of an Outlook export, imported once by a developer in Desenvolvedor (the CSV is read in the browser,
//   src/emailContacts.js, and only names and addresses come here; the repository is public: no address in the code);
// - Cadastros: the e-mails of clients, compradores and solicitantes, FAI and FAC and the fixed recipients of the templates.
// There is no screen to list or edit the book (the user found it unnecessary, 2026-12-16).
// store.emailContacts keeps the first two, one per address (`id` is the address): `imported` is how many times it appears
// in the largest import, `sent` how many e-mails the portal sent to it. Their sum ranks the suggestions.
export const EMAIL_CONTACTS_TYPE = 'application/vnd.gmac.email-contacts+json'
const MAX_IMPORT = 10000
const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const address = (value) => String(value ?? '').trim().toLowerCase()
const validAddress = (value) => emailPattern.test(value) && value.length <= 190
const cleanName = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)

// Every address that received an e-mail from the portal joins the book (or counts once more).
export function rememberSentAddresses(store, addresses, at = new Date().toISOString()) {
  const list = store.emailContacts || [], byEmail = new Map(list.map((item) => [item.id, item]))
  for (const email of new Set(addresses.map(address))) {
    if (!validAddress(email)) continue
    const found = byEmail.get(email)
    if (found) Object.assign(found, { sent: (found.sent || 0) + 1, lastSentAt: at })
    else list.push({ id: email, email, name: '', imported: 0, sent: 1, lastSentAt: at })
  }
  store.emailContacts = list
}

// The book, the most used first: { email, name, uses }. The name is the one of Outlook; without it, the one of Cadastros.
export function contactBook(store, clients = []) {
  const book = new Map()
  const add = (email, name, uses = 0) => {
    const key = address(email)
    if (!validAddress(key)) return
    const entry = book.get(key) || { email: key, name: '', uses: 0 }
    if (!entry.name && cleanName(name)) entry.name = cleanName(name)
    entry.uses += uses
    book.set(key, entry)
  }
  for (const item of store.emailContacts || []) add(item.email, item.name, (item.imported || 0) + (item.sent || 0))
  for (const group of emailRecipientGroups(store)) for (const person of [...group.to, ...group.cc]) add(person.email, person.name)
  for (const row of store.buyers || []) add(row.email, row.name)
  for (const row of store.requesters || []) add(row.email, row.name)
  for (const client of clients) add(client.email, client.name)
  for (const template of emailTemplates(store)) for (const email of [...(template.to || []), ...(template.cc || [])]) add(email)
  return [...book.values()].sort((a, b) => b.uses - a.uses || a.email.localeCompare(b.email))
}

// The contacts read from the CSV: { email, name, count }. An address already in the book takes the new name (when the
// file has one) and keeps the larger count (a shorter export does not lower it); the e-mails sent by the portal are kept.
export function importContacts(store, contacts, at = new Date().toISOString()) {
  if (!Array.isArray(contacts) || !contacts.length) fail('Nenhum contato com e-mail foi encontrado no arquivo.')
  if (contacts.length > MAX_IMPORT) fail(`São no máximo ${MAX_IMPORT.toLocaleString('pt-BR')} contatos por importação.`)
  const list = store.emailContacts || [], byEmail = new Map(list.map((item) => [item.id, item]))
  let added = 0, updated = 0
  const seen = new Set()
  for (const contact of contacts) {
    const email = address(contact?.email)
    if (!validAddress(email) || seen.has(email)) continue
    seen.add(email)
    const name = cleanName(contact.name), count = Math.max(1, Math.min(1e6, Math.round(Number(contact.count) || 1)))
    const found = byEmail.get(email)
    if (found) { Object.assign(found, { name: name || found.name, imported: Math.max(found.imported || 0, count), importedAt: at }); updated++ }
    else { list.push({ id: email, email, name, imported: count, sent: 0, importedAt: at }); added++ }
  }
  if (!seen.size) fail('Nenhum e-mail válido foi encontrado no arquivo.')
  store.emailContacts = list
  return { added, updated, total: seen.size }
}

export default function createEmailContactsRouter(accounts, requireAdmin) {
  const router = express.Router()
  const handle = (task) => async (request, response) => {
    try { await task(request, response) } catch (error) {
      if (!error.status) console.error('Falha nos contatos de e-mail:', error)
      response.status(error.status || 500).json({ message: error.status ? error.message : 'Não foi possível concluir a operação com os contatos de e-mail.' })
    }
  }
  // Cadastros › Clientes lives in its own table: without it the book still comes, with the rest.
  const clients = async () => { try { return await accounts.clients() } catch (error) { console.error('Contatos de e-mail sem os clientes:', error.message); return [] } }

  router.get('/email-contacts', requireAdmin, handle(async (_request, response) => {
    const [store, rows] = await Promise.all([readStore(), clients()])
    response.set('Cache-Control', 'no-store').json({ items: contactBook(store, rows) })
  }))
  // Only the developers import (Desenvolvedor), checked by the CPF of the account. Its own type: the list of a long export
  // passes the 100 KB of the other requests.
  const developerOnly = async (request, response, next) => {
    try {
      if (!isDeveloper(await accounts.account(request.adminId))) return response.status(403).json({ message: 'Somente os desenvolvedores importam contatos.' })
      next()
    } catch (error) { next(error) }
  }
  router.post('/email-contacts/import', requireAdmin, developerOnly, express.json({ type: EMAIL_CONTACTS_TYPE, limit: '4mb' }), handle(async (request, response) => {
    const result = await mutateStore((store) => importContacts(store, request.body?.contacts))
    response.json(result)
  }))
  return router
}
