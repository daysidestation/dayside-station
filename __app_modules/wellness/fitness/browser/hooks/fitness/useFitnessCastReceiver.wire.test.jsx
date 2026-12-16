/**
 * The receiver on the wire: commands arrive on the topics the server really
 * publishes them on. A `load` comes through wake-and-load on `homeline:<id>`;
 * transport, volume and the rest come through SessionControlService, which
 * publishes on `screen:<id>` (SCREEN_COMMAND_TOPIC). The pure
 * interpretCastCommand tests never saw the topic, so a receiver that listened
 * on homeline only passed them while every seek, play and volume from the
 * phone timed out (5 s, 502).
 */
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { getPlayerQueueOpRegistry, __resetPlayerQueueOpRegistryForTests } from '../../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { useFitnessCastReceiver } from './useFitnessCastReceiver.js';

const DEVICE = 'garage-tv';

// What a socket client receives for a bus broadcast: the envelope, a timestamp
// and the routed topic (WebSocketEventBus.broadcast).
const onWire = (topic, command) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: DEVICE, ...command }), topic });

const acks = (send) => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');

describe('useFitnessCastReceiver on the wire', () => {
  let send; let ops; let unregister;

  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    __resetPlayerQueueOpRegistryForTests?.();
    ops = [];
    unregister = getPlayerQueueOpRegistry().register((payload) => { ops.push(payload); return true; });
  });

  afterEach(() => {
    unregister?.();
    vi.restoreAllMocks();
  });

  it('runs a transport command published on screen:<id> and acks it', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'c-seek', params: { action: 'seekAbs', value: 600 } }));
    expect(ops).toEqual([expect.objectContaining({ op: 'seek-abs', value: 600, commandId: 'c-seek' })]);
    expect(acks(send)).toEqual([expect.objectContaining({ deviceId: DEVICE, commandId: 'c-seek', ok: true })]);
    unmount();
  });

  it('runs a volume command published on screen:<id> and acks it', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'config', commandId: 'c-vol', params: { setting: 'volume', value: 40 } }));
    expect(ops).toEqual([expect.objectContaining({ op: 'set-config', setting: 'volume', value: 40 })]);
    expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'c-vol', ok: true })]);
    unmount();
  });

  it('refuses an unsupported command from screen:<id> at once instead of letting it time out', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'c-skip', params: { action: 'skipNext' } }));
    expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'c-skip', ok: false, code: 'UNSUPPORTED' })]);
    unmount();
  });

  it('still takes a load on homeline:<id>, and one command seen on both topics runs once', () => {
    const onPlay = vi.fn();
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay }));
    const load = { command: 'queue', commandId: 'c-load', params: { op: 'play-now', contentId: 'plex:774715' } };
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), load));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), load));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlay.mock.calls[0][0]).toBe('774715');
    expect(acks(send)).toHaveLength(1);
    unmount();
  });

  it('ignores a screen:<id> command for another device', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch({ ...onWire(SCREEN_COMMAND_TOPIC('office-tv'), { command: 'transport', commandId: 'c-other', params: { action: 'play' } }), targetDevice: 'office-tv' });
    expect(ops).toEqual([]);
    expect(acks(send)).toEqual([]);
    unmount();
  });

  it('asks the server for screen:<id> as well as homeline:<id>', () => {
    const sent = [];
    vi.spyOn(wsService, 'sendEphemeral').mockImplementation((frame) => { sent.push(frame); return true; });
    const was = { connected: wsService.connected, ws: wsService.ws, synced: wsService._syncedTopics };
    wsService.connected = true;
    wsService.ws = { readyState: WebSocket.OPEN };
    wsService._syncedTopics = new Set();
    try {
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      const topics = sent.filter((f) => f.action === 'subscribe').flatMap((f) => f.topics);
      expect(topics).toEqual(expect.arrayContaining([HOMELINE_TOPIC(DEVICE), SCREEN_COMMAND_TOPIC(DEVICE)]));
      unmount();
    } finally {
      wsService.connected = was.connected; wsService.ws = was.ws; wsService._syncedTopics = was.synced;
    }
  });
});
