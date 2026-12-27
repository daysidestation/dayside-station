// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listenForRescue } from './rescueKey.js';
import { RESCUE_PRESSES } from './rescueGesture.js';

const press = (key = '4') => window.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Numpad${key}`, cancelable: true }));

describe('listenForRescue', () => {
  let stop;
  const reload = vi.fn();
  const uses = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  beforeEach(() => { vi.useFakeTimers(); reload.mockClear(); });
  afterEach(() => { stop(); window.removeEventListener('keydown', uses); vi.useRealTimers(); });

  it('reloads on one press when no input works and nothing used the key', () => {
    stop = listenForRescue({ inputHealthy: () => false, reload });
    press('6'); vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
    press(); vi.runAllTimers();
    expect(reload).toHaveBeenCalledWith(false);
  });

  it('leaves the key to a page that uses it, however often it is pressed', () => {
    stop = listenForRescue({ inputHealthy: () => false, reload });
    window.addEventListener('keydown', uses);
    for (let i = 0; i < RESCUE_PRESSES + 2; i += 1) press();
    vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });

  it('still reloads on repeated presses when a working adapter takes the key', () => {
    stop = listenForRescue({ inputHealthy: () => true, reload });
    window.addEventListener('keydown', uses);
    for (let i = 0; i < RESCUE_PRESSES; i += 1) press();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing while it stands down', () => {
    stop = listenForRescue({ inputHealthy: () => false, standsDown: () => true, reload });
    press(); vi.runAllTimers();
    expect(reload).not.toHaveBeenCalled();
  });
});
