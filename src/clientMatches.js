import { normalizeSearch } from '../server/materialStock.js'
import { documentDigits } from '../server/clientDocument.js'

// The registered clients offered while one is chosen (TCK-0013): Nome, CNPJ, Cidade and Observação tell apart branches with
// the same name, and the search finds any of them. Nothing of this goes to the PDF or to the e-mail.
export function clientMatches(clients, text) {
  const query = normalizeSearch(text), digits = documentDigits(text)
  return clients.filter((client) => !query || [client.name, client.city, client.notes].some((value) => normalizeSearch(value || '').includes(query)) || (digits.length >= 3 && documentDigits(client.document).includes(digits))).slice(0, 8)
}
