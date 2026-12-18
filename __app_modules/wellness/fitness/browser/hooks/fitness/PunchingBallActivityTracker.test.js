import { describe, expect, it } from 'vitest';
import { PunchingBallActivityTracker, isPunchingBallEntry } from './PunchingBallActivityTracker.js';

const T0 = 1_766_000_000_000;
let seq = 0;
const punch = (force, counter, { intervalMs = null, unseen = 0, counterReset = false, afterReconnect = false, mono = 0 } = {}) => ({
  event: 'punch',
  punch: {
    kind: 'punch', seq: ++seq, receivedAt: new Date(T0 + mono).toISOString(), receivedAtMono: mono,
    force, hitCounter: counter, batteryRaw: 100, battery: 100, checksumOk: true, valid: true,
    intervalMs, unseen, counterReset, afterReconnect, rawHex: 'fe0105af020c6407d75a5a',
  },
  link: { connected: true },
});

/** Feed punches at the given gaps (ms) starting at T0. Returns the tracker. */
function feed(tracker, forces, gaps) {
  let t = T0;
  forces.forEach((force, i) => {
    const intervalMs = i === 0 ? null : gaps[i - 1];
    if (i > 0) t += gaps[i - 1];
    tracker.ingest(punch(force, i + 1, { intervalMs, mono: t - T0 }), { timestamp: t });
  });
  return t;
}

