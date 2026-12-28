import moment from "moment";
import React, { useState, useMemo, useEffect } from "react";
import { ThemedHighchart } from '@/lib/ui/charts/ThemedHighchart.jsx';
import HighchartsTreeMap from "highcharts/modules/treemap";
import HC_More from "highcharts/highcharts-more";

import { TextInput } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { formatAsCurrency, formatCompactCurrency, PALETTE } from "./lib/format.mjs";
import { matchesTransactionFilter } from "./lib/transactionFilter.mjs";
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";
import { useFinanceReload } from "./useFinanceReload.js";
import { buildTreemapData, buildDrillData } from "./drawerCharts.js";

import externalIcon from "../../../../frontend/src/assets/icons/external.svg";

export function Drawer({ cellKey, transactions, periodData }) {

    const [sortConfig, setSortConfig] = useState({ key: "date", direction: 'descending' });
    const [transactionFilter, setTransactionFilter] = useState({});

    const handleSorting = (key) => {
        let direction = 'descending';
        if (sortConfig.key === key && sortConfig.direction === 'descending') {
            direction = 'ascending';
        }
        setSortConfig({ key, direction });
    };
    const getSortIcon = (key) => {
      if (sortConfig.key === key) {
        return sortConfig.direction === 'ascending' ? (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 4L4 12H20L12 4Z" fill="currentColor"/>
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 20L4 12H20L12 20Z" fill="currentColor"/>
          </svg>
        );
      }
      return null;
    };
    const sortedTransactions = [...transactions].sort((a, b) => {
      const parseValue = (value) => {
          if (typeof value === 'string') {
            //lowercast
            value = value.toLowerCase();
            const isDate = /date/i.test(sortConfig.key);
            if (isDate)  return moment(value).format('YYYYMMDD');

        const numericValue = parseFloat(value.replace(/[^0-9.-]+/g, ""));
        return isNaN(numericValue) ? value : numericValue;
          }
          return value;
      };

      const aValue = parseValue(a[sortConfig.key]);
      const bValue = parseValue(b[sortConfig.key]);

      if (aValue < bValue) return sortConfig.direction === 'ascending' ? -1 : 1;
      if (aValue > bValue) return sortConfig.direction === 'ascending' ? 1 : -1;
      return 0;

    })

    .filter((transaction) => matchesTransactionFilter(transaction, transactionFilter));

    const [menuOpenId, setMenuOpenId] = useState(null);
    const [pairMode, setPairMode] = useState(null);
    const reload = useFinanceReload();
    const [pairDesc, setPairDesc] = useState('');
    const [pairNotice, setPairNotice] = useState(null);

    useEffect(() => {
      if (menuOpenId == null) return;
      const close = () => setMenuOpenId(null);
      document.addEventListener('click', close);
      return () => document.removeEventListener('click', close);
    }, [menuOpenId]);

    const handleRowClick = (transaction) => {
      if(!transaction.id) return;
        window.open(`https://www.buxfer.com/transactions?tids=${transaction.id}`, '_blank');
    };

    const handleStartPair = (transaction) => {
      setMenuOpenId(null);
      setPairNotice(null);
      setPairMode({ sourceTransaction: transaction });
    };

    const handleSelectPairTarget = async (targetTransaction) => {
      const source = pairMode.sourceTransaction;
      const isSourceExpense = source.expenseAmount > 0;
      const debit = isSourceExpense ? source.id : targetTransaction.id;
      const credit = isSourceExpense ? targetTransaction.id : source.id;
      const desc = pairDesc.trim() || `${source.description} \u2194 ${targetTransaction.description}`;

      try {
        await DaysideAPI('api/v1/finance/pairs', { debit, credit, desc }, 'POST');
        setPairMode(null);
        setPairDesc('');
        await reload();
        setPairNotice('Pair saved \u2014 amounts updated.');
      } catch (err) {
        setPairNotice(`Failed to create pair: ${err.message}`);
      }
    };

    const handleUnpair = async (transaction) => {
      setMenuOpenId(null);
      try {
        await DaysideAPI('api/v1/finance/pairs', { debit: transaction.id, credit: transaction.pairedWith }, 'DELETE');
        await reload();
        setPairNotice('Pair removed \u2014 amounts updated.');
      } catch (err) {
        setPairNotice(`Failed to unpair: ${err.message}`);
      }
    };

    const summary = sortedTransactions.reduce((acc, { expenseAmount }) => {
        acc.spent += expenseAmount > 0 ? expenseAmount : 0;
        acc.gained += expenseAmount < 0 ? -expenseAmount : 0;
        return acc;
    }, { spent: 0, gained: 0, net: 0 });

    summary.netspend = summary.spent - summary.gained;

    const unfilterButton = <Button bare onClick={() => setTransactionFilter({})}>x</Button>;

    return (
        <div className="budget-drawer">
            <DrawerChart transactions={transactions} cellKey={cellKey} periodData={periodData} setTransactionFilter={setTransactionFilter} />
            <DrawerSummary sortedTransactions={sortedTransactions} summary={summary} />
            <div className="budget-drawer-content">
              {transactionFilter.tags && <div>{unfilterButton} Filtering by tags: {transactionFilter.tags.join(", ")}</div>}
              {transactionFilter.description && <div>{unfilterButton} Filtering by description: {transactionFilter.description}</div>}
              {pairMode && (
                <div className="pair-banner">
                  <span>Select the offsetting transaction for: <strong>{pairMode.sourceTransaction.description}</strong></span>
                  <TextInput
                    size="xs"
                    placeholder="Pair description (optional)"
                    value={pairDesc}
                    onChange={(e) => setPairDesc(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <Button bare className="pair-banner-cancel" onClick={() => { setPairMode(null); setPairDesc(''); }}>Cancel</Button>
                </div>
              )}
              {pairNotice && (
                <div className="pair-notice">
                  <span>{pairNotice}</span>
                  <Button bare className="pair-notice-dismiss" onClick={() => setPairNotice(null)}>×</Button>
                </div>
              )}
                <table className="transactions-table">
                <thead>
                    <tr>
                      <th onClick={() => handleSorting('date')}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSorting('date'); } }}
                        aria-sort={sortConfig.key === 'date' ? sortConfig.direction : 'none'}>
                        Date {getSortIcon('date')}
                      </th>
                      <th onClick={() => handleSorting('accountName')}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSorting('accountName'); } }}
                        aria-sort={sortConfig.key === 'accountName' ? sortConfig.direction : 'none'}>
                        Account {getSortIcon('accountName')}
                      </th>
                      <th onClick={() => handleSorting('amount')}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSorting('amount'); } }}
                        aria-sort={sortConfig.key === 'amount' ? sortConfig.direction : 'none'}>
                        Amount {getSortIcon('amount')}
                      </th>
                      <th onClick={() => handleSorting('description')} className="th-left"
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSorting('description'); } }}
                        aria-sort={sortConfig.key === 'description' ? sortConfig.direction : 'none'}>
                        Description {getSortIcon('description')}
                      </th>
                      <th onClick={() => handleSorting('tagNames')}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSorting('tagNames'); } }}
                        aria-sort={sortConfig.key === 'tagNames' ? sortConfig.direction : 'none'}>
                        Tags {getSortIcon('tagNames')}
                      </th>
                      <th className="actions-th"></th>
                    </tr>
                  </thead>
                    <tbody>
                        {(() => {
                            let prevDate = null;
                            return sortedTransactions.map((transaction,i) => {
                               const guid = transaction.id || `${transaction.accountName}-${transaction.description}-${transaction.amount}-${i}`;
                                const currentDateFormatted = moment(transaction.date).format("MMM Do");
                                const displayDate = currentDateFormatted === prevDate ? "" : currentDateFormatted;
                                prevDate = currentDateFormatted;
                                const incomeTypes = ['income', 'investment sale', 'refund', 'dividend', 'interest'];
                                const isIncome = incomeTypes.includes(transaction.transactionType);
                                const amountLabel = 
                                  !isIncome 
                                  ? `$${transaction.amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}` 
                                  : `+$${Math.abs(transaction.amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
                                  const evenOdd = i % 2 === 0 ? "even" : "odd";
                                const pairedClass = transaction.paired ? ' paired' : '';
                                const rowClassName = (!isIncome ? `expense ${evenOdd}` : `income ${evenOdd}`) + pairedClass;
                                const memo = transaction.memo ? <span className="memo">{transaction.memo}</span> : null;
                                const pairBadge = transaction.paired ? <span className="pair-badge" title={transaction.pairDesc}>🔗</span> : null;
                                const hasId = !!transaction.id;
                                return (
                                    <tr key={guid} className={rowClassName + (pairMode ? ' pair-selectable' : '')}
                                      onClick={() => pairMode ? handleSelectPairTarget(transaction) : handleRowClick(transaction)}
                                      title={pairMode ? 'Select as offsetting transaction' : (hasId ? 'Open in Buxfer (new tab)' : undefined)}
                                      style={{ cursor: pairMode ? 'crosshair' : (hasId ? 'pointer' : 'default') }}
                                      tabIndex={0}
                                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (pairMode ? handleSelectPairTarget : handleRowClick)(transaction); } }}>
                                        <td className="date-col">{displayDate}</td>
                                        <td className="account-name-col">{transaction.accountName}</td>
                                        <td className="amount-col">{amountLabel}</td>
                                        <td className="description-col">
                                          {transaction.description}{memo}{pairBadge}
                                          {hasId && !pairMode && (
                                            <img src={externalIcon} alt="" aria-hidden="true"
                                              className="row-external-icon" />
                                          )}
                                        </td>
                                        <td className="tags-col">{transaction.tagNames?.join(", ")}</td>
                                        <td className="actions-col" onClick={(e) => e.stopPropagation()}>
                                          {hasId && !pairMode && (
                                            <div className="txn-menu-wrap">
                                              <Button bare
                                                className="txn-menu-btn"
                                                onClick={() => setMenuOpenId(menuOpenId === transaction.id ? null : transaction.id)}
                                                aria-label="Transaction actions"
                                              >⋯</Button>
                                              {menuOpenId === transaction.id && (
                                                <div className="txn-menu-dropdown">
                                                  {transaction.paired ? (
                                                    <Button bare className="txn-menu-item" onClick={() => handleUnpair(transaction)}
                                                    >Unpair</Button>
                                                  ) : (
                                                    <Button bare className="txn-menu-item" onClick={() => handleStartPair(transaction)}
                                                    >Pair</Button>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </td>
                                    </tr>
                                );
                            });
                        })()}
                    </tbody>
                </table>
            </div>
        </div>
    );
}


function DrawerSummary({ sortedTransactions, summary }) {
  const MAX_LINKED_TIDS = 100; // Buxfer/browser URL length limit
  const linkedIds = sortedTransactions.map((tx) => tx.id).filter(Boolean).slice(0, MAX_LINKED_TIDS);

  return (
    <div className="budget-drawer-summary">
      {sortedTransactions.length > 0 && (
        <span>
          {sortedTransactions.length} Transactions{" "}
          {linkedIds.length > 0 && (
            <a
              target="_blank"
              title={linkedIds.length < sortedTransactions.length ? `Opens first ${MAX_LINKED_TIDS} in Buxfer` : 'Open in Buxfer'}
              href={`https://www.buxfer.com/transactions?tids=${linkedIds.join(",")}`}
            >
              <img
                src={externalIcon}
                alt="external link"
                className="external-link-icon"
              />
            </a>
          )}
        </span>
      )}
      {summary.spent > 0 && <span>Spent: {formatAsCurrency(summary.spent)}</span>}
      {summary.gained > 0 && <span>Credits: {formatAsCurrency(summary.gained)}</span>}
      {summary.spent > 0 && summary.gained > 0 && summary.netspend !== 0 && (
        <span>
          Net {summary.netspend < 0 ? "Gain" : "Spend"}:{" "}
          {formatAsCurrency(Math.abs(summary.netspend))}
        </span>
      )}
    </div>
  );
}

