import { createDashboardRules } from '../../../../../../shared/contracts/dashboard.mjs'
import { MEDICAL_METRICS } from './medicalMetrics.mjs'

const all = [2, 3, 4, 6]
const wide = [3, 4, 6]
const full = [6]
const details = ['protein', 'exerciseMinutes']

function capability(label, widths, minWidth, defaults = {}) {
  return {
    label, widths, minWidth,
    phoneHalf: minWidth === 128,
    defaults: { collapsible: false, collapsed: false, ...defaults },
  }
}

export const tileTypes = {
  deficit: capability('Deficit', all, 128, { days: 30 }),
  week: capability('Week', all, 288, { details }),
  budget: capability('Budget', all, 288),
  weight: capability('Weight', all, 128, { recentDays: 90, projectionDays: 30, history: 'all' }),
  exercise: capability('Exercise', all, 128, { recentDays: 30, history: 'all' }),
  dayInput: capability('Day input', full, 0),
  mealLog: capability('Meal log', full, 0, { columns: 2, hideEmpty: false }),
  goals: capability('Goals', wide, 280),
  bodyComposition: capability('Body composition', wide, 280),
  balanceHistory: capability('Balance history', full, 0),
  medicalReadings: capability('Medical readings', full, 0),
  medicalTrend: capability('Medical trend', all, 128, { days: 30 }),
}

function validSettings(settings, { id, subset }) {
  const { type } = settings
  switch (type) {
    case 'deficit': return [7, 14, 30].includes(settings.days)
    case 'week': return subset(settings.details, details, 0)
    case 'weight':
      return settings.recentDays === 90 && [0, 30].includes(settings.projectionDays)
        && ['all', 'recent'].includes(settings.history)
    case 'exercise':
      return settings.recentDays === 30 && ['all', 'recent'].includes(settings.history)
    case 'mealLog': return [1, 2].includes(settings.columns) && typeof settings.hideEmpty === 'boolean'
    case 'medicalReadings':
      return !Object.hasOwn(settings, 'metrics') || subset(settings.metrics, Object.keys(MEDICAL_METRICS))
    case 'medicalTrend':
      return id(settings.metric) && Object.hasOwn(MEDICAL_METRICS, settings.metric)
        && MEDICAL_METRICS[settings.metric].units.includes(settings.unit)
        && [7, 30, 90, 365].includes(settings.days)
    default: return true
  }
}

export const { validateDashboard, canSwap } = createDashboardRules(tileTypes, {
  layoutFields: {
    coach: (value, record) => record(value, ['placement']) && value.placement === 'bottom-right',
  },
  uniqueTools: ['dayInput', 'mealLog'],
  options: { medicalReadings: ['metrics'], medicalTrend: ['metric', 'unit'] },
  validSettings,
})
