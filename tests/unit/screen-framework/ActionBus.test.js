import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the logger before importing ActionBus
vi.mock('../../../frontend/src/lib/logging/Logger.js', () => {
  const child = vi.fn(() => mockLogger);
  const mockLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child,
  };
  return { default: () => mockLogger, getLogger: () => mockLogger };
});

import { ActionBus } from '../../../__capabilities/screen-host/browser/input/ActionBus.js';

// Input logs carry no key, action or device name: see station/inputTrace.js for the correlated signals.
describe('ActionBus logging', () => {
  let bus;
  let mockLogger;

  beforeEach(async () => {
    const logMod = await import('../../../frontend/src/lib/logging/Logger.js');
    mockLogger = logMod.default();
    vi.clearAllMocks();
    bus = new ActionBus();
  });

  it('logs nothing for a delivered action', () => {
    const handler = vi.fn();
    bus.subscribe('navigate', handler);
    bus.emit('navigate', { direction: 'up' });

    expect(handler).toHaveBeenCalledWith({ direction: 'up' });
    for (const log of [mockLogger.debug, mockLogger.info, mockLogger.warn]) expect(log).not.toHaveBeenCalled();
  });

  it('warns when emitting to zero subscribers, without naming the action', () => {
    bus.emit('unknown:action', {});

    expect(mockLogger.warn.mock.calls).toEqual([['actionbus.emit.unhandled', { subscriberCount: 0 }]]);
  });

  it('still warns for wildcard-only subscribers', () => {
    const wildcard = vi.fn();
    bus.subscribe('*', wildcard);
    bus.emit('some:action', {});

    // Wildcard is debug tooling, not a handler
    expect(mockLogger.warn.mock.calls).toEqual([['actionbus.emit.unhandled', { subscriberCount: 0 }]]);
  });
});