function DrawerChart({ transactions, cellKey, periodData, setTransactionFilter }) {

  
  if(cellKey === 'fixed') return <DrawerWaterFallChart periodData={periodData} setTransactionFilter={setTransactionFilter} />;
  if(cellKey === 'month') return <DrawerWaterFallChart periodData={periodData} setTransactionFilter={setTransactionFilter} />;
  if(cellKey === 'day') return <DrawerTreeMapChart transactions={transactions} setTransactionFilter={setTransactionFilter} />;

  return null;
}

function DrawerWaterFallChart({ periodData, setTransactionFilter }) {

  const options = useMemo(() => {
  const {month} = periodData;

  const incomeSum = month.income;
  const dayToDaySum = month.dayToDaySpending;
  const [categoryCredits,categoryDebits] = Object.keys(month.monthlyCategories).map(cat => {
    const creddeb = [null,null];
    if(month.monthlyCategories[cat].credits > 0) creddeb[0] = { name: `+ ${cat}`, y: month.monthlyCategories[cat].credits, filter: { label: cat }};
    if(month.monthlyCategories[cat].debits > 0) creddeb[1] = { name: cat, y: -month.monthlyCategories[cat].debits, filter: { label: cat }};
    return creddeb;

  }).reduce((acc, val) => {
    const [credit, debit] = val;
    if(credit) acc[0].push(credit);
    if(debit) acc[1].push(debit);
    return acc;
  }, [[],[]]);
  categoryCredits.sort((a, b) => a.y - b.y);
  categoryDebits.sort((a, b) => a.y - b.y);

  const surplusValue = month.surplus;
  const isNegative = surplusValue < 0;  
  const dayToDayStep = -dayToDaySum;
  
  // An income-bucket row can be expense-type: an RSU share transfer out
  // ("Stock Option"), a payroll clawback. BudgetCompilationService SUBTRACTS
  // those from month.income, so the waterfall has to step DOWN for them too.
  // Plotting tx.amount raw drew Stock Option as a +13,372 bar instead of
  // -13,372, which ran the cumulative to 51,291 against an axis capped at
  // month.income + credits = 28,934 — so every step above that was rendered
  // off-chart and nine categories looked empty.
  const signedAmount = tx =>
    (tx.transactionType === 'expense' || tx.type === 'expense') ? -tx.amount : tx.amount;

  // Denominator for the merge heuristic below only, where magnitude is what
  // matters — not a running total, so it stays absolute.
  const totalIncomeValue = month.incomeTransactions.reduce((acc, tx) => acc + Math.abs(tx.amount), 0);
  const income = month.incomeTransactions.map(tx => ({
    name: tx.description || "Paycheck",
    y: signedAmount(tx),
    filter: { description: tx.description }
  })).sort((a, b) => a.name.localeCompare(b.name) || b.y - a.y);

  const incomeNamesWithCounts = income.reduce((acc, { name, y }) => {
    if (!acc[name]) {
      acc[name] = { count: 0, amount: 0, percent: 0 };
    }
    acc[name].count += 1;
    acc[name].amount += Math.abs(y);
    acc[name].percent = (acc[name].amount / totalIncomeValue) * 100;
    return acc;
  }, {});

  const mergedIncome = income.reduce((acc, { name, y, filter }) => {
    const { count, percent } = incomeNamesWithCounts[name];
    if (count > 3 || (count > 1 && percent < 20)) {
      const existingEntry = acc.find(entry => entry.name === name);
      if (existingEntry) {
        existingEntry.y += y;
      } else {
        acc.push({ name, y, filter });
      }
    } else {
      acc.push({ name, y, filter });
    }
    return acc;
  }, []).sort((a, b) => b.y - a.y);


  const data = [
    ... mergedIncome,
    { name: 'Income', isIntermediateSum: true, color: PALETTE.income  , filter: { bucket: "income" }},
    ... categoryCredits.sort((a, b) => a.y - b.y),
    ... categoryDebits.sort((a, b) => a.y - b.y),
    { name: 'Cash Flow', isIntermediateSum: true, color: PALETTE.cashFlow , filter: { bucket: "monthly" }},
    { name: 'Day-to-Day Spending', y: dayToDayStep , color: PALETTE.dayToDay  , filter: { bucket: "day" }},
    { name: !isNegative  ? 'Surplus' : 'Deficit',   isSum: true, color: isNegative ? PALETTE.over : PALETTE.gain}
  ];

  // Bound the axis by walking the ACTUAL running total rather than predicting
  // it. The series can peak mid-way: income rows sort with deductions last, so
  // a month with an RSU vest climbs well above month.income before the share
  // transfer steps back down (Jul '26 peaks at 37,920 on its way to 24,548).
  // The old `incomeSum + credits` formula could not see that peak and clipped
  // everything above it off the chart. 4% headroom keeps the tallest bar's
  // data label off the axis edge.
  const { peak, trough } = data.reduce((acc, point) => {
    if (typeof point.y === 'number') acc.running += point.y;
    acc.peak = Math.max(acc.peak, acc.running);
    acc.trough = Math.min(acc.trough, acc.running);
    return acc;
  }, { running: 0, peak: 0, trough: 0 });
  const maxValue = peak * 1.04;
  const minValue = Math.min(0, trough, surplusValue);

  const options = {
    chart: { type: 'waterfall' },
    title: { text: '' },
    credits: { enabled: false },
    //no animtion
    plotOptions: {
      series: {
        animation: false
      }
    },
    xAxis: { type: 'category' },
    yAxis: {
        labels: {
            formatter: function () {
                return formatAsCurrency(Math.abs(this.value));
            }
        },
        title: { text: '' },
        min: minValue,
        max: maxValue,
        plotLines: [{
            value: 0,
            color: 'black',
            width: 3,
            zIndex: 4
        }],
        plotBands: [{
            from: minValue,
            to: 0,
            color: 'rgba(255, 100, 0, 0.1)' // data-color: Highcharts plot band (orange, data meaning)
        }]
    },
    legend: { enabled: false },
    tooltip: {
        formatter: function () {
            const pctLine = (this.y != null && incomeSum)
                ? `<br/>${(Math.abs(this.y) / incomeSum * 100).toFixed(0)}% of income`
                : '';
            return `<b>${this.point.name}</b><br/>${formatAsCurrency(this.y)}${pctLine}`;
        },
    },
    series: [{
      upColor: PALETTE.gain,
      color: PALETTE.over,
      data,
      dataLabels: { 
      enabled: true,
      style: {
          fontFamily: 'Roboto Condensed',
          fontSize: '0.8em',
          textOutline: '2px #00000077', // data-color: Highcharts label outline
          color: '#FFFFFF' // data-color: Highcharts label ink on slices
      },
      formatter: function() {
        return formatAsCurrency(Math.abs(this.y));
      },    
    },
      pointPadding: 0,
      events: {
        click: function(event) {
          setTransactionFilter(event.point?.filter || {});
        }
      }
    }]
  };
  return options;
  }, [periodData, setTransactionFilter]);

  return <div className="waterfall-chart">
    <ThemedHighchart label="Cash flow" modules={[HC_More]} options={options} />
  </div>

}

