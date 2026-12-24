import { describe, expect, it } from 'vitest';
import { connectionState, recentUse, softwareState, USE_SLOT_MS } from './deviceState.mjs';

const build = (id, builtAt) => ({ id, builtAt });

describe('software state', () => {
  it('tells stock gear, silent devices and unlisted builds apart', () => {
    expect(softwareState({ ours: false, build: build('a') })).toBe('none');
    expect(softwareState({ ours: true })).toBe('unknown');
    expect(softwareState({ ours: true, build: build('a') })).toBe('unlisted');
  });
  it('is current or behind only against its own newest build', () => {
    expect(softwareState({ ours: true, build: build('a'), newest: build('a') })).toBe('current');
    expect(softwareState({ ours: true, build: build('a'), newest: build('b') })).toBe('behind');
    expect(softwareState({ ours: true, build: build('a', '2026-01-01T00:00:00Z'), newest: build('b', '2026-01-02T00:00:00Z') })).toBe('behind');
  });
  it('does not call a device behind when the list is the older one', () => {
    expect(softwareState({ ours: true, build: build('b', '2026-01-02T00:00:00Z'), newest: build('a', '2026-01-01T00:00:00Z') })).toBe('unlisted');
  });
});

describe('connection state', () => {
  it('separates sleeping on purpose from missing', () => {
    expect(connectionState({ state: 'online' })).toBe('connected');
    expect(connectionState({ state: 'online', sleeps: true })).toBe('connected');
    expect(connectionState({ state: 'online', asleep: true })).toBe('asleep');
    expect(connectionState({ state: 'quiet', sleeps: true })).toBe('asleep');
    expect(connectionState({ state: 'offline', sleeps: true })).toBe('not-heard');
    expect(connectionState({ state: 'quiet' })).toBe('not-heard');
    expect(connectionState({ state: 'unknown' })).toBe('unknown');
    expect(connectionState({ state: 'unknown', lastSeenAt: 1 })).toBe('not-heard');
  });
});

describe('recent use', () => {
  const now = 1000 * USE_SLOT_MS + 5;
  it('adds this quarter hour once, and forgets what is over a day old', () => {
    expect(recentUse([1000 - 96, 1000 - 95, 'x'], now, true)).toEqual([905, 1000]);
    expect(recentUse([1000], now, true)).toEqual([1000]);
    expect(recentUse(undefined, now, false)).toEqual([]);
  });
});
