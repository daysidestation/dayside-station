import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { clip, playlist, requirements } from '../../../../../tests/_lib/playback-ux/contract.mjs';
import { createMockController } from '../controller/mockController.js';
import { LocalSessionContext } from '../session/LocalSessionContext.js';
import { PeekContext } from '../peek/PeekContext.js';
import { CastTargetProvider } from '../cast/CastTargetProvider.jsx';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { DispatchProvider } from '../cast/DispatchProvider.jsx';
import { EmbeddedPlaybackStatus } from '../EmbeddedPlaybackStatus.jsx';
import { NowPlayingView } from './NowPlayingView.jsx';
import { MiniPlayer } from './MiniPlayer.jsx';
import { NavContext } from './navContext.js';
import { PeekPanel } from './PeekPanel.jsx';

vi.mock('../session/usePlayerHost.js', () => ({ usePlayerHost: () => {} }));
vi.mock('../household/PlayedEarlier.jsx', () => ({ PlayedEarlier: () => null }));
vi.mock('../house/useHouseSignals.js', () => ({ useStartedBy: () => null }));
vi.mock('../meetings/zoomApi.js', () => ({ zoomAvailability: async () => ({ available: false }) }));
vi.mock('../../../../../__capabilities/audio-mix/browser/public.js', () => ({
  PhoneMixerSheet: () => null, useRemoteMix: () => ({}),
}));
vi.mock('../fleet/useDevice.js', () => ({ useDevice: () => ({ device: { id: 'tv', name: 'TV' }, entry: {} }) }));

const entries = new Map();
const fleet = { devices: [{ id: 'tv', name: 'TV' }], store: {
  subscribeAll: () => () => {}, getAll: () => entries, getEntry: () => null,
} };

function LocalRoute() {
  const [view, push] = React.useState('home');
  return <NavContext.Provider value={{ view, push, pop: vi.fn() }}>
    {view === 'now-playing' ? <NowPlayingView /> : <MiniPlayer />}
  </NavContext.Provider>;
}

function mount(view, target, snapshot) {
  const local = createMockController();
  const remote = createMockController({ kind: 'remote', id: 'tv' });
  const peek = { enterPeek: vi.fn(), exitPeek: vi.fn(), getController: id => id === 'tv' ? remote : null };
  const [active, other] = target === 'local' ? [local, remote] : [remote, local];
  for (const controller of [active, other]) {
    controller.lifecycle.adoptSnapshot({ ...controller.getSnapshot(), ...snapshot });
    controller.config.setPlaybackRate = vi.fn();
    for (const action of ['jump', 'remove', 'reorder', 'clear']) vi.spyOn(controller.queue, action);
    vi.spyOn(controller.config, 'setRepeat');
  }
  render(
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller: local }}>
        <PeekContext.Provider value={peek}>
          <FleetContext.Provider value={fleet}>
            <CastTargetProvider><DispatchProvider>
              <NavContext.Provider value={{ push: vi.fn(), pop: vi.fn() }}>{view}</NavContext.Provider>
            </DispatchProvider></CastTargetProvider>
          </FleetContext.Provider>
        </PeekContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>,
  );
  return { active, other };
}

const surfaces = [
  ['media.mini', 'local', <LocalRoute />],
  ['media.now', 'local', <NowPlayingView />],
  ['media.remote', 'screen', <PeekPanel deviceId="tv" />],
  ['feed.remote', 'screen', <EmbeddedPlaybackStatus target="tv" setTarget={vi.fn()} />],
];

