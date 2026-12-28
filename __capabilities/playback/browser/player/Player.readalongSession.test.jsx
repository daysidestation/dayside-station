// A readalong on a screen reports state and position like any other media.
//
// Incident 2026-12-11: the Portal played a scripture readalong while every
// Remote showed 0:00 with the play button stuck in its "waiting" state, and
// screen presence flipped to playing:false. ContentScroller registered its
// <audio> only through onRegisterMediaAccess, so the Player could read the
// node but never knew which item it belonged to. The session bridge only
// admits a node the Player has attributed (onMediaRef with a content id):
// unadmitted, its `playing` events were ignored (state "buffering") and the
// owner capture zeroed the position.
//
// This wires the real ContentScroller into a real Player and a real bridge;
// only SinglePlayer's /play resolution is replaced by a direct render.
import React, { createRef } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', async importOriginal => ({
  ...await importOriginal(),
  DaysideAPI: vi.fn(() => Promise.resolve({ items: [], audio: null })),
}));

const CONTENT_ID = 'readalong:scripture/ot/nirv/21809';
let publishNode = true;

vi.mock('./components/SinglePlayer.jsx', async () => {
  const { default: ContentScroller } = await import('./renderers/ContentScroller.jsx');
  return {
    SinglePlayer: (props) => (
      <ContentScroller
        type="scriptures"
        title="Daniel 3"
        assetId={CONTENT_ID}
        mainMediaUrl="/api/v1/stream/readalong/scripture/ot/nirv/21809"
        contentData={[]}
        parseContent={() => <p>text</p>}
        onRegisterMediaAccess={props.onRegisterMediaAccess}
        onMediaRef={publishNode ? props.onMediaRef : undefined}
        onPlaybackMetrics={props.onPlaybackMetrics}
        seekToIntentSeconds={props.seekToIntentSeconds}
        onSeekRequestConsumed={props.onSeekRequestConsumed}
      />
    ),
  };
});

import Player from './Player.jsx';
import { createPlayerSessionBridge } from '../sessions/playerSessionBridge.js';
import { createPlayerSessionRegistry } from '../sessions/playerSessionRegistry.js';
import { createRegistrySessionSource } from '../sessions/registrySessionSource.js';
import { getRecentEvents } from '../../../../frontend/src/lib/logging/Logger.js';

const loggedSince = (mark, event) => getRecentEvents(300)
  .filter((e) => e.event === event && Date.parse(e.ts) >= mark);

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true, writable: true, value: vi.fn(() => Promise.resolve()),
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true, writable: true, value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  publishNode = true;
});

async function mountReadalong() {
  const ref = createRef();
  const view = render(<Player ref={ref} play={{ contentId: CONTENT_ID, format: 'readalong' }} />);
  await waitFor(() => expect(ref.current?.getQueueSnapshot().items[0]?.contentId).toBe(CONTENT_ID));
  const audio = view.container.querySelector('.content-scroller audio');
  expect(audio).toBeTruthy();
  let tick = () => {};
  const registry = createPlayerSessionRegistry();
  const bridge = createPlayerSessionBridge({
    getPlayerHandle: () => ref.current,
    registry,
    setIntervalFn: (fn) => { tick = fn; return 1; },
    clearIntervalFn: () => {},
  });
  bridge.start();
  const source = createRegistrySessionSource({ registry, ownerId: 'portal', sessionId: 'readalong-session' });
  // The narration is playing: 42 s into a 351 s recording.
  Object.defineProperties(audio, {
    paused: { configurable: true, value: false },
    duration: { configurable: true, value: 351 },
  });
  audio.currentTime = 42;
  act(() => { tick(); audio.dispatchEvent(new Event('playing')); tick(); });
  return { source, bridge, audio };
}

describe('Player session port: readalong content renderer', () => {
  it('reports playing, the live position and the duration while the narration plays', async () => {
    const mark = Date.now();
    const { source, bridge } = await mountReadalong();
    try {
      const snap = source.getSnapshot();
      expect(snap.state).toBe('playing');
      expect(snap.position).toBe(42);
      expect(snap.currentItem?.contentId).toBe(CONTENT_ID);
      expect(snap.currentItem?.duration).toBe(351);
      // The start is in the log, as it is for audio/video.
      expect(loggedSince(mark, 'playback.started').at(-1)?.data?.payload).toEqual(
        expect.objectContaining({ mediaKey: CONTENT_ID, mediaType: 'audio' }),
      );
      expect(loggedSince(mark, 'native-play-unadmitted')).toHaveLength(0);
    } finally {
      bridge.stop();
    }
  });

  it('logs every stop, also when it is closed while it plays', async () => {
    // The log is read by the millisecond: the closing of the test before this one must not fall into this one's.
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    const mark = Date.now();
    const said = () => ['started', 'paused', 'resumed', 'ended'].flatMap((name) => loggedSince(mark, `playback.${name}`)
      .filter((e) => e.data?.payload?.mediaKey === CONTENT_ID).map((e) => [name, e.data.payload.source ?? null]));
    const { bridge, audio } = await mountReadalong();
    try {
      act(() => { audio.dispatchEvent(new Event('playing')); }); // after a wait for data: nothing new
      expect(said()).toEqual([['started', null]]);
      act(() => { audio.dispatchEvent(new Event('pause')); });
      act(() => { audio.dispatchEvent(new Event('playing')); });
      cleanup();
      expect(said()).toEqual([['started', null], ['paused', null], ['paused', 'closed'], ['resumed', null]]);
    } finally {
      bridge.stop();
    }
  });

  it.each([[true, 0], [false, 1]])('goes on where another screen was (playing: %s)', async (autoplay, pauses) => {
    const ref = createRef();
    const view = render(<Player ref={ref} play={[]} />);
    await waitFor(() => expect(ref.current).toBeTruthy());
    const item = { queueItemId: 'a', contentId: CONTENT_ID, title: 'One', format: 'readalong', priority: 'queue' };
    act(() => {
      expect(ref.current.adoptSessionSnapshot({
        sessionId: 'moved', state: 'playing', position: 42, currentItem: item,
        queue: { items: [item], currentIndex: 0, upNextCount: 0, executionOrder: ['a'] },
        config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 },
        meta: { ownerId: 'source', updatedAt: '2026-12-27T00:00:00.000Z' },
      }, { autoplay })).toEqual({ ok: true });
    });
    await waitFor(() => expect(view.container.querySelector('.content-scroller audio')).toBeTruthy());
    const audio = view.container.querySelector('.content-scroller audio');
    await waitFor(() => expect(audio.currentTime).toBe(42));
    HTMLMediaElement.prototype.pause.mockClear();
    act(() => { audio.dispatchEvent(new Event('playing')); });
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(pauses);
  });

  it('without the node published, the same playing audio reads as buffering at 0:00 (the incident)', async () => {
    publishNode = false;
    const mark = Date.now();
    const { source, bridge } = await mountReadalong();
    try {
      const snap = source.getSnapshot();
      expect(snap.state).not.toBe('playing');
      expect(snap.position).toBe(0);
      // ...and the bridge now says why, instead of going quiet.
      expect(loggedSince(mark, 'native-play-unadmitted').at(-1)?.data).toEqual(
        expect.objectContaining({ contentId: CONTENT_ID, elTag: 'audio' }),
      );
    } finally {
      bridge.stop();
    }
  });
});
