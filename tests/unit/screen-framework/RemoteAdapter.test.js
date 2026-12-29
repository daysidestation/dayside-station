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

import { RemoteAdapter } from '../../../__capabilities/screen-host/browser/input/adapters/RemoteAdapter.js';

// Input logs carry no key, action or device name: see station/inputTrace.js for the correlated signals.
describe('RemoteAdapter logging', () => {
  let adapter;
  let mockBus;
  let mockLogger;

  beforeEach(async () => {
    const logMod = await import('../../../frontend/src/lib/logging/Logger.js');
    mockLogger = logMod.default();
    vi.clearAllMocks();
    mockBus = { emit: vi.fn() };
  });

  it('logs attach with the size of its keymap', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({ Enter: { function: 'escape' } });
    adapter = new RemoteAdapter(mockBus, { keyboardId: 'test-kb', fetchFn: fakeFetch });
    await adapter.attach();

    expect(mockLogger.info).toHaveBeenCalledWith(
      'remote.attach',
      { keymapSize: 1 }
    );
    adapter.destroy();
  });

  it('logs keymap fetch failure with warn (not console.warn)', async () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fakeFetch = vi.fn().mockRejectedValue(new Error('network'));
    adapter = new RemoteAdapter(mockBus, { keyboardId: 'broken', fetchFn: fakeFetch });
    await adapter.attach();

    expect(mockLogger.warn.mock.calls).toEqual([['remote.keymap-fetch-failed', {}]]);
    // Must NOT use console.warn
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    adapter.destroy();
  });

  it('sends a mapped key on without logging it', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({});
    adapter = new RemoteAdapter(mockBus, { keyboardId: 'kb1', fetchFn: fakeFetch });
    await adapter.attach();

    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true });
    window.dispatchEvent(event);

    expect(mockBus.emit.mock.calls[0]?.[0]).toBe('navigate');
    expect(mockLogger.debug).not.toHaveBeenCalled();
    adapter.destroy();
  });
});
