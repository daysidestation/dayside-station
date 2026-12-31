// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { __resetDuckManagerForTests, getDuckManager } from './ducks.js';
import { useDuckWhile } from './useDuckWhile.js';

beforeEach(() => { vi.useFakeTimers(); __resetDuckManagerForTests(); });
afterEach(() => vi.useRealTimers());
const at = channel => getDuckManager().factorFor(channel);

it('dips for as long as someone talks, lifts right after, and never dips effects', () => {
  const { rerender, unmount } = renderHook(({ on }) => useDuckWhile(on), { initialProps: { on: false } });
  expect(at('video')).toBe(1);
  rerender({ on: true });
  expect(at('video')).toBe(0.35);
  expect(at('effects')).toBe(1);
  expect(at('instrument')).toBe(1);
  // Longer than any duck lasts without being renewed.
  vi.advanceTimersByTime(65_000);
  expect(at('video')).toBe(0.35);
  rerender({ on: false });
  expect(at('video')).toBe(1);
  rerender({ on: true });
  unmount();
  expect(at('video')).toBe(1);
});
