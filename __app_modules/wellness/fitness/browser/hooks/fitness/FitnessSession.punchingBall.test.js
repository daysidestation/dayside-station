import { describe, expect, it, vi } from 'vitest';
import { FitnessSession } from './FitnessSession.js';
import { FitnessTimeline } from './FitnessTimeline.js';
import { TimelineRecorder } from './TimelineRecorder.js';
import { DeviceEventRouter } from './DeviceEventRouter.js';
import { PunchingBallActivityTracker } from './PunchingBallActivityTracker.js';
import { sensorRenderSignature } from '../../context/fitnessRenderGate.js';

let seq = 0;
const punchPayload = (force, counter, extra = {}) => ({
  topic: 'fitness', source: 'fitness', type: 'ble_punching_ball',
  deviceId: 'ball', equipmentId: 'ball', deviceName: 'Ball', bootId: 'boot-1', sourceSeq: ++seq,
  data: {
    event: 'punch',
    punch: {
      kind: 'punch', seq, receivedAt: new Date().toISOString(), receivedAtMono: seq * 1000,
      force, hitCounter: counter, batteryRaw: 100, battery: 100, checksumOk: true, valid: true,
      intervalMs: null, unseen: 0, counterReset: false, afterReconnect: false, rawHex: 'fe',
      ...extra,
    },
    link: { connected: true },
  },
});

describe('DeviceEventRouter', () => {
  it('recognises a punching-ball payload', () => {
    const router = new DeviceEventRouter();
    expect(router._resolvePayloadType(punchPayload(300, 1))).toBe('ble_punching_ball');
  });
});

describe('FitnessSession punching ball', () => {
  it('routes punches to a session tracker, not to the device list', () => {
    const session = new FitnessSession();
    session.setEquipmentCatalog([{ id: 'ball', name: 'Ball', type: 'punching_ball', ble: 'x' }]);
    session.sessionId = '20261217120000';
    const snap = session.ingestData(punchPayload(524, 7));
    expect(snap).toMatchObject({ equipmentId: 'ball', sessionPunches: 1, lastForce: 524 });
    session.ingestData(punchPayload(603, 8));
    expect(session.getPunchingBallSnapshots().ball.sessionPunches).toBe(2);
    expect(session.deviceManager.getAllDevices()).toHaveLength(0);
    session.destroy();
  });

  it('bumps the render signature on each punch so the card updates at once', () => {
    const session = new FitnessSession();
    session.sessionId = '20261217120000';
    const before = sensorRenderSignature(session);
    session.ingestData(punchPayload(300, 1));
    expect(sensorRenderSignature(session)).not.toBe(before);
    session.destroy();
  });

  it('credits punches to a rider picked on the card in this session only', () => {
    const session = new FitnessSession();
    session.setEquipmentCatalog([{ id: 'ball', type: 'punching_ball', ble: 'x' }]);
    session.sessionId = '20261217120000';
    session.setEquipmentUser('ball', 'user_a');
    session.ingestData(punchPayload(400, 1));
    expect(session.getPunchingBallSnapshots().ball.users.user_a.punches).toBe(1);
    // A rider claim that was not picked on the card this session does not count.
    session._riderPicks.clear();
    expect(session.getEquipmentUser('ball')).toBeNull();
    session.destroy();
  });

  it('saves the full ball record in the session metadata and restores it', () => {
    const session = new FitnessSession();
    session.setEquipmentCatalog([{ id: 'ball', type: 'punching_ball', ble: 'x' }]);
    session.sessionId = '20261217120000';
    session.ingestData({ ...punchPayload(0, 0), data: { event: 'connected', reconnect: false, link: {} } });
    session.ingestData(punchPayload(524, 7));
    session.ingestData(punchPayload(352, 9, { unseen: 1 }));
    const saved = session.summary.metadata.punching_balls;
    expect(saved.version).toBe(1);
    expect(saved.balls).toHaveLength(1);
    expect(saved.balls[0].totals).toMatchObject({ punches: 2, peakForce: 524, unseenPunches: 1 });
    expect(saved.balls[0].punches.rows).toHaveLength(2);
    expect(saved.balls[0].linkEvents.map((e) => e.event)).toEqual(['connected']);

    const resumed = new FitnessSession();
    resumed.setEquipmentCatalog([{ id: 'ball', type: 'punching_ball', ble: 'x' }]);
    resumed._restorePunchingBalls({ metadata: { punching_balls: saved } });
    expect(resumed.getPunchingBallSnapshots().ball.sessionPunches).toBe(2);
    session.destroy();
    resumed.destroy();
  });
});

describe('TimelineRecorder punching ball', () => {
  it('samples totals, rate, the tick force peak and per-rider totals', () => {
    const tracker = new PunchingBallActivityTracker('ball');
    const p = (force, s) => ({ event: 'punch', punch: { seq: s, force, hitCounter: s, receivedAt: String(s) } });
    tracker.ingest(p(300, 1), { timestamp: 1000, assignedUserId: 'user_a' });
    tracker.ingest(p(650, 2), { timestamp: 2000, assignedUserId: 'user_a' });
    const timeline = new FitnessTimeline(0, 5000);
    const recorder = new TimelineRecorder({ intervalMs: 5000 });
    recorder.configure({ deviceManager: { getAllDevices: () => [] }, userManager: {}, timeline,
      activityMonitor: { getPreviousTickActive: () => new Set(), recordTick: vi.fn() }, eventJournal: { log: vi.fn() } });
    recorder.setPunchingBallTrackers(new Map([['ball', tracker]]));
    recorder.recordTick({ timestamp: 5000, sessionId: 's' });
    recorder.recordTick({ timestamp: 11_500, sessionId: 's' });
    expect(timeline.series['device:ball:punches_total']).toEqual([2, 2]);
    expect(timeline.series['device:ball:punches_per_minute']).toEqual([12, 6]);
    expect(timeline.series['device:ball:force_peak']).toEqual([650, null]);
    expect(timeline.series['user:user_a:punches_total']).toEqual([2, 2]);
  });
});
