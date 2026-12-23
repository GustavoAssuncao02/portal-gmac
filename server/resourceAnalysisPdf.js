import { exportPdf, exportWorkbook } from './documentExports.js'
import { axis, clock, dateText, hoursText, moment, niceTop, percent } from './productivityPdf.js'
import { WEEKDAYS, weekdayOf } from './productivityRules.js'
import { upperText } from './workText.js'

// The painel de análise of a machine or service (resourceAnalysis.js) in PDF, with the charts and the tables, and in Excel,
// the same tables with the hours as times that add up. `base`: the curve, the map and the patterns of the period
// ('period') or of the last 90 days ('recent'), as chosen on the screen. The colors are the ones of the screen.
const HOUR = 3600000, DAY = 86400000
const colors = { within: '#067437', outside: '#4a86d8', idle: '#dfe6ee', maintenance: '#e6a634', line: '#e3e8ef', muted: '#6b7280', ink: '#1f2937', navy: '#0b2545' }
const levels = ['#f1f5f9', '#d5eadd', '#a3d3b4', '#62b07e', '#268a52', '#045c2b']
const levelOf = (occupancy) => occupancy ? Math.min(5, Math.max(1, Math.ceil(occupancy * 5))) : 0
const shortDays = WEEKDAYS.map((name) => name.slice(0, 3))
const dayText = (date) => `${shortDays[weekdayOf(date)]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const money = (value) => (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const outsideOf = (row) => row.outside + row.lunch
const words = { machine: { noun: 'máquina', stopped: 'Parada no expediente', eyebrow: 'Análise de máquina' }, service: { noun: 'serviço', stopped: 'Sem uso no expediente', eyebrow: 'Análise de serviço' } }

function legend({ doc, x, text, measure }, items, y) {
  let cursor = x
  for (const [color, label] of items) {
    doc.roundedRect(cursor, y + 1, 9, 9, 2).fill(color)
    const width = measure(label, { size: 8.5 }) + 30
    text(label, cursor + 13, y, width, { size: 8.5, color: '#374151' })
    cursor += width
  }
}

function daysChart(report) {
  const height = 190, kinds = [['within', 'Em uso no expediente'], ['outside', 'Em uso fora do expediente e no almoço'], ['maintenance', 'Em manutenção'], ['idle', words[report.kind].stopped]]
  const rows = report.days.map((day) => ({ ...day, outside: outsideOf(day) })), shown = kinds.filter(([key]) => !['maintenance', 'outside'].includes(key) || rows.some((row) => row[key]))
  return { name: 'Uso por dia', columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text } = ctx
    const plotLeft = x + 36, plotWidth = width - 36, plotTop = y + 6, plotHeight = height - 58
    const top = niceTop(Math.max(HOUR, ...rows.map((row) => kinds.reduce((value, [key]) => value + row[key], 0))))
    for (const part of [0, 0.5, 1]) {
      const lineY = plotTop + plotHeight * (1 - part)
      doc.moveTo(plotLeft, lineY).lineTo(plotLeft + plotWidth, lineY).lineWidth(0.5).strokeColor(colors.line).stroke()
      text(axis(top * part), x, lineY - 4, 32, { size: 7.5, color: colors.muted, align: 'right' })
    }
    const slot = plotWidth / rows.length, bar = Math.max(3, Math.min(34, slot * 0.62))
    rows.forEach((row, index) => {
      let base = plotTop + plotHeight
      const left = plotLeft + slot * index
      for (const [key] of kinds) {
        const part = row[key] / top * plotHeight
        if (!part) continue
        doc.rect(left + (slot - bar) / 2, base - part, bar, part).fill(colors[key])
        base -= part
      }
      text(shortDays[weekdayOf(row.date)], left - 4, plotTop + plotHeight + 4, slot + 8, { size: 6.5, color: colors.muted, align: 'center' })
      text(row.date.slice(8, 10), left - 4, plotTop + plotHeight + 13, slot + 8, { size: 7, color: '#4b5563', align: 'center' })
    })
    legend(ctx, shown.map(([key, label]) => [colors[key], `${label}: ${hoursText(rows.reduce((value, row) => value + row[key], 0))}`]), plotTop + plotHeight + 32)
  } }
}

function rankingChart(report) {
  const { ranking } = report, rows = [...ranking.top, ...(ranking.gap ? [null] : []), ...(ranking.below ? [ranking.below] : [])]
  if (!rows.length) return []
  const rowHeight = 19, max = Math.max(1, ranking.top[0].ms)
  return [{ name: `Ranking: ${report.kind === 'machine' ? 'máquinas mais utilizadas' : 'serviços mais utilizados'}`, columns: [], rows: [], height: rows.length * rowHeight + 4, draw: ({ doc, x, y, width, text }) => {
    const labelWidth = Math.min(230, width * 0.3), valueWidth = 150, barLeft = x + labelWidth + 8, barWidth = width - labelWidth - valueWidth - 16
    rows.forEach((row, index) => {
      const top = y + index * rowHeight, middle = top + rowHeight / 2
      if (!row) return text('•••', x + 4, middle - 5, labelWidth, { size: 9, color: colors.muted })
      if (row.self) doc.roundedRect(x, top + 1, width, rowHeight - 2, 3).fill('#eaf4ee')
      text(`${row.position}º ${upperText(row.name)}`, x + 4, middle - 5, labelWidth - 4, { size: 8.5, weight: row.self ? 'bold' : 'medium', color: colors.ink })
      doc.roundedRect(barLeft, middle - 4.5, barWidth, 9, 3).fill('#e9eef4')
      doc.rect(barLeft, middle - 4.5, Math.max(1, row.ms / max * barWidth), 9).fill(row.self ? colors.within : '#8aa0b6')
      text(`${clock(row.ms)} · ${percent(row.occupancy)} do expediente`, barLeft + barWidth + 8, middle - 5, valueWidth - 8, { size: 8, weight: 'semibold', color: colors.navy, align: 'right' })
    })
  } }]
}

const baseText = (pattern) => pattern.start ? `${dateText(pattern.start)} a ${dateText(pattern.end)}, ${plural(pattern.workingDays, 'dia', 'dias')} de expediente` : 'sem registros'
function curveChart(pattern) {
  const height = 170
  return { name: `Curva de uso no dia (${baseText(pattern)})`, columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text, measure } = ctx
    const plotLeft = x + 36, plotWidth = width - 36, plotTop = y + 8, plotHeight = height - 54, slot = plotWidth / pattern.curve.length
    pattern.curve.forEach((item, index) => { if (item.kind === 'lunch') doc.rect(plotLeft + slot * index, plotTop, slot, plotHeight).fill('#f3f5f8') })
    for (const part of [0, 0.5, 1]) {
      const lineY = plotTop + plotHeight * (1 - part)
      doc.moveTo(plotLeft, lineY).lineTo(plotLeft + plotWidth, lineY).lineWidth(0.5).strokeColor(colors.line).stroke()
      text(percent(part), x, lineY - 4, 32, { size: 7.5, color: colors.muted, align: 'right' })
    }
    pattern.curve.forEach((item, index) => {
      const left = plotLeft + slot * index
      if (item.kind === 'work') {
        const part = (item.occupancy || 0) * plotHeight
        if (part) doc.rect(left + 1, plotTop + plotHeight - part, slot - 2, part).fill(colors.within)
        if (item.occupancy != null) text(percent(item.occupancy), left - 4, plotTop + plotHeight - part - 9, slot + 8, { size: 6.5, color: '#374151', align: 'center' })
      }
      if (index % 2 === 0 || pattern.curve.length <= 14) text(item.start, left - 8, plotTop + plotHeight + 4, slot + 16, { size: 7, color: '#4b5563', align: 'center' })
    })
    const lunch = pattern.curve.findIndex((item) => item.kind === 'lunch')
    if (lunch >= 0) text('Almoço', plotLeft + slot * lunch - 10, plotTop + 4, slot * pattern.curve.filter((item) => item.kind === 'lunch').length + 20, { size: 7, color: colors.muted, align: 'center' })
    if (pattern.occupancy != null) {
      const lineY = plotTop + plotHeight * (1 - pattern.occupancy), label = `Média ${percent(pattern.occupancy)}`
      doc.moveTo(plotLeft, lineY).lineTo(plotLeft + plotWidth, lineY).lineWidth(0.8).dash(3, { space: 3 }).strokeColor(colors.navy).stroke().undash()
      const labelWidth = measure(label, { weight: 'semibold', size: 7.5 }) + 10
      doc.roundedRect(plotLeft + plotWidth - labelWidth, lineY - 6, labelWidth, 12, 3).fill('#ffffff')
      text(label, plotLeft + plotWidth - labelWidth + 5, lineY - 4.5, labelWidth, { size: 7.5, weight: 'semibold', color: colors.navy })
    }
    text('Parte do tempo em uso em cada meia hora do expediente.', plotLeft, plotTop + plotHeight + 20, plotWidth, { size: 8, color: colors.muted })
  } }
}

function mapChart(pattern) {
  const rowHeight = 20, height = pattern.map.length * rowHeight + 46
  return { name: 'Mapa da semana (tempo em uso por dia e horário)', columns: [], rows: [], height, draw: (ctx) => {
    const { doc, x, y, width, text } = ctx
    const labelWidth = 96, cell = (width - labelWidth) / (pattern.hours.length + 1)
    pattern.hours.forEach((hour, index) => text(`${hour}h`, x + labelWidth + cell * index, y + 2, cell, { size: 7.5, color: colors.muted, align: 'center' }))
    text('Dia todo', x + labelWidth + cell * pattern.hours.length, y + 2, cell, { size: 7.5, color: colors.muted, align: 'center' })
    pattern.map.forEach((row, line) => {
      const top = y + 14 + line * rowHeight
      text(row.name, x, top + 5, labelWidth, { size: 8.5, weight: 'medium', color: colors.ink })
      row.cells.forEach((item, index) => {
        const left = x + labelWidth + cell * index
        if (item.kind !== 'work') return text(item.kind === 'lunch' ? 'almoço' : '', left, top + 6, cell, { size: 6.5, color: '#9aa5b1', align: 'center' })
        const level = levelOf(item.occupancy)
        doc.roundedRect(left + 1, top + 1, cell - 2, rowHeight - 2, 3).fill(levels[level])
        text(percent(item.occupancy), left, top + 6, cell, { size: 7.5, color: level > 3 ? '#ffffff' : colors.ink, align: 'center' })
      })
      text(percent(row.occupancy), x + labelWidth + cell * row.cells.length, top + 5, cell, { size: 8.5, weight: 'semibold', color: colors.navy, align: 'center' })
    })
    legend(ctx, ['Sem uso', 'até 20%', '21% a 40%', '41% a 60%', '61% a 80%', 'acima de 80%'].map((label, level) => [levels[level], label]), y + 14 + pattern.map.length * rowHeight + 10)
  } }
}

function notesOf(report) {
  const { previous, totals } = report, machine = report.kind === 'machine'
  return [
    `Expediente: ${report.schedule}.`,
    `Ocupação = tempo em uso no expediente ÷ (tempo em uso + tempo ocioso). O almoço, os feriados${machine ? ' e a manutenção' : ''} não contam como ociosidade.`,
    machine ? null : 'Horas de uso somam o tempo de cada pessoa no serviço; a ocupação conta uma vez o tempo com pelo menos uma pessoa.',
    previous ? `Período anterior (${dateText(previous.start)} a ${dateText(previous.end)}): ${hoursText(previous.used)} de uso e ocupação de ${percent(previous.occupancy)}.` : null,
    totals.outside || totals.lunch ? `Fora do expediente: ${hoursText(totals.outside)}; durante o almoço: ${hoursText(totals.lunch)}.` : null,
    report.value.rate ? `Valor das horas ${machine ? 'paradas' : 'sem uso'} no expediente: ${money(report.value.idle)}. Valores calculados pelo valor/hora do cadastro: ${money(report.value.rate)}.` : null,
    report.recordsFrom ? `O sistema tem registros a partir de ${dateText(report.recordsFrom)}.` : null,
    report.running ? `Contado até ${moment(report.until)}.` : null,
  ].filter(Boolean)
}

const statusOf = (day) => day.holiday ? `Feriado: ${day.holiday}` : day.status === 'off' ? 'Sem expediente' : day.used ? 'Com uso' : 'Sem uso'
function tables(report, pattern, excel) {
  const hours = (ms) => excel ? Math.round(Math.max(0, ms || 0) / 60000) * 60000 / DAY : clock(ms)
  const rate = (value) => excel ? value ?? '' : value == null ? '' : percent(value)
  const count = (value) => value || 0
  const difference = (row) => row.difference == null ? '' : excel ? Math.round(row.difference / 60000) / 60 : `${row.difference < 0 ? '−' : '+'}${clock(Math.abs(row.difference))}`
  const machine = report.kind === 'machine', stopped = machine ? 'Parada' : 'Sem uso'
  const list = (values) => values.join(', '), names = (values) => upperText(list(values))
  return [
    { name: 'Padrões de uso', columns: ['Padrão', 'Detalhe'], rows: pattern.insights.map((item) => [item.text, item.detail]) },
    { name: 'Quem mais utilizou', columns: ['Colaborador', 'Horas de uso', 'Participação', 'Dias', 'OS', 'Peças', 'Último uso'], rows: report.people.map((row) => [upperText(row.name), hours(row.ms), rate(row.share), count(row.days), count(row.orders), count(row.pieces), moment(row.lastAt)]) },
    { name: 'OS atendidas', columns: ['OS', 'Título', 'Etapas', 'Colaboradores', 'Horas de uso', 'Peças', 'Último uso'], rows: report.orders.map((row) => [row.code, row.title, list(row.stages), names(row.people), hours(row.ms), count(row.pieces), row.active ? 'Em uso agora' : moment(row.lastAt)]) },
    { name: machine ? 'Paradas por motivo' : 'Tempo sem uso por motivo', columns: ['Motivo', 'Ocorrências', `${stopped} em seguida`], rows: report.stops.map((row) => [row.reason, count(row.count), hours(row.ms)]) },
    { name: 'Previsto e realizado', columns: ['OS', 'Título', 'Previsto', 'Realizado', excel ? 'Diferença (h)' : 'Diferença', 'Situação'], rows: report.planned.rows.map((row) => [row.code, row.title, row.planned ? hours(row.planned) : 'Sem previsão', hours(row.real), difference(row), row.finished ? 'Concluída' : 'Em produção']) },
    ...(machine ? [{ name: 'Manutenções', columns: ['Início', 'Fim', 'Motivo', 'Informado por', 'Tempo no expediente'], rows: report.maintenance.map((row) => [moment(row.start), row.end ? moment(row.end) : 'Em manutenção', row.reason, names([...new Set([row.startedBy, row.endedBy].filter(Boolean))]), hours(row.lost)]) }] : []),
    { name: 'Por dia', columns: ['Dia', 'Horas de uso', 'Fora do expediente', stopped, 'Ocupação', 'Colaboradores', 'Situação', ...(excel && machine ? ['Em manutenção'] : [])], rows: report.days.filter((day) => ['work', 'off'].includes(day.status) && (day.status === 'work' || day.used)).map((day) => [excel ? dateText(day.date) : dayText(day.date), hours(day.used), hours(outsideOf(day)), hours(day.idle), rate(day.occupancy), names(day.people), statusOf(day), ...(excel && machine ? [hours(day.maintenance)] : [])]) },
    ...(excel ? [
      { name: 'Curva de uso', columns: ['De', 'Até', 'Ocupação', 'Dias com uso', 'Dias de expediente'], rows: pattern.curve.filter((item) => item.kind === 'work').map((item) => [item.start, item.end, rate(item.occupancy), item.usedDays, item.days]) },
      { name: 'Mapa da semana', columns: ['Dia', ...pattern.hours.map((hour) => `${hour}h`), 'Dia todo'], rows: pattern.map.map((row) => [row.name, ...row.cells.map((item) => item.kind === 'work' ? rate(item.occupancy) : ''), rate(row.occupancy)]), percent: true },
    ] : []),
    { name: 'Registros', columns: ['Início', 'Fim', 'Duração', 'Colaborador', 'OS', 'Etapa', 'Encerramento', ...(excel ? ['Título', 'Peças', 'Lançado por'] : [])], rows: report.sessions.map((row) => [moment(row.start), row.end ? moment(row.end) : 'Em uso agora', hours(row.durationMs), upperText(row.employeeName), row.orderCode, row.stageName, row.ending, ...(excel ? [row.title, row.pieces, upperText(row.manualBy)] : [])]) },
  ]
}

const headerOf = (report) => {
  const { totals, value, ranking } = report
  return {
    title: `Análise de uso · ${upperText(report.resource.name)}`, eyebrow: words[report.kind].eyebrow, generatedAt: report.generatedAt, start: report.start, end: report.end, notes: notesOf(report),
    summary: [['Horas de uso', hoursText(totals.used)], ['Ocupação do expediente', percent(totals.occupancy)], [words[report.kind].stopped, hoursText(totals.idle)], ['Posição no ranking', ranking.own ? `${ranking.own.position}º de ${ranking.total}` : 'Sem uso no período'], ...(value.rate ? [['Valor das horas de uso', money(value.used)]] : [])],
  }
}

export function analysisPdf(report, { base = 'period' } = {}) {
  const pattern = report.patterns[base]
  const sections = [daysChart(report), ...rankingChart(report), ...(pattern.usedDays ? [curveChart(pattern), mapChart(pattern)] : []), ...tables(report, pattern, false)]
  return exportPdf({ ...headerOf(report), highlight: true, sections }, { orientation: 'landscape' })
}

const HOUR_COLUMNS = new Set(['Horas de uso', 'Previsto', 'Realizado', 'Parada', 'Sem uso', 'Parada em seguida', 'Sem uso em seguida', 'Fora do expediente', 'Tempo no expediente', 'Em manutenção', 'Duração'])
export function analysisWorkbook(report, { base = 'period' } = {}) {
  const sections = tables(report, report.patterns[base], true).map((section) => ({ ...section, formats: section.columns.map((label, index) => HOUR_COLUMNS.has(label) ? '[h]:mm' : ['Ocupação', 'Participação'].includes(label) || (section.percent && index > 0) ? '0%' : label === 'Diferença (h)' ? '0.00' : '0') }))
  return exportWorkbook({ ...headerOf(report), sections })
}
