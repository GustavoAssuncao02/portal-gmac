import { exportPdf, exportWorkbook } from './documentExports.js'
import { hasWork } from './productivityRules.js'

// Produtividade › Exportar (2026-12-15). What the screen shows (period, team or one person, sector) as:
// - PDF completo: the numbers, the charts (hours per day or per hour, ranking, machines and services, where the idle time
//   came from, one chart per person) and every table;
// - PDF simplificado: only the tables, like a spreadsheet;
// - Excel: the same tables (and each person day by day), with the hours as times that add up (77:50) and the
//   aproveitamento as a percentage.
// Same header, cards and footer as the other PDFs of the portal (documentExports.js). Hours as 77:50 in the tables.
const HOUR = 3600000, DAY = 86400000
// The productive hours are drawn in two parts, within and outside the schedule; their sum is the "Produtivas" of the tables.
const colors = { productive: '#2563eb', within: '#2563eb', outside: '#8b5cf6', idle: '#b6c2d1', lunch: '#f59e0b' }
const kinds = [['within', 'Produtivas no expediente'], ['outside', 'Produtivas fora do expediente'], ['idle', 'Ociosas'], ['lunch', 'Refeição']]
const OUTSIDE = 'Das quais fora do expediente'
export const clock = (ms) => { const minutes = Math.round(Math.max(0, ms || 0) / 60000); return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` }
export const hoursText = (ms) => { const minutes = Math.round(Math.max(0, ms || 0) / 60000); return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}min` }
export const percent = (rate) => rate == null ? '—' : `${Math.round(rate * 100)}%`
// In the tables an empty cell (shown as —) keeps the column of percentages aligned to the right.
const cellPercent = (rate) => rate == null ? '' : percent(rate)
const shortDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const dayText = (date) => `${shortDays[new Date(`${date}T12:00:00Z`).getUTCDay()]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`
export const dateText = (date) => date.split('-').reverse().join('/')
const time = (value) => value ? new Date(value).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' }) : '—'
export const moment = (value) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Ainda aberta'
const statusText = { present: 'Com registro', absent: 'Sem registro', vacation: 'De férias', off: 'Sem expediente', extra: 'Trabalhou fora do expediente', future: 'Ainda não chegou' }
const resourceKind = { machine: 'Máquina', service: 'Serviço' }
export function niceTop(ms) {
  const value = Math.max(ms, 1) / HOUR, magnitude = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].find((factor) => value <= factor * magnitude) * magnitude * HOUR
}
export const axis = (ms) => `${(ms / HOUR).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}h`
const sumOf = (item) => kinds.reduce((sum, [key]) => sum + (item[key] || 0), 0)

// The colors and their names (with the total when given), in one line at `y`.
function legend({ doc, x, text, measure }, items, y) {
  let cursor = x
  for (const [key, label, value] of items) {
    doc.roundedRect(cursor, y + 1, 9, 9, 2).fill(colors[key])
    const caption = value == null ? label : `${label} ${value}`
    const width = measure(caption, { size: 8.5 }) + 30
    text(caption, cursor + 13, y, width, { size: 8.5, color: '#374151' })
    cursor += width
  }
}

