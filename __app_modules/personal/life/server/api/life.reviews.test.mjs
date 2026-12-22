import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lines } = vi.hoisted(() => ({ lines: [] }));
vi.mock('#system/logging/logger.mjs', async (importOriginal) => {
  const createLogger = () => {
    const logger = {
      debug: () => {},
      info: (event, data) => lines.push({ event, data }),
      warn: (event, data) => lines.push({ event, data }),
      error: (event, data) => lines.push({ event, data }),
      child: () => logger,
    };
    return logger;
  };
  // Every other export stays real; only the logger factory is replaced.
  return { ...(await importOriginal()), createLogger };
});

import createLifeRouter from './life.mjs';

const lifeApi = {
  resolveUsername: (explicit) => explicit || 'head',
  isKnownUser: (username) => username === 'head',
  user: (username) => ({ username, displayName: username }),
  roster: () => [],
  health: () => ({ status: 'ok', checks: {} }),
};

function setup(reviewRouter) {
  const app = express();
  app.use(express.json());
  app.use('/life', createLifeRouter({
    lifeApi, lifePlanOperations: {}, alignmentService: {}, driftService: {}, reviewRouter,
  }));
  return request(app);
}
const stubReviewRouter = () => {
  const router = express.Router();
  router.use((req, res) => res.json({ reached: true, lifeUsername: req.lifeUsername ?? null }));
  return router;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => { lines.length = 0; });

describe('review router on the Life router', () => {
  it('runs ahead of the username middleware: an unknown username has no effect', async () => {
    const http = setup(stubReviewRouter());
    await http.get('/life/reviews?username=nobody').expect(200, { reached: true, lifeUsername: null });
    await http.post('/life/reviews/load?username=nobody').send({ id: 'aaa111' })
      .expect(200, { reached: true, lifeUsername: null });
    // The same unknown name is refused on an ordinary Life route.
    await http.get('/life/user?username=nobody').expect(404);
  });

  it('runs ahead of the request logger: a review request writes no Life request line', async () => {
    const http = setup(stubReviewRouter());
    await http.post('/life/reviews/save').send({ id: 'aaa111', revision: 1, memory: ['The tomatoes.'] }).expect(200);
    await http.get('/life/user').expect(200);
    await settle();
    const requests = lines.filter((line) => line.event === 'life.api.request');
    expect(requests.map((line) => line.data.path)).toEqual(['/life/user']);
    expect(JSON.stringify(lines)).not.toContain('aaa111');
    expect(JSON.stringify(lines)).not.toContain('tomatoes');
  });

  it('answers 404 on every review path when no review router is mounted', async () => {
    const http = setup(null);
    await http.get('/life/reviews').expect(404);
    await http.get('/life/reviews/due').expect(404);
    for (const path of ['', '/load', '/save', '/moments', '/seal', '/followup']) {
      await http.post(`/life/reviews${path}`).send({ id: 'aaa111', revision: 1 }).expect(404);
    }
  });
});
