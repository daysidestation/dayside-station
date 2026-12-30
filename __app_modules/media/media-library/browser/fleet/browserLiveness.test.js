import { describe, expect, it } from 'vitest';
import { browserDisplayState, canonicalFleetEntries, sortFleetDevices } from "./browserLiveness.js";

describe('browser fleet liveness', () => {
  it('marks a silent disconnected browser uncertain after two minutes, not immediately off', () => {
    expect(browserDisplayState({ connected: false, lastHeardMs: 119_999, state: 'idle' })).toBe('idle');
    expect(browserDisplayState({ connected: false, lastHeardMs: 120_001, state: 'idle' })).toBe('uncertain');
  });

  it('keeps connected idle browsers idle and sorts playing rows before idle and uncertain rows', () => {
    expect(browserDisplayState({ connected: true, lastHeardMs: 90_000, state: 'idle' })).toBe('idle');
    expect(sortFleetDevices([
      { id: 'uncertain', displayState: 'uncertain' },
      { id: 'idle', displayState: 'idle' },
      { id: 'playing', displayState: 'playing' },
      { id: 'paused', displayState: 'paused' },
    ]).map(({ id }) => id)).toEqual(['playing', 'paused', 'idle', 'uncertain']);
  });

  const stateOfTv = (entry, nowMs) => canonicalFleetEntries(new Map([['tv', entry]]), new Map(), nowMs).get('tv').displayState;

  it('shows an offline device as off even if its last snapshot said playing', () => {
    expect(stateOfTv({ snapshot: { state: 'playing' }, offline: true })).toBe('off');
  });

  it('trusts a silent device\'s last snapshot for two minutes, then shows uncertain, not playing forever', () => {
    const lastSeenAt = '2026-01-01T00:00:00.000Z';
    const entry = { snapshot: { state: 'playing' }, offline: false, lastSeenAt };
    expect(stateOfTv(entry, Date.parse(lastSeenAt) + 119_999)).toBe('playing');
    expect(stateOfTv(entry, Date.parse(lastSeenAt) + 120_000)).toBe('uncertain');
  });

  it('ranks ready, ended, and error sessions above off and unknown devices', () => {
    const order = sortFleetDevices([
      { id: 'off-device', displayState: 'off' },
      { id: 'unknown-device', displayState: 'unknown' },
      { id: 'ready-device', displayState: 'ready' },
      { id: 'ended-device', displayState: 'ended' },
      { id: 'error-device', displayState: 'error' },
    ]).map(d => d.id);
    for (const liveDeviceId of ['ready-device', 'ended-device', 'error-device']) {
      expect(order.indexOf(liveDeviceId)).toBeLessThan(order.indexOf('off-device'));
      expect(order.indexOf(liveDeviceId)).toBeLessThan(order.indexOf('unknown-device'));
    }
    expect(order.indexOf('off-device')).toBeLessThan(order.indexOf('unknown-device'));
  });

  it('measures configured-device silence from receipt time, not a skewed sender clock', () => {
    const receivedAt = '2026-01-01T00:05:00.000Z';
    // The kiosk's clock is five minutes behind: its own `ts` alone would
    // already read as long past the two-minute window.
    const entry = { snapshot: { state: 'playing' }, offline: false, lastSeenAt: '2026-01-01T00:00:00.000Z', receivedAt };
    expect(stateOfTv(entry, Date.parse(receivedAt) + 1_000)).toBe('playing');
    expect(stateOfTv(entry, Date.parse(receivedAt) + 120_000)).toBe('uncertain');
  });

  it('treats two minutes of silence as uncertain even when the browser was last reported connected', () => {
    // A missed disconnect (observer WS down, server restart) must not leave
    // a browser reading Playing forever.
    expect(browserDisplayState({ connected: true, lastHeardMs: 119_999, state: 'playing' })).toBe('playing');
    expect(browserDisplayState({ connected: true, lastHeardMs: 120_000, state: 'playing' })).toBe('uncertain');
  });
});