// Stacked columns (per day or per hour) with the average line of the productive hours.
function columnsChart(name, items, { labelOf, average = null, height = 180 }) {
  return { name, columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text } = ctx
    const plotLeft = x + 36, plotWidth = width - 36, plotTop = y + 6, plotHeight = height - 54
    const top = niceTop(Math.max(...items.map(sumOf), average || 0))
    for (const share of [0, 0.5, 1]) {
      const lineY = plotTop + plotHeight * (1 - share)
      doc.moveTo(plotLeft, lineY).lineTo(plotLeft + plotWidth, lineY).lineWidth(0.5).strokeColor('#e3e8ef').stroke()
      text(axis(top * share), x, lineY - 4, 32, { size: 7.5, color: '#6b7280', align: 'right' })
    }
    const slot = plotWidth / items.length, barWidth = Math.max(3, Math.min(34, slot * 0.62))
    items.forEach((item, index) => {
      let base = plotTop + plotHeight
      const barX = plotLeft + slot * index + (slot - barWidth) / 2
      for (const [key] of kinds) {
        const value = item[key] || 0
        if (!value) continue
        const barHeight = value / top * plotHeight
        doc.rect(barX, base - barHeight, barWidth, barHeight).fill(colors[key])
        base -= barHeight
      }
      if (item.absent) text(`${item.absent} s/ reg.`, plotLeft + slot * index, plotTop + plotHeight + 15, slot, { size: 6.5, color: '#b42318', align: 'center' })
      if (items.length <= 31 || index % 2 === 0) text(labelOf(item), plotLeft + slot * index - 4, plotTop + plotHeight + 4, slot + 8, { size: 7, color: '#4b5563', align: 'center' })
    })
    if (average) {
      const lineY = plotTop + plotHeight * (1 - average / top)
      doc.moveTo(plotLeft, lineY).lineTo(plotLeft + plotWidth, lineY).lineWidth(0.8).dash(3, { space: 3 }).strokeColor('#0b2545').stroke().undash()
      const label = `méd. ${axis(average)}`
      doc.roundedRect(plotLeft + 2, lineY - 6, ctx.measure(label, { weight: 'semibold', size: 7.5 }) + 10, 12, 3).fill('#ffffff')
      text(label, plotLeft + 6, lineY - 4.5, 80, { size: 7.5, weight: 'semibold', color: '#0b2545' })
    }
    const shown = kinds.filter(([key]) => key !== 'outside' || items.some((item) => item.outside))
    legend(ctx, shown.map(([key, label]) => [key, label, hoursText(items.reduce((sum, item) => sum + (item[key] || 0), 0))]), plotTop + plotHeight + 30)
  } }
}

// Horizontal bars, one row each: label, stacked bar (several kinds) or one bar, and the value on the right. A list taller
// than a page is cut into parts of one page each, the next ones named "(continuação)": a drawing never passes the bottom
// of the page (pdfkit would open a new page for each text below it, the PDF of 2026-12-15 with pages 3 to 24 blank).
const PAGE_DRAWING = 420
function barsChart(name, rows, options) {
  const { stacked = false, detailText } = options
  const rowHeight = detailText ? 24 : 18, perPage = Math.max(1, Math.floor((PAGE_DRAWING - (stacked ? 26 : 4)) / rowHeight))
  const max = options.max || Math.max(1, ...rows.map((row) => stacked ? sumOf(row) : row.ms))
  const shown = kinds.filter(([key]) => key !== 'outside' || rows.some((row) => row.outside))
  const parts = []
  for (let from = 0; from < rows.length; from += perPage) {
    parts.push(barsPart(from ? `${name} (continuação)` : name, rows.slice(from, from + perPage), { ...options, max, rowHeight, offset: from, legend: stacked && from + perPage >= rows.length ? shown : null }))
  }
  return parts
}
function barsPart(name, rows, { stacked = false, max, valueText, labelText, detailText, color = colors.productive, rowHeight, offset, legend: legendItems }) {
  const height = rows.length * rowHeight + (legendItems ? 26 : 4)
  return { name, columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text } = ctx
    const labelWidth = Math.min(230, width * 0.3), valueWidth = 120, barLeft = x + labelWidth + 8, barWidth = width - labelWidth - valueWidth - 16
    rows.forEach((row, index) => {
      const top = y + index * rowHeight, middle = top + rowHeight / 2
      if ((offset + index) % 2) doc.rect(x, top, width, rowHeight).fill('#f9fbfd')
      const detail = detailText ? detailText(row) : ''
      text(labelText(row, offset + index), x + 4, detail ? top + 3 : middle - 5, labelWidth - 4, { size: 8.5, weight: 'medium', color: '#1f2937' })
      if (detail) text(detail, x + 4, top + 14, labelWidth - 4, { size: 6.5, color: '#6b7280' })
      doc.roundedRect(barLeft, middle - 4.5, barWidth, 9, 3).fill('#eef1f5')
      let cursor = barLeft
      for (const [key] of stacked ? kinds : [['ms']]) {
        const value = row[key] || 0
        if (!value) continue
        const part = value / max * barWidth
        doc.rect(cursor, middle - 4.5, part, 9).fill(stacked ? colors[key] : color)
        cursor += part
      }
      text(valueText(row), barLeft + barWidth + 8, middle - 5, valueWidth - 8, { size: 8.5, weight: 'semibold', color: '#0b2545', align: 'right' })
    })
    if (legendItems) legend(ctx, legendItems.map(([key, label]) => [key, label]), y + rows.length * rowHeight + 8)
  } }
}

