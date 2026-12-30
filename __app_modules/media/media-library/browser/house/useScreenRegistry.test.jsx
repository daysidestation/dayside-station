import React from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, renderHook, screen, waitFor, act } from '@testing-library/react';
import { useScreenRegistry, mergeRegistryNames, registryLagsLiveNames } from "./useScreenRegistry.js";
import { HouseApiError } from "./houseApi.js";
import { notifySessionChange } from "@/lib/auth.js";
import * as identity from "@/lib/deviceIdentity.js";

let captured;
function Probe({ api, pollMs = 0 }) {
  captured = useScreenRegistry({ api, pollMs });
  return <div data-testid="probe">{captured.screens.map((s) => s.name).join(',')}|{captured.available ? 'y' : 'n'}</div>;
}

describe('useScreenRegistry', () => {
  it('loads the household screen list and indexes it by id and by merged alias', async () => {
    const api = { listScreens: vi.fn(async () => ({
      screens: [{ id: 'fleet:livingroom-tv', name: 'Den TV', aliases: ['browser:old'] }],
      notSeenLately: [{ id: 'browser:gone', name: 'Old phone' }], retired: [],
    })) };
    render(<Probe api={api} />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Den TV|y'));
    expect(captured.byId.get('fleet:livingroom-tv').name).toBe('Den TV');
    expect(captured.byId.get('browser:old').name).toBe('Den TV');
    expect(captured.byId.get('browser:gone').name).toBe('Old phone');
    await act(async () => { await captured.refresh(); });
    expect(api.listScreens).toHaveBeenCalledTimes(2);
  });

  it('dates what the house last heard from when the answer came, on this page\'s clock', async () => {
    const api = { listScreens: vi.fn(async () => ({ screens: [{ id: 'fleet:den', name: 'Den', lastSeen: '2020-01-01T00:00:00Z', heardAgoMs: 60_000 }] })) };
    render(<Probe api={api} />);
    await waitFor(() => expect(captured.known).toBe(true));
    expect(Math.abs(Date.now() - 60_000 - captured.byId.get('fleet:den').heardAt)).toBeLessThan(5_000);
  });

  it('keeps the newest screen list when an older request settles after StrictMode remount', async () => {
    const pending = [];
    const api = { listScreens: vi.fn(() => new Promise(resolve => pending.push(resolve))) };
    render(<React.StrictMode><Probe api={api} /></React.StrictMode>);
    expect(pending).toHaveLength(2);
    expect(api.listScreens.mock.calls.map(([{ signal }]) => signal.aborted)).toEqual([true, false]);
    await act(async () => pending[1]({ screens: [{ id: 'den', name: 'Current name' }] }));
    await act(async () => pending[0]({ screens: [{ id: 'den', name: 'Old name' }] }));
    expect(screen.getByTestId('probe')).toHaveTextContent('Current name|y');
  });

  it('lets a slow registry read finish across ticks and still replaces it on explicit refresh', async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const pending = [];
    const api = { listScreens: vi.fn(() => new Promise(resolve => pending.push(resolve))) };
    const result = name => ({ screens: [{ id: 'den', name }] });
    try {
      render(<Probe api={api} pollMs={100} />);
      expect(pending).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(250));
      expect(pending).toHaveLength(1);

      visibility.mockReturnValue('visible');
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      expect(pending).toHaveLength(2);
      await act(async () => vi.advanceTimersByTime(250));
      expect(pending).toHaveLength(2);
      await act(async () => pending[1](result('Current name')));
      expect(screen.getByTestId('probe')).toHaveTextContent('Current name|y');

      await act(async () => vi.advanceTimersByTime(100));
      expect(pending).toHaveLength(3);
      let refreshed;
      act(() => { refreshed = captured.refresh(); });
      expect(pending).toHaveLength(4);
      await act(async () => pending[2](result('Superseded name')));
      await act(async () => vi.advanceTimersByTime(100));
      expect(pending).toHaveLength(4);
      await act(async () => { pending[3](result('Renamed screen')); await refreshed; });
      await act(async () => pending[0](result('Original name')));
      expect(screen.getByTestId('probe')).toHaveTextContent('Renamed screen|y');
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it('retires a retained registry refresh when its API changes', async () => {
    const previous = { listScreens: vi.fn(async () => ({ screens: [{ id: 'den', name: 'Former name' }] })) };
    const current = { listScreens: vi.fn(async () => ({ screens: [{ id: 'den', name: 'Current name' }] })) };
    const { rerender } = render(<Probe api={previous} />);
    const formerRefresh = captured.refresh;
    rerender(<Probe api={current} />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Current name|y'));
    await act(async () => formerRefresh());
    expect(previous.listScreens).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('probe')).toHaveTextContent('Current name|y');
  });

  it('keeps the confirmed room links when the post-write registry read fails', async () => {
    const response = Promise.withResolvers();
    const revalidation = Promise.withResolvers();
    const roomAdjacency = { Den: ['Kitchen'], Kitchen: ['Den'] };
    const api = {
      listScreens: vi.fn().mockResolvedValueOnce({ screens: [{ id: 'den', name: 'Den' }] })
        .mockImplementationOnce(() => revalidation.promise),
      setRoomNeighbours: vi.fn(() => response.promise),
    };
    render(<Probe api={api} />);
    await waitFor(() => expect(captured.loaded).toBe(true));

    let write;
    act(() => { write = captured.setRoomNeighbours('Den', ['Kitchen']); });
    expect(captured.roomSavePending).toBe(true);
    await expect(captured.setRoomNeighbours('Kitchen', ['Porch'])).rejects.toThrow('Another room save is in progress');
    expect(api.setRoomNeighbours).toHaveBeenCalledExactlyOnceWith('Den', ['Kitchen']);

    await act(async () => { response.resolve({ roomAdjacency }); });
    expect(captured.roomSavePending).toBe(false);
    await expect(write).resolves.toEqual({ roomAdjacency });
    expect(captured.roomAdjacency).toEqual(roomAdjacency);
    await act(async () => { revalidation.reject(new HouseApiError('Temporary error', { status: 500 })); });
    expect(captured.error?.message).toBe('Temporary error');
    expect(captured.roomAdjacency).toEqual(roomAdjacency);
    expect(captured.byId.get('den')?.name).toBe('Den');
  });

  it('keeps a replacement registry and pending room save when an old write settles', async () => {
    const formerResponse = Promise.withResolvers();
    const currentResponse = Promise.withResolvers();
    const former = {
      listScreens: vi.fn(async () => ({ screens: [] })),
      setRoomNeighbours: vi.fn(() => formerResponse.promise),
    };
    const current = {
      listScreens: vi.fn(async () => ({ screens: [] })),
      setRoomNeighbours: vi.fn(() => currentResponse.promise),
    };
    const { rerender } = render(<Probe api={former} />);
    let oldWrite;
    act(() => { oldWrite = captured.setRoomNeighbours('Den', ['Kitchen']); });
    rerender(<Probe api={current} />);
    let currentWrite;
    act(() => { currentWrite = captured.setRoomNeighbours('Kitchen', ['Porch']); });

    await act(async () => { formerResponse.resolve({ roomAdjacency: { Den: ['Kitchen'] } }); await oldWrite; });
    expect(former.listScreens).toHaveBeenCalledTimes(1);
    expect(captured.roomSavePending).toBe(true);
    expect(captured.roomAdjacency).toEqual({});
    await act(async () => { currentResponse.resolve({ roomAdjacency: {} }); await currentWrite; });
    expect(captured.roomSavePending).toBe(false);
  });

  it('reports an unwired registry (501) as unavailable rather than broken', async () => {
    const api = { listScreens: vi.fn(async () => { throw new HouseApiError('no', { status: 501 }); }) };
    render(<Probe api={api} />);
    await waitFor(() => expect(captured.loaded).toBe(true));
    expect(captured.available).toBe(false);
    expect(captured.error).toBe(null);
  });

  it('retains the last list after a transient error and clears it when the registry is unavailable', async () => {
    const saved = { id: 'fleet:den', name: 'Den TV', room: 'Den', aliases: ['browser:old'] };
    const api = { listScreens: vi.fn()
      .mockResolvedValueOnce({ screens: [saved], roomAdjacency: { Den: ['Kitchen'] } })
      .mockRejectedValueOnce(new HouseApiError('Temporary error', { status: 500 }))
      .mockRejectedValueOnce(new HouseApiError('Unavailable', { status: 501 }))
      .mockResolvedValueOnce({ screens: [saved] }) };
    render(<Probe api={api} />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('Den TV|y'));
    await act(async () => captured.refresh());
    expect(captured.byId.get('browser:old')).toBe(saved);
    expect(captured.roomAdjacency).toEqual({ Den: ['Kitchen'] });
    await act(async () => captured.refresh());
    expect(captured.available).toBe(false);
    expect(captured.screens).toEqual([]);
    expect(captured.byId.size).toBe(0);
    expect(captured.roomAdjacency).toEqual({});
    await act(async () => captured.refresh());
    expect(captured.available).toBe(true);
    expect(captured.byId.get('fleet:den')).toBe(saved);
  });
});

describe('mergeRegistryNames', () => {
  it('names configured and browser screens by the registry, with room and was-name', () => {
    const byId = new Map([
      ['fleet:livingroom-tv', { id: 'fleet:livingroom-tv', name: 'Den TV', room: 'Den', wasName: 'Living Room TV' }],
      ['browser:a', { id: 'browser:a', name: 'Kitchen tablet', room: null, wasName: null }],
    ]);
    const merged = mergeRegistryNames([
      { id: 'livingroom-tv', name: 'Living Room TV', location: 'Living Room' },
      { id: 'browser:a', name: 'Browser aaaa', type: 'browser' },
      { id: 'office-tv', name: 'Office' },
    ], byId);
    expect(merged[0]).toMatchObject({ name: 'Den TV', location: 'Den', wasName: 'Living Room TV', screenId: 'fleet:livingroom-tv' });
    expect(merged[1]).toMatchObject({ name: 'Kitchen tablet', wasName: null, screenId: 'browser:a' });
    expect(merged[2]).toMatchObject({ name: 'Office', screenId: 'fleet:office-tv' });
  });

  it('trusts a browser\'s live name over an older copy of the list, and says the copy is stale', () => {
    const byId = new Map([['browser:a', { id: 'browser:a', name: 'Hall phone', wasName: null }]]);
    const merged = mergeRegistryNames([{ id: 'browser:a', name: 'Den phone', liveName: 'Den phone', type: 'browser' }], byId);
    expect(merged[0].name).toBe('Den phone');
    expect(registryLagsLiveNames(merged, byId)).toBe(true);
    expect(registryLagsLiveNames([{ id: 'browser:a', screenId: 'browser:a', liveName: 'Hall phone' }], byId)).toBe(false);
  });
});

it('says when it is reading a list it does not have, and only then', async () => {
  let fail; const answers = [];
  const api = { listScreens: vi.fn(() => new Promise((resolve, reject) => { answers.push(resolve); fail = reject; })) };
  const { result } = renderHook(() => useScreenRegistry({ api, pollMs: 0 }));
  expect(result.current.reading).toBe(true);
  await act(async () => { fail(new Error('down')); });
  expect(result.current).toMatchObject({ reading: false, known: false });
  act(() => { result.current.refresh(); });
  expect(result.current.reading).toBe(true);
  await act(async () => { answers[1]({ screens: [] }); });
  expect(result.current).toMatchObject({ reading: false, known: true });
  act(() => { result.current.refresh(); });
  expect(result.current.reading).toBe(false);
});

it('a refused list is not asked for again by the clock; a sign-in asks again', async () => {
  vi.useFakeTimers();
  try {
    const api = { listScreens: vi.fn(async () => { throw new HouseApiError('refused', { status: 401 }); }) };
    render(<Probe api={api} pollMs={1000} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.listScreens).toHaveBeenCalledTimes(1);
    api.listScreens.mockResolvedValue({ screens: [{ id: 'fleet:den', name: 'Den' }] });
    await act(async () => { notifySessionChange(); });
    expect(captured.screens).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.listScreens).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

describe('one passing refusal', () => {
  const refused = async () => { throw new HouseApiError('refused', { status: 403 }); };
  const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('ends no polling for good: somebody coming back asks, and the clock runs again', async () => {
    const api = { listScreens: vi.fn(async () => ({ screens: [{ id: 'fleet:den', name: 'Den' }] })).mockImplementationOnce(refused) };
    render(<Probe api={api} pollMs={1000} />);
    await tick();
    await tick(5000);
    expect(api.listScreens).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(captured.screens).toHaveLength(1);
    await tick(1000);
    expect(api.listScreens).toHaveBeenCalledTimes(3);
  });

  it('is asked past by the clock on a household screen, where nobody signs in', async () => {
    vi.spyOn(identity, 'getDeviceId').mockReturnValue('fleet:den');
    const api = { listScreens: vi.fn(async () => ({ screens: [{ id: 'fleet:den', name: 'Den' }] })).mockImplementationOnce(refused) };
    render(<Probe api={api} pollMs={1000} />);
    await tick();
    expect(captured.error.status).toBe(403);
    await tick(1000);
    expect(api.listScreens).toHaveBeenCalledTimes(2);
    expect(captured.screens).toHaveLength(1);
  });
});
