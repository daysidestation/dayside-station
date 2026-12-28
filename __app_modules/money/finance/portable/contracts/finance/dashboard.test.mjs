import { expect, it } from 'vitest'
import { validateDashboard, canSwap, tileTypes } from './dashboard.mjs'
import { defaultLayout } from '../../../browser/dashboard/defaultLayout.js'

function draftWith(mutate) {
  const layout = structuredClone(defaultLayout)
  mutate(layout.tabs[0], layout)
  return layout
}

it('validates the overview and rejects unsafe drafts', () => {
  expect(validateDashboard(defaultLayout).ok).toBe(true)
  expect(defaultLayout).toMatchObject({ version: 1, home: 'overview', tabs: [{ id: 'overview', label: 'Overview', fit: true }] })
  expect(defaultLayout.tabs[0].rows.map(r => r.tiles)).toEqual([
    ['cashFlow', 'savings', 'dayToDay'], ['spending', 'mortgage', 'transfers'],
  ])

  const duplicateType = draftWith(tab => { tab.tiles.savings.type = 'cashFlow' })
  const missingHome = draftWith((_, layout) => { layout.home = 'missing' })
  const emptyTab = draftWith(tab => { tab.tiles = {}; tab.rows = [] })
  const badMonth = draftWith(tab => { tab.tiles.dayToDay.month = '13' })
  const unknownKey = draftWith(tab => { tab.tiles.mortgage.transactions = [] })
  const unsafeId = draftWith((tab, layout) => { layout.home = tab.id = 'constructor' })
  for (const draft of [duplicateType, missingHome, emptyTab, badMonth, unknownKey, unsafeId]) {
    expect(validateDashboard(draft).ok).toBe(false)
  }
  const sameTypeOnDifferentTabs = draftWith((tab, layout) => {
    layout.tabs.push({ ...structuredClone(tab), id: 'second', fit: false })
  })
  expect(validateDashboard(sameTypeOnDifferentTabs).ok).toBe(true)
})

it('accepts only valid preferences and keeps financial data out of the layout', () => {
  expect(tileTypes.dayToDay.defaults.month).toBe('current')
  expect(tileTypes.mortgage.defaults.planId).toBeNull()
  for (const month of ['current', 'previous', '01', '12', 1, '1', '00', ['01']]) {
    const layout = draftWith(tab => { tab.tiles.dayToDay.month = month })
    expect(validateDashboard(layout).ok).toBe(['current', 'previous', '01', '12'].includes(month))
  }
  for (const planId of [null, 'demo', '', ' ', 'a'.repeat(129), 12, { amount: 2 }]) {
    const layout = draftWith(tab => { tab.tiles.mortgage.planId = planId })
    expect(validateDashboard(layout).ok).toBe(planId === null || planId === 'demo')
  }
  for (const layout of [
    draftWith(tab => { tab.fit = 'true' }),
    draftWith(tab => { tab.tiles.savings.collapsed = true }),
    draftWith(tab => { tab.rows[0].tiles[0] = { toString: 1 } }),
    draftWith(tab => { tab.balance = 1 }),
    draftWith((_, layout) => { layout.coach = { placement: 'bottom-right' } }),
  ]) expect(validateDashboard(layout).ok).toBe(false)
})

it('supports collapsible panels and swapping unequal widths', () => {
  const layout = draftWith(tab => {
    Object.assign(tab.tiles.cashFlow, { collapsible: true, collapsed: true })
    tab.rows.splice(0, 1, { tiles: ['cashFlow', 'dayToDay'], widths: [1, 2], swapWidths: true }, { tiles: ['savings'] })
  })
  expect(canSwap(layout.tabs[0], layout.tabs[0].rows[0])).toBe(true)
  expect(validateDashboard(layout)).toEqual({ ok: true, layout })
})