// One small chart per person (PDF completo of the team over several days): the days and the totals beside them.
function personChart(row, days, top) {
  const height = 84
  return { name: `${row.name}${row.rate == null ? '' : ` · ${percent(row.rate)} de aproveitamento`}`, columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text } = ctx
    const side = 210, plotWidth = width - side - 16, plotHeight = height - 22
    const slot = plotWidth / days.length, barWidth = Math.max(2, Math.min(20, slot * 0.6))
    doc.moveTo(x, y + plotHeight).lineTo(x + plotWidth, y + plotHeight).lineWidth(0.5).strokeColor('#e3e8ef').stroke()
    days.forEach((day, index) => {
      let base = y + plotHeight
      const barX = x + slot * index + (slot - barWidth) / 2
      if (day.status === 'absent') doc.rect(barX, base - 3, barWidth, 3).fill('#f3b8b3')
      if (day.status === 'vacation') doc.rect(barX, base - 3, barWidth, 3).fill('#8fd3c8')
      for (const [key] of kinds) {
        const value = day[key] || 0
        if (!value) continue
        const barHeight = value / top * plotHeight
        doc.rect(barX, base - barHeight, barWidth, barHeight).fill(colors[key])
        base -= barHeight
      }
      if (days.length <= 16 || index % 2 === 0) text(day.date.slice(8, 10), x + slot * index - 3, y + plotHeight + 3, slot + 6, { size: 6.5, color: '#6b7280', align: 'center' })
    })
    const lines = [['Produtivas', clock(row.productive)], [OUTSIDE, clock(row.outside)], ['Ociosas', clock(row.idle)], ['Refeição', clock(row.lunch)], ['Dias sem registro', String(row.absentDays)], ...(row.vacationDays ? [['Dias de férias', String(row.vacationDays)]] : [])]
    const step = lines.length > 5 ? 12.5 : 15
    lines.forEach(([label, value], index) => {
      text(label, x + width - side, y + index * step, side - 60, { size: 8, color: '#6b7280' })
      text(value, x + width - 60, y + index * step, 60, { size: 8.5, weight: 'semibold', color: '#0b2545', align: 'right' })
    })
  } }
}

// A period of work in the record of the day: how it ended, the pieces, who entered it in the office.
export const workText = (entry) => ['Trabalho', entry.ending === 'Pausa' ? `pausa: ${entry.reason || 'sem motivo'}` : entry.ending.toLowerCase(), entry.pieces ? `${entry.pieces} ${entry.pieces === 1 ? 'peça' : 'peças'}` : '', entry.manualBy ? `lançado por ${entry.manualBy}` : ''].filter(Boolean).join(' · ')

const ranked = (people) => people.filter(hasWork).sort((left, right) => right.productive - left.productive || left.name.localeCompare(right.name, 'pt-BR'))

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

