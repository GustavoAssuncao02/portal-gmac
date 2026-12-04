import assert from 'node:assert/strict'
import test from 'node:test'
import { adjustPlan } from '../server/planningAdjust.js'
import { ALL_DAY, WORK_HOURS, addWork, causeText, clockTime, localDay, pastDeadline, workBetween } from '../server/planningRules.js'
import { holidaysBetween, nationalHolidays, offDays } from '../server/holidays.js'

const D = '2026-12-02', N = '2026-12-03', T = '2026-12-04' // Wednesday, Thursday, Friday
const at = (time, day = D) => new Date(Date.parse(`${day}T${time}:00-03:00`)).toISOString()
const ms = (time, day = D) => Date.parse(at(time, day))
const SET = at('08:00', '2026-12-01')
const names = { turning: 'Tornearia', milling: 'Freza', painting: 'Pintura', grinding: 'Esmirilhamento' }
const order = (code, stages, { counts = {}, done = {}, sessions = [], worked = {}, strict = true, deadline = '2026-12-31' } = {}) => ({
  code, quantity: 10, deadline, resources: { strictProcess: strict, stages: Object.keys(stages), stageTimes: stages },
  operation: { status: 'waiting', stages: Object.keys(stages).map((key) => ({ key, code: key, name: names[key] })), stageCounts: { ...counts, ...Object.fromEntries(Object.keys(done).map((key) => [key, 10])) }, stageTimeMs: worked, activeSessions: sessions },
  operationEvents: Object.entries(done).map(([key, when]) => ({ type: 'stage_progress', stageKey: key, stageTotal: 10, at: when })),
})
const block = (id, orderCode, stageCode, machine, start, minutes, extra = {}) => ({ id, orderCode, stageCode, resourceType: machine.startsWith('s:') ? 'labor-service' : 'machine', resourceId: machine.replace('s:', ''), start, minutes, quantity: null, createdAt: SET, updatedAt: SET, ...extra })
const run = (blocks, orders, now, hours = WORK_HOURS) => adjustPlan({ blocks, orders, now: typeof now === 'string' ? Date.parse(now) : now, hours })
const show = (result, id) => result.blocks.filter((item) => item.id === id || item.copyOf === id || (id === undefined)).map((item) => `${localDay(Date.parse(item.start)).slice(8)} ${clockTime(Date.parse(item.start))}+${item.minutes}`).join(' | ')
const stage = (result, code, orderCode = 'OS-1') => result.blocks.filter((item) => item.stageCode === code && item.orderCode === orderCode).sort((a, b) => a.start.localeCompare(b.start)).map((item) => `${localDay(Date.parse(item.start)).slice(8)} ${clockTime(Date.parse(item.start))}+${item.minutes}`).join(' | ')

test('working time between two moments and after some time, with the holidays out', () => {
  assert.equal(workBetween(ms('17:00'), ms('08:00', N)) / 60000, 60)
  assert.equal(workBetween(ms('08:00', N), ms('17:00')) / 60000, -60)
  assert.equal(addWork(ms('17:00'), 60 * 60000), ms('08:00', N))
  assert.equal(addWork(ms('15:00'), 150 * 60000), ms('17:30'), 'it fits to the end of the day')
  assert.equal(addWork(ms('17:00'), 60 * 60000, { ...WORK_HOURS, offDays: [N] }), ms('08:00', T))
  assert.equal(addWork(ms('17:00'), 60 * 60000, ALL_DAY), ms('18:00'))
})

