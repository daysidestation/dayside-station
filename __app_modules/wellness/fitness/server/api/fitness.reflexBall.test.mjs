import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createFitnessRouter } from './fitness.mjs';

const coded = (code) => Object.assign(new Error(code.toLowerCase()), { code });

function app({ identity = null, scanWindows = null } = {}) {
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
    review: async (household) => { calls.push(['review', household]); return { runs: [{ run_id: 'rb-x' }], bests: [{ run_id: 'rb-b' }] }; },
    isVisible: (record) => record?.verification?.status !== 'void',
    void: async (id, by, household) => { calls.push(['void', id, by, household]); if (id === 'missing') throw coded('NOT_FOUND'); return { run: { id }, verification: { status: 'void', voided_by: by } }; },
    verify: async (id, by, household) => { calls.push(['verify', id, by, household]); if (id === 'missing') throw coded('NOT_FOUND'); return { run: { id }, verification: { status: 'verified', verified_by: by } }; },
  };
  const server = express();
  server.use(express.json());
  if (identity) server.use((req, _res, next) => { req.authIdentity = identity; next(); });
  server.use('/api/fitness', createFitnessRouter({ reflexBallRuns, reflexBallScanWindows: scanWindows, defaultHouseholdId: 'home', logger: { error() {}, info() {} } }));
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
    const review = (await request(server).get('/api/fitness/reflex-ball/review')).body;
    expect(review.runs).toEqual([{ run_id: 'rb-x' }]);
    expect(review.bests).toEqual([{ run_id: 'rb-b' }]);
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

  it('a parent voids a run, recorded with who voided it', async () => {
    const server = app({ identity: { membership: { storageKey: 'parent-a', roles: ['admin'] } } });
    const res = await request(server).post('/api/fitness/reflex-ball/review/rb-x/void').send({});
    expect(res.status).toBe(200);
    expect(res.body.record.verification).toMatchObject({ status: 'void', voided_by: 'parent-a' });
    expect((await request(server).post('/api/fitness/reflex-ball/review/missing/void').send({})).status).toBe(404);
  });

  it('a hidden run is not served by id, except to a grown-up', async () => {
    const hidden = { run: { id: 'rb-h' }, rider: { user_id: 'player-a' }, verification: { status: 'void' } };
    const kiosk = app();
    await request(kiosk).post('/api/fitness/reflex-ball/runs').send({ record: hidden });
    expect((await request(kiosk).get('/api/fitness/reflex-ball/runs/rb-h')).status).toBe(404);
    const owner = app({ identity: { membership: { storageKey: 'player-a', roles: [] } } });
    await request(owner).post('/api/fitness/reflex-ball/runs').send({ record: hidden });
    expect((await request(owner).get('/api/fitness/reflex-ball/runs/rb-h')).status).toBe(404);
    const parent = app({ identity: { membership: { storageKey: 'parent-a', roles: ['admin'] } } });
    await request(parent).post('/api/fitness/reflex-ball/runs').send({ record: hidden });
    expect((await request(parent).get('/api/fitness/reflex-ball/runs/rb-h')).status).toBe(200);
  });

  it('opens, refreshes and closes the picker\'s scan window', async () => {
    const opened = [];
    const closed = [];
    const scanWindows = { open: (w) => { opened.push(w); return w.clientId === 'bad id' ? null : { expiresAt: 123 }; }, close: (w) => { closed.push(w); return true; } };
    const server = app({ scanWindows });
    const res = await request(server).post('/api/fitness/reflex-ball/scan-window').send({ clientId: 'screen-1', open: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ open: true, expiresAt: 123 });
    expect(opened).toEqual([{ clientId: 'screen-1', householdId: 'home' }]);
    expect((await request(server).post('/api/fitness/reflex-ball/scan-window').send({ clientId: 'bad id', open: true })).status).toBe(400);
    expect((await request(server).post('/api/fitness/reflex-ball/scan-window').send({ clientId: 'screen-1', open: false })).body).toEqual({ open: false });
    expect(closed).toEqual([{ clientId: 'screen-1' }]);
    expect((await request(app()).post('/api/fitness/reflex-ball/scan-window').send({ clientId: 'screen-1', open: true })).status).toBe(503);
  });
});
