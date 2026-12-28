import { tileTypes } from '../../portable/contracts/finance/dashboard.mjs'
import { FinanceErrorBoundary } from '../FinanceErrorBoundary.jsx'
import { BudgetHoldings, BudgetSpending } from '../blocks.jsx'
import { BudgetMortgage } from '../blocks/mortgage.jsx'
import { BudgetCashFlow } from '../blocks/monthly.jsx'
import { BudgetShortTerm } from '../blocks/shortterm.jsx'
import { BudgetDayToDay } from '../blocks/daytoday.jsx'

const blocks = {
  cashFlow: BudgetCashFlow,
  savings: BudgetShortTerm,
  dayToDay: BudgetDayToDay,
  spending: BudgetSpending,
  mortgage: BudgetMortgage,
  transfers: BudgetHoldings,
}

export function FinanceTile({ tile, budget, mortgage, setDrawerContent, onSettings }) {
  const Block = blocks[tile.type]
  const key = JSON.stringify([tile.type, budget?.budgetStart ?? budget?.startDate, tile.month, tile.planId])
  return (
    <FinanceErrorBoundary key={key} label={tileTypes[tile.type].label}>
      <Block budget={budget} mortgage={mortgage} setDrawerContent={setDrawerContent}
        month={tile.month} planId={tile.planId} onSettings={onSettings} />
    </FinanceErrorBoundary>
  )
}
