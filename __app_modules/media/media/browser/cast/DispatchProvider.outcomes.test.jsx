// RELY.1a/2a/3a/6a — DispatchProvider is the single outcome system for /media.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const DaysideAPI = vi.fn();
const { subscribeTopic, homelineCallbacks } = vi.hoisted(() => ({ subscribeTopic: vi.fn(), homelineCallbacks: new Map() }));
const emitHomeline = (message) => homelineCallbacks.get(message.topic)?.(message);
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => DaysideAPI(...a) }));
vi.mock("../net/ws.js", () => ({
  subscribeTopic: (...args) => subscribeTopic(...args),
}));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import mediaLog from "../logging/mediaLog.js";
import { DispatchProvider } from "./DispatchProvider.jsx";
import { useDispatch } from "./useDispatch.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { createFleetStore } from "../fleet/fleetStore.js";
import { PeekContext } from "../peek/PeekContext.js";
import { useStartingOn } from "./useStartingOn.js";

const arrival = { contentId: 'plex:55854', title: 'Arrival' };
const disclosure = { contentId: 'plex:697368', title: 'Disclosure Day' };

const controllers = new Map();
const peekValue = { getController: (id) => {
  if (!controllers.has(id)) controllers.set(id, { transport: { stop: vi.fn(() => Promise.resolve({ ok: true })) }, undo: vi.fn() });
  return controllers.get(id);
} };
function harness() {
  const store = createFleetStore();
  const wrapper = ({ children }) => (
    <FleetContext.Provider value={{ store, devices: [] }}>
      <PeekContext.Provider value={peekValue}>
        <DispatchProvider>{children}</DispatchProvider>
      </PeekContext.Provider>
    </FleetContext.Provider>
  );
  return { store, ...renderHook(() => useDispatch(), { wrapper }) };
}

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  homelineCallbacks.clear();
  subscribeTopic.mockImplementation((topic, callback) => {
    homelineCallbacks.set(topic, callback);
    return vi.fn(() => { if (homelineCallbacks.get(topic) === callback) homelineCallbacks.delete(topic); });
  });
});
afterEach(() => vi.useRealTimers());

