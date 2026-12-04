import { useEffect, useState } from 'react'
import { documentDigits } from '../server/clientDocument.js'
import { payableRequest } from './payablesApi.js'
import { pollWhileVisible } from './polling.js'

// Cidade / UF of the registered clients, shown small below the client on the internal screens (TCK-0013): two branches may
// have the same name. Kept in memory only, shared by the screens, and read again when something changes in the portal.
let cities = new Map()
const read = async () => {
  const { items } = await payableRequest('/clients')
  cities = new Map(items.filter((client) => client.city).map((client) => [documentDigits(client.document), client.city]))
  return cities
}

// Returns a function: CNPJ/CPF of the offer or OS → city of the registered client ('' when there is none).
export function useClientCity() {
  const [map, setMap] = useState(cities)
  useEffect(() => {
    let active = true
    const load = () => read().then((next) => { if (active) setMap(next) }).catch(() => {})
    load()
    const stop = pollWhileVisible(load, 60000)
    return () => { active = false; stop() }
  }, [])
  return (document) => map.get(documentDigits(document)) || ''
}
