// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { ActionBus } from '../input/ActionBus.js';
import { GamepadAdapter, acquireGamepadCapture } from '../input/adapters/GamepadAdapter.js';
import { deliverPress } from '../input/deliverPress.js';
import { attachStationInput } from './input.js';
import { createInputTrace } from './inputTrace.js';

const legacy = vi.hoisted(() => vi.fn());
vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ debug: legacy, info: legacy, warn: legacy, sampled: legacy }) }),
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: async () => ({ 4: { function: 'play', params: 'private' } }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

function traceFixture(input = { type: 'keyboard' }, enabled = true) {
  const events = [];
  const bus = new ActionBus();
  const root = document.body.appendChild(document.createElement('div'));
  const logger = { info(name, fields) { events.push({ name, ...fields }); } };
  const trace = createInputTrace({ logger, stationId: 'test', appId: 'demo', enabled });
  const manager = attachStationInput(root, bus, input, trace);
  onTestFinished(() => { manager.destroy(); trace.dispose(); });
  return {
    events, bus, root, manager, trace,
    key(key, editable = false, repeat = false) {
      const target = editable ? root.appendChild(document.createElement('input')) : root;
      target.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true }));
    },
    gamepad(action) { new GamepadAdapter(bus)._emit({ action, payload: {} }); },
  };
}

it('correlates a press without logging typed content', () => {
  const log = traceFixture();
  log.key('private@example.org', true);
  log.gamepad('select');
  expect(JSON.stringify(log.events)).not.toContain('private');
  expect(log.events.map(e => e.phase)).toEqual(['received', 'mapped', 'delivered']);
  expect(new Set(log.events.map(e => e.id)).size).toBe(1);
  expect(log.events.at(-1)).toMatchObject({ name: 'station.input', stationId: 'test', appId: 'demo',
    deviceClass: 'gamepad', action: 'select', disposition: 'dispatched', elapsedMs: expect.any(Number) });
});

it.each(['remote', 'numpad'])('protects %s bindings and reports missing ones', async type => {
  const log = traceFixture({ type, keyboard_id: 'private' });
  await log.manager.ready;
  const play = vi.fn();
  log.bus.subscribe('media:play', play);
  log.key('4', true);
  log.key('4');
  log.key('private');
  expect(play).toHaveBeenCalledExactlyOnceWith({ contentId: 'private' });
  expect(log.events.filter(e => e.disposition).map(e => e.disposition)).toEqual(['dispatched', 'unmapped']);
  expect(log.events[0].deviceClass).toBe(type);
  expect(JSON.stringify([legacy.mock.calls, log.events])).not.toContain('private');
});

it('separates phone capture, unhandled and failed while preserving payloads', () => {
  const { bus, events } = traceFixture();
  const payload = { token: 'private' };
  const handler = vi.fn(() => true);
  bus.capture(['select'], handler);
  const send = action => deliverPress(bus, { action, payload }, { __remoteSynthetic: true });
  expect(send('select')).toBe('bus');
  expect(handler).toHaveBeenCalledWith('select', payload);
  expect(events.at(-1)).toMatchObject({ deviceClass: 'remote', disposition: 'captured' });
  expect(send('private')).toBe('none');
  expect(events.at(-1).disposition).toBe('unhandled');
  bus.subscribe('home', () => { throw Error('private'); });
  expect(() => send('home')).toThrow('private');
  expect(events.at(-1).disposition).toBe('failed');
  expect(JSON.stringify([legacy.mock.calls, events])).not.toContain('private');
});

it('skips pointer movement and groups each background tap once', () => {
  const { root, events } = traceFixture({ type: 'touch', gestures: { tap: 'select' } });
  for (const pointerType of ['touch', 'mouse', 'pen']) {
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
      root.dispatchEvent(Object.assign(new Event(type), {
        button: 0, isPrimary: true, pointerId: 1, pointerType, clientX: 123456,
      }));
    }
  }
  expect(events).toHaveLength(9);
  expect(events.filter(e => e.disposition).map(e => e.deviceClass)).toEqual(['touch', 'mouse', 'pen']);
  expect(JSON.stringify(events)).not.toContain('123456');
});

it('aggregates held keys per second and cancels pending reports on disposal', () => {
  vi.useFakeTimers();
  const log = traceFixture();
  const move = vi.fn();
  log.bus.subscribe('navigate', move);
  for (let i = 0; i < 10; i++) log.key('ArrowUp', false, true);
  expect(move).toHaveBeenCalledTimes(10);
  expect(log.events).toHaveLength(0);
  vi.advanceTimersByTime(1000);
  expect(log.events[0]).toMatchObject({ deviceClass: 'keyboard', phase: 'repeats', count: 10 });
  log.key('ArrowUp', false, true);
  log.trace.dispose();
  vi.advanceTimersByTime(1000);
  expect(log.events).toHaveLength(1);
});

it('leaves delivery intact with diagnostics disabled', () => {
  const log = traceFixture({ type: 'keyboard' }, false);
  const select = vi.fn();
  log.bus.subscribe('select', select);
  log.key('Enter');
  expect(select).toHaveBeenCalledWith({});
  expect(log.events).toHaveLength(0);
});

it('traces reconnection and mirror suppression without controller IDs', () => {
  const { manager, events } = traceFixture({ type: 'gamepad' });
  const gp = { index: 0, id: 'private', buttons: [], axes: [] };
  for (const type of ['gamepadconnected', 'gamepaddisconnected', 'gamepadconnected']) {
    window.dispatchEvent(Object.assign(new Event(type), { gamepad: gp }));
  }
  expect(events.map(e => e.phase)).toEqual(['connected', 'disconnected', 'connected']);
  manager.adapter._claimFire(gp, 'btn0');
  manager.adapter._claimFire({ ...gp, index: 1 }, 'btn0');
  expect(events.at(-1).disposition).toBe('suppressed');
  expect(JSON.stringify([legacy.mock.calls, events])).not.toContain('private');
});

it('records a failed capture without leaking details or repeating the held press', () => {
  const { manager, events } = traceFixture({ type: 'gamepad' });
  const capture = vi.fn(() => { throw Error('private'); });
  const release = acquireGamepadCapture(capture);
  const gp = { index: 0, id: 'private', buttons: [{ pressed: false }], axes: [0, 0] };
  try {
    manager.adapter._pollOne(gp);
    gp.buttons[0].pressed = true;
    manager.adapter._pollOne(gp);
    manager.adapter._pollOne(gp);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(events.map(event => event.phase)).toEqual(['received', 'delivered']);
    expect(events.at(-1).disposition).toBe('failed');
    expect(JSON.stringify([legacy.mock.calls, events])).not.toContain('private');
  } finally {
    release();
  }
});
