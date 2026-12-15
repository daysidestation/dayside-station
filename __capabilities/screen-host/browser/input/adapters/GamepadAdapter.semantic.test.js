// @vitest-environment dayside-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionBus } from '../ActionBus.js';
import { bindNextGamepadPress, GamepadAdapter } from './GamepadAdapter.js';

describe('screen-framework gamepad semantic host', () => {
  beforeEach(() => vi.restoreAllMocks());
  it('preserves ABXY identity and binds controller role on the next press', () => {
    const adapter = new GamepadAdapter(new ActionBus()); const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const gamepad = { index: 2, id: 'Family Pad', mapping: 'standard', buttons, axes: [0, 0] };
    const received = []; window.addEventListener('gaming:interaction', (event) => received.push(event.detail), { once: true });
    adapter._pollOne(gamepad); bindNextGamepadPress('team:red'); buttons[2] = { pressed: true, value: 1 }; adapter._pollOne(gamepad);
    expect(received[0]).toMatchObject({ action: 'button.x', phase: 'press', controller_id: '2:Family Pad', role_binding: 'team:red' });
  });
  it('maps the Guide button (16) to home, on the bus only', () => {
    const bus = new ActionBus(); const home = vi.fn(); bus.subscribe('home', home);
    const keys = []; const onKey = (event) => keys.push(event.key); window.addEventListener('keydown', onKey);
    const adapter = new GamepadAdapter(bus); const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const gamepad = { index: 0, id: 'Guide Pad', mapping: 'standard', buttons, axes: [0, 0] };
    adapter._pollOne(gamepad); buttons[16] = { pressed: true, value: 1 }; adapter._pollOne(gamepad);
    window.removeEventListener('keydown', onKey);
    expect(home).toHaveBeenCalledWith({});
    expect(keys).toEqual([]);
  });
});
