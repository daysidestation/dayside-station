import { describe, expect, it, vi } from 'vitest';
import { canonicalFleetEntries } from './browserLiveness.js';
import { renderHook } from '@testing-library/react';

const snapshots = new Map([
  ['playing', { snapshot: { state: 'playing' }, offline: false }],
  ['paused', { snapshot: { state: 'paused' }, offline: false }],
  ['offline', { snapshot: { state: 'playing' }, offline: true }],
]);
let activities;
const store = {
  subscribeAll: vi.fn(() => () => {}),
  getAll: vi.fn(() => snapshots),
};
vi.mock("./useFleetContext.js", () => ({
  useFleetContext: () => ({ store, activities, registry:{byId:new Map([['browser:alias',{id:'fleet:playing'}]])}, devices: [{ id: 'playing' }, { id: 'paused' }, { id: 'offline' }] }),
}));

import { useFleetSummary } from "./useFleetSummary.js";

describe('useFleetSummary', () => {
  it('counts a merged browser and its fleet screen only once',()=>{
    snapshots.set('browser:alias',{snapshot:{state:'playing'},offline:false});
    try {
      const {result}=renderHook(()=>useFleetSummary());
      expect(result.current).toMatchObject({playing:1,active:2});
    } finally { snapshots.delete('browser:alias'); }
  });

  it('counts online playing and paused snapshots separately', () => {
    const { result } = renderHook(() => useFleetSummary());
    expect(result.current).toMatchObject({ playing: 1, paused: 1, active: 2, total: 3 });
  });
});

it('selects live browser playback over idle configured state', () => {
  const old = snapshots.get('playing');
  snapshots.set('playing', {snapshot: {state: 'idle'}});
  snapshots.set('browser:alias', {snapshot: {state: 'playing'}, connected: true});
  try {
    const {result} = renderHook(() => useFleetSummary());
    expect(result.current).toMatchObject({playing:1,active:2});
  } finally {
    snapshots.set('playing', old);
    snapshots.delete('browser:alias');
  }
});

it('breaks active ties by receipt, canonical ID, then lexical source regardless of insertion order', () => {
  const screen = {id: 'fleet:tv'};
  const lookup = new Map(['fleet:other', 'browser:b', 'browser:a'].map(key => [key, screen]));
  const playing = receivedAt => ({connected:true, receivedAt, snapshot:{state:'playing'}});
  const rows = [['browser:b', playing(100)], ['browser:a', playing(100)]];
  function check(sourceId) {
    for (const order of [rows, [...rows].reverse()]) {
      const selected = canonicalFleetEntries(new Map(order), lookup, 200);
      expect([...selected.keys()]).toEqual(['tv']);
      expect(selected.get('tv').sourceId).toBe(sourceId);
    }
  }
  check('browser:a');
  rows.push(['tv', playing(100)]);
  check('tv');
  rows.push(['other', playing(110)]);
  check('other');
});

it('says when what it counts includes old activity', () => {
  const frame = { status: { reachable: true }, activities: [{ id: 'l' }] };
  try {
    activities = new Map([['playing', frame], ['paused', frame]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 2 }, old: false });
    activities = new Map([['playing', frame], ['paused', { ...frame, stale: true }]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 2 }, old: true });
    // An old answer that said nothing was on is not in the count.
    activities = new Map([['playing', frame], ['paused', { ...frame, activities: [], stale: true }]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 1 }, old: false });
  } finally { activities = undefined; }
});
