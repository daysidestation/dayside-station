import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { ImageFrame } from './ImageFrame.jsx';

const slide = (id) => ({ id, mediaUrl: `/${id}.png`, slideshow: { duration: 5, effect: 'none' } });
let access, advance, handled, stop, view;
const bridge = { onRegisterMediaAccess: (next) => { access = next; } };
const load = (id) => {
  const image = view.container.querySelector(`img[src="/${id}.png"]`);
  Object.defineProperties(image, { naturalWidth: { value: 3000, configurable: true }, naturalHeight: { value: 2000, configurable: true } });
  act(() => { image.dispatchEvent(new Event('load')); });
};
const send = (command) => {
  act(() => { getActionBus().emit('reading:command', { commandId: 'c', ...command }); });
  return handled.at(-1);
};
const stage = () => view.container.querySelector('.image-frame__view').style.transform;
const wait = (ms) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1920);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1080);
  HTMLElement.prototype.animate = vi.fn(() => ({ pause() {}, play() {}, cancel() {} }));
  handled = [];
  stop = getActionBus().subscribe('reading:handled', (answer) => handled.push(answer));
  advance = vi.fn();
  view = render(<ImageFrame media={slide('one')} advance={advance} resilienceBridge={bridge} />);
  load('one');
});
afterEach(() => { stop(); cleanup(); delete HTMLElement.prototype.animate; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('zooms and pans the photo for a remote, and says how it is shown', () => {
  expect(access.getPhotoView()).toEqual({ zoom: 1, fit: 'page', layout: 'single' });
  expect(send({ action: 'zoom', to: 'in' })).toEqual({ commandId: 'c', ok: true });
  expect(access.getPhotoView().zoom).toBe(1.5);
  expect(stage()).toContain('scale(1.5)');
  const before = stage();
  expect(send({ action: 'pan', direction: 'right' }).ok).toBe(true);
  expect(stage()).not.toBe(before);
  send({ action: 'fit', to: 'page' });
  expect(access.getPhotoView().zoom).toBe(1);
});

it('does not pan past the edge, nor at all while the whole photo shows', () => {
  expect(send({ action: 'pan', direction: 'left' }).ok).toBe(false);
  send({ action: 'zoom', to: 'in' });
  let moves = 0;
  while (send({ action: 'pan', direction: 'down' }).ok && moves < 20) moves += 1;
  expect(moves).toBeGreaterThan(0);
  expect(moves).toBeLessThan(20);
});

it('refuses what a photo cannot do', () => {
  for (const command of [{ action: 'turn', to: 'next' }, { action: 'goTo', page: 2 }, { action: 'layout', to: 'double' }, { action: 'close' }]) {
    expect(send(command).ok, command.action).toBe(false);
  }
});

it('holds the show while somebody looks closely, and lets it go on when the zoom is undone', () => {
  wait(2000);
  send({ action: 'zoom', to: 'in' });
  expect(access.getMediaEl().paused).toBe(true);
  wait(60000);
  expect(advance).not.toHaveBeenCalled();
  send({ action: 'zoom', to: 'reset' });
  expect(access.getMediaEl().paused).toBe(false);
  wait(3000);
  expect(advance).toHaveBeenCalledTimes(1);
});

it('Play undoes the zoom', () => {
  send({ action: 'zoom', to: 'in' });
  act(() => { access.getMediaEl().play(); });
  expect(access.getPhotoView().zoom).toBe(1);
  expect(access.getMediaEl().paused).toBe(false);
});

it('a show somebody paused stays paused after a zoom, and through the next photo', () => {
  act(() => { access.getMediaEl().pause(); });
  send({ action: 'zoom', to: 'in' });
  send({ action: 'zoom', to: 'out' });
  expect(access.getMediaEl().paused).toBe(true);
  view.rerender(<ImageFrame media={slide('two')} advance={advance} resilienceBridge={bridge} />);
  load('two');
  expect(access.getMediaEl().paused).toBe(true);
  wait(60000);
  expect(advance).not.toHaveBeenCalled();
  act(() => { access.getMediaEl().play(); });
  wait(5000);
  expect(advance).toHaveBeenCalledTimes(1);
});

it('the next photo is shown whole, and a show held only by the zoom goes on', () => {
  send({ action: 'zoom', to: 'in' });
  view.rerender(<ImageFrame media={slide('two')} advance={advance} resilienceBridge={bridge} />);
  load('two');
  expect(access.getPhotoView().zoom).toBe(1);
  wait(5000);
  expect(advance).toHaveBeenCalledTimes(1);
});
