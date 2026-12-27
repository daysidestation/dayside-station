import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A document opened by its id, with the station answering as it does: no queue, and a readable format.
// Nothing about it plays, so it must neither close as an empty playlist nor restart as a video that never began.
const state = vi.hoisted(() => ({ args: null, frame: null }));
vi.mock('./components/SinglePlayer.jsx', () => ({ SinglePlayer: props => { state.frame = props; return <div />; } }));
vi.mock('./hooks/useMediaResilience.js', async original => ({ ...(await original()), useMediaResilience: args => {
  state.args = args;
  return { overlayProps: {}, cancelDeadline: () => {}, requestRecovery: () => {} };
} }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => (path.startsWith('api/v1/queue/') ? { items: [] } : { format: 'readable_paged' })),
}));
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import Player from './Player.jsx';

beforeEach(() => { state.args = null; state.frame = null; });
afterEach(cleanup);

describe('Player: a document stays open', () => {
  it('keeps the reader and its page, and does not wait for playback to start', async () => {
    const clear = vi.fn();
    render(<Player play={{ contentId: 'komga:book', page: 91, range: [88, 110] }} clear={clear} />);
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/play/komga:book', {}, 'GET'));
    // The item's own answer, as SinglePlayer reports it.
    act(() => state.frame.onResolvedMeta({ contentId: 'komga:book', format: 'readable_paged' }));
    await waitFor(() => expect(state.args?.meta?.format).toBe('readable_paged'));
    expect(state.args.disabled).toBe(true);
    expect(state.frame).toMatchObject({ contentId: 'komga:book', page: 91, range: [88, 110] });
    expect(clear).not.toHaveBeenCalled();
  });

  it('opens as well when it is the first thing sent to a screen, which arrives as a queue', async () => {
    const clear = vi.fn();
    render(<Player queue={{ contentId: 'komga:book' }} clear={clear} />);
    await waitFor(() => expect(state.frame).toMatchObject({ contentId: 'komga:book' }));
    expect(clear).not.toHaveBeenCalled();
  });

  it('puts no spinner over the message that an item cannot be shown', async () => {
    render(<Player play={{ contentId: 'files:minuet.mxl' }} clear={vi.fn()} />);
    await waitFor(() => expect(state.frame).toBeTruthy());
    act(() => state.frame.onResolvedMeta({ contentId: 'files:minuet.mxl', format: 'notation', title: 'Minuet' }));
    await waitFor(() => expect(state.args?.disabled).toBe(true));
    expect(document.querySelector('.loading-overlay')).toBeNull();
  });
});
