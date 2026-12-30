import { describe, expect, it, vi } from 'vitest';
import { canonicalFleetEntries } from './browserLiveness.js';
import { renderHook } from '@testing-library/react';

const snapshots = new Map([
  ['playing', { snapshot: { state: 'playing' }, offline: false }],
  ['paused', { snapshot: { state: 'paused' }, offline: false }],
  ['offline', { snapshot: { state: 'playing' }, offline: true }],
]);
let activities, connection;
const store = {
  subscribeAll: vi.fn(() => () => {}),
  getAll: vi.fn(() => snapshots),
};
vi.mock("./useFleetContext.js", () => ({
  useFleetContext: () => ({ store, activities, connection, registry:{byId:new Map([['browser:alias',{id:'fleet:playing'}]])}, devices: [{ id: 'playing' }, { id: 'paused' }, { id: 'offline' }] }),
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

it('says how much of what it counts is old activity', () => {
  const frame = { status: { reachable: true }, activities: [{ id: 'l' }] };
  try {
    activities = new Map([['playing', frame], ['paused', frame]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 2 }, old: 0 });
    activities = new Map([['playing', frame], ['paused', { ...frame, stale: true }]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 2 }, old: 1 });
    // An old answer that said nothing was on is not in the count.
    activities = new Map([['playing', frame], ['paused', { ...frame, activities: [], stale: true }]]);
    expect(renderHook(() => useFleetSummary()).result.current).toMatchObject({ live: { length: 1 }, old: 0 });
  } finally { activities = undefined; }
});

describe('what is on now, and what was on when a screen was last heard', () => {
  const frame = { status: { reachable: true }, activities: [{ id: 'l' }] };
  const summary = () => renderHook(() => useFleetSummary()).result.current;
  const having = (entries, run) => {
    const before = new Map(snapshots);
    for (const [id, entry] of entries) snapshots.set(id, entry);
    try { run(); } finally {
      snapshots.clear();
      for (const [id, entry] of before) snapshots.set(id, entry);
      activities = undefined;
      connection = undefined;
    }
  };

  it('a screen that has gone unheard is not playing now', () => having([
    ['playing', { snapshot: { state: 'playing' }, isStale: true }],
  ], () => {
    expect(summary()).toMatchObject({ playing: 0, paused: 1, onNow: 1, onBefore: 1 });
  }));

  it('without a link to the house nothing is on now, whatever a browser last said', () => having([
    ['browser:alias', { snapshot: { state: 'playing' }, connected: true, isStale: false }],
  ], () => {
    connection = 'lost';
    expect(summary()).toMatchObject({ playing: 0, paused: 0, onNow: 0, onBefore: 2 });
  }));

  it('counts a screen once, by its playback or by what it is in use for', () => having([], () => {
    activities = new Map([['playing', frame], ['offline', frame]]);
    expect(summary()).toMatchObject({ playing: 1, onNow: 3, onBefore: 0 });
  }));

  it('a fresh read that nothing is on outweighs an old report of playback; an old one does not', () => having([
    ['playing', { snapshot: { state: 'playing' }, isStale: true }],
  ], () => {
    activities = new Map([['playing', { ...frame, activities: [] }]]);
    expect(summary()).toMatchObject({ onNow: 1, onBefore: 0 });
    activities = new Map([['playing', { ...frame, activities: [], stale: true }]]);
    expect(summary()).toMatchObject({ onNow: 1, onBefore: 1 });
  }));
});
