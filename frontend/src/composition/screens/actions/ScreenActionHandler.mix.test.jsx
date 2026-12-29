/**
 * A screen answers a remote `config mix` (and the legacy `config volume`)
 * through the audio mix, acked by its outcome (spec §6b). It needs no Player.
 */
import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { MixProvider } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { registerMixController } from '../../../../../__capabilities/audio-mix/browser/runtime/mixCommandHandler.js';
import { screenActionActivity } from './supervisionScope.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({ default: () => null }));

const DECL = { channels: ['video', 'music'], defaultChannel: 'video', assets: {}, safety: {}, errors: [], warnings: [] };

function outcomes() {
  const applied = [];
  const errors = [];
  const offA = getActionBus().subscribe('media:session-control-applied', (e) => applied.push(e));
  const offE = getActionBus().subscribe('command-handler-error', (e) => errors.push(e));
  return { applied, errors, off: () => { offA?.(); offE?.(); } };
}

describe('ScreenActionHandler — config mix', () => {
  beforeEach(() => {
    resetActionBus();
    __resetPlayerQueueOpRegistryForTests();
    __resetMixStoreForTests();
    window.localStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  const mount = () => render(
    <MixProvider app="screen" declaration={DECL} toast={false}>
      <ScreenOverlayProvider>
        <ScreenActionHandler actions={{}} />
      </ScreenOverlayProvider>
    </MixProvider>,
  );

  it('applies a mix change and acks it with what it applied', async () => {
    const out = outcomes();
    const view = mount();
    await act(async () => { getActionBus().emit('media:config-set', { setting: 'mix', value: { channel: 'music', level: 25 }, commandId: 'x1' }); });
    await waitFor(() => expect(out.applied).toHaveLength(1));
    expect(out.applied[0]).toMatchObject({ commandId: 'x1', appliedAs: { channel: 'music', level: 25, muted: false } });
    expect(getMixStore().getView().channels.music.level).toBe(25);
    expect(out.errors).toEqual([]);
    out.off(); view.unmount();
  });

  it('a legacy volume 42 with a mix mounted sets Master to 40 (the grid), never the Player', async () => {
    const owner = vi.fn(() => true);
    getPlayerQueueOpRegistry().register(owner);
    const out = outcomes();
    const view = mount();
    await act(async () => { getActionBus().emit('media:config-set', { setting: 'volume', value: 42, commandId: 'x2' }); });
    await waitFor(() => expect(out.applied).toHaveLength(1));
    expect(getMixStore().getView().channels.master.level).toBe(40);
    expect(owner).not.toHaveBeenCalled();
    out.off(); view.unmount();
  });

  it('a refusal (MIX_LOCKED) reaches command-handler-error with that code', async () => {
    const release = registerMixController({ apply: async () => ({ ok: false, code: 'MIX_LOCKED' }) });
    const out = outcomes();
    const view = render(<ScreenOverlayProvider><ScreenActionHandler actions={{}} /></ScreenOverlayProvider>);
    await act(async () => { getActionBus().emit('media:config-set', { setting: 'mix', value: { channel: 'master', step: 1 }, commandId: 'x3' }); });
    await waitFor(() => expect(out.errors).toHaveLength(1));
    expect(out.errors[0]).toMatchObject({ commandId: 'x3', code: 'MIX_LOCKED' });
    expect(out.applied).toEqual([]);
    release(); out.off(); view.unmount();
  });

  it('an invalid mix value is refused with INVALID_VALUE', async () => {
    const out = outcomes();
    const view = mount();
    await act(async () => { getActionBus().emit('media:config-set', { setting: 'mix', value: { channel: 'music' }, commandId: 'x4' }); });
    await waitFor(() => expect(out.errors).toHaveLength(1));
    expect(out.errors[0]).toMatchObject({ commandId: 'x4', code: 'INVALID_VALUE' });
    out.off(); view.unmount();
  });

  it('a remote mix is a display setting, never scoped to a supervised activity', () => {
    expect(screenActionActivity('media:config-set', { setting: 'mix' })).toBeNull();
  });
});
