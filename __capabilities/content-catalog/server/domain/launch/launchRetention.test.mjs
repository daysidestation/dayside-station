import { describe, it, expect } from 'vitest';
import { Launch } from './Launch.mjs';
import { launchExpiredBy, launchRetainedUntil } from './launchRetention.mjs';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MINIMUM = 7 * DAY;
const at = (iso) => new Date(iso);

function startedLaunch(when) {
  const launch = Launch.reserve({
    id: 'la_1', scopeKey: 'scope', attempt: 1, request: { token: 't', digest: 'd' }, payloadDigest: 'p',
    snapshot: { launch_id: 'la_1' }, executionKey: 'k', now: at(when),
  });
  launch.start({ result: { launch_id: 'la_1' }, now: at(when) });
  return launch;
}

describe('launch retention (H10)', () => {
  it('with resume off, a launch is kept while its date is open and removed after it closed plus the configured minimum', () => {
    const launch = startedLaunch('2030-01-06T18:00:00Z');
    const open = { closedAt: null, nextRolloverAt: at('2030-01-14T03:00:00Z'), resumeAcrossOccurrences: false };
    expect(launchRetainedUntil({ launch, lifetime: open, minimumMs: MINIMUM })).toBeNull();
    expect(launchExpiredBy({ launch, lifetime: open, minimumMs: MINIMUM, now: at('2030-03-01T00:00:00Z') })).toBe(false);
    const closed = { ...open, closedAt: at('2030-01-07T03:00:00Z') };
    expect(launchRetainedUntil({ launch, lifetime: closed, minimumMs: MINIMUM })).toEqual(at('2030-01-14T03:00:00Z'));
    expect(launchExpiredBy({ launch, lifetime: closed, minimumMs: MINIMUM, now: at('2030-01-14T02:00:00Z') })).toBe(false);
    expect(launchExpiredBy({ launch, lifetime: closed, minimumMs: MINIMUM, now: at('2030-01-14T04:00:00Z') })).toBe(true);
  });

  it('with resume on, a launch is kept until the next occurrence rolls over', () => {
    const launch = startedLaunch('2030-01-06T18:00:00Z');
    // A minimum shorter than the gap to the next meeting: the next rollover wins.
    const lifetime = { closedAt: at('2030-01-07T03:00:00Z'), nextRolloverAt: at('2030-01-14T03:00:00Z'), resumeAcrossOccurrences: true };
    expect(launchRetainedUntil({ launch, lifetime, minimumMs: DAY })).toEqual(at('2030-01-14T03:00:00Z'));
    expect(launchExpiredBy({ launch, lifetime, minimumMs: DAY, now: at('2030-01-13T19:00:00Z') })).toBe(false);
    expect(launchExpiredBy({ launch, lifetime, minimumMs: DAY, now: at('2030-01-14T04:00:00Z') })).toBe(true);
    // A minimum longer than the gap: the minimum wins.
    expect(launchRetainedUntil({ launch, lifetime, minimumMs: 30 * DAY })).toEqual(at('2030-02-05T18:00:00Z'));
  });

  it('a monthly series can resume: its launch outlives the minimum until next month\'s rollover', () => {
    const launch = startedLaunch('2030-01-06T18:00:00Z');
    const lifetime = { closedAt: at('2030-01-07T03:00:00Z'), nextRolloverAt: at('2030-02-04T03:00:00Z'), resumeAcrossOccurrences: true };
    // Three weeks on, past the week's minimum, the launch is still there to resume.
    expect(launchExpiredBy({ launch, lifetime, minimumMs: MINIMUM, now: at('2030-01-28T18:00:00Z') })).toBe(false);
    expect(launchExpiredBy({ launch, lifetime, minimumMs: MINIMUM, now: at('2030-02-04T04:00:00Z') })).toBe(true);
  });

  it('a launch whose source cannot tell is kept for the minimum after its last activity', () => {
    const launch = startedLaunch('2030-01-06T18:00:00Z');
    expect(launchRetainedUntil({ launch, lifetime: null, minimumMs: MINIMUM })).toEqual(at('2030-01-13T18:00:00Z'));
  });
});
