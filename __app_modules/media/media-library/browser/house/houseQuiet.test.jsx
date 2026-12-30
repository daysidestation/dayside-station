// RQ-STEER-13 (STEER.11a): Pause all / Stop all fan out over each screen's
// session transport; Resume all restores exactly the screens that were
// playing; screens that couldn't be reached are listed.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, act, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { HouseQuietBar } from "./HouseQuietControls.jsx";
import { getLocalPlayerFeatures } from "../session/localPlayerFeatures.js";
import { planQuiet, useHouseQuiet } from "./houseQuiet.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { createLocalSessionController } from "../session/LocalSessionController.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";

// What the page says is on (fleet/houseNow.js) is what these go to.
const on = (ids) => new Map(Object.entries(ids).map(([id, kind]) => [id, { kind, sure: true }]));
const ON = on({ 'livingroom-tv': 'playing', 'office-tv': 'paused', 'browser:me': 'playing' });
const devices = [
  { id: 'livingroom-tv', name: 'Den TV', state: 'playing' },
  { id: 'office-tv', name: 'Office', state: 'paused' },
  { id: 'speaker-white', name: 'Bedroom speaker', state: 'off' },
  { id: 'garage-tv', name: 'Garage', state: 'idle' },
  { id: 'browser:me', name: 'My phone', isLocal: true, state: 'playing' },
];
const entries = {
  'livingroom-tv': { snapshot: { state: 'playing' } },
  'office-tv': { snapshot: { state: 'paused' } },
  'speaker-white': { snapshot: { state: 'playing' }, offline: true },
};
const getEntry = (id) => entries[id] ?? null;

describe('planQuiet', () => {
  it('pauses what is playing, here included, and names what plays and cannot be reached without sending', () => {
    const plan = planQuiet('pause', { devices, on: on({ 'livingroom-tv': 'playing', 'speaker-white': 'playing' }), getEntry, localState: 'playing' });
    expect(plan.targets.map((t) => t.id)).toEqual(['livingroom-tv', 'local']);
    expect(plan.missed).toEqual([{ id: 'speaker-white', name: 'Bedroom speaker', reason: 'not reachable' }]);
  });

  it('leaves alone what is in use without playback, and what is only remembered', () => {
    const now = new Map([['livingroom-tv', { kind: 'inUse', sure: true }], ['office-tv', { kind: 'playing', sure: false }]]);
    for (const verb of ['pause', 'stop']) expect(planQuiet(verb, { devices, on: now, getEntry })).toEqual({ targets: [], missed: [], left: [] });
  });

  const game = (over = {}) => ({ activities: [{ id: 'game-1', schema: 'game.session', version: 1, label: 'Sample Game', primary: true, payload: { gameId: 'gb/sample-game', title: 'Sample Game' }, ...over }] });
  it('pause passes over a game, which has none', () => {
    const now = new Map([...ON, ['office-tv', { kind: 'playing', sure: true }]]);
    const plan = planQuiet('pause', { devices, on: now, getEntry, activities: new Map([['office-tv', game()]]) });
    expect(plan.targets.map((t) => t.id)).toEqual(['livingroom-tv']);
    expect(plan).toMatchObject({ missed: [], left: [] });
  });
  it.each(['inUse', 'playing'])('stop leaves a game on (%s), and names it with the device it is on', (kind) => {
    const now = new Map([...ON, ['office-tv', { kind, sure: true }]]);
    const plan = planQuiet('stop', { devices, on: now, getEntry, activities: new Map([['office-tv', game()]]) });
    expect(plan.targets.map((t) => t.id)).toEqual(['livingroom-tv']);
    expect(plan.left).toEqual([{ id: 'office-tv', deviceId: 'office-tv', name: 'Office', title: 'Sample Game', activityId: 'game-1', contentId: 'gb/sample-game' }]);
  });
  it('knows a game by what the device reports when it tells no activity', () => {
    const item = { contentId: 'retroarch:gb/sample-game', format: 'game', title: 'Sample Game' };
    const plan = planQuiet('stop', { devices, on: ON, getEntry: () => ({ snapshot: { state: 'playing', currentItem: item } }) });
    expect(plan.targets).toEqual([]);
    expect(plan.left[0]).toMatchObject({ title: 'Sample Game', activityId: null, contentId: 'retroarch:gb/sample-game' });
    expect(plan.left).toHaveLength(2);
  });

  it('stops anything active, paused included', () => {
    const plan = planQuiet('stop', { devices, on: ON, getEntry, localState: 'paused' });
    expect(plan.targets.map((t) => t.id)).toEqual(['livingroom-tv', 'office-tv', 'local']);
  });

  it('stop reaches an idle screen that still has music behind a slideshow, as music-only', () => {
    const idleWithMusic = { ...entries, 'garage-tv': { snapshot: { state: 'idle', controls: { musicBehind: { contentId: 'plex:5', state: 'playing' } } } } };
    const plan = planQuiet('stop', { devices, getEntry: (id) => idleWithMusic[id] ?? null, localState: null });
    expect(plan.targets).toContainEqual({ id: 'garage-tv', name: 'Garage', musicOnly: true });
    // Pause all never touches it, and an idle screen without music is left alone.
    expect(planQuiet('pause', { devices, getEntry: (id) => idleWithMusic[id] ?? null }).targets.map((t) => t.id)).not.toContain('garage-tv');
    expect(planQuiet('stop', { devices, getEntry }).targets.map((t) => t.id)).not.toContain('garage-tv');
  });

  it('stop includes this device when it is idle with music kept', () => {
    const plan = planQuiet('stop', { devices, getEntry, localState: 'idle', localMusic: true });
    expect(plan.targets).toContainEqual({ id: 'local', name: 'This browser', musicOnly: true });
  });

  it('resumes exactly the remembered screens', () => {
    const plan = planQuiet('resume', { devices, getEntry, localState: 'paused', resumable: ['office-tv', 'local'] });
    expect(plan.targets.map((t) => t.id)).toEqual(['office-tv', 'local']);
  });
});

