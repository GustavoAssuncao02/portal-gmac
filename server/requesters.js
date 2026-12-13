import express from 'express'
import { randomUUID } from 'node:crypto'
import { readStore, mutateStore } from './offers.js'
import { actorOf, recordRegistryChange } from './registryHistory.js'
import { maxOfferRequesters, requesterSeparator } from './offerRequesters.js'
import { upperText } from './workText.js'

// Cadastros > Solicitantes: the people who ask for the services on behalf of a client (Nestlé asks, but who at Nestlé?).
// Cadastros > Compradores: the people who buy them (the client's purchasing department), kept the same way.
// A client has many requesters and buyers, and every one belongs to exactly one client. The name and the client are
// required; CPF, e-mail and phone are optional. The client's name is read from Cadastros > Clientes each time, so a
// renamed client shows up renamed here too.
export const clientContactKinds = {
  requesters: { singular: 'solicitante', plural: 'solicitantes', screen: 'Solicitantes' },
  buyers: { singular: 'comprador', plural: 'compradores', screen: 'Compradores' },
}
const clean = (value, limit = 160) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, limit)
const digits = (value) => String(value ?? '').replace(/\D/g, '')
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
// Names of solicitantes and compradores in capitals (2026-12-04), as the store keeps them (server/workText.js): an offer
// edited with the same name in another letter case does not count as a change.
const cleanName = (value) => upperText(clean(value))
const ignoringAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' })
const sameText = (left, right) => ignoringAccents.compare(left, right) === 0
const capitalized = (text) => text[0].toUpperCase() + text.slice(1)
// What the history shows of a requester or buyer: the client by its name, not its id.
const contactView = (row, clients) => row && { name: row.name, client: clients.find((client) => String(client.id) === String(row.clientId))?.name || '', cpf: row.cpf || '', email: row.email || '', phone: row.phone || '' }

export function requesterFields(body = {}, clients = [], singular = clientContactKinds.requesters.singular) {
  const name = cleanName(body.name)
  if (!name) fail(400, `Informe o nome do ${singular}.`)
  const clientId = String(body.clientId ?? '').trim()
  if (!clientId) fail(400, `Selecione o cliente do ${singular}.`)
  if (!clients.some((client) => String(client.id) === clientId)) fail(400, 'Cliente não encontrado. Confira o cadastro em Cadastros > Clientes.')
  const cpf = digits(body.cpf)
  if (cpf && cpf.length !== 11) fail(400, 'Informe um CPF com 11 dígitos ou deixe o campo em branco.')
  const email = clean(body.email).toLowerCase()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Informe um e-mail válido ou deixe o campo em branco.')
  const phone = digits(body.phone)
  if (phone && (phone.length < 10 || phone.length > 11)) fail(400, 'Informe o telefone com DDD (10 ou 11 dígitos) ou deixe o campo em branco.')
  return { name, clientId, cpf, email, phone }
}

// An offer names who asked for it and who buys it. When the offer's client is registered, the name is looked up among
// that client's requesters (or buyers) and registered there when it is new (inside the offer's own change); `created`
// tells the screen to show it. Without a registered client the name stays only on the offer.
export function registerOfferContact(store, kind, client, value, actor = null) {
  const name = cleanName(value)
  if (!name || !client) return { name, id: null, created: false }
  store[kind] ||= []
  const found = store[kind].find((row) => String(row.clientId) === String(client.id) && sameText(row.name, name))
  if (found) return { name: found.name, id: found.id, created: false }
  const now = new Date().toISOString()
  const row = { id: randomUUID(), createdAt: now, name, clientId: String(client.id), cpf: '', email: '', phone: '', updatedAt: now, source: 'offer' }
  store[kind].push(row)
  recordRegistryChange(store, { registry: kind, recordId: row.id, type: 'created', actor, after: contactView(row, [client]), note: 'Cadastrado automaticamente ao registrar uma oferta.' })
  return { name, id: row.id, created: true }
}

