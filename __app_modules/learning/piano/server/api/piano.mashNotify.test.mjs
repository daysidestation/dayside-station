// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createPianoRouter } from './piano.mjs';
import { withPianoRouterServices } from '../../../../../tests/_lib/pianoRouterDeps.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const appWith = (sendMashNotice) => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano', createPianoRouter(withPianoRouterServices({ pianoContainer: {}, logger, sendMashNotice })));
  return app;
};

describe('piano router: POST /mash-notify', () => {
  it('hands a shaped message to the household notifier', async () => {
    const send = vi.fn(async () => ({ ok: true }));
    const res = await request(appWith(send)).post('/api/v1/piano/mash-notify')
      .send({ learner: 'kid', kind: 'cluster', keys: 11, burst: 2, screen: 'home' });
    expect(res.body).toEqual({ ok: true, sent: true });
    expect(send).toHaveBeenCalledWith({ title: 'Piano key-mashing', message: expect.stringContaining('11 keys at once') });
  });

  it('rejects a body with no learner or a bad kind, and 503s without a notifier', async () => {
    const send = vi.fn();
    expect((await request(appWith(send)).post('/api/v1/piano/mash-notify').send({ kind: 'cluster' })).status).toBe(400);
    expect((await request(appWith(send)).post('/api/v1/piano/mash-notify').send({ learner: 'k', kind: 'x' })).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
    expect((await request(appWith(null)).post('/api/v1/piano/mash-notify').send({ learner: 'k', kind: 'rate' })).status).toBe(503);
  });
});
