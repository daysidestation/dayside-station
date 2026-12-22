// A Player answers play-now / play-next by what it did: the owner's settled result says whether it now holds the
// item (ok) or why it does not (a typed failure). Remote-control protocol step 7.
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetPlayerQueueOpRegistryForTests, getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';

vi.mock('./components/SinglePlayer.jsx', () => ({
  SinglePlayer: ({ contentId }) => <div data-testid="single-player" data-content-id={contentId} />,
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => {
    const [bare] = String(path).split('?');
    if (bare.includes('plex:broken')) throw new Error('resolve failed');
    if (bare.startsWith('api/v1/queue/')) return { items: [] };
    const contentId = bare.replace(/^api\/v1\/play\//, '');
    return { contentId, id: contentId, title: contentId, mediaUrl: `/stream/${contentId}` };
  }),
}));

import Player from './Player.jsx';
import { resetActionBus } from '../../../screen-host/browser/input/ActionBus.js';


describe('play-now / play-next are answered by what the Player did', () => {
  beforeEach(() => { __resetPlayerQueueOpRegistryForTests(); resetActionBus?.(); });
  afterEach(() => cleanup());

  it('play-now: ok once the item is the one the Player holds', async () => {
    const view = render(<Player queue={[{ contentId: 'plex:first' }]} />);
    await waitFor(() => expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:first'));
    let outcome;
    await act(async () => { outcome = await getPlayerQueueOpRegistry().dispatchForResult({ op: 'play-now', contentId: 'plex:leaf', clearRest: false }, { timeoutMs: 20_000 }); });
    expect(outcome).toMatchObject({ ok: true });
    await waitFor(() => expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:leaf'));
  });

  it('play-now whose content cannot be resolved is refused CONTENT_RESOLVE_FAILED, and the Player keeps what it had', async () => {
    const view = render(<Player queue={[{ contentId: 'plex:first' }]} />);
    await waitFor(() => expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:first'));
    let outcome;
    await act(async () => { outcome = await getPlayerQueueOpRegistry().dispatchForResult({ op: 'play-now', contentId: 'plex:broken', clearRest: false }, { timeoutMs: 20_000 }); });
    expect(outcome).toMatchObject({ ok: false, code: 'CONTENT_RESOLVE_FAILED' });
    expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:first');
  });

  it('play-next of an item already playing is ok (the Player holds it)', async () => {
    const view = render(<Player queue={[{ contentId: 'plex:first' }]} />);
    await waitFor(() => expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:first'));
    let outcome;
    await act(async () => { outcome = await getPlayerQueueOpRegistry().dispatchForResult({ op: 'play-next', contentId: 'plex:first' }, { timeoutMs: 20_000 }); });
    expect(outcome).toMatchObject({ ok: true });
  });

  it('play-next whose content cannot be resolved is refused CONTENT_RESOLVE_FAILED', async () => {
    const view = render(<Player queue={[{ contentId: 'plex:first' }]} />);
    await waitFor(() => expect(view.getByTestId('single-player').dataset.contentId).toBe('plex:first'));
    let outcome;
    await act(async () => { outcome = await getPlayerQueueOpRegistry().dispatchForResult({ op: 'play-next', contentId: 'plex:broken' }, { timeoutMs: 20_000 }); });
    expect(outcome).toMatchObject({ ok: false, code: 'CONTENT_RESOLVE_FAILED' });
  });
});
