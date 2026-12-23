import test from 'node:test'
import assert from 'node:assert/strict'
import { previousPeriod, resourceAnalysis, resourceDay } from '../server/resourceAnalysis.js'
import { addDays, datesBetween, weekdayOf } from '../server/productivityRules.js'

// Monday to Thursday 07:30–12:00 and 13:00–17:30 (9 h), Friday until 16:30 (8 h). 7 September 2026 is a holiday (Monday).
const HOUR = 3600000
const at = (date, time) => new Date(`${date}T${time}:00-03:00`).toISOString()
const hours = (ms) => Math.round(ms / HOUR * 100) / 100
const names = { torno: 'Torno CNC', fresa: 'Fresadora', serra: 'Serra fita' }
let sequence = 0
// One session: who, where, when, how it ended.
function use({ machine = null, service = null, person = 'Ana', date, from, to, type = 'paused', reason = 'Almoço', pieces = 0, stage = 'Tornearia' }) {
  const id = `s${++sequence}`, base = { sessionId: id, employeeId: person, employeeName: person, machineId: machine, machineName: machine && (names[machine] || machine), laborServiceId: service, laborServiceName: service }
  return [
    { ...base, type: 'started', workStageName: stage, at: at(date, from) },
    ...(pieces ? [{ ...base, type: 'stage_progress', stageName: stage, quantity: pieces, at: at(date, to) }] : []),
    { ...base, type, reason: type === 'paused' ? reason : null, at: at(date, to) },
  ]
}
const order = (code, events, fields = {}) => ({ code, service: `Peça ${code}`, title: '', quantity: 10, operation: { activeSessions: [] }, operationEvents: events, ...fields })
const storeOf = (fields = {}) => ({ machines: [{ id: 'torno', name: 'Torno CNC', type: 'Torno', sector: 'Usinagem', hourlyRate: 100 }, { id: 'fresa', name: 'Fresadora', hourlyRate: 80 }, { id: 'serra', name: 'Serra fita', hourlyRate: 50 }], laborServices: [{ id: 'solda', name: 'Soldagem', hourlyRate: 60 }, { id: 'pintura', name: 'Pintura', hourlyRate: 40 }], ...fields })
const analysis = (options) => resourceAnalysis({ kind: 'machine', id: 'torno', store: storeOf(), now: Date.parse(at('2026-10-20', '08:00')), ...options })

test('the use splits into schedule, lunch and outside, and the idle time only exists within the schedule', () => {
  const orders = [order('OS-1', [
    ...use({ machine: 'torno', date: '2026-09-01', from: '07:00', to: '12:30', pieces: 3 }),
    ...use({ machine: 'torno', person: 'Bruno', date: '2026-09-01', from: '14:00', to: '18:00', type: 'stage_completed' }),
  ])]
  const report = analysis({ orders, start: '2026-09-01', end: '2026-09-01' })
  assert.deepEqual([hours(report.totals.used), hours(report.totals.within), hours(report.totals.lunch), hours(report.totals.outside)], [9.5, 8, 0.5, 1])
  assert.equal(hours(report.totals.idle), 1)
  assert.equal(hours(report.totals.schedule), 9)
  assert.equal(report.totals.occupancy, 8 / 9)
  assert.equal(report.totals.pieces, 3)
  assert.deepEqual(report.value, { rate: 100, used: 950, idle: 100 })
  assert.deepEqual(report.people.map((person) => [person.name, hours(person.ms), person.days, person.pieces]), [['Ana', 5.5, 1, 3], ['Bruno', 4, 1, 0]])
  // The hour after the lunch came from the pause of the morning.
  assert.deepEqual(report.stops.map((stop) => [stop.reason, stop.count, hours(stop.ms)]), [['Almoço', 1, 1], ['Etapa concluída', 1, 0]])
  assert.equal(report.previous, null)
})

