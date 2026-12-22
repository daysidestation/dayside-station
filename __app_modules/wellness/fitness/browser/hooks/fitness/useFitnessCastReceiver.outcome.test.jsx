/**
 * The fitness screen's load, Home and Back are answered by what happened (remote-control protocol step 7), not by the
 * command having arrived: a load is ok once the app took it (or after the outcome wait, "accepted"), refused with a
 * typed code when it did not; Home and Back that nothing handled are refused INPUT_NOT_HANDLED.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { __resetPlayerQueueOpRegistryForTests } from '../../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { useFitnessCastReceiver } from './useFitnessCastReceiver.js';

const DEVICE = 'fit-tv';
const onWire = (command) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: DEVICE, ...command }), topic: SCREEN_COMMAND_TOPIC(DEVICE) });
const load = (commandId) => onWire({ command: 'queue', commandId, params: { op: 'play-now', contentId: 'plex:774715' } });
const input = (commandId, action) => onWire({ command: 'input', commandId, params: { action } });

describe('fitness screen: load, Home and Back are answered by their outcome', () => {
  let send;
  const acks = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');
  const answerOf = (id) => acks().find((a) => a.commandId === id);
  const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    __resetPlayerQueueOpRegistryForTests?.();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('a load is not acked until the app has run it, then ok', () => {
    let answeredWhileRunning;
    const onPlay = vi.fn(() => { answeredWhileRunning = answerOf('l-1'); return { ok: true }; });
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay }));
    wsService._dispatch(load('l-1'));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(answeredWhileRunning).toBeUndefined();
    expect(answerOf('l-1')).toMatchObject({ ok: true });
    unmount();
  });

  it('a load the app refuses is answered with its typed code', async () => {
    const onPlay = vi.fn(async () => ({ ok: false, code: 'LOAD_NOT_STARTED', error: 'The video did not start' }));
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay }));
    wsService._dispatch(load('l-2'));
    expect(answerOf('l-2')).toBeUndefined();
    await settle();
    expect(acks().filter((a) => a.commandId === 'l-2')).toEqual([expect.objectContaining({ ok: false, code: 'LOAD_NOT_STARTED', error: 'The video did not start' })]);
    unmount();
  });

  it('a load whose handler throws is refused LOAD_FAILED', () => {
    const onPlay = vi.fn(() => { throw new Error('no queue'); });
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay }));
    wsService._dispatch(load('l-3'));
    expect(answerOf('l-3')).toMatchObject({ ok: false, code: 'LOAD_FAILED' });
    unmount();
  });

  it('a load with no app to take it is refused LOAD_UNAVAILABLE', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE }));
    wsService._dispatch(load('l-4'));
    expect(answerOf('l-4')).toMatchObject({ ok: false, code: 'LOAD_UNAVAILABLE' });
    unmount();
  });

  it('a load still being started after the outcome wait is accepted: ok, once, and a late failure is dropped', async () => {
    vi.useFakeTimers();
    const onPlay = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: 'LATE' }), 10_000)));
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay }));
    wsService._dispatch(load('l-5'));
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
    expect(answerOf('l-5')).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(acks().filter((a) => a.commandId === 'l-5')).toEqual([expect.objectContaining({ ok: true })]);
    unmount();
  });

  it('Home and Back with nothing to handle them are refused INPUT_NOT_HANDLED', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch(input('h-1', 'home'));
    wsService._dispatch(input('h-2', 'escape'));
    expect(answerOf('h-1')).toMatchObject({ ok: false, code: 'INPUT_NOT_HANDLED' });
    expect(answerOf('h-2')).toMatchObject({ ok: false, code: 'INPUT_NOT_HANDLED' });
    unmount();
  });

  it('Home is acked after it has run; one that refuses says so; one that throws is COMMAND_FAILED', () => {
    let answeredWhileRunning = 'unset';
    const onHome = vi.fn()
      .mockImplementationOnce(() => { answeredWhileRunning = answerOf('h-3'); })
      .mockImplementationOnce(() => ({ ok: false, code: 'INPUT_NOT_HANDLED', error: 'Nothing to go home from' }))
      .mockImplementationOnce(() => { throw new Error('boom'); });
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn(), onHome }));
    wsService._dispatch(input('h-3', 'home'));
    wsService._dispatch(input('h-4', 'home'));
    wsService._dispatch(input('h-5', 'home'));
    expect(answeredWhileRunning).toBeUndefined();
    expect(answerOf('h-3')).toMatchObject({ ok: true });
    expect(answerOf('h-4')).toMatchObject({ ok: false, code: 'INPUT_NOT_HANDLED', error: 'Nothing to go home from' });
    expect(answerOf('h-5')).toMatchObject({ ok: false, code: 'COMMAND_FAILED' });
    unmount();
  });
});