const NO_ENTRIES = new Map();
const storeOf = (roster, lookup) => {
  const all = new Map(roster.flatMap(({ id, sourceId }) => [id, sourceId]).filter((id) => id && lookup(id)).map((id) => [id, lookup(id)]));
  return { getEntry: lookup, getAll: () => all, subscribeAll: () => () => {} };
};
const noHouse = { devices: [], store: { getEntry: () => null, getAll: () => NO_ENTRIES, subscribeAll: () => () => {} } };

function harness({ controllers, localTransport, resumable = null, roster = devices, lookup = getEntry, activities }) {
  let captured;
  const setResumable = vi.fn();
  const recordLocal = vi.fn();
  const fleet = {
    devices: roster, store: storeOf(roster, lookup), quiet: { resumable, setResumable }, activities,
  };
  function Probe() { captured = useHouseQuiet(); return null; }
  render(
    <FleetContext.Provider value={fleet}>
      <PeekContext.Provider value={{ getController: (id) => controllers[id] }}>
        <LocalSessionContext.Provider value={{ controller: { getSnapshot: () => ({ state: 'playing' }), subscribe: () => () => {}, transport: localTransport } }}>
          <DispatchContext.Provider value={{ recordLocal }}>
            <Probe />
          </DispatchContext.Provider>
        </LocalSessionContext.Provider>
      </PeekContext.Provider>
    </FleetContext.Provider>,
  );
  return { get: () => captured, setResumable, recordLocal };
}

