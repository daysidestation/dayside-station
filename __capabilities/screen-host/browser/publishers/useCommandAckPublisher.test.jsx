import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({
  wsService: {
    send: vi.fn(),
  },
}));

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { useCommandAckPublisher } from './useCommandAckPublisher.js';
import { SCREEN_COMMAND_CAPABILITIES } from '../commands/screenCapabilities.js';
import { parseAutoplayParams, autoplayToAction, AUTOPLAY_ACTIONS } from '../../../../frontend/src/lib/parseAutoplayParams.js';

/** Minimal ActionBus stub with `.subscribe(event, handler)` + `.emit(event, payload)`. */
function makeBus() {
  const handlers = new Map();
  return {
    subscribe(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(handler);
      return () => handlers.get(event)?.delete(handler);
    },
    emit(event, payload) {
      const set = handlers.get(event);
      if (!set) return;
      for (const h of set) h(payload);
    },
    size(event) {
      return handlers.get(event)?.size ?? 0;
    },
  };
}

describe('useCommandAckPublisher', () => {
  let bus;

  beforeEach(() => {
    vi.useFakeTimers();
    wsService.send.mockClear();
    bus = makeBus();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Helper: filter wsService.send calls down to device-ack envelopes
  // (the beacon publisher also calls wsService.send on a separate topic).
  const ackCalls = () =>
    wsService.send.mock.calls.filter(([m]) => m?.topic === 'device-ack');

  it('acknowledges a guarded cold Showtime queue through the parsed play-now action', () => {
    renderHook(() => useCommandAckPublisher({deviceId:'tv-1',actionBus:bus}));
    const action = autoplayToAction(parseAutoplayParams('?queue=query%3Aambient-general&op=play-now&dispatchId=cold-show', AUTOPLAY_ACTIONS));
    expect(action).toEqual({event:'media:queue-op',payload:{op:'play-now',contentId:'query:ambient-general',commandId:'cold-show'}});
    act(() => bus.emit(action.event, action.payload));
    expect(ackCalls()).toHaveLength(0);
    act(() => bus.emit('media:queue-op-applied', action.payload));
    expect(ackCalls()[0][0]).toMatchObject({deviceId:'tv-1',commandId:'cold-show',ok:true});
  });

  it('acknowledges display after the widget applies it', () => {
    renderHook(() => useCommandAckPublisher({deviceId:'tv-1',actionBus:bus}));
    act(() => bus.emit('display:content',{id:'art:quiet',commandId:'scene-1'}));
    expect(ackCalls()).toHaveLength(0);
    act(() => bus.emit('display:applied',{commandId:'scene-1'}));
    expect(ackCalls()[0][0]).toMatchObject({commandId:'scene-1',ok:true});
  });

  it('sends an ok=true ack when the playback owner reports a transport command applied', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));

    expect(ackCalls().length).toBe(1);
    const ack = ackCalls()[0][0];
    expect(ack.topic).toBe('device-ack');
    expect(ack.deviceId).toBe('tv-1');
    expect(ack.commandId).toBe('c1');
    expect(ack.ok).toBe(true);
    expect(typeof ack.appliedAt).toBe('string');
  });

  it('dedupes a repeated commandId within the 60s window', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));
    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));
    act(() => bus.emit('media:playback-applied', { command: 'seek-abs', commandId: 'c1', ok: true }));

    expect(ackCalls().length).toBe(1);
  });

  it('re-acks the same commandId after >60s (TTL expiry)', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));
    expect(ackCalls().length).toBe(1);

    act(() => { vi.advanceTimersByTime(61_000); });

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));
    expect(ackCalls().length).toBe(2);
  });

  it('does not claim a queue op succeeded on receipt, then acks its applied result', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c1', ok: true }));
    act(() => bus.emit('media:queue-op', { op: 'add', contentId: 'plex:1', commandId: 'c2' }));

    expect(ackCalls()).toHaveLength(1);
    expect(ackCalls()[0][0].commandId).toBe('c1');

    act(() => bus.emit('media:queue-op-applied', {
      op: 'add', contentId: 'plex:1', commandId: 'c2',
      ownerInstanceId: 'owner-1', queueRevision: 4,
    }));

    expect(ackCalls().length).toBe(2);
    const ids = ackCalls().map(([ack]) => ack.commandId).sort();
    expect(ids).toEqual(['c1', 'c2']);
  });

  it('acks clear/remove by their applied result, never on receipt', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:queue-op', { op: 'clear', commandId: 'clr' }));
    act(() => bus.emit('media:queue-op', { op: 'remove', queueItemId: 'q1', commandId: 'rm' }));
    expect(ackCalls()).toHaveLength(0);
    act(() => bus.emit('media:queue-op-applied', { op: 'clear', commandId: 'clr', ok: true }));
    act(() => bus.emit('media:queue-op-applied', { op: 'remove', commandId: 'rm', ok: true }));
    expect(ackCalls().map(([m]) => [m.commandId, m.ok])).toEqual([['clr', true], ['rm', true]]);
  });

  // Each op with the code ScreenActionHandler actually fails it with.
  it.each([
    ['clear', 'QUEUE_OWNER_UNAVAILABLE'],
    ['remove', 'QUEUE_OWNER_UNAVAILABLE'],
    ['jump', 'QUEUE_OP_UNSUPPORTED'],
    ['add-up-next', 'QUEUE_OP_UNSUPPORTED'],
  ])('a dropped %s is acked as not applied, with its code (%s)', (op, code) => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:queue-op', { op, commandId: `${op}-x` }));
    act(() => bus.emit('command-handler-error', { commandId: `${op}-x`, code, error: 'not applied' }));
    expect(ackCalls()).toHaveLength(1);
    expect(ackCalls()[0][0]).toMatchObject({ commandId: `${op}-x`, ok: false, code });
  });

  it('acks play-now / play-next by the Player\'s outcome, never on receipt', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:queue-op', { op: 'play-now', contentId: 'plex:1', commandId: 'pn' }));
    act(() => bus.emit('media:queue-op', { op: 'play-next', contentId: 'plex:2', commandId: 'px' }));
    expect(ackCalls()).toHaveLength(0);
    act(() => bus.emit('media:queue-op-applied', { op: 'play-now', contentId: 'plex:1', commandId: 'pn' }));
    act(() => bus.emit('command-handler-error', { commandId: 'px', code: 'CONTENT_RESOLVE_FAILED', error: 'Content could not be resolved' }));
    expect(ackCalls().map(([m]) => [m.commandId, m.ok, m.code])).toEqual([['pn', true, undefined], ['px', false, 'CONTENT_RESOLVE_FAILED']]);
  });

  it('acks every config setting by its outcome, never on receipt', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    for (const [commandId, setting, value] of [['k1', 'shuffle', true], ['k2', 'shader', 'dark'], ['k3', 'volume', 5], ['k4', 'playbackRate', 1.5], ['k5', 'bogus', 1]]) {
      act(() => bus.emit('media:config-set', { setting, value, commandId }));
    }
    expect(ackCalls()).toEqual([]);
    act(() => bus.emit('media:session-control-applied', { commandId: 'k1' }));
    act(() => bus.emit('command-handler-error', { commandId: 'k2', code: 'INVALID_VALUE', error: 'x' }));
    act(() => bus.emit('command-handler-error', { commandId: 'k3', code: 'QUEUE_OWNER_UNAVAILABLE', error: 'x' }));
    act(() => bus.emit('media:session-control-applied', { commandId: 'k4' }));
    act(() => bus.emit('command-handler-error', { commandId: 'k5', code: 'UNSUPPORTED', error: 'x' }));
    expect(ackCalls().map(([m]) => [m.commandId, m.ok])).toEqual([['k1', true], ['k2', false], ['k3', false], ['k4', true], ['k5', false]]);
  });

  describe('step 7: the handler\'s result is the ack', () => {
    it.each([
      ['media:playback', { command: 'pause' }],
      ['media:seek-abs', { value: 30 }],
      ['media:seek-rel', { value: 10 }],
      ['media:go-live', {}],
      ['escape', {}],
      ['display:sleep', {}],
      ['display:wake', {}],
    ])('%s is not answered on arrival', (event, payload) => {
      renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
      act(() => bus.emit(event, { ...payload, commandId: 'arr' }));
      expect(ackCalls()).toEqual([]);
    });

    it('answers a transport command with the owner\'s refusal, code and words included', () => {
      renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
      act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'r1', ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'NotAllowedError' }));
      expect(ackCalls()[0][0]).toMatchObject({ commandId: 'r1', ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'NotAllowedError' });
    });

    it('answers a remote input press by where it went: refused when it reached nothing', () => {
      renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
      act(() => bus.emit('remote:input-delivered', { commandId: 'i1', went: 'bus' }));
      act(() => bus.emit('remote:input-delivered', { commandId: 'i2', went: 'keydown' }));
      act(() => bus.emit('remote:input-delivered', { commandId: 'i3', went: 'none' }));
      expect(ackCalls().map(([m]) => [m.commandId, m.ok, m.code ?? null])).toEqual([['i1', true, null], ['i2', true, null], ['i3', false, 'INPUT_NOT_HANDLED']]);
    });
  });

  it('answers a reading command by what the reader did with it', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('reading:command', { action: 'turn', to: 'next', commandId: 'r1' }));
    expect(ackCalls()).toEqual([]);
    act(() => bus.emit('reading:handled', { commandId: 'r1', ok: true }));
    act(() => bus.emit('reading:handled', { commandId: 'r2', ok: false }));
    act(() => bus.emit('command-handler-error', { commandId: 'r3', code: 'NO_DOCUMENT', error: 'No document is open on this screen' }));
    expect(ackCalls().map(([m]) => [m.commandId, m.ok, m.code ?? null])).toEqual([['r1', true, null], ['r2', false, 'NOT_APPLIED'], ['r3', false, 'NO_DOCUMENT']]);
  });

  it('acks fit and fullscreen by outcome, never on receipt', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:config-set', { setting: 'fit', value: 'zoom', commandId: 'f1' }));
    act(() => bus.emit('media:config-set', { setting: 'fullscreen', value: true, commandId: 'f2' }));
    expect(ackCalls()).toEqual([]);
    act(() => bus.emit('media:session-control-applied', { commandId: 'f1' }));
    act(() => bus.emit('command-handler-error', { commandId: 'f2', code: 'UNSUPPORTED', error: 'no fullscreen' }));
    expect(ackCalls().map(([m]) => [m.commandId, m.ok, m.code ?? null])).toEqual([['f1', true, null], ['f2', false, 'UNSUPPORTED']]);
  });

  it('emits ok=false with error when command-handler-error is emitted', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));

    act(() => bus.emit('command-handler-error', { commandId: 'c2', error: 'oops', code: 'E_BAD' }));

    expect(ackCalls().length).toBe(1);
    const ack = ackCalls()[0][0];
    expect(ack.ok).toBe(false);
    expect(ack.commandId).toBe('c2');
    expect(ack.error).toBe('oops');
    expect(ack.code).toBe('E_BAD');
  });

  it('returns explicit typed unsupported for handoff receipt events, never optimistic success', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:handoff', { commandId: 'handoff-1', transferId: 'transfer-1', op: 'capture' }));
    expect(ackCalls()).toHaveLength(1);
    expect(ackCalls()[0][0]).toMatchObject({
      commandId: 'handoff-1', ok: false, code: 'HANDOFF_UNSUPPORTED',
      handoff: { transferId: 'transfer-1', phase: 'failed', code: 'HANDOFF_UNSUPPORTED' },
    });
  });

  it('publishes only the native executor terminal result when a handoff owner is installed', async () => {
    const handoffExecutor = {
      execute: vi.fn().mockResolvedValue({
        ok: true, commandId: 'handoff-1',
        handoff: { transferId: 'transfer-1', phase: 'captured', capture: { snapshot: {}, identity: {}, capabilities: {} } },
      }),
    };
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus, handoffExecutor }));
    await act(async () => {
      bus.emit('media:handoff', { commandId: 'handoff-1', transferId: 'transfer-1', op: 'capture', version: 1 });
      await Promise.resolve();
    });
    expect(handoffExecutor.execute).toHaveBeenCalledWith({
      commandId: 'handoff-1',
      params: { version: 1, transferId: 'transfer-1', op: 'capture' },
    });
    expect(ackCalls()).toHaveLength(1);
    expect(ackCalls()[0][0]).toMatchObject({
      commandId: 'handoff-1', ok: true,
      handoff: { transferId: 'transfer-1', phase: 'captured' },
    });
  });

  it('is a no-op when deviceId is falsy', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: null, actionBus: bus }));
    act(() => bus.emit('media:playback', { command: 'play', commandId: 'c1' }));
    expect(wsService.send).not.toHaveBeenCalled();
    // The subscribe call should also have been skipped.
    expect(bus.size('media:playback')).toBe(0);
  });

  it('ignores bus emits missing a commandId', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    act(() => bus.emit('media:playback', { command: 'play' }));  // no commandId
    expect(ackCalls().length).toBe(0);
  });

  it('detaches ActionBus listeners on unmount', () => {
    const { unmount } = renderHook(() => useCommandAckPublisher({
      deviceId: 'tv-1',
      actionBus: bus,
    }));

    // Sanity: subscription is live pre-unmount.
    expect(bus.size('media:playback-applied')).toBeGreaterThan(0);
    unmount();
    expect(bus.size('media:playback-applied')).toBe(0);
    expect(bus.size('remote:input-delivered')).toBe(0);
    expect(bus.size('command-handler-error')).toBe(0);

    act(() => bus.emit('media:playback-applied', { command: 'play', commandId: 'c-late', ok: true }));
    expect(ackCalls().length).toBe(0);
  });

  it('sends an online presence beacon on mount', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    const beacon = wsService.send.mock.calls.find(
      ([m]) => m?.topic === 'command-handler-presence:tv-1',
    );
    expect(beacon).toBeDefined();
    expect(beacon[0].deviceId).toBe('tv-1');
    expect(beacon[0].online).toBe(true);
    expect(typeof beacon[0].ts).toBe('string');
  });

  it('repeats the beacon every 10 s', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    wsService.send.mockClear();
    vi.advanceTimersByTime(10_000);
    const calls = wsService.send.mock.calls.filter(
      ([m]) => m?.topic === 'command-handler-presence:tv-1',
    );
    expect(calls.length).toBe(1);
    expect(calls[0][0].online).toBe(true);

    vi.advanceTimersByTime(10_000);
    const calls2 = wsService.send.mock.calls.filter(
      ([m]) => m?.topic === 'command-handler-presence:tv-1',
    );
    expect(calls2.length).toBe(2);
  });

  it('sends an offline beacon on unmount', () => {
    const { unmount } = renderHook(() =>
      useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }),
    );
    wsService.send.mockClear();
    unmount();
    const offlineBeacon = wsService.send.mock.calls.find(
      ([m]) => m?.topic === 'command-handler-presence:tv-1' && m?.online === false,
    );
    expect(offlineBeacon).toBeDefined();
    expect(offlineBeacon[0].deviceId).toBe('tv-1');
  });

  it('does not send any beacon when deviceId is missing', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: null, actionBus: bus }));
    const beacons = wsService.send.mock.calls.filter(
      ([m]) => typeof m?.topic === 'string' && m.topic.startsWith('command-handler-presence:'),
    );
    expect(beacons.length).toBe(0);
  });

  it('does not double-fire a beacon between the mount call and the first interval tick', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    // The mount beacon counts as call 1. No interval tick has elapsed.
    const beacons = wsService.send.mock.calls.filter(
      ([m]) => m?.topic === 'command-handler-presence:tv-1',
    );
    expect(beacons.length).toBe(1);
  });

  it('carries its capabilities on every beacon, the screen framework\'s own table by default', () => {
    renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus }));
    const beacon = wsService.send.mock.calls.find(([m]) => m?.topic === 'command-handler-presence:tv-1' && m?.online === true)[0];
    expect(beacon.capabilities).toEqual(SCREEN_COMMAND_CAPABILITIES);
    wsService.send.mockClear();
    vi.advanceTimersByTime(10_000);
    expect(wsService.send.mock.calls.find(([m]) => m?.topic === 'command-handler-presence:tv-1')[0].capabilities).toEqual(SCREEN_COMMAND_CAPABILITIES);
  });

  it('sends the capabilities it is given instead, and none on the offline beacon', () => {
    const caps = { transport: ['play'], queue: [], config: [], input: [], load: [] };
    const { unmount } = renderHook(() => useCommandAckPublisher({ deviceId: 'tv-1', actionBus: bus, capabilities: caps }));
    expect(wsService.send.mock.calls.find(([m]) => m?.online === true)[0].capabilities).toEqual(caps);
    wsService.send.mockClear();
    unmount();
    expect(wsService.send.mock.calls.find(([m]) => m?.online === false)[0]).not.toHaveProperty('capabilities');
  });
});
