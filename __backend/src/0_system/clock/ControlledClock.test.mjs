import { afterEach, expect, it } from 'vitest';
import { ControlledClock } from './ControlledClock.mjs';

const clocks = [];
const at = (time, options) => {
  const clock = new ControlledClock(options);
  clocks.push(clock);
  clock.freeze(time);
  return clock;
};
afterEach(() => { for (const clock of clocks.splice(0)) clock.close(); });

it('runs everything that falls due while it advances, in order and at its own moment', async () => {
  const clock = at('2027-03-01T22:00:00Z');
  const ran = [];
  const note = name => now => { ran.push([name, now.toISOString()]); };
  clock.after(2 * 3600_000 + 5 * 60_000, note('after midnight'));
  clock.after(20 * 60_000, note('expiry'));
  let next = Date.parse('2027-03-02T00:00:00Z');
  clock.source({ name: 'daily', next: () => next, run: now => { note('daily')(now); next += 86_400_000; } });
  const report = await clock.advance('2 days');
  expect(ran).toEqual([
    ['expiry', '2027-03-01T22:20:00.000Z'],
    ['daily', '2027-03-02T00:00:00.000Z'],
    ['after midnight', '2027-03-02T00:05:00.000Z'],
    ['daily', '2027-03-03T00:00:00.000Z'],
  ]);
  expect(report.fired.map(row => row.name)).toEqual(['timer', 'daily', 'timer', 'daily']);
  expect(clock.now().toISOString()).toBe('2027-03-03T22:00:00.000Z');
});

it('does not move elapsed time', async () => {
  let elapsed = 5;
  const clock = at('2027-03-01T22:00:00Z', { monotonic: () => elapsed });
  await clock.advance('3 weeks');
  clock.set('2030-01-01T00:00:00Z');
  expect(clock.elapsed()).toBe(5);
  elapsed = 9;
  expect(clock.elapsed()).toBe(9);
});

it('changes the time with set() without running what was skipped', async () => {
  const clock = at('2027-03-01T22:00:00Z');
  let ran = 0;
  clock.after(60_000, () => { ran++; });
  clock.set('2028-01-01T00:00:00Z');
  expect(ran).toBe(0);
  await clock.advance(59_999);
  expect(ran).toBe(0);
  await clock.advance(1);
  expect(ran).toBe(1);
});

it('keeps two clocks apart', async () => {
  const one = at('2027-03-01T00:00:00Z'), two = at('2031-07-09T00:00:00Z');
  let ran = 0;
  two.after(1000, () => { ran++; });
  await one.advance('1 day');
  expect(one.now().toISOString()).toBe('2027-03-02T00:00:00.000Z');
  expect(two.now().toISOString()).toBe('2031-07-09T00:00:00.000Z');
  expect(ran).toBe(0);
});

it('carries on past a task that fails, and reports it', async () => {
  const clock = at('2027-03-01T00:00:00Z');
  let ran = 0;
  clock.after(1, () => { throw new Error('broken'); });
  clock.after(2, () => { ran++; });
  expect((await clock.advance(5)).errors).toEqual(['timer: broken']);
  expect(ran).toBe(1);
});
