import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from "../../../../../tests/_lib/memory-http/request.mjs";
import { createLiveChessRouter } from "./liveChess.mjs";
import { LiveChessService } from "../application/LiveChessService.mjs";

let n = 0;
const referee = () => new LiveChessService({ idFactory: () => `t${++n}`, clock: () => Date.parse('2026-12-15T16:00:00Z') });
function app(service = referee()) {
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

  it('answers a refusal with 409 and the board, a stranger with 403, an unknown game with 404', async () => {
    const a = app();
    const id = (await request(a).post('/live').send({ host: { id: 'kid-a' } })).body.game.id;
    await request(a).post(`/live/${id}/join`).send({ player: { id: 'kid-b' } });
    const refused = await request(a).post(`/live/${id}/move`).send({ by: 'kid-b', ply: 0, from: 'e7', to: 'e5' });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: 'not_your_turn', game: { id } });
    expect((await request(a).post(`/live/${id}/move`).send({ by: 'kid-z', ply: 0, from: 'e2', to: 'e4' })).status).toBe(403);
    expect((await request(a).get('/live/live-nope')).status).toBe(404);
    expect((await request(a).post('/live').send({})).status).toBe(400);
  });

  it('takes a visitor in the guest seat, and refuses one posing as a household id', async () => {
    const a = app();
    const id = (await request(a).post('/live').send({ host: { id: 'kid-a' } })).body.game.id;
    const refused = await request(a).post(`/live/${id}/join`).send({ player: { id: 'kid-b', visitor: true } });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('invalid_visitor');
    const joined = await request(a).post(`/live/${id}/join`).send({ player: { id: 'visitor-1', name: 'Teacher', visitor: true } });
    expect(joined.status).toBe(200);
    expect(joined.body.game.guest.visitor).toBe(true);
    expect(joined.body.game.host.visitor).toBe(false);
  });

  it('cannot pause a game or bring a paused one back, by handing a game back', async () => {
    const service = referee();
    const a = app(service);
    const restore = { id: 'live-x1', guest: { id: 'kid-b' }, moves: [{ from: 'e2', to: 'e4' }] };
    const back = (over) => request(a).post('/live').send({ host: { id: 'kid-a' }, restore: { ...restore, ...over } });
    expect((await back({ paused: true })).body.game.state).toBe('playing');
    await service.pause('live-x1');
    const longer = await back({ paused: false, moves: [...restore.moves, { from: 'e7', to: 'e5' }] });
    expect(longer.body.game).toMatchObject({ state: 'paused', turn: 'w' });
    for (const action of ['pause', 'resume']) expect((await request(a).post(`/live/live-x1/${action}`).send({})).status).toBe(404);
  });
});
