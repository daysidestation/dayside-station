// @vitest-environment dayside-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...(await original()), DaysideAPI: api.ask }));
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { DEVICE_SCREENS_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { WAITING, ALONE, readScreens, useScreenPair } from './useScreenPair.js';

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const role = (lead, mine) => (lead === null ? null : lead === mine ? 'main' : 'sidecar');
/** What the station says to the page `desk`, beside `tv`. */
const say = ({ lead = true, companion = null, epoch = 'one', revision = 1, ready = true } = {}) => ({
  screens: [{ id: 'a', name: 'TV', page: 'tv', power: 'on', role: role(lead, false) }, { id: 'b', name: 'Desk', page: 'desk', power: 'on', role: role(lead, true) }],
  companion, epoch, revision, ready });
const tell = more => act(() => { wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC('desk'), ...say(more) }); });
let status;

beforeEach(() => {
  vi.useFakeTimers();
  api.ask.mockReset();
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  vi.spyOn(wsService, 'onStatusChange').mockImplementation(fn => { status = fn; return () => {}; });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('readScreens', () => {
  const read = (was, answer) => readScreens(was, answer, 'desk');
  it('only an explicit empty list is standalone', () => {
    expect(read(WAITING, { screens: [], ready: true })).toBe(ALONE);
    const { epoch: _, ...undated } = say();
    for (const answer of [null, undefined, 'x', { ready: true }, undated, { ...say(), screens: [{ page: 'desk' }] }, { ...say(), screens: [{ page: 'a' }, { page: 'b' }] }]) {
      expect(read(ALONE, answer)).toBe(WAITING);
    }
  });
  it('knows the TV by its place in the list', () => {
    expect(readScreens(WAITING, say({ lead: false }), 'tv')).toMatchObject({ tv: true, lead: true, other: 'desk' });
    expect(read(WAITING, say({ lead: false }))).toMatchObject({ tv: false, lead: false, other: 'tv' });
  });
  it('keeps the last word while the station does not know which is the main one, and acts alone when there never was one', () => {
    const unknown = say({ lead: null, ready: false });
    expect(read(ALONE, unknown)).toMatchObject({ paired: true, lead: true, other: 'tv', ready: false });
    expect(read({ paired: true, lead: false }, unknown).lead).toBe(false);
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
    api.ask.mockResolvedValue(say({ companion: { default: 'mirror' } }));
    const { result } = renderHook(() => useScreenPair('desk'));
    expect(result.current).toBe(WAITING);
    await settle();
    expect(api.ask).toHaveBeenCalledWith('api/v1/device/desk/screens');
    expect(result.current).toEqual({ paired: true, tv: false, lead: true, other: 'tv', companion: { default: 'mirror' }, epoch: 'one', revision: 1, ready: true });
    tell({ lead: false, revision: 2, companion: { default: 'follow' } });
    expect(result.current).toMatchObject({ lead: false, companion: { default: 'follow' }, revision: 2 });
  });
  it('ignores an answer that a message overtook', async () => {
    let answer;
    api.ask.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const { result } = renderHook(() => useScreenPair('desk'));
    tell({ lead: false, revision: 2 });
    answer(say({ lead: true }));
    await settle();
    expect(result.current).toMatchObject({ lead: false, revision: 2 });
  });
  it('takes nothing more from a station run that has ended', async () => {
    api.ask.mockResolvedValueOnce(say()).mockResolvedValue(say({ epoch: 'two', lead: false }));
    const { result } = renderHook(() => useScreenPair('desk'));
    await settle();
    tell({ epoch: 'two', lead: false });
    await settle();
    tell({ epoch: 'one', revision: 9 });
    expect(result.current).toMatchObject({ epoch: 'two', lead: false });
  });
  it('waits and retries through startup and missing routes', async () => {
    api.ask.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 404 }).mockResolvedValue({ screens: [], ready: true });
    const { result } = renderHook(() => useScreenPair('desk'));
    await settle();
    expect(result.current).toBe(WAITING);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current).toBe(WAITING);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current).toBe(ALONE);
  });
  it('asks again when the line comes back', async () => {
    api.ask.mockResolvedValue({ screens: [], ready: true });
    renderHook(() => useScreenPair('desk'));
    await settle();
    act(() => { status({ connected: true }); status({ connected: false }); status({ connected: true }); });
    expect(api.ask).toHaveBeenCalledTimes(2);
  });
});

it('keeps an explicit standalone answer during a socket outage', async () => {
  api.ask.mockResolvedValue({ screens: [], ready: true });
  const { result } = renderHook(() => useScreenPair('desk'));
  act(() => status({ connected: false }));
  await settle();
  expect(result.current).toBe(ALONE);
});

it('requires a live MIDI socket before trusting the initial paired answer', async () => {
  api.ask.mockResolvedValue(say());
  const { result } = renderHook(() => useScreenPair('desk'));
  act(() => status({ connected: false }));
  await settle();
  expect(result.current.ready).toBe(false);
  act(() => status({ connected: true }));
  await settle();
  expect(result.current.ready).toBe(true);
});
