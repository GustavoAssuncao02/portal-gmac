import assert from 'node:assert/strict'
import test from 'node:test'
import { arrivingYear, newYearCountdown, seasonOn } from '../src/loginThemes/calendar.js'

test('the countdown of the login goes to the first midnight of the arriving year', () => {
  assert.deepEqual(newYearCountdown(new Date(2026, 11, 27, 14, 13, 0)), { days: 4, hours: 9, minutes: 47, seconds: 0 })
  assert.deepEqual(newYearCountdown(new Date(2026, 11, 31, 0, 0, 0)), { days: 1, hours: 0, minutes: 0, seconds: 0 })
  assert.deepEqual(newYearCountdown(new Date(2026, 11, 31, 0, 0, 1)), { days: 0, hours: 23, minutes: 59, seconds: 59 })
  assert.equal(arrivingYear(new Date(2026, 11, 31)), 2027)
})

test('the last second shown is 1 and the countdown ends when the year arrives', () => {
  assert.deepEqual(newYearCountdown(new Date(2026, 11, 31, 23, 59, 59, 5)), { days: 0, hours: 0, minutes: 0, seconds: 1 })
  assert.equal(newYearCountdown(new Date(2027, 0, 1, 0, 0, 0)), null)
  assert.equal(newYearCountdown(new Date(2027, 0, 4, 12, 0, 0)), null)
  assert.deepEqual(newYearCountdown(new Date(2027, 11, 27, 0, 0, 0)), { days: 5, hours: 0, minutes: 0, seconds: 0 })
})

test('the New Year look goes from 27/12 to the last second of 04/01', () => {
  assert.equal(seasonOn(new Date(2026, 11, 26, 23, 59, 59)), 'christmas')
  assert.equal(seasonOn(new Date(2026, 11, 27, 0, 0, 0)), 'new-year')
  assert.equal(seasonOn(new Date(2027, 0, 4, 23, 59, 59)), 'new-year')
  assert.equal(seasonOn(new Date(2027, 0, 5, 0, 0, 0)), null)
})
