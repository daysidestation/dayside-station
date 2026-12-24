import { describe, expect, it, vi } from 'vitest';
import { PersistenceManager } from '../../../browser/hooks/fitness/PersistenceManager.js';
import { checkSessionIntegrity } from './sessionIntegrity.mjs';
import { buildRecordedSession } from './recordedWorkout.mjs';

const zones = [
  { id: 'cool', min: 0, color: 'blue', rings: 0 }, { id: 'active', min: 100, color: 'green', rings: 1 },
  { id: 'warm', min: 120, color: 'yellow', rings: 2 }, { id: 'fire', min: 160, color: 'red', rings: 5 },
];
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const startedAt = new Date(2026, 11, 22, 17, 0, 0, 0).getTime();
const minute = 60_000;

function filmed({ minutes = 6, bpm = second => 90 + Math.floor(second / 4), rpm = () => 81.4, ...changes } = {}) {
  const seconds = Array.from({ length: minutes * 60 }, (_, second) => second);
  return buildRecordedSession({
    workout: { participantId: 'popeye', title: 'Easy Ride with Popeye', startedAt, endedAt: startedAt + minutes * minute, heartRate: seconds.map(bpm), cadence: seconds.map(rpm) },
    displayName: 'Popeye', zones, zoneOverrides: {}, intervalMs: 5000, timezone, ...changes,
  });
}

/** The same readings as the browser's own save would send them. */
async function fromBrowser(session) {
  const ticks = session.timeline.tick_count;
  const read = key => JSON.parse(session.timeline.series[key]).flatMap(entry => (Array.isArray(entry) ? Array(entry[1]).fill(entry[0]) : [entry]));
  const live = { hr: 'heart_rate', zone: 'zone_id', beats: 'heart_beats', rings: 'rings_total', rpm: 'rpm' };
  const zoneNames = { c: 'cool', a: 'active', w: 'warm', h: 'hot', f: 'fire' };
  const series = Object.fromEntries(Object.entries(live).map(([stored, name]) => {
    const values = read('popeye:' + stored);
    return ['user:popeye:' + name, stored === 'zone' ? values.map(code => zoneNames[code] ?? null) : values];
  }));
  series['global:rings_total'] = read('global:rings');
  const sent = [];
  const manager = new PersistenceManager({ persistApi: async (url, body) => { if (url.endsWith('save_session')) sent.push(structuredClone(body)); return {}; } });
  expect(manager.persistSession({
    sessionId: 'fs_' + session.sessionId, startTime: startedAt, endTime: startedAt + ticks * 5000, finalized: true,
    roster: [{ name: 'Popeye', profileId: 'popeye', isPrimary: true }], deviceAssignments: [],
    timeline: { timebase: { intervalMs: 5000, tickCount: ticks }, events: [], series }, treasureBox: structuredClone(session.treasureBox),
  }, { force: true })).toBe(true);
  await manager.whenLastSaveSettled();
  return sent[0].sessionData ?? sent[0];
}

describe('a filmed ride as a Fitness session', () => {
  it('is what the browser would have saved for the same ride', async () => {
    const { session } = filmed();
    const browser = await fromBrowser(session);
    // Only the program differs: a browser names the videos it played itself.
    const { media, ...summary } = session.summary;
    expect(media).toEqual([{ title: 'Easy Ride with Popeye', mediaType: 'video', durationMs: 6 * minute, primary: true }]);
    expect({ ...session, sessionId: 'fs_' + session.sessionId, summary: { ...summary, media: [] } }).toEqual(browser);
    expect(checkSessionIntegrity(session)).toEqual({ ok: true, violations: [] });
  });

  it('scores each five seconds by the rider’s zones', () => {
    const { session } = filmed({ minutes: 2, bpm: second => (second < 60 ? 110 : 130) });
    expect(session.session).toMatchObject({ id: '20261222170000', date: '2026-12-22', duration_seconds: 120 });
    expect(session.treasureBox).toEqual({ ringTimeUnitMs: 5000, totalRings: 12 + 24, buckets: { blue: 0, green: 12, yellow: 24, red: 0 } });
    expect(session.summary.participants.popeye).toMatchObject({ rings: 36, hr_min: 110, hr_max: 130, hr_avg: 120, zone_minutes: { active: 1, warm: 1 } });
    const own = filmed({ minutes: 2, bpm: () => 110, zoneOverrides: { warm: 105 } }).session;
    expect(own.treasureBox.totalRings).toBe(48);
  });

  it('gives no rings while the strap is lost', () => {
    const { session } = filmed({ minutes: 3, bpm: second => (second >= 60 && second < 120 ? null : 130) });
    expect(session.treasureBox.totalRings).toBe(48);
    expect(JSON.parse(session.timeline.series['popeye:hr'])).toEqual([[130, 12], [null, 12], [130, 12]]);
  });

  it('leaves cadence out when there was none', () => {
    expect(Object.keys(filmed({ rpm: () => null }).session.timeline.series)).not.toContain('popeye:rpm');
  });

  it.each([
    ['under a minute long', { minutes: 0.5 }, 'too-short'],
    ['without a minute of heart rate', { bpm: second => (second < 50 ? 120 : null) }, 'too-little-heart-rate'],
  ])('is not a workout when it is %s, by the same rule as Fitness', (_name, changes, reason) => {
    expect(filmed(changes)).toEqual({ reason });
  });
});
