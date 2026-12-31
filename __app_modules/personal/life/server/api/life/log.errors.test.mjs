// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import createLogRouter from './log.mjs';

describe('life log failures', () => {
  it('returns no server detail', async () => {
    const fail = async () => { throw new Error('ENOENT: /srv/users/kid/lifelog.yml'); };
    const app = express();
    app.use('/log', createLogRouter({ lifeApi: { range: fail, scope: fail, category: fail, day: fail } }));
    for (const url of ['/log/kid/range?start=2026-01-01&end=2026-01-02', '/log/kid/scope/week', '/log/kid/category/health', '/log/kid/2026-01-01']) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(500);
      expect(res.body, url).toEqual({ error: 'Life log unavailable' });
    }
  });
});