export function DrawerTreeMapChart({ transactions, setTransactionFilter }) {
  const options = useMemo(() => {
  const processedData = buildTreemapData(transactions);

  const options = {
    chart: { type: 'treemap' },
    title: { text: '' },
    credits: { enabled: false },
    series: [{
      type: "treemap",
      layoutAlgorithm: "squarified",
      data: processedData,
      levels: [
        {
          level: 1,
          dataLabels: {
            enabled: true,
            align: "center",
            verticalAlign: "middle"
          }
        },
        {
          level: 2,
          dataLabels: {
            enabled: false
          }
        }
      ]
    }],
    tooltip: {
      useHTML: true,
      pointFormatter: function() {
        return `<b>${this.name}</b><br/>${formatAsCurrency(this.value)}`;
      }
    },
    plotOptions: {
      series: {
        animation: false,
        events: {
          click: function(event) {
            const level = event.point.node.level;
            setTransactionFilter(
              level === 1
                ? { tags: [event.point.id] }
                : { description: event.point.name }
            );
          }
        }
      }
    }
  };
  return options;
  }, [transactions, setTransactionFilter]);

  return (
    <div className="treemap-chart">
      <ThemedHighchart label="Spending by transaction" modules={[HighchartsTreeMap]} options={options} />
    </div>
  );
}

