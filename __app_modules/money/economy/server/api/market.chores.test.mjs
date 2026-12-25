// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createMarketRouter } from './market.mjs';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const station = (signedIn) => {
  const chores = { markDone: vi.fn(async () => ({ state: 'waiting' })) };
  const app = express().use(express.json())
    .use((req, _res, next) => { if (signedIn) req.authIdentity = { membership: { storageKey: signedIn } }; next(); })
    .use(createMarketRouter({ market: {}, money: {}, savings: {}, intents: {}, bank: {}, ledger: {}, jobs: {}, approverCheck: async () => null, chores, logger: quiet }));
  return { chores, mark: (person) => request(app).post(`/people/${person}/chores/set-table/done`).send({ day: '2026-11-25' }) };
};

it('a child who is signed in marks their own job', async () => {
  const { chores, mark } = station('kid');
  expect((await mark('kid')).body).toMatchObject({ state: 'waiting' });
  expect(chores.markDone).toHaveBeenCalledWith({ person: 'kid', chore: 'set-table', day: '2026-11-25' });
});

it('a child who is signed in cannot mark somebody else\'s job', async () => {
  const { chores, mark } = station('kid');
  const answer = await mark('sister');
  expect(answer.status).toBe(403);
  expect(answer.body).toMatchObject({ code: 'NOT_YOURS' });
  expect(chores.markDone).not.toHaveBeenCalled();
});
