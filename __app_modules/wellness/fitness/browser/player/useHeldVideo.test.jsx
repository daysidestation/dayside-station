// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useHeldVideo } from './useHeldVideo.js';

function player(paused) {
  const video = new EventTarget();
  return Object.assign(video, { paused, pause() { video.paused = true; }, play() { video.paused = false; video.dispatchEvent(new Event('play')); } });
}
const hold = (video, first) => renderHook(props => useHeldVideo({ mediaElement: video, held: false, blocked: false, ...props }), { initialProps: first });

it('plays again what it paused, and leaves alone what someone had paused', () => {
  for (const paused of [false, true]) {
    const video = player(paused), { rerender } = hold(video, {});
    rerender({ held: true, blocked: true });
    expect(video.paused).toBe(true);
    rerender({});
    expect(video.paused).toBe(paused);
  }
});

it('waits for the last thing that forbids playing, such as an emergency', () => {
  const video = player(false), { rerender } = hold(video, { held: true, blocked: true });
  rerender({ blocked: true });
  expect(video.paused).toBe(true);
  rerender({});
  expect(video.paused).toBe(false);
});

it('makes a video wait that starts, or was allowed to start, while it is held', () => {
  const started = player(true), first = hold(started, { held: true, blocked: true });
  started.play();
  expect(started.paused).toBe(true);
  first.rerender({});
  expect(started.paused).toBe(false);

  const unlocked = player(true), second = hold(unlocked, { held: true, blocked: true });
  second.result.current.playWhenFree();
  expect(unlocked.paused).toBe(true);
  second.rerender({});
  expect(unlocked.paused).toBe(false);
});
