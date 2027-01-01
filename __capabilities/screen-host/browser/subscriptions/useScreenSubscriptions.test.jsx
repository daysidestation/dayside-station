import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React from 'react';
import { useScreenSubscriptions } from './useScreenSubscriptions.js';

// Capture the callback passed to useWebSocketSubscription so tests can invoke it
let capturedFilter = null;
let capturedCallback = null;

vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (filter, callback) => {
    capturedFilter = filter;
    capturedCallback = callback;
  },
}));

describe('useScreenSubscriptions', () => {
  let showOverlay;
  let dismissOverlay;
  let widgetRegistry;
  const FakePiano = () => <div>Piano</div>;

  beforeEach(() => {
    capturedFilter = null;
    capturedCallback = null;
    showOverlay = vi.fn();
    dismissOverlay = vi.fn();
    widgetRegistry = {
      get: vi.fn((name) => {
        if (name === 'piano') return FakePiano;
        return null;
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderSubscriptions(config, options = {}) {
    return renderHook(() =>
      useScreenSubscriptions(config, showOverlay, dismissOverlay, widgetRegistry, options)
    );
  }

  it('blocks piano opens and dismissals at the deadline without pausing unrelated events', () => {
    let current = true;
    const config = {
      midi: { response: { overlay: 'piano' }, dismiss: { event: 'end' } },
      camera: { response: { overlay: 'camera' } },
    };
    widgetRegistry.get.mockReturnValue(FakePiano);
    renderSubscriptions(config, { canOpenPiano: () => current });
    current = false;
    act(() => {
      capturedCallback({ topic: 'midi', event: 'start' });
      capturedCallback({ topic: 'midi', event: 'end' });
      capturedCallback({ topic: 'camera' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(showOverlay.mock.calls[0][1].topic).toBe('camera');
    expect(dismissOverlay).not.toHaveBeenCalled();
  });

  it('IF09.2: each screen subscribed to the trigger topic shows its own overlay; another topic shows none', () => {
    const screenFor = (topic) => {
      const show = vi.fn();
      renderHook(() => useScreenSubscriptions(
        { [topic]: { on: { event: 'trigger.fired' }, response: { overlay: 'piano' } } }, show, vi.fn(), widgetRegistry, {}));
      return { show, hear: capturedCallback };
    };
    const screens = [screenFor('trigger:den:nfc'), screenFor('trigger:den:nfc'), screenFor('trigger:hall:nfc')];
    const fired = { topic: 'trigger:den:nfc', type: 'trigger.fired', ok: false, receipt: 'accepted', effect: 'failed', code: 'DISPATCH_FAILED' };
    act(() => { for (const screen of screens) screen.hear(fired); });
    expect(screens.map(screen => screen.show.mock.calls.length)).toEqual([1, 1, 0]);
    // The overlay receives the outcome, so it can tell a failure from a success.
    expect(screens[0].show.mock.calls[0][1]).toMatchObject({ effect: 'failed', code: 'DISPATCH_FAILED' });
  });

  it('subscribes to topics declared in config', () => {
    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
      },
    };

    renderSubscriptions(config);

    expect(capturedFilter).toEqual(['midi']);
  });

  it('subscribes to multiple topics', () => {
    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
      },
      fitness: {
        response: { overlay: 'piano', mode: 'pip' },
      },
    };

    renderSubscriptions(config);

    expect(capturedFilter).toEqual(['midi', 'fitness']);
  });

  it('requests no topics when config is empty', () => {
    renderSubscriptions({});

    expect(capturedFilter).toEqual([]);
  });

  it('requests no topics when config is undefined', () => {
    renderSubscriptions(undefined);

    expect(capturedFilter).toEqual([]);
  });

  it('filters by on.event when present', () => {
    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen', priority: 'high' },
      },
    };

    renderSubscriptions(config);

    // Send a non-matching event
    act(() => {
      capturedCallback({ topic: 'midi', event: 'note_on' });
    });
    expect(showOverlay).not.toHaveBeenCalled();

    // Send the matching event
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(showOverlay).toHaveBeenCalledWith(
      FakePiano,
      expect.objectContaining({ topic: 'midi', event: 'session_start' }),
      { mode: 'fullscreen', priority: 'high', timeout: undefined }
    );
  });

  it('triggers on any message when no on.event filter', () => {
    const config = {
      midi: {
        response: { overlay: 'piano', mode: 'fullscreen' },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'anything' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(1);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'something_else' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(2);
  });

  it('calls dismissOverlay when dismiss event received', () => {
    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
        dismiss: { event: 'session_end' },
      },
    };

    renderSubscriptions(config);

    // Trigger the overlay first
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(1);

    // Send dismiss event
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_end' });
    });
    expect(dismissOverlay).toHaveBeenCalledTimes(1);
    expect(dismissOverlay).toHaveBeenCalledWith('fullscreen');
  });

  it('dismisses with the correct mode', () => {
    const config = {
      midi: {
        response: { overlay: 'piano', mode: 'pip' },
        dismiss: { event: 'session_end' },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_end' });
    });
    expect(dismissOverlay).toHaveBeenCalledWith('pip');
  });

  it('does not show overlay if widget not in registry', () => {
    const config = {
      midi: {
        response: { overlay: 'nonexistent', mode: 'fullscreen' },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });
    expect(showOverlay).not.toHaveBeenCalled();
    expect(widgetRegistry.get).toHaveBeenCalledWith('nonexistent');
  });

  it('ignores messages for topics not in config', () => {
    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'fitness', event: 'session_start' });
    });
    expect(showOverlay).not.toHaveBeenCalled();
  });

  it.each(['expired', 'replaced', 'same widget reopened', 'current'])('checks the original and reset timers when %s', (reason) => {
    vi.useFakeTimers();
    try {
      for (const reset of [false, true]) {
        const config = { midi: { on: { event: 'start' }, response: { overlay: 'piano' }, dismiss: { inactivity: 5 } } };
        let live = true;
        const canOpenPiano = () => live;
        const { rerender, unmount } = renderHook(options =>
          useScreenSubscriptions(config, showOverlay, dismissOverlay, widgetRegistry, { canOpenPiano, ...options }));
        act(() => capturedCallback({ topic: 'midi', event: 'start' }));
        const props = showOverlay.mock.calls.at(-1)[1];
        rerender({ fullscreenComponent: FakePiano, fullscreenIdentity: { props } });
        if (reset) act(() => capturedCallback({ topic: 'midi', event: 'note' }));
        if (reason === 'expired') live = false;
        if (reason === 'replaced') rerender({ fullscreenComponent: () => null });
        if (reason === 'same widget reopened') rerender({ fullscreenComponent: FakePiano, fullscreenIdentity: { props: {} } });
        act(() => vi.advanceTimersByTime(5000));
        expect(dismissOverlay).toHaveBeenCalledTimes(reason === 'current' ? 1 : 0);
        unmount();
        dismissOverlay.mockClear();
      }
    } finally { vi.useRealTimers(); }
  });

  it('handles inactivity dismiss timer', () => {
    vi.useFakeTimers();

    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
        dismiss: { inactivity: 5 },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });
    expect(showOverlay).toHaveBeenCalledTimes(1);
    expect(dismissOverlay).not.toHaveBeenCalled();

    // Advance time past inactivity threshold
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(dismissOverlay).toHaveBeenCalledTimes(1);
    expect(dismissOverlay).toHaveBeenCalledWith('fullscreen');

    vi.useRealTimers();
  });

  it('resets inactivity timer on new trigger event', () => {
    vi.useFakeTimers();

    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
        dismiss: { inactivity: 5 },
      },
    };

    renderSubscriptions(config);

    // First trigger
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });

    // Advance 3 seconds
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(dismissOverlay).not.toHaveBeenCalled();

    // Retrigger (resets timer)
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });

    // Advance another 3 seconds (6 total from first, 3 from second)
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(dismissOverlay).not.toHaveBeenCalled();

    // Advance to 5 seconds from second trigger
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(dismissOverlay).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it('clears inactivity timer on dismiss event', () => {
    vi.useFakeTimers();

    const config = {
      midi: {
        on: { event: 'session_start' },
        response: { overlay: 'piano', mode: 'fullscreen' },
        dismiss: { event: 'session_end', inactivity: 5 },
      },
    };

    renderSubscriptions(config);

    // Trigger overlay (starts inactivity timer)
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_start' });
    });

    // Dismiss via event before inactivity fires
    act(() => {
      capturedCallback({ topic: 'midi', event: 'session_end' });
    });
    expect(dismissOverlay).toHaveBeenCalledTimes(1);

    // Advance past inactivity - should NOT dismiss again
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(dismissOverlay).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it('defaults mode to fullscreen when not specified in response', () => {
    const config = {
      midi: {
        response: { overlay: 'piano' },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'anything' });
    });
    expect(showOverlay).toHaveBeenCalledWith(
      FakePiano,
      expect.objectContaining({ topic: 'midi', event: 'anything' }),
      { mode: 'fullscreen', priority: undefined, timeout: undefined }
    );
  });

  it('passes timeout option for toast mode', () => {
    const config = {
      midi: {
        response: { overlay: 'piano', mode: 'toast', timeout: 5000 },
      },
    };

    renderSubscriptions(config);

    act(() => {
      capturedCallback({ topic: 'midi', event: 'note_on' });
    });
    expect(showOverlay).toHaveBeenCalledWith(
      FakePiano,
      expect.objectContaining({ topic: 'midi', event: 'note_on' }),
      { mode: 'toast', priority: undefined, timeout: 5000 }
    );
  });

  describe('guard', () => {
    it('skips trigger when guard is "no_overlay" and overlay is active', () => {
      const config = {
        midi: {
          on: { event: 'session_start' },
          guard: 'no_overlay',
          response: { overlay: 'piano', mode: 'fullscreen' },
        },
      };

      renderSubscriptions(config, { hasOverlay: true });

      act(() => capturedCallback({ topic: 'midi', event: 'session_start' }));
      expect(showOverlay).not.toHaveBeenCalled();
    });

    it('allows trigger when guard is "no_overlay" and no overlay is active', () => {
      const config = {
        midi: {
          on: { event: 'session_start' },
          guard: 'no_overlay',
          response: { overlay: 'piano', mode: 'fullscreen' },
        },
      };

      renderSubscriptions(config, { hasOverlay: false });

      act(() => capturedCallback({ topic: 'midi', event: 'session_start' }));
      expect(showOverlay).toHaveBeenCalledTimes(1);
    });
  });

  describe('also_on', () => {
    it('triggers on also_on event when primary does not match', () => {
      const config = {
        midi: {
          on: { event: 'session_start' },
          also_on: { event: 'note_on' },
          response: { overlay: 'piano', mode: 'fullscreen' },
        },
      };

      renderSubscriptions(config, { hasOverlay: false });

      act(() => capturedCallback({ topic: 'midi', event: 'note_on' }));
      expect(showOverlay).toHaveBeenCalledTimes(1);
    });

    it('blocks also_on when its condition is "no_overlay" and overlay is active', () => {
      const config = {
        midi: {
          on: { event: 'session_start' },
          also_on: { event: 'note_on', condition: 'no_overlay' },
          response: { overlay: 'piano', mode: 'fullscreen' },
        },
      };

      renderSubscriptions(config, { hasOverlay: true });

      act(() => capturedCallback({ topic: 'midi', event: 'note_on' }));
      expect(showOverlay).not.toHaveBeenCalled();
    });

    it('does not trigger on unmatched events even with also_on configured', () => {
      const config = {
        midi: {
          on: { event: 'session_start' },
          also_on: { event: 'note_on' },
          response: { overlay: 'piano', mode: 'fullscreen' },
        },
      };

      renderSubscriptions(config, { hasOverlay: false });

      act(() => capturedCallback({ topic: 'midi', event: 'some_other_event' }));
      expect(showOverlay).not.toHaveBeenCalled();
    });
  });

  describe('paused: another screen in the room is in charge', () => {
    const config = { midi: { on: { event: 'session_start' }, response: { overlay: 'piano', mode: 'fullscreen' } } };
    const mount = (props) => renderHook((options) => useScreenSubscriptions(config, showOverlay, dismissOverlay, widgetRegistry, options), { initialProps: props });

    it('hears nothing, and hears again afterwards', () => {
      const { rerender } = mount({ paused: true });
      expect(capturedFilter).toEqual([]);
      rerender({ paused: false });
      expect(capturedFilter).toEqual(['midi']);
    });

    it('catching up: opens nothing meanwhile, then what was last asked for, once and only if it is recent', () => {
      vi.useFakeTimers({ now: 1_000_000 });
      const { rerender } = mount({ paused: true, catchUp: true });
      const press = (event = 'session_start') => act(() => capturedCallback({ topic: 'midi', event }));
      const resume = () => { showOverlay.mockClear(); rerender({ paused: false, catchUp: true }); const { length } = showOverlay.mock.calls; rerender({ paused: true, catchUp: true }); return length; };
      press();
      press('note_off');
      expect(showOverlay).not.toHaveBeenCalled();
      expect([resume(), resume()]).toEqual([1, 0]);
      press();
      vi.advanceTimersByTime(16_000);
      expect(resume()).toBe(0);
      vi.useRealTimers();
    });

    it('closes what a topic opened', () => {
      const { rerender } = mount({ paused: false });
      act(() => capturedCallback({ topic: 'midi', event: 'session_start' }));
      expect(showOverlay).toHaveBeenCalled();
      rerender({ paused: true, fullscreenComponent: FakePiano });
      expect(dismissOverlay).toHaveBeenCalledWith('fullscreen');
    });

    it('leaves what a command opened since', () => {
      const { rerender } = mount({ paused: false });
      act(() => capturedCallback({ topic: 'midi', event: 'session_start' }));
      rerender({ paused: true, fullscreenComponent: () => null });
      expect(dismissOverlay).not.toHaveBeenCalled();
    });
  });
});
