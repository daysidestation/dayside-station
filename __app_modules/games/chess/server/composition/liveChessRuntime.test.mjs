import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createLiveChessRuntime } from './runtime.mjs';

const rootLogger = { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) };

describe('createLiveChessRuntime', () => {
  it('broadcasts a new offer on chess-live and stops its sweep when the server closes', async () => {
    const eventBus = { broadcast: vi.fn(), onClientSubscription: vi.fn(), sendToClient: vi.fn() };
    const server = new EventEmitter();
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { service, router } = createLiveChessRuntime({ eventBus, rootLogger, server, idFactory: () => 'r1' });
    expect(typeof router).toBe('function');
    const game = await service.offer({ host: { id: 'kid-a' } });
    expect(game.id).toBe('live-r1');
    expect(eventBus.broadcast).toHaveBeenCalledWith('chess-live', expect.objectContaining({ event: 'offered' }));
    expect(eventBus.onClientSubscription).toHaveBeenCalled();
    server.emit('close');
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });

  it('runs with no event bus (screens then read by polling)', async () => {
    const { service } = createLiveChessRuntime({ eventBus: null, rootLogger, idFactory: () => 'r2' });
    expect((await service.offer({ host: { id: 'kid-a' } })).state).toBe('open');
  });
});
