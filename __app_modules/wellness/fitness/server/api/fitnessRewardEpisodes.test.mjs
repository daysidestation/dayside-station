import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { RewardError } from '../application/RewardEpisodeService.mjs';
import { createFitnessRewardEpisodesRouter } from './fitnessRewardEpisodes.mjs';

const H = 'test-household';

describe('reward-episodes router', () => {
  let service;
  let app;
  let logger;

  beforeEach(() => {
    service = {
      status: vi.fn(async ({ childIds }) => childIds.map((childId) => ({ childId, state: 'available', schoolDay: '2026-12-16' }))),
      options: vi.fn(async () => ({ sets: [{ id: 'cartoons', label: 'Cartoons', pick: 'free_pick', episodes: [] }] })),
      openScan: vi.fn(async () => ({ intentId: 'intent-1', expiresAt: 123 })),
      claim: vi.fn(async ({ childId, episodeId }) => ({ claim: { childId, episodeId } })),
      resume: vi.fn(async ({ childId }) => ({ claim: { childId, episodeId: 'cat:e1' } })),
      complete: vi.fn(async () => ({ completed: true })),
    };
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    app = express();
    app.use(express.json());
    app.use('/reward-episodes', createFitnessRewardEpisodesRouter({ service, householdId: H, logger }));
  });

  it('GET / maps childIds to status (trimmed, no-store)', async () => {
    const res = await request(app).get('/reward-episodes').query({ childIds: ' child-a , child-b ' }).expect(200);
    expect(service.status).toHaveBeenCalledWith({ householdId: H, childIds: ['child-a', 'child-b'] });
    expect(res.body).toEqual([
      { childId: 'child-a', state: 'available', schoolDay: '2026-12-16' },
      { childId: 'child-b', state: 'available', schoolDay: '2026-12-16' },
    ]);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET / rejects missing, malformed or too many childIds with 400', async () => {
    await request(app).get('/reward-episodes').expect(400);
    await request(app).get('/reward-episodes').query({ childIds: '' }).expect(400);
    await request(app).get('/reward-episodes').query({ childIds: 'child-a,../etc' }).expect(400);
    await request(app).get('/reward-episodes').query({ childIds: 'a'.repeat(65) }).expect(400);
    const many = Array.from({ length: 21 }, (_, i) => `c${i}`).join(',');
    await request(app).get('/reward-episodes').query({ childIds: many }).expect(400);
    await request(app).get('/reward-episodes?childIds=a&childIds=b').expect(400);
    expect(service.status).not.toHaveBeenCalled();
  });

  it('GET /:childId/options maps to options', async () => {
    const res = await request(app).get('/reward-episodes/child-a/options').expect(200);
    expect(service.options).toHaveBeenCalledWith({ householdId: H, childId: 'child-a' });
    expect(res.body.sets[0].id).toBe('cartoons');
  });

  it('rejects a malformed :childId with 400', async () => {
    await request(app).get('/reward-episodes/bad%20id/options').expect(400);
    expect(service.options).not.toHaveBeenCalled();
  });

  it('POST /:childId/scan maps to openScan', async () => {
    const res = await request(app).post('/reward-episodes/child-a/scan').send({}).expect(200);
    expect(service.openScan).toHaveBeenCalledWith({ householdId: H, childId: 'child-a' });
    expect(res.body).toEqual({ intentId: 'intent-1', expiresAt: 123 });
  });

  it('POST /:childId/claim maps to claim', async () => {
    const res = await request(app).post('/reward-episodes/child-a/claim')
      .send({ intentId: 'intent-1', setId: 'cartoons', episodeId: 'cat:e1' }).expect(200);
    expect(service.claim).toHaveBeenCalledWith({ householdId: H, childId: 'child-a', intentId: 'intent-1', setId: 'cartoons', episodeId: 'cat:e1' });
    expect(res.body).toEqual({ claim: { childId: 'child-a', episodeId: 'cat:e1' } });
  });

  it('POST /:childId/claim without an intentId (or with bad types) is 400', async () => {
    await request(app).post('/reward-episodes/child-a/claim').send({ setId: 'cartoons', episodeId: 'cat:e1' }).expect(400);
    await request(app).post('/reward-episodes/child-a/claim').send({ intentId: '', setId: 'cartoons', episodeId: 'cat:e1' }).expect(400);
    await request(app).post('/reward-episodes/child-a/claim').send({ intentId: 'i', setId: 5, episodeId: 'cat:e1' }).expect(400);
    await request(app).post('/reward-episodes/child-a/claim').send({ intentId: 'i', setId: 'cartoons' }).expect(400);
    expect(service.claim).not.toHaveBeenCalled();
  });

  it('POST /:childId/resume maps to resume, 400 without intentId', async () => {
    const res = await request(app).post('/reward-episodes/child-a/resume').send({ intentId: 'intent-1' }).expect(200);
    expect(service.resume).toHaveBeenCalledWith({ householdId: H, childId: 'child-a', intentId: 'intent-1' });
    expect(res.body.claim.episodeId).toBe('cat:e1');
    await request(app).post('/reward-episodes/child-a/resume').send({}).expect(400);
    expect(service.resume).toHaveBeenCalledTimes(1);
  });

  it('POST /:childId/complete maps to complete and answers 204', async () => {
    const res = await request(app).post('/reward-episodes/child-a/complete').send({ episodeId: 'cat:e1', percent: 92.5 }).expect(204);
    expect(res.text).toBe('');
    expect(service.complete).toHaveBeenCalledWith({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 92.5 });
  });

  it('POST /:childId/complete validates episodeId and percent', async () => {
    for (const body of [
      { percent: 95 },
      { episodeId: '', percent: 95 },
      { episodeId: 'cat:e1' },
      { episodeId: 'cat:e1', percent: '95' },
      { episodeId: 'cat:e1', percent: -1 },
      { episodeId: 'cat:e1', percent: 101 },
      { episodeId: 'cat:e1', percent: null },
    ]) {
      await request(app).post('/reward-episodes/child-a/complete').send(body).expect(400);
    }
    expect(service.complete).not.toHaveBeenCalled();
  });

  it('maps RewardError to its status, code and extra', async () => {
    const claim = { childId: 'child-a', episodeId: 'cat:e1' };
    service.claim.mockRejectedValueOnce(new RewardError('already-claimed', 409, { claim }));
    const res = await request(app).post('/reward-episodes/child-a/claim')
      .send({ intentId: 'intent-1', setId: 'cartoons', episodeId: 'cat:e2' }).expect(409);
    expect(res.body).toEqual({ error: 'already-claimed', claim });

    service.resume.mockRejectedValueOnce(new RewardError('nothing-to-resume', 404));
    const r2 = await request(app).post('/reward-episodes/child-a/resume').send({ intentId: 'x' }).expect(404);
    expect(r2.body).toEqual({ error: 'nothing-to-resume' });
  });

  it('answers 400 for bad input with a generic body naming the field', async () => {
    const res = await request(app).post('/reward-episodes/child-a/claim').send({ setId: 'cartoons', episodeId: 'cat:e1' }).expect(400);
    expect(res.body).toEqual({ error: 'invalid-input', field: 'intentId' });
    const r2 = await request(app).get('/reward-episodes').query({ childIds: 'a,../x' }).expect(400);
    expect(r2.body).toEqual({ error: 'invalid-input', field: 'childIds' });
  });

  it('maps config-invalid to 500 with no internal message', async () => {
    service.options.mockRejectedValueOnce(new RewardError('config-invalid', 500));
    const res = await request(app).get('/reward-episodes/child-a/options').expect(500);
    expect(res.body).toEqual({ error: 'config-invalid' });
  });

  it('maps any other error (including a service TypeError) to 500 internal, logged at error', async () => {
    service.options.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'x')"));
    const res = await request(app).get('/reward-episodes/child-a/options').expect(500);
    expect(res.body).toEqual({ error: 'internal' });
    expect(JSON.stringify(res.body)).not.toContain('Cannot read');
    expect(logger.error).toHaveBeenCalledWith('fitness.reward_episode.http_error', expect.objectContaining({ error: expect.stringContaining('Cannot read') }));
    service.status.mockRejectedValueOnce(new Error('disk'));
    expect((await request(app).get('/reward-episodes').query({ childIds: 'child-a' }).expect(500)).body).toEqual({ error: 'internal' });
  });
});
