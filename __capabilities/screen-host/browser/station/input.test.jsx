// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { ActionBus } from '../input/ActionBus.js';
import * as pads from '../input/adapters/GamepadAdapter.js';
import { attachStationInput } from './input.js';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ debug() {}, info() {}, warn() {} }) }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function pointer(target, type, pointerType = 'touch') {
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
    { pointerId: 1, button: 0, pointerType, isPrimary: true }));
}

function press(target, key, options = {}) {
  return target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
}

function inputFixture(input = { type: 'keyboard', gestures: { tap: 'select' } }) {
  const root = document.createElement('div');
  const button = document.createElement('button');
  const field = document.createElement('input');
  root.append(button, field);
  document.body.append(root);
  const select = vi.fn();
  button.onclick = select;
  const bus = new ActionBus();
  bus.subscribe('select', select);
  let leases = 0;
  vi.spyOn(pads, 'acquireGamepadInputHost').mockImplementation(() => {
    leases++;
    return { adapter: {}, release() { leases--; } };
  });
  const manager = attachStationInput(root, bus, input);
  return {
    ...manager, root, field, button, bus, select, activeLeases: () => leases,
    tapThenClick(target = button, type) {
      pointer(target, 'pointerdown', type);
      pointer(target, 'pointerup', type);
      target.click();
    },
    typeIntoField(key) {
      field.focus();
      if (press(field, key)) field.setRangeText(key);
    },
  };
}

it('delivers one activation and preserves editing', async () => {
  const h = await inputFixture();
  h.tapThenClick();
  expect(h.select).toHaveBeenCalledTimes(1);
  h.typeIntoField('a');
  expect(h.field.value).toBe('a');
  press(h.field, 'Enter');
  expect(h.select).toHaveBeenCalledTimes(1);
  h.destroy();
  h.destroy();
  expect(h.activeLeases()).toBe(0);
});

it.each(['mouse', 'pen', 'touch'])('routes %s taps on mapped backgrounds and honors capture', type => {
  const h = inputFixture({ type: 'touch', gestures: { tap: 'select' } });
  const capture = vi.fn(() => true);
  h.bus.capture(['select'], capture);
  h.tapThenClick(h.button, type);
  pointer(h.root, 'pointerdown', type);
  pointer(h.root, 'pointercancel', type);
  pointer(h.root, 'pointerup', type);
  h.root.click();
  expect(capture).not.toHaveBeenCalled();
  h.tapThenClick(h.root, type);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(h.select).toHaveBeenCalledTimes(1);
  h.destroy();
  h.tapThenClick(h.root, type);
  expect(capture).toHaveBeenCalledTimes(1);
});

it.each(['keyboard', 'remote'])('filters held activation, composition and owned events on %s', async type => {
  const h = inputFixture({ type });
  await h.ready;
  h.tapThenClick(h.root);
  press(h.root, 'Enter', { repeat: true });
  press(h.root, 'Enter', { isComposing: true });
  press(h.field, 'Enter');
  press(h.button, 'Enter');
  press(document.body.appendChild(document.createElement('div')), 'Enter');
  h.root.addEventListener('keydown', event => event.preventDefault(), { once: true });
  press(h.root, 'Enter');
  window.dispatchEvent(Object.assign(new KeyboardEvent('keydown', { key: 'Enter' }), { __gamepadSynthetic: true }));
  expect(h.select).not.toHaveBeenCalled();
  press(h.root, 'Enter');
  expect(h.select).toHaveBeenCalledTimes(1);
  const navigate = vi.fn();
  h.bus.subscribe('navigate', navigate);
  press(h.root, 'ArrowUp', { repeat: true });
  expect(navigate).toHaveBeenCalledTimes(1);
  h.destroy();
});

it('keeps mapped numpad keys out of fields', async () => {
  DaysideAPI.mockResolvedValueOnce({ a: { function: 'escape' } });
  const h = inputFixture({ type: 'numpad', keyboard_id: 'demo', gamepad_index: 0 });
  await h.ready;
  expect(pads.acquireGamepadInputHost).toHaveBeenCalledWith(h.bus, { gamepadIndex: 0 });
  const escape = vi.fn();
  h.bus.subscribe('escape', escape);
  h.typeIntoField('a');
  expect(h.field.value).toBe('a');
  expect(press(h.root, 'a')).toBe(false);
  expect(escape).toHaveBeenCalledTimes(1);
  h.destroy();
});

it.each(['numpad', 'remote'])('disposes a late %s keymap', async type => {
  let resolve;
  DaysideAPI.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const h = inputFixture({ type, keyboard_id: 'demo' });
  h.destroy();
  resolve({ a: { function: 'escape' } });
  await h.ready;
  expect(h.adapter.handler).toBeNull();
  expect(press(h.root, 'a')).toBe(true);
  expect(h.activeLeases()).toBe(0);
});

it('keeps one live gamepad host through a second connection', () => {
  const padsNow = [];
  vi.stubGlobal('navigator', { getGamepads: () => padsNow });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const h = attachStationInput(document.body, new ActionBus(), { type: 'gamepad' });
  try {
    for (const index of [0, 1]) {
      const gamepad = {
        index, id: 'Pad' + index, connected: true,
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0],
      };
      padsNow.push(gamepad);
      window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad }));
      h.adapter._pollGamepad();
    }
    expect(pads.gamepadPresence().slots).toEqual(['gamepad:0:Pad0', 'gamepad:1:Pad1']);
  } finally {
    h.destroy();
  }
  expect(pads.gamepadPresence().slots).toEqual([]);
});

it('shares one keymap and pad lease while routing pointer, navigation and numpad once', async () => {
  DaysideAPI.mockClear().mockResolvedValueOnce({ Enter: { function: 'escape' }, 4: { function: 'escape' } });
  const h = inputFixture({ types: ['touch', 'keyboard', 'remote', 'numpad', 'gamepad', 'keyboard', 'mouse'],
    gestures: { tap: 'select' }, keyboard_id: 'demo' });
  try {
    await h.ready;
    expect(DaysideAPI).toHaveBeenCalledExactlyOnceWith('/api/v1/home/keyboard/demo');
    expect(h.activeLeases()).toBe(1);
    const navigate = vi.fn(), escape = vi.fn();
    h.bus.subscribe('navigate', navigate);
    h.bus.subscribe('escape', escape);
    press(h.root, 'Enter');
    press(h.root, 'ArrowLeft');
    press(h.root, 'Unidentified', { code: 'Numpad4' });
    h.tapThenClick(h.root, 'mouse');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(escape).toHaveBeenCalledTimes(2);
    expect(h.select).toHaveBeenCalledTimes(1);
  } finally {
    h.destroy();
  }
  expect(h.activeLeases()).toBe(0);
});

it('lets a custom button handle Enter or fall through to station selection', async () => {
  const h = inputFixture({ type: 'keyboard' });
  const custom = h.root.appendChild(document.createElement('div'));
  custom.setAttribute('role', 'button');
  try {
    press(custom, 'Enter');
    custom.addEventListener('keydown', event => event.preventDefault());
    press(custom, 'Enter');
    expect(h.select).toHaveBeenCalledTimes(1);
  } finally {
    h.destroy();
  }
});
