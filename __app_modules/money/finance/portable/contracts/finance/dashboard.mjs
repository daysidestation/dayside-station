import { createDashboardRules } from '../../../../../../shared/contracts/dashboard.mjs'

function panel(label, defaults = {}) {
  return {
    label, widths: [2, 3, 4, 6], minWidth: 288, phoneHalf: false,
    defaults: { collapsible: false, collapsed: false, ...defaults },
  }
}

export const tileTypes = {
  cashFlow: panel('Monthly Cash Flow'),
  savings: panel('Short Term Savings'),
  dayToDay: panel('Day-to-day Spending', { month: 'current' }),
  spending: panel('Spending'),
  mortgage: panel('Mortgage', { planId: null }),
  transfers: panel('Transfers'),
}

export const { validateDashboard, canSwap } = createDashboardRules(tileTypes, {
  catalogIds: true,
  uniquePerTab: true,
  tabFields: { fit: value => typeof value === 'boolean' },
  validSettings({ type, month, planId }) {
    if (type === 'dayToDay') return typeof month === 'string' && /^(current|previous|0[1-9]|1[0-2])$/.test(month)
    if (type === 'mortgage') {
      return planId === null || (typeof planId === 'string' && planId.length <= 128 && planId.trim().length > 0)
    }
    return true
  },
})
