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
