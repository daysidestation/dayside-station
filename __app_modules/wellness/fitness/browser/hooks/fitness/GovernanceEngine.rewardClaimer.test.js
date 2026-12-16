/**
 * Reward episodes: media carrying `reward: { childId }` is governed whatever
 * its labels, and is governed by the claiming child's heart rate ALONE.
 * Riders along neither help nor hurt — they never unlock, never lock, never
 * count toward `active: all`, and are never picked for a cycle challenge.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { debug, info } = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn() }));

vi.mock("../../../../../../frontend/src/lib/logging/Logger.js", () => {
  const noop = () => {};
  const logger = { child: () => logger, debug, info, warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

import { GovernanceEngine } from "./GovernanceEngine.js";

const zoneRankMap = { cool: 0, active: 1 };
const zoneInfoMap = {
  cool: { id: 'cool', name: 'Cool', color: '#0000ff' },
  active: { id: 'active', name: 'Active', color: '#ff0000' }
};

const REWARD_MEDIA = { id: 'reward-ep-1', labels: [], type: 'episode', reward: { childId: 'child-a' } };
const LABELLED_MEDIA = { id: 'show-ep-1', labels: ['exercise'], type: 'episode', reward: null };

function buildEngine(media, { catalog = [], labels = ['exercise'], policy = {} } = {}) {
  const clock = { t: 1000000 };
  const engine = new GovernanceEngine(
    {
      roster: [],
      zoneProfileStore: null,
      snapshot: { zoneConfig: Object.values(zoneInfoMap) },
      _deviceRouter: { getEquipmentCatalog: () => catalog },
    },
    { now: () => clock.t }
  );
  engine.configure(
    { governed_labels: labels, grace_period_seconds: 30 },
    [{ id: 'default', name: 'default', minParticipants: 1, baseRequirement: { active: 'all' }, challenges: [], ...policy }],
    {}
  );
  engine.setMedia(media);
  engine.setCallbacks({ onPhaseChange: () => {}, onPulse: () => {}, onStateChange: () => {} });
  const evaluate = (zones, extra = {}) => engine.evaluate({
    activeParticipants: Object.keys(zones),
    userZoneMap: { ...zones },
    zoneRankMap,
    zoneInfoMap,
    totalCount: Object.keys(zones).length,
    ...extra,
  });
  return { engine, clock, evaluate };
}

describe('GovernanceEngine — reward episodes are governed by the claimer alone', () => {
  beforeEach(() => { debug.mockClear(); info.mockClear(); });

  it('governs unlabelled media that carries a reward claim', () => {
    const { engine } = buildEngine(REWARD_MEDIA);
    try {
      expect(engine._mediaIsGoverned()).toBe(true);
      engine.setMedia({ id: 'plain', labels: [], type: 'episode', reward: null });
      expect(engine._mediaIsGoverned()).toBe(false);
    } finally { engine.destroy(); }
  });

  it('claimer in zone, rider out of zone -> unlocked (the rider does not hurt)', () => {
    const { engine, clock, evaluate } = buildEngine(REWARD_MEDIA);
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'cool' });
      clock.t += 1000; evaluate({ 'child-a': 'active', 'child-b': 'cool' });
      expect(engine.phase).toBe('unlocked');
      clock.t += 60000; evaluate({ 'child-a': 'active', 'child-b': 'cool' });
      expect(engine.phase).toBe('unlocked');
      const logged = debug.mock.calls.filter(([name]) => name === 'governance.evaluate.reward_claimer_only');
      expect(logged.length).toBeGreaterThan(0);
      expect(logged[0][1]).toEqual({ childId: 'child-a', droppedCount: 1 });
    } finally { engine.destroy(); }
  });

  it('control: the same roster on ordinary governed media is held back by the rider', () => {
    const { engine, clock, evaluate } = buildEngine(LABELLED_MEDIA);
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'cool' });
      clock.t += 1000; evaluate({ 'child-a': 'active', 'child-b': 'cool' });
      expect(engine.phase).not.toBe('unlocked');
    } finally { engine.destroy(); }
  });

  it('claimer out of zone, rider in zone -> locks after the normal grace (the rider does not help)', () => {
    const { engine, clock, evaluate } = buildEngine(REWARD_MEDIA);
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' });
      expect(engine.phase).toBe('unlocked');
      clock.t += 1000; evaluate({ 'child-a': 'cool', 'child-b': 'active' });
      expect(engine.phase).toBe('warning');
      clock.t += 31000; evaluate({ 'child-a': 'cool', 'child-b': 'active' });
      expect(engine.phase).toBe('locked');
    } finally { engine.destroy(); }
  });

  it('claimer absent, rider present (even on an engaged unclaimed mat) -> the governed no-participant state, never unlocked', () => {
    const reference = buildEngine(LABELLED_MEDIA);
    const reward = buildEngine(REWARD_MEDIA);
    try {
      reference.evaluate({});
      reward.evaluate({ 'child-b': 'active' }, {
        equipmentRiderMap: {},
        activityMetricMap: { mat: { online: true, active: true, engaged: true } },
      });
      expect(reward.engine._latestInputs.activityMetricMap).toEqual({});
      expect(reward.engine.phase).not.toBe('unlocked');
      expect(reward.engine.phase).toBe(reference.engine.phase);
    } finally { reference.engine.destroy(); reward.engine.destroy(); }
  });

  it('never selects another rider for a cycle challenge (random pool)', () => {
    const catalog = [{ id: 'bike', eligible_users: ['child-b'] }];
    const { engine, evaluate } = buildEngine(REWARD_MEDIA, { catalog });
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' });
      expect(engine._getEligibleUsers('bike')).toEqual([]);
      const result = engine._startCycleChallenge({
        equipment: 'bike',
        explicitPhases: [{ hiRpm: 60, loRpm: 40, rampSeconds: 10, maintainSeconds: 20 }],
      });
      expect(result).toMatchObject({ ok: false });
      expect(engine.challengeState.activeChallenge?.rider).not.toBe('child-b');
    } finally { engine.destroy(); }
  });

  it('never selects another rider for a cycle challenge (standing claim)', () => {
    const catalog = [{ id: 'bike', eligible_users: ['child-b'] }];
    const { engine, evaluate } = buildEngine(REWARD_MEDIA, { catalog });
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, { equipmentRiderMap: { bike: 'child-b' } });
      expect(engine._latestInputs.equipmentRiderMap).toEqual({});
      const result = engine._startCycleChallenge({
        equipment: 'bike',
        explicitPhases: [{ hiRpm: 60, loRpm: 40, rampSeconds: 10, maintainSeconds: 20 }],
      });
      expect(result).toMatchObject({ ok: false });
      expect(engine.challengeState.activeChallenge?.rider).not.toBe('child-b');
      engine._hasAvailableCycleCadence = () => true;
      const verdict = engine.challengeTypes.get('cycle').isEligible({ equipment: 'bike' }, {
        activeParticipants: engine._latestInputs.activeParticipants,
        equipmentRiderMap: engine._latestInputs.equipmentRiderMap,
      });
      expect(verdict.eligible).toBe(false);
    } finally { engine.destroy(); }
  });

  it('keeps the claimer\'s own claim and prunes other riders\' activity metrics', () => {
    const catalog = [{ id: 'bike', eligible_users: ['child-a', 'child-b'] }];
    const { engine, evaluate } = buildEngine(REWARD_MEDIA, { catalog });
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, {
        equipmentRiderMap: { bike: 'child-a', mat: 'child-b' },
        activityMetricMap: { bike: { online: true }, mat: { online: true, engaged: true } },
      });
      expect(engine._latestInputs.equipmentRiderMap).toEqual({ bike: 'child-a' });
      expect(Object.keys(engine._latestInputs.activityMetricMap)).toEqual(['bike']);
      expect(engine._getEligibleUsers('bike')).toEqual(['child-a']);
    } finally { engine.destroy(); }
  });

  it('without a reward, other riders keep counting (unchanged)', () => {
    const catalog = [{ id: 'bike', eligible_users: ['child-a', 'child-b'] }];
    const { engine, evaluate } = buildEngine(LABELLED_MEDIA, { catalog });
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, { equipmentRiderMap: { bike: 'child-b' } });
      expect(engine._latestInputs.equipmentRiderMap).toEqual({ bike: 'child-b' });
      expect(engine._getEligibleUsers('bike')).toEqual(['child-a', 'child-b']);
      expect(engine._latestInputs.activeParticipants).toEqual(['child-a', 'child-b']);
    } finally { engine.destroy(); }
  });

  it('a cycle challenge carried over for another rider is cancelled and cannot lock the claimer', () => {
    const catalog = [{ id: 'bike', eligible_users: ['child-a', 'child-b'] }];
    const { engine, clock, evaluate } = buildEngine(LABELLED_MEDIA, { catalog });
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, { equipmentRiderMap: { bike: 'child-b' } });
      const active = engine._startCycleChallenge({
        equipment: 'bike',
        explicitPhases: [{ hiRpm: 60, loRpm: 40, rampSeconds: 10, maintainSeconds: 20 }],
      });
      expect(active.rider).toBe('child-b');
      engine.challengeState.activeChallenge = active;
      active.cycleState = 'locked';
      engine.challengeState.videoLocked = true;

      engine.setMedia(null);
      engine.setMedia(REWARD_MEDIA);
      clock.t += 1000;
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, { equipmentRiderMap: { bike: 'child-b' } });

      const current = engine.challengeState.activeChallenge;
      expect(current === null || current.rider === 'child-a').toBe(true);
      expect(engine.challengeState.videoLocked).toBe(false);
      expect(engine.phase).toBe('unlocked');
      const cancelled = info.mock.calls.filter(([name, p]) => name === 'governance.challenge.cancelled'
        && p?.reason === 'reward-non-claimer-rider');
      expect(cancelled).toHaveLength(1);
    } finally { engine.destroy(); }
  });

  it('reward media is governed when policies exist even with no governed labels configured', () => {
    const reward = buildEngine(REWARD_MEDIA, { labels: [] });
    const plain = buildEngine({ id: 'plain', labels: [], type: 'episode', reward: null }, { labels: [] });
    try {
      reward.evaluate({ 'child-a': 'active' });
      expect(reward.engine.phase).toBe('unlocked');
      reward.clock.t += 1000; reward.evaluate({ 'child-a': 'cool' });
      expect(reward.engine.phase).toBe('warning');
      plain.evaluate({ 'child-a': 'cool' });
      expect(plain.engine.phase).toBe(null);
    } finally { reward.engine.destroy(); plain.engine.destroy(); }
  });

  it('a lone claimer keeps an unclaimed mat\'s activity metric', () => {
    const { engine, evaluate } = buildEngine(REWARD_MEDIA);
    try {
      evaluate({ 'child-a': 'active' }, {
        equipmentRiderMap: {},
        activityMetricMap: { mat: { online: true, active: true, engaged: true } },
      });
      expect(Object.keys(engine._latestInputs.activityMetricMap)).toEqual(['mat']);
    } finally { engine.destroy(); }
  });

  it('with riders along, an unclaimed mat\'s activity metric is dropped', () => {
    const { engine, evaluate } = buildEngine(REWARD_MEDIA);
    try {
      evaluate({ 'child-a': 'active', 'child-b': 'active' }, {
        equipmentRiderMap: {},
        activityMetricMap: { mat: { online: true, active: true, engaged: true } },
      });
      expect(engine._latestInputs.activityMetricMap).toEqual({});
    } finally { engine.destroy(); }
  });
});
