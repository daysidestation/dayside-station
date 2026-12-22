import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useVoiceMemoPause } from './useVoiceMemoPause.js';

afterEach(cleanup);

function makeVideo({ paused = false } = {}) {
  const video = Object.assign(new EventTarget(), { paused, currentSrc: 'fixture' });
  video.pause = vi.fn(() => { video.paused = true; });
  video.play = vi.fn(async () => { video.paused = false; video.dispatchEvent(new Event('play')); });
  return video;
}

function mount(props) {
  return renderHook((p) => useVoiceMemoPause({
    contentId: 'fixture', videoPlayerPaused: false, locked: false, debounceMs: 150,
    lastPauseToggleRef: React.useRef(0), ...p,
  }), { initialProps: props });
}

it('silences a playing replacement while the memo is open and does not resume it on close', () => {
  const first = makeVideo();
  const hook = mount({ mediaElement: first, memoOpen: true });
  expect(first.paused).toBe(true);

  const replacement = makeVideo();
  hook.rerender({ mediaElement: replacement, memoOpen: true, videoPlayerPaused: true });
  expect(replacement.paused).toBe(true);

  hook.rerender({ mediaElement: replacement, memoOpen: false, videoPlayerPaused: true });
  hook.rerender({ mediaElement: replacement, memoOpen: false, videoPlayerPaused: false });
  expect(replacement.play).not.toHaveBeenCalled();
  expect(first.play).not.toHaveBeenCalled();
});

it('silences a replacement that attaches paused and starts itself later', () => {
  const hook = mount({ mediaElement: makeVideo(), memoOpen: true });
  const replacement = makeVideo({ paused: true });
  hook.rerender({ mediaElement: replacement, memoOpen: true });
  replacement.play();
  expect(replacement.paused).toBe(true);
});

it('silences native play on the original element, then resumes it once on close', () => {
  const video = makeVideo();
  const hook = mount({ mediaElement: video, memoOpen: true });
  video.play();
  expect(video.paused).toBe(true);
  video.play.mockClear();
  hook.rerender({ mediaElement: video, memoOpen: false });
  expect(video.play).toHaveBeenCalledOnce();
  expect(video.paused).toBe(false);
});

it('leaves playback alone once the memo has closed', () => {
  const video = makeVideo({ paused: true });
  const hook = mount({ mediaElement: video, memoOpen: true });
  hook.rerender({ mediaElement: video, memoOpen: false });
  expect(video.play).not.toHaveBeenCalled();
  video.play();
  expect(video.paused).toBe(false);
});

it('resumes on close when a gate released the original video during the memo', () => {
  const video = makeVideo({ paused: true });
  const hook = mount({ mediaElement: video, memoOpen: true, videoPlayerPaused: true, locked: true });
  hook.rerender({ mediaElement: video, memoOpen: true, videoPlayerPaused: true });
  video.play();
  expect(video.paused).toBe(true);
  video.play.mockClear();
  hook.rerender({ mediaElement: video, memoOpen: false, videoPlayerPaused: true });
  expect(video.play).toHaveBeenCalledOnce();
});
