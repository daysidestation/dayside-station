import { describe, expect, it, vi } from 'vitest';
import { EventBusLiveChessAnnouncer } from './EventBusLiveChessAnnouncer.mjs';

function bus() {
  let onSub = null;
  return {
    broadcast: vi.fn(),
    sendToClient: vi.fn(),
    onClientSubscription: (cb) => { onSub = cb; },
    subscribe: (clientId, topics) => onSub?.(clientId, topics),
  };
}

describe('EventBusLiveChessAnnouncer', () => {
  it('broadcasts the whole game on chess-live', () => {
    const b = bus();
    const announcer = new EventBusLiveChessAnnouncer({ eventBus: b });
    announcer.changed('moved', { id: 'live-1', state: 'playing' });
    expect(b.broadcast).toHaveBeenCalledWith('chess-live', { event: 'moved', game: { id: 'live-1', state: 'playing' } });
  });

  it('replays open and playing games (not ended ones) to a new subscriber of the topic only', () => {
    const b = bus();
    const games = () => [{ id: 'a', state: 'open' }, { id: 'b', state: 'playing' }, { id: 'c', state: 'ended' }];
    new EventBusLiveChessAnnouncer({ eventBus: b, games });
    b.subscribe('client-1', ['something-else']);
    expect(b.sendToClient).not.toHaveBeenCalled();
    b.subscribe('client-1', ['chess-live']);
    expect(b.sendToClient.mock.calls.map(([, m]) => m.game.id)).toEqual(['a', 'b']);
    expect(b.sendToClient.mock.calls[0][1]).toMatchObject({ topic: 'chess-live', event: 'replay', replay: true });
  });

  it('never throws on a failing transport', () => {
    const logger = { warn: vi.fn() };
    const announcer = new EventBusLiveChessAnnouncer({
      eventBus: { broadcast: () => { throw new Error('closed'); } }, logger,
    });
    expect(() => announcer.changed('moved', { id: 'x' })).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith('chess.live.broadcast-failed', expect.objectContaining({ gameId: 'x' }));
  });

  it('replays a paused game to a new subscriber', () => {
    const b = bus();
    new EventBusLiveChessAnnouncer({ eventBus: b, games: () => [{ id: 'a', state: 'paused' }] });
    b.subscribe('client-1', ['chess-live']);
    expect(b.sendToClient.mock.calls.map(([, m]) => m.game.id)).toEqual(['a']);
  });
});
