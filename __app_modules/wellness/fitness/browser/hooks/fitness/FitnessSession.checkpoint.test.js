import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const logCalls = vi.hoisted(() => []);
vi.mock("../../../../../../frontend/src/lib/logging/Logger.js", () => {
  const record = (level) => (event, data) => { logCalls.push({ level, event, data }); };
  const logger = { child: () => logger, debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error'), sampled: record('sampled') };
  return { default: () => logger, getLogger: () => logger };
});
vi.mock("../../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));

const { FitnessSession } = await import("./FitnessSession.js");

const ZONES = [
  { id: 'cool', name: 'Cool', min: 0, color: 'blue', rings: 0 },
  { id: 'active', name: 'Active', min: 100, color: 'green', rings: 1 },
  { id: 'warm', name: 'Warm', min: 120, color: 'yellow', rings: 2 },
  { id: 'hot', name: 'Hot', min: 160, color: 'orange', rings: 3 },
];
const hr = (deviceId, bpm) => ({ topic: 'fitness', type: 'ant', deviceId, profile: 'HR', data: { ComputedHeartRate: bpm } });

describe('FitnessSession: recovery checkpoints in the log store', () => {
  let session;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 1, 6, 0, 0));
    localStorage.clear();
    logCalls.length = 0;
    session = new FitnessSession();
    session.userManager.configure({ primary: [{ id: 'test-learner', name: 'Test Learner', hr_device_id: 'hr-1' }] }, ZONES);
    session.ensureStarted({ force: true, reason: 'checkpoint-test' });
    session.zoneProfileStore.setBaseZoneConfig(ZONES);
    session.treasureBox.configure({ zones: ZONES });
  });
  afterEach(() => { session?.endSession?.('manual'); vi.useRealTimers(); });

  async function ride(ms, bpm = 130) {
    // A real Cool baseline first, so the climb is accepted and rings accrue.
    for (let i = 0; i < 6; i++) { session.ingestData(hr('hr-1', 80)); await vi.advanceTimersByTimeAsync(1000); }
    for (let t = 0; t < ms; t += 1000) {
      session.ingestData(hr('hr-1', bpm));
      await vi.advanceTimersByTimeAsync(1000);
    }
  }
  const checkpoints = (kind) => logCalls.filter(c => c.event === 'fitness.session.checkpoint' && c.data.kind === kind);

  it('logs a checkpoint about once a minute while a session runs', async () => {
    await ride(3 * 60_000);
    const periodic = checkpoints('periodic');
    expect(periodic.length).toBeGreaterThanOrEqual(2);
    const last = periodic.at(-1).data;
    expect(last.sessionId).toBeTruthy();
    expect(last.elapsedMs).toBeGreaterThan(60_000);
    expect(JSON.parse(last.participants)['test-learner'].hrSamples).toBeGreaterThan(0);
  });

  it('logs the final state, with the reason, when the session ends', async () => {
    await ride(90_000);
    const id = session.sessionId;
    session.endSession('manual');
    const end = checkpoints('end');
    expect(end).toHaveLength(1);
    expect(end[0].data.sessionId).toBe(id);
    expect(end[0].data.reason).toBe('manual');
    const learner = JSON.parse(end[0].data.participants)['test-learner'];
    expect(learner.hrMax).toBeGreaterThanOrEqual(130);
    expect(learner.rings).toBeGreaterThan(0);
    expect(end[0].data.totalRings).toBeGreaterThan(0);
  });
});