// What both PDFs and the Excel tell under the numbers.
function notesOf(report, person) {
  const totals = report.totals
  const previousText = report.previous?.rate != null && totals.rate != null ? `Aproveitamento de ${percent(report.previous.rate)} no período anterior (${dateText(report.previous.start)} a ${dateText(report.previous.end)}).` : null
  return [
    `Expediente: ${report.schedule.text}.`,
    'Horas produtivas = todo o tempo trabalhado em OS, dentro e fora do expediente, sem a refeição. O tempo "Fora do expediente" já está somado nelas.',
    'Aproveitamento = horas produtivas ÷ (horas produtivas + ociosas). Os dias sem nenhum registro ficam fora da conta e aparecem em "Sem registro"; os dias de férias também ficam fora, em "Férias".',
    totals.absentDays ? (person ? `${plural(totals.absentDays, 'dia', 'dias')} de trabalho sem registro no período.` : `${plural(totals.absentDays, 'dia', 'dias')} de trabalho sem registro, somando os colaboradores (lista por dia em "Sem registro por dia").`) : null,
    totals.vacationDays ? (person ? `${plural(totals.vacationDays, 'dia', 'dias')} de trabalho de férias no período.` : `${plural(totals.vacationDays, 'dia', 'dias')} de trabalho de férias, somando os colaboradores (períodos em "Férias").`) : null,
    previousText,
    report.until < new Date(Date.parse(`${report.end}T03:00:00Z`) + DAY).toISOString() ? `Contado até ${moment(report.until)}.` : null,
    report.openSessions.length ? `${report.openSessions.length === 1 ? 'Uma sessão pode ter ficado aberta' : `${report.openSessions.length} sessões podem ter ficado abertas`} (mais de 12 horas ou passando da meia-noite): confira o horário na OS.` : null,
    totals.uncounted ? `Não entraram nas horas produtivas ${hoursText(totals.uncounted)} fora do expediente de sessões com mais de 12 horas seguidas, até a correção do horário na OS.` : null,
  ].filter(Boolean)
}