test('the example of the request: the torno finishes one hour early and the freza of 5 hours starts one hour earlier', () => {
  const orders = [order('OS-1', { turning: 120, milling: 300 }, { done: { turning: at('13:59') } }), order('OS-2', { milling: 60 })]
  const blocks = [block('a', 'OS-1', 'turning', 'torno', at('13:00'), 120), block('b', 'OS-1', 'milling', 'freza', at('15:00'), 150), block('c', 'OS-1', 'milling', 'freza', at('07:30', N), 150), block('d', 'OS-2', 'milling', 'freza', at('10:00', N), 60)]
  const result = run(blocks, orders, at('14:00'))
  assert.equal(stage(result, 'milling'), '02 14:00+210 | 03 07:30+90')
  assert.equal(stage(result, 'milling', 'OS-2'), '03 09:00+60', 'the other OS of the machine, tomorrow, also starts one hour earlier')
  assert.deepEqual(result.changes.map((item) => [item.orderCode, item.cause.kind, item.cause.orderCode, item.cause.stageCode]), [['OS-1', 'early', 'OS-1', 'turning'], ['OS-2', 'early', 'OS-1', 'turning']])
  // Running again changes nothing (no drift), also later, with the freza started.
  assert.equal(run(result.blocks, orders, at('14:00')).changes.length, 0)
  const working = [order('OS-1', { turning: 120, milling: 300 }, { done: { turning: at('13:59') }, sessions: [{ id: 's', employeeName: 'Ana', stageKey: 'milling', startedAt: at('14:00'), stageSince: at('14:00') }] }), orders[1]]
  for (const when of ['14:01', '15:20', '17:29']) assert.equal(run(result.blocks, working, at(when)).changes.length, 0, `nothing moves at ${when}`)
  // The session goes off at the end of the day and nothing was registered yet: the night moves nothing.
  const night = [order('OS-1', { turning: 120, milling: 300 }, { done: { turning: at('13:59') }, worked: { milling: 210 * 60000 } }), orders[1]]
  for (const [time, day] of [['17:31', D], ['23:00', D], ['07:00', N]]) assert.equal(run(result.blocks, night, at(time, day)).changes.length, 0, `nothing moves at ${time}`)
})

test('late: what depends on it is pushed, the same OS and the other ones of the machine, and it comes back', () => {
  const plan = { turning: 120, milling: 60 }
  const blocks = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 120), block('b', 'OS-1', 'milling', 'freza', at('10:00'), 60), block('c', 'OS-2', 'turning', 'torno', at('10:00'), 60), block('d', 'OS-3', 'painting', 'cabine', at('10:00'), 60)]
  const orders = [order('OS-1', plan), order('OS-2', { turning: 60 }), order('OS-3', { painting: 60 })]
  // 09:00 and nobody started: two hours are left, until 11:00.
  const late = run(blocks, orders, at('09:00'))
  assert.equal(stage(late, 'turning'), '02 08:00+120', 'the late one stays where it was planned')
  assert.equal(stage(late, 'milling'), '02 11:00+60')
  assert.equal(stage(late, 'turning', 'OS-2'), '02 11:00+60')
  assert.equal(stage(late, 'painting', 'OS-3'), '02 10:00+60', 'nothing to do with it: it does not move')
  assert.deepEqual(late.changes.map((item) => [item.cause.kind, item.cause.orderCode, item.cause.stageCode]), [['late', 'OS-1', 'turning'], ['late', 'OS-1', 'turning']])
  // Ana starts at 09:30 and half of the pieces are ready at 10:00: one hour left, until 11:00.
  const half = [order('OS-1', plan, { counts: { turning: 5 }, sessions: [{ id: 's', employeeName: 'Ana', stageKey: 'turning', startedAt: at('09:30'), stageSince: at('09:30') }] }), orders[1], orders[2]]
  assert.equal(run(late.blocks, half, at('10:00')).changes.length, 0)
  // Done at 10:20: what was pushed comes back to the first slot (its own time, 10:00, has passed).
  const ready = [order('OS-1', plan, { done: { turning: at('10:20') } }), orders[1], orders[2]]
  const back = run(late.blocks, ready, at('10:21'))
  assert.equal(stage(back, 'milling'), '02 10:30+60')
  assert.equal(stage(back, 'turning', 'OS-2'), '02 10:30+60')
  // The delay disappears before the time arrives (the stage was done in time after all): back to the planned time.
  const intime = [order('OS-1', plan, { done: { turning: at('09:45') } }), orders[1], orders[2]]
  const home = run(late.blocks, intime, at('09:46'))
  assert.equal(stage(home, 'milling'), '02 10:00+60')
  assert.ok(home.blocks.every((item) => !item.plan || item.stageCode === 'x'), 'at home there is no note of a move')
})

