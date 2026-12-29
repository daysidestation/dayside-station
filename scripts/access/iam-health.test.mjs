import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { health } from './iam-health.mjs';

// One row as the log store returns it: the event name is in _msg and data is flattened to strings.
const stored = (effect, reason) => ({ _msg: 'iam.outcome', _time: '2026-01-01T00:00:00Z', level: 'info',
  'data.mode': 'live', 'data.effect': effect, 'data.reason': reason, 'data.durationMs': '8' });
const run = input => spawnSync(process.execPath, [fileURLToPath(new URL('./iam-health.mjs', import.meta.url))], { input, encoding: 'utf8' });
const lines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';

it('counts log store rows as they come', () => {
  const result = health([stored('allow', 'granted')]);
  expect(result.counts.byEffect).toEqual({ allow: 1 });
  expect(result.latency['<=10']).toBe(1);
  expect(result.alerts).toEqual([]);
});

it('raises the alert for a failure read from the log store', () => {
  const result = run(lines([stored('allow', 'granted'), stored('unavailable', 'store_unreadable')]));
  expect(JSON.parse(result.stdout).alerts).toEqual(['unavailable']);
  expect(result.status).toBe(1);
});

it('never calls a window without a single outcome healthy', () => {
  for (const input of ['', lines([{ event: null, data: { effect: 'allow' } }])]) {
    const result = run(input);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/no iam\.outcome events/i);
  }
});

it('exits 0 only after reading outcomes without an alert', () => {
  expect(run(lines([stored('allow', 'granted')])).status).toBe(0);
});

// Warn rows. Minutes are counted from the start of an invented day.
const warn = (minute, event, data = {}, source = 'backend') => ({ _msg: 'iam.warning.' + event,
  _time: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(), 'context.source': source,
  ...Object.fromEntries(Object.entries(data).map(([name, value]) => ['data.' + name, String(value)])) });
const totals = (checked, wouldRefuse, unchecked = 0, failed = 0, catalogVersion = 'warn-sample-a') => ({ checked, wouldRefuse, unchecked, failed, catalogVersion });

it('counts what Warn would refuse, could not judge and failed on, apart from live outcomes', () => {
  const result = health([stored('allow', 'granted'), warn(0, 'started'), warn(10, 'summary', totals(100, 7, 3, 1))]);
  expect(result.warnings).toMatchObject({ checked: 100, wouldRefuse: 7, unchecked: 3, failed: 1, alerts: ['failed'] });
  expect(result.outcomes).toBe(1);
  expect(result.counts.byEffect).toEqual({ allow: 1 });
  expect(result.alerts).toEqual([]);
});

it('never adds the detail events to the totals', () => {
  const result = health([warn(0, 'started'), warn(1, 'would_refuse', { count: 1 }), warn(10, 'repeated', { count: 6 }),
    warn(10, 'unchecked', { count: 3 }), warn(10, 'summary', totals(100, 7, 3))]);
  expect(result.warnings).toMatchObject({ checked: 100, wouldRefuse: 7, unchecked: 3 });
});

it('leaves out a window whose start is not in the input, in any row order', () => {
  const result = health([warn(20, 'summary', totals(50, 2)), warn(10, 'summary', totals(900, 90))]);
  expect(result.warnings).toMatchObject({ checked: 50, wouldRefuse: 2, windows: { complete: 1, noStart: 1 } });
});

it('starts a new window at a restart, also with another catalog', () => {
  const result = health([warn(0, 'started'), warn(10, 'summary', totals(100, 7)), warn(40, 'started'),
    warn(50, 'summary', totals(30, 1, 0, 0, 'warn-sample-b'))]);
  expect(result.warnings).toMatchObject({ checked: 130, wouldRefuse: 8, windows: { complete: 2, gap: 0 } });
});

it('does not bridge a lost summary or read a missing number as zero', () => {
  const result = health([warn(0, 'started'), warn(30, 'summary', totals(100, 7)), warn(40, 'summary', { checked: 10 })]);
  expect(result.warnings).toMatchObject({ checked: 0, windows: { complete: 0, gap: 1, unreadable: 1 } });
});

it('takes warnings only from the server and repeats nothing about a caller', () => {
  const result = health([warn(0, 'started'), warn(5, 'summary', totals(9, 9), 'frontend'),
    warn(6, 'would_refuse', { member: 'sample-person', route: '/sample' }), warn(10, 'summary', totals(20, 1))]);
  expect(result.warnings.checked).toBe(20);
  expect(JSON.stringify(result)).not.toMatch(/sample/);
});

it('exits 1 when Warn could not judge, and says so when no window is complete', () => {
  const failing = run(lines([stored('allow', 'granted'), warn(0, 'started'), warn(1, 'unavailable', { error: 'sample' })]));
  expect(failing.status).toBe(1);
  expect(failing.stderr).toMatch(/no complete iam\.warning\.summary window/i);
});

