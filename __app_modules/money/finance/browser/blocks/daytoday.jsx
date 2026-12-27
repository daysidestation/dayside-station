import React, { useEffect, useMemo, useState } from "react";
import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import { MonthTabs } from "./monthly.jsx";
import { resolveMonth } from '../dashboard/tilePreferences.mjs';
import { useToday } from "../hooks/useToday.mjs";
import { EmptyState } from "../EmptyState.jsx";

import { buildDayToDayBudgetOptions } from "./dayToDayChartOptions.js";


export const BudgetDayToDay = ({ setDrawerContent, budget, month = 'current' }) => {

  const dayToDayBudget = useMemo(() => budget.dayToDayBudget || {}, [budget.dayToDayBudget]);
  const today = useToday();
  const months = Object.keys(dayToDayBudget).sort();
  const [temporaryMonth, setActiveMonth] = useState(null);
  const activeMonth = temporaryMonth && months.includes(temporaryMonth)
    ? temporaryMonth
    : resolveMonth(month, months, today);
  useEffect(() => {
    if (temporaryMonth && temporaryMonth !== activeMonth) setActiveMonth(null);
  }, [temporaryMonth, activeMonth]);
  const nonFutureMonths = months.filter(m => m <= today.slice(0, 7) || m === activeMonth);
  const monthHeader = (
    <MonthTabs
      monthKeys={nonFutureMonths}
      activeMonth={activeMonth}
      setActiveMonth={setActiveMonth}
    />
  );
  const options = useMemo(
    () => buildDayToDayBudgetOptions(dayToDayBudget[activeMonth] || {}, setDrawerContent, { now: today }),
    [dayToDayBudget, activeMonth, setDrawerContent, today]
  );

  if (!activeMonth) {
    return (<div className="budget-block"><h2>Day-to-day Spending</h2><EmptyState /></div>);
  }

  return (
    <div className="budget-block">
      <h2>Day-to-day Spending</h2>
      <div className="budget-block-content">
        {monthHeader}
        <HighchartsReact
          className="budget-burn-down-chart"
          highcharts={Highcharts}
          options={options}
        />
      </div>
    </div>
  );
};