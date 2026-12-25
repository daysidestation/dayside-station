import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useSnapshotFetch from './useSnapshotFetch.js';
import useHlsStream from './useHlsStream.js';

const hls = vi.hoisted(() => ({ supported: false, loadSource: vi.fn(), destroy: vi.fn() }));
vi.mock('hls.js', () => ({ default: class {
  static isSupported = () => hls.supported;
  static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
  loadSource = hls.loadSource;
  destroy = hls.destroy;
  attachMedia() {}
  on() {}
} }));
afterEach(() => vi.unstubAllGlobals());

it('aborts a superseded snapshot and releases only its own blob URL', async () => {
  let finishFirst;
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const makeUrl = vi.fn(() => 'blob:second');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = makeUrl;
    static revokeObjectURL = revoke;
  });
  const { result, rerender, unmount } = renderHook(({ id }) => useSnapshotFetch(id), { initialProps: { id: 'first' } });
  rerender({ id: 'second/door' });
  await waitFor(() => expect(result.current.src).toBe('blob:second'));
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(fetch.mock.calls[1][0]).toContain('/second%2Fdoor/snap?');
  await act(async () => finishFirst(Response.json({})));
  expect(makeUrl).toHaveBeenCalledTimes(1);
  unmount();
  expect(revoke.mock.calls).toEqual([['blob:second']]);
});

it('takes another still when the camera sees something new, and keeps the last one until then', async () => {
  const answers = [];
  const fetch = vi.fn(() => new Promise(resolve => { answers.push(resolve); }));
  vi.stubGlobal('fetch', fetch);
  let made = 0;
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => `blob:${made += 1}`;
    static revokeObjectURL = revoke;
  });
  const { result, rerender, unmount } = renderHook(({ sees }) => useSnapshotFetch('door', undefined, sees), { initialProps: { sees: '' } });
  // Somebody comes while the camera is still busy with the first picture: it is not asked twice at once.
  rerender({ sees: 'person' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
  await act(async () => answers[0](Response.json({})));
  expect(result.current.src).toBe('blob:1');
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => answers[1](Response.json({})));
  expect(result.current).toMatchObject({ src: 'blob:2', loading: false });
  expect(revoke.mock.calls).toEqual([['blob:1']]);
  // A picture that cannot be had leaves the last one up, and is not asked for again and again.
  rerender({ sees: '' });
  await act(async () => answers[2](new Response('', { status: 502 })));
  expect(result.current).toMatchObject({ src: 'blob:2', error: false });
  // Live video has taken over.
  rerender({ sees: null });
  expect(fetch).toHaveBeenCalledTimes(3);
  unmount();
  expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']]);
});

it('releases native camera media without stopping the shared encoder', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', fetch);
  function mount() {
    const video = document.createElement('video');
    video.canPlayType = () => 'probably';
    video.load = vi.fn();
    video.play = vi.fn().mockResolvedValue();
    const ref = { current: video };
    return { ...renderHook(() => useHlsStream('front/door', ref)), video };
  }
  const card = mount();
  const viewport = mount();
  viewport.unmount();
  await Promise.resolve();
  expect(fetch).not.toHaveBeenCalled();
  card.unmount();
  await Promise.resolve();
  expect(fetch).not.toHaveBeenCalled();
  expect(card.video.hasAttribute('src')).toBe(false);
  expect(card.video.load).toHaveBeenCalledOnce();
});

it('delegates the playlist to hls.js and destroys only its local player on unmount', async () => {
  hls.supported = true;
  try {
    const fetch = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal('fetch', fetch);
    const ref = { current: document.createElement('video') };
    const { unmount } = renderHook(() => useHlsStream('garage', ref));
    expect(hls.loadSource).toHaveBeenCalledWith('/api/v1/camera/garage/live/stream.m3u8');
    expect(fetch).not.toHaveBeenCalled();
    unmount();
    await Promise.resolve();
    expect(hls.destroy).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    hls.supported = false;
  }
});
