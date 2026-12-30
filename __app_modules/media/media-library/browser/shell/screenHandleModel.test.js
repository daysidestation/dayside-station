import { describe, it, expect } from 'vitest';
import { handlePlayView, pickHandleScreen } from "./screenHandleModel.js";

const entries = {
  tv: { snapshot: { state: 'playing', currentItem: { title: 'Bluey' } } },
  kitchen: { snapshot: { state: 'paused', currentItem: { title: 'Jazz' } } },
  idle: { snapshot: { state: 'idle', currentItem: null } },
  off: { offline: true, snapshot: { state: 'playing', currentItem: { title: 'x' } } },
};
const entryFor = (id) => entries[id] ?? null;

describe('a game the screen reports by its own id', () => {
  const record = { kind: 'play', phase: 'confirmed', targetId: 'tv', item: { contentId: 'retroarch:gb/sample-game' } };
  const entry = (contentId) => ({ snapshot: { state: 'paused', currentItem: { contentId } } });
  it('is ours, and not something else that took the screen', () => {
    expect(handlePlayView({ record, entry: entry('arcade:gb/sample-game') })).toMatchObject({ status: 'paused' });
    expect(handlePlayView({ record: { ...record, phase: 'unconfirmed' }, entry: entry('arcade:gb/sample-game') })).toMatchObject({ status: 'paused' });
    expect(handlePlayView({ record, entry: entry('plex:1') })).toMatchObject({ status: 'preempted' });
  });
});

describe('pickHandleScreen (STEER.1a/AC4)', () => {
  it('prefers the screen most recently steered while it is playing or paused', () => {
    expect(pickHandleScreen({ lastSteeredId: 'kitchen', aimIds: ['tv'], entryFor })).toEqual({ deviceId: 'kitchen', why: 'steered' });
  });
  it('falls back to an aimed screen that is playing', () => {
    expect(pickHandleScreen({ lastSteeredId: 'idle', aimIds: ['idle', 'tv'], entryFor })).toEqual({ deviceId: 'tv', why: 'aimed' });
  });
  it('is none when the screen is idle, offline, unknown or this device', () => {
    expect(pickHandleScreen({ lastSteeredId: 'idle', aimIds: [], entryFor })).toBeNull();
    expect(pickHandleScreen({ lastSteeredId: 'off', aimIds: ['nope'], entryFor })).toBeNull();
    expect(pickHandleScreen({ lastSteeredId: 'tv', aimIds: [], entryFor, isLocal: (id) => id === 'tv' })).toBeNull();
    expect(pickHandleScreen({ entryFor })).toBeNull();
  });
});

describe('a screen between two items', () => {
  const loading = { snapshot: { state: 'loading', currentItem: { contentId: 'films:1', title: 'Bluey' } } };
  it('keeps its bar while the next one loads', () => {
    expect(pickHandleScreen({ lastSteeredId: 'tv', entryFor: () => loading })).toEqual({ deviceId: 'tv', why: 'steered' });
    expect(handlePlayView({ record: { targetId: 'tv', phase: 'confirmed', contentId: 'films:1' }, entry: loading, seenActive: true }).status).toBe('playing');
  });
  it('is not said to play what nobody saw begin', () => {
    expect(handlePlayView({ record: { targetId: 'tv', phase: 'unconfirmed', contentId: 'films:1' }, entry: loading }).status).toBe('failed');
  });
});
