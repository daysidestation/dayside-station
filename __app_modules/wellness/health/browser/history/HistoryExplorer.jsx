import { UnstyledButton } from '@mantine/core';
import { useMemo, useState } from 'react';
import { addCalendarDays as shift, startOfCalendarWeek } from '../../../../../frontend/src/lib/calendarDay.js';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';
import { massLabel } from '../../portable/contracts/health/mass.mjs';
import { balanceStatus, dailyBalance } from '../dailyBalance.js';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { buildPeriods, comparePeriods, summarizePeriod } from './periods.js';
import { HistoryPlot } from './HistoryPlot.jsx';
import './history.scss';

const bounds = p => p.from === p.to ? p.from : `${p.from} – ${p.to}`;
const same = (p, q) => p.from === q?.from && p.to === q?.to;
const signed = (v, precision = 0) => v == null ? '—' :
  (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v).toFixed(precision);

function label(p) {
  if (p.unit === 'year' && p.from.endsWith('-01-01') && p.to.endsWith('-12-31')) return p.from.slice(0, 4);
  if (p.unit === 'month' && p.from.endsWith('-01') && shift(p.to, 1).endsWith('-01')) {
    return new Date(p.from + 'T12:00:00').toLocaleDateString('en', { month: 'long', year: 'numeric' });
  }
  return bounds(p);
}

function lastYear(iso) {
  const prior = (Number(iso.slice(0, 4)) - 1) + iso.slice(4);
  return isISODate(prior) ? prior : prior.slice(0, 8) + '28';
}

// A clipped month can fit into a single week. Skip any level that would
// repeat the current range, since the reducer stores only the date bounds.
function refine(range, unit) {
  const periods = [];
  let to = range.to;
  while (to >= range.from) {
    let from = to;
    if (unit === 'month') from = to.slice(0, 8) + '01';
    if (unit === 'week') from = startOfCalendarWeek(to, 1);
    if (from < range.from) from = range.from;
    periods.unshift({ from, to, unit });
    to = shift(from, -1);
  }
  if (periods.length === 1 && range.from !== range.to) {
    return refine(range, unit === 'month' ? 'week' : 'day');
  }
  return periods;
}

function visiblePeriods(root, focus) {
  if (!focus) return root;
  const parent = root.find(p => same(p, focus));
  if (parent && ['year', 'half'].includes(parent.unit)) return refine(focus, 'month');
  const span = (Date.parse(focus.to) - Date.parse(focus.from)) / 86400000 + 1;
  if (!parent && span > 31) return refine(focus, 'month');
  return refine(focus, parent?.unit === 'month' || span > 7 ? 'week' : 'day');
}

// Split the boundary columns around an arbitrary custom selection. Keep
// every other date once and give the selected range its own activation target.
function includePin(ranges, pinned) {
  if (!pinned || ranges.some(p => same(p, pinned))) return ranges;
  const left = [];
  const right = [];
  for (const p of ranges) {
    if (p.to < pinned.from) left.push(p);
    else if (p.from > pinned.to) right.push(p);
    else {
      if (p.from < pinned.from) left.push({ ...p, to: shift(pinned.from, -1) });
      if (p.to > pinned.to) right.push({ ...p, from: shift(pinned.to, 1) });
    }
  }
  return [...left, { ...pinned, unit: pinned.from === pinned.to ? 'day' : 'custom' }, ...right];
}

const levels = ['year', 'half', 'month', 'week', 'day'];

// Rebuild the path to the neighboring date, stopping at the same resolution
// or a finer adaptive band. This keeps Wider aligned with the new parent.
function pathTo(root, date, unit) {
  const path = [];
  let periods = root;
  let target = periods.find(p => p.from <= date && date <= p.to);
  while (target && target.from !== target.to && levels.indexOf(target.unit) < levels.indexOf(unit)) {
    path.push(target);
    periods = visiblePeriods(root, target);
    target = periods.find(p => p.from <= date && date <= p.to);
  }
  return { path, target };
}

