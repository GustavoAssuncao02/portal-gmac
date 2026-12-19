import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkflowFixture } from './workflowFixture.js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import ExcelJS from 'exceljs'
import { DEFAULT_WEEK, dayPlan, markAbsence, productivityReport, removeVacation, saveSchedule, saveVacation, validWeek, weekText } from '../server/productivityRules.js'
import { productivityPdf } from '../server/productivityPdf.js'
import { describeActivity } from '../server/developerActivities.js'
import { MENU_GROUPS, pageAllowed } from '../server/menuOrder.js'
import { normalizeHomeLayout } from '../server/homeWidgets.js'

// Produtividade (2026-12-15): the hours of each employee split into produtivas (since 2026-12-18 also the ones outside the
// schedule), ociosas and refeição, and the days without record. The people, machines and OS here are made up. The week of 06/12/2026
// (Sunday) to 12/12/2026 (Saturday); Thursday 10/12 is a holiday nobody answered (no work).
const at = (day, hour, minute = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-03:00`
const H = 3600000, M = 60000
const employees = [
  { id: 1, name: 'Ana Teste', type: 'operator', active: true, sectorIds: ['s1'] },
  { id: 2, name: 'Bruno Teste', type: 'both', active: true, sectorIds: ['s2'] },
  { id: 3, name: 'Carla Escritório', type: 'administrative', active: true, sectorIds: [] },
  { id: 4, name: 'Dani Inativa', type: 'operator', active: false, sectorIds: ['s1'] },
]
const store = () => ({ sectors: [{ id: 's1', name: 'Usinagem' }, { id: 's2', name: 'Montagem' }], planningHolidays: [{ date: '2026-12-10', name: 'Feriado de teste' }] })
const ana = { employeeId: 1, employeeName: 'Ana Teste' }, bruno = { employeeId: 2, employeeName: 'Bruno Teste' }, ze = { employeeId: 9, employeeName: 'Zé Antigo' }
const torno = { machineId: 'torno', machineName: 'Torno CNC' }, fresa = { machineId: 'fresa', machineName: 'Fresadora' }, montagem = { laborServiceId: 'mont', laborServiceName: 'Serviço de montagem' }
const orders = () => [
  { code: 'OS-1', service: 'Eixo', operation: { activeSessions: [] }, operationEvents: [
    { type: 'started', sessionId: 'a1', ...ana, ...torno, workStageName: 'Tornearia', at: at(7, 7, 40) },
    { type: 'paused', sessionId: 'a1', ...ana, ...torno, reason: 'Troca de atividade', at: at(7, 10) },
    { type: 'resumed', sessionId: 'a2', ...ana, ...torno, workStageName: 'Tornearia', at: at(7, 10, 30) },
    { type: 'paused', sessionId: 'a2', ...ana, ...torno, reason: 'Horário de almoço', at: at(7, 12) },
    { type: 'started', sessionId: 'z1', ...ze, ...torno, workStageName: 'Tornearia', at: at(9, 8) },
    { type: 'stage_completed', sessionId: 'z1', ...ze, ...torno, at: at(9, 9) },
  ] },
  { code: 'OS-2', service: 'Montagem final', operation: { activeSessions: [] }, operationEvents: [
    { type: 'started', sessionId: 'a3', ...ana, ...montagem, workStageName: 'Montagem', at: at(7, 13) },
    { type: 'stage_progress', sessionId: 'a3', ...ana, stageName: 'Montagem', quantity: 2, at: at(7, 15) },
    { type: 'stage_completed', sessionId: 'a3', ...ana, ...montagem, at: at(7, 17, 30) },
    { type: 'started', sessionId: 'a4', ...ana, ...montagem, at: at(7, 18) },
    { type: 'paused', sessionId: 'a4', ...ana, ...montagem, reason: 'Fim', at: at(7, 19) },
    { type: 'started', sessionId: 'a5', ...ana, ...montagem, at: at(12, 8) },
    { type: 'paused', sessionId: 'a5', ...ana, ...montagem, reason: 'Fim', at: at(12, 10) },
  ] },
  { code: 'OS-3', service: 'Polia', operation: { activeSessions: [] }, operationEvents: [
    { type: 'started', sessionId: 'b1', ...bruno, ...fresa, at: at(8, 7, 30) },
    { type: 'paused', sessionId: 'b1', ...bruno, ...fresa, reason: 'Fim do expediente', at: at(8, 17, 30) },
    // Forgotten running through the night: "pode ter ficado aberta".
    { type: 'started', sessionId: 'b2', ...bruno, ...fresa, at: at(9, 16) },
    { type: 'paused', sessionId: 'b2', ...bruno, ...fresa, reason: 'Fim', at: at(10, 2) },
    // Entered by hand in the office.
    { type: 'started', sessionId: 'b3', ...bruno, ...montagem, manual: { adminId: 0, adminName: 'Gerente' }, at: at(11, 7, 30) },
    { type: 'paused', sessionId: 'b3', ...bruno, ...montagem, reason: 'Fim', manual: { adminId: 0, adminName: 'Gerente' }, at: at(11, 16, 30) },
  ] },
]
const report = (options = {}) => productivityReport({ store: store(), orders: orders(), employees, start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(14, 12)), ...options })
const person = (result, id) => result.people.find((row) => row.id === String(id))
const parts = (row) => [row.expected, row.productive, row.idle, row.lunch, row.outside].map((ms) => ms / M)

test('Produtividade is a screen of Gestão Operacional and, like its widget, only for administrators', () => {
  assert.equal(MENU_GROUPS.operational.pages.at(-1), 'Produtividade')
  assert.equal(pageAllowed('Produtividade', 'admin'), true)
  assert.equal(pageAllowed('Produtividade', 'staff'), false)
  assert.equal(pageAllowed('Máquinas', 'staff'), true)
  const layout = [{ id: 'team-productivity', w: 2, h: 2 }]
  assert.deepEqual(normalizeHomeLayout(layout, 'admin'), layout)
  assert.deepEqual(normalizeHomeLayout(layout, 'staff'), [])
})

test('the default schedule is the one given on 2026-12-15 and reads in one line', () => {
  assert.equal(weekText(DEFAULT_WEEK), 'Seg a qui 07:30–12:00 e 13:00–17:30 · Sex 07:30–12:00 e 13:00–16:30')
  const monday = dayPlan('2026-12-07', DEFAULT_WEEK), friday = dayPlan('2026-12-11', DEFAULT_WEEK), sunday = dayPlan('2026-12-06', DEFAULT_WEEK)
  assert.deepEqual(monday.work.map((item) => (item.end - item.start) / M), [270, 270])
  assert.equal((monday.lunch[0].start - monday.start) / H, 12)
  assert.equal((friday.last - friday.start) / H, 16.5)
  assert.deepEqual(sunday.work, [])
  assert.deepEqual(dayPlan('2026-12-07', DEFAULT_WEEK, { name: 'Feriado', work: false }).work, [])
  assert.equal(dayPlan('2026-12-07', DEFAULT_WEEK, { name: 'Feriado', work: true }).work.length, 2)
})

test('each person: productive (within and outside the schedule), idle and lunch; lunch is never idle', () => {
  const result = report()
  // Monday: 9 h of schedule; 8h20 working, 10 min late and 30 min of "Troca de atividade" idle, the lunch, 1 h after 17:30.
  // Saturday: 2 h outside the schedule. Productive: 8h20 + 1h + 2h; the aproveitamento over those and the 40 min idle.
  assert.deepEqual(parts(person(result, 1)), [720, 680, 40, 60, 180])
  assert.equal(person(result, 1).within / M, 500)
  assert.equal(person(result, 1).presentDays, 1)
  assert.equal(person(result, 1).absentDays, 3)
  assert.equal(Math.round(person(result, 1).rate * 1000), 944)
  // Bruno: Tuesday whole (a session running through the lunch still leaves the lunch as lunch), Wednesday from 16:00
  // (7h30 idle, 6h30 outside until midnight), Thursday 2 h on a holiday, Friday entered by hand. The session of 10 hours
  // through midnight counts (and is shown to be checked).
  assert.deepEqual(parts(person(result, 2)), [34.5 * 60, 27 * 60, 7.5 * 60, 180, 8.5 * 60])
  assert.equal(person(result, 2).uncounted, 0)
  assert.equal(person(result, 2).absentDays, 1)
  // Removed from the registry: the name the sessions recorded, never "sem registro".
  const removed = person(result, 9)
  assert.equal(removed.name, 'Zé Antigo')
  assert.equal(removed.removed, true)
  assert.deepEqual(parts(removed), [540, 60, 480, 60, 0])
  assert.equal(removed.absentDays, 0)
  // Administrative and inactive employees without work are not listed.
  assert.deepEqual(result.people.map((row) => row.id).sort(), ['1', '2', '9'])
  assert.deepEqual(person(result, 1).sectors, ['Usinagem'])
  assert.deepEqual(person(result, 1).top.map((item) => [item.name, item.ms / M]), [['Serviço de montagem', 450], ['Torno CNC', 230]])
})

test('team totals, days, idle reasons, most used machines and the days without record', () => {
  const result = report()
  assert.deepEqual(parts(result.totals), [55.5 * 60, 39 * 60 + 20, 16 * 60 + 10, 300, 11.5 * 60])
  assert.equal(result.totals.absentDays, 4)
  assert.equal(result.totals.people, 3)
  assert.equal(Math.round(result.totals.rate * 1000), Math.round((39 * 60 + 20) / (55.5 * 60) * 1000))
  assert.deepEqual(result.buckets.map((bucket) => [bucket.start, bucket.status, bucket.present, bucket.absent]), [
    ['2026-12-06', 'off', 0, 0], ['2026-12-07', 'work', 1, 1], ['2026-12-08', 'work', 1, 1], ['2026-12-09', 'work', 2, 1],
    ['2026-12-10', 'off', 0, 0], ['2026-12-11', 'work', 1, 1], ['2026-12-12', 'off', 0, 0],
  ])
  assert.equal(result.buckets[4].holiday, 'Feriado de teste')
  assert.deepEqual([result.buckets[4].outside / H, result.buckets[4].productive / H], [2, 2])
  assert.deepEqual(result.idleReasons.map((item) => [item.reason, item.ms / M]), [['Sem motivo', 490], ['Etapa concluída', 450], ['Troca de atividade', 30]])
  assert.deepEqual(result.resources.map((item) => [item.name, item.kind, item.ms / M, item.people]), [['Fresadora', 'machine', 1140, 1], ['Serviço de montagem', 'service', 930, 2], ['Torno CNC', 'machine', 290, 2]])
  assert.deepEqual(result.absences.map((day) => [day.date, day.people.map((item) => item.name)]), [['2026-12-07', ['Bruno Teste']], ['2026-12-08', ['Ana Teste']], ['2026-12-09', ['Ana Teste']], ['2026-12-11', ['Ana Teste']]])
  assert.deepEqual(result.openSessions.map((item) => [item.name, item.orderCode, item.durationMs / H]), [['Bruno Teste', 'OS-3', 10]])
  assert.equal(result.previous.start, '2026-11-29')
  assert.equal(result.previous.rate, null)
  assert.equal(result.schedule.text, weekText(DEFAULT_WEEK))
})

test('the sector filter and one person', () => {
  assert.deepEqual(report({ sectorId: 's2' }).people.map((row) => row.name), ['Bruno Teste'])
  const one = report({ employeeId: '1' })
  assert.equal(one.people.length, 1)
  assert.deepEqual(one.days.map((day) => [day.date, day.status]), [['2026-12-06', 'off'], ['2026-12-07', 'present'], ['2026-12-08', 'absent'], ['2026-12-09', 'absent'], ['2026-12-10', 'off'], ['2026-12-11', 'absent'], ['2026-12-12', 'extra']])
  assert.deepEqual(parts(one.totals), parts(person(report(), 1)))
})

test('the record of one day, in order, with the pieces, the reasons and the lunch', () => {
  const day = report({ start: '2026-12-07', end: '2026-12-07', employeeId: '1' }).day
  assert.deepEqual(day.log.map((entry) => [entry.kind, entry.start.slice(11, 16), entry.durationMs / M]), [
    ['idle', '10:30', 10], ['work', '10:40', 140], ['idle', '13:00', 30], ['work', '13:30', 90], ['lunch', '15:00', 60], ['work', '16:00', 270], ['work', '21:00', 60],
  ])
  const [late, first, pause, second, , third, after] = day.log
  assert.equal(late.reason, 'Sem motivo')
  assert.equal(first.ending, 'Pausa')
  assert.equal(first.reason, 'Troca de atividade')
  assert.equal(first.resource, 'Torno CNC')
  assert.equal(pause.reason, 'Troca de atividade')
  assert.equal(second.reason, 'Horário de almoço')
  assert.equal(third.pieces, 2)
  assert.equal(third.ending, 'Etapa concluída')
  assert.equal(after.outsideMs, after.durationMs)
  assert.equal(day.hours[12].lunch, H)
  assert.equal(day.hours[18].outside, H)
  assert.equal(day.hours[18].productive, H)
  // The team view of the day lists everyone with the status of the day.
  const team = report({ start: '2026-12-07', end: '2026-12-07' }).day
  assert.deepEqual(team.people.map((row) => [row.name, row.status]), [['Ana Teste', 'present'], ['Bruno Teste', 'absent']])
})

// A made-up person with the records given as [session, day and hour, day and hour], all on the same OS and machine.
const worked = (periods, options = {}) => productivityReport({
  store: store(), employees: employees.slice(0, 1), start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(14, 12)), employeeId: '1', ...options,
  orders: [{ code: 'OS-7', service: 'Flange', operation: { activeSessions: [] }, operationEvents: periods.flatMap(([from, to], index) => [
    { type: 'started', sessionId: `w${index}`, ...ana, ...torno, at: from }, { type: 'paused', sessionId: `w${index}`, ...ana, ...torno, reason: 'Descanso', at: to },
  ]) }],
})

test('all the time worked on the day is productive, also at night: the case of 2026-12-18 (3h55 + 3h43), always with the hour of lunch', () => {
  const day = { start: '2026-12-09', end: '2026-12-09' }
  const result = worked([[at(9, 8, 5), at(9, 12)], [at(9, 17, 25), at(9, 21, 8)]], day)
  // 3h50 within the schedule plus 5 min until 17:30 and 3h38 after it.
  assert.deepEqual(parts(result.totals), [7 * 60 + 38 + 5 * 60, 7 * 60 + 38, 5 * 60, 60, 3 * 60 + 38])
  assert.equal(Math.round(result.totals.rate * 100), 60)
  assert.deepEqual(result.resources.map((item) => [item.name, item.ms / M]), [['Torno CNC', 7 * 60 + 38]])
  // Without a pause for the lunch, that hour is still refeição.
  assert.deepEqual(parts(worked([[at(9, 7, 30), at(9, 19)]], day).totals), [10.5 * 60, 10.5 * 60, 0, 60, 90])
})

test('a long day without schedule also has the hour of lunch; a short one, or one already stopped for an hour, does not lose it', () => {
  const day = { start: '2026-12-12', end: '2026-12-12' }
  assert.deepEqual(parts(worked([[at(12, 7), at(12, 15)]], day).totals), [420, 420, 0, 60, 420])
  assert.deepEqual(worked([[at(12, 7), at(12, 15)]], day).day.log.map((entry) => [entry.kind, entry.durationMs / M]), [['work', 480], ['lunch', 60]])
  assert.deepEqual(parts(worked([[at(12, 11, 30), at(12, 13, 30)]], day).totals), [120, 120, 0, 0, 120])
  assert.deepEqual(parts(worked([[at(12, 7), at(12, 11)], [at(12, 12), at(12, 16)]], day).totals), [480, 480, 0, 0, 480])
})

test('a session forgotten running for more than 12 hours does not add its time outside the schedule', () => {
  // Wednesday 16:00 until Friday 08:00: 1h30 within the schedule on Wednesday and 30 min on Friday.
  const result = worked([[at(9, 16), at(11, 8)]])
  const of = (date) => result.days.find((day) => day.date === date)
  assert.deepEqual(['2026-12-09', '2026-12-10', '2026-12-11'].map((date) => [of(date).productive / M, of(date).outside / M, of(date).uncounted / M]), [[90, 0, 390], [0, 0, 1440], [30, 0, 450]])
  assert.equal(result.openSessions.length, 1)
  assert.equal(result.resources[0].ms / M, 120)
  const [entry] = worked([[at(9, 16), at(11, 8)]], { start: '2026-12-10', end: '2026-12-10' }).day.log
  assert.deepEqual([entry.outsideMs, entry.uncountedMs / H, entry.openLong], [0, 24, true])
})

test('today: counted only up to now, someone working, someone late without record, the rest of the week still to come', () => {
  const live = [{ code: 'OS-9', service: 'Flange', operation: { activeSessions: [{ id: 'live', ...bruno, ...fresa, startedAt: at(15, 7, 30) }] }, operationEvents: [{ type: 'started', sessionId: 'live', ...bruno, ...fresa, at: at(15, 7, 30) }] }]
  const result = productivityReport({ store: store(), orders: live, employees, start: '2026-12-13', end: '2026-12-19', now: Date.parse(at(15, 10)) })
  assert.equal(person(result, 2).working, true)
  assert.deepEqual(parts(person(result, 2)).slice(0, 3), [150, 150, 0])
  assert.equal(person(result, 1).absentDays, 2)
  assert.deepEqual(result.buckets.map((bucket) => bucket.status), ['off', 'work', 'work', 'future', 'future', 'future', 'future'])
  assert.equal(result.until, new Date(Date.parse(at(15, 10))).toISOString())
})

test('a new schedule counts from its day on; the days before keep the old one', () => {
  const changed = store()
  const week = DEFAULT_WEEK.map((day, index) => index === 5 ? { start: '07:00', lunchStart: '', lunchEnd: '', end: '16:00' } : day)
  saveSchedule(changed, { from: '2026-12-11', week }, { name: 'Gerente' }, Date.parse(at(10, 9)))
  const result = productivityReport({ store: changed, orders: orders(), employees, start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(14, 12)), employeeId: '2' })
  const friday = result.days.find((day) => day.date === '2026-12-11')
  // Friday 07:00–16:00 without lunch: 07:30–16:00 productive, 30 min late, 30 min after 16:00 (productive as well).
  assert.deepEqual([friday.expected, friday.productive, friday.idle, friday.lunch, friday.outside].map((ms) => ms / M), [570, 540, 30, 0, 30])
  assert.equal(result.days.find((day) => day.date === '2026-12-08').expected, 9 * H)
  assert.equal(result.schedule.text, 'Seg a qui 07:30–12:00 e 13:00–17:30 · Sex 07:00–16:00')
  assert.deepEqual(result.schedule.versions, [{ from: '2026-12-11', by: 'Gerente', at: new Date(Date.parse(at(10, 9))).toISOString() }])
})

test('the schedule form is checked day by day', () => {
  const day = (fields) => DEFAULT_WEEK.map((item, index) => index === 1 ? { ...DEFAULT_WEEK[1], ...fields } : item)
  assert.throws(() => validWeek([]), /sete dias/)
  assert.throws(() => validWeek(day({ end: '07:00' })), /Segunda-feira: a saída precisa ser depois da entrada/)
  assert.throws(() => validWeek(day({ lunchEnd: '' })), /Segunda-feira: informe a saída e a volta do almoço/)
  assert.throws(() => validWeek(day({ lunchStart: '06:00', lunchEnd: '07:00' })), /almoço precisa ficar entre/)
  assert.throws(() => validWeek(DEFAULT_WEEK.map(() => null)), /pelo menos um dia/)
  assert.deepEqual(validWeek(day({ lunchStart: '', lunchEnd: '' }))[1], { start: '07:30', lunchStart: null, lunchEnd: null, end: '17:30' })
})

test('the reason of a day without record is marked and taken away', () => {
  const marked = store()
  markAbsence(marked, { date: '2026-12-07', employeeId: 2, reason: 'Atestado' }, { name: 'Gerente' })
  const reasonOf = () => productivityReport({ store: marked, orders: orders(), employees, start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(14, 12)) }).absences[0].people[0].reason
  assert.equal(reasonOf(), 'Atestado')
  assert.throws(() => markAbsence(marked, { date: '2026-12-07', employeeId: 2, reason: 'Passeio' }), /falta, férias, atestado ou folga/)
  markAbsence(marked, { date: '2026-12-07', employeeId: 2, reason: '' })
  assert.equal(reasonOf(), null)
  assert.deepEqual(marked.productivityAbsences, [])
})

test('Férias: the working days of the period are "De férias", not "Sem registro"; a day with record counts as usual', () => {
  const data = store()
  const ofWeek = (options = {}) => productivityReport({ store: data, orders: orders(), employees, start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(14, 12)), ...options })
  saveVacation(data, { id: 'v1', employeeId: 1, employeeName: 'Ana Teste', start: '2026-12-07', end: '2026-12-09', note: 'Férias coletivas' }, { actor: { name: 'Gerente' } })
  const result = ofWeek()
  // Monday she worked (it counts as usual); Tuesday and Wednesday are vacation; Friday is still without record.
  const ana = person(result, 1)
  assert.deepEqual([ana.absentDays, ana.vacationDays], [1, 2])
  assert.deepEqual(parts(ana), parts(person(report(), 1)))
  assert.deepEqual([result.totals.absentDays, result.totals.vacationDays], [2, 2])
  assert.deepEqual(result.absences.map((day) => [day.date, day.people.map((item) => item.name)]), [['2026-12-07', ['Bruno Teste']], ['2026-12-11', ['Ana Teste']]])
  assert.deepEqual(result.buckets.map((bucket) => bucket.vacation), [0, 0, 1, 1, 0, 0, 0])
  assert.deepEqual(result.vacations.map(({ name, start, end, days, workDays, note, by }) => ({ name, start, end, days, workDays, note, by })), [{ name: 'Ana Teste', start: '2026-12-07', end: '2026-12-09', days: 3, workDays: 3, note: 'Férias coletivas', by: 'Gerente' }])
  assert.deepEqual(ofWeek({ employeeId: '1' }).days.map((day) => day.status), ['off', 'present', 'vacation', 'vacation', 'off', 'absent', 'extra'])
  assert.deepEqual(ofWeek({ sectorId: 's2' }).vacations, [])
  // Vacation informed ahead: the days still to come are marked, without changing anything else.
  assert.deepEqual(productivityReport({ store: data, orders: orders(), employees, start: '2026-12-06', end: '2026-12-12', now: Date.parse(at(6, 12)), employeeId: '1' }).days.filter((day) => day.vacation).map((day) => [day.date, day.status]), [['2026-12-07', 'future'], ['2026-12-08', 'future'], ['2026-12-09', 'future']])

  assert.throws(() => saveVacation(data, { id: 'v2', employeeId: 1, employeeName: 'Ana Teste', start: '2026-12-09', end: '2026-12-20' }), /Ana Teste já tem férias de 07\/12\/2026 a 09\/12\/2026/)
  assert.throws(() => saveVacation(data, { id: 'v2', employeeId: 1, start: '2026-12-20', end: '2026-12-10' }), /não pode ser antes do primeiro/)
  assert.throws(() => saveVacation(data, { id: 'v2', employeeId: 1, start: '2026-01-01', end: '2027-12-31' }), /até 366 dias/)
  assert.throws(() => saveVacation(data, { id: 'v2', employeeId: '', start: '2026-12-20', end: '2026-12-21' }), /Escolha o colaborador/)
  // Edited (the same days can stay in it): who informed it stays, who changed it is kept too.
  saveVacation(data, { id: 'v1', employeeId: 1, employeeName: 'Ana Teste', start: '2026-12-08', end: '2026-12-11' }, { actor: { name: 'Outra pessoa' }, update: true })
  assert.deepEqual([person(ofWeek(), 1).absentDays, person(ofWeek(), 1).vacationDays], [0, 3])
  assert.deepEqual([data.productivityVacations[0].by, data.productivityVacations[0].changedBy], ['Gerente', 'Outra pessoa'])
  // Removed: the days without record come back.
  removeVacation(data, 'v1')
  assert.deepEqual([person(ofWeek(), 1).absentDays, person(ofWeek(), 1).vacationDays], [3, 0])
  assert.throws(() => removeVacation(data, 'v1'), /já foram removidas/)
  assert.throws(() => saveVacation(data, { id: 'v1', employeeId: 1, start: '2026-12-08', end: '2026-12-11' }, { update: true }), /removidas por outra pessoa/)
  // The activity log names what was done.
  assert.deepEqual([['POST', '/api/productivity/vacations'], ['PUT', '/api/productivity/vacations/v1'], ['DELETE', '/api/productivity/vacations/v1'], ['PUT', '/api/productivity/schedule'], ['PUT', '/api/productivity/absences']].map(([method, url]) => describeActivity(method, url, 200, {}).title),
    ['Férias informadas', 'Férias alteradas', 'Férias removidas', 'Expediente da produtividade alterado', 'Motivo de dia sem registro marcado'])
})

test('the PDF completo of a big team: the ranking goes on to the next pages, never a page (nearly) blank', async () => {
  // 40 made-up people: the ranking does not fit one page (the PDF of 2026-12-15 had pages 3 to 24 blank).
  const team = Array.from({ length: 40 }, (_, index) => ({ id: 100 + index, name: `Pessoa ${String(index + 1).padStart(2, '0')}`, type: 'operator', active: true, sectorIds: [] }))
  const events = team.flatMap((employee, index) => [
    { type: 'started', sessionId: `s${index}`, employeeId: employee.id, employeeName: employee.name, ...torno, at: at(7, 7, 30 + (index % 30)) },
    { type: 'paused', sessionId: `s${index}`, employeeId: employee.id, employeeName: employee.name, ...torno, reason: 'Fim', at: at(7, 16) },
  ])
  const result = productivityReport({ store: store(), orders: [{ code: 'OS-9', service: 'Teste', operation: { activeSessions: [] }, operationEvents: events }], employees: team, start: '2026-12-07', end: '2026-12-07', now: Date.parse(at(14, 12)) })
  const document = await getDocument({ data: new Uint8Array(await productivityPdf(result, { kind: 'full' })), useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= document.numPages; number++) pages.push((await (await document.getPage(number)).getTextContent()).items.map((item) => item.str).join(' '))
  assert.ok(document.numPages < 12, `${document.numPages} pages`)
  for (const [index, text] of pages.entries()) assert.ok(text.trim().split(/\s+/).length > 30, `page ${index + 1} nearly blank: ${text}`)
  assert.ok(pages.some((text) => text.includes('Ranking: horas produtivas (continuação)')))
  assert.match(pages.join(' '), /40\.\s*Pessoa/)
})

test('the API: administrators only, the period checked, the reasons, the schedule and the two PDFs', async (t) => {
  const f = await createWorkflowFixture()
  t.after(() => f.close())
  await f.mutateStore((data) => {
    Object.assign(data, store())
    data.employees = employees.map((item) => ({ ...item, identification: String(item.id).padStart(4, '0') }))
    data.orders = [...(data.orders || []), ...orders()]
  })
  const query = '/productivity?start=2026-12-06&end=2026-12-12'
  const result = await f.adminRequest(query)
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.ok(result.data.totals.productive >= (39 * 60 + 20) * M)
  assert.ok(result.data.employees.some((item) => item.name === 'Zé Antigo' && item.removed))
  assert.deepEqual(result.data.sectors.map((item) => item.name), ['Montagem', 'Usinagem'])
  // One person: the picker still lists the whole team.
  const one = await f.adminRequest(`${query}&employee=1`)
  assert.equal(one.data.people.length, 1)
  assert.ok(one.data.employees.length >= 3)

  assert.equal((await f.adminRequest('/productivity?start=2026-12-12&end=2026-12-06')).status, 400)
  assert.equal((await f.adminRequest('/productivity?start=2025-01-01&end=2026-12-06')).status, 400)
  assert.equal((await f.adminRequest('/productivity?start=ontem&end=2026-12-06')).status, 400)

  const { issueAdminToken } = await f.serverModule('accounts.js')
  const staff = { Authorization: `Bearer ${await issueAdminToken({ id: 'employee-3', name: 'Carla Escritório', role: 'staff' })}` }
  const refused = await f.request(query, 'GET', undefined, staff)
  assert.equal(refused.status, 403)
  assert.match(refused.data.message, /só para administradores/)
  assert.equal((await f.request('/productivity/absences', 'PUT', { date: '2026-12-07', employeeId: '2', reason: 'Falta' }, staff)).status, 403)
  assert.equal((await f.request(query)).status, 401)

  assert.equal((await f.adminRequest('/productivity/absences', 'PUT', { date: '2026-12-07', employeeId: '2', reason: 'Atestado' })).status, 200)
  const monday = (await f.adminRequest(query)).data.absences.find((day) => day.date === '2026-12-07')
  assert.deepEqual(monday.people.map((item) => [item.name, item.reason]), [['Bruno Teste', 'Atestado']])

  assert.equal((await f.adminRequest('/productivity/schedule', 'PUT', { from: '2026-12-11', week: [] })).status, 400)
  const week = DEFAULT_WEEK.map((day, index) => index === 5 ? { start: '07:00', lunchStart: '', lunchEnd: '', end: '16:00' } : day)
  assert.equal((await f.adminRequest('/productivity/schedule', 'PUT', { from: '2026-12-11', week })).status, 200)
  assert.match((await f.adminRequest(query)).data.schedule.text, /Sex 07:00–16:00$/)

  // Férias: informed (also in the past), refused when it crosses another one, edited, removed; administrators only.
  const vacation = { employeeId: '1', start: '2026-12-08', end: '2026-12-09', note: 'Férias de teste' }
  assert.equal((await f.request('/productivity/vacations', 'POST', vacation, staff)).status, 403)
  assert.equal((await f.adminRequest('/productivity/vacations', 'POST', { ...vacation, employeeId: '999' })).status, 400)
  const created = await f.adminRequest('/productivity/vacations', 'POST', vacation)
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const clash = await f.adminRequest('/productivity/vacations', 'POST', { ...vacation, start: '2026-12-09', end: '2026-12-15' })
  assert.equal(clash.status, 409)
  assert.match(clash.data.message, /Ana Teste já tem férias de 08\/12\/2026 a 09\/12\/2026/)
  let shown = (await f.adminRequest(query)).data
  assert.deepEqual(shown.vacations.map((item) => [item.name, item.start, item.end, item.workDays]), [['Ana Teste', '2026-12-08', '2026-12-09', 2]])
  assert.ok(!shown.absences.some((day) => ['2026-12-08', '2026-12-09'].includes(day.date) && day.people.some((item) => item.name === 'Ana Teste')))
  const id = created.data.vacation.id
  assert.equal((await f.adminRequest(`/productivity/vacations/${id}`, 'PUT', { ...vacation, end: '2026-12-11' })).status, 200)
  shown = (await f.adminRequest(query)).data
  assert.equal(shown.people.find((row) => row.name === 'Ana Teste').vacationDays, 3)

  for (const kind of ['full', 'simple', 'excel']) {
    const response = await fetch(`${f.url}/api/productivity/export`, { method: 'POST', headers: { ...f.admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ start: '2026-12-06', end: '2026-12-12', kind }) })
    assert.equal(response.status, 200)
    const file = Buffer.from(await response.arrayBuffer())
    if (kind === 'excel') {
      assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      assert.match(response.headers.get('content-disposition'), /Produtividade 2026-12-06 a 2026-12-12\.xlsx/)
      // The hours are times that add up ([h]:mm), the aproveitamento a percentage; Férias has its own sheet.
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(file)
      const summary = workbook.worksheets[0]
      assert.equal(summary.name, '1 Resumo por colaborador')
      assert.deepEqual(summary.getRow(1).values.slice(1), ['Colaborador', 'Produtivas', 'Das quais fora do expediente', 'Ociosas', 'Refeição', 'Aproveitamento', 'Dias sem registro', 'Dias de férias'])
      const bruno = summary.getRows(2, summary.rowCount - 1).find((row) => row.getCell(1).value === 'Bruno Teste')
      assert.equal(bruno.getCell(2).numFmt, '[h]:mm')
      assert.equal(bruno.getCell(3).numFmt, '[h]:mm')
      // Excel keeps a time as a fraction of a day (read back as a date of 1899).
      const minutes = (cell) => Math.round(cell.value instanceof Date ? (cell.value - Date.UTC(1899, 11, 30)) / M : cell.value * 24 * 60)
      assert.equal(minutes(bruno.getCell(2)), Math.round(shown.people.find((row) => row.name === 'Bruno Teste').productive / M))
      assert.equal(bruno.getCell(6).numFmt, '0%')
      assert.ok(workbook.worksheets.some((sheet) => / Dia a dia$/.test(sheet.name)))
      const vacations = workbook.worksheets.find((sheet) => / Férias$/.test(sheet.name))
      assert.deepEqual(vacations.getRow(2).values.slice(1, 6), ['Ana Teste', '08/12/2026', '11/12/2026', 4, 3])
      continue
    }
    assert.equal(response.headers.get('content-type'), 'application/pdf')
    assert.match(response.headers.get('content-disposition'), kind === 'simple' ? /simplificado/ : /Produtividade 2026-12-06 a 2026-12-12\.pdf/)
    assert.equal(file.subarray(0, 5).toString(), '%PDF-')
  }

  assert.equal((await f.adminRequest(`/productivity/vacations/${id}`, 'DELETE')).status, 200)
  assert.equal((await f.adminRequest(`/productivity/vacations/${id}`, 'DELETE')).status, 404)
  assert.deepEqual((await f.adminRequest(query)).data.vacations, [])
})