export function SpendingPieDrilldownChart({ transactions, setTransactionFilter }) {
  const [depth, setDepth] = useState(0);
  const { topData, drillSeries, grandTotal } = useMemo(() => buildDrillData(transactions), [transactions]);
  // Both plots use the same points and the same path, even when a drawer refreshes the budget.
  const levels = [topData, ...drillSeries.map(series => series.data)];
  const current = Math.min(depth, levels.length - 1);
  const points = levels[current];
  const crumbs = [`Total: ${formatCompactCurrency(grandTotal)}`];
  for (const parent of levels.slice(0, current)) {
    const folded = parent.find(point => point.drilldown);
    crumbs.push(`Other: ${formatCompactCurrency(folded.valueReal)} (${folded.pctOfGrand.toFixed(1)}%)`);
  }

  const chartOptions = useMemo(() => {
    const data = points.map(({ name, valueReal, pctOfGrand }) => ({
      name, y: valueReal, pctOfGrand, valueFormatted: formatCompactCurrency(valueReal)
    }));
    // Keep the axis full width. Only columns under the inset need extra clearance.
    const axisMax = insetScale => Math.max(0, ...data.map(({ y }, i) =>
      y * ((i + 0.8) / data.length > 0.68 ? insetScale : 1.16))) || undefined;
    return {
      chart: { type: 'column', animation: false },
      title: { text: '' },
      legend: { enabled: false },
      credits: { enabled: false },
      xAxis: {
        type: 'category',
        labels: {
          rotation: -30,
          style: { fontSize: '0.85rem', textOverflow: 'ellipsis' }
        }
      },
      yAxis: { title: null, min: 0, max: axisMax(2), endOnTick: false, labels: { enabled: false }, gridLineWidth: 0 },
      // Value labels occupy a larger fraction of the plot in a three-row dashboard.
      responsive: { rules: [{
        condition: { maxHeight: 210 },
        chartOptions: { yAxis: { max: axisMax(2.5) } }
      }] },
      tooltip: {
        headerFormat: '<b>{point.name}</b><br/>',
        pointFormat: '{point.valueFormatted} · {point.pctOfGrand:.1f}% of total',
      },
      plotOptions: {
        series: {
          animation: false,
          colorByPoint: true,
          stickyTracking: false,
          cursor: 'pointer',
          point: {
            events: {
              mouseOver() {
                this.series.chart.series[1 - this.series.index]?.data[this.index]?.setState('hover');
              },
              mouseOut() {
                this.series.chart.series[1 - this.series.index]?.data[this.index]?.setState();
              },
              click() {
                const point = points[this.index];
                if (point.drilldown) setDepth(current + 1);
                else setTransactionFilter(point.name);
                return false;
              }
            }
          }
        },
        column: {
          borderWidth: 0,
          groupPadding: 0.12,
          maxPointWidth: 64,
          dataLabels: {
            enabled: true,
            format: '{point.valueFormatted}',
            style: { color: 'var(--ds-text-high)', textOutline: 'none', fontSize: '0.85rem' }
          }
        },
        pie: {
          center: ['84%', '17%'],
          size: '28%',
          slicedOffset: 0,
          borderColor: 'var(--ds-surface)',
          dataLabels: { enabled: false },
        }
      },
      series: [
        { name: 'Categories', type: 'column', data },
        { name: 'Categories', type: 'pie', data: data.map(point => ({ ...point })) }
      ]
    };
  }, [points, current, setTransactionFilter]);

  return (
    <div className="drill-chart-wrap">
      <div className="drill-crumb-row">
        <div className="drill-crumbs">
          {crumbs.map((label, index) => index === current
            ? <span className="drill-crumb drill-crumb--current" key={index} aria-current="step">{label}</span>
            : <React.Fragment key={index}>
                <Button bare className="drill-crumb" onClick={() => setDepth(index)}>{label}</Button>
                <span aria-hidden="true">›</span>
              </React.Fragment>)}
        </div>
      </div>
      <ThemedHighchart key={current} label="Spending by category" options={chartOptions} />
    </div>
  );
}
