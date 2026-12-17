// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { cooldownUntil, localDayKey, nextLocalMidnight, isHold, HOLD_FROM_COUNT } from './kioskCooldown.mjs';

const LA = 'America/Los_Angeles';
test('first lockout is 10 minutes', () => {
  const now = Date.parse('2026-12-17T17:30:00Z');
  assert.deepEqual(cooldownUntil({ now, lockoutsToday: 0, timezone: LA }), { lockedUntil: now + 600000, hold: false });
});
test('second is 30 minutes', () => {
  const now = Date.parse('2026-12-17T17:30:00Z');
  assert.deepEqual(cooldownUntil({ now, lockoutsToday: 1, timezone: LA }), { lockedUntil: now + 1800000, hold: false });
});
test('third holds to local midnight', () => {
  const now = Date.parse('2026-12-17T17:30:00Z');
  for (const n of [2, 5]) {
    assert.deepEqual(cooldownUntil({ now, lockoutsToday: n, timezone: LA }), { lockedUntil: Date.parse('2026-12-18T08:00:00Z'), hold: true });
  }
});
test('localDayKey', () => {
  assert.equal(localDayKey(Date.parse('2026-12-18T07:59:00Z'), LA), '2026-12-17');
  assert.equal(localDayKey(Date.parse('2026-12-18T08:00:00Z'), LA), '2026-12-18');
});
test('nextLocalMidnight is DST-correct', () => {
  // Spring forward 2026-03-08 (23h day): midnight Mar 9 is 07:00Z (PDT).
  assert.equal(nextLocalMidnight(Date.parse('2026-03-08T12:00:00Z'), LA), Date.parse('2026-03-09T07:00:00Z'));
  // Day before: midnight Mar 8 is 08:00Z (PST).
  assert.equal(nextLocalMidnight(Date.parse('2026-03-07T20:00:00Z'), LA), Date.parse('2026-03-08T08:00:00Z'));
  // Fall back 2026-11-01 (25h day): midnight Nov 2 is 08:00Z (PST).
  assert.equal(nextLocalMidnight(Date.parse('2026-11-01T12:00:00Z'), LA), Date.parse('2026-11-02T08:00:00Z'));
});
test('isHold uses the same threshold as cooldownUntil', () => {
  assert.equal(isHold(2), false);
  assert.equal(isHold(3), true);
  assert.equal(HOLD_FROM_COUNT, 3);
});