function Values({ period: p, unit }) {
  const t = p.tones;
  return <>
    <strong>{bounds(p)}</strong>
    <div>{p.count}/{p.span} usable days · {p.measured} weighed</div>
    <div>Balance <b>{signed(p.mean)} kcal/day</b> · {signed(p.total)} kcal total</div>
    <div>Food {p.foodMean ?? '—'} kcal/day · Exercise {p.exerciseMean ?? '—'} kcal/day</div>
    <div>{p.measured ? `Last weigh-in ${p.lastMass.toFixed(1)} ${unit}` : 'No weigh-ins'}
      {' · '}Trend {p.trend?.toFixed(1) ?? '—'} {unit}</div>
    <div>Weight change {signed(p.massChange, 1)} {unit}</div>
    <small>{p.status ?? `${t.green} within goal · ${t.yellow} over goal in deficit · ${t.red} surplus · ${t.blue} incomplete or confirmed low/fast · ${t.neutral} even or unavailable`}</small>
  </>;
}

function CustomRanges({ a, b, today, apply }) {
  const [error, setError] = useState(false);
  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const range = id => ({ from: data.get(id + ' from'), to: data.get(id + ' to') });
    const ranges = [range('A'), range('B')];
    if (ranges.some(r => !isISODate(r.from) || !isISODate(r.to) || r.from > r.to || r.to > today)) {
      setError(true);
      return;
    }
    setError(false);
    apply(...ranges);
  }
  return <form onSubmit={submit}>
    {Object.entries({ A: a, B: b }).map(([id, p]) => <div key={id} className="history-actions">
      {['from', 'to'].map(key => <label key={key}>{id} {key}
        <input type="date" required max={today} name={id + ' ' + key} defaultValue={p[key]} />
      </label>)}
    </div>)}
    {error && <p role="alert">Choose ordered dates through today.</p>}
    <UnstyledButton type="submit">Compare ranges</UnstyledButton>
  </form>;
}

