import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { clip, requirements } from '../../../../../tests/_lib/playback-ux/contract.mjs';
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
    {view === 'nowPlaying' ? <NowPlayingView /> : <MiniPlayer />}
  </NavContext.Provider>;
}

function mount(view, target, snapshot) {
  const local = createMockController();
  const remote = createMockController({ kind: 'remote', id: 'tv' });
  const peek = { enterPeek: vi.fn(), exitPeek: vi.fn(), getController: id => id === 'tv' ? remote : null };
  const [active, other] = target === 'local' ? [local, remote] : [remote, local];
  for (const controller of [active, other]) {
    controller.lifecycle.adoptSnapshot({ ...controller.getSnapshot(), ...snapshot });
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
