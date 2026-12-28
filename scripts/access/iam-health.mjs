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

export function health(events) {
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
  return { outcomes, counts, latency, alerts: ['unmapped', 'drift', 'unavailable', 'audit_failed'].filter(key => counts[key] > 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const events = [];
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (line.trim()) events.push(JSON.parse(line));
  }
  const result = health(events);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.outcomes) process.stderr.write('No iam.outcome events in the input: this says nothing about health. Check the query and the window.\n');
  process.exitCode = !result.outcomes ? 2 : result.alerts.length ? 1 : 0;
}
