import { WeightValues, WeightComparison } from './WeightPeriods.jsx';
import { Tabs, UnstyledButton } from '@mantine/core';
import { useId } from 'react';
import { comparePeriods } from './periods.js';

const signed = (v, precision = 0) => v == null ? '—' :
  (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v).toFixed(precision);

function Dates({ period }) {
  const start = new Date(period.from + 'T12:00:00');
  const end = new Date(period.to + 'T12:00:00');
  const formatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return <span title={period.from === period.to ? period.from : period.from + ' – ' + period.to}>
    {formatter.formatRange(start, end)}
  </span>;
}

const outcomes = [
  ['green', 'Within goal'], ['yellow', 'Over goal, in deficit'], ['red', 'Surplus'],
  ['blue', 'Incomplete, low or fasted'], ['neutral', 'Even or unavailable'],
];

export function Values({ period: p, unit }) {
  return <>
    <div className="history-result">
      <div>
        <span>{p.mean == null ? 'Daily balance' : p.mean < 0 ? 'Daily deficit' : p.mean > 0 ? 'Daily surplus' : 'Break-even'}</span>
        <div><b>{signed(p.mean)}</b> kcal/day</div>
      </div>
      <div>
        <span>{p.count}/{p.span} usable {p.span === 1 ? 'day' : 'days'}</span>
        <div>{p.span === 1 ? p.status : signed(p.total) + ' kcal total'}</div>
      </div>
    </div>
    {p.status === 'Unavailable' && <small>No complete calorie record for this date.</small>}
    <dl className="history-metrics">
      <div><dt>Food</dt><dd>{p.foodMean ?? '—'} kcal/day</dd></div>
      <div><dt>Exercise</dt><dd>{p.exerciseMean ?? '—'} kcal/day</dd></div>
      <div><dt>Last weigh-in</dt><dd>{p.measured ? p.lastMass.toFixed(1) + ' ' + unit : 'No weigh-ins'}</dd></div>
      <div><dt>Weight trend</dt><dd>{p.trend?.toFixed(1) ?? '—'} {unit}</dd></div>
      {p.span > 1 && <div><dt>Change · {p.measured} weigh-ins</dt><dd>{signed(p.massChange, 1)} {unit}</dd></div>}
    </dl>
    {p.span > 1 && <details className="history-counts">
      <summary>Days by goal status</summary>
      <dl className="history-metrics">
        {outcomes.map(([key, name]) => <div key={key}><dt>{name}</dt><dd>{p.tones[key]}</dd></div>)}
      </dl>
    </details>}
  </>;
}

function Comparison({ a, b, unit }) {
  const delta = comparePeriods(a, b);
  const rows = [
    ['Balance', 'mean', signed], ['Food', 'foodMean'], ['Exercise', 'exerciseMean'],
    ['Total kcal', 'total', signed], ['Usable days', 'count', (_, p) => p.count + '/' + p.span],
    ['Weigh-ins', 'measured'], ['Last ' + unit, 'lastMass', v => v?.toFixed(1)],
    ['Trend ' + unit, 'trend', v => v?.toFixed(1)], ['Change ' + unit, 'massChange', v => signed(v, 1)],
  ];
  return <div aria-label="Comparison">
    <div className="history-reference">B · <Dates period={b} /></div>
    <table className="history-table">
      <thead><tr><th scope="col">kcal/day</th><th scope="col">A</th><th scope="col">B</th><th scope="col">A − B</th></tr></thead>
      <tbody>{rows.map(([label, key, format = v => v]) => <tr key={key}>
        <th scope="row">{label}</th>
        {[a, b].map((p, i) => <td key={i}>{format(p[key], p) ?? '—'}</td>)}
        <td>{signed(delta?.[key], key === 'massChange' ? 1 : 0)}</td>
      </tr>)}</tbody>
    </table>
    {!delta && <small>No comparable values</small>}
  </div>;
}

export function PeriodInspector({ weightOnly, current, reference, unit, previous, next, activate, compareTo, earlier, yearAgo, children }) {
  const id = useId();
  const comparing = !!reference;
  return <div className="history-inspector" tabIndex={-1} aria-label="Selected period">
    <div className="history-period">
      <UnstyledButton aria-label="Previous" disabled={!previous} onClick={previous}>‹</UnstyledButton>
      <strong aria-live="polite">{comparing && 'A · '}<Dates period={current} /></strong>
      <UnstyledButton aria-label="Next" disabled={!next} onClick={next}>›</UnstyledButton>
    </div>
    <Tabs value={comparing ? 'compare' : 'summary'} keepMounted={false}
      onChange={tab => compareTo(tab === 'compare' ? reference ?? earlier : null)}>
      <Tabs.List grow aria-label="Period details">
        <Tabs.Tab value="summary">Summary</Tabs.Tab>
        <Tabs.Tab value="compare">Compare</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="summary">{weightOnly ? <WeightValues period={current} unit={unit} /> : <Values period={current} unit={unit} />}</Tabs.Panel>
      <Tabs.Panel value="compare">
        <div className="history-presets">
          <UnstyledButton aria-pressed={reference?.from === earlier.from && reference?.to === earlier.to} onClick={() => compareTo(earlier)}>Previous period</UnstyledButton>
          <UnstyledButton aria-pressed={reference?.from === yearAgo.from && reference?.to === yearAgo.to} onClick={() => compareTo(yearAgo)}>Last year</UnstyledButton>
        </div>
        {reference && (weightOnly ? <WeightComparison a={current} b={reference} unit={unit} /> : <Comparison a={current} b={reference} unit={unit} />)}
        <details><summary>Custom comparison</summary>{children}</details>
      </Tabs.Panel>
    </Tabs>
    <UnstyledButton className="history-primary" aria-describedby={id} onClick={activate}>
      {current.span === 1 ? 'Open day' : 'Zoom in'}
    </UnstyledButton>
    <small id={id}>{weightOnly ? 'One reading per weigh-in day' : 'Estimates use current goals.'}</small>
  </div>;
}
