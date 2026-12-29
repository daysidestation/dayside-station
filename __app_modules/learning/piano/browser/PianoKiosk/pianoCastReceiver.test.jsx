/**
 * The piano kiosk as a phone-controllable receiver (remote-control protocol step 5b): exact-topic wire tests.
 * It takes play and pause on its own video or karaoke (the foreground Player) and the media volume, nothing else.
 */
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { getPlayerQueueOpRegistry, __resetPlayerQueueOpRegistryForTests } from '../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { useDeviceCommandReceiver } from '../../../../../__capabilities/screen-host/browser/commands.mjs';
import { usePianoCastReceiverOptions, createPianoHandlers, PIANO_CAST_CAPABILITIES } from './pianoCastReceiver.jsx';

const DEVICE = 'piano-tab';
const onWire = (command, targetDevice = DEVICE) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice, ...command }), topic: SCREEN_COMMAND_TOPIC(DEVICE) });
const acks = (send) => send.mock.calls.map(([f]) => f).filter((f) => f?.topic === 'device-ack');
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('piano cast receiver', () => {
  let send; let ops; let unregister; let setMediaLevel;
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    __resetPlayerQueueOpRegistryForTests();
    ops = [];
    setMediaLevel = vi.fn();
  });
  afterEach(() => { unregister?.(); unregister = undefined; vi.restoreAllMocks(); });

  const mount = () => renderHook(() => useDeviceCommandReceiver(usePianoCastReceiverOptions({ deviceId: DEVICE, setMediaLevel })));
  const playerUp = (result = true) => { unregister = getPlayerQueueOpRegistry().register((p) => { ops.push(p); return result; }); };

  it('advertises only what it handles: play, pause and volume', () => {
    expect(PIANO_CAST_CAPABILITIES).toEqual({ transport: ['play', 'pause'], queue: [], config: ['volume'], input: [], load: [], reading: [], games: [] });
  });

  it('pauses the foreground player and acks by its outcome, once', async () => {
    playerUp();
    const { unmount } = mount();
    wsService._dispatch(onWire({ command: 'transport', commandId: 'p1', params: { action: 'pause' } }));
    await tick();
    expect(ops).toEqual([expect.objectContaining({ op: 'pause', commandId: 'p1' })]);
    expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'p1', ok: true, deviceId: DEVICE })]);
    unmount();
  });

  it('passes a player refusal through with its own code', async () => {
    playerUp({ ok: false, code: 'HELD', error: 'held' });
    const { unmount } = mount();
    wsService._dispatch(onWire({ command: 'transport', commandId: 'p2', params: { action: 'play' } }));
    await tick();
    expect(acks(send).map((a) => [a.ok, a.code])).toEqual([[false, 'HELD']]);
    unmount();
  });

  it('with nothing playing, refuses at once PLAYBACK_OWNER_UNAVAILABLE (no 5 s wait)', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire({ command: 'transport', commandId: 'p3', params: { action: 'pause' } }));
    expect(acks(send).map((a) => [a.ok, a.code])).toEqual([[false, 'PLAYBACK_OWNER_UNAVAILABLE']]);
    unmount();
  });

  it('sets the media level from the 0..100 dial and acks ok', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire({ command: 'config', commandId: 'v1', params: { setting: 'volume', value: 40 } }));
    expect(setMediaLevel).toHaveBeenCalledWith(0.4);
    expect(acks(send).map((a) => [a.commandId, a.ok])).toEqual([['v1', true]]);
    unmount();
  });

  it('the handler itself refuses a volume that is not a number (the envelope contract already drops it on the wire)', () => {
    const h = createPianoHandlers({ getSetMediaLevel: () => setMediaLevel });
    expect(h.config.volume({ commandId: 'v2', params: { setting: 'volume', value: 'loud' } })).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(setMediaLevel).not.toHaveBeenCalled();
  });

  it.each([
    ['seek', { command: 'transport', params: { action: 'seekRel', value: 10 } }],
    ['stop', { command: 'transport', params: { action: 'stop' } }],
    ['rate', { command: 'transport', params: { action: 'rate', value: 2 } }],
    ['input', { command: 'input', params: { action: 'home' } }],
    ['load', { command: 'queue', params: { op: 'play-now', contentId: 'plex:1' } }],
    ['fit', { command: 'config', params: { setting: 'fit', value: 'fill' } }],
  ])('refuses %s with UNSUPPORTED at once and runs nothing', (_n, command) => {
    playerUp();
    const { unmount } = mount();
    wsService._dispatch(onWire({ commandId: 'x', ...command }));
    expect(ops).toEqual([]);
    expect(setMediaLevel).not.toHaveBeenCalled();
    expect(acks(send).map((a) => [a.ok, a.code])).toEqual([[false, 'UNSUPPORTED']]);
    unmount();
  });

  it('ignores a command addressed to another device', () => {
    playerUp();
    const { unmount } = mount();
    wsService._dispatch(onWire({ command: 'transport', commandId: 'o', params: { action: 'pause' } }, 'other'));
    expect(ops).toEqual([]);
    expect(acks(send)).toEqual([]);
    unmount();
  });

  it('subscribes to the exact screen topic and never a wildcard', () => {
    const sent = [];
    vi.spyOn(wsService, 'sendEphemeral').mockImplementation((f) => { sent.push(f); return true; });
    const was = { connected: wsService.connected, ws: wsService.ws, synced: wsService._syncedTopics };
    wsService.connected = true; wsService.ws = { readyState: WebSocket.OPEN }; wsService._syncedTopics = new Set();
    try {
      const { unmount } = mount();
      const topics = sent.filter((f) => f.action === 'subscribe').flatMap((f) => f.topics);
      expect(topics).toContain(SCREEN_COMMAND_TOPIC(DEVICE));
      expect(topics.some((t) => t.includes('*'))).toBe(false);
      unmount();
    } finally { wsService.connected = was.connected; wsService.ws = was.ws; wsService._syncedTopics = was.synced; }
  });

  it('announces presence with exactly its capabilities', () => {
    const { unmount } = mount();
    const presence = send.mock.calls.map(([f]) => f).find((f) => f?.topic === `command-handler-presence:${DEVICE}`);
    expect(presence.online).toBe(true);
    expect(presence.capabilities).toEqual({ transport: ['play', 'pause'], queue: [], config: ['volume'], input: [], load: [], reading: [], games: [] });
    unmount();
  });
});