test('two people at once count once on a machine and add up on a service', () => {
  const events = (field) => [...use({ [field]: field === 'machine' ? 'torno' : 'solda', date: '2026-09-02', from: '08:00', to: '10:00' }), ...use({ [field]: field === 'machine' ? 'torno' : 'solda', person: 'Bruno', date: '2026-09-02', from: '09:00', to: '11:00' })]
  const machine = analysis({ orders: [order('OS-1', events('machine'))], start: '2026-09-02', end: '2026-09-02' })
  assert.equal(hours(machine.totals.used), 3)
  assert.equal(hours(machine.totals.idle), 6)
  const service = analysis({ kind: 'service', id: 'solda', orders: [order('OS-1', events('service'))], start: '2026-09-02', end: '2026-09-02' })
  assert.equal(hours(service.totals.used), 4)
  assert.equal(hours(service.totals.occupied), 3)
  assert.equal(hours(service.totals.idle), 6)
  assert.equal(service.orders[0].ms, 4 * HOUR)
  assert.deepEqual(service.maintenance, [])
})

test('holidays, weekends and the days before the first record are not idle time', () => {
  const orders = [order('OS-1', use({ machine: 'fresa', date: '2026-09-03', from: '08:00', to: '09:00' }))]
  // 3 (Thursday), 4 (Friday), 5 and 6 (weekend), 7 (holiday), 8 (Tuesday).
  const report = analysis({ orders, start: '2026-09-01', end: '2026-09-08' })
  assert.equal(report.recordsFrom, '2026-09-03')
  assert.equal(hours(report.totals.schedule), 9 + 8 + 9)
  assert.equal(report.totals.workingDays, 3)
  assert.equal(report.totals.used, 0)
  assert.deepEqual(report.days.map((day) => day.status), ['none', 'none', 'work', 'work', 'off', 'off', 'off', 'work'])
  assert.ok(report.days[6].holiday)
  assert.deepEqual(report.stops.map((stop) => [stop.reason, stop.count]), [['Dia sem uso', 3]])
  assert.equal(report.ranking.own, null)
  assert.equal(report.lastUse, null)
})

test('the maintenance is not idle time and tells how much of the schedule it took', () => {
  const store = storeOf()
  store.machines[0].maintenanceHistory = [{ since: at('2026-09-02', '11:00'), until: at('2026-09-02', '15:00'), reason: 'Troca de óleo', startedBy: 'Rafael', endedBy: 'Rafael' }]
  const report = analysis({ store, orders: [order('OS-1', use({ machine: 'torno', date: '2026-09-02', from: '07:30', to: '11:00' }))], start: '2026-09-02', end: '2026-09-02' })
  assert.equal(hours(report.totals.maintenance), 3)
  assert.equal(hours(report.totals.idle), 2.5)
  assert.equal(report.totals.occupancy, 3.5 / 6)
  assert.deepEqual(report.maintenance.map((row) => [row.reason, hours(row.ms), hours(row.lost), row.active]), [['Troca de óleo', 4, 3, false]])
})

test('the ranking shows five and the place of the resource below them', () => {
  const store = storeOf({ machines: Array.from({ length: 14 }, (_, index) => ({ id: `m${index + 1}`, name: `Máquina ${String(index + 1).padStart(2, '0')}`, hourlyRate: 10 })) })
  // Máquina 01 the most used … Máquina 12 the least; 13 and 14 without use.
  const events = Array.from({ length: 12 }, (_, index) => use({ machine: `m${index + 1}`, person: `P${index}`, date: '2026-09-02', from: '08:00', to: `${String(8 + Math.floor((60 - index * 4) / 60)).padStart(2, '0')}:${String((60 - index * 4) % 60).padStart(2, '0')}` })).flat()
  const rank = (id) => analysis({ store, id, orders: [order('OS-1', events)], start: '2026-09-01', end: '2026-09-30' }).ranking
  const last = rank('m12')
  assert.deepEqual(last.top.map((row) => row.position), [1, 2, 3, 4, 5])
  assert.deepEqual([last.below.position, last.below.name, last.gap, last.total, last.used], [12, 'Máquina 12', true, 14, 12])
  assert.deepEqual([rank('m6').below.position, rank('m6').gap], [6, false])
  assert.deepEqual([rank('m2').below, rank('m2').gap, rank('m2').own.position, rank('m2').top[1].self], [null, false, 2, true])
  assert.deepEqual([rank('m14').own, rank('m14').below, rank('m14').gap], [null, null, false])
})

