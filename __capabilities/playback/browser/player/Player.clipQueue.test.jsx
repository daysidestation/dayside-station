// Clip queues through the real Player: a saved query whose `/queue` items each
// play one window (`segment`) of a longer recording. The window's end must end
// the visit and advance the queue, and the durable progress logged on the way
// must be a fraction of the recording, not of the clip.
import React, { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Player from './Player.jsx';
import { createPlayerSessionBridge } from '../sessions/playerSessionBridge.js';
import { createPlayerSessionRegistry } from '../sessions/playerSessionRegistry.js';
import { createRegistrySessionSource } from '../sessions/registrySessionSource.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { useCommonMediaController } from './hooks/useCommonMediaController.js';
import { createRecoveryLedger, _setSharedLedgerForTests } from './lib/recoveryLedger.js';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const RECORDING = 5000;
const TIMELINE = {
  expectedEndSeconds: RECORDING, provenance: 'catalog', clipStartSeconds: null, clipEndSeconds: null,
  rendererStartSeconds: 0, contentStartSeconds: 0,
};

// The `/queue` item shapes, as the queue router projects them.
const plexClip = (n, start, end, { timeline = true } = {}) => ({
  id: `plex:1001#${n}`, contentId: `plex:1001#${n}`, title: `Carol ${n}`, source: 'plex',
  mediaUrl: '/api/v1/stream/plex:1001', mediaType: 'video', format: 'video',
  duration: RECORDING, resumable: false, resumePosition: null, shuffle: false, continuous: false,
  resume: false, active: true, subtitle: 'Winter Concert (2001)', segment: { start, end },
  surroundPart: 0, metadata: {},
  ...(timeline ? { contentTimeline: TIMELINE } : {}),
});
// A videoRules segment of an Immich video: no catalog timeline at all.
const immichSegment = (i, start, end) => ({
  id: `immich:abc#seg${i}`, contentId: `immich:abc#seg${i}`, title: 'Home video', source: 'immich',
  mediaUrl: '/api/v1/proxy/immich/assets/abc/video/playback', mediaType: 'video', format: 'video',
  duration: end - start, resumable: true, shuffle: false, continuous: false, resume: false, active: true,
  segment: { start, end, index: i, total: 2 }, metadata: {},
});

let ledger;
beforeEach(() => {
  vi.useFakeTimers();
  DaysideAPI.mockReset();
  ledger = createRecoveryLedger();
  _setSharedLedgerForTests(ledger);
  useCommonMediaController.__appliedStartByKey = Object.create(null);
  useCommonMediaController.__lastPosByKey = Object.create(null);
  useCommonMediaController.__lastSeekByKey = Object.create(null);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { cleanup(); _setSharedLedgerForTests(null); vi.useRealTimers(); vi.restoreAllMocks(); });

function prime(node, seconds) {
  Object.defineProperties(node, {
    currentTime: { configurable: true, writable: true, value: seconds },
    duration: { configurable: true, writable: true, value: RECORDING },
    readyState: { configurable: true, value: 4 },
    paused: { configurable: true, writable: true, value: false },
    ended: { configurable: true, writable: true, value: false },
    buffered: { configurable: true, value: { length: 1, start: () => 0, end: () => RECORDING } },
  });
  act(() => node.dispatchEvent(new Event('loadedmetadata')));
}
const tick = (node, seconds) => act(() => {
  node.currentTime = seconds;
  node.dispatchEvent(new Event('timeupdate'));
});

async function mountQueue(items, { via = 'queue' } = {}) {
  DaysideAPI.mockImplementation(async (path) => {
    if (String(path).includes('/queue/')) return { items };
    // `/play` describes the recording a clip was cut from, under its own id.
    if (String(path).startsWith('api/v1/play/plex:')) {
      return { id: 'plex:1001', assetId: 'plex:1001', title: 'Winter Concert', mediaUrl: '/api/v1/stream/plex:1001',
        mediaType: 'video', format: 'video', duration: RECORDING, contentTimeline: TIMELINE };
    }
    return {};
  });
  const completed = vi.fn();
  const ref = createRef();
  await act(async () => {
    const source = { contentId: 'query:winter-songs' };
    // `queue` is a menu's Queue action; `play` is a session item (a LibraryApp
    // `?queue=query:<name>` deep link reaches the Player this way).
    render(<Player ref={ref} {...{ [via]: source }} onPlaybackCompleted={completed} clear={vi.fn()} />);
  });
  for (let i = 0; i < 5 && !ref.current.getMediaElement(); i += 1) {
    await act(async () => { vi.advanceTimersByTime(50); });
  }
  const node = ref.current.getMediaElement();
  expect(node).toBeTruthy();
  return { ref, node, completed };
}

const playLogs = () => DaysideAPI.mock.calls.filter(([path]) => path === 'api/v1/play/log').map(([, body]) => body);

// Living-room TV, 2026-12-25: every family video opened on a second of black and a spinner.
describe('a family video after a photo', () => {
  const photo = { id: 'immich:p1', contentId: 'immich:p1', title: 'photo.jpg', source: 'immich', active: true,
    mediaUrl: '/photo/preview', thumbnail: '/photo/thumb', mediaType: 'image', format: 'image',
    slideshow: { duration: 5, effect: 'none' }, metadata: {} };

  it('is buffered during the photo and that same element plays', async () => {
    const clip = { ...immichSegment(0, 135, 160), thumbnail: '/clip/thumb' };
    const staged = [];
    const pictures = [];
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag, ...rest) => {
      const el = create(tag, ...rest);
      if (tag === 'video') {
        Object.defineProperties(el, { readyState: { configurable: true, value: 4 }, duration: { configurable: true, value: 258 },
          currentTime: { configurable: true, writable: true, value: 0 } });
        staged.push(el);
      }
      return el;
    });
    vi.stubGlobal('Image', class { set src(url) { pictures.push(url); } });
    DaysideAPI.mockImplementation(async (path) => (String(path).includes('/queue/') ? { items: [photo, clip] } : {}));
    const ref = createRef();
    let view;
    try {
      await act(async () => { view = render(<Player ref={ref} queue={{ contentId: 'query:years' }} clear={vi.fn()} />); });
      for (let i = 0; i < 5; i += 1) await act(async () => { vi.advanceTimersByTime(50); });
      expect(view.container.querySelector('video')).toBeNull();
      expect(staged).toHaveLength(1);
      expect(staged[0].getAttribute('src')).toBe(clip.mediaUrl);
      expect(staged[0].currentTime).toBe(135);
      expect(pictures).toContain('/clip/thumb');
      expect(pictures).not.toContain(clip.mediaUrl);

      await act(async () => { ref.current.advance(); });
      for (let i = 0; i < 5; i += 1) await act(async () => { vi.advanceTimersByTime(50); });
      expect(ref.current.getNowPlaying().item.contentId).toBe(clip.contentId);
      expect(view.container.querySelector('video')).toBe(staged[0]);
      const overlay = view.container.querySelector('.loading-overlay');
      if (overlay) expect(overlay.style.animation).toContain('loading-overlay-reveal');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('a clip queue through the Player', () => {
  it.each([
    ['a Plex clip with the recording\'s timeline', [plexClip(1, 4000, 4300), plexClip(2, 100, 300)]],
    ['a Plex clip without a timeline', [plexClip(1, 4000, 4300, { timeline: false }), plexClip(2, 100, 300, { timeline: false })]],
    ['a videoRules segment', [immichSegment(0, 4000, 4300), immichSegment(1, 100, 300)]],
  ])('ends %s at its window and advances', async (_label, items) => {
    const { ref, node, completed } = await mountQueue(items);
    expect(ref.current.getNowPlaying().item.contentId).toBe(items[0].contentId);
    prime(node, 4000);
    tick(node, 4150);
    expect(completed).not.toHaveBeenCalled();
    tick(node, 4300);
    expect(completed).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(ref.current.getNowPlaying().item.contentId).toBe(items[1].contentId);
    expect(ref.current.getNowPlaying().queuePosition).toBe(1);
  });

  // Living-room TV, 2026-12-25: a story skipped back to and replayed ran on
  // past its window into the rest of the programme.
  it('ends a clip at its window again after the viewer skips back to it', async () => {
    const items = [plexClip(1, 4000, 4300), plexClip(2, 100, 300), plexClip(3, 900, 950)];
    const { ref, node, completed } = await mountQueue(items);
    prime(node, 4000);
    tick(node, 4300);
    expect(completed).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(ref.current.getNowPlaying().item.contentId).toBe('plex:1001#2');

    await act(async () => { ref.current.advance(-1); });
    for (let i = 0; i < 5; i += 1) await act(async () => { vi.advanceTimersByTime(50); });
    expect(ref.current.getNowPlaying().item.contentId).toBe('plex:1001#1');
    const replay = ref.current.getMediaElement();
    prime(replay, 4000);
    tick(replay, 4150);
    expect(completed).toHaveBeenCalledTimes(1);
    tick(replay, 4300);
    expect(completed).toHaveBeenCalledTimes(2);
    await act(async () => {});
    expect(ref.current.getNowPlaying().item.contentId).toBe('plex:1001#2');
  });

  it('plays the first clip\'s window when the query arrives as a session item', async () => {
    const items = [plexClip(1, 4000, 4300), plexClip(2, 100, 300)];
    const { ref, node, completed } = await mountQueue(items, { via: 'play' });
    expect(ref.current.getNowPlaying().item).toMatchObject({ contentId: 'plex:1001#1', segment: { start: 4000, end: 4300 } });
    prime(node, 4000);
    tick(node, 4300);
    expect(completed).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(ref.current.getNowPlaying().item.contentId).toBe('plex:1001#2');
  });

  it('logs progress as a fraction of the recording for a clip deep into it', async () => {
    const { node } = await mountQueue([plexClip(1, 4000, 4300), plexClip(2, 100, 300)]);
    prime(node, 4000);
    tick(node, 4100);
    const logs = playLogs();
    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) {
      expect(Number(log.percent)).toBeGreaterThan(0);
      expect(Number(log.percent)).toBeLessThanOrEqual(100);
    }
    expect(logs.at(-1)).toMatchObject({ seconds: 4100, percent: '82.0' });
  });

  it('publishes the clip clock and logs its identity after a recovery remount', async () => {
    const { ref } = await mountQueue([plexClip(1, 4000, 4300), plexClip(2, 100, 300)]);
    await act(async () => ref.current.beginRendererBoundary({ operationId: 'clip-remount',
      expectedContentId: 'plex:1001#1', targetSeconds: 4000, autoplay: true }));
    for (let i = 0; i < 5; i += 1) await act(async () => { vi.advanceTimersByTime(50); });
    expect(DaysideAPI.mock.calls.some(([path]) => String(path).startsWith('api/v1/play/plex:1001'))).toBe(true);
    const node = document.querySelector('video');
    expect(node).toBeTruthy();
    expect(ref.current.getNowPlaying().item).toMatchObject({ segment: { start: 4000, end: 4300 } });
    DaysideAPI.mockClear();
    prime(node, 4000);
    tick(node, 4100);
    const logs = playLogs();
    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) expect(log.assetId).toBe('plex:1001#1');

    const registry = createPlayerSessionRegistry();
    const bridge = createPlayerSessionBridge({ getPlayerHandle: () => ref.current, registry });
    bridge.start();
    try {
      const source = createRegistrySessionSource({ registry, ownerId: 'tv', sessionId: 'test' });
      act(() => node.dispatchEvent(new Event('playing')));
      for (const position of [4119, 4180]) {
        tick(node, position);
        expect(ref.current.getContentTime()).toBe(position);
        expect(source.getSnapshot()).toMatchObject({
          state: 'playing', position, currentItem: { contentId: 'plex:1001#1' },
        });
      }
    } finally { bridge.stop(); }
  });
});
