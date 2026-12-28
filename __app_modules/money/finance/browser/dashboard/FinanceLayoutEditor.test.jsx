import React from 'react'
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveRows } from '@/lib/dashboard/geometry.js'
import { canSwap, tileTypes } from '../../portable/contracts/finance/dashboard.mjs'
import { defaultLayout } from './defaultLayout.js'
import { FinanceLayoutEditor } from './FinanceLayoutEditor.jsx'

afterEach(cleanup)
const button = name => screen.getByRole('button', { name })
const click = name => fireEvent.click(button(name))
const choose = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
function mount(tabs = []) {
  const layout = { ...defaultLayout, tabs: [...defaultLayout.tabs, ...tabs] }
  const onSave = vi.fn(async draft => ({ layout: draft.present.layout, revision: 'next' }))
  render(<FinanceLayoutEditor server={{ layout, revision: 'initial' }} onSave={onSave}
    plans={[{ info: { id: 'accelerated', title: 'Accelerated' } }]} />, { wrapper: MantineProvider })
  return onSave
}

it('edits Finance without importing Health settings', async () => {
  const onSave = mount([{
    id: 'planning', label: 'Planning', fit: false,
    tiles: { daily: { type: 'dayToDay' }, loan: { type: 'mortgage', planId: 'old' } },
    rows: [{ tiles: ['loan', 'daily'], widths: [1, 2], swapWidths: true }],
  }])
  click('Planning')
  click('Make Home')
  click('Edit Mortgage')
  expect(screen.getByText(/old.*unavailable/i)).toBeTruthy()
  choose('Payment plan', 'accelerated')
  click('Edit Day-to-day Spending')
  choose('Starting month', 'previous')
  expect(screen.queryByLabelText('Metric')).toBeNull()
  expect(button('Add Mortgage').disabled).toBe(true)
  click('Phone')
  choose('Position', 'row:0')
  click('Move')
  expect(onSave).not.toHaveBeenCalled()
  click('Save')
  await screen.findByText('Saved')
  const saved = onSave.mock.calls[0][0].present.layout
  expect(saved.home).toBe('planning')
  expect(saved.tabs[1].fit).toBe(false)
  expect(saved.tabs[1].tiles.daily.month).toBe('previous')
  expect(saved.tabs[1].tiles.loan.planId).toBe('accelerated')
  expect(saved.tabs[1].phone[0].tiles).toEqual(['daily'])
  expect(saved.tabs[1].rows[0].swapWidths).toBe(true)
})

it('rejects an empty tab, edits a pair and redistributes after removal', async () => {
  const onSave = mount()
  click('Add tab')
  choose('Tab name', 'New')
  click('Create tab')
  expect(button('Save').disabled).toBe(true)
  click('Rename tab')
  choose('Tab name', 'Loans')
  click('Apply name')
  click('Move tab left')
  click('Add Mortgage')
  click('Add neighbor')
  click('Add Transfers')
  click('1:2')
  fireEvent.click(screen.getByLabelText('Enable flip'))
  click('Preview flip')
  fireEvent.click(screen.getByLabelText('Allow collapse'))
  fireEvent.click(screen.getByLabelText('Start collapsed'))
  click('Edit Mortgage')
  click('Remove tile')
  click('Save')
  await screen.findByText('Saved')
  const tab = onSave.mock.calls[0][0].present.layout.tabs[0]
  expect(tab).toMatchObject({ label: 'Loans', fit: false, tiles: { transfers: { collapsed: true } } })
  expect(tab.rows).toEqual([{ tiles: ['transfers'] }])
  click('Remove tab')
  click('Confirm removal')
  expect(screen.queryByText('Loans')).toBeNull()
  click('Cancel')
  expect(button('Loans')).toBeTruthy()
})

it.each([[1201, 3], [1200, 2], [1001, 2], [1000, 1]])('preserves reading order at %i px', (viewport, columns) => {
  const tab = defaultLayout.tabs[0]
  const rows = resolveRows(tab, viewport - 40, { tileTypes, canSwap }, viewport)
  expect(rows.flatMap(row => row.tiles)).toEqual(tab.rows.flatMap(row => row.tiles))
  expect(rows).toHaveLength(6 / columns)
  for (const row of rows) expect(row.widths).toEqual(Array(columns).fill(6 / columns))
})