export function HistoryExplorer({ days, weights, today, state, dispatch, onOpenDay, children }) {
  const unit = massLabel(useHealthDisplayPreferences().massUnit);
  const [hover, setHover] = useState(null);
  const { focus, pinned, compare } = state;
  const root = useMemo(() => {
    const first = [days.find(d => isISODate(d.date)), weights.find(w => Number.isFinite(w.measurement))]
      .map(row => row?.date).filter(Boolean).sort()[0];
    return buildPeriods(first, today);
  }, [days, weights, today]);
  const summarize = useMemo(() => {
    const byDate = new Map(days.map(d => [d.date, d]));
    return range => {
      const summary = summarizePeriod(range, days, weights, today);
      const day = byDate.get(range.from);
      const status = summary.span === 1
        ? balanceStatus(day, dailyBalance(day, today)) ?? (summary.mean === 0 ? 'Even' : summary.mean > 0 ? 'Surplus' : 'Deficit')
        : null;
      return { ...range, ...summary, status };
    };
  }, [days, weights, today]);
  const ranges = useMemo(() => visiblePeriods(root, focus), [root, focus]);
  const columns = useMemo(() => includePin(ranges, pinned), [ranges, pinned]);
  const periods = useMemo(() => columns.map(summarize), [columns, summarize]);
  if (!periods.length) return <p>No dated history yet.</p>;

  const pin = range => dispatch({ type: 'pin', range });
  const compareTo = range => dispatch({ type: 'compare', range });
  const chosen = periods.find(p => same(p, pinned)) ?? periods.at(-1);
  const current = periods[hover] ?? chosen;
  const index = periods.indexOf(current);
  const reference = compare && summarize(compare);
  const delta = reference && comparePeriods(current, reference);
  function clearFocus() {
    for (let i = 0; i < state.stack.length; i++) dispatch({ type: 'wider' });
  }
  function inspect(i, preview = false) {
    setHover(preview ? i : null);
    if (preview) return;
    if (periods[i]) return pin(periods[i]);
    const date = i < 0 ? shift(current.from, -1) : shift(current.to, 1);
    const { path, target } = pathTo(root, date, current.unit);
    if (!target) return;
    clearFocus();
    for (const range of path) dispatch({ type: 'focus', range });
    pin(target);
  }
  function applyRanges(a, b) {
    if (focus && (a.from < focus.from || a.to > focus.to)) clearFocus();
    pin(a);
    compareTo(b);
  }
  function activate(p) {
    setHover(null);
    if (p.span === 1) {
      pin(p);
      onOpenDay(p.from);
    } else if (same(p, focus)) {
      pin(null);
    } else {
      dispatch({ type: 'focus', range: p });
    }
  }
  function wider() {
    setHover(null);
    dispatch({ type: 'wider' });
    pin(focus);
  }
  const context = focus ?? chosen;
  return <section className="history-explorer" aria-label="Health history">
    <div className="history-layout">
      <div>
        <div className="history-context" aria-label="Archive overview">
          {root.map(p => <span key={p.from} data-active={p.from <= context.to && p.to >= context.from} />)}
        </div>
        <HistoryPlot periods={periods} selected={index} onInspect={inspect}
          onActivate={i => activate(periods[i])} onEscape={wider} />
      </div>
      <div>
        <div className="history-values" aria-label="Selected period" aria-live="polite">
          <Values period={current} unit={unit} />
          <small>Estimates use current goals.</small>
        </div>
        <div className="history-actions">
          <UnstyledButton disabled={current.from <= root[0]?.from} onClick={() => inspect(index - 1)}>Previous</UnstyledButton>
          <UnstyledButton disabled={current.to >= today} onClick={() => inspect(index + 1)}>Next</UnstyledButton>
          <UnstyledButton onClick={() => activate(chosen)}>{chosen.span === 1 ? 'Open day' : 'Zoom in'}</UnstyledButton>
          <UnstyledButton disabled={!focus} onClick={wider}>Wider</UnstyledButton>
          <UnstyledButton onClick={() => dispatch({ type: 'reset' })}>Reset</UnstyledButton>
        </div>
        <div className="history-actions">
          <UnstyledButton onClick={() => compareTo({ from: shift(chosen.from, -chosen.span), to: shift(chosen.from, -1) })}>Compare previous</UnstyledButton>
          <UnstyledButton onClick={() => compareTo({ from: lastYear(chosen.from), to: lastYear(chosen.to) })}>Last year</UnstyledButton>
        </div>
        {reference && <div className="history-values" aria-label="Comparison">
          <Values period={reference} unit={unit} />
          {delta ? <div>Selected minus comparison · Balance {signed(delta.mean)} kcal/day · Food {signed(delta.foodMean)} kcal/day
            {' · '}Exercise {signed(delta.exerciseMean)} kcal/day · Weight change {signed(delta.massChange, 1)} {unit}</div>
            : <div>No comparable values</div>}
          <UnstyledButton onClick={() => compareTo(null)}>Clear comparison</UnstyledButton>
        </div>}
        <details>
          <summary>Custom comparison</summary>
          <CustomRanges key={bounds(chosen) + (compare ? bounds(compare) : '')} a={chosen} b={compare ?? chosen}
            today={today} apply={applyRanges} />
        </details>
      </div>
    </div>
    {children?.(chosen)}
    <details>
      <summary>Browse periods</summary>
      <ol>{periods.map((p, i) => <li key={p.from}>
        <UnstyledButton aria-pressed={same(p, chosen)} onClick={() => inspect(i)}>Inspect {label(p)}</UnstyledButton>
        <Values period={p} unit={unit} />
      </li>)}</ol>
    </details>
  </section>;
}
