import { describe, it, expect, vi } from 'vitest';
import { unwindToRoot, pollForChange, HOME_MAX_LEVELS } from './homeUnwind.js';

// A fake screen: a stack of levels; each Back pops one unless the top blocks it.
function screen(levels) {
  const stack = [...levels];
  return {
    stack,
    probe: () => ({ atRoot: stack.length === 0, signature: stack.join('/') }),
    step: vi.fn(() => { if (stack.at(-1) !== 'blocked') stack.pop(); }),
    waitForChange: async (before) => stack.join('/') !== before,
  };
}

describe('unwindToRoot', () => {
  it('sends one Back per level until the root', async () => {
    const s = screen(['menu', 'submenu', 'player']);
    expect(await unwindToRoot(s)).toEqual({ levels: 3, stopped: 'root' });
    expect(s.step).toHaveBeenCalledTimes(3);
  });

  it('is a no-op at the root', async () => {
    const s = screen([]);
    expect(await unwindToRoot(s)).toEqual({ levels: 0, stopped: 'root' });
    expect(s.step).not.toHaveBeenCalled();
  });

  it('stops when a Back changes nothing', async () => {
    const s = screen(['menu', 'blocked']);
    expect(await unwindToRoot(s)).toEqual({ levels: 0, stopped: 'unhandled' });
    expect(s.step).toHaveBeenCalledTimes(1);
  });

  it('stops at the cap', async () => {
    let n = 0;
    const step = vi.fn(() => { n += 1; });
    const result = await unwindToRoot({ probe: () => ({ atRoot: false, signature: String(n) }), step, waitForChange: async () => true });
    expect(result).toEqual({ levels: HOME_MAX_LEVELS, stopped: 'cap' });
    expect(step).toHaveBeenCalledTimes(HOME_MAX_LEVELS);
  });

  it('stops on a cycle (a confirm that opens and closes on alternate Backs)', async () => {
    let open = false;
    const probe = () => ({ atRoot: false, signature: open ? 'game+confirm' : 'game' });
    const result = await unwindToRoot({ probe, step: () => { open = !open; }, waitForChange: async () => true });
    expect(result).toEqual({ levels: 2, stopped: 'cycle' });
  });
});

describe('pollForChange', () => {
  it('resolves true once the signature changes, false after the timeout', async () => {
    // A test clock: on a busy machine 10 ms and 60 ms of real time can end in either order.
    vi.useFakeTimers();
    try {
      let sig = 'a';
      const wait = pollForChange(() => ({ signature: sig }), { timeoutMs: 60, intervalMs: 5, graceMs: 1 });
      setTimeout(() => { sig = 'b'; }, 10);
      const changed = wait('a');
      await vi.advanceTimersByTimeAsync(60);
      expect(await changed).toBe(true);
      const unchanged = wait('b');
      await vi.advanceTimersByTimeAsync(70);
      expect(await unchanged).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
