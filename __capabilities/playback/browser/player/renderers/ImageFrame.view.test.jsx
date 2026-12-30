import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { ImageFrame } from './ImageFrame.jsx';

vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), child: () => logger };
  return { default: () => logger };
});

const moving = { cancel: vi.fn(), pause: vi.fn(), play: vi.fn() };
let element, answers, stop;
const bridge = { onRegisterMediaAccess: (access) => { element = access.getMediaEl?.() ?? null; } };
const ask = (command) => { answers = []; act(() => getActionBus().emit('reading:command', { commandId: 'c', ...command })); return answers; };

/** A 3000 × 2000 photo on a 1600 × 900 screen. */
function show(props) {
  const clear = vi.fn(), advance = vi.fn();
  const view = render(<ImageFrame media={{ id: 'photo:1', mediaUrl: '/one.jpg' }} advance={advance} clear={clear} resilienceBridge={bridge} {...props} />);
  const picture = view.container.querySelector('img[src="/one.jpg"]');
  Object.defineProperties(picture, { naturalWidth: { value: 3000 }, naturalHeight: { value: 2000 } });
  view.container.firstChild.getBoundingClientRect = () => ({ width: 1600, height: 900 });
  act(() => picture.dispatchEvent(new Event('load')));
  return { ...view, clear, advance, picture };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  HTMLImageElement.prototype.animate = vi.fn(() => moving);
  stop = getActionBus().subscribe('reading:handled', ({ ok }) => answers.push(ok));
});
afterEach(() => {
  stop();
  delete HTMLImageElement.prototype.animate;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps a photo sent by itself up, whole and still, until it is closed', () => {
  const { advance, clear, picture } = show({ alone: true });
  act(() => vi.advanceTimersByTime(3_600_000));
  expect(advance).not.toHaveBeenCalled();
  expect(picture.animate).not.toHaveBeenCalled();
  expect(ask({ action: 'turn', to: 'next' })).toEqual([false]);
  expect(ask({ action: 'close' })).toEqual([true]);
  expect(clear).toHaveBeenCalledTimes(1);
});

it('shows the part of the photo a remote asks for, and never past its edge', () => {
  const { picture } = show({ alone: true });
  expect(ask({ action: 'view', page: 1, zoom: 2, x: 0.5, y: 0.25 })).toEqual([true]);
  // The photo fills the height, so at twice its size half a screen is above the middle.
  expect(picture.style.transform).toBe('translate(0%, 50%) scale(2)');
  ask({ action: 'view', page: 1, zoom: 2, x: 0.5, y: 0 });
  expect(picture.style.transform).toBe('translate(0%, 50%) scale(2)');
  expect(ask({ action: 'view', page: 1, zoom: 1, x: 0.5, y: 0.5 })).toEqual([true]);
  expect(picture.style.transform).toBe('');
  expect(ask({ action: 'view', page: 2, zoom: 1, x: 0.5, y: 0.5 })).toEqual([false]);
});

it('holds a slideshow while a part is shown, and goes on at the whole photo', () => {
  const next = { id: 'photo:2', mediaUrl: '/two.jpg' };
  const { advance, picture } = show({ nextMedia: next, media: { id: 'photo:1', mediaUrl: '/one.jpg', slideshow: { duration: 5 } } });
  act(() => vi.advanceTimersByTime(2000));
  ask({ action: 'view', page: 1, zoom: 2, x: 0.5, y: 0.5 });
  expect(element.paused).toBe(true);
  expect(moving.cancel).toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(60_000));
  expect(advance).not.toHaveBeenCalled();
  ask({ action: 'view', page: 1, zoom: 1, x: 0.5, y: 0.5 });
  expect(picture.style.transform).toBe('');
  act(() => vi.advanceTimersByTime(3000));
  expect(advance).toHaveBeenCalledTimes(1);
  expect(ask({ action: 'turn', to: 'next' })).toEqual([true]);
  expect(advance).toHaveBeenLastCalledWith(1);
});
