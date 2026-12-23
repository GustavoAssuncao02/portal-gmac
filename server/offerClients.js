import { documentDigits, isClientDocument } from './clientDocument.js'

// Every offer has its client in Cadastros › Clientes, and so does every OS (2026-12-23). The form of the offer accepts a
// name and a CPF/CNPJ typed by hand: a client that is not registered yet is registered with the offer, as the offers of
// the site already did, with the name and the document. The rest of the registration can be filled in later.
export const registeredClient = (clients, document) => {
  const wanted = documentDigits(document)
  return wanted ? clients.find((client) => documentDigits(client.document) === wanted) || null : null
}

// The registered client of `work` (an offer or an OS), registered now when missing. `created` tells the screen to show it.
// Without a complete document there is nothing to register with (records from before it was required).
export async function ensureClient(accounts, work, actor, note = 'Cadastrado automaticamente ao registrar uma oferta.') {
  const document = documentDigits(work?.cnpj), name = String(work?.company ?? '').trim().slice(0, 120)
  if (!accounts || !document) return { client: null, created: false }
  const found = registeredClient(await accounts.clients(), document)
  if (found || !name || !isClientDocument(document)) return { client: found, created: false }
  try {
    return { client: await accounts.save('clients', null, { name, document, documentType: document.length === 11 ? 'cpf' : 'cnpj' }, { actor, note }), created: true }
  } catch (error) {
    // Two offers of the same new client at the same time: the other one has just registered it.
    const other = registeredClient(await accounts.clients(), document)
    if (other) return { client: other, created: false }
    throw error
  }
}

// The same for an OS already saved: a failure here never undoes the OS, and the next change of it tries again.
export const keepOrderClient = (accounts, order, actor) => ensureClient(accounts, order, actor, `Cadastrado automaticamente pela ${order.code}.`)
  .catch((error) => { console.error(`Cliente da ${order.code} não cadastrado: ${error.message}`) })
