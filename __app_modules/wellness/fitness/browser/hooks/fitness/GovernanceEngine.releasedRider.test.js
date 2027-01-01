import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GovernanceEngine } from './GovernanceEngine.js';
import { FitnessSession } from './FitnessSession.js';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, sampled: noop, info: noop, warn: noop, error: noop };
  return { default: () => logger };
});

const CHALLENGE = { interval: [30, 30], selections: [{ type: 'cycle', equipment: 'tricycle',
  hi_rpm_range: [60, 60], segment_count: [1, 1], segment_duration_seconds: [60, 60],
  ramp_seconds: [5, 5], init: { min_rpm: 30, time_allowed_seconds: 10 }, lo_rpm_ratio: 0.5, time_allowed: 999 }] };
const FLOOR = { type: 'cadence_floor', id: 'floor', equipment: 'tricycle', arm_seconds: 5, arm_min_rpm: 30, trip_after_seconds: 2 };

/** The real session decides who is on the machine; the engine only asks it. */
function fixture({ labels = ['cardio'] } = {}) {
  let now = 100000;
  const session = new FitnessSession();
  session.setEquipmentCatalog([{ id: 'tricycle', type: 'stationary_bike', rider: 'rider_a', eligible_users: ['rider_a', 'rider_b'] }]);
  session.getActiveParticipantState = () => ({ participants: ['rider_a', 'rider_b'],
    zoneMap: { rider_a: 'active', rider_b: 'active' }, totalCount: 2 });
  const engine = new GovernanceEngine(session, { now: () => now, random: () => 0.5 });
  engine.configure({ governed_labels: ['cardio'], grace_period_seconds: 1,
    policies: { default: { name: 'Default', base_requirement: [{ active: 'all' }], challenges: [CHALLENGE] } } });
  engine.setMedia({ id: 'v1', type: 'episode', labels });
  const people = ['rider_a', 'rider_b'];
  const tick = (delta = 0, rpm = 0) => {
    now += delta;
    engine.evaluate({ activeParticipants: people, totalCount: 2,
      userZoneMap: { rider_a: 'active', rider_b: 'active' }, zoneRankMap: { cool: 0, active: 1, warm: 2 },
      zoneInfoMap: { active: { id: 'active', name: 'Active' } },
      equipmentRiderMap: session._equipmentRiderMap(),
      equipmentCadenceMap: { tricycle: { rpm, connected: true, ts: now } } });
  };
  const challenge = () => {
    expect(engine.triggerChallenge({ type: 'cycle', selectionId: 'default_0_0', riderId: 'rider_a' }).success).toBe(true);
    tick();
    expect(engine.challengeState.activeChallenge.rider).toBe('rider_a');
  };
  return { session, engine, tick, challenge, now: () => now };
}

describe('a rider taken off the machine', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is not picked for a pedalling challenge on it', () => {
    const { session, engine } = fixture();
    expect(engine._getEligibleUsers('tricycle')).toEqual(['rider_a', 'rider_b']);
    session.setEquipmentUser('tricycle', null);
    expect(engine._getEligibleUsers('tricycle')).toEqual(['rider_b']);
    session.setEquipmentUser('tricycle', 'rider_a');
    expect(engine._getEligibleUsers('tricycle')).toContain('rider_a');
  });

  it.each([['a governed video', ['cardio']], ['any other video', []]])(
    'ends the challenge they were in, unlocks, and lets another come later (%s)', (_name, labels) => {
      const { session, engine, tick, challenge, now } = fixture({ labels });
      challenge();
      for (let i = 0; i < 30; i += 1) tick(500);
      expect(engine.state.videoLocked).toBe(true);
      session.setEquipmentUser('tricycle', null);
      tick(200);
      expect(engine.challengeState.activeChallenge).toBeNull();
      expect(engine.state.videoLocked).toBe(false);
      expect(engine.challengeState.challengeHistory.at(-1)).toMatchObject({ status: 'cancelled', cancelReason: 'rider_released' });
      expect(engine.challengeState.nextChallengeAt).toBeGreaterThan(now());
    });

  it('hands the challenge to whoever replaces them', () => {
    const { session, engine, tick, challenge } = fixture();
    challenge();
    session.setEquipmentUser('tricycle', 'rider_b');
    tick(200, 50);
    expect(engine.challengeState.activeChallenge.rider).toBe('rider_b');
  });

  it('does not end a challenge because of an automatic clear', () => {
    const { session, engine, tick, challenge } = fixture();
    challenge();
    session.setEquipmentRider('tricycle', null, { source: 'auto-clear' });
    tick(200, 50);
    expect(engine.challengeState.activeChallenge.rider).toBe('rider_a');
  });

  it('is no longer held to keep pedalling', () => {
    const { session, engine } = fixture();
    const requirement = engine._normalizePolicies({ p: { requirements: [FLOOR] } })[0].requirements
      .find((r) => r.type === 'cadence_floor');
    const at = (second, rpm) => engine._evaluateCadenceFloorRequirement(requirement, {
      equipmentCadenceMap: { tricycle: { rpm, connected: true } }, equipmentRiderMap: session._equipmentRiderMap(),
      activeParticipants: ['rider_a'], timestamp: 100000 + second * 1000 });
    for (let s = 0; s <= 10; s += 1) at(s, 55);
    let stopped = null;
    for (let s = 11; s <= 25; s += 1) stopped = at(s, 0);
    expect(stopped?.satisfied).toBe(false);
    session.setEquipmentUser('tricycle', null);
    expect(at(26, 0)).toBeNull();
  });
});
