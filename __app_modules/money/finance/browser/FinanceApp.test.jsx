import React from 'react'
import { Button } from '@/lib/ui/Button.jsx'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js'
import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx'
import { DaysideAPI } from '@/lib/api.mjs'
import { defaultLayout } from './dashboard/defaultLayout.js'
import FinanceApp from './FinanceApp.jsx'

vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }))
vi.mock('./dashboard/FinanceTile.jsx', () => ({
  FinanceTile: ({ budget, tile, setDrawerContent }) =>
    <Button bare onClick={() => setDrawerContent({ type: 'transfers', title: 'Transfers' })}>{tile.type + budget.budgetStart}</Button>,
}))
vi.mock('./DrawerHost.jsx', () => ({ default: () => null }))

const button = name => screen.getByRole('button', { name })
const click = name => fireEvent.click(button(name))
const years = (...values) => ({ budgets: Object.fromEntries(values.map(year => [
  year + '-01-01', { budgetStart: year + '-01-01', budgetEnd: year + '-12-31' },
])) })
const custom = (owner, label) => ({
  owner, household: 'test', revision: 'start', status: 'custom',
  layout: { ...defaultLayout, tabs: [...defaultLayout.tabs, { ...defaultLayout.tabs[0], id: 'other', label }] },
})
let data, server, navigate, location
function Page({ owner }) {
  location = useLocation()
  navigate = useNavigate()
  return <AccessSessionContext.Provider value={{ householdId: 'test', personId: owner, sessionId: owner }}>
    <FinanceApp />
  </AccessSessionContext.Provider>
}
const page = (owner = 'bob', path = '/budget') =>
  <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[path]}>
    <RouteLeaveGuard><Page owner={owner} /></RouteLeaveGuard>
  </MemoryRouter>

beforeEach(() => {
  data = years(2026)
  server = custom('bob', 'Second')
  DaysideAPI.mockReset().mockImplementation(async path => path.endsWith('dashboard-layout') ? server : data)
})
afterEach(cleanup)

it('drops stale responses and recovers from removed years', async () => {
  let finishLayout, finishData
  server = new Promise(resolve => { finishLayout = resolve })
  data = new Promise(resolve => { finishData = resolve })
  const view = render(page('alice'))
  expect(screen.getByRole('button',{name:'Finance settings'})).toBeEnabled()
  data = years(2026)
  server = custom('bob', 'Second')
  view.rerender(page())
  await screen.findByText('Second')
  await act(async () => {
    finishLayout(custom('alice', 'Alice layout'))
    finishData(years(1999))
  })
  expect(screen.queryByText('Alice layout')).toBeNull()
  expect(screen.getByText('2026 Budget')).toBeVisible()
  expect(screen.queryByText('1999 Budget')).toBeNull()
})

it('recovers from a removed selected year and keeps the last data on refresh failure', async () => {
  data = years(2025, 2026)
  render(page())
  fireEvent.change(await screen.findByLabelText('Budget year'), { target: { value: '2025-01-01' } })
  expect(screen.getByText('cashFlow2025-01-01')).toBeVisible()
  data = years(2026)
  click('Refresh finance data')
  await screen.findByText('cashFlow2026-01-01')
  expect(screen.getByText('2026 Budget')).toBeVisible()
  DaysideAPI.mockRejectedValueOnce(new Error('Offline'))
  click('Refresh finance data')
  await screen.findByText(/Refresh failed/)
  expect(screen.getByText('cashFlow2026-01-01')).toBeVisible()
})

