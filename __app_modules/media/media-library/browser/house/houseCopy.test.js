import { describe, it, expect } from 'vitest';
import {
  clockTime, startStatusLine, startedByText, rowNotes, wasNameLabel, quietSummary, routineRunLine, canShowNotes,
  ownPlays, dayLabel, routineSummary,
} from "./houseCopy.js";

const NOW = new Date('2026-10-03T14:10:00.000Z').getTime();
const at = (iso) => clockTime(iso, NOW);

describe('startStatusLine (RQ-HOUSE-04)', () => {
  it('reads progress while a start is under way, naming the step for the kind of screen', () => {
    expect(startStatusLine({ phase: 'starting', step: 'power', updatedAt: '2026-10-03T14:09:50.000Z' }, { kind: 'tv', now: NOW }))
      .toEqual({ tone: 'progress', text: 'Starting: Turning on TV…' });
    expect(startStatusLine({ phase: 'delivered', step: 'load', updatedAt: '2026-10-03T14:09:55.000Z' }, { kind: 'tv', now: NOW }))
      .toEqual({ tone: 'progress', text: 'Starting: Starting playback…' });
  });

  it('says a start was taken as an add, and that a start went through for a minute', () => {
    expect(startStatusLine({ phase: 'delivered', step: 'playback', stepStatus: 'running', detail: 'Still starting', updatedAt: '2026-10-03T14:09:55.000Z' }, { kind: 'tv', now: NOW }).text).toBe('Still starting…');
    expect(startStatusLine({ phase: 'queued', updatedAt: '2026-10-03T14:09:30.000Z' }, { now: NOW }).text).toBe('Added to its queue');
    expect(startStatusLine({ phase: 'started', updatedAt: '2026-10-03T14:09:30.000Z' }, { now: NOW }))
      .toEqual({ tone: 'ok', text: 'Started' });
    expect(startStatusLine({ phase: 'started', updatedAt: '2026-10-03T14:05:00.000Z' }, { now: NOW })).toBe(null);
  });

  it('says a failure in plain words with its time, to everyone, until a later start succeeds', () => {
    const time = at('2026-10-03T14:02:00.000Z');
    const failed = (step, error, kind) => startStatusLine({ phase: 'failed', step, error, updatedAt: '2026-10-03T14:02:00.000Z' }, { name: 'Den', kind, now: NOW });
    expect(failed('power', 'timeout', 'tv')).toEqual({ tone: 'failed', text: `Den didn't turn on, ${time}`, failure: { step: 'power', error: 'timeout', at: '2026-10-03T14:02:00.000Z' } });
    expect(failed('power', 'timeout', 'speaker').text).toBe(`Den didn't wake up, ${time}`);
    expect(failed('verify', 'http 500', 'phone').text).toBe(`Den didn't answer, ${time}`);
    expect(failed('playback', 'The screen did not confirm playback', 'screen').text).toBe(`Den didn't start playing, ${time}`);
    expect(failed(undefined, 'boom', 'tv').text).toBe(`Den didn't start, ${time}`);
    const later = { phase: 'started', updatedAt: '2026-10-03T13:00:00.000Z', lastFailure: { step: 'load', error: 'no ack', at: '2026-10-03T12:00:00.000Z' } };
    expect(startStatusLine(later, { name: 'Den', now: NOW })).toMatchObject({ tone: 'failed', text: `Den didn't start playing, ${at('2026-10-03T12:00:00.000Z')}` });
  });

  it('marks a start that stopped reporting', () => {
    expect(startStatusLine({ phase: 'starting', step: 'load', stale: true, updatedAt: '2026-10-03T14:00:00.000Z' }, { name: 'Den', now: NOW }))
      .toMatchObject({ tone: 'failed', text: `Den stopped answering while it was starting, ${at('2026-10-03T14:00:00.000Z')}` });
    expect(startStatusLine(null, { now: NOW })).toBe(null);
  });
});

