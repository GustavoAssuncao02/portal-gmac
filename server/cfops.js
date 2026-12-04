import { randomUUID } from 'node:crypto'
import { readStore, mutateStore } from './store.js'

// CFOP de entrada (2026-12-03): the list lives in Cadastros > CFOP, kept by the users. It is only recorded on the stock
// entry, on the account and on the report, never sent anywhere, and it is optional everywhere. The first digit tells where
// the supplier is: 1 = Bahia, 2 = another state. Each item is { id, name (the code), description }.
const starting = [
  ['1101', 'Compra para industrialização (Bahia)'], ['2101', 'Compra para industrialização (outro estado)'],
  ['1401', 'Compra para industrialização com ST (Bahia)'], ['1407', 'Uso e consumo com ST (Bahia)'],
  ['1556', 'Uso e consumo (Bahia)'], ['2556', 'Uso e consumo (outro estado)'],
  ['1126', 'Compra para prestação de serviços com ICMS (Bahia)'], ['2126', 'Compra para prestação de serviços com ICMS (outro estado)'],
  ['1128', 'Compra para prestação de serviços com ISS (Bahia)'], ['2128', 'Compra para prestação de serviços com ISS (outro estado)'],
  ['1653', 'Combustível (Bahia)'], ['2653', 'Combustível (outro estado)'],
]
const startingItems = () => starting.map(([name, description]) => ({ id: randomUUID(), name, description, createdAt: new Date().toISOString() }))

// The first use creates the starting list, once: a code removed later does not come back.
export async function ensureCfops() {
  if (Array.isArray((await readStore()).cfops)) return
  await mutateStore((store) => { if (!Array.isArray(store.cfops)) store.cfops = startingItems() })
}
export const cfopList = (store) => (store.cfops || starting.map(([name, description]) => ({ id: name, name, description }))).slice().sort((left, right) => left.name.localeCompare(right.name))
export const validCfopName = (name) => /^[1-3]\d{3}$/.test(name) ? '' : 'Informe o CFOP com 4 números, começando com 1, 2 ou 3.'

// The code sent by a form: blank is fine; a code must be in the list (or be the one the record already has).
export function cfopCode(store, value, kept = []) {
  const code = String(value ?? '').trim()
  if (!code) return null
  if (kept.includes(code) || cfopList(store).some((row) => row.name === code)) return code
  throw Object.assign(new Error('CFOP não encontrado. Confira em Cadastros > CFOP.'), { status: 400 })
}
