// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const api = vi.fn();
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...a) => api(...a) }));

import { usePianoCoursePlayable } from './usePianoCoursePlayable.js';

beforeEach(() => { api.mockReset(); });

describe('usePianoCoursePlayable', () => {
  it('calls piano endpoint when userId provided', async () => {
    api.mockResolvedValue({ items: [], info: {}, isSequential: false });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'alice'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api).toHaveBeenCalledWith('api/v1/piano/courses/12345/playable?userId=alice');
  });

  it('asks the piano endpoint as guest when no userId', async () => {
    api.mockResolvedValue({ items: [], info: {} });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', null));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api).toHaveBeenCalledWith('api/v1/piano/courses/12345/playable?userId=guest');
  });

  it('exposes isSequential from response', async () => {
    api.mockResolvedValue({ items: [{ plex: '1' }], info: { title: 'X' }, parents: {}, isSequential: true });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'alice'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isSequential).toBe(true);
    expect(result.current.items).toHaveLength(1);
    expect(result.current.info.title).toBe('X');
  });

  it('exposes error state on fetch failure', async () => {
    api.mockRejectedValue(new Error('network error'));
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'alice'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('Unavailable');
  });

  it('does not fetch when courseId is falsy', async () => {
    const { result } = renderHook(() => usePianoCoursePlayable(null, 'alice'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api).not.toHaveBeenCalled();
    expect(result.current.items).toBe(null);
  });

  it('exposes coProgressLock from response', async () => {
    const lock = { locked: true, aheadBy: 5, waitingForId: 'user_2', buffer: 5 };
    api.mockResolvedValue({ items: [], info: {}, isSequential: true, coProgressLock: lock });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'user_3'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.coProgressLock).toEqual(lock);
  });

  it('exposes coProgressLock: null when not present in response', async () => {
    api.mockResolvedValue({ items: [], info: {}, isSequential: true });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'user_3'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.coProgressLock).toBeNull();
  });

  it('exposes referenceUnitIds from response', async () => {
    api.mockResolvedValue({ items: [], info: {}, isSequential: true, referenceUnitIds: ['30', '40'] });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'user_3'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.referenceUnitIds).toEqual(['30', '40']);
  });

  it('exposes referenceUnitIds: [] when not present in response', async () => {
    api.mockResolvedValue({ items: [], info: {}, isSequential: true });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'user_3'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.referenceUnitIds).toEqual([]);
  });

  it('asks the piano endpoint as guest — the server accepts guest (F5 fixed), no fitness endpoint', async () => {
    api.mockResolvedValue({ items: [], info: {} });
    const { result } = renderHook(() => usePianoCoursePlayable('12345', 'guest'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api).toHaveBeenCalledWith('api/v1/piano/courses/12345/playable?userId=guest');
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining('fitness/show'));
  });
});

it('discards previous learner data synchronously and retains the current result on failed refresh', async () => {
  const held = Promise.withResolvers();
  const known = { items: [{ id: 'current' }] };
  api.mockResolvedValueOnce({ items: [{ id: 'old' }] }).mockReturnValueOnce(held.promise)
    .mockResolvedValueOnce(known).mockRejectedValueOnce(new Error('failed'));
  const view = renderHook(user => usePianoCoursePlayable('sample', user), { initialProps: 'first' });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  view.rerender('other');
  expect(view.result.current.items).toBeNull();
  view.rerender('first');
  await waitFor(() => expect(view.result.current.items).toEqual(known.items));
  held.resolve({ items: [{ id: 'late' }] });
  act(() => view.result.current.reload());
  expect(view.result.current.loading).toBe(true);
  await waitFor(() => expect(view.result.current.error).toBeTruthy());
  expect(view.result.current.items).toEqual(known.items);
});
