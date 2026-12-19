// Tax data printed on the letter proposals (models A and B), shared by the form and the server (2026-12-19).
import { nbsClassificationGroups, taxClassificationNames } from './taxClassificationTable.js'

// Regime tributário of each issuing company ("Empresas" in Modelos de proposta).
export const taxRegimes = ['Lucro Real', 'Lucro Presumido', 'Simples Nacional']

// Classificação tributária (cClassTrib, IBS/CBS) of each NBS: the national table says which ones each code accepts. An NBS
// outside the table accepts any of them.
const entryOf = (code) => ({ code, description: taxClassificationNames[code] })
export const allTaxClassifications = Object.keys(taxClassificationNames).sort().map(entryOf)
const byNbs = new Map(nbsClassificationGroups.flatMap(([codes, list]) => { const options = codes.split(' ').map(entryOf); return list.split(' ').map((nbs) => [nbs, options]) }))
export const taxClassificationOptions = (nbs) => byNbs.get(nbs) || allTaxClassifications

// The classification of an NBS line: the only one the code accepts, or the one chosen, while the code accepts it.
export function taxClassificationOf(entry) {
  const options = taxClassificationOptions(entry?.code)
  return options.length === 1 ? options[0] : options.find((option) => option.code === entry?.classification?.code) || null
}