it('keeps the alert for a failure in a window it cannot count', () => {
  const allowed = stored('allow', 'granted');
  const excluded = {
    noStart: [warn(10, 'summary', totals(10, 1, 0, 1))],
    gap: [warn(0, 'started'), warn(30, 'summary', totals(10, 1, 0, 1))],
    unreadable: [warn(0, 'started'), warn(10, 'summary', { ...totals(10, 1, 0, 1), checked: 'sample' })],
  };
  for (const [problem, rows] of Object.entries(excluded)) {
    const result = run(lines([allowed, ...rows]));
    expect(result.status, problem).toBe(1);
    expect(JSON.parse(result.stdout).warnings).toMatchObject({ checked: 0, failed: 0, alerts: ['failed'], windows: { complete: 0, [problem]: 1 } });
  }
  const untimed = health([{ ...warn(10, 'summary', totals(10, 1, 0, 1)), _time: 'sample' }]);
  expect(untimed.warnings).toMatchObject({ alerts: ['failed'], windows: { unreadable: 1 } });
});

it.each([
  ['a clean Warn window', 0, 0, []],
  ['a Warn failure', 1, 1, ['failed']],
])('counts a simulation outcome and exits correctly with %s', (_window, failed, status, alerts) => {
  const simulation = { ...stored('allow', 'granted'), 'data.mode': 'simulation' };
  const result = run(lines([simulation, warn(0, 'started'), warn(10, 'summary', totals(10, 0, 0, failed))]));
  expect(result.status).toBe(status);
  expect(JSON.parse(result.stdout)).toMatchObject({
    outcomes: 1,
    counts: { byMode: { simulation: 1 } },
    warnings: { windows: { complete: 1 }, alerts },
  });
});

it('exits 2 for Warn failures without an iam.outcome event, and still names them', () => {
  const result = run(lines([warn(0, 'started'), warn(10, 'summary', totals(10, 1, 0, 1))]));
  expect(result.status).toBe(2);
  expect(JSON.parse(result.stdout).warnings.alerts).toEqual(['failed']);
});

it('counts an event that is in the input twice once', () => {
  const summary = warn(10, 'summary', totals(100, 7, 0, 2));
  expect(health([warn(0, 'started'), summary, { ...summary }]).warnings).toMatchObject({ checked: 100, failed: 2, windows: { complete: 1 } });
});

it('takes the last summary before a stop at the same moment, and none across the stop', () => {
  const result = health([warn(4, 'stopped'), warn(4, 'summary', totals(40, 2)), warn(0, 'started'), warn(10, 'summary', totals(900, 90))]);
  expect(result.warnings).toMatchObject({ checked: 40, wouldRefuse: 2, windows: { complete: 1, noStart: 1 } });
});

it('does not call a window complete when its catalog changed without a restart', () => {
  const result = health([warn(0, 'started', { catalogVersion: 'warn-sample-a' }), warn(10, 'summary', totals(100, 7)),
    warn(20, 'summary', totals(30, 1, 0, 0, 'warn-sample-b')), warn(30, 'summary', totals(5, 0, 0, 0, 'warn-sample-b'))]);
  expect(result.warnings).toMatchObject({ checked: 105, windows: { complete: 2, catalogChanged: 1 } });
});

it.each([['a list', [1]], ['a negative number', -1], ['a fraction', 1.5], ['400 digits', '9'.repeat(400)], ['nothing', null], ['more than was checked', 11]])(
  'does not count a window with %s as a total', (_name, wouldRefuse) => {
    const nested = (minute, event, data) => ({ ts: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(), event: 'iam.warning.' + event, data, context: { source: 'backend' } });
    const result = health([nested(0, 'started', {}), nested(10, 'summary', { ...totals(10, 0), wouldRefuse }), nested(20, 'summary', totals(20, 1))]);
    expect(result.warnings).toMatchObject({ checked: 20, wouldRefuse: 1, windows: { complete: 1, unreadable: 1 } });
    if (typeof wouldRefuse === 'object') return;
    const flat = health([warn(0, 'started'), warn(10, 'summary', { ...totals(10, 0), wouldRefuse }), warn(20, 'summary', totals(20, 1))]);
    expect(flat.warnings).toMatchObject({ checked: 20, wouldRefuse: 1, windows: { complete: 1, unreadable: 1 } });
  });

it('stops adding before a total is no longer exact', () => {
  const result = health([warn(0, 'started'), warn(10, 'summary', totals(Number.MAX_SAFE_INTEGER, 0)), warn(20, 'summary', totals(1, 0))]);
  expect(result.warnings).toMatchObject({ checked: Number.MAX_SAFE_INTEGER, windows: { complete: 1, unreadable: 1 } });
});

it.each([['a word', 'sample'], ['a list', ['2026-01-01T00:15:00Z']], ['a number', 5], ['a number as text', '5'], ['no zone', '2026-01-01T00:15:00']])(
  'orders the other rows correctly around a time that is %s', (_name, _time) => {
    const result = health([warn(20, 'summary', totals(20, 2)), { ...warn(15, 'summary', totals(500, 50, 0, 1)), _time },
      warn(0, 'started'), warn(10, 'summary', totals(10, 1))]);
    expect(result.warnings).toMatchObject({ checked: 30, wouldRefuse: 3, failed: 0, alerts: ['failed'], windows: { complete: 2, noStart: 0, unreadable: 1 } });
  });
