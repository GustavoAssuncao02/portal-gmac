import { cityOfCnpj } from './fiscalCatalog.js'

// Cidade / UF pelo CNPJ, sozinha (2026-12-04): every client with a CNPJ and no city gets it from the public CNPJ query
// (the same one as "Buscar pelo CNPJ"): all of them when the portal starts (an update), then each client saved without a
// city. One query at a time, with a pause, so the public services do not refuse; only the CNPJ leaves the portal. A city
// typed by a person is never replaced. A client asked once is not asked again until the portal restarts or a person
// saves it again (a CNPJ not found, or a query that did not answer).
export function createClientCityFiller({ clients, setCity, lookup = cityOfCnpj, pauseMs = 3000, log = console }) {
  const asked = new Set()
  let running = null, again = false
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  async function pass() {
    let filled = 0, failed = 0
    for (const client of await clients()) {
      const key = String(client.id), cnpj = String(client.document || '').replace(/\D/g, '')
      if (client.documentType !== 'cnpj' || cnpj.length !== 14 || String(client.city || '').trim() || asked.has(key)) continue
      asked.add(key)
      try { if (await setCity(client.id, await lookup(cnpj))) filled += 1 } catch { failed += 1 }
      if (pauseMs) await wait(pauseMs)
    }
    if (filled || failed) log.info?.(`Cidade dos clientes pelo CNPJ: ${filled} preenchida(s)${failed ? `, ${failed} sem resposta da consulta` : ''}.`)
    return filled
  }
  // A call while a pass is running makes one more pass at its end (a client saved meanwhile).
  function run() {
    if (running) { again = true; return running }
    running = (async () => {
      let total = 0
      do { again = false; total += await pass() } while (again)
      return total
    })().catch((error) => { log.error?.('Falha ao preencher a cidade dos clientes pelo CNPJ:', error.message); return 0 }).finally(() => { running = null; if (again) run() })
    return running
  }
  const forget = (id) => asked.delete(String(id))
  return { run, forget }
}

// Wires the filler to the client registration: all clients now, then each client saved without a city.
export function startClientCities(accounts, options = {}) {
  const filler = createClientCityFiller({ clients: accounts.clients, setCity: accounts.setClientCity, ...options })
  accounts.onClientSaved((client) => { if (!String(client.city || '').trim()) { filler.forget(client.id); filler.run() } })
  filler.run()
  return filler
}
