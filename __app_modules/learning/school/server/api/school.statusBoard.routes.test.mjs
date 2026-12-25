import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { ValidationError, EntityNotFoundError, DomainInvariantError } from '#domains/core/errors/index.mjs';
import { GuestForbiddenError, SessionGoneError } from '../domain/index.mjs';
import { createBoardCoinsPort } from '../composition/boardCoins.mjs';
import { createSchoolRouter } from './school.mjs';

const app = (services) => express().use(createSchoolRouter({
  schoolService: {}, schoolErrors: { GuestForbiddenError, SessionGoneError },
  coreErrors: { ValidationError, EntityNotFoundError, DomainInvariantError }, logger: {}, ...services,
}));

it('reads the board day for one learner or the roster, and today by default', async () => {
  const execute = vi.fn(async () => ({ studyDay: '2026-12-25', learners: [] }));
  const http = request(app({ getStatusBoardDay: { execute } }));
  const answer = await http.get('/status-board/day?learnerId=pat&studyDay=2026-12-24').expect(200);
  expect(answer.body).toEqual({ studyDay: '2026-12-25', learners: [] });
  expect(answer.headers['cache-control']).toBe('no-store');
  await http.get('/status-board/day').expect(200);
  expect(execute.mock.calls).toEqual([[{ learnerId: 'pat', studyDay: '2026-12-24' }], [{ learnerId: null, studyDay: null }]]);
  await request(app({})).get('/status-board/day').expect(404);
});

it('answers a learner\'s gold and nothing else from the ledger', async () => {
  const economy = { hasUser: (id) => id !== 'nobody', peekBalance: async () => ({ silver: 12, gold: 3, gems: 1 }) };
  const http = request(app({ boardCoins: createBoardCoinsPort(economy) }));
  expect((await http.get('/status-board/coins?learnerId=pat').expect(200)).body).toEqual({ learnerId: 'pat', gold: 3 });
  await http.get('/status-board/coins?learnerId=nobody').expect(404);
  await http.get('/status-board/coins').expect(400);
  expect(createBoardCoinsPort(null)).toBeNull();
  await request(app({ boardCoins: null })).get('/status-board/coins?learnerId=pat').expect(404);
});
