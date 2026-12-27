import { UnstyledButton } from '@mantine/core';
import { useMemo, useRef, useState } from 'react';
import { addCalendarDays as shift, startOfCalendarWeek } from '../../../../../frontend/src/lib/calendarDay.js';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';
import { massLabel } from '../../portable/contracts/health/mass.mjs';
import { balanceStatus, dailyBalance } from '../dailyBalance.js';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { buildPeriods, summarizePeriod } from './periods.js';
import { HistoryPlot } from './HistoryPlot.jsx';
import { PeriodInspector, Values } from './PeriodInspector.jsx';
import { WeightPeriods, weightPeriod } from './WeightPeriods.jsx';
import './history.scss';

const bounds = p => p.from === p.to ? p.from : `${p.from} – ${p.to}`;
const same = (p, q) => p.from === q?.from && p.to === q?.to;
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

function CustomRanges({ a, b, today, earliest, apply }) {
  const [error, setError] = useState(false);
  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const range = id => ({ from: data.get(id + ' from'), to: data.get(id + ' to') });
    const ranges = [range('A'), range('B')];
    const invalid = ranges.findIndex(r => !isISODate(r.from) || !isISODate(r.to) || r.from > r.to || r.to > today);
    if (invalid !== -1) {
      setError(invalid === 0 ? 'A' : 'B');
      return;
    }
    setError(false);
    apply(...ranges);
  }
  return <form onSubmit={submit}>
    {Object.entries({ A: a, B: b }).map(([id, p]) => <div key={id} className="history-actions">
      {['from', 'to'].map(key => <label key={key}>{id} {key}
        <input type="date" required min={earliest} max={today} name={id + ' ' + key} defaultValue={p[key]} />
      </label>)}
    </div>)}
    {error && <p role="alert">Check range {error}. Choose a start on or before the end, with both dates through today.</p>}
    <UnstyledButton type="submit">Compare ranges</UnstyledButton>
  </form>;
}

export function HistoryExplorer({ weightOnly, days, weights, today, state, dispatch, onOpenDay, children }) {
  const unit = massLabel(useHealthDisplayPreferences().massUnit);
  const layout = useRef(null);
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
      if (weightOnly) return weightPeriod(range, weights);
      const summary = summarizePeriod(range, days, weights, today);
      const day = byDate.get(range.from);
      const status = summary.span === 1
        ? balanceStatus(day, dailyBalance(day, today)) ?? (summary.mean === 0 ? 'Even' : summary.mean > 0 ? 'Surplus' : 'Deficit')
        : null;
      return { ...range, ...summary, status };
    };
  }, [days, weights, today, weightOnly]);
  const ranges = useMemo(() => visiblePeriods(root, focus), [root, focus]);
  const columns = useMemo(() => includePin(ranges, pinned), [ranges, pinned]);
  const periods = useMemo(() => columns.map(summarize), [columns, summarize]);
  if (!periods.length) return <p>{weightOnly ? 'No weigh-ins recorded yet.' : 'No dated history yet.'}</p>;

  const pin = range => dispatch({ type: 'pin', range });
  const compareTo = range => dispatch({ type: 'compare', range });
  const chosen = periods.find(p => same(p, pinned)) ?? periods.at(-1);
  const current = periods[hover] ?? chosen;
  const index = periods.indexOf(current);
  const reference = compare && summarize(compare);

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
    {weightOnly && <h2 className="weight-history-title">Weight history <span>{root[0].from.slice(0, 4)} – {today.slice(0, 4)}</span></h2>}
    <div className="history-layout" ref={layout}>
      <div>
        {!weightOnly && <div className="history-context" aria-label="Archive overview">
          {root.map(p => <span key={p.from} data-active={p.from <= context.to && p.to >= context.from} />)}
        </div>}
        <HistoryPlot weightUnit={weightOnly && unit} periods={periods} selected={index} onInspect={inspect}
          onActivate={i => activate(periods[i])} onEscape={wider} />
        <div className="history-scale">
          <UnstyledButton disabled={!focus} onClick={wider}>Wider</UnstyledButton>
          <UnstyledButton onClick={() => dispatch({ type: 'reset' })}>Reset</UnstyledButton>
        </div>
      </div>
      <PeriodInspector weightOnly={weightOnly} current={current} reference={reference} unit={unit}
        previous={current.from > root[0]?.from ? () => inspect(index - 1) : null}
        next={current.to < today ? () => inspect(index + 1) : null}
        activate={() => activate(current)} compareTo={compareTo}
        earlier={{ from: shift(current.from, -current.span), to: shift(current.from, -1) }}
        yearAgo={{ from: lastYear(current.from), to: lastYear(current.to) }}>
        <CustomRanges earliest={weightOnly ? weights[0]?.date : undefined} key={bounds(chosen) + (compare ? bounds(compare) : '')} a={chosen} b={compare ?? chosen}
          today={today} apply={applyRanges} />
      </PeriodInspector>
    </div>
    {children?.(chosen)}
    <details>
      <summary>Browse periods</summary>
      {weightOnly ? <WeightPeriods periods={periods} chosen={chosen} unit={unit} label={label}
        inspect={i => {
          inspect(i);
          const target = layout.current.querySelector('.history-inspector');
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'nearest' });
        }} /> : <ol>{periods.map((p, i) => <li key={p.from}>
        <UnstyledButton aria-pressed={same(p, chosen)} onClick={() => inspect(i)}>Inspect {label(p)}</UnstyledButton>
        <Values period={p} unit={unit} />
      </li>)}</ol>}
    </details>
  </section>;
}
