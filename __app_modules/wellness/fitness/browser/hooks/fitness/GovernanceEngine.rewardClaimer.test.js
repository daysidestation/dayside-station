/**
 * Reward episodes: media carrying `reward: { childId }` is governed whatever
 * its labels, and is governed by the claiming child's heart rate ALONE.
 * Riders along neither help nor hurt — they never unlock, never lock, never
 * count toward `active: all`, and are never picked for a cycle challenge.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { debug } = vi.hoisted(() => ({ debug: vi.fn() }));

vi.mock("../../../../../../frontend/src/lib/logging/Logger.js", () => {
  const noop = () => {};
  const logger = { child: () => logger, debug, info: noop, warn: noop, error: noop, sampled: noop };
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

function buildEngine(media, { catalog = [] } = {}) {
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
    { governed_labels: ['exercise'], grace_period_seconds: 30 },
    [{ id: 'default', name: 'default', minParticipants: 1, baseRequirement: { active: 'all' }, challenges: [] }],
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
  beforeEach(() => debug.mockClear());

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

  it('claimer absent, rider present -> the governed no-participant state, never unlocked', () => {
    const reference = buildEngine(LABELLED_MEDIA);
    const reward = buildEngine(REWARD_MEDIA);
    try {
      reference.evaluate({});
      reward.evaluate({ 'child-b': 'active' });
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
});
