import { describe, expect, it, vi } from 'vitest';
import { EventBusTogetherAnnouncer } from './EventBusTogetherAnnouncer.mjs';

function bus() {
  let onSub = null;
  return {
    broadcast: vi.fn(),
    sendToClient: vi.fn(),
    onClientSubscription: (cb) => { onSub = cb; },
    subscribe: (clientId, topics) => onSub?.(clientId, topics),
  };
}

describe('EventBusTogetherAnnouncer', () => {
  it('broadcasts a creation and then a cancellation on game-together', () => {
    const b = bus();
    const announcer = new EventBusTogetherAnnouncer({ eventBus: b });
    announcer.changed('created', { id: 'i1', state: 'waiting' });
    announcer.changed('cancelled', { id: 'i1', state: 'cancelled' });
    expect(b.broadcast.mock.calls).toEqual([
      ['game-together', { event: 'created', invitation: { id: 'i1', state: 'waiting' } }],
      ['game-together', { event: 'cancelled', invitation: { id: 'i1', state: 'cancelled' } }],
    ]);
  });

  it('broadcasts a screen\'s queue as it stands', () => {
    const b = bus();
    const state = { shown: null, queued: 0, out: null };
    new EventBusTogetherAnnouncer({ eventBus: b, forScreen: (id) => (id === 'office' ? state : null) }).screenChanged('office');
    expect(b.broadcast).toHaveBeenCalledWith('game-together', { event: 'screen', screenId: 'office', state });
  });

  it('replays only the open invitations, and only to a subscriber of the topic', () => {
    const b = bus();
    new EventBusTogetherAnnouncer({ eventBus: b, open: () => [{ id: 'a', state: 'waiting' }] });
    b.subscribe('client-1', ['chess-live']);
    expect(b.sendToClient).not.toHaveBeenCalled();
    b.subscribe('client-1', ['game-together']);
    expect(b.sendToClient).toHaveBeenCalledTimes(1);
    expect(b.sendToClient.mock.calls[0][1]).toMatchObject({
      topic: 'game-together', event: 'replay', replay: true, invitation: { id: 'a' },
    });
  });

  it('logs and never throws when the transport fails', () => {
    const logger = { warn: vi.fn() };
    const announcer = new EventBusTogetherAnnouncer({ eventBus: { broadcast: () => { throw new Error('closed'); } }, logger });
    expect(() => announcer.changed('created', { id: 'x' })).not.toThrow();
    expect(() => announcer.screenChanged('office')).not.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