it('closes details on denied data access and keeps them closed after retry', async () => {
  render(page())
  const transfers = await screen.findByText('transfers2026-01-01')
  let deny
  DaysideAPI.mockResolvedValueOnce({ ok: true }).mockImplementationOnce(() => new Promise((_, reject) => { deny = reject }))
  await act(async () => click('Refresh finance data'))
  fireEvent.click(transfers)
  expect(screen.getByRole('dialog', { name: 'Transfers' })).toBeVisible()
  await act(async () => deny(Object.assign(new Error('Denied'), { status: 403 })))
  expect(screen.queryByText('transfers2026-01-01')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  click('Retry')
  await screen.findByText('transfers2026-01-01')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps settings and payroll reachable without budgets', async () => {
  data = years()
  render(page())
  await screen.findByText('No budgets available')
  expect(screen.getByText('No budgets available')).toBeVisible()
  expect(button('Finance settings')).toBeEnabled()
  click('Sync payroll')
  expect(screen.getByRole('dialog', { name: 'Sync Payroll' })).toBeVisible()
})

it.each(['/budget', '/finances'])('preserves %s and returns to the originating tab', async alias => {
  render(page('bob', alias + '?tab=missing&keep=yes'))
  await screen.findByText('Second')
  expect(screen.getByText('Overview').closest('[aria-current="page"]')).toBeTruthy()
  fireEvent.click(screen.getByText('Second'))
  click('Finance settings')
  expect(location.pathname).toBe(alias)
  expect(new URLSearchParams(location.search).get('settings')).toBe('1')
  await act(async () => navigate(-1))
  expect(screen.getByText('Second').closest('[aria-current="page"]')).toBeTruthy()
  expect(new URLSearchParams(location.search).get('keep')).toBe('yes')
})

it('keeps a direct Settings draft after Return and Stay, then allows discard', async () => {
  render(page('bob', '/finances?settings=1&keep=yes'))
  fireEvent.click(await screen.findByRole('button', { name: 'Second' }))
  click('Make Home')
  click('Return to dashboard')
  click('Stay')
  expect(screen.queryByText('Discard dashboard changes?')).toBeNull()
  expect(button('Save')).toBeEnabled()
  expect(location.search).toBe('?settings=1&keep=yes')
  click('Return to dashboard')
  click('Discard')
  expect(screen.getByText('cashFlow2026-01-01')).toBeVisible()
  expect(location.search).toContain('keep=yes')
})

it('holds the editor on Back to another app until the user discards', async () => {
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    initialEntries={['/home', '/finances?settings=1']}>
    <RouteLeaveGuard>
      <Routes>
        <Route path="/home" element={<p>Other app</p>} />
        <Route path="/finances" element={<Page owner="bob" />} />
      </Routes>
    </RouteLeaveGuard>
  </MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Second' }))
  click('Make Home')
  await act(async () => navigate(-1))
  expect(screen.queryByText('Other app')).toBeNull()
  click('Stay')
  expect(button('Save')).toBeEnabled()
  expect(screen.queryByText('Discard dashboard changes?')).toBeNull()
  await act(async () => navigate(-1))
  click('Discard')
  expect(screen.getByText('Other app')).toBeVisible()
})

it('guards a dirty draft and preserves it on conflict until confirmed reload', async () => {
  render(page('bob', '/budget?tab=other'))
  await screen.findByText('Second')
  click('Finance settings')
  click('Second')
  click('Make Home')
  await act(async () => navigate(-1))
  click('Stay')
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 }))
  click('Save')
  await screen.findByText('Layout changed elsewhere.')
  expect(button('Undo')).toBeEnabled()
  click('Reload')
  server = custom('bob', 'New version')
  click('Confirm reload')
  await screen.findByRole('button', { name: 'New version' })
  expect(button('Save')).toBeDisabled()
})

it('offers retry without writes and confirms an invalid layout reset', async () => {
  server = null
  render(page('bob', '/finances?settings=1'))
  await screen.findByText('Retry')
  expect(screen.queryByText('Save')).toBeNull()
  server = { ...custom('bob', 'Bad'), layout: null, status: 'invalid' }
  click('Retry')
  fireEvent.click(await screen.findByText('Reset to defaults'))
  server = { ...server, status: 'default', revision: 'changed' }
  click('Confirm reset')
  await screen.findByText('Save')
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/finance/dashboard-layout', { revision: 'start', useDefault: true }, 'PUT')
})

it('saves against the original revision and returns to the former home after changing home', async () => {
  render(page())
  await screen.findByText('Second')
  click('Finance settings')
  click('Second')
  click('Make Home')
  server = { ...server, revision: 'new', layout: { ...server.layout, home: 'other' } }
  click('Save')
  await screen.findByText('Saved')
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/finance/dashboard-layout',
    { revision: 'start', layout: expect.objectContaining({ home: 'other' }) }, 'PUT')
  click('Done')
  expect(screen.getByText('Overview').closest('[aria-current="page"]')).toBeTruthy()
})

it('does not show another household’s saved layout even for the same person', async () => {
  server = { ...server, household: 'elsewhere' }
  render(page())
  await screen.findByText(/Layout unavailable/)
  expect(screen.queryByText('Second')).toBeNull()
  expect(screen.getByText('cashFlow2026-01-01')).toBeVisible()
})

it('can leave after a confirmed conflict reload returns an invalid layout', async () => {
  render(page())
  await screen.findByText('Second')
  click('Finance settings')
  click('Second')
  click('Make Home')
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 }))
  click('Save')
  await screen.findByText('Layout changed elsewhere.')
  click('Reload')
  server = { ...server, status: 'invalid', layout: null }
  click('Confirm reload')
  await screen.findByText(/Your saved layout is invalid/)
  click('Return to dashboard')
  expect(screen.getByText('cashFlow2026-01-01')).toBeVisible()
})
