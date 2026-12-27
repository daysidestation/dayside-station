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

function id(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(value)
    && !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

function record(value, allowed = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return false
  return Reflect.ownKeys(value).every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key)
    return field.enumerable && Object.hasOwn(field, 'value') && (allowed ? allowed.includes(key) : id(key))
  })
}

function list(value, max, min = 1) {
  if (!Array.isArray(value) || value.length < min || value.length > max) return false
  if (Object.getPrototypeOf(value) !== Array.prototype) return false
  if (Reflect.ownKeys(value).length !== value.length + 1) return false
  for (let index = 0; index < value.length; index++) {
    const field = Object.getOwnPropertyDescriptor(value, index)
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return false
  }
  return true
}

function subset(value, choices, min = 1) {
  return list(value, choices.length, min) && new Set(value).size === value.length
    && value.every(item => choices.includes(item))
}

function validTile(tile) {
  if (!tile || typeof tile !== 'object') return false
  const type = Object.getOwnPropertyDescriptor(tile, 'type')?.value
  if (typeof type !== 'string' || !Object.hasOwn(tileTypes, type)) return false
  const { defaults } = tileTypes[type]
  const options = ['type', ...Object.keys(defaults)]
  if (type === 'medicalReadings') options.push('metrics')
  if (type === 'medicalTrend') options.push('metric', 'unit')
  if (!record(tile, options)) return false
  const settings = { ...defaults, ...tile }
  if (typeof settings.collapsed !== 'boolean' || typeof settings.collapsible !== 'boolean') return false
  if (settings.collapsed && !settings.collapsible) return false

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
      return !Object.hasOwn(tile, 'metrics') || subset(tile.metrics, Object.keys(MEDICAL_METRICS))
    case 'medicalTrend':
      return id(tile.metric) && Object.hasOwn(MEDICAL_METRICS, tile.metric)
        && MEDICAL_METRICS[tile.metric].units.includes(tile.unit)
        && [7, 30, 90, 365].includes(settings.days)
    default: return true
  }
}

function unequal(widths) {
  return list(widths, 2, 2) && (widths[0] === 1 && widths[1] === 2 || widths[0] === 2 && widths[1] === 1)
}

export function canSwap(tab, row) {
  return unequal(row.widths) && list(row.tiles, 2, 2) && row.tiles[0] !== row.tiles[1]
    && row.tiles.every(key => {
      if (!id(key) || !Object.hasOwn(tab.tiles, key)) return false
      const widths = tileTypes[tab.tiles[key].type]?.widths
      return widths?.includes(2) && widths.includes(4)
    })
}

function validRow(tab, row, phone) {
  if (!record(row, ['tiles', 'widths', 'swapWidths']) || !list(row.tiles, phone ? 2 : 3)) return false
  if (!row.tiles.every(key => id(key) && Object.hasOwn(tab.tiles, key))) return false
  const count = row.tiles.length
  if (Object.hasOwn(row, 'widths')) {
    if (!list(row.widths, count, count)) return false
    if (!row.widths.every(width => width === 1) && (phone || !unequal(row.widths))) return false
  }
  if (Object.hasOwn(row, 'swapWidths') && typeof row.swapWidths !== 'boolean') return false
  if (row.swapWidths && (phone || !canSwap(tab, row))) return false
  return row.tiles.every((key, index) => {
    const capability = tileTypes[tab.tiles[key].type]
    if (phone) return count === 1 || capability.phoneHalf
    const width = unequal(row.widths) ? row.widths[index] * 2 : 6 / count
    return capability.widths.includes(width)
  })
}

function issue(path, code) {
  return { ok: false, issues: [{ path, code }] }
}

// Walk only the fixed schema depth. Aliases cannot trigger recursive traversal.
export function validateDashboard(layout) {
  if (!record(layout, ['version', 'home', 'coach', 'tabs'])) return issue('$', 'invalid_layout')
  if (layout.version !== 1) return issue('version', 'unsupported_version')
  if (Object.hasOwn(layout, 'coach')) {
    if (!record(layout.coach, ['placement']) || layout.coach.placement !== 'bottom-right') {
      return issue('coach', 'invalid_coach')
    }
  }
  if (!list(layout.tabs, 12)) return issue('tabs', 'invalid_tabs')
  const tabIds = new Set()
  const tools = new Set()
  for (const [index, tab] of layout.tabs.entries()) {
    const path = `tabs[${index}]`
    if (!record(tab, ['id', 'label', 'tiles', 'rows', 'phone'])) return issue(path, 'invalid_tab')
    if (!id(tab.id) || tabIds.has(tab.id)) return issue(path + '.id', 'invalid_id')
    tabIds.add(tab.id)
    if (typeof tab.label !== 'string' || !tab.label || tab.label.trim() !== tab.label
      || [...tab.label].length > 40 || /[\x00-\x1f\x7f]/.test(tab.label)) {
      return issue(path + '.label', 'invalid_label')
    }
    if (!record(tab.tiles)) return issue(path + '.tiles', 'invalid_tiles')
    const keys = Object.keys(tab.tiles)
    if (!keys.length || keys.length > 24) return issue(path + '.tiles', 'invalid_tiles')
    for (const key of keys) {
      const tile = tab.tiles[key]
      if (!validTile(tile)) return issue(path + '.tiles', 'invalid_tile')
      if (tile.type === 'dayInput' || tile.type === 'mealLog') {
        if (tools.has(tile.type)) return issue(path + '.tiles', 'duplicate_tool')
        tools.add(tile.type)
      }
    }
    for (const mode of ['rows', 'phone']) {
      if (mode === 'phone' && !Object.hasOwn(tab, mode)) continue
      const rows = tab[mode]
      const rowPath = path + '.' + mode
      if (!list(rows, keys.length)) return issue(rowPath, 'invalid_rows')
      const remaining = new Set(keys)
      for (const [position, row] of rows.entries()) {
        if (!validRow(tab, row, mode === 'phone') || !row.tiles.every(key => remaining.delete(key))) {
          return issue(`${rowPath}[${position}]`, 'invalid_row')
        }
      }
      if (remaining.size) return issue(rowPath, 'missing_tile')
    }
  }
  if (!tabIds.has(layout.home)) return issue('home', 'invalid_home')
  return { ok: true, layout }
}