test('late at the end of the day goes on at the next working day; the weekend and the holiday do not count', () => {
  const friday = [block('a', 'OS-1', 'turning', 'torno', at('15:30', T), 120), block('b', 'OS-2', 'turning', 'torno', at('07:30', '2026-12-07'), 60)]
  const orders = [order('OS-1', { turning: 120 }), order('OS-2', { turning: 60 })]
  for (const [time, day] of [['18:00', T], ['12:00', '2026-12-05'], ['23:00', '2026-12-06']]) assert.equal(stage(run(friday, orders, at(time, day)), 'turning', 'OS-2'), '07 09:30+60', `${day} ${time}: Monday from 07:30, two hours left`)
  const skipped = run([block('a', 'OS-1', 'turning', 'torno', at('15:30', '2026-12-24'), 120), block('b', 'OS-2', 'turning', 'torno', at('16:30', '2026-12-24'), 60, { start: at('17:30', '2026-12-24') })], orders, at('16:30', '2026-12-24'), { ...WORK_HOURS, offDays: ['2026-12-25'] })
  assert.deepEqual(skipped.skipped, ['2026-12-25'], 'nobody answered about Christmas: the day is skipped and told')
  assert.equal(stage(skipped, 'turning', 'OS-2'), '28 08:30+60')
})

test('what never moves: the padlock, what started, and a block set out of the hours (pushed only when hit)', () => {
  const orders = [order('OS-1', { turning: 120, milling: 60 }, { done: { turning: at('09:00') } }), order('OS-2', { milling: 60 }), order('OS-3', { painting: 60 })]
  const locked = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 120), block('b', 'OS-1', 'milling', 'freza', at('10:00'), 60, { locked: true }), block('c', 'OS-2', 'milling', 'freza', at('11:00'), 60)]
  assert.equal(run(locked, orders, at('09:01')).changes.length, 0, 'locked: neither it nor what waits for it')
  const saturday = [block('a', 'OS-1', 'turning', 'torno', at('15:30', T), 120), block('b', 'OS-1', 'milling', 'freza', at('08:00', '2026-12-05'), 60)]
  const early = [order('OS-1', { turning: 120, milling: 60 }, { done: { turning: at('16:00', T) } })]
  assert.equal(run(saturday, early, at('16:01', T)).changes.length, 0, 'Saturday on purpose: not pulled')
  // Already running ahead of its time: it stays.
  const ahead = [block('a', 'OS-2', 'milling', 'freza', at('14:00'), 60)]
  assert.equal(run(ahead, [order('OS-2', { milling: 60 }, { sessions: [{ id: 's', employeeName: 'Ana', stageKey: 'milling', startedAt: at('13:00'), stageSince: at('13:00') }] })], at('13:10')).changes.length, 0)
})

test('the order of the stages of an OS, and an OS with free order', () => {
  const plan = { turning: 120, milling: 60 }
  const blocks = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 120), block('b', 'OS-1', 'milling', 'freza', at('10:00'), 60)]
  assert.equal(stage(run(blocks, [order('OS-1', plan, { strict: false })], at('09:30')), 'milling'), '02 10:00+60', 'free order: the freza does not wait for the torno')
  // The machine of the next stage is busy with another OS: the stage is pulled only until there.
  const orders = [order('OS-1', plan, { done: { turning: at('08:30') } }), order('OS-2', { milling: 45 })]
  const busy = [...blocks, block('c', 'OS-2', 'milling', 'freza', at('09:00'), 45)]
  assert.equal(stage(run(busy, orders, at('08:31')), 'milling'), '02 09:45+60')
})

