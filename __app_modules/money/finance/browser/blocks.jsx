import { useMemo } from 'react';
import moment from "moment";
import { SpendingPieDrilldownChart } from "./drawer.jsx";
import { EmptyState } from "./EmptyState.jsx";
import { pressable } from "./lib/a11y.mjs";
import { formatAsCurrency } from "./lib/format.mjs";
import { collectSpendingTransactions } from "./spendingTransactions.js";

  // BudgetHoldings.jsx
  export function BudgetHoldings({ setDrawerContent, budget }) {

    const activeBudget = budget;

    const transferTransactions = [...(activeBudget.transferTransactions?.transactions || [])]
      .sort((a, b) => new Date(b.date) - new Date(a.date));

    return (
      <div className="budget-block">
      <h2 {...pressable(() => setDrawerContent({ type: 'transfers', title: 'Transfers' }), { 'aria-label': 'Open transfers' })}>Transfers</h2>
      <div className="budget-block-content transfer-scroll">
        {transferTransactions.length === 0 ? (
          <EmptyState message="No transfers this period" />
        ) : (
          <table className="transaction-table">
          <thead>
            <tr>
            <th>Date</th>
            <th>Description</th>
            <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {transferTransactions.map((txn, index) => {
            const { date, description, amount, id } = txn;
            // A plain date is that day here, not midnight in London.
            const formattedDate = moment(date).toDate().toLocaleDateString();
            const formattedAmount = formatAsCurrency(amount);
              return (
              <tr key={txn.id || index} onClick={() => window.open(`https://www.buxfer.com/transactions?tids=${id}`, "_blank")}>
                <td>{formattedDate}</td>
                <td>{description}</td>
                <td>{formattedAmount}</td>
              </tr>
              );
            })}
          </tbody>
          </table>
        )}
      </div>
      </div>
    );
  }

  export function BudgetSpending({ setDrawerContent, budget }) {

    const activeBudget = budget;

    const budgetStartDate = new Date(activeBudget.startDate);

    const allTransactionsFromAllMonths = useMemo(() => collectSpendingTransactions(activeBudget), [activeBudget]);

    const setTransactionFilter = (filterString) => {
      setDrawerContent({ type: 'spending-tag', title: `Spending: ${filterString}`, tag: filterString });
    };
    return (
      <div className="budget-block">
        <h2>Spending</h2>
        <div className="budget-block-content">
          {allTransactionsFromAllMonths.length === 0 ? (
            <EmptyState />
          ) : (
            <SpendingPieDrilldownChart transactions={allTransactionsFromAllMonths} key={budgetStartDate.toString()} setTransactionFilter={setTransactionFilter} />
          )}
        </div>
      </div>
    );
  }
  
