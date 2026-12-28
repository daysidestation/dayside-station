import React, { useEffect, useMemo, useState } from "react";
import { ThemedHighchart } from '@/lib/ui/charts/ThemedHighchart.jsx';
import moment from 'moment';
import { ActionIcon, NativeSelect } from '@mantine/core';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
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
  const index = nonFutureMonths.indexOf(activeMonth);
  const options = useMemo(
    () => buildDayToDayBudgetOptions(dayToDayBudget[activeMonth] || {}, setDrawerContent, { now: today, monthPicker: true, plotLineColor: 'var(--ds-border)' }),
    [dayToDayBudget, activeMonth, setDrawerContent, today]
  );

  if (!activeMonth) {
    return (<div className="budget-block"><h2>Day-to-day Spending</h2><EmptyState /></div>);
  }

  return (
    <div className="budget-block">
      <h2>Day-to-day Spending</h2>
      <div className="budget-block-content">
        <div className="month-header" role="group" aria-label="Spending period">
          <ActionIcon variant="subtle" size="lg" aria-label="Previous month" disabled={index <= 0}
            onClick={() => setActiveMonth(nonFutureMonths[index - 1])}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <NativeSelect variant="unstyled" aria-label="Spending month" value={activeMonth}
            onChange={event => setActiveMonth(event.currentTarget.value)}
            data={nonFutureMonths.map(value => ({ value, label: moment(value, 'YYYY-MM').format('MMMM YYYY') }))} />
          <ActionIcon variant="subtle" size="lg" aria-label="Next month" disabled={index >= nonFutureMonths.length - 1}
            onClick={() => setActiveMonth(nonFutureMonths[index + 1])}>
            <IconChevronRight size={18} />
          </ActionIcon>
        </div>
        <ThemedHighchart label="Day-to-day spending"
          className="finance-panel-chart budget-burn-down-chart"
          options={options}
        />
      </div>
    </div>
  );
};
