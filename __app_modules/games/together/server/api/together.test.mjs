import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { InvitationService } from '../application/InvitationService.mjs';
import { lobbyFor } from '../application/lobbyModel.mjs';
import { createTogetherRouter } from './together.mjs';

const NAMES = { piano: 'Piano', office: 'Office', third: 'Third', fourth: 'Fourth' };

function setup({ list } = {}) {
  let n = 0;
  const screens = {
    list: list ?? (() => Object.entries(NAMES).map(([id, name]) => ({ id, name }))),
    nameOf: (id) => NAMES[id] ?? null,
    reach: async (id) => (id === 'third' ? { ok: false, why: 'off' } : { ok: true }),
  };
  const games = { start: vi.fn(async () => ({ gameId: 'game-1' })) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const service = new InvitationService({
    screens, games, announcer: { changed() {}, screenChanged() {} }, idFactory: () => `inv-${++n}`, logger,
  });
  const app = express().use(express.json()).use(createTogetherRouter({
    service, screens, logger, lobbyFor,
    open: () => service.forScreen('office').shown ? [service.forScreen('office').shown] : [],
  }));
  return { http: request(app), games, logger, service };
}
const mother = { id: 'mother', name: 'Mother', guest: false };
const invite = (over = {}) => ({ title: 'chess', from: { screenId: 'piano', player: mother }, to: 'office', ...over });

describe('together routes', () => {
  it('invites, shows the screen its queue, answers and starts the game', async () => {
    const { http, games } = setup();
    const made = await http.post('/invitations').send(invite()).expect(200);
    expect(made.body.invitation).toMatchObject({ id: 'inv-1', state: 'waiting', to: { screenName: 'Office' } });
    const shown = await http.get('/screens/office').expect(200);
    expect(shown.body).toMatchObject({ shown: { id: 'inv-1' }, queued: 0, out: null });
    const answered = await http.post('/invitations/inv-1/answer').send({ by: 'office', play: true, invitee: { id: 'dad', name: 'Dad' } }).expect(200);
    expect(answered.body.invitation).toMatchObject({ state: 'accepted', gameId: 'game-1' });
    expect(games.start).toHaveBeenCalledTimes(1);
  });

  it('cancels, declines and reports', async () => {
    const { http } = setup();
    await http.post('/invitations').send(invite()).expect(200);
    const cancelled = await http.post('/invitations/inv-1/cancel').send({ by: 'piano' }).expect(200);
    expect(cancelled.body.invitation.state).toBe('cancelled');
    await http.post('/invitations').send(invite()).expect(200);
    const declined = await http.post('/invitations/inv-2/answer').send({ by: 'office', play: false }).expect(200);
    expect(declined.body.invitation.state).toBe('declined');
    await http.post('/invitations').send(invite()).expect(200);
    const blocked = await http.post('/invitations/inv-3/report').send({ by: 'office', blocked: { reason: 'Finish school first' } }).expect(200);
    expect(blocked.body.invitation).toMatchObject({ state: 'blocked', reason: 'Finish school first' });
  });

  it('refuses with the service\'s status and code', async () => {
    const { http } = setup();
    expect((await http.post('/invitations').send(invite({ title: 'go' })).expect(400)).body.error).toBe('unknown_title');
    const off = await http.post('/invitations').send(invite({ to: 'third' })).expect(409);
    expect(off.body).toMatchObject({ error: 'screen_unavailable', why: 'off' });
    expect((await http.post('/invitations').send(invite({ to: 'nowhere' })).expect(404)).body).toMatchObject({ error: 'screen_unavailable', why: 'unknown' });
    await http.post('/invitations').send(invite()).expect(200);
    expect((await http.post('/invitations/inv-1/cancel').send({ by: 'office' }).expect(409)).body.error).toBe('wrong_screen');
    expect((await http.post('/invitations/nope/cancel').send({ by: 'piano' }).expect(404)).body.error).toBe('not_found');
  });

  it('shows an earlier invitation from the screen being invited', async () => {
    const { http, service } = setup();
    await service.invite(invite({ from: { screenId: 'office', player: mother }, to: 'piano' }));
    const earlier = await http.post('/invitations').send(invite({ title: 'checkers' })).expect(409);
    expect(earlier.body).toMatchObject({ error: 'earlier_invitation', invitation: { title: 'chess' } });
  });

  it('shows one invitation at a time and queues the rest', async () => {
    const { http } = setup();
    await http.post('/invitations').send(invite()).expect(200);
    await http.post('/invitations').send(invite({ from: { screenId: 'fourth', player: mother } })).expect(200);
    const shown = await http.get('/screens/office').expect(200);
    expect(shown.body).toMatchObject({ shown: { id: 'inv-1' }, queued: 1 });
  });

  it('keeps the colour and timing of an invitation through to the game', async () => {
    const { http, games } = setup();
    await http.post('/invitations').send(invite({ from: { screenId: 'piano', player: { ...mother, color: 'b' } }, timing: { initialMs: 300000 } })).expect(200);
    await http.post('/invitations/inv-1/answer').send({ by: 'office', play: true }).expect(200);
    expect(games.start.mock.calls[0][0].inviter).toMatchObject({ screenId: 'piano', player: { color: 'b' }, timing: { initialMs: 300000 } });
  });

  it('lists the lobby, and still answers when the device list cannot be read', async () => {
    const { http } = setup();
    await http.post('/invitations').send(invite()).expect(200);
    const lobby = await http.get('/lobby?title=chess&screenId=office').expect(200);
    expect(lobby.body.lobby.waiting.map((i) => i.id)).toEqual(['inv-1']);
    expect(lobby.body.lobby.invite.map((s) => s.screenId)).toEqual(['piano', 'third', 'fourth']);

    const broken = setup({ list: () => { throw new Error('devices unreadable'); } });
    const answer = await broken.http.get('/lobby?title=chess&screenId=office').expect(200);
    expect(answer.body.lobby).toMatchObject({ invite: [], computer: true });
    expect(broken.logger.warn).toHaveBeenCalledWith('together.screens.list-failed', expect.objectContaining({ error: 'devices unreadable' }));
  });

  it('refuses a lobby for an unknown title or no screen', async () => {
    const { http } = setup();
    expect((await http.get('/lobby?title=go&screenId=office').expect(400)).body.error).toBe('unknown_title');
    await http.get('/lobby?title=chess').expect(400);
  });
});
