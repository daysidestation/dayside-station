import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRewardEpisodeGate, createRewardEpisodeCatalog, composeRewardEpisodes } from './rewardEpisodes.mjs';

const NOW = Date.UTC(2026, 11, 16, 17);
const HOUR = 3600_000;
const item = (over = {}) => ({
  decision: 'granted', degraded: false, basisState: 'satisfied', reasons: [],
  period: { kind: 'interval', id: 'school-day:2026-12-16', startsAt: NOW - HOUR, endsAt: NOW + HOUR },
  validUntil: NOW + HOUR,
  ...over,
});

describe('reward-episode gate port', () => {
  const ask = (gate) => gate({ householdId: 'h', childId: 'child-a', capabilityId: 'fitness.reward-episode', nowMs: NOW });

  it('reads the current entitlement for the learner and dates it by school day', async () => {
    const stateGates = { getCurrentEntitlements: vi.fn(async () => ({ items: [item()] })) };
    const out = await ask(createRewardEpisodeGate({ stateGates }));
    expect(stateGates.getCurrentEntitlements).toHaveBeenCalledWith('h', { capabilityId: 'fitness.reward-episode', subjectKind: 'learner', subjectId: 'child-a' });
    expect(out).toEqual({ granted: true, degraded: false, basisState: 'satisfied', schoolDay: '2026-12-16', periodEndsAt: NOW + HOUR, reasons: [] });
  });

  it('reports a denied or degraded current item as such', async () => {
    const denied = { getCurrentEntitlements: async () => ({ items: [item({ decision: 'denied', basisState: 'unsatisfied' })] }) };
    expect(await ask(createRewardEpisodeGate({ stateGates: denied }))).toMatchObject({ granted: false, basisState: 'unsatisfied' });
    const degraded = { getCurrentEntitlements: async () => ({ items: [item({ degraded: true, basisState: 'indeterminate' })] }) };
    expect(await ask(createRewardEpisodeGate({ stateGates: degraded }))).toMatchObject({ granted: true, degraded: true, basisState: 'indeterminate' });
  });

  it('is null when no item is current (period or validUntil past, period not started)', async () => {
    for (const items of [
      [],
      [item({ period: { id: 'school-day:2026-12-15', startsAt: NOW - 3 * HOUR, endsAt: NOW - HOUR } })],
      [item({ period: { id: 'school-day:2026-12-17', startsAt: NOW + HOUR, endsAt: NOW + 3 * HOUR } })],
      [item({ validUntil: NOW - 1 })],
    ]) {
      const gate = createRewardEpisodeGate({ stateGates: { getCurrentEntitlements: async () => ({ items }) } });
      expect(await ask(gate)).toBeNull();
    }
  });

  it('prefers a not-cleanly-granted current item when several are current (fail closed)', async () => {
    const stateGates = { getCurrentEntitlements: async () => ({ items: [item(), item({ decision: 'denied', basisState: 'unsatisfied' })] }) };
    expect(await ask(createRewardEpisodeGate({ stateGates }))).toMatchObject({ granted: false });
  });

  it('is null when the only current item is not a school-day interval', async () => {
    const stateGates = { getCurrentEntitlements: async () => ({ items: [item({ period: { kind: 'interval', id: 'week:2026-51', startsAt: NOW - HOUR, endsAt: NOW + HOUR } })] }) };
    expect(await ask(createRewardEpisodeGate({ stateGates }))).toBeNull();
  });

  it('decides on the school-day item only, ignoring approvals and fitness-week periods (live shape)', async () => {
    const notSchoolDay = { decision: 'denied', degraded: true, basisState: 'indeterminate', reasons: ['CLAIM_MISSING'] };
    const items = [
      item({ ...notSchoolDay, period: { kind: 'current', id: 'approvals-current', startsAt: NOW - 24 * HOUR }, validUntil: null }),
      item({ ...notSchoolDay, period: { kind: 'interval', id: 'fitness-week:2026-12-14:2026-12-20', startsAt: NOW - 48 * HOUR, endsAt: NOW + 96 * HOUR } }),
      item(),
    ];
    const gate = createRewardEpisodeGate({ stateGates: { getCurrentEntitlements: async () => ({ items }) } });
    expect(await ask(gate)).toEqual({ granted: true, degraded: false, basisState: 'satisfied', schoolDay: '2026-12-16', periodEndsAt: NOW + HOUR, reasons: [] });
  });

  it('warns and re-throws when State Gates throws (an outage, not not-earned); null when State Gates is absent', async () => {
    const logger = { warn: vi.fn() };
    const gate = createRewardEpisodeGate({ stateGates: { getCurrentEntitlements: async () => { throw new Error('down'); } }, logger });
    await expect(ask(gate)).rejects.toThrow('down');
    expect(logger.warn).toHaveBeenCalledWith('fitness.reward_episode.gate_read_failed', expect.objectContaining({ childId: 'child-a', error: 'down' }));
    expect(await ask(createRewardEpisodeGate({ stateGates: null }))).toBeNull();
  });
});

