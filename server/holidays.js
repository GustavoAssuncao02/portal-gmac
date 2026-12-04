// Feriados do planejamento (2026-12-03). The national holidays are known; other ones (state, city, the company's own) are
// registered in Planejamento › Feriados. Nobody decides for the factory: each holiday on a working day waits for the answer
// "vai trabalhar?", which is for the whole day and can be changed. Shared by the API and the browser.
const pad = (value) => String(value).padStart(2, '0')
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
export const validDay = isDay
const FIXED = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'], ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['11-20', 'Consciência Negra'], ['12-25', 'Natal']]

// Easter Sunday (Gregorian calendar); Good Friday is two days before.
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = (h + l - 7 * m + 114) % 31 + 1
  return Date.UTC(year, month - 1, day, 12)
}
export function nationalHolidays(year) {
  const goodFriday = new Date(easter(year) - 2 * 86400000).toISOString().slice(0, 10)
  return [...FIXED.map(([day, name]) => ({ date: `${year}-${day}`, name })), { date: goodFriday, name: 'Sexta-feira Santa' }].sort((left, right) => left.date.localeCompare(right.date))
}

// The holidays between two days that fall on a working day of the factory, with the answer: true works, false does not,
// null nobody answered yet.
export function holidaysBetween(store, from, to, days = [1, 2, 3, 4, 5]) {
  const answers = store.planningHolidayAnswers || {}, found = new Map()
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) for (const item of nationalHolidays(year)) found.set(item.date, { ...item, national: true })
  for (const item of store.planningHolidays || []) if (!found.has(item.date)) found.set(item.date, { date: item.date, name: item.name, national: false })
  return [...found.values()].filter((item) => item.date >= from && item.date <= to && days.includes(new Date(`${item.date}T12:00:00Z`).getUTCDay()))
    .map((item) => ({ ...item, work: answers[item.date] ? Boolean(answers[item.date].work) : null, by: answers[item.date]?.by || null }))
    .sort((left, right) => left.date.localeCompare(right.date))
}
// The days not worked: the ones answered "não" and, where nobody is there to ask, the ones without an answer.
export const offDays = (holidays, { unanswered = true } = {}) => holidays.filter((item) => item.work === false || unanswered && item.work == null).map((item) => item.date)
export const dayLabel = (date) => `${date.slice(8, 10)}/${pad(date.slice(5, 7))}`