test('a machine that stops every afternoon is found in the curve, the map and the sentences', () => {
  const dates = datesBetween('2026-08-31', '2026-09-30').filter((date) => ![0, 6].includes(weekdayOf(date)) && date !== '2026-09-07')
  const events = dates.flatMap((date) => [
    ...use({ machine: 'torno', date, from: '07:30', to: '12:00' }),
    // Used in the afternoon only on Tuesdays, for one hour.
    ...(weekdayOf(date) === 2 ? use({ machine: 'torno', person: 'Bruno', date, from: '13:00', to: '14:00', reason: 'Fim do turno' }) : []),
  ])
  const report = analysis({ orders: [order('OS-1', events)], start: '2026-09-01', end: '2026-09-30' })
  const pattern = report.patterns.period
  const slot = (start) => pattern.curve.find((item) => item.start === start)
  assert.equal(pattern.curve[0].start, '7h30')
  assert.equal(pattern.curve.at(-1).end, '17h30')
  assert.equal(slot('8h').occupancy, 1)
  assert.equal(slot('12h').kind, 'lunch')
  assert.equal(slot('15h').occupancy, 0)
  assert.ok(slot('13h').occupancy > 0.2 && slot('13h').occupancy < 0.3)
  assert.deepEqual(pattern.map.map((row) => row.name), ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira'])
  const tuesday = pattern.map[1], cell = (hour) => tuesday.cells.find((item) => item.hour === hour)
  assert.deepEqual([cell(13).occupancy, cell(14).occupancy, cell(12).kind], [1, 0, 'lunch'])
  const texts = pattern.insights.map((item) => item.text)
  assert.ok(texts.includes('Costuma ficar parada à tarde, das 13h às 17h30.'), texts.join('\n'))
  assert.ok(texts.includes('Ficou parada a tarde inteira em 16 de 21 dias.'), texts.join('\n'))
  assert.ok(texts.includes('Maior uso de manhã, das 7h30 às 12h.'), texts.join('\n'))
  // The same reading for a service, in its own words.
  const service = analysis({ kind: 'service', id: 'solda', orders: [order('OS-1', dates.flatMap((date) => use({ service: 'solda', date, from: '07:30', to: '12:00' })))], start: '2026-09-01', end: '2026-09-30' })
  assert.ok(service.patterns.period.insights.some((item) => item.text === 'Costuma ficar sem uso à tarde, das 13h às 17h30.'))
})

test('few days, no use and hardly any use do not become a pattern', () => {
  const week = analysis({ orders: [order('OS-1', use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '12:00' }))], start: '2026-09-01', end: '2026-09-02' })
  assert.match(week.patterns.period.insights[0].text, /não há dias suficientes/)
  const rare = analysis({ orders: [order('OS-1', use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '09:00' }))], start: '2026-09-01', end: '2026-09-30' })
  assert.match(rare.patterns.period.insights[0].text, /^Uso ocasional/)
  assert.equal(rare.patterns.period.insights.length, 1)
  const none = analysis({ id: 'serra', orders: [order('OS-1', use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '09:00' }))], start: '2026-09-01', end: '2026-09-30' })
  assert.equal(none.patterns.period.insights[0].text, 'Sem nenhum uso em 21 dias de expediente.')
})

test('the period before is a whole month or week and stops at the same day while the current one runs', () => {
  assert.deepEqual(previousPeriod('2026-12-01', '2026-12-31'), { start: '2026-11-01', end: '2026-11-30' })
  assert.deepEqual(previousPeriod('2026-03-01', '2026-03-31'), { start: '2026-02-01', end: '2026-02-28' })
  assert.deepEqual(previousPeriod('2026-12-20', '2026-12-26'), { start: '2026-12-13', end: '2026-12-19' })
  const orders = [order('OS-1', [...use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '10:00' }), ...use({ machine: 'torno', date: '2026-09-25', from: '08:00', to: '12:00' }), ...use({ machine: 'torno', date: '2026-10-01', from: '08:00', to: '11:00' })])]
  const running = analysis({ orders, start: '2026-10-01', end: '2026-10-31' })
  assert.equal(running.running, true)
  assert.deepEqual([running.previous.start, running.previous.end, running.previous.partial, hours(running.previous.used)], ['2026-09-01', '2026-09-20', true, 2])
  const closed = analysis({ orders, start: '2026-10-01', end: '2026-10-31', now: Date.parse(at('2026-11-10', '08:00')) })
  assert.deepEqual([closed.previous.end, closed.previous.partial, hours(closed.previous.used)], ['2026-09-30', false, 6])
})

