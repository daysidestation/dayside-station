import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The office keypad's play/pause on a phone intake item, end to end inside the
// Player: a queue-op `toggle` (what ScreenActionHandler dispatches for
// `media:playback`) must reach the remote controller and POST a command, with
// the real AudioPlayer registering its node and controller as it does on a screen.
const socket = vi.hoisted(() => ({ listeners: new Set() }));
const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
const intake = vi.hoisted(() => ({
  id: 'intake:phone-1', contentId: 'intake:phone-1', assetId: 'intake:phone-1',
  mediaUrl: '/api/v1/intake/phone-1/stream', mediaType: 'audio', format: 'audio', title: 'Test Book',
  duration: 3600, resumable: false, type: 'intake',
  metadata: { timeline: 'remote', transport: 'remote', intakeId: 'phone-1', artist: 'Test Author', album: 'Test Book',
    positionMs: 600000, durationMs: 3600000, playbackState: 'playing' },
}));

vi.mock('../../../../frontend/src/hooks/useWebSocket.js', async () => {
  const React = await import('react');
  return {
    useWebSocketSubscription: (_topic, callback) => React.useEffect(() => {
      socket.listeners.add(callback);
      return () => socket.listeners.delete(callback);
    }, [callback]),
  };
});
vi.mock('../../../../frontend/src/lib/api.mjs', () => api);
vi.mock('./components/SinglePlayer.jsx', async () => {
  const { AudioPlayer } = await import('./renderers/AudioPlayer.jsx');
  const React = await import('react');
  return {
    SinglePlayer: (props) => {
      const bridge = React.useMemo(() => ({ onRegisterMediaAccess: props.onRegisterMediaAccess }), [props.onRegisterMediaAccess]);
      return (
        <AudioPlayer media={intake} advance={() => {}} clear={() => {}} volume={1}
          playbackKeys={props.playbackKeys} ignoreKeys
          onMediaRef={props.onMediaRef} onController={props.onController} resilienceBridge={bridge}
          onProgress={(p) => props.onPlaybackMetrics?.({ seconds: p.currentTime, isPaused: p.paused, stalled: false })} />
      );
    },
  };
});

import Player from './Player.jsx';
import { getPlayerQueueOpRegistry } from './lib/queueOpRegistry.js';

const commands = () => api.DaysideAPI.mock.calls.filter(([p]) => p.endsWith('/command')).map(([, b]) => b.command);

let pauseSpy;
beforeEach(() => {
  socket.listeners.clear();
  api.DaysideAPI.mockReset();
  api.DaysideAPI.mockImplementation((path) => (path.endsWith('/command')
    ? Promise.resolve({ ok: true })
    : Promise.reject(new Error('HTTP 404'))));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function mountPlayer() {
  const ref = React.createRef();
  const view = render(<Player ref={ref} play={{ contentId: intake.contentId, format: 'audio', mediaType: 'audio', title: 'Test Book' }} clear={() => {}} />);
  await waitFor(() => expect(view.container.querySelector('audio')).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
  return { ...view, ref };
}

describe('Player: transport on a phone intake item with the real AudioPlayer', () => {
  it('a toggle (media:playback) POSTs pause, then play, and never pauses the stream element', async () => {
    await mountPlayer();
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'toggle', commandId: 't1' }); });
    expect(commands()).toEqual(['pause']);
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'toggle', commandId: 't2' }); });
    expect(commands()).toEqual(['pause', 'play']);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('play and pause ops reach the phone', async () => {
    await mountPlayer();
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'pause', commandId: 'p1' }); });
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'play', commandId: 'p2' }); });
    expect(commands()).toEqual(['pause', 'play']);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('seek-rel (fwd/rew) sends next and previous', async () => {
    await mountPlayer();
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'seek-rel', value: 15, commandId: 's1' }); });
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'seek-rel', value: -15, commandId: 's2' }); });
    expect(commands()).toEqual(['next', 'previous']);
  });

  it('the session sees the phone state, not the element', async () => {
    const { ref } = await mountPlayer();
    expect(ref.current.getOwnerState()).toBe('playing');
    act(() => { getPlayerQueueOpRegistry().dispatch({ op: 'pause', commandId: 'p1' }); });
    expect(ref.current.getOwnerState()).toBe('paused');
  });
});
