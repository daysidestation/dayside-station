import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import createReviewRouter from './reviews.mjs';

const OWNER = { ownerKey: 'member', sub: 'member' };
const refusal = (code) => Object.assign(new Error(code), { code });
let service;
let logger;

function setup({ user = { sub: 'member', sid: 'session-1' }, isReviewOwner = () => true } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (user) req.user = user; next(); });
  app.use('/reviews', createReviewRouter({ reviewService: service, isReviewOwner, logger }));
  return request(app);
}

beforeEach(() => {
  service = {
    list: vi.fn(() => [{ id: 'aaa111' }]),
    due: vi.fn(() => true),
    create: vi.fn(() => ({ review: { id: 'aaa111' } })),
    open: vi.fn(async () => ({ review: { id: 'aaa111' }, unavailable: [], notes: { offered: true } })),
    save: vi.fn(() => ({ review: { id: 'aaa111', revision: 3 } })),
    moments: vi.fn(async () => ({ review: { id: 'aaa111' }, shown: 2, ranking: 'model', notes: { offered: true } })),
    seal: vi.fn(() => ({ review: { id: 'aaa111', status: 'sealed' } })),
    followUp: vi.fn(() => ({ review: { id: 'aaa111' } })),
  };
  logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
});

describe('review router', () => {
  it('refuses every route without a signed-in session and calls nothing', async () => {
    const http = setup({ user: null });
    await http.get('/reviews').expect(401);
    await http.get('/reviews/due').expect(401);
    for (const path of ['', '/load', '/save', '/moments', '/seal', '/followup']) {
      await http.post(`/reviews${path}`).send({ id: 'aaa111', revision: 1 }).expect(401);
    }
    await setup({ user: { sub: 'member', sid: null } }).get('/reviews').expect(401);
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });

  it('answers 404 on every route when the account has no profile', async () => {
    const http = setup({ isReviewOwner: () => false });
    await http.get('/reviews').expect(404, { error: 'not_found' });
    await http.post('/reviews/load').send({ id: 'aaa111' }).expect(404, { error: 'not_found' });
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
  });

  it('lists and reports the follow-up indicator for the session account', async () => {
    const http = setup();
    await http.get('/reviews?username=other&personId=other').expect(200, { reviews: [{ id: 'aaa111' }] });
    await http.get('/reviews/due?username=other').expect(200, { due: true });
    expect(service.list).toHaveBeenCalledWith(OWNER);
    expect(service.due).toHaveBeenCalledWith(OWNER);
  });

  it('creates with the question and period only', async () => {
    const period = { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' };
    await setup().post('/reviews')
      .send({ question: 'When did the garden do well?', period, ownerKey: 'other', username: 'other', id: 'chosen-by-client' })
      .expect(201, { review: { id: 'aaa111' } });
    expect(service.create).toHaveBeenCalledWith(OWNER, { question: 'When did the garden do well?', period });
  });

  it('takes the review id from the body on every call that names a review', async () => {
    const http = setup();
    await http.post('/reviews/load').send({ id: 'aaa111', username: 'other' }).expect(200);
    expect(service.open).toHaveBeenCalledWith(OWNER, { id: 'aaa111' });

    await http.post('/reviews/save')
      .send({ id: 'aaa111', revision: 2, cursor: 3, memory: ['m'], ownerKey: 'other', status: 'sealed', revisionOverride: 9 })
      .expect(200, { review: { id: 'aaa111', revision: 3 } });
    expect(service.save).toHaveBeenCalledWith(OWNER, { id: 'aaa111', revision: 2, patch: { cursor: 3, memory: ['m'] } });

    await http.post('/reviews/moments').send({ id: 'aaa111', revision: 2 }).expect(200);
    expect(service.moments).toHaveBeenCalledWith(OWNER, { id: 'aaa111', revision: 2 });

    await http.post('/reviews/seal').send({ id: 'aaa111', revision: 2 }).expect(200);
    expect(service.seal).toHaveBeenCalledWith(OWNER, { id: 'aaa111', revision: 2 });

    await http.post('/reviews/followup')
      .send({ id: 'aaa111', revision: 4, saw: 's', affectedDay: 'a', worthIt: 'yes', worthItNote: 'n', extra: 'x' })
      .expect(200);
    expect(service.followUp).toHaveBeenCalledWith(OWNER, {
      id: 'aaa111', revision: 4, answers: { saw: 's', affectedDay: 'a', worthIt: 'yes', worthItNote: 'n' },
    });
  });

  it('has no route with a review id in the path', async () => {
    const http = setup();
    await http.get('/reviews/aaa111').expect(404);
    await http.post('/reviews/aaa111/save').send({ revision: 1 }).expect(404);
    await http.delete('/reviews/aaa111').expect(404);
    expect(service.open).not.toHaveBeenCalled();
    expect(service.save).not.toHaveBeenCalled();
  });

  it('gives one 404 for an id that does not exist, belongs to someone else, or is not a safe name', async () => {
    const http = setup();
    for (const code of ['not_found', 'invalid_segment']) {
      service.open.mockRejectedValueOnce(refusal(code));
      await http.post('/reviews/load').send({ id: 'zzz999' }).expect(404, { error: 'not_found' });
    }
  });

  it.each([
    ['stale_revision', 409], ['sealed', 409], ['frozen', 409], ['baseline_required', 409],
    ['not_sealed', 409], ['followup_done', 409], ['not_due', 409], ['load_limit', 409], ['review_limit', 409], ['invalid', 400],
  ])('maps the refusal %s to %s', async (code, status) => {
    service.save.mockImplementationOnce(() => { throw refusal(code); });
    await setup().post('/reviews/save').send({ id: 'aaa111', revision: 1 }).expect(status, { error: code });
  });

  it('reports a failed write as 500 and logs a reason code, never the message', async () => {
    const error = Object.assign(new Error("EACCES: permission denied, open '/data/users/member/life/reviews/aaa111.yml'"), { code: 'EACCES' });
    service.save.mockImplementationOnce(() => { throw error; });
    await setup().post('/reviews/save').send({ id: 'aaa111', revision: 1, memory: ['The tomatoes.'] })
      .expect(500, { error: 'save_failed' });
    expect(logger.error).toHaveBeenCalledWith('life.review.request-failed', { reason: 'EACCES' });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('aaa111');
  });

  it('treats a body that is not an object as empty', async () => {
    await setup().post('/reviews/load').send([1, 2]).expect(200);
    expect(service.open).toHaveBeenCalledWith(OWNER, { id: undefined });
  });
});
