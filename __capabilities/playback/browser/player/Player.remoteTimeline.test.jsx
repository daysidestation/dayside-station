import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A phone audio intake item (metadata.timeline === 'remote'): the Player must
// not run its recovery machinery on the endless live stream, and its Stop and
// relative seek go to the renderer's remote controller.
const state = vi.hoisted(() => ({ args: null, frame: null }));
vi.mock('./components/SinglePlayer.jsx', () => ({ SinglePlayer: props => { state.frame = props; return <div />; } }));
vi.mock('./hooks/useMediaResilience.js', async original => ({ ...(await original()), useMediaResilience: args => {
  state.args = args;
  return { overlayProps: {}, cancelDeadline: () => {}, requestRecovery: () => {} };
} }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockRejectedValue(new Error('offline')) }));
import Player from './Player.jsx';
import { getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';
import { getActionBus } from '../../../../frontend/src/lib/input/ActionBus.js';

const intake = {
  contentId: 'intake:phone-1', format: 'audio', mediaType: 'audio', resumable: false, title: 'Test Book', duration: 3600,
  metadata: { timeline: 'remote', intakeId: 'phone-1', positionMs: 600000, durationMs: 3600000, playbackState: 'paused' },
};
const track = { contentId: 'plex:9001', format: 'audio', mediaType: 'audio', duration: 200, title: 'Test Song' };

beforeEach(() => { state.args = null; state.frame = null; });
afterEach(() => { cleanup(); });

function remoteController() {
  return {
    remoteTimeline: true,
    play: vi.fn(), pause: vi.fn(), toggle: vi.fn(), stop: vi.fn(), seek: vi.fn(), seekRelative: vi.fn(),
    getCurrentTime: () => 600, getDuration: () => 3600, getMediaEl: () => null,
    getPlaybackState: () => ({ isPaused: true, paused: true, isEnded: false, currentTime: 600, duration: 3600 }),
  };
}

describe('Player: a remote-timeline item', () => {
  it('turns off the resilience machinery for it', async () => {
    render(<Player play={intake} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(intake.contentId));
    expect(state.args.disabled).toBe(true);
  });

  it('keeps it on for a Plex track', async () => {
    render(<Player play={track} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(track.contentId));
    expect(state.args.disabled).toBe(false);
  });

  it('Stop and a relative seek go to the remote controller', async () => {
    const ref = React.createRef();
    render(<Player ref={ref} play={intake} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(intake.contentId));
    const controller = remoteController();
    act(() => { state.frame.onController(controller); });
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'seek-rel', value: 30, commandId: 's1' }); });
    expect(controller.seekRelative).toHaveBeenCalledWith(30);
    expect(controller.seek).not.toHaveBeenCalled();
    act(() => { ref.current.stop(); });
    expect(controller.stop).toHaveBeenCalledTimes(1);
    act(() => { ref.current.toggle(); });
    expect(controller.toggle).toHaveBeenCalledTimes(1);
    expect(ref.current.getCurrentTime()).toBe(600);
    expect(ref.current.getDuration()).toBe(3600);
  });

  it('reports the phone position and pause state to session bridges, not the stream element', async () => {
    const ref = React.createRef();
    render(<Player ref={ref} play={intake} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(intake.contentId));
    act(() => { state.frame.onController(remoteController()); });
    expect(ref.current.getContentTime()).toBe(600);
    expect(ref.current.getOwnerState()).toBe('paused');
  });

  it('Stop then Play sends play to the phone, not a renderer restart', async () => {
    const ref = React.createRef();
    render(<Player ref={ref} play={intake} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(intake.contentId));
    const controller = remoteController();
    const node = document.createElement('audio');
    // The renderer publishes its node, then registers its controller (with
    // the registration callbacks of the render that node produced).
    act(() => { state.frame.onMediaRef(node, { contentId: intake.contentId }); });
    act(() => { state.frame.onController(controller); });
    act(() => { ref.current.stop(); });
    expect(controller.stop).toHaveBeenCalledTimes(1);
    let result;
    act(() => { result = ref.current.play(); });
    expect(controller.play).toHaveBeenCalledTimes(1);
    expect(result?.code).not.toBe('REMOTE_TIMELINE');
  });

  it('refuses a speed change (the phone sets its own speed)', async () => {
    render(<Player play={intake} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe(intake.contentId));
    const errors = [];
    const off = getActionBus().subscribe('command-handler-error', (p) => errors.push(p));
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'set-rate', value: 1.5, commandId: 'r1' }); });
    off?.();
    expect(errors).toEqual([expect.objectContaining({ commandId: 'r1', code: 'RATE_UNSUPPORTED' })]);
  });
});
