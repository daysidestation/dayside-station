import { validateDashboard } from '../../portable/contracts/finance/dashboard.mjs'

const result = validateDashboard({
  version: 1,
  home: 'overview',
  tabs: [{
    id: 'overview',
    label: 'Overview',
    fit: true,
    tiles: {
      cashFlow: { type: 'cashFlow' },
      savings: { type: 'savings' },
      dayToDay: { type: 'dayToDay' },
      spending: { type: 'spending' },
      mortgage: { type: 'mortgage' },
      transfers: { type: 'transfers' },
    },
    rows: [
      { tiles: ['cashFlow', 'savings', 'dayToDay'] },
      { tiles: ['spending', 'mortgage', 'transfers'] },
    ],
  }],
})
if (!result.ok) throw new Error('Invalid bundled Finance dashboard')
export const defaultLayout = result.layout
