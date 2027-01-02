import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from "../../../../../tests/_lib/memory-http/request.mjs";
import { createLiveChessRouter } from "./liveChess.mjs";
import { LiveChessService } from "../application/LiveChessService.mjs";

function app() {
  let n = 0;
  const service = new LiveChessService({ idFactory: () => `t${++n}`, isHousehold: (id) => id.startsWith('kid-'), clock: () => Date.parse('2026-12-15T16:00:00Z') });
  const a = express();
  a.use(express.json());
  a.use('/live', createLiveChessRouter({ liveChess: service, logger: { error: vi.fn() } }));
  return a;
}

describe('live chess routes', () => {
  it('offer, join, move, list', async () => {
    const a = app();
    const offered = await request(a).post('/live').send({ host: { id: 'kid-a', name: 'A' }, deviceId: 'piano' });
    expect(offered.status).toBe(200);
    const id = offered.body.game.id;
    const joined = await request(a).post(`/live/${id}/join`).send({ player: { id: 'kid-b' }, deviceId: 'tablet' });
    expect(joined.body.game.state).toBe('playing');
    const moved = await request(a).post(`/live/${id}/move`).send({ by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    expect(moved.body.game.moves[0].san).toBe('e4');
    const listed = await request(a).get('/live');
    expect(listed.body.games.map((g) => g.id)).toEqual([id]);
  });

  it('answers a refusal with 409 and the board, a stranger with 409 too, an unknown game with 404', async () => {
    const a = app();
    const id = (await request(a).post('/live').send({ host: { id: 'kid-a' } })).body.game.id;
    await request(a).post(`/live/${id}/join`).send({ player: { id: 'kid-b' } });
    const refused = await request(a).post(`/live/${id}/move`).send({ by: 'kid-b', ply: 0, from: 'e7', to: 'e5' });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'not_your_turn', game: { id } });
    expect((await request(a).post(`/live/${id}/move`).send({ by: 'kid-z', ply: 0, from: 'e2', to: 'e4' })).status).toBe(409);
    expect((await request(a).get('/live/live-nope')).status).toBe(404);
    expect((await request(a).post('/live').send({})).status).toBe(400);
  });

  it('takes a visitor in the guest seat once the piano says yes, and refuses one posing as a household id', async () => {
    const a = app();
    const key = 'piano-key-0123456789';
    const id = (await request(a).post('/live').send({ host: { id: 'kid-a' }, key })).body.game.id;
    const refused = await request(a).post(`/live/${id}/join`).send({ player: { id: 'kid-b', visitor: true } });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('invalid_visitor');
    const asked = await request(a).post(`/live/${id}/join`).send({ player: { id: 'visitor-1', name: 'Teacher', visitor: true } });
    expect(asked.status).toBe(200);
    expect(asked.body.game).toMatchObject({ state: 'open', guest: null, asking: [{ id: 'visitor-1', name: 'Teacher' }] });
    const answer = (body) => request(a).post(`/live/${id}/answer`).send({ visitor: 'visitor-1', yes: true, ...body });
    const forged = await answer({ by: 'kid-a' });
    expect(forged.status).toBe(409);
    expect(forged.body).toMatchObject({ error: 'not_the_piano', game: { guest: null } });
    expect((await answer({ key, yes: 'yes' })).status).toBe(400);
    expect((await request(a).post('/live/live-nope/answer').send({ key, visitor: 'visitor-1', yes: true })).status).toBe(404);
    const joined = await answer({ key });
    expect(joined.status).toBe(200);
    expect(joined.body.game.guest.visitor).toBe(true);
    expect(joined.body.game.host.visitor).toBe(false);
  });
});
