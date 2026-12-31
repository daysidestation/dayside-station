// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDirectMedia } from './session/useDirectMedia.js';
import { useCallLine } from './useCallLine.js';

const { peer, signaling } = vi.hoisted(() => ({
  peer: { pcRef: { current: null }, onData: vi.fn(), reset: vi.fn() },
  signaling: { send: vi.fn(), rebuild: vi.fn(async () => {}) },
}));
vi.mock('./useWebRTCPeer.js', () => ({ useWebRTCPeer: () => ({ ...peer }) }));
vi.mock('./useCallSignaling.js', () => ({ useCallSignaling: ({ onEvent, session }) => { Object.assign(signaling, { onEvent, session }); return signaling; } }));
vi.mock('../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ info() {}, warn() {} }) }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(peer, { connectionState: 'connected', dataOpen: true });
});
afterEach(() => vi.useRealTimers());

it.each(['phone', 'tv'])('keeps %s reconnecting until media returns or the station ends the call', role => {
  const options = { role, session: { callId: 'test' }, onEnd: vi.fn() };
  const { result, rerender, unmount } = renderHook(() => useCallLine(options));
  const advance = ms => act(() => vi.advanceTimersByTime(ms));
  const state = connectionState => {
    peer.connectionState = connectionState;
    rerender();
  };
  state('disconnected');
  let attempts = 0;
  for (const delay of [2000, 3000, 5000, 15000, 15000]) {
    advance(delay - 1);
    expect(signaling.rebuild).toHaveBeenCalledTimes(attempts);
    advance(1);
    if (role === 'phone') attempts++;
    expect(signaling.rebuild).toHaveBeenCalledTimes(attempts);
    state('connecting');
    state('failed');
    expect(result.current.reconnecting).toBe(true);
  }
  expect(options.onEnd).not.toHaveBeenCalled();
  state('connected');
  advance(20000);
  expect(signaling.rebuild).toHaveBeenCalledTimes(attempts);
  state('disconnected');
  unmount();
  advance(20000);
  expect(signaling.rebuild).toHaveBeenCalledTimes(attempts);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps rebuilding a resumed active line beyond both caller setup deadlines', () => {
  peer.connectionState = 'connecting';
  const session = { callId: 'resumed', wasActive: true };
  const { result, unmount } = renderHook(() => useCallLine({ role: 'phone', session }));
  expect(result.current.reconnecting).toBe(true);
  act(() => vi.advanceTimersByTime(70_000));
  expect(signaling.rebuild).toHaveBeenCalledTimes(7);
  unmount();
});

it('still retries a failed initial negotiation without claiming the line was live', () => {
  peer.connectionState = 'failed';
  const session = { callId: 'starting', wasActive: false };
  const { result, unmount } = renderHook(() => useCallLine({ role: 'phone', session }));
  expect(result.current.reconnecting).toBe(false);
  expect(signaling.rebuild).toHaveBeenCalledOnce();
  unmount();
});

it('cancels retries when the station expires the lease during an outage', () => {
  const session = { callId: 'expired' }, onEnd = vi.fn();
  const { rerender, unmount } = renderHook(() => useCallLine({ role: 'phone', session, onEnd }));
  peer.connectionState = 'disconnected';
  rerender();
  act(() => signaling.onEvent({ type: 'hangup', reason: 'lost' }));
  act(() => vi.advanceTimersByTime(20000));
  expect(onEnd).toHaveBeenCalledExactlyOnceWith('lost');
  expect(signaling.rebuild).not.toHaveBeenCalled();
  unmount();
});

it('removes direct listeners individually and detaches a local camera without stopping it', () => {
  const session = { callId: 'camera' };
  const camera = { kind: 'video', stop: vi.fn() };
  const sender = { track: null, replaceTrack: vi.fn(async track => { sender.track = track; }) };
  peer.pcRef.current = { getTransceivers: () => [{ sender, receiver: { track: { kind: 'video' } } }] };
  const { result, rerender, unmount } = renderHook(({ video }) => useDirectMedia({ session, end: 'caller', video }), { initialProps: { video: null } });
  const first = vi.fn(), second = vi.fn();
  const unsubscribe = result.current.listenDirect(first);
  result.current.listenDirect(second);
  rerender({ video: camera });
  expect(sender.track).toBe(camera);
  unsubscribe();
  peer.onData.mock.lastCall[0]({ note: 1 });
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledExactlyOnceWith({ note: 1 });
  rerender({ video: null });
  expect(sender.track).toBeNull();
  unmount();
  expect(camera.stop).not.toHaveBeenCalled();
  peer.pcRef.current = null;
});

it('closes a live peer once on invalid authorization while the session stays mounted', () => {
  const session = { callId: 'revoked' }, onEnd = vi.fn();
  const { result, rerender, unmount } = renderHook(() => useDirectMedia({ session, end: 'caller', onEnd }));
  expect(result.current.state).toBe('live');
  const receive = signaling.onEvent;
  act(() => {
    receive({ type: 'invalid-credential' });
    receive({ type: 'hangup', reason: 'late' });
  });
  rerender();
  act(() => signaling.onEvent({ type: 'invalid-credential' }));
  expect.soft(onEnd).toHaveBeenCalledExactlyOnceWith('lost');
  expect.soft(result.current.state).toBe('idle');
  expect.soft(signaling.session).toBeNull();
  expect.soft(peer.reset).toHaveBeenCalledOnce();
  expect.soft(vi.getTimerCount()).toBe(0);
  unmount();
});

it('announces actual caller tracks on connection, changes and a renewed screen subscription', () => {
  const session = { callId: 'one' };
  const { rerender } = renderHook(video => useCallLine({ role: 'phone', session, video }), { initialProps: { kind: 'video' } });
  expect(signaling.send).toHaveBeenCalledWith('mute-state', { camera: true, voice: false });
  rerender(null);
  expect(signaling.send).toHaveBeenLastCalledWith('mute-state', { camera: false, voice: false });
  signaling.send.mockClear();
  act(() => signaling.onEvent({ type: 'tv-waiting' }));
  expect(signaling.send).toHaveBeenCalledWith('mute-state', { camera: false, voice: false });
});

it('tells the screen when the caller stops sending a camera even if the receiver stays unmuted', () => {
  const session = { callId: 'one' };
  const { result } = renderHook(() => useCallLine({ role: 'tv', session }));
  act(() => signaling.onEvent({ type: 'mute-state', camera: true, voice: true }));
  expect(result.current.callerMedia).toEqual({ camera: true, voice: true });
  act(() => signaling.onEvent({ type: 'mute-state', camera: false, voice: true }));
  expect(result.current.callerMedia).toEqual({ camera: false, voice: true });
});
