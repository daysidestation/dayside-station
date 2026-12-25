import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bootstrapLifeplan } from './composition.mjs';

const created = [];
afterAll(() => { for (const dir of created) fs.rmSync(dir, { recursive: true, force: true }); });

function tmpUsers() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'life-review-boot-'));
  created.push(base);
  fs.mkdirSync(path.join(base, 'member'), { recursive: true });
  return base;
}
// A review id is 32 lowercase hex characters. This one is plainly made up.
const REVIEW_ID = 'a'.repeat(32);
const PROFILES = new Map([['member', { username: 'member' }], ['casey', {}]]);
const userService = { getProfile: (name) => PROFILES.get(name) ?? null };
const aggregator = {
  getAvailableSources: () => ['calendar'],
  aggregateRange: async () => ({ days: { '2025-08-10': { sources: { calendar: [{ summary: 'Garden club' }] } } } }),
};
const lines = () => {
  const written = [];
  const logger = {
    debug: () => {}, info: (event, data) => written.push({ level: 'info', event, data }),
    warn: (event, data) => written.push({ level: 'warn', event, data }),
    error: (event, data) => written.push({ level: 'error', event, data }),
    child: () => logger,
  };
  return { logger, written };
};

function boot(over = {}) {
  const dataPath = over.dataPath ?? tmpUsers();
  const result = bootstrapLifeplan({
    dataPath, aggregator, userService, logger: null,
    listUserProfiles: () => PROFILES,
    reviewIdFactory: () => REVIEW_ID,
    reviewRandom: () => 0.5,
    clock: { now: () => new Date('2026-06-01T18:00:00Z') },
    ...over,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const sub = req.get('x-test-sub');
    if (sub) req.user = { sub, sid: 'session-1' };
    next();
  });
  app.use('/life', result.router);
  return { result, dataPath, http: request(app) };
}
const PERIOD = { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' };

describe('Review wiring in bootstrapLifeplan', () => {
  it('mounts review routes that write under the signed-in account directory', async () => {
    const { http, dataPath } = boot();
    await http.get('/life/reviews').expect(401);
    const created = await http.post('/life/reviews').set('x-test-sub', 'member')
      .send({ question: 'When did the garden do well?', period: PERIOD }).expect(201);
    expect(created.body.review.id).toBe(REVIEW_ID);
    expect(fs.readdirSync(path.join(dataPath, 'member', 'life', 'reviews'))).toEqual([`${REVIEW_ID}.yml`]);
    const listed = await http.get('/life/reviews?username=casey').set('x-test-sub', 'member').expect(200);
    expect(listed.body.reviews.map((row) => row.id)).toEqual([REVIEW_ID]);
  });

  it('answers 404 to an account with no profile and writes no directory for it', async () => {
    const { http, dataPath } = boot();
    await http.get('/life/reviews').set('x-test-sub', 'nobody').expect(404, { error: 'not_found' });
    await http.post('/life/reviews').set('x-test-sub', '..').send({ question: 'q', period: PERIOD }).expect(404);
    expect(fs.existsSync(path.join(dataPath, 'nobody'))).toBe(false);
    expect(fs.existsSync(path.join(dataPath, 'member', 'life'))).toBe(false);
  });

  it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty'])(
    'answers 404 to the account name %s when the profile lookup is a plain property read', async (name) => {
      const profiles = { member: { username: 'member' } };
      const { http, dataPath } = boot({ userService: { getProfile: (key) => profiles[key] ?? null } });
      await http.get('/life/reviews').set('x-test-sub', name).expect(404, { error: 'not_found' });
      await http.post('/life/reviews').set('x-test-sub', name)
        .send({ question: 'When did the garden do well?', period: PERIOD }).expect(404, { error: 'not_found' });
      expect(fs.existsSync(path.join(dataPath, name))).toBe(false);
      await http.get('/life/reviews').set('x-test-sub', 'member').expect(200, { reviews: [] });
    },
  );

  it('answers 404 to an account the profile listing holds but the user directory does not', async () => {
    const { http } = boot({ userService: { getProfile: (key) => (key === 'member' ? { username: 'member' } : null) } });
    await http.get('/life/reviews').set('x-test-sub', 'casey').expect(404, { error: 'not_found' });
  });

  it('does not mount review routes when a profile username differs from its directory, and logs one line', async () => {
    const { logger, written } = lines();
    const { http } = boot({
      logger,
      listUserProfiles: () => new Map([['member', { username: 'member' }], ['robin', { username: 'someone-else' }]]),
    });
    await http.get('/life/reviews').set('x-test-sub', 'member').expect(404);
    await http.post('/life/reviews').set('x-test-sub', 'member').send({ question: 'q', period: PERIOD }).expect(404);
    const refusals = written.filter((line) => line.event === 'life.review.not-mounted');
    expect(refusals).toEqual([{
      level: 'error', event: 'life.review.not-mounted',
      data: { reason: 'profile_identity_mismatch', count: 1, directories: ['robin'] },
    }]);
    expect(JSON.stringify(written)).not.toContain('someone-else');
  });

  it('does not mount review routes when the host gives no profile listing', async () => {
    const { logger, written } = lines();
    const { http } = boot({ logger, listUserProfiles: undefined });
    await http.get('/life/reviews').set('x-test-sub', 'member').expect(404);
    expect(written.filter((line) => line.event === 'life.review.not-mounted').map((line) => line.data.reason))
      .toEqual(['no_profile_listing']);
  });

  it('falls back to the spread draw when the review gateway never answers', async () => {
    const reviewDecisionGateway = { isConfigured: () => true, evaluate: vi.fn(() => new Promise(() => {})) };
    const reviewTimers = { set: vi.fn((fire) => { fire(); return 'handle'; }), clear: vi.fn() };
    const { http } = boot({ reviewDecisionGateway, reviewTimers });
    const as = (path, body) => http.post(path).set('x-test-sub', 'member').send(body);
    const made = (await as('/life/reviews', { question: 'When did the garden do well?', period: PERIOD }).expect(201)).body.review;
    const saved = (await as('/life/reviews/save', { id: made.id, revision: 1, memory: ['The tomatoes.'] }).expect(200)).body.review;
    const loaded = (await as('/life/reviews/moments', { id: made.id, revision: saved.revision }).expect(200)).body;
    expect(loaded.ranking).toBe('fallback');
    expect(reviewDecisionGateway.evaluate).toHaveBeenCalledTimes(1);
    expect(reviewTimers.set).toHaveBeenCalledWith(expect.any(Function), 5000);
    expect(reviewTimers.clear).toHaveBeenCalledWith('handle');
  });

  it('keeps the review service out of the services it hands to agents', () => {
    const { result } = boot();
    expect(Object.keys(result).sort()).toEqual(['ceremonyScheduler', 'container', 'router', 'services']);
    expect(Object.keys(result.services).some((name) => /review/i.test(name))).toBe(false);
  });

  it('ranks through the review gateway and offers notes to the Notes owner', async () => {
    const reviewDecisionGateway = {
      isConfigured: () => true,
      evaluate: vi.fn(async (_state, questions) => ({
        model: 'ranker-1',
        answers: Object.fromEntries(Object.keys(questions).map((key) => [key, { type: 'yesNo', probability: 0.7 }])),
      })),
    };
    const adapter = {
      listNotebooks: vi.fn(async () => [{ id: 'nb1', parentId: null, title: 'Resonance' }]),
      listNotes: vi.fn(async () => [{ id: 'n1', notebookId: 'nb1', title: 'What the garden taught me', createdAt: Date.parse('2025-07-04T12:00:00Z') }]),
    };
    const { http } = boot({ reviewDecisionGateway, reviewNotes: { repository: adapter, owner: 'member', notebookTitle: 'Resonance' } });
    const as = (path, body) => http.post(path).set('x-test-sub', 'member').send(body);
    const made = (await as('/life/reviews', { question: 'When did the garden do well?', period: PERIOD }).expect(201)).body.review;
    const saved = (await as('/life/reviews/save', { id: made.id, revision: 1, memory: ['The tomatoes.'] }).expect(200)).body.review;
    const loaded = (await as('/life/reviews/moments', { id: made.id, revision: saved.revision }).expect(200)).body;
    expect(loaded.notes).toEqual({ offered: true });
    expect(loaded.ranking).toBe('model');
    expect(loaded.review.materials.map((m) => m.ref.context).sort()).toEqual(['lifelog', 'notes']);
    expect(reviewDecisionGateway.evaluate).toHaveBeenCalledTimes(1);
    expect(reviewDecisionGateway.evaluate.mock.calls[0][2]).toEqual({ timeout: 5000 });
  });
});
