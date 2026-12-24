import { describe, expect, it } from 'vitest';
import { advanceLock, judgeLock, lockPush, lockPushSent } from './kioskLock.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
const now = Date.parse('2026-12-24T12:00:00Z');
// What three kiosks answered on 2026-12-24.
const owner = { ok: true, locked: true, enabled: true, required: true, mode: 'owner', watcher: 'running',
  kioskInForeground: true, deviceOwner: true, lockTaskActive: true, ownerHold: null };
const held = { ...owner, mode: 'app', lockTaskActive: false, ownerHold: 'crash loop: 5 starts in a row without 120 s up' };
const app = { ...owner, mode: 'app', deviceOwner: false, lockTaskActive: false };
const judge = (answer, expected = 'owner') => judgeLock({ answer, expected, now });

describe('judgeLock', () => {
  it('judges the three real answers', () => {
    expect(judge(owner)).toEqual({ state: 'locked' });
    expect(judge(app, 'app')).toEqual({ state: 'locked' });
    expect(judge(held)).toEqual({ state: 'not-locked', reason: 'released', fix: 'resume',
      text: 'Its app restarted 5 times in a row and released the lock.' });
  });

  it.each([
    ['refused', 'cannot-watch'], ['missing', 'cannot-watch'], ['not-set-up', 'cannot-watch'], ['silent', 'unknown'],
  ])('no answer because %s is %s', (failure, state) => {
    expect(judgeLock({ failure, expected: 'owner', now })).toMatchObject({ state, reason: failure });
  });
  it('an unreadable answer is unknown, and a mistyped level is said out loud', () => {
    expect(judge(null)).toMatchObject({ state: 'unknown', reason: 'unreadable' });
    expect(judge({ ok: true })).toMatchObject({ state: 'unknown' });
    expect(judge(owner, 'ownr')).toMatchObject({ state: 'cannot-watch', reason: 'bad-level' });
  });

  it.each([
    [{ locked: false, relockAtMs: now + MIN }, 'unlocked-on-purpose', 'timed'],
    [{ locked: false, relockAtMs: now - MIN }, 'not-locked', 'relock-late'],
    [{ locked: false, enabled: false }, 'not-locked', 'switched-off'],
    [{ locked: false, required: false }, 'not-locked', 'not-required'],
    [{ locked: false }, 'not-locked', 'unlocked'],
    [{ watcher: 'stopped', ownerHold: 'x' }, 'not-locked', 'watcher'],
    [{ ownerHold: 'released by request', deviceOwner: false }, 'not-locked', 'released'],
    [{ deviceOwner: false, mode: 'app' }, 'not-locked', 'not-owner'],
    [{ modeError: 'policy failed' }, 'not-locked', 'mode'],
    [{ mode: 'app', ownerRefused: ['a'] }, 'not-locked', 'mode'],
    [{ ownerRefused: ['a'], ownerError: 'b' }, 'not-locked', 'old-app'],
    [{ ownerRefused: [] }, 'locked', undefined],
    [{ ownerError: 'b' }, 'not-locked', 'owner-error'],
    [{ lockTaskActive: false }, 'not-locked', 'task'],
    [{ lockTaskActive: false, kioskInForeground: false }, 'locked', undefined],
    [{ exitGesture: 'none' }, 'locked', undefined],
  ])('owner level: %j is %s (%s)', (change, state, reason) => {
    const got = judge({ ...owner, ...change });
    expect([got.state, got.reason]).toEqual([state, reason]);
  });

  it('app level ignores what only the full lock has', () => {
    expect(judge({ ...app, ownerHold: 'x', ownerRefused: ['a'], ownerError: 'b', modeError: 'c' }, 'app')).toEqual({ state: 'locked' });
    expect(judge({ ...app, watcher: 'stopped' }, 'app')).toMatchObject({ reason: 'watcher' });
  });
});

/** Runs answers through, five minutes apart unless told; every due push is received. */
function run(steps, { received = () => true, record = null, at = now } = {}) {
  const pushes = [];
  for (const step of steps) {
    const { every = 5 * MIN, times = 1, ...read } = step;
    for (let i = 0; i < times; i += 1) {
      const next = advanceLock(record, judgeLock({ expected: 'owner', ...read, now: at }), at);
      record = next.record;
      if (next.due) {
        pushes.push(next.due);
        if (received(pushes.length)) record = lockPushSent(record, next.due, at);
      }
      at += every;
    }
  }
  return { pushes, record, at };
}
const good = { answer: owner }, bad = { answer: held }, silent = { failure: 'silent' };
const open = { answer: { ...owner, locked: false, relockAtMs: now + 1000 * HOUR } };