describe('DispatchProvider outcomes', () => {
  it('subscribes to the split install target topic before sending the dispatch', async () => {
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    const { result } = harness();
    await act(async () => {
      await result.current.dispatchToTarget({ targetIds: ['phone#install_1234'], play: arrival.contentId, mode: 'fork' });
    });
    expect(subscribeTopic).toHaveBeenCalledWith('homeline:phone', expect.any(Function));
    expect(subscribeTopic).toHaveBeenCalledBefore(DaysideAPI);
  });

  it('shares one exact target listener across concurrent dispatches and routes both attempt ids', async () => {
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    const { result } = harness();
    let first; let second;
    await act(async () => { [first] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await act(async () => { [second] = await result.current.dispatchToTarget({ targetIds: ['office'], play: disclosure.contentId, mode: 'fork' }); });

    expect(first).not.toBe(second);
    expect(subscribeTopic).toHaveBeenCalledTimes(1);
    expect(subscribeTopic).toHaveBeenCalledWith('homeline:office', expect.any(Function));
    act(() => emitHomeline({ topic: 'homeline:office', dispatchId: first, step: 'load', status: 'done' }));
    act(() => emitHomeline({ topic: 'homeline:office', dispatchId: second, step: 'load', status: 'done' }));
    expect(mediaLog.dispatchStep).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: first, step: 'load' }));
    expect(mediaLog.dispatchStep).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: second, step: 'load' }));
  });

  it('keeps late responses after timeout until the attempt is removed, then releases the exact topic', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    const { result } = harness();
    let [id] = [];
    await act(async () => { [id] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await settle();
    act(() => emitHomeline({ topic: 'homeline:office', dispatchId: id, step: 'playback', status: 'timeout' }));
    const unsubscribe = subscribeTopic.mock.results[0].value;
    act(() => emitHomeline({ topic: 'homeline:office', dispatchId: id, step: 'playback', status: 'confirmed' }));
    expect(mediaLog.dispatchStep).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: id, status: 'confirmed' }));
    expect(unsubscribe).not.toHaveBeenCalled();

    act(() => result.current.removeDispatch(id));
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(homelineCallbacks.has('homeline:office')).toBe(false);
  });

  it('releases the target listener when the provider unmounts', async () => {
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    const { result, unmount } = harness();
    await act(async () => { await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    const unsubscribe = subscribeTopic.mock.results[0].value;
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('retries the selected failed attempt, not the latest attempt', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, error: 'receiver rejected', failedStep: 'load' });
    const { result } = harness();
    let first; let second;
    await act(async () => {
      [first] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork', title: arrival.title });
      [second] = await result.current.dispatchToTarget({ targetIds: ['browser-screen'], play: disclosure.contentId, mode: 'fork', title: disclosure.title });
    });
    await settle();
    expect(result.current.outcomes.get(first)).toEqual(expect.objectContaining({ attemptId: first, targetId: 'office', phase: 'failed' }));
    expect(result.current.outcomes.get(second)).toEqual(expect.objectContaining({ attemptId: second, targetId: 'browser-screen' }));

    DaysideAPI.mockClear();
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    await act(async () => { await result.current.retry(first); });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    const url = new URL(DaysideAPI.mock.calls[0][0], 'http://dayside.test');
    expect(url.pathname).toBe('/api/v1/device/office/load');
    expect(url.searchParams.get('play')).toBe(arrival.contentId);
    expect(mediaLog.outcomeRetried).toHaveBeenCalledWith(expect.objectContaining({ attemptId: first, targetId: 'office' }));
  });

  it('sends a failed attempt to another chosen screen with the same item, and only there', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, error: 'receiver rejected', failedStep: 'load' });
    const { result } = harness();
    let failed;
    await act(async () => {
      [failed] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork', title: arrival.title });
    });
    await settle();
    DaysideAPI.mockClear();
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    await act(async () => { await result.current.sendElsewhere(failed, 'den-tv'); });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    const url = new URL(DaysideAPI.mock.calls[0][0], 'http://dayside.test');
    expect(url.pathname).toBe('/api/v1/device/den-tv/load');
    expect(url.searchParams.get('play')).toBe(arrival.contentId);
  });

  it('asks the backend never to retry a failed dispatch on its own', async () => {
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    const { result } = harness();
    await act(async () => { await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    const url = new URL(DaysideAPI.mock.calls[0][0], 'http://dayside.test');
    expect(url.searchParams.get('deferredRetry')).toBe('0');
  });

  it('an undeliverable attempt reads Not sent and is never replayed later', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, error: 'Device offline', failedStep: 'prepare' });
    const { result } = harness();
    let id;
    await act(async () => { [id] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await settle();
    expect(result.current.outcomes.get(id).phase).toBe('not-sent');
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    await settle();
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });

  it('clears an unconfirmed start when that screen reports the item playing', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    const { result, store } = harness();
    let id;
    await act(async () => { [id] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork', title: arrival.title }); });
    await settle();
    act(() => emitHomeline({ dispatchId: id, topic: 'homeline:office', step: 'playback', status: 'timeout' }));
    expect(result.current.outcomes.get(id).phase).toBe('unconfirmed');
    act(() => store.receive({ deviceId: 'office', snapshot: { state: 'playing', currentItem: { contentId: arrival.contentId } } }));
    expect(result.current.outcomes.get(id).phase).toBe('confirmed');
    expect(mediaLog.outcomeCleared).toHaveBeenCalledWith(expect.objectContaining({ attemptId: id, targetId: 'office' }));
  });

  it('a homeline step for another screen never updates this attempt', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    const { result } = harness();
    let id;
    await act(async () => { [id] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await settle();
    act(() => emitHomeline({ dispatchId: id, topic: 'homeline:den-tv', step: 'playback', status: 'confirmed' }));
    expect(result.current.outcomes.get(id).phase).toBe('sent');
  });

  it('records a quiet local outcome through the same system', () => {
    const { result } = harness();
    let attemptId;
    act(() => { attemptId = result.current.recordLocal({ kind: 'play', phase: 'confirmed', item: arrival, command: { kind: 'playNow', item: arrival } }); });
    expect(result.current.outcomes.get(attemptId)).toEqual(expect.objectContaining({ targetId: 'local', distance: 'here', phase: 'confirmed' }));
    expect(mediaLog.outcomeRecorded).toHaveBeenCalledWith(expect.objectContaining({ attemptId, targetId: 'local', phase: 'confirmed' }));
  });

  it('O1: Stop on an in-flight far start stops that screen only (queue kept), and is logged', async () => {
    controllers.clear();
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    const { result } = harness();
    let id;
    await act(async () => { [id] = await result.current.dispatchToTarget({ targetIds: ['office-tv', 'den-tv'], play: arrival.contentId, mode: 'fork' }); });
    await act(async () => { await result.current.stopAttempt(id); });
    expect(controllers.get('office-tv').transport.stop).toHaveBeenCalledTimes(1);
    expect(controllers.get('office-tv').transport.stop).toHaveBeenCalledWith({ keepMusic: false });
    expect(controllers.get('den-tv')?.transport.stop.mock.calls.length ?? 0).toBe(0);
    expect(mediaLog.outcomeStopped).toHaveBeenCalledWith(expect.objectContaining({ attemptId: id, targetId: 'office-tv' }));
  });

  it('Stop on a start still waking aborts the dispatch itself, not a screen that is offline', async () => {
    controllers.clear();
    DaysideAPI.mockImplementation((path) => (String(path).includes('/item-action/') ? Promise.resolve({ ok: true, pending: true }) : new Promise(() => {})));
    const { result } = harness();
    let id;
    await act(async () => {
      [id] = await result.current.dispatchToTarget({
        targetIds: ['livingroom-tv'], play: arrival.contentId, mode: 'fork',
        itemAction: { kind: 'playNow', item: arrival, operationId: 'op-1', tappedAt: Date.now() },
      });
    });
    let outcome;
    await act(async () => { outcome = await result.current.stopAttempt(id); });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/device/livingroom-tv/session/item-action/op-1/abort', {}, 'POST');
    expect(outcome).toMatchObject({ ok: true });
    expect(controllers.get('livingroom-tv')?.transport.stop.mock.calls.length ?? 0).toBe(0);
  });

  it('Stop falls back to the screen once the owner has claimed the operation', async () => {
    controllers.clear();
    DaysideAPI.mockImplementation((path) => (String(path).includes('/item-action/') ? Promise.resolve({ ok: true, pending: false }) : new Promise(() => {})));
    const { result } = harness();
    let id;
    await act(async () => {
      [id] = await result.current.dispatchToTarget({
        targetIds: ['livingroom-tv'], play: arrival.contentId, mode: 'fork',
        itemAction: { kind: 'playNow', item: arrival, operationId: 'op-2', tappedAt: Date.now() },
      });
    });
    await act(async () => { await result.current.stopAttempt(id); });
    expect(controllers.get('livingroom-tv').transport.stop).toHaveBeenCalledTimes(1);
  });

  it('review (c): Retry retires the failed record it replays', async () => {
    DaysideAPI.mockResolvedValue({ ok: false, error: 'receiver rejected', failedStep: 'load' });
    const { result } = harness();
    let failed;
    await act(async () => { [failed] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await settle();
    DaysideAPI.mockReturnValue(new Promise(() => {}));
    let retried;
    await act(async () => { [retried] = await result.current.retry(failed); });
    expect(result.current.outcomes.has(failed)).toBe(false);
    expect(result.current.outcomes.get(retried)).toEqual(expect.objectContaining({ targetId: 'office', phase: 'running' }));
    expect(subscribeTopic).toHaveBeenCalledTimes(1);
    const unsubscribe = subscribeTopic.mock.results[0].value;
    expect(unsubscribe).not.toHaveBeenCalled();
    // A second Retry on the retired id does nothing.
    DaysideAPI.mockClear();
    await act(async () => { await result.current.retry(failed); });
    expect(DaysideAPI).not.toHaveBeenCalled();
    act(() => result.current.removeDispatch(retried));
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('review (d): a superseded attempt cannot be replayed afterwards', async () => {
    DaysideAPI.mockResolvedValue({ ok: true });
    const { result } = harness();
    let first;
    await act(async () => { [first] = await result.current.dispatchToTarget({ targetIds: ['office'], play: arrival.contentId, mode: 'fork' }); });
    await settle();
    act(() => emitHomeline({ dispatchId: first, topic: 'homeline:office', step: 'playback', status: 'confirmed' }));
    await act(async () => { await result.current.dispatchToTarget({ targetIds: ['office'], play: disclosure.contentId, mode: 'fork' }); });
    await settle();
    expect(result.current.outcomes.has(first)).toBe(false);
    DaysideAPI.mockClear();
    await act(async () => { await result.current.retry(first); });
    expect(DaysideAPI).not.toHaveBeenCalled();
  });

  it('Task 4: PLAY reads "Starting on <screen>" synchronously, before the start request answers', () => {
    let answer;
    DaysideAPI.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const store = createFleetStore();
    const devices = [{ id: 'office-tv', name: 'Office Screen', type: 'linux-pc' }];
    const wrapper = ({ children }) => (
      <FleetContext.Provider value={{ store, devices }}>
        <PeekContext.Provider value={peekValue}>
          <DispatchProvider>{children}</DispatchProvider>
        </PeekContext.Provider>
      </FleetContext.Provider>
    );
    const { result } = renderHook(() => ({ ...useDispatch(), ...useStartingOn() }), { wrapper });
    let pending;
    act(() => { pending = result.current.dispatchToTarget({ targetIds: ['office-tv'], play: arrival.contentId, mode: 'fork', title: arrival.title }); });
    // The promise has not resolved and the server has not answered.
    expect(answer).toBeTypeOf('function');
    const [record] = [...result.current.outcomes.values()];
    expect(record).toEqual(expect.objectContaining({ targetId: 'office-tv', phase: 'running' }));
    expect(result.current.startingOnFor(arrival.contentId)).toBe('Starting on Office Screen…');
    expect(pending).toBeInstanceOf(Promise);
  });
});
