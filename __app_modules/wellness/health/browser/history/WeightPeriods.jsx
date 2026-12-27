import { UnstyledButton } from '@mantine/core';

const number = n => n == null ? '—' : n.toFixed(1);
const change = n => n == null ? '—' : (n < -.049 ? '−' : n > .049 ? '+' : '') + Math.abs(n).toFixed(1);
const days = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const date = iso => new Date(iso + 'T12:00:00');
const dayLabel = p => days.formatRange(date(p.from), date(p.to));

export function weightPeriod(range, weights) {
  const values = weights.filter(w => w.date >= range.from && w.date <= range.to && Number.isFinite(w.measurement))
    .map(w => w.measurement);
  const measured = values.length;
  const prior = measured && range.from === range.to
    ? weights.findLast(w => w.date < range.from && Number.isFinite(w.measurement)) : null;
  return { ...range, prior, span: (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1,
    measured, firstMass: values[0], lastMass: values.at(-1),
    average: measured ? values.reduce((sum, value) => sum + value, 0) / measured : null,
    low: measured ? Math.min(...values) : null, high: measured ? Math.max(...values) : null,
    massChange: measured > 1 ? values.at(-1) - values[0] : null };
}

export function WeightValues({ period: p, unit }) {
  if (!p.measured) return <p className="weight-empty">No weigh-ins for this period</p>;
  return <>
    <div className="history-result">
      <div><span>{p.span === 1 ? 'Weight' : 'Average weight'}</span><div><b>{number(p.average)}</b> {unit}</div></div>
      {p.prior && <div><span>Since {days.format(date(p.prior.date))}</span>{change(p.average - p.prior.measurement)} {unit}</div>}
      {p.span > 1 && <div><span>Days weighed</span>{p.measured} of {p.span}</div>}
    </div>
    {p.measured > 1 && <dl className="history-metrics">
      <div><dt>Range</dt><dd>{number(p.low)} – {number(p.high)} {unit}</dd></div>
      <div><dt>First → last</dt><dd>{number(p.firstMass)} → {number(p.lastMass)} {unit}</dd></div>
      <div><dt>Change</dt><dd>{change(p.massChange)} {unit}</dd></div>
    </dl>}
  </>;
}

export function WeightComparison({ a, b, unit }) {
  return <div aria-label="Comparison">
    <div className="history-reference">B · {dayLabel(b)}</div>
    <table className="history-table">
      <thead><tr><th scope="col">Weight ({unit})</th><th>A</th><th>B</th><th>A − B</th></tr></thead>
      <tbody>{[['Average', 'average'], ['Lowest', 'low'], ['Highest', 'high'], ['Change', 'massChange'], ['Days weighed', 'measured']]
        .map(([label, key]) => {
          const format = key === 'measured' ? String : key === 'massChange' ? change : number;
          const diff = a[key] == null || b[key] == null ? null : a[key] - b[key];
          return <tr key={key}><th scope="row">{label}</th><td>{format(a[key])}</td><td>{format(b[key])}</td>
            <td>{key === 'measured' ? diff : change(diff)}</td></tr>;
        })}</tbody>
    </table>
  </div>;
}

export function WeightPeriods({ periods, chosen, inspect, unit, label }) {
  const groups = [];
  for (let i = periods.length - 1; i >= 0; i--) {
    const p = periods[i];
    const daily = p.span === 1;
    if (groups.at(-1)?.daily !== daily) groups.push({ daily, rows: [] });
    groups.at(-1).rows.push({ p, i });
  }
  return <table className="weight-periods" aria-label="Weight by period">
    {groups.map(({ daily, rows }) => <tbody key={rows[0].p.from}>
      <tr className="weight-head">
        <th scope="col">{daily ? 'Date' : 'Period'}</th>
        <th scope="col">{daily ? 'Weight' : 'Avg'} ({unit})</th>
        {daily ? <><th scope="col">Prior</th><th className="weight-extra" scope="col">Prior date</th></> : <>
          <th scope="col">Days weighed</th>
          <th className="weight-extra" scope="col">Low – high ({unit})</th>
        </>}
        <th scope="col">Change ({unit})</th>
      </tr>
      {rows.map(({ p, i }) => {
        const text = label(p);
        const delta = p.prior ? p.average - p.prior.measurement : p.massChange;
        const selected = chosen.from === p.from && chosen.to === p.to;
        return <tr key={p.from} data-selected={selected}>
          <th scope="row"><UnstyledButton aria-label={'Inspect ' + text} aria-pressed={selected}
            onClick={() => inspect(i)}>
            {text.includes('-') ? dayLabel(p) : text}
          </UnstyledButton></th>
          {p.measured ? <>
            <td>{number(p.average)}</td>
            {daily ? <><td>{number(p.prior?.measurement)}</td>
              <td className="weight-extra">{p.prior ? days.format(date(p.prior.date)) : '—'}</td></>
              : <>
                <td>{p.measured}<span> / {p.span}</span></td>
                <td className="weight-extra">{p.measured > 1 ? number(p.low) + ' – ' + number(p.high) : '—'}</td>
              </>}
            <td title={p.prior ? 'Since ' + p.prior.date : 'First to last reading'}>{change(delta)}</td>
          </> : <td colSpan={4} className="weight-empty">No weigh-ins</td>}
        </tr>;
      })}
    </tbody>)}
  </table>;
}
