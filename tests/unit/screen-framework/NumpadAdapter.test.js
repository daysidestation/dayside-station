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

import { NumpadAdapter } from '../../../__capabilities/screen-host/browser/input/adapters/NumpadAdapter.js';

// Input logs carry no key, action or device name: see station/inputTrace.js for the correlated signals.
describe('NumpadAdapter logging', () => {
  let adapter;
  let mockBus;
  let mockLogger;

  beforeEach(async () => {
    const logMod = await import('../../../frontend/src/lib/logging/Logger.js');
    mockLogger = logMod.default();
    vi.clearAllMocks();
    mockBus = { emit: vi.fn() };
  });

  it('warns on keymap fetch failure via logger (not console.warn)', async () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fakeFetch = vi.fn().mockRejectedValue(new Error('network'));
    adapter = new NumpadAdapter(mockBus, { keyboardId: 'broken', fetchFn: fakeFetch });
    await adapter.attach();

    expect(mockLogger.warn.mock.calls).toEqual([['numpad.keymap-fetch-failed', {}]]);
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    adapter.destroy();
  });

  it('logs attach with the size of its keymap', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({ '1': { function: 'menu', params: 'main' } });
    adapter = new NumpadAdapter(mockBus, { keyboardId: 'numpad1', fetchFn: fakeFetch });
    await adapter.attach();

    expect(mockLogger.info).toHaveBeenCalledWith(
      'numpad.attach',
      { keymapSize: 1, healthy: true }
    );
    adapter.destroy();
  });
});