describe('startedByText (RQ-HOUSE-07)', () => {
  it('names the routine or device and the time', () => {
    expect(startedByText({ startedBy: { kind: 'routine', name: 'Kitchen Button 1: Morning Program' }, at: '2026-10-03T14:02:31.000Z' }, NOW))
      .toBe(`Started by Kitchen Button 1: Morning Program, ${at('2026-10-03T14:02:31.000Z')}`);
    expect(startedByText({ startedBy: { kind: 'device', id: 'browser:a', name: "Dad's phone" }, at: '2026-10-03T14:02:31.000Z' }, NOW))
      .toBe(`Started by Dad's phone, ${at('2026-10-03T14:02:31.000Z')}`);
  });

  it('says nothing when the origin is unknown rather than guessing', () => {
    expect(startedByText({ startedBy: null, at: null }, NOW)).toBe(null);
    expect(startedByText(null, NOW)).toBe(null);
  });
});

describe('rowNotes (RQ-STEER-21)', () => {
  it('groups repeats and offers Put it back only while it is available', () => {
    const notes = rowNotes({
      notes: [
        { id: 'n1', kind: 'paused', label: "Paused by Dad's phone", count: 3, at: '2026-10-03T14:09:58.000Z', putBack: { availableUntil: '2026-10-03T14:10:05.000Z' } },
        { id: 'n0', kind: 'stopped', label: 'Stopped by Kitchen tablet', count: 1, at: '2026-10-03T13:00:00.000Z', putBack: null },
      ],
    }, NOW);
    expect(notes).toEqual([
      { id: 'n1', text: `Paused by Dad's phone ×3 · ${at('2026-10-03T14:09:58.000Z')}`, putBack: true },
      { id: 'n0', text: `Stopped by Kitchen tablet · ${at('2026-10-03T13:00:00.000Z')}`, putBack: false },
    ]);
    expect(rowNotes(null, NOW)).toEqual([]);
  });

  it('knows which screens cannot show their own notes', () => {
    expect(canShowNotes({ type: 'speaker' })).toBe(false);
    expect(canShowNotes({ type: 'speaker-lane' })).toBe(false);
    expect(canShowNotes({ type: 'shield-tv', content_control: {} })).toBe(true);
    expect(canShowNotes({ type: 'browser' })).toBe(true);
  });
});

describe('wasNameLabel (RQ-HOUSE-06)', () => {
  it('shows the previous name only when it differs', () => {
    expect(wasNameLabel({ name: 'Poo', wasName: 'Kitchen tablet' })).toBe('(was Kitchen tablet)');
    expect(wasNameLabel({ name: 'Poo', wasName: 'Poo' })).toBe(null);
    expect(wasNameLabel({ name: 'Poo' })).toBe(null);
    expect(wasNameLabel({ name: 'Poo', wasName: 'Browser aaaa1111' })).toBe(null);
  });
});

describe('quietSummary (RQ-STEER-13)', () => {
  it('counts what happened and lists every screen that was not reached', () => {
    expect(quietSummary('pause', { done: ['Den TV', 'This device'], missed: [] }))
      .toEqual({ primary: 'Paused 2 screens', secondary: 'Den TV, This device' });
    expect(quietSummary('stop', { done: ['Den TV'], missed: [{ name: 'Office', reason: 'not reachable' }] }))
      .toEqual({ primary: 'Stopped 1 screen', secondary: 'Not stopped: Office (not reachable)' });
    expect(quietSummary('resume', { done: [], missed: [] }))
      .toEqual({ primary: 'Nothing to resume', secondary: null });
  });
});

describe('routineRunLine (RQ-AUTO-05)', () => {
  it('reads when, where, what and how it went in plain words', () => {
    expect(routineRunLine({
      at: '2026-10-03T14:02:00.000Z', routine: { name: 'Kitchen Button 4: Slow TV' }, screenName: 'Living Room TV',
      what: { key: 'queue', value: 'slow-tv' }, outcome: 'failed', reason: 'Living Room TV did not turn on',
    }, NOW)).toEqual({
      when: at('2026-10-03T14:02:00.000Z'), day: 'Today', time: at('2026-10-03T14:02:00.000Z'),
      routine: 'Kitchen Button 4: Slow TV', screen: 'Living Room TV',
      what: 'slow-tv', outcome: 'Failed', tone: 'failed', kind: 'failed', reason: 'Living Room TV did not turn on',
    });
    expect(routineRunLine({ at: '2026-10-03T14:02:00.000Z', routine: { name: 'R' }, screenName: 'Den',
      what: { key: 'play', value: 'plex:1' }, outcome: 'started', played: { title: 'Bluey' } }, NOW))
      .toMatchObject({ what: 'Bluey', outcome: 'Played', tone: 'ok', reason: null });
    expect(routineRunLine({ at: '2026-10-03T14:02:00.000Z', routine: { name: 'R' }, screenName: 'Den',
      what: null, outcome: 'started', played: null }, NOW))
      .toMatchObject({ outcome: 'Started, not seen playing', tone: 'warn' });
  });
});