describe('useHouseQuiet', () => {
  it.each(['absent', 'idle', 'offline'])('controls the selected alias when the canonical browser is %s', async state => {
    const sourceId = 'browser:new';
    const roster = [{ id: 'browser:old', sourceId, name: 'Den', state: 'playing' }];
    const source = { snapshot: { state: 'playing' } };
    const canonical = state === 'absent' ? null : { offline: state === 'offline', snapshot: { state } };
    const lookup = id => id === sourceId ? source : canonical;
    const transport = { pause: vi.fn(), play: vi.fn(), stop: vi.fn() };
    const options = { roster, lookup, controllers: { [sourceId]: { transport } }, localTransport: { pause: vi.fn(), stop: vi.fn() } };
    const h = harness(options);
    await act(async () => { await h.get().pauseAll(); });
    expect(transport.pause).toHaveBeenCalledOnce();
    expect(h.setResumable).toHaveBeenCalledWith([sourceId, 'local']);
    const resumed = harness({ ...options, resumable: [sourceId] });
    await act(async () => { await resumed.get().resumeAll(); });
    expect(transport.play).toHaveBeenCalledOnce();
    await act(async () => { await h.get().stopAll(); });
    expect(transport.stop).toHaveBeenCalledOnce();
    source.offline = true;
    expect(planQuiet('resume', { devices: roster, getEntry: lookup, resumable: [sourceId] }).missed)
      .toEqual([{ id: sourceId, name: 'Den', reason: 'not reachable' }]);
  });

  it('updates the mounted house controls when the local session reports playback', async () => {
    const controller = createLocalSessionController({ clientId: 'c1' });
    const pause = vi.fn();
    controller.setPlayerHandle({ pause });
    controller.queue.playNow({ contentId: 'plex:1', format: 'audio', title: 'Arrival' });
    controller.onPlayerStateChange('paused', 'plex:1');
    const unsubscribe = vi.fn();
    const originalSubscribe = controller.subscribe;
    const subscribe = vi.spyOn(controller, 'subscribe').mockImplementation(listener => {
      const dispose = originalSubscribe(listener);
      return () => { dispose(); unsubscribe(); };
    });
    const view = render(
      <MantineProvider>
        <FleetContext.Provider value={noHouse}>
          <LocalSessionContext.Provider value={{ controller }}><HouseQuietBar /></LocalSessionContext.Provider>
        </FleetContext.Provider>
      </MantineProvider>,
    );
    expect(view.getByRole('button', { name: 'Stop all' })).toBeEnabled();
    expect(view.queryByRole('button', { name: 'Pause all' })).toBeNull();

    act(() => controller.onPlayerStateChange('playing', 'plex:1'));
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Pause all' })); });
    expect(pause).toHaveBeenCalledTimes(1);
    act(() => controller.onPlayerStateChange('paused', 'plex:1'));
    expect(view.queryByRole('button', { name: 'Pause all' })).toBeNull();
    expect(view.getByRole('button', { name: 'Stop all' })).toBeEnabled();

    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(subscribe.mock.calls.length);
    controller.disposeRecovery();
  });

  it('offers Stop all only while music remains on an otherwise idle device', () => {
    const features = getLocalPlayerFeatures();
    const local = { controller: { subscribe: () => () => {}, getSnapshot: () => ({ state: 'idle' }) } };
    const view = render(
      <MantineProvider>
        <FleetContext.Provider value={noHouse}>
          <LocalSessionContext.Provider value={local}><HouseQuietBar /></LocalSessionContext.Provider>
        </FleetContext.Provider>
      </MantineProvider>,
    );
    try {
      expect(view.queryByRole('button', { name: 'Stop all' })).toBeNull();
      act(() => features.setMusicState({ contentId: 'plex:5', state: 'playing' }));
      expect(view.getByRole('button', { name: 'Stop all' })).toBeEnabled();
      act(() => features.setMusicState(null));
      expect(view.queryByRole('button', { name: 'Stop all' })).toBeNull();
    } finally {
      view.unmount();
      features.setMusicState(null);
    }
  });

  it('Pause all remembers the devices it paused, and says nothing of one that is off', async () => {
    const tv = { transport: { pause: vi.fn(async () => ({ ok: true })) } };
    const local = { pause: vi.fn(), play: vi.fn(), stop: vi.fn() };
    const h = harness({ controllers: { 'livingroom-tv': tv }, localTransport: local });
    await act(async () => { await h.get().pauseAll(); });
    expect(tv.transport.pause).toHaveBeenCalled();
    expect(local.pause).toHaveBeenCalled();
    expect(h.setResumable).toHaveBeenCalledWith(['livingroom-tv', 'local']);
    expect(h.recordLocal).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'pauseAll', phase: 'confirmed',
      command: { copy: { primary: 'Paused 2 screens', secondary: 'Den TV, This browser' } },
    }));
  });

  it('a screen that refuses or never answers is listed as not paused and not resumed later', async () => {
    const tv = { transport: { pause: vi.fn(async () => { throw new Error('ack timeout'); }) } };
    const local = { pause: vi.fn() };
    const h = harness({ controllers: { 'livingroom-tv': tv }, localTransport: local });
    await act(async () => { await h.get().pauseAll(); });
    expect(h.setResumable).toHaveBeenCalledWith(['local']);
    expect(h.recordLocal.mock.calls[0][0].command.copy.secondary)
      .toBe("Not paused: Den TV (didn't answer)");
  });

  it('Resume all plays exactly the remembered screens and then forgets them', async () => {
    const office = { transport: { play: vi.fn(async () => ({ ok: true })) } };
    const tv = { transport: { play: vi.fn() } };
    const local = { play: vi.fn() };
    const h = harness({ controllers: { 'office-tv': office, 'livingroom-tv': tv }, localTransport: local, resumable: ['office-tv'] });
    expect(h.get().canResume).toBe(true);
    await act(async () => { await h.get().resumeAll(); });
    expect(office.transport.play).toHaveBeenCalled();
    expect(tv.transport.play).not.toHaveBeenCalled();
    expect(local.play).not.toHaveBeenCalled();
    expect(h.setResumable).toHaveBeenCalledWith(null);
    expect(h.recordLocal.mock.calls[0][0]).toMatchObject({ kind: 'resumeAll', phase: 'confirmed' });
  });
  it('Stop all stops kept music on an idle screen without sending it a transport stop, and sends keepMusic:false to the rest', async () => {
    const musicBehind = vi.fn(async () => ({ ok: true }));
    const garage = { transport: { stop: vi.fn() }, sessionControls: { musicBehind } };
    const tv = { transport: { stop: vi.fn(async () => ({ ok: true })) }, sessionControls: { musicBehind: vi.fn() } };
    entries['garage-tv'] = { snapshot: { state: 'idle', controls: { musicBehind: { contentId: 'plex:5', state: 'playing' } } } };
    const local = { pause: vi.fn(), play: vi.fn(), stop: vi.fn() };
    const h = harness({ controllers: { 'garage-tv': garage, 'livingroom-tv': tv }, localTransport: local });
    await act(async () => { await h.get().stopAll(); });
    delete entries['garage-tv'];
    expect(musicBehind).toHaveBeenCalledWith('stop');
    expect(garage.transport.stop).not.toHaveBeenCalled();
    expect(tv.transport.stop).toHaveBeenCalledWith({ keepMusic: false });
    expect(local.stop).toHaveBeenCalledWith({ keepMusic: false });
  });
  it('Stop all sends a game nothing, and hands on what it left', async () => {
    const office = { transport: { stop: vi.fn() } };
    const tv = { transport: { stop: vi.fn(async () => ({ ok: true })) } };
    const activities = new Map([['office-tv', { deviceId: 'office-tv', revision: 1, stale: false, status: { reachable: true },
      activities: [{ id: 'game-1', schema: 'game.session', version: 1, label: 'Sample Game', primary: true, payload: { gameId: 'gb/sample-game', title: 'Sample Game' } }] }]]);
    const h = harness({ controllers: { 'livingroom-tv': tv, 'office-tv': office }, localTransport: { stop: vi.fn() }, activities });
    await act(async () => { await h.get().stopAll(); });
    expect(office.transport.stop).not.toHaveBeenCalled();
    expect(h.recordLocal).toHaveBeenCalledWith(expect.objectContaining({ kind: 'stopAll', phase: 'confirmed',
      command: { copy: { primary: 'Stopped 2 screens', secondary: 'Den TV, This browser' },
        left: [{ id: 'office-tv', deviceId: 'office-tv', name: 'Office', title: 'Sample Game', activityId: 'game-1', contentId: 'gb/sample-game' }] } }));
  });
  it('Stop all also stops music left behind a screen\'s slideshow — a house-wide stop means quiet', async () => {
    const musicBehind = vi.fn(async () => ({ ok: true }));
    const tv = { transport: { stop: vi.fn(async () => ({ ok: true })) }, sessionControls: { musicBehind } };
    const office = { transport: { stop: vi.fn(async () => ({ ok: true })) }, sessionControls: { musicBehind: vi.fn() } };
    entries['livingroom-tv'] = { snapshot: { state: 'playing', controls: { musicBehind: { contentId: 'plex:5', state: 'playing' } } } };
    const local = { pause: vi.fn(), play: vi.fn(), stop: vi.fn() };
    const h = harness({ controllers: { 'livingroom-tv': tv, 'office-tv': office }, localTransport: local });
    await act(async () => { await h.get().stopAll(); });
    expect(tv.transport.stop).toHaveBeenCalled();
    expect(musicBehind).toHaveBeenCalledWith('stop');
    expect(office.sessionControls.musicBehind).not.toHaveBeenCalled();
    entries['livingroom-tv'] = { snapshot: { state: 'playing' } };
  });
});
