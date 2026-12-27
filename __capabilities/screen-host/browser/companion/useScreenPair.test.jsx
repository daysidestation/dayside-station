// @vitest-environment dayside-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...(await original()), DaysideAPI: api.ask }));
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { SCREEN_PAIR_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { WAITING, ALONE, readPair, useScreenPair } from './useScreenPair.js';

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const tell = pair => act(() => { wsService._dispatch({ topic: SCREEN_PAIR_TOPIC('desk'), ...pair }); });
let status;

beforeEach(() => {
  vi.useFakeTimers();
  api.ask.mockReset();
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  vi.spyOn(wsService, 'onStatusChange').mockImplementation(fn => { status = fn; return () => {}; });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('readPair', () => {
  it('only an explicit negative answer is standalone', () => {
    expect(readPair(WAITING, { paired: false })).toBe(ALONE);
    for (const answer of [null, undefined, 'x', { paired: true, lead: false }, { lead: false, other: '' }]) expect(readPair(ALONE, answer)).toBe(WAITING);
  });
  it('keeps the last word while the station does not know who is in charge, and acts alone when there never was one', () => {
    expect(readPair(ALONE, { paired: true, lead: null, other: 'tv' })).toMatchObject({ paired: true, lead: true, other: 'tv' });
    expect(readPair({ paired: true, lead: false, other: 'tv', companion: null }, { lead: null, other: 'tv' }).lead).toBe(false);
  });
  it('keeps the household config through a message, which carries none', () => {
    const was = readPair(ALONE, { paired: true, lead: true, other: 'tv', companion: { default: 'mirror' } });
    expect(readPair(was, { lead: false, other: 'tv' })).toEqual({ paired: true, tv: false, lead: false, other: 'tv', companion: { default: 'mirror' } });
  });
});

describe('useScreenPair', () => {
  it('asks nothing without a device', async () => {
    const { result } = renderHook(() => useScreenPair(null));
    await settle();
    expect(result.current).toBe(ALONE);
    expect(api.ask).not.toHaveBeenCalled();
  });
  it('asks at the start, then goes by what it is told', async () => {
    api.ask.mockResolvedValue({ paired: true, tv: false, lead: true, other: 'tv', companion: { default: 'mirror' } });
    const { result } = renderHook(() => useScreenPair('desk'));
    expect(result.current).toBe(WAITING);
    await settle();
    expect(api.ask).toHaveBeenCalledWith('api/v1/device/desk/pair');
    tell({ lead: false, other: 'tv' });
    expect(result.current).toEqual({ paired: true, tv: false, lead: false, other: 'tv', companion: { default: 'mirror' } });
    tell({ tv: true, lead: false, other: 'tv' });
    tell({ lead: true, other: 'tv' });
    expect(result.current).toMatchObject({ tv: true, lead: true });
  });
  it('an answer that was on its way when a message came gives only the config', async () => {
    let answer;
    api.ask.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const { result } = renderHook(() => useScreenPair('desk'));
    tell({ lead: false, other: 'tv' });
    answer({ paired: true, lead: true, other: 'tv', companion: { default: 'follow' } });
    await settle();
    expect(result.current).toMatchObject({ lead: false, companion: { default: 'follow' } });
  });
  it('waits and retries through startup and missing routes', async () => {
    api.ask.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 404 }).mockResolvedValue({ paired: false });
    const { result } = renderHook(() => useScreenPair('desk'));
    await settle();
    expect(result.current).toBe(WAITING);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current).toBe(WAITING);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current).toBe(ALONE);
  });
  it('asks again when the line comes back', async () => {
    api.ask.mockResolvedValue({ paired: false });
    renderHook(() => useScreenPair('desk'));
    await settle();
    act(() => { status({ connected: true }); status({ connected: false }); status({ connected: true }); });
    expect(api.ask).toHaveBeenCalledTimes(2);
  });
});

it('keeps an explicit standalone answer during a socket outage', async () => {
  api.ask.mockResolvedValue({ paired: false });
  const { result } = renderHook(() => useScreenPair('desk'));
  act(() => status({ connected: false }));
  await settle();
  expect(result.current).toBe(ALONE);
});

it('requires a live MIDI socket before trusting the initial paired answer', async () => {
  api.ask.mockResolvedValue({ paired: true, lead: true, other: 'tv', epoch: 'one', revision: 1, ready: true });
  const { result } = renderHook(() => useScreenPair('desk'));
  act(() => status({ connected: false }));
  await settle();
  expect(result.current.ready).toBe(false);
  act(() => status({ connected: true }));
  await settle();
  expect(result.current.ready).toBe(true);
});
