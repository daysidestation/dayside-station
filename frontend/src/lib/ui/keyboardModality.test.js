// @vitest-environment dayside-dom
// frontend/src/lib/ui/keyboardModality.test.js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The module keeps document-level state, so each test gets a fresh copy.
let mod;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  vi.resetModules();
  mod = await import('./keyboardModality.js');
});
afterEach(() => vi.useRealTimers());

const key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

describe('keyboardModality', () => {
  it('is false before anything happens', () => {
    expect(mod.focusCameFromTab()).toBe(false);
  });

  it('counts keys and pointers, not focus that a page moves', () => {
    const before = mod.inputCount();
    document.dispatchEvent(new Event('focusin', { bubbles: true }));
    expect(mod.inputCount()).toBe(before);
    key('a');
    expect(mod.inputCount()).toBe(before + 1);
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(mod.inputCount()).toBe(before + 2);
  });

  it('is true right after a Tab keydown and false for other keys', () => {
    mod.trackKeyboardModality();
    key('Tab');
    expect(mod.focusCameFromTab()).toBe(true);
    key('Escape');
    expect(mod.focusCameFromTab()).toBe(false);
  });

  it('expires after one second', () => {
    mod.trackKeyboardModality();
    key('Tab');
    vi.advanceTimersByTime(999);
    expect(mod.focusCameFromTab()).toBe(true);
    vi.advanceTimersByTime(2);
    expect(mod.focusCameFromTab()).toBe(false);
  });

  it('a pointer press cancels it, so a tap-then-script focus is not keyboard navigation', () => {
    mod.trackKeyboardModality();
    key('Tab');
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(mod.focusCameFromTab()).toBe(false);
  });

  it('installs lazily on first read and only once', () => {
    const add = vi.spyOn(document, 'addEventListener');
    mod.focusCameFromTab();
    mod.focusCameFromTab();
    mod.trackKeyboardModality();
    expect(add.mock.calls.filter(c => c[0] === 'keydown' || c[0] === 'pointerdown')).toHaveLength(2);
    add.mockRestore();
  });

  it('listens in the capture phase so a handler that stops propagation cannot hide the Tab', () => {
    mod.trackKeyboardModality();
    const stopper = e => e.stopPropagation();
    const el = document.createElement('input');
    el.addEventListener('keydown', stopper);
    document.body.appendChild(el);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(mod.focusCameFromTab()).toBe(true);
    el.remove();
  });

  describe('focusOnArrival', () => {
    const button = () => document.body.appendChild(document.createElement('button'));
    const point = () => document.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    it('with no key pressed the control is focused and its ring is held back until a key is', () => {
      const node = button();
      expect(mod.focusOnArrival(node)).toBe(true);
      expect(document.activeElement).toBe(node);
      expect(node.hasAttribute(mod.ARRIVAL_FOCUS_ATTR)).toBe(true);
      key('Shift');
      expect(node.hasAttribute(mod.ARRIVAL_FOCUS_ATTR)).toBe(false);
    });

    it('a person who came by a key has the ring at once; after a pointer it is held back again', () => {
      mod.trackKeyboardModality();
      key('Enter');
      const byKey = button();
      expect(mod.focusOnArrival(byKey)).toBe(false);
      expect(byKey.hasAttribute(mod.ARRIVAL_FOCUS_ATTR)).toBe(false);
      point();
      const byPointer = button();
      expect(mod.focusOnArrival(byPointer)).toBe(true);
      expect(byPointer.hasAttribute(mod.ARRIVAL_FOCUS_ATTR)).toBe(true);
    });

    it('the hold ends when focus leaves, and nothing is focused without a node', () => {
      const node = button();
      mod.focusOnArrival(node);
      node.blur();
      expect(node.hasAttribute(mod.ARRIVAL_FOCUS_ATTR)).toBe(false);
      expect(mod.focusOnArrival(null)).toBe(false);
    });
  });
});