// The requesters of an offer (POST/PUT /offers): `requesters` (list) or, from older screens and the tests, `requester`.
// Blank lines are dropped and a name repeated (any case) counts once; more than maxOfferRequesters is refused.
export function offerRequesterInput(body = {}) {
  const given = Array.isArray(body.requesters) ? body.requesters : [body.requester]
  const names = []
  for (const value of given) {
    const name = cleanName(value)
    if (name && !names.some((other) => sameText(other, name))) names.push(name)
  }
  if (names.length > maxOfferRequesters) fail(400, `Informe no máximo ${maxOfferRequesters} solicitantes.`)
  return names
}

// Each requester of the offer joins the client's registry like a single one did (registerOfferContact). Returns the
// fields of the offer and how many were registered now.
export function registerOfferRequesters(store, client, names, actor = null) {
  const links = names.map((name) => registerOfferContact(store, 'requesters', client, name, actor))
  return {
    fields: { requester: links.map((link) => link.name).join(requesterSeparator), requesterId: links[0]?.id ?? null, requesters: links.map(({ name, id }) => ({ name, id })) },
    created: links.filter((link) => link.created).length,
  }
}

// Requesters and buyers linked to a client: the client cannot be deleted while it has them.
export const clientRequesters = (store, clientId, kind = 'requesters') => (store[kind] || []).filter((row) => String(row.clientId) === String(clientId)).length

export default function createRequestersRouter(accounts, requireAdmin) {
  const router = express.Router()
  const handle = (task) => async (request, response, next) => {
    try { await task(request, response) } catch (error) { error.status ? response.status(error.status).json({ message: error.message }) : next(error) }
  }
  for (const [kind, { singular }] of Object.entries(clientContactKinds)) {
    const notFound = `${capitalized(singular)} não encontrado.`
    router.get(`/${kind}`, requireAdmin, handle(async (_request, response) => {
      const names = new Map((await accounts.clients()).map((client) => [String(client.id), client.name]))
      const items = ((await readStore())[kind] || []).map((row) => ({ ...row, clientName: names.get(String(row.clientId)) || '' })).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
      response.set('Cache-Control', 'no-store').json({ items })
    }))
    for (const method of ['post', 'put']) router[method](method === 'post' ? `/${kind}` : `/${kind}/:id`, requireAdmin, handle(async (request, response) => {
      const clients = await accounts.clients()
      const fields = requesterFields(request.body, clients, singular)
      const item = await mutateStore((store) => {
        store[kind] ||= []
        const others = store[kind].filter((row) => row.id !== request.params.id && String(row.clientId) === fields.clientId)
        if (others.some((row) => sameText(row.name, fields.name))) fail(409, `Este cliente já tem um ${singular} com esse nome.`)
        if (fields.cpf && others.some((row) => row.cpf === fields.cpf)) fail(409, `Este cliente já tem um ${singular} com esse CPF.`)
        let row = store[kind].find((entry) => entry.id === request.params.id)
        if (method === 'put' && !row) fail(404, notFound)
        const before = contactView(row, clients)
        if (!row) { row = { id: randomUUID(), createdAt: new Date().toISOString() }; store[kind].push(row) }
        Object.assign(row, fields, { updatedAt: new Date().toISOString() })
        recordRegistryChange(store, { registry: kind, recordId: row.id, type: before ? 'edited' : 'created', actor: actorOf(request), before, after: contactView(row, clients) })
        return row
      })
      const client = clients.find((entry) => String(entry.id) === item.clientId)
      response.status(method === 'post' ? 201 : 200).json({ item: { ...item, clientName: client?.name || '' } })
    }))
    router.delete(`/${kind}/:id`, requireAdmin, handle(async (request, response) => {
      const clients = await accounts.clients()
      await mutateStore((store) => {
        const current = (store[kind] || []).find((row) => row.id === request.params.id)
        if (!current) fail(404, notFound)
        store[kind] = store[kind].filter((row) => row.id !== request.params.id)
        recordRegistryChange(store, { registry: kind, recordId: current.id, type: 'deleted', actor: actorOf(request), before: contactView(current, clients) })
      })
      response.status(204).end()
    }))
  }
  return router
}
