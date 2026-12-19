// What the filter windows have in common (src/workFilters.js of the Operação screens and server/financeFilterRules.js of Contas a
// Pagar, Contas a Receber and Tesouraria): reading the numbers typed and saying a range in words.
export const fold = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim()
export const filled = (value) => String(value ?? '').trim() !== ''
// A number typed in the window: "1.500,50", "1.500" (a thousand and a half), "1500.5" or "10%".
export function filterNumber(value) {
  const text = String(value ?? '').replace(/[R$%\s]/g, '')
  if (!text) return null
  const normal = /,/.test(text) || /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text
  return Number.isFinite(Number(normal)) ? Number(normal) : null
}
export const brDay = (value) => value.split('-').reverse().join('/')
export const moneyText = (value) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
export const between = (low, high, show) => low != null && high != null ? (low === high ? show(low) : `${show(low)} a ${show(high)}`) : low != null ? `a partir de ${show(low)}` : `até ${show(high)}`
export const daysText = (from, to) => between(from || null, to || null, brDay)
// "A", "A e B", "A, B e C"; with `most`, "A, B e mais 3".
export function listText(names, most = Infinity) {
  if (names.length > most) return `${names.slice(0, most).join(', ')} e mais ${names.length - most}`
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] || ''
}
export const lowerFirst = (text) => `${text.charAt(0).toLocaleLowerCase('pt-BR')}${text.slice(1)}`
// What is wrong with a range typed: '' when nothing.
export function rangeProblem(name, low, high) {
  if (filled(low) && filterNumber(low) == null) return `${name}: o mínimo não é um número.`
  if (filled(high) && filterNumber(high) == null) return `${name}: o máximo não é um número.`
  if (filterNumber(low) != null && filterNumber(high) != null && filterNumber(low) > filterNumber(high)) return `${name}: o mínimo é maior que o máximo.`
  return ''
}
