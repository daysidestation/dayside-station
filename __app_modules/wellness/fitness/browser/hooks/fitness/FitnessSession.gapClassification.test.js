import { it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));
const unexpected = vi.fn(() => { throw Error('Unexpected I/O'); });
for (const key of ['Audio', 'AudioContext', 'MediaRecorder', 'fetch', 'WebSocket']) vi.stubGlobal(key, unexpected);
vi.stubGlobal('HTMLMediaElement', class { play = unexpected; });
const { FitnessSession } = await import('./FitnessSession.js');
const { FitnessTimeline } = await import('./FitnessTimeline.js');
const { FitnessTreasureBox } = await import('./TreasureBox.js');
const getLogger = (await import('../../../../../../frontend/src/lib/logging/Logger.js')).default;
const base = 1800000000000;
let elapsed;
const at = ms => { elapsed = ms; };

beforeEach(() => {
  vi.useFakeTimers();
  at(0);
  vi.spyOn(Date, 'now').mockImplementation(() => base + elapsed);
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
});
afterEach(() => {
  expect(unexpected).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function fixture(checkpoint) {
  const session = new FitnessSession();
  const riders = [];
  Object.defineProperty(session, 'roster', { get: () => riders });
  const persist = vi.spyOn(session, '_persistSession').mockReturnValue(true);
  const end = vi.spyOn(session, 'endSession');
  if (checkpoint) session._hydrateFromSession(checkpoint);
  else {
    session.sessionId = 'fs_20261116120000';
    session.startTime = base - 600000;
    session.timeline = new FitnessTimeline(session.startTime, 5000);
    session.timeline.tick({}, { timestamp: base });
    session._timelineRecorder.setTimeline(session.timeline);
    session.deviceManager.lastPacketAt = base;
  }
  function packet(ms) {
    at(ms);
    session.deviceManager.lastPacketAt = Date.now();
    session.setTransportState({ state: 'healthy', reason: 'sample-delivered' });
  }
  function tick(ms) {
    at(ms);
    session._collectTimelineTick({ timestamp: Date.now() });
  }
  return { session, riders, end, persist, tick, packet };
}

it('tail', () => {
  const { session, end, tick, persist } = fixture();
  expect(session._getTimeouts().emptySession).toBe(60000);
  tick(36137);
  expect(session._emptyRosterHeldForStall).toBe(true);
  tick(181151);
  expect(session._emptyRosterHeldForStall).toBe(false);
  expect(end).not.toHaveBeenCalled();
  tick(241159);
  expect(end).toHaveBeenCalledExactlyOnceWith('empty_roster');
  const lastGap = persist.mock.calls.at(-1)[0].metadata.transportGaps.at(-1);
  expect(lastGap.classification).toBe('empty_tail');
  expect(lastGap).toMatchObject({ startedAt: base, endedAt: base + 241159 });
});

it('flapping', () => {
  const room = fixture();
  for (let ms = 0; ms <= 245000 && !room.end.mock.calls.length; ms += 5000) {
    if (ms % 30000 === 0) room.packet(ms);
    room.tick(ms);
  }
  expect(room.end).toHaveBeenCalledExactlyOnceWith('empty_roster');
  at(0);
  const healthy = fixture();
  for (let ms = 0; ms <= 65000 && !healthy.end.mock.calls.length; ms += 5000) {
    healthy.packet(ms);
    healthy.tick(ms);
  }
  expect(healthy.end).toHaveBeenCalledExactlyOnceWith('empty_roster');
  expect(elapsed).toBeGreaterThanOrEqual(60000);
  at(0);
  const back = fixture();
  const id = back.session.sessionId;
  back.tick(36137);
  back.riders.push({ userId: 'rider' });
  back.packet(179999);
  back.tick(179999);
  expect(back.session._emptyRosterHeldForStall).toBe(false);
  back.tick(245000);
  expect(back.session.sessionId).toBe(id);
  expect(back.end).not.toHaveBeenCalled();
});

it('recovery', () => {
  const { session, riders, tick, packet } = fixture();
  riders.push({ userId: 'rider' });
  const box = session.treasureBox = new FitnessTreasureBox(session);
  box.configure({ zones: [{ id: 'active', min: 100, color: 'green', rings: 3 }] });
  at(-box.ringTimeUnitMs);
  box.recordUserHeartRate('rider', 120);
  at(0);
  box.recordUserHeartRate('rider', 120);
  function checkCredit(current) {
    expect(current.treasureBox.perUser.get('rider').totalRings).toBe(3);
    expect(current.treasureBox.buckets).toEqual({ green: 3 });
    expect(current.treasureBox.totalRings).toBe(3);
  }
  checkCredit(session);
  session.timeline.tick({ 'user:rider:rings_total': 3 }, { timestamp: base });
  // A short delivery gap keeps collecting: the tick records the last readings.
  const collected = session.timeline.timebase.tickCount;
  tick(9999);
  expect(session.transportCollectionHeld).toBe(false);
  expect(session.timeline.timebase.tickCount).toBe(collected + 1);
  tick(10001);
  expect(session.transportCollectionHeld).toBe(true);
  expect(session.timeline.timebase.tickCount).toBe(collected + 1);
  packet(72261);
  box.recordUserHeartRate('rider', 120);
  checkCredit(session);
  packet(72261);
  checkCredit(session);
  expect(session.transportGaps).toHaveLength(1);
  expect(session.transportGaps[0]).toMatchObject({ classification: 'sample_gap', endedAt: base + 72261 });
  riders.pop();
  tick(76000);
  at(252261);
  session.setTransportState({ state: 'lost', silenceMs: 180000, incidentId: 'known' });
  const checkpoint = session.summary;
  expect(checkpoint.metadata.emptyRoster.heldMs).toBe(180000);
  const terminal = fixture(structuredClone(checkpoint));
  terminal.session.endSession('transport_lost');
  expect(terminal.persist.mock.calls.at(-1)[0].metadata.transportGaps.at(-1).classification).toBe('incident');
  const restored = fixture(checkpoint);
  checkCredit(restored.session);
  restored.packet(260000);
  const count = restored.session.timeline.timebase.tickCount;
  checkCredit(restored.session);
  restored.packet(260000);
  checkCredit(restored.session);
  expect(restored.session.timeline.timebase.tickCount).toBe(count);
  expect(restored.session.transportGaps.map(g => g.classification)).toEqual(['sample_gap', 'incident']);
  restored.tick(260000);
  restored.tick(275000);
  expect(restored.session._emptyRosterHeldForStall).toBe(false);
  restored.tick(320001);
  expect(restored.end).toHaveBeenCalledExactlyOnceWith('empty_roster');
});

it('aggregate', () => {
  const { session, tick, packet, persist, riders } = fixture();
  const info = vi.spyOn(getLogger(), 'info');
  riders.push({ userId: 'rider' });
  let ms = 0;
  for (let i = 0; i < 63; i++) {
    tick(ms + 10001);
    if (i === 0) session.setTransportState({ state: 'recovering', incidentId: 'known' });
    ms += i === 62 ? 17421 : 15700;
    packet(ms);
  }
  expect(ms).toBe(990821);
  riders.pop();
  tick(ms + 36137);
  tick(ms + 181151);
  tick(ms + 241159);
  const gaps = persist.mock.calls.at(-1)[0].metadata.transportGaps;
  expect(gaps).toHaveLength(64);
  expect(gaps.reduce((sum, g) => sum + g.endedAt - g.startedAt, 0)).toBe(1231980);
  expect(info).toHaveBeenCalledWith('fitness.session.ended', expect.objectContaining({
    rawGapMs: 1231980, confirmedOutageMs: 15700
  }));
});

it('preserves legacy intervals and closes an unoccupied autosave gap once', () => {
  const legacy = { startedAt: base - 2000, endedAt: base - 500 };
  const room = fixture();
  room.session.transportGaps = [legacy];
  room.tick(15000);
  const restored = fixture(room.session.summary);
  restored.packet(17500);
  restored.packet(17500);
  expect(restored.session.summary.metadata.transportGaps).toEqual([
    legacy, expect.objectContaining({ startedAt: base, endedAt: base + 17500, classification: 'unknown' })
  ]);
});

it('counts delayed autosave restores against the empty timeout and remaining hold', () => {
  const healthy = fixture();
  for (let ms = 0; ms <= 55000; ms += 5000) {
    healthy.packet(ms);
    healthy.tick(ms);
  }
  const snapshot = healthy.session.summary;
  at(85000);
  const resumed = fixture(snapshot);
  resumed.packet(85000);
  resumed.tick(85000);
  expect(resumed.end).toHaveBeenCalledExactlyOnceWith('empty_roster');

  at(0);
  const stalled = fixture();
  stalled.tick(150000);
  const held = stalled.session.summary;
  at(230000);
  const reloaded = fixture(held);
  reloaded.tick(230000);
  expect(reloaded.end).not.toHaveBeenCalled();
  reloaded.tick(240001);
  expect(reloaded.end).toHaveBeenCalledExactlyOnceWith('empty_roster');
});
