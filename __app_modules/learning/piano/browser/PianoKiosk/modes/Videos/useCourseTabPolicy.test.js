// @vitest-environment dayside-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useCourseTabPolicy } from './useCourseTabPolicy.js';

const read = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: read }));

const speed = { plex: '91', allow_speed: true };
const engagement = { plex: '92', engagement_gate: false };
const owner = { items: [{ id: 'plex:88' }] };
function mount(...collections) {
  const videos = { collections };
  return renderHook(() => useCourseTabPolicy(videos, '88', { allowSpeed: true })).result;
}

it('settles absent speed membership before an unrelated lookup fails', async () => {
  const late = Promise.withResolvers();
  read.mockResolvedValueOnce({ items: [] }).mockReturnValueOnce(late.promise);
  const result = mount(speed, engagement);
  await waitFor(() => expect(result.current.speedLookup.loading).toBe(false));
  await act(async () => late.reject(new Error('offline')));
  expect(result.current.speedLookup.failed).toBe(false);
  expect(result.current.allowSpeed).toBe(false);
});

it('never waits for speed on an explicitly excluded course', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  const result = mount({ ...speed, exclude_shows: ['plex:88'] }, engagement);
  await act(async () => {});
  expect(result.current.speedLookup).toBeNull();
});

it('respects first-owner precedence and retries the unresolved earlier tab', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(owner);
  const result = mount(engagement, { shows: ['88'], allow_speed: true });
  await waitFor(() => expect(result.current.speedLookup.failed).toBe(true));
  expect(result.current.allowSpeed).toBe(false);
  await act(async () => result.current.speedLookup.retry());
  expect(result.current.speedLookup).toMatchObject({ failed: false, loading: false });
  expect(result.current.allowSpeed).toBe(false);
  expect(result.current.engagementGate).toBe(false);
});

it('ignores a failed later collection after the first matching tab settles speed', async () => {
  read.mockResolvedValueOnce(owner).mockRejectedValueOnce(new Error('offline'));
  const result = mount(speed, engagement);
  await waitFor(() => expect(result.current.allowSpeed).toBe(true));
  expect(result.current.speedLookup).toMatchObject({ loading: false, failed: false });
});

const first = { plex: '91', engagement_gate: false };
const shared = { plex: ['91', '92'], allow_speed: true };

it('settles denied when the only unresolved speed collection belongs to an earlier denial', async () => {
  const late = Promise.withResolvers();
  read.mockReturnValueOnce(late.promise).mockResolvedValueOnce({ items: [] });
  const result = mount(first, shared);
  await act(async () => {});
  expect(result.current.speedLookup).toMatchObject({ loading: false, failed: false });
  await act(async () => late.reject(new Error('offline')));
  expect(result.current.speedLookup).toMatchObject({ loading: false, failed: false });
  expect(result.current.allowSpeed).toBe(false);
});

it('skips a fully shadowed speed tab even if the shared read fails', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  const result = mount(first, speed);
  await act(async () => {});
  expect(result.current.speedLookup).toBeNull();
  expect(result.current.allowSpeed).toBe(false);
});

it('lets an excluded earlier tab yield the shared membership to the speed tab', async () => {
  read.mockResolvedValueOnce(owner);
  const result = mount({ ...first, exclude_shows: ['88'] }, speed);
  await act(async () => {});
  expect(result.current.allowSpeed).toBe(true);
});

it('retries the earlier denial when the independent speed collection matches', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(owner)
    .mockResolvedValueOnce({ items: [] });
  const result = mount(first, shared);
  await act(async () => {});
  expect(result.current.speedLookup.failed).toBe(true);
  expect(result.current.allowSpeed).toBe(false);
  await act(async () => result.current.speedLookup.retry());
  expect(result.current.allowSpeed).toBe(true);
});

it('keeps an earlier positive override relevant when its shared denial cannot win', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(owner);
  const result = mount(speed, first);
  await act(async () => {});
  expect(result.current.speedLookup.failed).toBe(true);
  await act(async () => result.current.speedLookup.retry());
  expect(result.current.allowSpeed).toBe(true);
});