test('planned against used, for the stages of the OS planned on it', () => {
  const planned = order('OS-1', [...use({ machine: 'torno', date: '2026-08-31', from: '08:00', to: '10:00' }), ...use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '11:00' })], { title: 'Eixo do redutor', resources: { stages: ['torno'], stageTimes: { torno: 240 }, stageResources: { torno: { type: 'machine', id: 'torno', name: 'Torno CNC' } } } })
  const other = order('OS-2', use({ machine: 'torno', date: '2026-09-02', from: '08:00', to: '09:00' }))
  const report = analysis({ orders: [planned, other], start: '2026-09-01', end: '2026-09-30' })
  // The time of the OS before the period counts too: 2 h + 3 h against 4 h.
  assert.deepEqual(report.planned.rows.map((row) => [row.code, hours(row.planned), hours(row.real), row.difference == null ? null : hours(row.difference)]), [['OS-1', 4, 5, 1], ['OS-2', 0, 1, null]])
  assert.deepEqual([hours(report.planned.planned), hours(report.planned.real), report.planned.unplanned], [4, 5, 1])
  assert.equal(report.orders.find((row) => row.code === 'OS-1').title, 'Eixo do redutor')
  assert.equal(hours(report.orders.find((row) => row.code === 'OS-1').ms), 3)
})

test('the day tells who used it, when, and why it stood still', () => {
  const orders = [order('OS-1', [
    ...use({ machine: 'torno', date: '2026-09-02', from: '08:00', to: '11:00', reason: 'Falta de material', pieces: 2 }),
    ...use({ machine: 'torno', person: 'Bruno', date: '2026-09-02', from: '13:00', to: '18:30', type: 'completed' }),
  ])]
  const day = resourceDay({ kind: 'machine', id: 'torno', store: storeOf(), orders, date: '2026-09-02', now: Date.parse(at('2026-09-10', '08:00')) })
  assert.deepEqual([day.weekday, day.status, day.running], ['Quarta-feira', 'work', false])
  assert.deepEqual([day.window.start, day.window.end], [at('2026-09-02', '07:00'), at('2026-09-02', '19:00')])
  assert.deepEqual(day.people.map((person) => [person.name, hours(person.ms), person.parts.length]), [['Bruno', 5.5, 1], ['Ana', 3, 1]])
  assert.deepEqual(day.sessions.map((session) => [session.employeeName, session.start, session.ending]), [['Ana', at('2026-09-02', '08:00'), 'Pausa: Falta de material'], ['Bruno', at('2026-09-02', '13:00'), 'OS concluída']])
  assert.deepEqual(day.idle.map((gap) => [gap.reason, hours(gap.ms)]), [['Antes do primeiro uso do dia', 0.5], ['Falta de material', 1]])
  assert.deepEqual([hours(day.totals.used), hours(day.totals.outside), hours(day.totals.idle), day.totals.pieces, day.totals.orders], [8.5, 1, 1.5, 2, 1])
  const empty = resourceDay({ kind: 'machine', id: 'serra', store: storeOf(), orders, date: '2026-09-05', now: Date.parse(at('2026-09-10', '08:00')) })
  assert.deepEqual([empty.status, empty.sessions.length, empty.idle.length], ['off', 0, 0])
  assert.equal(resourceDay({ kind: 'machine', id: 'torno', store: storeOf(), orders, date: '2026-08-20', now: Date.parse(at('2026-09-10', '08:00')) }).status, 'none')
  assert.equal(resourceDay({ kind: 'machine', id: 'x', store: storeOf(), orders, date: '2026-09-02' }), null)
})

