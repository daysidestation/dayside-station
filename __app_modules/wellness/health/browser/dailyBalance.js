import { budgetLines } from '../portable/contracts/health/budgetTiers.mjs'
import { isExerciseKnown } from '../portable/contracts/health/budgetAssessment.mjs'

// Preserve zero at both boundaries, including after rounding a small overage.
const kcal = value => Math.round(value) || 0

export function dailyBalance(day, todayISO) {
  const date = day?.date
  const gap = { date, goalLeft: null, toEven: null, signed: null, state: 'gap', tone: 'neutral' }
  if (date > todayISO) return { ...gap, state: 'future' }
  if (!date || day.error || !Number.isFinite(day.food) || !isExerciseKnown(day)) return gap

  const { ceiling, even, food, floor } = budgetLines(day)
  const goalLeft = Number.isFinite(day.range?.top) ? kcal(ceiling - food) : null
  if (even == null) return { ...gap, goalLeft }

  const toEven = kcal(even - food)
  const limits = { date, goalLeft, toEven }
  // A skipped meal confirms a past log, but only a day declaration closes today.
  if (date === todayISO && day.declared !== 'done' && day.declared !== 'fasting') {
    return { ...limits, signed: null, state: 'open', tone: 'neutral' }
  }
  if (!day.complete) return { ...limits, signed: null, state: 'incomplete', tone: 'blue' }

  const signed = toEven === 0 ? 0 : -toEven
  const state = day.declared === 'fasting' ? 'fasting' : food < floor ? 'confirmed' : 'final'
  const tone = signed === 0 ? 'neutral'
    : signed > 0 ? 'red'
    : state !== 'final' ? 'blue'
    : goalLeft == null ? 'neutral'
    : goalLeft < 0 ? 'yellow' : 'green'
  return { ...limits, signed, state, tone }
}

export function balanceStatus(day, { state, signed, goalLeft }) {
  switch (state) {
    case 'confirmed': return 'Confirmed below floor'
    case 'fasting': return 'Fasted'
    case 'gap': return day?.error === 'NO_WEIGHT_DATA' ? 'No weight' : 'Unavailable'
    case 'incomplete': return day?.loggingStatus === 'unlogged' ? 'Unlogged' : 'Incomplete'
    case 'future': return 'Future'
    case 'open': return 'In progress'
    case 'final':
      if (signed >= 0 || goalLeft == null) return null
      return goalLeft < 0 ? 'Over goal' : 'Within goal'
  }
}

export function balanceSummary(rows) {
  const values = rows.map(row => row.signed).filter(Number.isFinite)
  const count = values.length
  const mean = count ? kcal(values.reduce((sum, value) => sum + value, 0) / count) : null
  return { count, mean }
}