for (const [id, target, view] of surfaces) {
  for (const options of [
    { state: 'playing' }, { state: 'paused' },
    { state: 'playing', queued: true }, { state: 'paused', queued: true },
    { live: true }, { locked: true },
  ]) {
    it(`${id} / ${target} / ${JSON.stringify(options)}`, () => {
      const snapshot = clip(options);
      const { repeatItem } = requirements(id, target, snapshot);
      const { active, other } = mount(view, target, snapshot);
      if (id === 'media.mini') {
        if (repeatItem) expect(repeatItem.mayDelegate).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: /Open now playing, Garden/ }));
      }
      // A missing view cannot satisfy the locked or live case.
      expect(screen.getAllByText('Garden').length).toBeGreaterThan(0);
      const repeat = () => screen.queryByRole('button', { name: 'Repeat this' });
      if (!repeatItem) {
        expect(repeat()).toBeNull();
        return;
      }
      expect(repeat()).toBeEnabled();
      expect(repeat()).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(repeat());
      expect(repeat()).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(repeat());
      expect(repeat()).toHaveAttribute('aria-pressed', 'false');
      expect(active.config.setRepeat.mock.calls).toEqual([[repeatItem.enable], [repeatItem.disable]]);
      expect(other.config.setRepeat).not.toHaveBeenCalled();
    });
  }
}

for (const [id, target, view] of surfaces) {
  function open(snapshot) {
    const controllers = mount(view, target, snapshot);
    if (id === 'media.mini') fireEvent.click(screen.getByRole('button', { name: /Open now playing, Garden/ }));
    return controllers;
  }

  it.each([playlist(), playlist({ music: true }), playlist({ locked: ['rate'] })])(
    id + ' limits speed to adjustable non-music playback %#', snapshot => {
      const { active, other } = open(snapshot);
      // Nothing else to set here, so speed is a button in the bar and there is no settings menu.
      expect(screen.queryByRole('button', { name: 'Playback settings' })).toBeNull();
      const speed = screen.queryByRole('button', { name: /Playback speed/ });
      if (requirements(id, target, snapshot).playbackRate) {
        expect(speed).toBeEnabled();
        fireEvent.click(speed);
        expect(active.config.setPlaybackRate).toHaveBeenCalledWith(1.25);
        expect(other.config.setPlaybackRate).not.toHaveBeenCalled();
      } else expect(speed).toBeNull();
    },
  );

  for (const locked of [[], ['queueEdit']]) {
    const snapshot = playlist({ music: true, locked });
    const { queue, queueEdit } = requirements(id, target, snapshot);
    for (const action of [...queue.actions, ...(queueEdit?.actions ?? [])]) {
      it(`${id} / ${action} / ${locked.length ? 'read-only' : 'editable'} music queue`, () => {
        const { active, other } = open(snapshot);
        const expand = screen.queryByText('Manage queue');
        if (expand) fireEvent.click(expand);
        const clear = screen.queryByRole('button', { name: 'Clear the queue' });
        if (action === 'clear') fireEvent.click(clear);
        else {
          fireEvent.click(screen.getByRole('button', { name: 'More for item 2, Second' }));
          if (!queueEdit) {
            expect(clear).toBeNull();
            expect(screen.queryByRole('menuitem', { name: /Move up|Move down|Remove from queue/ })).toBeNull();
          }
          const verb = { jump: 'Play Now', reorder: 'Move down', remove: 'Remove from queue' }[action];
          fireEvent.click(screen.getByRole('menuitem', { name: verb + ': item 2, Second' }));
        }
        const args = { clear: [], jump: ['q2'], remove: ['q2'], reorder: [{ from: 'q2', to: 'q3' }] };
        expect(active.queue[action].mock.calls).toEqual([args[action]]);
        expect(other.queue[action]).not.toHaveBeenCalled();
      });
    }
  }
}

it('can still manage a remote queue that is ready before playback starts', () => {
  const snapshot = playlist();
  snapshot.currentItem = null;
  snapshot.state = 'ready';
  snapshot.queue.currentIndex = -1;
  const { active } = mount(<EmbeddedPlaybackStatus target="tv" setTarget={vi.fn()} />, 'screen', snapshot);
  fireEvent.click(screen.getByText('Manage queue'));
  fireEvent.click(screen.getByRole('button', { name: 'Clear the queue' }));
  expect(active.queue.clear).toHaveBeenCalledOnce();
});
