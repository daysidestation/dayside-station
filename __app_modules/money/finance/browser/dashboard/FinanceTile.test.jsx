import { MantineProvider } from '@mantine/core'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FinanceTile } from './FinanceTile.jsx'
import { resolveMonth, resolvePlan } from './tilePreferences.mjs'
import { FinanceLayoutEditor } from './FinanceLayoutEditor.jsx'
import { defaultLayout } from './defaultLayout.js'
import DrawerHost from '../DrawerHost.jsx'

vi.mock('../hooks/useToday.mjs', () => ({ useToday: () => '2026-01-10' }))
vi.mock('highcharts-react-official', () => ({
  default: ({ options }) => <output>{JSON.stringify(options.series?.map(({ name, lineWidth }) => [name, lineWidth]))}</output>,
}))

const plans = ['historical', 'extra'].map(id => ({
  info: { id, title: id, payoffMonth: '2030-02', totalInterest: 500, totalPayments: 1, totalPaid: 1000, annualBudget: 1200 },
  months: [{ month: '2030-02', startBalance: 1000, endBalance: 0, amountPaid: 1000, interestAccrued: 0 }],
}))
const mortgage = { accountId: 'loan', paymentPlans: plans, balance: 1000, mortgageStartValue: 1200,
  totalPaid: 200, totalPrincipalPaid: 200, totalInterestPaid: 0, monthlyEquity: 100, monthlyRent: 0, interestRate: 0 }
const loan = { type: 'mortgage', planId: 'extra' }
const wrapper = MantineProvider

it('handles January and disappearing plans', () => {
  expect(resolveMonth('previous',['2025-12','2026-01'],'2026-01-10')).toBe('2025-12')
  expect(resolveMonth('06',['2026-01','2026-06'],'2026-01-10')).toBe('2026-01')
  expect(resolveMonth('current',[],'2026-01-10')).toBeNull()
  expect(resolvePlan('gone',plans)).toBe(plans[0].info.id)
  expect(resolvePlan('gone', [])).toBeNull()
  expect(resolveMonth('previous', ['2026-03', '2026-02'], '2026-01-10')).toBe('2026-02')
  const onSettings = vi.fn()
  const { rerender } = render(<FinanceTile tile={loan} mortgage={null} onSettings={onSettings} />, { wrapper })
  expect(screen.getByText('No mortgage configured')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /settings/i }))
  expect(onSettings).toHaveBeenCalledOnce()
  rerender(<FinanceTile tile={loan} mortgage={{ accountId: 'loan' }} />)
  expect(screen.getByText(/awaiting mortgage data/i)).toBeVisible()
})

it('keeps two tabs independent across refresh, resetting on preference and year changes', () => {
  const onSettings = vi.fn()
  const view = (month, budgetStart = '2025-01-01') => ['first', 'second'].map((key, i) =>
    <section key={key} aria-label={key}><FinanceTile tile={{ type: 'dayToDay', month: i ? '12' : month }}
      budget={{ budgetStart, dayToDayBudget: { '2025-10': {}, '2025-11': {}, '2025-12': {} } }}
      onSettings={onSettings} /></section>)
  const { rerender } = render(view('10'), { wrapper })
  const tab = (label, name) => within(screen.getByLabelText(label)).getByRole('button', { name })
  expect(tab('first', /Oct/)).toHaveAttribute('data-variant', 'filled')
  fireEvent.click(tab('first', /Nov/))
  rerender(view('10'))
  expect(tab('first', /Nov/)).toHaveAttribute('data-variant', 'filled')
  expect(tab('second', /Dec/)).toHaveAttribute('data-variant', 'filled')
  rerender(view('12'))
  expect(tab('first', /Dec/)).toHaveAttribute('data-variant', 'filled')
  fireEvent.click(tab('first', /Oct/))
  rerender(view('12', '2024-01-01'))
  expect(tab('first', /Dec/)).toHaveAttribute('data-variant', 'filled')
  expect(onSettings).not.toHaveBeenCalled()
})

it('keeps projection weights equal on Automatic or when a plan disappears', () => {
  const view = planId => <FinanceTile tile={{ ...loan, planId }} mortgage={mortgage} />
  const { rerender } = render(view(null), { wrapper })
  for (const planId of [null, 'gone']) {
    rerender(view(planId))
    const series = JSON.parse(screen.getByRole('status').textContent)
    expect(series[3][1]).toBe(series[2][1])
  }
})

it('emphasizes the saved projection and preserves valid drawer exploration', () => {
  const open = vi.fn()
  const { rerender } = render(<FinanceTile tile={loan} mortgage={mortgage} setDrawerContent={open} />, { wrapper })
  const series = JSON.parse(screen.getByRole('status').textContent)
  expect(series[3][1]).toBeGreaterThan(series[2][1])
  fireEvent.click(screen.getByLabelText('Open mortgage details'))
  const descriptor = open.mock.calls[0][0]
  expect(descriptor).toMatchObject({ type: 'mortgage', tab: 'amortization', planId: 'extra' })
  const drawer = paymentPlans => <DrawerHost descriptor={descriptor} mortgage={{ ...mortgage, paymentPlans }} />
  rerender(drawer(plans))
  expect(screen.getByLabelText('Payment Plan', { selector: 'input' })).toHaveValue('extra')
  fireEvent.click(screen.getByLabelText('Payment Plan', { selector: 'input' }))
  fireEvent.click(screen.getByRole('option', { name: 'historical' }))
  rerender(drawer([...plans]))
  expect(screen.getByLabelText('Payment Plan', { selector: 'input' })).toHaveValue('historical')
  rerender(drawer(plans.slice(1)))
  expect(screen.getByLabelText('Payment Plan', { selector: 'input' })).toHaveValue('extra')
  expect(loan.planId).toBe('extra')
})

it('warns about a missing plan without persisting the automatic fallback', () => {
  const tab = defaultLayout.tabs[0]
  const layout = { ...defaultLayout, tabs: [{ ...tab, tiles: { ...tab.tiles, mortgage: loan } }] }
  const onSave = vi.fn()
  render(<FinanceLayoutEditor server={{ layout, revision: 'first' }} plans={plans.slice(0, 1)} onSave={onSave} />, { wrapper })
  fireEvent.click(screen.getByRole('button', { name: 'Edit Mortgage' }))
  expect(screen.getByText(/extra.*unavailable/i)).toBeInTheDocument()
  expect(onSave).not.toHaveBeenCalled()
})
