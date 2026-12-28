import { expect, it, vi } from 'vitest';
import { measure, observeGeometry } from './geometry.js';

function fakeDisplay(width, height, devicePixelRatio = 1) {
  let listeners = 0;
  function target() {
    const events = new Map();
    return {
      addEventListener(type, callback) { events.set(type, callback); listeners++; },
      removeEventListener(type, callback) {
        if (events.get(type) === callback && events.delete(type)) listeners--;
      },
      fire(type) { events.get(type)?.(); },
    };
  }

  const rect = { width, height, top: 0, left: 0 };
  const style = {};
  const viewport = { ...target(), width, height, offsetTop: 0, offsetLeft: 0 };
  let query, resize;
  const win = {
    ...target(), devicePixelRatio, visualViewport: viewport, screen: { width, height },
    getComputedStyle: () => style,
    matchMedia: vi.fn(() => (query = target())),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe(element) { expect(element).toBe(root); listeners++; }
      disconnect() { listeners--; }
    },
  };
  const root = { ownerDocument: { defaultView: win }, getBoundingClientRect: () => rect };
  const changed = vi.fn();
  return {
    root, win, style, viewport, rect, changed,
    last: () => changed.mock.lastCall[0],
    listeners: () => listeners,
    density(value) {
      win.devicePixelRatio = value;
      query.fire('change');
    },
    resize(width, height) {
      Object.assign(rect, { width, height });
      resize();
    },
  };
}

it('updates DPR independently of viewport size', () => {
  const env = fakeDisplay(1280, 720);
  const stop = observeGeometry(env.root, env.changed);
  env.density(2);
  expect(env.last().pixels).toEqual({ width: 2560, height: 1440 });
  expect(env.last().layout.width).toBe(1280);
  expect(env.win.matchMedia).toHaveBeenLastCalledWith('(resolution: 2dppx)');
  env.density(1.25);
  expect(env.last().pixels).toEqual({ width: 1600, height: 900 });
  stop();
  expect(env.listeners()).toBe(0);
});

it('observes a zero-size host through square layout and rotation', () => {
  const env = fakeDisplay(0, 0, 1.5);
  const stop = observeGeometry(env.root, env.changed);
  expect(env.last().layout).toEqual({ width: 0, height: 0 });
  env.resize(101, 101);
  expect(env.last().orientation).toBe('square');
  expect(env.last().pixels).toEqual({ width: 152, height: 152 });
  env.resize(400, 800);
  expect(env.last().orientation).toBe('portrait');
  env.resize(800, 400);
  Object.assign(env.win.screen, { width: 900, height: 500 });
  env.win.fire('resize');
  expect(env.last().display).toEqual({ width: 900, height: 500 });
  expect(env.last().orientation).toBe('landscape');
  stop();
});

it('clips the content box on keyboard resize and viewport pan without moving layout', () => {
  const env = fakeDisplay(600, 400);
  Object.assign(env.style, { paddingLeft: '8px', borderTopWidth: '2px', paddingBottom: '5px' });
  Object.assign(env.rect, { left: 20, top: 10 });
  const stop = observeGeometry(env.root, env.changed);
  env.viewport.height = 200;
  env.viewport.fire('resize');
  expect(env.last().visible).toEqual({ width: 572, height: 188 });
  Object.assign(env.viewport, { offsetLeft: 100, offsetTop: 300 });
  env.viewport.fire('scroll');
  expect(env.last().visible).toEqual({ width: 520, height: 105 });
  expect(env.last().layout).toEqual({ width: 592, height: 393 });
  env.win.fire('resize');
  expect(env.changed).toHaveBeenCalledTimes(3);
  stop();
});

it('uses layout bounds without visual viewport and reports missing display', () => {
  const { root, win } = fakeDisplay(400, 500);
  delete win.visualViewport;
  delete win.screen;
  expect(measure(root, win)).toMatchObject({ visible: { width: 400, height: 500 }, display: null });
});

it('excludes both scrollbar gutters while preserving fractional CSS dimensions', () => {
  const { root, win, style, rect } = fakeDisplay(400.25, 300.75, 2);
  Object.assign(style, {
    borderLeftWidth: '2px', borderRightWidth: '1px', paddingLeft: '4px', paddingTop: '3px',
  });
  // A left-side 15px scrollbar and a bottom 12px scrollbar.
  Object.assign(root, { clientWidth: 382, clientHeight: 289, clientLeft: 17, clientTop: 0 });
  rect.left = -12;
  expect(measure(root, win)).toMatchObject({
    layout: { width: 378.25, height: 285.75 },
    visible: { width: 378.25, height: 285.75 },
    pixels: { width: 757, height: 572 },
  });
});

it('updates visible intersection on document scroll alone', () => {
  const env = fakeDisplay(800, 400);
  const stop = observeGeometry(env.root, env.changed);
  env.rect.top = -125;
  env.win.fire('scroll');
  expect(env.last().visible.height).toBe(275);
  expect(env.last().layout.height).toBe(400);
  stop();
  expect(env.listeners()).toBe(0);
});
