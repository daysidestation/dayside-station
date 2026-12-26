import { addCalendarDays, startOfCalendarWeek } from '../../../../../frontend/src/lib/calendarDay.js'
import { budgetLines } from '../../portable/contracts/health/budgetTiers.mjs'
import { isISODate } from '../../portable/contracts/health/isoDate.mjs'
import { dailyBalance } from '../dailyBalance.js'

// Both month cutoffs are whole years. Feb 29 belongs on Feb 28 in a common year.
function anniversary(date, yearsAgo) {
  const year = String(Number(date.slice(0, 4)) - yearsAgo).padStart(4, '0')
  const key = year + date.slice(4)
  return isISODate(key) ? key : year + '-02-28'
}

export function buildPeriods(first, through) {
  if (!isISODate(first) || !isISODate(through) || first > through) return []
  const bands = [
    ['day', addCalendarDays(through, -13), date => date],
    ['week', addCalendarDays(through, -90), date => startOfCalendarWeek(date, 1)],
    ['month', anniversary(through, 2), date => date.slice(0, 7) + '-01'],
    ['half', anniversary(through, 10), date => date.slice(0, 4) + (date.slice(5, 7) <= '06' ? '-01-01' : '-07-01')],
    ['year', first, date => date.slice(0, 4) + '-01-01'],
  ]
  const periods = []
  let to = through
  for (const [unit, cutoff, start] of bands) {
    const lower = first > cutoff ? first : cutoff
    while (to >= lower) {
      const boundary = start(to)
      const from = boundary > lower ? boundary : lower
      periods.push({ from, to, unit })
      to = addCalendarDays(from, -1)
    }
  }
  return periods.reverse()
}

// Sparse budget rows have one entry per logged day. Weight rows are sorted
// by normalizeWeightEntries and already use the household's display unit.
export function summarizePeriod({ from, to }, days, weights, today) {
  const span = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
  const tones = { green: 0, yellow: 0, red: 0, blue: 0, neutral: span }
  let count = 0
  let total = 0
  let food = 0
  let exercise = 0
  for (const day of days) {
    if (day.date < from || day.date > to) continue
    const { signed, tone } = dailyBalance(day, today)
    tones.neutral--
    tones[tone]++
    if (signed == null) continue
    const lines = budgetLines(day)
    count++
    total += signed
    food += lines.food
    exercise += lines.exercise
  }

  let measured = 0
  let firstMass = null
  let lastMass = null
  let trend = null
  for (const { date, measurement, avg } of weights) {
    if (date < from) continue
    if (date > to || date > today) break
    if (Number.isFinite(avg)) trend = avg
    if (!Number.isFinite(measurement)) continue
    measured++
    firstMass ??= measurement
    lastMass = measurement
  }

  const mean = sum => count ? Math.round(sum / count) || 0 : null
  return {
    span, count, total: count ? total : null, mean: mean(total),
    foodMean: mean(food), exerciseMean: mean(exercise), tones,
    measured, firstMass, lastMass, trend,
    massChange: measured >= 2 ? lastMass - firstMass : null,
  }
}

// Selected period minus reference period, independently for each source.
export function comparePeriods(a, b) {
  const difference = key => a[key] == null || b[key] == null ? null : a[key] - b[key]
  const deltas = {
    mean: difference('mean'),
    foodMean: difference('foodMean'),
    exerciseMean: difference('exerciseMean'),
    massChange: difference('massChange'),
  }
  return Object.values(deltas).some(Number.isFinite) ? deltas : null
}
