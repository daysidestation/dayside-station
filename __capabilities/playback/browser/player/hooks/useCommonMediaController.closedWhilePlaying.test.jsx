// A song replaced by a magazine left "playback.started" as the last word in the log, so the screen
// counted as playing for hours. Whoever closes a playing item says that it stopped.
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Logger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useCommonMediaController } from './useCommonMediaController.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})) }));

let said;
const META = { assetId: 'plex:1', id: 'plex:1', title: 'Song' };
function Song({ el }) {
  const api = useCommonMediaController({ meta: META, isAudio: true });
  api.containerRef.current = el;
  return null;
}
const mount = () => {
  const el = document.createElement('audio');
  Object.defineProperties(el, { paused: { configurable: true, value: false }, play: { value: vi.fn(async () => {}) }, pause: { value: vi.fn() } });
  return { el, ...render(<Song el={el} />) };
};
const pauses = () => said.filter(([event]) => event === 'playback.paused').map(([, data]) => data);

beforeEach(() => {
  said = [];
  const log = { info: (event, data) => said.push([event, data]), warn() {}, error() {}, debug() {}, sampled() {} };
  vi.spyOn(Logger, 'getLogger').mockReturnValue({ ...log, child: () => log });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('says so when a playing item is taken off the screen', () => {
  const { el, unmount } = mount();
  el.dispatchEvent(new Event('playing'));
  expect(pauses()).toEqual([]);
  unmount();
  expect(pauses()).toEqual([{ title: 'Song', mediaKey: 'plex:1', source: 'closed' }]);
});

it('adds nothing for one that was paused, or that never played', () => {
  const paused = mount();
  paused.el.dispatchEvent(new Event('playing'));
  paused.el.dispatchEvent(new Event('pause'));
  const before = pauses().length;
  paused.unmount();
  mount().unmount();
  expect(pauses()).toHaveLength(before);
});