test('work past midnight is split between the days and its pieces counted once', () => {
  const events = use({ machine: 'torno', date: '2026-09-02', from: '22:00', to: '23:00', pieces: 4 }).map((event) => event.type === 'started' ? event : { ...event, at: at(addDays('2026-09-02', 1), '02:00') })
  const orders = [order('OS-1', events)], now = Date.parse(at('2026-09-10', '08:00'))
  const report = analysis({ orders, start: '2026-09-02', end: '2026-09-03', now })
  assert.deepEqual(report.days.map((day) => [hours(day.used), hours(day.outside), day.pieces]), [[2, 2, 4], [2, 2, 0]])
  assert.equal(report.totals.pieces, 4)
  const first = resourceDay({ kind: 'machine', id: 'torno', store: storeOf(), orders, date: '2026-09-02', now })
  assert.equal(first.sessions[0].ending, 'Continuou no dia seguinte')
  assert.deepEqual(report.stops.find((stop) => stop.reason === 'Almoço').count, 1)
})

test('somebody using it now', () => {
  const now = Date.parse(at('2026-09-02', '10:00'))
  const orders = [{ ...order('OS-9', [{ type: 'started', sessionId: 'live', employeeId: 'Ana', employeeName: 'Ana', machineId: 'torno', machineName: 'Torno CNC', workStageName: 'Tornearia', at: at('2026-09-02', '09:00') }]), operation: { activeSessions: [{ id: 'live', employeeId: 'Ana', employeeName: 'Ana', machineId: 'torno', startedAt: at('2026-09-02', '09:00'), tokenHash: 'secret' }] } }]
  const report = analysis({ orders, start: '2026-09-01', end: '2026-09-30', now })
  assert.deepEqual(report.inUse.map((item) => [item.employeeName, item.orderCode]), [['Ana', 'OS-9']])
  assert.equal(report.sessions[0].end, null)
  assert.equal(hours(report.totals.schedule), 2.5)
  assert.equal(report.days.at(-1).status, 'future')
  assert.ok(!JSON.stringify(report).includes('secret'))
})

test('the PDF and the Excel tell the same period', async () => {
  const { analysisPdf, analysisWorkbook } = await import('../server/resourceAnalysisPdf.js')
  const { default: ExcelJS } = await import('exceljs')
  const dates = datesBetween('2026-09-01', '2026-09-30').filter((date) => ![0, 6].includes(weekdayOf(date)) && date !== '2026-09-07')
  const store = storeOf()
  store.machines[0].maintenanceHistory = [{ since: at('2026-09-10', '13:00'), until: at('2026-09-10', '15:00'), reason: 'Troca de óleo', startedBy: 'Rafael', endedBy: 'Rafael' }]
  const report = analysis({ store, orders: [order('OS-1', dates.flatMap((date) => use({ machine: 'torno', date, from: '07:30', to: '11:00', pieces: 1 })))], start: '2026-09-01', end: '2026-09-30' })
  for (const base of ['period', 'recent']) assert.equal((await analysisPdf(report, { base })).subarray(0, 5).toString(), '%PDF-')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await analysisWorkbook(report))
  const sheet = (name) => workbook.worksheets.find((item) => item.name.endsWith(name))
  const people = sheet('Quem mais utilizou')
  assert.deepEqual([people.getCell('A2').value, people.getCell('B2').numFmt, people.getCell('C2').value, people.getCell('F2').value], ['ANA', '[h]:mm', 1, 21])
  // 21 days of 3h30: 73:30, as a time that adds up.
  assert.ok(Math.abs(people.getCell('B2').value * 24 - 73.5) < 0.001 || people.getCell('B2').value instanceof Date)
  assert.equal(sheet('Registros').rowCount, 22)
  assert.ok(sheet('Curva de uso') && sheet('Mapa da semana') && sheet('Manutenções'))
  // A machine without any use still makes both files.
  const empty = analysis({ id: 'serra', orders: [order('OS-1', use({ machine: 'torno', date: '2026-09-01', from: '08:00', to: '09:00' }))], start: '2026-09-01', end: '2026-09-30' })
  assert.ok((await analysisPdf(empty)).length > 1000)
  assert.ok((await analysisWorkbook(empty)).byteLength > 1000)
})
