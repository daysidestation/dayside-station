// @vitest-environment dayside-dom
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { describePads } from '@/lib/input/standardPads.js';
import { describedPads } from '../../../../../games/emulator/browser/remoteKeys.mjs';
import { useSkylineWeapons } from "./useSkylineWeapons.js";

// One invented pad without triggers, as two browsers number it: the kernel's numbers with gaps, and the standard ones.
const INPUT = [{ match: 'abcd.*0001', gamepad: { x: 'BUTTON_4', y: 'LEFT_TOP_SHOULDER', l: 'LEFT_BOTTOM_SHOULDER', r: 'RIGHT_BOTTOM_SHOULDER', select: 'LEFT_STICK', start: 'RIGHT_STICK' } }];
const NUMBERINGS = [
  ['with gaps', 'Some Pad (Vendor: abcd Product: 0001)', '', { a: 0, b: 1, x: 3, y: 4, l: 6, r: 7, select: 10, start: 11 }],
  ['standard', 'abcd-0001-Some Pad', 'standard', { a: 0, b: 1, x: 2, y: 3, l: 4, r: 5, select: 8, start: 9 }],
];

describe('useSkylineWeapons', () => {
  it('queues a key press once, ignores auto-repeat, and drains', () => {
    const onFire = vi.fn();
    const { result } = renderHook(() => useSkylineWeapons({ enabled: true, getGamepads: () => [], onFire }));
    fireEvent.keyDown(window, { key: 'b' });
    fireEvent.keyDown(window, { key: 'b', repeat: true });
    fireEvent.keyDown(window, { key: ' ' });
    expect(result.current()).toEqual(['bomb', 'laser']);
    expect(result.current()).toEqual([]);
    expect(onFire.mock.calls.map(([press]) => press)).toEqual([
      { action: 'bomb', source: 'keyboard', key: 'b' },
      { action: 'laser', source: 'keyboard', key: ' ' },
    ]);
  });

  it('ignores a pad button held when polling starts, then fires on each new press', () => {
    vi.useFakeTimers();
    const onGamepad = vi.fn();
    const onFire = vi.fn();
    const pad = { index: 0, id: 'pad', mapping: 'standard', buttons: [{ pressed: true }] };
    const { result } = renderHook(() => useSkylineWeapons({ enabled: true, getGamepads: () => [pad], onGamepad, onFire }));
    act(() => vi.advanceTimersByTime(50));
    expect(result.current()).toEqual([]);
    expect(onGamepad).toHaveBeenCalledOnce();
    pad.buttons = [{ pressed: false }];
    act(() => vi.advanceTimersByTime(50));
    pad.buttons = [{ pressed: false }, { pressed: true }];
    act(() => vi.advanceTimersByTime(50));
    expect(result.current()).toEqual(['bomb']);
    expect(onFire).toHaveBeenCalledExactlyOnceWith({ action: 'bomb', source: 'gamepad', button: 1, padId: 'pad' });
    vi.useRealTimers();
  });

  it('does nothing while disabled', () => {
    const { result } = renderHook(() => useSkylineWeapons({ enabled: false, getGamepads: () => [] }));
    fireEvent.keyDown(window, { key: 'f' });
    expect(result.current()).toEqual([]);
  });

  it('leaves browser shortcuts and typing alone', () => {
    const { result } = renderHook(() => useSkylineWeapons({ enabled: true, getGamepads: () => [] }));
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'f', metaKey: true });
    fireEvent.keyDown(window, { key: 'b', altKey: true });
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    document.body.append(input, area, editable);
    fireEvent.keyDown(input, { key: 'f' });
    fireEvent.keyDown(area, { key: ' ' });
    fireEvent.keyDown(editable, { key: 'b' });
    expect(result.current()).toEqual([]);
    input.remove(); area.remove(); editable.remove();
  });

  it('fires Space on a focused button without letting it press the button', () => {
    const { result } = renderHook(() => useSkylineWeapons({ enabled: true, getGamepads: () => [] }));
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    expect(document.activeElement).toBe(button);
    const down = fireEvent.keyDown(button, { key: ' ' });
    expect(down).toBe(false);
    expect(document.activeElement).not.toBe(button);
    expect(fireEvent.keyUp(button, { key: ' ' })).toBe(false);
    expect(result.current()).toEqual(['laser']);
    button.remove();
  });

  it.each(NUMBERINGS)('reaches all four weapons on a pad without triggers, numbered %s', (_name, id, mapping, numbers) => {
    vi.useFakeTimers();
    describePads(describedPads(INPUT));
    try {
      const pad = { index: 0, id, mapping, axes: [0, 0], buttons: [] };
      const hold = (number) => {
        pad.buttons = Array.from({ length: 16 }, (_, n) => ({ pressed: n === number, value: Number(n === number) }));
        act(() => vi.advanceTimersByTime(50));
      };
      const { result } = renderHook(() => useSkylineWeapons({ enabled: true, getGamepads: () => [pad] }));
      const fired = {};
      for (const [control, number] of Object.entries(numbers)) { hold(null); hold(number); fired[control] = result.current(); }
      expect(fired).toEqual({ a: ['laser'], b: ['bomb'], x: ['bomb'], y: ['boost'], l: ['missile'], r: ['laser'], select: [], start: [] });
    } finally { describePads([]); vi.useRealTimers(); }
  });
});
