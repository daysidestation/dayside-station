import { expect, it } from 'vitest'
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js'
import { normalizeWeightEntries } from '../today/weightSeries.js'
import { buildPeriods, comparePeriods, summarizePeriod } from './periods.js'

it('partitions leap day once and clips calendar boundaries at each change of scale', () => {
  const periods = buildPeriods('2011-02-12', '2026-03-02')
  expect(periods[0]).toEqual({ from: '2011-02-12', to: '2011-12-31', unit: 'year' })
  expect(periods.at(-1)).toEqual({ from: '2026-03-02', to: '2026-03-02', unit: 'day' })
  expect(periods.filter(p => p.unit === 'day')).toHaveLength(14)
  expect(periods.filter(p => p.from <= '2024-02-29' && p.to >= '2024-02-29')).toEqual([
    { from: '2024-01-01', to: '2024-03-01', unit: 'half' },
  ])
  expect(periods.slice(1).every((p, i) => p.from === addCalendarDays(periods[i].to, 1))).toBe(true)
  expect(periods.filter((p, i) => periods[i - 1]?.unit !== p.unit).map(p => p.from))
    .toEqual(['2011-02-12', '2016-03-02', '2024-03-02', '2025-12-02', '2026-02-17'])
  expect(periods).toEqual(expect.arrayContaining([
    { from: '2016-03-02', to: '2016-06-30', unit: 'half' },
    { from: '2016-07-01', to: '2016-12-31', unit: 'half' },
    { from: '2025-12-01', to: '2025-12-01', unit: 'month' },
    { from: '2026-02-09', to: '2026-02-15', unit: 'week' },
    { from: '2026-02-16', to: '2026-02-16', unit: 'week' },
  ]))
})

it('clamps leap anniversaries and handles short and empty histories', () => {
  const periods = buildPeriods('2010-01-01', '2024-02-29')
  expect(periods.find(p => p.unit === 'half').from).toBe('2014-02-28')
  expect(periods.find(p => p.unit === 'month').from).toBe('2022-02-28')
  expect(buildPeriods('2024-02-29', '2024-02-29')).toEqual([periods.at(-1)])
  expect(buildPeriods(null, '2024-02-29')).toEqual([])
  expect(buildPeriods('2024-03-01', '2024-02-29')).toEqual([])
})

const feb = { from: '2024-02-01', to: '2024-02-29' }
const today = '2026-03-02'
const day = { maintenance: 2000, exercise: 0, range: { floor: 1200, top: 1600 }, complete: true }

it('keeps sparse coverage separate from the denominator for every calorie mean', () => {
  const rows = [1500, 2100, 0].map((food, i) => ({
    ...day, food, date: addCalendarDays(feb.from, i), complete: i !== 2,
  }))
  expect(summarizePeriod(feb, rows, [], today)).toMatchObject({
    span: 29, count: 2, total: -400, mean: -200, foodMean: 1800, exerciseMean: 0,
    measured: 0, firstMass: null, lastMass: null, trend: null,
    tones: { green: 1, red: 1, blue: 1, neutral: 26 },
  })
})

it.each([
  ['empty', null, null, 'neutral'],
  ['open', { food: 1400 }, null, 'neutral'],
  ['gap', { food: 1400, error: 'NO_WEIGHT_DATA' }, null, 'neutral'],
  ['incomplete', { food: 0, complete: false, declared: 'done' }, null, 'blue'],
  ['fast', { food: 0, declared: 'fasting' }, -2000, 'blue'],
  ['even', { food: 2000, declared: 'done' }, 0, 'neutral'],
  ['deficit', { food: 1800, declared: 'done' }, -200, 'yellow'],
  ['surplus', { food: 2100, declared: 'done' }, 100, 'red'],
])('handles %s without conflating unavailable and zero', (_, entry, signed, tone) => {
  const rows = entry ? [{ ...day, date: today, ...entry }] : []
  const summary = summarizePeriod({ from: today, to: today }, rows, [], today)
  expect(summary).toMatchObject({ count: signed == null ? 0 : 1, total: signed, mean: signed, tones: { [tone]: 1 } })
})

it('weights a leap February and a sparse common February by eligible days', () => {
  const common = { from: '2023-02-01', to: '2023-02-28' }
  const rows = Array.from({ length: 29 }, (_, i) => ({
    ...day, date: addCalendarDays(feb.from, i), food: 2200, exercise: 300,
  }))
  rows.push({ ...day, date: common.from, food: 2500 })
  const a = summarizePeriod(feb, rows, [], today)
  const b = summarizePeriod(common, rows, [], today)
  expect(a).toMatchObject({ count: 29, mean: -100 })
  expect(b).toMatchObject({ span: 28, count: 1, mean: 500 })
  expect(comparePeriods(a, b)).toEqual({ mean: -600, foodMean: -300, exerciseMean: 300, massChange: null })
  expect(summarizePeriod({ from: common.from, to: feb.to }, rows, [], today).mean).toBe(-80)
})

it('keeps adjusted trend independent of measured changes and forward-filled values', () => {
  const weights = normalizeWeightEntries({
    '2024-01-31': { measurement: 182 },
    '2024-02-01': { measurement: 180 },
    '2024-02-02': { measurement: 178 },
    '2024-02-03': { lbs: 178, lbs_adjusted_average: 179 },
    '2024-03-01': { measurement: 177 },
    '2024-03-02': { measurement: 178 },
  })
  const a = summarizePeriod(feb, [], weights, today)
  const b = summarizePeriod({ from: '2024-03-01', to: '2024-03-02' }, [], weights, today)
  expect(a).toMatchObject({ measured: 2, firstMass: 180, lastMass: 178, trend: 179, massChange: -2 })
  expect(comparePeriods(a, b)).toEqual({ mean: null, foodMean: null, exerciseMean: null, massChange: -3 })
  expect(summarizePeriod({ ...feb, from: '2024-02-02' }, [], weights, today))
    .toMatchObject({ measured: 1, massChange: null })
  expect(summarizePeriod({ ...feb, from: '2024-02-03' }, [], weights, today))
    .toMatchObject({ measured: 0, lastMass: null, trend: 179 })
})

it('returns no comparison when no metric overlaps', () => {
  const a = summarizePeriod(feb, [{ ...day, date: feb.from, food: 1500 }], [], today)
  const b = summarizePeriod(feb, [], normalizeWeightEntries({
    '2024-02-01': { measurement: 185 },
    '2024-02-02': { measurement: 182 },
  }), today)
  expect(comparePeriods(a, b)).toBeNull()
})