describe('reward-episode catalog port', () => {
  const playable = (id, season, episode, extra = {}) => ({
    id, title: `T ${id}`, thumbnail: `/thumb/${id}`, duration: 600, metadata: { parentIndex: season, itemIndex: episode }, ...extra,
  });

  it('adapts a show\'s playable episodes', async () => {
    const fitnessPlayableService = { getPlayableEpisodes: vi.fn(async () => ({ items: [playable('cat:e1', 1, 2)] })) };
    const catalog = createRewardEpisodeCatalog({ fitnessPlayableService, contentCatalog: null });
    expect(await catalog.listShowEpisodes('cat:show-1')).toEqual([
      { id: 'cat:e1', title: 'T cat:e1', thumbnail: '/thumb/cat:e1', duration: 600, seasonIndex: 1, episodeIndex: 2 },
    ]);
    expect(fitnessPlayableService.getPlayableEpisodes).toHaveBeenCalledWith('cat:show-1');
  });

  it('adapts a single item, null when missing', async () => {
    const contentCatalog = { getItem: vi.fn(async (id) => (id === 'cat:x1' ? playable('cat:x1', undefined, undefined, { metadata: {} }) : null)) };
    const catalog = createRewardEpisodeCatalog({ fitnessPlayableService: {}, contentCatalog });
    expect(await catalog.getEpisode('cat:x1')).toEqual({
      id: 'cat:x1', title: 'T cat:x1', thumbnail: '/thumb/cat:x1', duration: 600, seasonIndex: null, episodeIndex: null,
    });
    expect(await catalog.getEpisode('cat:nope')).toBeNull();
  });

  it('throws (catalog unavailable) when there is no content catalog', async () => {
    const catalog = createRewardEpisodeCatalog({ fitnessPlayableService: {}, contentCatalog: null });
    await expect(catalog.getEpisode('cat:x1')).rejects.toThrow();
  });
});

describe('composeRewardEpisodes', () => {
  const REWARD = { sets: [{ id: 'cartoons', pick: 'free_pick', sources: [{ episodes: ['cat:x1'] }] }] };
  const compose = (over = {}) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'reward-compose-'));
    const relay = { listeners: [], onMatched(fn) { this.listeners.push(fn); return () => {}; } };
    const out = composeRewardEpisodes({
      configService: { getHouseholdPath: () => dir },
      fitnessConfigService: { getPublicConfig: vi.fn(() => ({ reward_episodes: REWARD })) },
      fitnessPlayableService: { getPlayableEpisodes: async () => ({ items: [] }) },
      contentCatalog: { getItem: async () => null },
      identityRelay: relay,
      householdId: 'h',
      logger: { info() {}, warn() {} },
      ...over,
    });
    const app = express();
    app.use(express.json());
    app.use('/reward-episodes', out.router);
    return { ...out, relay, app, dir };
  };

  it('registers one scan listener on the identity relay that verifies an open intent', async () => {
    const c = compose();
    try {
      expect(c.relay.listeners).toHaveLength(1);
      const { body } = await request(c.app).post('/reward-episodes/child-a/scan').send({}).expect(200);
      expect(typeof body.intentId).toBe('string');
      expect(c.relay.listeners[0]({ userId: 'child-a', at: Date.now() })).toBe(true);
      expect(c.relay.listeners[0]({ userId: 'child-z' })).toBe(true); // wrong child while an intent is open
    } finally { rmSync(c.dir, { recursive: true, force: true }); }
  });

  it('fails closed without State Gates: every child is locked', async () => {
    const c = compose({ stateGates: null });
    try {
      const { body } = await request(c.app).get('/reward-episodes').query({ childIds: 'child-a' }).expect(200);
      expect(body).toEqual([{ childId: 'child-a', state: 'locked', reason: 'not-earned', schoolDay: null }]);
    } finally { rmSync(c.dir, { recursive: true, force: true }); }
  });

  it('is available when State Gates grants the current school day', async () => {
    const now = Date.now();
    const stateGates = { getCurrentEntitlements: async () => ({ items: [item({
      period: { kind: 'interval', id: 'school-day:2026-12-16', startsAt: now - HOUR, endsAt: now + HOUR }, validUntil: now + HOUR,
    })] }) };
    const c = compose({ stateGates });
    try {
      const { body } = await request(c.app).get('/reward-episodes').query({ childIds: 'child-a' }).expect(200);
      expect(body).toEqual([{ childId: 'child-a', state: 'available', schoolDay: '2026-12-16' }]);
    } finally { rmSync(c.dir, { recursive: true, force: true }); }
  });

  it('a State Gates outage reads indeterminate and the claim still fails closed', async () => {
    const stateGates = { getCurrentEntitlements: async () => { throw new Error('gates down'); } };
    const c = compose({ stateGates });
    try {
      const { body } = await request(c.app).get('/reward-episodes').query({ childIds: 'child-a' }).expect(200);
      expect(body).toEqual([{ childId: 'child-a', state: 'locked', reason: 'indeterminate', schoolDay: null }]);
      const { body: scan } = await request(c.app).post('/reward-episodes/child-a/scan').send({}).expect(200);
      c.relay.listeners[0]({ userId: 'child-a', at: Date.now() });
      const res = await request(c.app).post('/reward-episodes/child-a/claim')
        .send({ intentId: scan.intentId, setId: 'cartoons', episodeId: 'cat:x1' }).expect(403);
      expect(res.body).toEqual({ error: 'not-earned' });
    } finally { rmSync(c.dir, { recursive: true, force: true }); }
  });

  it('a malformed reward_episodes config answers 500 config-invalid', async () => {
    const logger = { info() {}, warn() {}, error: vi.fn() };
    const c = compose({ fitnessConfigService: { getPublicConfig: () => ({ reward_episodes: { sets: 'nope' } }) }, logger });
    try {
      const res = await request(c.app).get('/reward-episodes/child-a/options').expect(500);
      expect(res.body).toEqual({ error: 'config-invalid' });
      expect(logger.error).toHaveBeenCalledWith('fitness.reward_episode.config_invalid', expect.objectContaining({ error: expect.stringContaining('sets') }));
    } finally { rmSync(c.dir, { recursive: true, force: true }); }
  });
});
