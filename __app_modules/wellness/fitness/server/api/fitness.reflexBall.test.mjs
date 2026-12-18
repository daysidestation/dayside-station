import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createFitnessRouter } from './fitness.mjs';

const coded = (code) => Object.assign(new Error(code.toLowerCase()), { code });

function app({ identity = null } = {}) {
  const rows = new Map();
  const calls = [];
  const reflexBallRuns = {
    save: async (record) => {
      if (record?.run?.id === 'bad') throw coded('INVALID_RUN');
      if (record?.run?.id === 'clash') throw coded('RUN_CONFLICT');
      const created = !rows.has(record.run.id); rows.set(record.run.id, record); return { created, record };
    },
    get: async (id) => rows.get(id) ?? null,
    board: async (query, household) => { calls.push(['board', query, household]); return { best: null, todayBest: null, today: [] }; },
    review: async (household) => { calls.push(['review', household]); return [{ run_id: 'rb-x' }]; },
    verify: async (id, by, household) => { calls.push(['verify', id, by, household]); if (id === 'missing') throw coded('NOT_FOUND'); return { run: { id }, verification: { status: 'verified', verified_by: by } }; },
  };
  const server = express();
  server.use(express.json());
  if (identity) server.use((req, _res, next) => { req.authIdentity = identity; next(); });
  server.use('/api/fitness', createFitnessRouter({ reflexBallRuns, defaultHouseholdId: 'home', logger: { error() {}, info() {} } }));
  server.calls = calls;
  return server;
}

describe('Reflex Ball HTTP API', () => {
  it('saves a run (201), repeats as 200, maps invalid to 400 and a clash to 409', async () => {
    const server = app();
    const record = { run: { id: 'rb-1' }, rider: { user_id: 'player-a' } };
    expect((await request(server).post('/api/fitness/reflex-ball/runs').send({ record })).status).toBe(201);
    expect((await request(server).post('/api/fitness/reflex-ball/runs').send({ record })).status).toBe(200);
    expect((await request(server).post('/api/fitness/reflex-ball/runs').send({ record: { run: { id: 'bad' } } })).status).toBe(400);
    expect((await request(server).post('/api/fitness/reflex-ball/runs').send({ record: { run: { id: 'clash' } } })).status).toBe(409);
    expect((await request(server).get('/api/fitness/reflex-ball/runs/rb-1')).body.record).toEqual(record);
    expect((await request(server).get('/api/fitness/reflex-ball/runs/none')).status).toBe(404);
  });

  it('a signed-in person reads only their own run', async () => {
    const server = app({ identity: { membership: { storageKey: 'player-b' } } });
    await request(server).post('/api/fitness/reflex-ball/runs').send({ record: { run: { id: 'rb-1' }, rider: { user_id: 'player-a' } } });
    expect((await request(server).get('/api/fitness/reflex-ball/runs/rb-1')).status).toBe(404);
  });

  it('the board passes the player and the start of their day', async () => {
    const server = app();
    const res = await request(server).get('/api/fitness/reflex-ball/board?userId=player-a&since=2026-12-17T08:00:00.000Z');
    expect(res.status).toBe(200);
    expect(server.calls).toEqual([['board', { userId: 'player-a', since: '2026-12-17T08:00:00.000Z' }, 'home']]);
  });

  it('review lists unverified runs; verify records who verified', async () => {
    const server = app({ identity: { membership: { storageKey: 'parent-a' } } });
    expect((await request(server).get('/api/fitness/reflex-ball/review')).body.runs).toEqual([{ run_id: 'rb-x' }]);
    const res = await request(server).post('/api/fitness/reflex-ball/review/rb-x/verify').send({});
    expect(res.status).toBe(200);
    expect(res.body.record.verification.verified_by).toBe('parent-a');
    expect((await request(server).post('/api/fitness/reflex-ball/review/missing/verify').send({})).status).toBe(404);
  });

  it('answers 503 when the service is not wired', async () => {
    const server = express();
    server.use(express.json());
    server.use('/api/fitness', createFitnessRouter({ defaultHouseholdId: 'home', logger: { error() {}, info() {} } }));
    expect((await request(server).get('/api/fitness/reflex-ball/board')).status).toBe(503);
  });
});