describe('clockTime', () => {
  const now = new Date(2026, 9, 3, 14, 10).getTime(); // Saturday 3 October 2026, local
  const local = (...parts) => new Date(...parts).toISOString();
  const time = (...parts) => new Date(...parts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  it('gives the time alone today, and the weekday for the six days before', () => {
    expect(clockTime(local(2026, 9, 3, 7, 2), now)).toBe(time(2026, 9, 3, 7, 2));
    expect(clockTime(local(2026, 9, 2, 7, 2), now)).toBe(`Fri ${time(2026, 9, 2, 7, 2)}`);
    expect(clockTime(local(2026, 8, 27, 7, 2), now)).toBe(`Sun ${time(2026, 8, 27, 7, 2)}`);
  });

  it('names the date once a weekday would be a week or more old, with the year when it differs', () => {
    expect(clockTime(local(2026, 8, 26, 7, 2), now)).toBe(`Sep 26, ${time(2026, 8, 26, 7, 2)}`);
    expect(clockTime(local(2025, 11, 5, 7, 2), now)).toBe(`Dec 5, 2025, ${time(2025, 11, 5, 7, 2)}`);
  });

  it('names the date for a time ahead of today', () => {
    expect(clockTime(local(2026, 9, 5, 7, 2), now)).toBe(`Oct 5, ${time(2026, 9, 5, 7, 2)}`);
  });
});

describe('ownPlays', () => {
  const play = { contentId: 'plex:1', title: 'Sermon', startedAt: '2026-10-03T14:02:15.000Z' };
  const run = (at, name, played) => ({ at, routine: { id: name, name }, deviceId: 'fleet:tv', what: { key: 'queue', value: name }, outcome: 'started', played });

  it('credits one play to the last start before it, and marks the earlier starts replaced', () => {
    const runs = [
      run('2026-10-03T14:02:14.000Z', 'Button 1', play),
      run('2026-10-03T14:02:01.000Z', 'Button 3', play),
      run('2026-10-03T14:01:55.000Z', 'Button 2', play),
    ];
    const [last, middle, first] = ownPlays(runs);
    expect(last.played).toBe(play);
    expect(middle).toMatchObject({ played: null, replaced: true });
    expect(first).toMatchObject({ played: null, replaced: true });
    expect(routineRunLine(middle, NOW)).toMatchObject({ what: 'Button 3', outcome: 'Replaced by the next start', tone: 'muted' });
  });

  it('leaves two plays of the same item alone', () => {
    const runs = [
      run('2026-10-03T14:02:14.000Z', 'Morning', play),
      run('2026-10-02T14:02:14.000Z', 'Morning', { ...play, startedAt: '2026-10-02T14:02:20.000Z' }),
    ];
    expect(ownPlays(runs)).toEqual(runs);
  });
});

describe('dayLabel and routineSummary', () => {
  it('names today, yesterday and older days', () => {
    expect(dayLabel('2026-10-03T14:02:00.000Z', NOW)).toBe('Today');
    expect(dayLabel(new Date(NOW - 86400000).toISOString(), NOW)).toBe('Yesterday');
    expect(dayLabel(new Date(NOW - 5 * 86400000).toISOString(), NOW)).toMatch(/^\w{3} \w{3} \d{1,2}$/);
  });

  it('counts starts by routine, the busiest first, with a mark per start oldest first', () => {
    const summary = routineSummary([
      { at: new Date(NOW - 60_000).toISOString(), routine: { id: 'a', name: 'A' }, screenName: 'Den', outcome: 'failed' },
      { at: new Date(NOW - 3600_000).toISOString(), routine: { id: 'b', name: 'B' }, screenName: 'Den', outcome: 'started', played: { title: 'x' } },
      { at: new Date(NOW - 7200_000).toISOString(), routine: { id: 'a', name: 'A' }, screenName: 'Den', outcome: 'started' },
    ], NOW);
    expect(summary.map((entry) => entry.name)).toEqual(['A', 'B']);
    expect(summary[0]).toMatchObject({ starts: 2, marks: ['unseen', 'failed'], failed: 1, unseen: 1, screens: ['Den'] });
  });
});
