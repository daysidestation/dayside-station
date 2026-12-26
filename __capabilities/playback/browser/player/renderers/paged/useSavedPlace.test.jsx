import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../../../frontend/src/lib/api.mjs';
import { useSavedPlace } from './useSavedPlace.js';

vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));

const at = (page, pageCount = 128) => ({ page, pageCount });
beforeEach(() => { vi.useFakeTimers(); DaysideAPI.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('useSavedPlace', () => {
  it('does not save a place nobody turned to: the page it opens on, or a spread after the screen turns', () => {
    const { result } = renderHook(() => useSavedPlace('komga:book'));
    act(() => { result.current(at(125), false); result.current(at(124), false); vi.advanceTimersByTime(5000); });
    expect(DaysideAPI).not.toHaveBeenCalled();
  });

  it('saves a turn once, after a pause', () => {
    const { result } = renderHook(() => useSavedPlace('komga:book'));
    act(() => { result.current(at(125)); result.current(at(126), true); vi.advanceTimersByTime(900); });
    expect(DaysideAPI).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/content/progress/komga/book', { seconds: 126, duration: 128 });
  });

  it('saves ten quick turns as one, with the last page', () => {
    const { result } = renderHook(() => useSavedPlace('komga:book'));
    act(() => { for (let page = 1; page <= 11; page++) { result.current(at(page), page > 1); vi.advanceTimersByTime(100); } vi.advanceTimersByTime(1500); });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    expect(DaysideAPI.mock.calls[0][1]).toEqual({ seconds: 11, duration: 128 });
  });

  it('saves a pending place when the reader closes', () => {
    const { result, unmount } = renderHook(() => useSavedPlace('komga:book'));
    act(() => { result.current(at(4)); result.current(at(5), true); });
    unmount();
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/content/progress/komga/book', { seconds: 5, duration: 128 });
  });

  it('saves nothing for an id with no source, and survives a failed save', async () => {
    const { result } = renderHook(() => useSavedPlace('book'));
    act(() => { result.current(at(1)); result.current(at(2), true); vi.advanceTimersByTime(2000); });
    expect(DaysideAPI).not.toHaveBeenCalled();
    DaysideAPI.mockRejectedValueOnce(new Error('offline'));
    const other = renderHook(() => useSavedPlace('komga:book'));
    await act(async () => { other.result.current(at(1)); other.result.current(at(2), true); vi.advanceTimersByTime(2000); });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });
});
