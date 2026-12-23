import { WEEKDAYS, addDays, weekdayOf } from '../server/productivityRules.js'

// The periods (day, week from Sunday to Saturday, month), the texts of hours and dates and the scale of the charts, the same
// in Produtividade and in the painel de análise of Máquinas and Serviços. Days and hours in Bahia time.
const zone = 'America/Bahia'
export const HOUR = 3600000
export const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

// ——— texts ———
export function hours(ms) {
  const minutes = Math.round(Math.max(0, ms || 0) / 60000)
  return minutes < 60 ? `${minutes}min` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}min`
}
export const percent = (rate) => rate == null ? '—' : `${Math.round(rate * 100)}%`
export const clock = (value) => new Date(value).toLocaleTimeString('pt-BR', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
export const moment = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: zone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
export const plural = (count, one, many) => `${count.toLocaleString('pt-BR')} ${count === 1 ? one : many}`
export const shortWeekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const monthNames = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
export const dm = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`
export const dateBr = (date) => date.split('-').reverse().join('/')
export const dayText = (date) => `${shortWeekdays[weekdayOf(date)]}, ${dm(date)}`
export const dayNumber = (date) => Number(date.slice(8, 10))
export const monthOf = (date) => monthNames[Number(date.slice(5, 7)) - 1]
export const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1)
export function spanText(start, end) {
  if (start === end) return `${dayNumber(start)} de ${monthOf(start)} de ${start.slice(0, 4)}`
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${dayNumber(start)} de ${monthOf(start)} de ${start.slice(0, 4)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
  if (start.slice(5, 7) !== end.slice(5, 7)) return `${dayNumber(start)} de ${monthOf(start)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
  return `${dayNumber(start)} a ${dayNumber(end)} de ${monthOf(end)} de ${end.slice(0, 4)}`
}

export const shiftMonth = (date, by) => { const [year, month] = date.split('-').map(Number); return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 10) }
export const daysIn = ({ start, end }) => Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1
export function rangeOf(mode, anchor, custom) {
  if (mode === 'day') return { start: anchor, end: anchor }
  if (mode === 'week') { const start = addDays(anchor, -weekdayOf(anchor)); return { start, end: addDays(start, 6) } }
  if (mode === 'month') { const start = `${anchor.slice(0, 7)}-01`; return { start, end: addDays(shiftMonth(start, 1), -1) } }
  return custom
}
export function periodTitle(mode, range, today) {
  if (mode === 'day') {
    const name = WEEKDAYS[weekdayOf(range.start)]
    return range.start === today ? `Hoje, ${name.toLowerCase()} ${dm(range.start)}` : range.start === addDays(today, -1) ? `Ontem, ${name.toLowerCase()} ${dm(range.start)}` : `${name}, ${range.start.split('-').reverse().join('/')}`
  }
  if (mode === 'month') return capitalize(`${monthOf(range.start)} de ${range.start.slice(0, 4)}`)
  return `${mode === 'week' && range.start <= today && today <= range.end ? 'Esta semana · ' : ''}${spanText(range.start, range.end)}`
}
export function niceTop(ms) {
  const value = ms / HOUR
  if (value <= 0) return HOUR
  const magnitude = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].find((factor) => value <= factor * magnitude + 1e-9) * magnitude * HOUR
}
export const axis = (ms) => `${(ms / HOUR).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h`
