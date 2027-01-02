import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createLiveChessRuntime, createTogetherGames } from './runtime.mjs';
import { createTogetherRuntime } from '../../../together/server/composition/runtime.mjs';

const rootLogger = { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) };

describe('createLiveChessRuntime', () => {
  it('broadcasts a new offer on chess-live and stops its sweep when the server closes', async () => {
    const eventBus = { broadcast: vi.fn(), onClientSubscription: vi.fn(), sendToClient: vi.fn() };
    const server = new EventEmitter();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { service, router } = createLiveChessRuntime({ eventBus, rootLogger, server, isHousehold: () => true, idFactory: () => 'r1' });
    expect(typeof router).toBe('function');
    const game = await service.offer({ host: { id: 'kid-a' } });
    expect(game.id).toBe('live-r1');
    expect(eventBus.broadcast).toHaveBeenCalledWith('chess-live', expect.objectContaining({ event: 'offered' }));
    expect(eventBus.onClientSubscription).toHaveBeenCalled();
    server.emit('close');
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });

  it('hands a visitor\'s game back after a restart to the piano with its key, and to nobody who works out an id alone', async () => {
    const key = 'piano-key-0123456789';
    const host = { id: 'kid-a' };
    const guest = { id: 'visitor-1' };
    const station = (sealSecret) => createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'r3', sealSecret }).service;
    const first = station('the station');
    const { id } = await first.offer({ host, key });
    await first.join(id, { player: guest });
    await first.answer(id, { key, visitor: 'visitor-1', yes: true });
    expect(await station('the station').offer({ host, key, restore: { id, guest } })).toMatchObject({ id, state: 'playing' });
    const made = `live-r3-${createHash('sha256').update(`live-r3|kid-a|${key}`).digest('hex').slice(0, 24)}`;
    for (const [secret, tried] of [['another station', id], ['the station', made], ['', id]]) {
      await expect(station(secret).offer({ host, key, restore: { id: tried, guest } })).rejects.toMatchObject({ code: 'approval_required' });
    }
  });

  it('runs with no event bus (screens then read by polling)', async () => {
    const { service } = createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'r2' });
    expect((await service.offer({ host: { id: 'kid-a' } })).state).toBe('open');
  });

  it('starts an accepted chess invitation on the live service, and refuses a title with no live game', async () => {
    const { service, router } = createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'r4' });
    const games = createTogetherGames({ chess: service });
    const started = await games.start({
      title: 'chess',
      inviter: { screenId: 'kiosk', player: { id: 'kid-a', name: 'Kid A', color: 'b' } },
      invitee: { screenId: 'office-tv', player: { id: null, name: '', guest: true } },
    });
    expect(started).toEqual({ gameId: 'live-r4' });
    expect(service.get('live-r4')).toMatchObject({ state: 'playing', host: { id: 'kid-a', color: 'b', deviceId: 'kiosk' }, guest: { id: 'guest-office-tv', guest: true, deviceId: 'office-tv' } });
    expect(typeof router).toBe('function');
    await expect(games.start({ title: 'checkers', inviter: {}, invitee: {} })).rejects.toThrow(/No live game/);
  });

  describe('invitations between two screens', () => {
    const togetherOver = (ids) => {
      const { service } = createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => `t${++ids.n}` });
      const together = createTogetherRuntime({
        eventBus: null, rootLogger, games: createTogetherGames({ chess: service }),
        houseScreens: () => ({
          devices: { listDevices: () => [{ id: 'kiosk', capabilities: { screen: true } }, { id: 'office-tv', capabilities: { screen: true } }] },
          displayPower: { isDisplayOn: async () => ({ state: 'on' }) },
          handlers: { isFresh: () => true },
        }),
        readTogetherConfig: () => ({ screens: { kiosk: 'Piano', 'office-tv': 'Office' } }),
      });
      return { chess: service, invitations: together.service };
    };
    const kid = (id, name) => ({ id, name, guest: false });

    it('starts the live chess game when the invited screen answers Play, and the two seats are on their screens', async () => {
      const { chess, invitations } = togetherOver({ n: 0 });
      const sent = await invitations.invite({ title: 'chess', from: { screenId: 'kiosk', player: kid('kid-a', 'Kid A') }, to: 'office-tv' });
      const answered = await invitations.answer(sent.id, { by: 'office-tv', play: true, invitee: kid('kid-b', 'Kid B') });
      expect(answered).toMatchObject({ state: 'accepted', gameId: 'live-t1' });
      expect(chess.get('live-t1')).toMatchObject({ state: 'playing', host: { id: 'kid-a', deviceId: 'kiosk', color: 'w' }, guest: { id: 'kid-b', deviceId: 'office-tv' } });
    });

    it('puts two screens that invite each other at the same moment in one game', async () => {
      const { chess, invitations } = togetherOver({ n: 0 });
      await Promise.all([
        invitations.invite({ title: 'chess', from: { screenId: 'kiosk', player: kid('kid-a', 'Kid A') }, to: 'office-tv' }),
        invitations.invite({ title: 'chess', from: { screenId: 'office-tv', player: kid('kid-b', 'Kid B') }, to: 'kiosk' }),
      ]);
      expect(chess.list().filter((game) => game.state === 'playing')).toHaveLength(1);
    });

    it('starts a game for a screen nobody is signed in at, as that screen\'s guest', async () => {
      const { chess, invitations } = togetherOver({ n: 0 });
      const sent = await invitations.invite({ title: 'chess', from: { screenId: 'kiosk', player: { id: null, name: '', guest: true } }, to: 'office-tv' });
      const answered = await invitations.answer(sent.id, { by: 'office-tv', play: true });
      expect(chess.get(answered.gameId)).toMatchObject({ host: { id: 'guest-kiosk', guest: true }, guest: { id: 'guest-office-tv', guest: true } });
    });

    it('blocks the invitation when the title has no live game yet', async () => {
      const { invitations } = togetherOver({ n: 0 });
      const sent = await invitations.invite({ title: 'checkers', from: { screenId: 'kiosk', player: kid('kid-a', 'Kid A') }, to: 'office-tv' });
      await expect(invitations.answer(sent.id, { by: 'office-tv', play: true, invitee: kid('kid-b', 'Kid B') })).rejects.toMatchObject({ code: 'game_unavailable' });
    });
  });
});