describe('PunchingBallActivityTracker', () => {
  it('counts punches and derives last, peak and average force', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    const end = feed(tracker, [524, 352, 279, 327, 603], [1000, 1000, 1000, 1000]);
    const snap = tracker.snapshot(end);
    expect(snap.sessionPunches).toBe(5);
    expect(snap.lastForce).toBe(603);
    expect(snap.peakForce).toBe(603);
    expect(snap.avgForce).toBe(417);
    expect(snap.battery).toBe(100);
    expect(snap.seenThisSession).toBe(true);
    expect(snap.active).toBe(true);
  });

  it('punches per minute is a rolling 10 s window that decays to zero', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    const end = feed(tracker, [300, 300, 300, 300, 300], [500, 500, 500, 500]);
    expect(tracker.snapshot(end).punchesPerMinute).toBe(30);
    expect(tracker.snapshot(end + 11_000).punchesPerMinute).toBe(0);
    expect(tracker.snapshot(end + 11_000).active).toBe(false);
  });

  it('punches under 0.6 s apart form a combo; combo lengths are recorded', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    // combo of 3 (0.14, 0.45), break, combo of 2 (0.5), break, single
    const end = feed(tracker, [1, 2, 3, 4, 5, 6], [140, 450, 2000, 500, 3000]);
    const snap = tracker.snapshot(end + 1000);
    expect(snap.combos).toEqual([3, 2]);
    expect(snap.longestCombo).toBe(3);
    expect(snap.comboCount).toBe(2);
    expect(snap.currentCombo).toBe(0);
  });

  it('an open combo shows as current while it is still running', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    const end = feed(tracker, [1, 2, 3], [200, 200]);
    expect(tracker.snapshot(end + 100).currentCombo).toBe(3);
  });

  it('records unseen punches and counter resets without adding them to the punch total', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest(punch(300, 11), { timestamp: T0 });
    tracker.ingest(punch(500, 64, { unseen: 52 }), { timestamp: T0 + 60_000 });
    tracker.ingest(punch(500, 1, { counterReset: true }), { timestamp: T0 + 70_000 });
    const snap = tracker.snapshot(T0 + 70_000);
    expect(snap.sessionPunches).toBe(3);
    expect(snap.unseenPunches).toBe(52);
    expect(snap.counterResets).toBe(1);
  });

  it('ignores a punch it has already seen (same satellite boot and seq)', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    const p = { ...punch(300, 1), bootId: 'b1' };
    tracker.ingest(p, { timestamp: T0 });
    tracker.ingest(p, { timestamp: T0 + 5 });
    expect(tracker.snapshot(T0).sessionPunches).toBe(1);
  });

  it('keeps rejected frames, duplicates and link events with their details', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest({ event: 'advertisement', rssi: null, manufacturerData: { '0x0101': '06' }, name: 'Ball' }, { timestamp: T0 });
    tracker.ingest({ event: 'connected', reconnect: false }, { timestamp: T0 + 1 });
    tracker.ingest(punch(300, 1), { timestamp: T0 + 2 });
    tracker.ingest({ event: 'reject', punch: { kind: 'reject', reason: 'checksum', rawHex: 'ff', receivedAt: 'x' } }, { timestamp: T0 + 3 });
    tracker.ingest({ event: 'duplicate', punch: { kind: 'duplicate', rawHex: 'aa', receivedAt: 'y' } }, { timestamp: T0 + 4 });
    tracker.ingest({ event: 'disconnected', reason: 'idle' }, { timestamp: T0 + 5 });
    const snap = tracker.snapshot(T0 + 6);
    expect(snap.rejectedFrames).toBe(1);
    expect(snap.duplicates).toBe(1);
    expect(snap.connected).toBe(false);
    expect(snap.rssi).toBeNull();
    expect(snap.manufacturerData).toEqual({ '0x0101': '06' });
    const record = tracker.checkpoint();
    expect(record.linkEvents.map((e) => e.event)).toEqual(['advertisement', 'connected', 'disconnected']);
    expect(record.rejects).toEqual([expect.objectContaining({ reason: 'checksum', rawHex: 'ff' })]);
  });

  it('a ball that drops the link keeps its last values and reads as asleep, not an error', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest({ event: 'connected' }, { timestamp: T0 });
    tracker.ingest(punch(671, 76), { timestamp: T0 + 100 });
    tracker.ingest({ event: 'disconnected' }, { timestamp: T0 + 3400 });
    const snap = tracker.snapshot(T0 + 60_000);
    expect(snap.linkState).toBe('asleep');
    expect(snap.lastForce).toBe(671);
    expect(snap.sessionPunches).toBe(1);
  });

  it('checkpoints every punch with its metadata and restores totals from the record', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest({ event: 'connected' }, { timestamp: T0 });
    const end = feed(tracker, [524, 352], [450]);
    const record = tracker.checkpoint();
    expect(record.version).toBe(1);
    expect(record.equipmentId).toBe('ball');
    expect(record.punches.fields).toEqual(expect.arrayContaining(['at', 'mono', 'force', 'counter', 'batteryRaw', 'checksumOk', 'intervalMs', 'unseen', 'counterReset', 'rawHex']));
    expect(record.punches.rows).toHaveLength(2);
    const row = Object.fromEntries(record.punches.fields.map((f, i) => [f, record.punches.rows[1][i]]));
    expect(row).toMatchObject({ force: 352, counter: 2, intervalMs: 450, checksumOk: true, batteryRaw: 100 });
    // Checksum-valid punches keep no raw bytes in the autosaved table; rejects keep theirs.
    expect(record.punches.rows.every((r) => r[record.punches.fields.indexOf('rawHex')] === null)).toBe(true);
    expect(record.totals).toMatchObject({ punches: 2, peakForce: 524, avgForce: 438 });
    expect(record.combos).toEqual([2]);

    const restored = new PunchingBallActivityTracker('ball');
    restored.restore(record);
    const snap = restored.snapshot(end);
    expect(snap.sessionPunches).toBe(2);
    expect(snap.peakForce).toBe(524);
    expect(snap.longestCombo).toBe(2);
    expect(restored.checkpoint().punches.rows).toHaveLength(2);
  });

  it('a new session drops punches from before its start window', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest(punch(300, 1), { timestamp: T0 });
    tracker.beginSession(T0 + 5 * 60_000);
    expect(tracker.snapshot(T0 + 5 * 60_000).sessionPunches).toBe(0);
    const fresh = new PunchingBallActivityTracker('ball');
    fresh.ingest(punch(300, 1), { timestamp: T0 });
    fresh.beginSession(T0 + 10_000);
    expect(fresh.snapshot(T0 + 10_000).sessionPunches).toBe(1);
  });

  it('caps stored punch rows and counts what it dropped', () => {
    const tracker = new PunchingBallActivityTracker('ball', { maxStoredPunches: 3 });
    feed(tracker, [1, 2, 3, 4, 5], [1000, 1000, 1000, 1000]);
    const record = tracker.checkpoint();
    expect(record.punches.rows).toHaveLength(3);
    expect(record.punchesDropped).toBe(2);
    expect(record.totals.punches).toBe(5);
  });

  it('credits punches to the rider picked on the card, and restores that split', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    tracker.ingest(punch(300, 1), { timestamp: T0 });
    tracker.ingest(punch(500, 2, { intervalMs: 1000 }), { timestamp: T0 + 1000, assignedUserId: 'user_a' });
    tracker.ingest(punch(700, 3, { intervalMs: 1000 }), { timestamp: T0 + 2000, assignedUserId: 'user_a' });
    const snap = tracker.snapshot(T0 + 2000);
    expect(snap.users).toEqual({ user_a: { punches: 2, peakForce: 700, avgForce: 600 } });
    const restored = new PunchingBallActivityTracker('ball');
    restored.restore(tracker.checkpoint());
    expect(restored.snapshot(T0 + 2000).users.user_a.punches).toBe(2);
  });

  it('hands the timeline the strongest punch since the last tick, once', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    expect(tracker.consumeTickPeak()).toBeNull();
    feed(tracker, [300, 650, 400], [300, 300]);
    expect(tracker.consumeTickPeak()).toBe(650);
    expect(tracker.consumeTickPeak()).toBeNull();
  });

  it('recognises punching-ball equipment entries', () => {
    expect(isPunchingBallEntry({ id: 'b', type: 'punching_ball', ble: 'x' })).toBe(true);
    expect(isPunchingBallEntry({ id: 'r', type: 'jumprope' })).toBe(false);
  });
});