describe('advanceLock', () => {
  it('tells once after three in a row, and once more when it is locked again', () => {
    expect(run([{ ...bad, times: 2 }]).pushes).toEqual([]);
    expect(run([{ ...bad, times: 20 }]).pushes).toEqual(['alert']);
    expect(run([{ ...bad, times: 5 }, { ...good, times: 2 }]).pushes).toEqual(['alert']);
    expect(run([{ ...bad, times: 5 }, { ...good, times: 9 }]).pushes).toEqual(['alert', 'locked-again']);
  });
  it('says nothing about a kiosk that was never reported', () => {
    expect(run([{ ...bad, times: 2 }, { ...good, times: 9 }]).pushes).toEqual([]);
  });
  it('flapping never adds up, and two kinds of bad do not add to each other', () => {
    expect(run(Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? good : bad))).pushes).toEqual([]);
    expect(run(Array.from({ length: 12 }, (_, i) => (i % 2 ? { failure: 'refused' } : bad))).pushes).toEqual([]);
    expect(run([{ failure: 'refused', times: 3 }]).pushes).toEqual(['alert']);
  });
  it('no answer and a timed unlock neither add nor reset', () => {
    expect(run([bad, silent, bad, open, bad]).pushes).toEqual(['alert']);
    expect(run([{ ...bad, times: 3 }, good, silent, good, open, good]).pushes).toEqual(['alert', 'locked-again']);
  });
  it('reminds once a day while it lasts', () => {
    expect(run([{ ...bad, times: 3 * 288 + 3 }]).pushes).toEqual(['alert', 'reminder', 'reminder', 'reminder']);
  });
  it('a push nobody received is due again at the next check', () => {
    expect(run([{ ...bad, times: 6 }], { received: n => n >= 3 }).pushes).toEqual(['alert', 'alert', 'alert']);
  });
  it('one timed unlock after another counts after two hours', () => {
    expect(run([{ ...open, times: 25 }]).pushes).toEqual([]);
    expect(run([{ ...open, times: 40 }])).toMatchObject({ pushes: ['alert'], record: { reason: 'unlocked-long' } });
    expect(run([{ ...open, times: 20 }, good, { ...open, times: 20 }]).pushes).toEqual([]);
  });
  it('a release someone asked for has a day; a crash loop has none', () => {
    const asked = { answer: { ...held, ownerHold: 'released by request' } };
    expect(run([{ ...asked, times: 288 }]).pushes).toEqual([]);
    expect(run([{ ...asked, times: 290 }]).pushes).toEqual(['alert']);
    expect(run([{ ...asked, times: 5 }, bad]).pushes).toEqual(['alert']);
  });
  it('a day without an answer is told once, and an open lock after that is still news', () => {
    expect(run([{ ...silent, times: 288 }]).pushes).toEqual([]);
    expect(run([{ ...silent, times: 900 }]).pushes).toEqual(['silent']);
    expect(run([{ ...silent, times: 300 }, { ...bad, times: 3 }]).pushes).toEqual(['silent', 'alert']);
    expect(run([{ ...silent, times: 300 }, { ...good, times: 3 }]).pushes).toEqual(['silent', 'locked-again']);
  });
  it('keeps when the present state began', () => {
    const { record } = run([good, { ...bad, times: 4 }]);
    expect(record).toMatchObject({ state: 'not-locked', since: now + 5 * MIN, checkedAt: now + 20 * MIN });
  });
});

it('writes the push in plain words, one card per kiosk', () => {
  const { record } = run([{ ...bad, times: 3 }]);
  const push = lockPush({ deviceId: 'hall', name: 'Hall tablet' }, 'alert', record);
  expect(push).toMatchObject({ title: 'Hall tablet isn\'t fully locked', data: { tag: 'kiosk-lock-hall', importance: 'high' },
    message: 'Hall tablet isn\'t fully locked. Its app restarted 5 times in a row and released the lock.' });
  expect(lockPush({ deviceId: 'hall', name: 'Hall tablet' }, 'locked-again', record).data).toEqual({ tag: 'kiosk-lock-hall', channel: 'Household alerts', alert_once: true });
});
