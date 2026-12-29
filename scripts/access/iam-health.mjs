import { accessEffects } from '../../shared/contracts/access.mjs';
import { telemetryModes, telemetryReasons } from '../../__backend/src/3_applications/auth/AccessTelemetry.mjs';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

// The logger nests its fields under data. The log store flattens them to
// strings and keeps the event name in _msg.
function fields(row) {
  const name = row?.event ?? row?._msg;
  if (row?.data && typeof row.data === 'object') return { name, data: row.data };
  const duration = row?.['data.durationMs'];
  return { name, data: { mode: row?.['data.mode'], effect: row?.['data.effect'], reason: row?.['data.reason'],
    durationMs: duration === undefined || duration === '' ? undefined : Number(duration) } };
}

const windowTotals = ['checked', 'wouldRefuse', 'unchecked', 'failed'];
// A summary is written every ten minutes. A longer silence means one was lost.
const longestWindowMs = 15 * 60_000;
// At one and the same moment a last summary comes before the stop, and a stop before the next start.
const windowEvents = ['iam.warning.unavailable', 'iam.warning.summary', 'iam.warning.stopped', 'iam.warning.started'];

/** A count as the logger (number) or the log store (string) gives it. Anything else is null, never zero. */
function countOf(value) {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

/** The moment of a written ISO time with its zone, or null. Date.parse alone also takes numbers and lists. */
function momentOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
}

/** Every distinct Warn event of the server, in the order of the input. */
function warningRows(events) {
  const seen = new Set();
  const rows = [];
  for (const row of events) {
    const name = row?.event ?? row?._msg;
    if (!windowEvents.includes(name) || (row['context.source'] ?? row.context?.source) !== 'backend') continue;
    const read = field => row.data?.[field] ?? row['data.' + field];
    const time = row._time ?? row.ts;
    const at = momentOf(time);
    const catalog = typeof read('catalogVersion') === 'string' ? read('catalogVersion') : null;
    const counts = Object.fromEntries(windowTotals.map(field => [field, countOf(read(field))]));
    // The same event twice, as a repeated export gives it, counts once.
    const key = JSON.stringify([name, at ?? { time }, catalog, counts]);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, at, catalog, counts });
  }
  return rows;
}

/** Why a summary's window cannot be added to the totals, or null when it can. */
function windowProblem({ at, catalog, counts }, start, totals) {
  const { checked, wouldRefuse, unchecked, failed } = counts;
  if (Object.values(counts).includes(null) || wouldRefuse + unchecked + failed > checked
    || !Number.isSafeInteger(totals.checked + checked)) return 'unreadable';
  if (!start) return 'noStart';
  if (at - start.at > longestWindowMs) return 'gap';
  return start.catalog && catalog && start.catalog !== catalog ? 'catalogChanged' : null;
}

/**
 * What Warn would have refused, from the summary events alone. The detail
 * events repeat the same requests, so they are never added up. A summary
 * counts only when the event before it shows where its window began. A failure
 * it names raises the alert even when its window does not count.
 */
function warningHealth(events) {
  const totals = Object.fromEntries(windowTotals.map(name => [name, 0]));
  const windows = { complete: 0, noStart: 0, gap: 0, catalogChanged: 0, unreadable: 0 };
  const alerts = new Set();
  let start = null;
  const rows = warningRows(events);
  for (const row of rows) {
    if (row.name === 'iam.warning.unavailable') alerts.add('unavailable');
    if (row.counts.failed > 0) alerts.add('failed');
    if (row.at === null && row.name === 'iam.warning.summary') windows.unreadable++;
  }
  const timed = rows.filter(({ at }) => at !== null)
    .sort((a, b) => a.at - b.at || windowEvents.indexOf(a.name) - windowEvents.indexOf(b.name));
  for (const row of timed) {
    if (row.name === 'iam.warning.started') start = row;
    if (row.name === 'iam.warning.stopped') start = null;
    if (row.name !== 'iam.warning.summary') continue;
    const problem = windowProblem(row, start, totals);
    start = row;
    windows[problem ?? 'complete']++;
    if (!problem) for (const field of windowTotals) totals[field] += row.counts[field];
  }
  return { ...totals, windows, alerts: [...alerts].sort() };
}

export function health(input) {
  const events = [...input];
  const counts = { unmapped: 0, drift: 0, stale: 0, unavailable: 0, audit_failed: 0, byMode: {}, byEffect: {}, byReason: {} };
  const latency = Object.fromEntries(['<=10', '<=50', '<=100', '<=500', '<=1000', '>1000'].map(key => [key, 0]));
  const increment = (group, key) => { group[key] = (group[key] ?? 0) + 1; };
  let outcomes = 0;
  for (const event of events) {
    const { name, data } = fields(event);
    if (name !== 'iam.outcome') continue;
    outcomes++;
    const { mode, effect, reason, durationMs } = data;
    increment(counts.byMode, telemetryModes.includes(mode) ? mode : 'other');
    increment(counts.byEffect, accessEffects.includes(effect) ? effect : 'other');
    increment(counts.byReason, telemetryReasons.includes(reason) ? reason : 'other');
    if (['unknown_action', 'unknown_operation', 'unregistered_projection'].includes(reason)) counts.unmapped++;
    if (['drift', 'unbound_resource'].includes(reason)) counts.drift++;
    if (reason === 'stale_revision') counts.stale++;
    if (effect === 'unavailable' || ['store_unreadable', 'policy_adapter_unavailable', 'household_runtime_unavailable'].includes(reason)) counts.unavailable++;
    if (reason === 'audit_failed') counts.audit_failed++;
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      const bucket = [10, 50, 100, 500, 1000].find(limit => durationMs <= limit);
      latency[bucket === undefined ? '>1000' : '<=' + bucket]++;
    }
  }
  return { outcomes, counts, latency, warnings: warningHealth(events), alerts: ['unmapped', 'drift', 'unavailable', 'audit_failed'].filter(key => counts[key] > 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const events = [];
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (line.trim()) events.push(JSON.parse(line));
  }
  const result = health(events);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.outcomes) process.stderr.write('No iam.outcome events in the input: this says nothing about health. Check the query and the window.\n');
  if (!result.warnings.windows.complete) process.stderr.write('No complete iam.warning.summary window in the input: this says nothing about Warn.\n');
  process.exitCode = !result.outcomes ? 2 : result.alerts.length || result.warnings.alerts.length ? 1 : 0;
}