test('a gap left on purpose on the machine is kept, and what a person plans later is not pulled by what was already done', () => {
  const orders = [order('OS-1', { turning: 60 }, { done: { turning: at('08:20') } }), order('OS-2', { turning: 60 })]
  const gap = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 60), block('b', 'OS-2', 'turning', 'torno', at('14:00'), 60)]
  assert.equal(run(gap, orders, at('08:21')).changes.length, 0)
  const later = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 60), block('b', 'OS-2', 'turning', 'torno', at('09:00'), 60, { updatedAt: at('08:30') })]
  assert.equal(run(later, orders, at('08:31')).changes.length, 0, 'set at 08:30, after the stage was done')
  assert.equal(stage(run(later.map((item) => ({ ...item, updatedAt: SET })), orders, at('08:21')), 'turning', 'OS-2'), '02 08:30+60')
})

test('two late stages of a machine go one after the other; what a person changes by hand starts again from there', () => {
  const orders = [order('OS-1', { turning: 60 }), order('OS-2', { turning: 60 }), order('OS-3', { turning: 60 })]
  const blocks = [block('a', 'OS-1', 'turning', 'torno', at('08:00'), 60), block('b', 'OS-2', 'turning', 'torno', at('09:00'), 60), block('c', 'OS-3', 'turning', 'torno', at('10:00'), 60)]
  const first = run(blocks, orders, at('08:30'))
  assert.equal(stage(first, 'turning', 'OS-2'), '02 09:30+60')
  assert.equal(stage(first, 'turning', 'OS-3'), '02 10:30+60')
  // Moved by hand (planning.js forgets the note): that is the new planned time.
  const byHand = first.blocks.map(({ plan, ...item }) => item.orderCode === 'OS-3' ? { ...item, start: at('15:00'), updatedAt: at('08:31') } : plan ? { ...item, plan } : item)
  assert.equal(stage(run(byHand, orders, at('08:31')), 'turning', 'OS-3'), '02 15:00+60')
})

test('holidays: the national ones, the registered ones and the answer for the whole day', () => {
  assert.deepEqual(nationalHolidays(2026).map((item) => item.date), ['2026-01-01', '2026-04-03', '2026-04-21', '2026-05-01', '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25'])
  const store = { planningHolidays: [{ date: '2026-12-08', name: 'Padroeira' }, { date: '2026-12-25', name: 'Natal' }], planningHolidayAnswers: { '2026-12-08': { work: true, by: 'Ana' } } }
  const list = holidaysBetween(store, '2026-12-01', '2027-01-01')
  assert.deepEqual(list.map((item) => [item.date, item.name, item.work]), [['2026-12-08', 'Padroeira', true], ['2026-12-25', 'Natal', null], ['2027-01-01', 'Confraternização Universal', null]])
  assert.deepEqual(offDays(list), ['2026-12-25', '2027-01-01'])
  assert.deepEqual(offDays(list, { unanswered: false }), [])
  // Answered "não vai trabalhar": what was on that day leaves it, and comes back if the answer changes.
  const orders = [order('OS-1', { turning: 60 })], blocks = [block('a', 'OS-1', 'turning', 'torno', at('08:00', '2026-12-25'), 60)]
  const out = run(blocks, orders, at('10:00'), { ...WORK_HOURS, offDays: ['2026-12-25'], refusedDays: ['2026-12-25'] })
  assert.equal(stage(out, 'turning'), '28 07:30+60')
  assert.deepEqual(out.changes[0].cause, { kind: 'holiday', date: '2026-12-25' })
  assert.equal(stage(run(out.blocks, orders, at('10:00'), WORK_HOURS), 'turning'), '25 08:00+60')
  assert.equal(pastDeadline({ deadline: '2026-12-25' }, ms('08:00', '2026-12-26')), true)
  assert.equal(pastDeadline({ deadline: '2026-12-25' }, ms('17:00', '2026-12-25')), false)
})
