// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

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

import { KeyboardAdapter } from '../../../__capabilities/screen-host/browser/input/adapters/KeyboardAdapter.js';

// Input logs carry no key, action or device name: see station/inputTrace.js for the correlated signals.
describe('KeyboardAdapter logging', () => {
  let adapter;
  let mockBus;
  let mockLogger;

  beforeEach(async () => {
    const logMod = await import('../../../frontend/src/lib/logging/Logger.js');
    mockLogger = logMod.default();
    vi.clearAllMocks();
    mockBus = { emit: vi.fn() };
    adapter = new KeyboardAdapter(mockBus);
  });

  it('logs attach at info level', () => {
    adapter.attach();
    expect(mockLogger.info).toHaveBeenCalledWith('keyboard.attach', expect.any(Object));
    adapter.destroy();
  });

  it('sends a mapped key on without logging it', () => {
    adapter.attach();
    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true });
    window.dispatchEvent(event);

    expect(mockBus.emit.mock.calls[0]?.[0]).toBe('navigate');
    expect(mockLogger.debug).not.toHaveBeenCalled();
    adapter.destroy();
  });

  it('does not log an unmapped key', () => {
    adapter.attach();
    const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true });
    window.dispatchEvent(event);

    expect(mockBus.emit).not.toHaveBeenCalled();
    expect(mockLogger.debug).not.toHaveBeenCalled();
    adapter.destroy();
  });

  it('logs destroy', () => {
    adapter.attach();
    adapter.destroy();
    expect(mockLogger.debug).toHaveBeenCalledWith('keyboard.destroy', expect.any(Object));
  });
});
