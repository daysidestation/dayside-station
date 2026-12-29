import { describe, expect, it, vi } from 'vitest';
import { FitnessCoinsRelay } from './FitnessCoinsRelay.mjs';

function bus() {
  const handlers = new Map();
  return {
    subscribe: vi.fn((topic, fn) => { handlers.set(topic, fn); return () => handlers.delete(topic); }),
    broadcast: vi.fn(),
    emit: (topic, payload) => handlers.get(topic)?.(payload),
    has: (topic) => handlers.has(topic),
  };
}

describe('FitnessCoinsRelay', () => {
  it('relays economy.coins-changed to the fitness topic', () => {
    const eventBus = bus();
    new FitnessCoinsRelay({ eventBus }).start();
    eventBus.emit('economy.coins-changed', { userId: 'test-learner', reason: 'mint' });
    expect(eventBus.broadcast).toHaveBeenCalledWith('fitness', { event: 'coins-changed', userId: 'test-learner' });
  });

  it('ignores a fact with no user, survives a failing broadcast, and stops', () => {
    const eventBus = bus();
    const logger = { warn: vi.fn(), debug: vi.fn() };
    const relay = new FitnessCoinsRelay({ eventBus, logger }).start();
    eventBus.emit('economy.coins-changed', {});
    expect(eventBus.broadcast).not.toHaveBeenCalled();
    eventBus.broadcast.mockImplementation(() => { throw new Error('ws'); });
    expect(() => eventBus.emit('economy.coins-changed', { userId: 'test-learner' })).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith('fitness.coins-changed.relay-failed', expect.any(Object));
    relay.stop();
    expect(eventBus.has('economy.coins-changed')).toBe(false);
  });

  it('beside another listener, a burst passes each fact for its own person only, and stop leaves the other listening (IF09.1)', () => {
    const handlers = new Set();
    const eventBus = { subscribe: (_topic, fn) => { handlers.add(fn); return () => handlers.delete(fn); }, broadcast: vi.fn() };
    const other = vi.fn();
    eventBus.subscribe('economy.coins-changed', other);
    const relay = new FitnessCoinsRelay({ eventBus, logger: {} }).start();
    relay.start(); // a second start adds no second listener
    const emit = (userId) => [...handlers].forEach((fn) => fn({ userId, reason: 'mint' }));
    emit('test-learner'); emit('test-learner'); emit('test-learner-b');
    expect(eventBus.broadcast.mock.calls.map(([, message]) => message.userId)).toEqual(['test-learner', 'test-learner', 'test-learner-b']);
    relay.stop();
    emit('test-learner');
    expect(eventBus.broadcast).toHaveBeenCalledTimes(3);
    expect(other).toHaveBeenCalledTimes(4);
  });

  it('is inert without a bus', () => {
    expect(() => new FitnessCoinsRelay({}).start()).not.toThrow();
  });
});
