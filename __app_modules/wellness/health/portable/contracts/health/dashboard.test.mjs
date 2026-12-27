import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { expect, it } from 'vitest'
import { canSwap, tileTypes, validateDashboard } from './dashboard.mjs'

const doc = parse(readFileSync(new URL('../../../browser/dashboard/default.yml', import.meta.url), 'utf8'))

it('ships the approved rows and no dedicated Progress or Coach', () => {
  expect(validateDashboard(doc)).toEqual({ ok: true, layout: doc })
  expect(doc.tabs.map(t => t.label)).toEqual(['Today', 'Medical'])
  expect(doc.tabs[0].rows[1]).toEqual({ tiles: ['weight', 'activity'], widths: [2, 1], swapWidths: true })
  expect(canSwap(doc.tabs[0], doc.tabs[0].rows[1])).toBe(true)
  expect(tileTypes.weight.defaults.projectionDays).toBe(30)
})

const diabetes = {
  id: 'diabetes',
  label: 'Diabetes',
  tiles: {
    glucose: { type: 'medicalTrend', metric: 'glucose', unit: 'mg/dL', days: 30 },
    a1c: { type: 'medicalTrend', metric: 'a1c', unit: '%', days: 365 },
    log: { type: 'medicalReadings', metrics: ['glucose', 'a1c'] },
  },
  rows: [{ tiles: ['glucose', 'a1c'] }, { tiles: ['log'] }],
}

it('accepts a custom diabetes tab and preserves omitted options', () => {
  const layout = { ...doc, tabs: [...doc.tabs, diabetes] }
  expect(validateDashboard(layout)).toEqual({ ok: true, layout })
})

it.each(Object.entries({
  unknownType: d => { d.tabs[0].tiles.week.type = 'unknown' },
  badVersion: d => { d.version = 2 },
  duplicateTab: d => { d.tabs[1].id = 'today' },
  repeatedPhoneId: d => { d.tabs[0].phone.push({ tiles: ['week'] }) },
  missingHome: d => { d.home = 'missing' },
  duplicateInput: d => { d.tabs[1].tiles.readings.type = 'dayInput' },
  injectedUrl: d => { d.tabs[0].tiles.week.url = '/private' },
  protoKey: d => { d.tabs[0].tiles.week = parse('type: week\n__proto__: {}') },
  cyclicAlias: d => { d.tabs[0].tiles.week = parse('&self {type: week, details: [*self]}') },
  wrongUnit: d => { d.tabs[2].tiles.a1c.unit = 'mg/dL' },
  unsupportedSwap: d => { d.tabs[0].rows[4].swapWidths = true },
  illegalWidths: d => { d.tabs[0].rows[1].widths = [3, 1] },
  missingTile: d => { d.tabs[0].phone.pop() },
  unknownReference: d => { d.tabs[0].rows[2].tiles = ['missing'] },
  wrongPhonePair: d => { d.tabs[0].phone[0].tiles = ['deficit']; d.tabs[0].phone[1].tiles = ['weight', 'week'] },
  emptyFilter: d => { d.tabs[2].tiles.log.metrics = [] },
  repeatedMetric: d => { d.tabs[2].tiles.log.metrics = ['a1c', 'a1c'] },
  wrongMetric: d => { d.tabs[2].tiles.log.metrics = ['unknown'] },
  invalidPeriod: d => { d.tabs[0].tiles.deficit.days = 31 },
  unsupportedCollapse: d => { d.tabs[0].tiles.budget.collapsed = true },
  inheritedFields: d => { d.tabs[0].tiles.week = Object.create({ type: 'week' }) },
  sparseWidths: d => { d.tabs[0].rows[0].widths = Array(3) },
  untrimmedLabel: d => { d.tabs[0].label = ' Today' },
  tooManyTabs: d => { d.tabs.push(...Array.from({length:10}, (_, i) => ({ ...d.tabs[1], id: 'medical' + i }))) },
}))('rejects %s', (_, mutate) => {
  const layout = structuredClone({ ...doc, tabs: [...doc.tabs, diabetes] })
  expect(validateDashboard(layout).ok).toBe(true)
  mutate(layout)
  const result = validateDashboard(layout)
  expect(result.ok).toBe(false)
  expect(result.issues[0]).toEqual({ path: expect.any(String), code: expect.any(String) })
})

it('accepts only boolean meal visibility and preserves omitted values', () => {
  const layout = structuredClone(doc)
  expect(tileTypes.mealLog.defaults.hideEmpty).toBe(false)
  expect(validateDashboard(layout).layout).toEqual(doc)
  for (const value of [true, false, 'false', 1, null]) {
    layout.tabs[0].tiles.meals.hideEmpty = value
    expect(validateDashboard(layout).ok).toBe(typeof value === 'boolean')
  }
})
