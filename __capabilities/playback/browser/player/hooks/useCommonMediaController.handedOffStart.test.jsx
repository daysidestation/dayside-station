/**
 * A place a move or hand-off carried is applied whatever the item is. The start rules
 * for a saved resume (audio under 12 minutes starts over; an item nearly finished starts
 * over) dropped a 67 s track handed over at 56 s: it played from 0, the phone looked for
 * it near 56 s, never saw it, and said it did not start while it played (2026-12-12).
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, act } from '@testing-library/react';
import { useCommonMediaController } from './useCommonMediaController.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(() => Promise.resolve({})),
}));

function makeFakeAudio({ duration }) {
  const listeners = {};
  const el = {
    _ct: 0, duration, paused: true, ended: false, readyState: 4, networkState: 2, shadowRoot: null, tagName: 'AUDIO', dataset: {}, style: {},
    buffered: { length: 1, start: () => 0, end: () => duration },
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    getAttribute: () => null, setAttribute: () => {}, removeAttribute: () => {},
    addEventListener: (t, cb) => { (listeners[t] ||= []).push(cb); },
    removeEventListener: (t, cb) => { listeners[t] = (listeners[t] || []).filter((f) => f !== cb); },
    fire: (t) => { (listeners[t] || []).forEach((cb) => cb({ type: t })); },
  };
  Object.defineProperty(el, 'currentTime', { get: () => el._ct, set: (v) => { el._ct = v; } });
  return el;
}

function Harness({ audio, meta, start }) {
  const api = useCommonMediaController({ meta, start, isAudio: true, isVideo: false });
  api.containerRef.current = audio; // before the hook's effects run, so it finds the element
  return null;
}

const startAt = (meta, start, duration) => {
  const el = makeFakeAudio({ duration });
  const view = render(<Harness audio={el} meta={meta} start={start} />);
  act(() => { el.fire('loadedmetadata'); });
  const at = el.currentTime;
  view.unmount();
  return at;
};

describe('useCommonMediaController — a handed-off start', () => {
  it('applies the handed place to a short, nearly finished track', () => {
    expect(startAt({ assetId: 'plex:618975', handedOff: true }, 56, 66.8)).toBe(56);
  });

  it('honors a caller-selected timestamp on a short lesson when server resume is disabled', () => {
    expect(startAt({ assetId: 'plex:lesson', resume: false, seconds: 78 }, 78, 312)).toBe(78);
  });

  it('still starts a short track over when the place is only a saved resume', () => {
    expect(startAt({ assetId: 'plex:618976' }, 56, 66.8)).toBe(0);
  });
});