// The tables, the same in the PDFs and in the Excel. `excel`: hours as a fraction of a day rounded to the minute (Excel
// shows 77:50 and adds them up), the aproveitamento as a number (0,78 shown as 78%), counts as numbers; plus the columns
// and sheets that only fit a spreadsheet (more than 7 columns turn a PDF table into cards).
function tables(report, { full, person, single, excel = false }) {
  const hours = (ms) => excel ? Math.round(Math.max(0, ms || 0) / 60000) * 60000 / DAY : clock(ms)
  const share = (rate) => excel ? rate ?? '' : cellPercent(rate)
  const count = (value) => excel ? value || 0 : String(value || 0)
  const situation = (day) => day.status === 'absent' && day.reason ? `Sem registro (${day.reason})` : statusText[day.status] || day.status
  const byProductive = (left, right) => right.productive - left.productive || left.name.localeCompare(right.name, 'pt-BR')
  const sections = []
  if (!person) sections.push({ name: 'Resumo por colaborador', columns: ['Colaborador', 'Produtivas', OUTSIDE, 'Ociosas', 'Refeição', 'Aproveitamento', 'Dias sem registro', ...(excel ? ['Dias de férias'] : [])], rows: [...report.people].sort(byProductive).map((row) => [row.name, hours(row.productive), hours(row.outside), hours(row.idle), hours(row.lunch), share(row.rate), count(row.absentDays), ...(excel ? [count(row.vacationDays)] : [])]) })
  if (single && !person) sections.push({ name: 'Colaboradores no dia', columns: ['Colaborador', 'Situação', 'Primeiro registro', 'Último registro', 'Produtivas', 'Ociosas', 'Aproveitamento'], rows: report.day.people.filter((row) => row.status !== 'future').map((row) => [row.name, situation(row), time(row.first), row.working ? 'Trabalhando' : time(row.last), hours(row.productive), hours(row.idle), share(row.rate)]) })
  if (single && person && report.day.log) sections.push({ name: 'Registro do dia', columns: ['Horário', 'O que aconteceu', 'OS', 'Máquina ou serviço', 'Duração'], rows: report.day.log.map((entry) => [`${time(entry.start)} às ${entry.end ? time(entry.end) : 'agora'}`, entry.kind === 'work' ? workText(entry) : entry.kind === 'lunch' ? 'Almoço' : `Ocioso (${entry.reason})`, entry.kind === 'work' ? [entry.orderCode, entry.stage].filter(Boolean).join(' · ') : '', entry.kind === 'work' ? entry.resource : '', hours(entry.durationMs)]) })
  if (!single) {
    const days = person ? report.days : report.buckets
    const team = !person && excel
    sections.push({ name: person || report.buckets.length <= 31 ? 'Por dia' : 'Por semana', columns: ['Dia', 'Produtivas', OUTSIDE, 'Ociosas', 'Refeição', 'Aproveitamento', person ? 'Situação' : 'Sem registro', ...(team ? ['De férias'] : [])], rows: days.filter((day) => day.expected || day.uncounted || day.absent || day.status === 'absent' || day.status === 'vacation' || (!person && day.vacation)).map((day) => [day.date ? dayText(day.date) : day.start === day.end ? dayText(day.start) : day.label, hours(day.productive), hours(day.outside), hours(day.idle), hours(day.lunch), share(day.expected ? day.productive / day.expected : null), person ? situation(day) : count(day.absent), ...(team ? [count(day.vacation)] : [])]) })
    // Each person day by day (only in the Excel: filter by name or by day there).
    if (team && report.people.some((row) => row.days)) sections.push({ name: 'Dia a dia', columns: ['Colaborador', 'Dia', 'Situação', 'Primeiro registro', 'Último registro', 'Produtivas', OUTSIDE, 'Ociosas', 'Refeição', 'Aproveitamento'], rows: [...report.people].sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')).flatMap((row) => (row.days || []).filter((day) => day.status === 'present' || day.status === 'absent' || day.status === 'vacation' || day.status === 'extra' || day.outside).map((day) => [row.name, dayText(day.date), situation(day), time(day.first), day.working ? 'Trabalhando' : time(day.last), hours(day.productive), hours(day.outside), hours(day.idle), hours(day.lunch), share(day.expected ? day.productive / day.expected : null)])) })
  }
  // Who had no record on each day, one line per day (the reason marked on the screen beside the name).
  if (!person && report.absences.length) sections.push({ name: 'Sem registro por dia', columns: ['Dia', 'Quantos', 'Colaboradores'], rows: report.absences.map((day) => [dayText(day.date), count(day.people.length), day.people.map((item) => item.reason ? `${item.name} (${item.reason})` : item.name).join(', ')]) })
  if (report.vacations?.length) sections.push({ name: 'Férias', columns: ['Colaborador', 'De', 'Até', 'Dias', 'Dias de expediente no período', 'Observação', 'Informado por'], rows: report.vacations.map((item) => [item.name, dateText(item.start), dateText(item.end), count(item.days), count(item.workDays), item.note || '', item.by || '']) })
  if (!full) {
    if (report.resources.length) sections.push({ name: excel ? 'Máquinas e serviços' : 'Máquinas e serviços mais usados', columns: ['Máquina ou serviço', 'Tipo', 'Horas produtivas', 'Colaboradores'], rows: report.resources.map((row) => [row.name, resourceKind[row.kind], hours(row.ms), count(row.people)]) })
    if (report.idleReasons.length) sections.push({ name: 'De onde veio o tempo ocioso', columns: ['Motivo', 'Horas'], rows: report.idleReasons.map((row) => [row.reason, hours(row.ms)]) })
  }
  if (report.openSessions.length) sections.push({ name: 'Pode ter ficado aberta', columns: ['Colaborador', 'OS', 'Máquina ou serviço', 'Início', 'Fim', 'Duração'], rows: report.openSessions.map((item) => [item.name, item.orderCode, item.resource, moment(item.start), item.end ? moment(item.end) : 'Ainda aberta', hours(item.durationMs)]) })
  return sections
}

const headerOf = (report, { kind, sector, person }) => ({
  title: `Produtividade · ${person ? person.name : 'Equipe toda'}${sector ? ` · ${sector}` : ''}`, eyebrow: `Produtividade · ${{ full: 'completo', simple: 'simplificado', excel: 'Excel' }[kind]}`, generatedAt: report.generatedAt, start: report.start, end: report.end,
  summary: [['Horas produtivas', hoursText(report.totals.productive)], ['Fora do expediente', hoursText(report.totals.outside)], ['Aproveitamento', percent(report.totals.rate)], ['Ociosas', hoursText(report.totals.idle)], ['Refeição', hoursText(report.totals.lunch)]],
  notes: notesOf(report, person),
})

export function productivityPdf(report, { kind = 'full', sector = '', employee = false } = {}) {
  const full = kind === 'full', single = report.start === report.end
  const person = employee ? report.people[0] : null
  const sections = []
  const workBuckets = report.buckets.filter((bucket) => bucket.expected > 0 && bucket.status !== 'off')
  const average = workBuckets.length && !single ? workBuckets.reduce((sum, bucket) => sum + bucket.productive, 0) / workBuckets.length : null

  if (full) {
    if (single) {
      const hours = report.day.hours
      const used = hours.filter((hour) => sumOf(hour) > 0).map((hour) => hour.hour)
      const from = Math.min(6, ...used), to = Math.max(18, ...used)
      sections.push(columnsChart('Horas do dia', hours.slice(from, to + 1), { labelOf: (hour) => `${String(hour.hour).padStart(2, '0')}h` }))
    } else sections.push(columnsChart(report.buckets.length > 31 ? 'Horas por semana' : 'Horas por dia', report.buckets, { labelOf: (bucket) => bucket.start === bucket.end ? dayText(bucket.start) : bucket.label, average }))
    if (!person) {
      const rows = ranked(report.people)
      if (rows.length) sections.push(...barsChart('Ranking: horas produtivas', rows, { stacked: true, labelText: (row, index) => `${index + 1}. ${row.name}`, detailText: (row) => [row.absentDays && `${plural(row.absentDays, 'dia', 'dias')} sem registro`, row.vacationDays && `${plural(row.vacationDays, 'dia', 'dias')} de férias`].filter(Boolean).join(' · '), valueText: (row) => `${clock(row.productive)} · ${percent(row.rate)}` }))
    }
    if (report.resources.length) sections.push(...barsChart('Máquinas e serviços mais usados', report.resources.slice(0, 15), { labelText: (row) => row.name, detailText: (row) => resourceKind[row.kind], valueText: (row) => clock(row.ms) }))
    if (report.idleReasons.length) sections.push(...barsChart('De onde veio o tempo ocioso', report.idleReasons.slice(0, 12), { color: colors.idle, labelText: (row) => row.reason, valueText: (row) => clock(row.ms) }))
  }
  sections.push(...tables(report, { full, person, single }))
  // The same scale for everyone, so the charts can be compared.
  if (full && !person && !single) {
    const rows = ranked(report.people), top = niceTop(Math.max(HOUR, ...rows.flatMap((row) => (row.days || []).map(sumOf))))
    for (const row of rows) sections.push(personChart(row, row.days || [], top))
  }
  return exportPdf({ ...headerOf(report, { kind: full ? 'full' : 'simple', sector, person }), highlight: true, sections }, { orientation: 'landscape' })
}

// The hours as times ([h]:mm adds past 24 hours), the aproveitamento as a percentage, the counts as whole numbers.
const HOUR_COLUMNS = new Set(['Produtivas', OUTSIDE, 'Ociosas', 'Refeição', 'Horas produtivas', 'Horas', 'Duração'])
export function productivityWorkbook(report, { sector = '', employee = false } = {}) {
  const person = employee ? report.people[0] : null
  const sections = tables(report, { full: false, person, single: report.start === report.end, excel: true })
    .map((section) => ({ ...section, formats: section.columns.map((label) => HOUR_COLUMNS.has(label) ? '[h]:mm' : label === 'Aproveitamento' ? '0%' : '0') }))
  return exportWorkbook({ ...headerOf(report, { kind: 'excel', sector, person }), sections })
}
