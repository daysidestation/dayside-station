import { describe, expect, it } from 'vitest';
import { composeReflexBallScanWindows } from './reflexBallScanWindows.mjs';

describe('composeReflexBallScanWindows', () => {
  it('registers the pick windows on the identity relay, so an open picker claims a recognised scan', () => {
    const listeners = [];
    const pickChecks = [];
    const identityRelay = {
      onMatched: (fn) => { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
      onPickWindow: (fn) => { pickChecks.push(fn); return () => pickChecks.splice(pickChecks.indexOf(fn), 1); },
    };
    const { windows, unsubscribe } = composeReflexBallScanWindows({ identityRelay, clock: { now: () => 0 } });
    expect(listeners).toHaveLength(1);
    expect(pickChecks).toHaveLength(1);
    expect(pickChecks[0]()).toBe(false);
    expect(listeners[0]({ userId: 'player-a', admin: false })).toBe(false);
    windows.open({ clientId: 'screen-1' });
    expect(listeners[0]({ userId: 'player-a', admin: false })).toBe(true);
    expect(pickChecks[0]()).toBe(true);
    unsubscribe();
    expect(listeners).toHaveLength(0);
    expect(pickChecks).toHaveLength(0);
  });

  it('still gives windows (inert) without a relay', () => {
    const { windows, unsubscribe } = composeReflexBallScanWindows({});
    expect(windows.open({ clientId: 'screen-1' })).toBeTruthy();
    expect(unsubscribe).toBeNull();
  });
});
