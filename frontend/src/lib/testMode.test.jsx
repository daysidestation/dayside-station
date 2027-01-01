import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { testModeScript } from '../../../__backend/src/1_adapters/devices/pageHands.mjs';
import { TEST_MODE, TEST_MODE_MS, isTestMode, useTestMode } from './testMode.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); delete globalThis[TEST_MODE]; });

it('is off, whatever the address says', () => {
  window.history.replaceState(null, '', '/piano?test=1&testMode=true');
  expect(renderHook(() => useTestMode()).result.current).toBe(false);
});

it('goes on when the station sets it in the page, and off by itself', () => {
  const { result } = renderHook(() => useTestMode());
  act(() => { expect((0, eval)(testModeScript())).toBe(true); });
  expect(result.current).toBe(true);
  act(() => { vi.advanceTimersByTime(TEST_MODE_MS + 1); });
  expect(result.current).toBe(false);
});

it('never lasts longer than a quarter of an hour', () => {
  globalThis[TEST_MODE] = { until: Date.now() + TEST_MODE_MS * 10 };
  expect(isTestMode()).toBe(false);
});
