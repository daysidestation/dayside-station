import { tileTypes, canSwap, validateDashboard } from '../../../portable/contracts/health/dashboard.mjs'
import { MEDICAL_METRICS } from '../../../portable/contracts/health/medicalMetrics.mjs'
import { defaultLayout } from '../defaultLayout.js'

export function tileLabel(tile) {
  return tile.type === 'medicalTrend' ? MEDICAL_METRICS[tile.metric].label : tileTypes[tile.type].label
}

function summary(tile) {
  const options = { ...tileTypes[tile.type].defaults, ...tile }
  if (options.collapsed) return 'Collapsed'
  if (options.days) return [options.unit, options.days + ' days'].filter(Boolean).join(' · ')
  if (options.columns) return options.columns === 1 ? '1 column' : '2 columns'
  if (options.history) return options.history === 'all' ? 'All history' : options.recentDays + ' days'
  if (options.details) return options.details.map(id => id === 'protein' ? 'Protein' : 'Exercise').join(' · ')
  if (tile.type === 'medicalReadings') return options.metrics?.map(key => MEDICAL_METRICS[key].label).join(', ') ?? 'All metrics'
}

export const healthAdapter = {
  namespace: 'health', catalog: tileTypes, canSwap, validateDashboard, defaultLayout,
  singletons: ['dayInput', 'mealLog'], initialType: 'weight',
  tileLabel, summary,
  galleryTile: type => type === 'medicalTrend' ? { type, metric: 'glucose', unit: 'mg/dL' } : { type },
  configure(tile, options) {
    const next = { ...tile, ...options }
    if (tile.type === 'medicalReadings' && options.metrics === null) delete next.metrics
    return next
  },
  removalNote: 'Your health records will stay intact.',
  reasons: { duplicate_tool: 'Day input and Meal log can each appear only once.' },
}
