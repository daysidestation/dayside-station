import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createLiveChessRuntime } from './runtime.mjs';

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

  it('brings chess to a gathering, and tells it of a move made at the piano', async () => {
    const { service, activity } = createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'r3' });
    const heard = vi.fn();
    activity.onChange(heard);
    const ref = await activity.open({ activityId: 'a', setup: null, holders: [], saved: null });
    for (const [part, id] of [['host', 'kid-a'], ['guest', 'kid-b']]) {
      await activity.assign({ ref, part, attendee: { id: part, person: id, name: id, visitor: false }, credit: null });
    }
    heard.mockClear();
    await service.move('live-r3', { by: 'kid-a', ply: 0, from: 'e2', to: 'e4' });
    expect(heard).toHaveBeenCalledWith({ ref, input: true });
  });

  it('hears the end of a game when another listener fails, and logs that one', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const { service, activity } = createLiveChessRuntime({ eventBus: null, rootLogger: { child: () => logger }, isHousehold: () => true, idFactory: () => 'r4',
      scheduler: {}, houseScreens: () => { throw new Error('not built'); } });
    const ref = await activity.open({ activityId: 'a', setup: null, holders: [], saved: null });
    for (const [part, id] of [['host', 'kid-a'], ['guest', 'kid-b']]) {
      await activity.assign({ ref, part, attendee: { id: part, person: id, name: id, visitor: false }, credit: null });
    }
    const heard = vi.fn();
    activity.onChange(heard);
    await service.resign('live-r4', { by: 'kid-b' });
    expect(heard).toHaveBeenCalledWith({ ref, input: true });
    expect(activity.view({ ref, part: null, shared: false }).state).toBe('over');
    expect(logger.error).toHaveBeenCalledWith('chess.live.listener-failed', { listener: 'screens', event: 'ended', gameId: 'live-r4', error: 'not built' });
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
});
