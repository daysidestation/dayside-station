import { describe, it, expect } from 'vitest';
import { mixPanelKeyAction } from './mixKeymap.js';

describe('mixPanelKeyAction', () => {
  it.each([
    ['ArrowUp', 'prev'],
    ['ArrowDown', 'next'],
    ['ArrowLeft', 'down'],
    ['ArrowRight', 'up'],
    ['Enter', 'mute'],
    ['GamepadA', 'mute'],
    ['Escape', 'close'],
    ['Backspace', 'close'],
    ['GamepadB', 'close'],
    ['BrowserBack', 'close'],
    ['GoBack', 'close'],
    ['a', null],
    ['Tab', null],
  ])('%s → %s', (key, action) => {
    expect(mixPanelKeyAction({ key })).toBe(action);
  });

  it('ignores modified keys and missing events', () => {
    expect(mixPanelKeyAction({ key: 'ArrowUp', ctrlKey: true })).toBe(null);
    expect(mixPanelKeyAction({ key: 'ArrowUp', altKey: true })).toBe(null);
    expect(mixPanelKeyAction(null)).toBe(null);
  });
});
