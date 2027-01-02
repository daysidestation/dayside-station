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
