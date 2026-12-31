// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import * as router from './weekly-review.mjs';

const create = router.default ?? router.createWeeklyReviewRouter;

describe('weekly review failures', () => {
  it('returns no server detail with a server fault', async () => {
    const fail = async () => { throw new Error('ENOENT: /srv/household/reviews/x.webm'); };
    const app = express();
    app.use(express.json());
    app.use('/weekly', create({
      weeklyReviewService: { bootstrap: fail, listDrafts: fail, finalizeDraft: fail, discardDraft: fail },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    for (const call of [
      request(app).get('/weekly/recording/drafts?week=2026-01-04'),
      request(app).post('/weekly/recording/finalize').send({ sessionId: 's', week: '2026-01-04' }),
      request(app).delete('/weekly/recording/drafts/s?week=2026-01-04'),
    ]) {
      const res = await call;
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ ok: false, error: 'Weekly review unavailable' });
    }
  });
});
