/**
 * The receiver on the wire: commands arrive on the topics the server really
 * publishes them on. A `load` comes through wake-and-load on `homeline:<id>`;
 * transport, volume and the rest come through SessionControlService, which
 * publishes on `screen:<id>` (SCREEN_COMMAND_TOPIC). The pure
 * interpretCastCommand tests never saw the topic, so a receiver that listened
 * on homeline only passed them while every seek, play and volume from the
 * phone timed out (5 s, 502).
 */
import React from 'react';
import { renderHook, render, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { getPlayerQueueOpRegistry, __resetPlayerQueueOpRegistryForTests } from '../../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { registerPlaybackTarget } from '../../lib/remoteButtons/remotePlaybackTarget.js';
import { offerPlaybackFullscreen, resetPlaybackFullscreen } from '../../../../../../__capabilities/playback/browser/player/lib/playbackFullscreen.js';
import { useFitnessCastReceiver } from './useFitnessCastReceiver.js';
import { MixProvider } from '../../../../../../__capabilities/audio-mix/browser/public.js';
import { __resetMixStoreForTests } from '../../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { normalizeMixDeclaration } from '@shared-contracts/audio-mix/assetMap.mjs';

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

  it('runs a volume command published on screen:<id> and acks it (no mix mounted: the Player takes it)', async () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'config', commandId: 'c-vol', params: { setting: 'volume', value: 40 } }));
    await waitFor(() => expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'c-vol', ok: true })]));
    expect(ops).toEqual([expect.objectContaining({ op: 'set-config', setting: 'volume', value: 40 })]);
    unmount();
  });

  describe('the audio mix (config mix)', () => {
    const MIX_DEVICE = 'screen-a';
    const DECL = normalizeMixDeclaration({ channels: ['video', 'music', 'effects'], defaultChannel: 'effects' });
    const mixWire = (commandId, setting, value) => ({
      timestamp: Date.now(),
      ...buildCommandEnvelope({ targetDevice: MIX_DEVICE, command: 'config', commandId, params: { setting, value } }),
      topic: SCREEN_COMMAND_TOPIC(MIX_DEVICE),
    });
    beforeEach(() => { __resetMixStoreForTests(); window.localStorage.clear(); });

    it('steps a channel with no video playing and acks what it applied', async () => {
      unregister(); unregister = null; // no Player at all
      const mix = render(<MixProvider app="fitness" declaration={DECL} toast={false} />);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: MIX_DEVICE, onPlay: vi.fn() }));
      await act(async () => { wsService._dispatch(mixWire('m-1', 'mix', { channel: 'music', step: 1 })); });
      await waitFor(() => expect(acks(send)).toHaveLength(1));
      const [out] = acks(send);
      expect(out).toMatchObject({ commandId: 'm-1', ok: true, appliedAs: { channel: 'music', level: 65, muted: false } });
      expect(out.code).toBeUndefined();
      unmount(); mix.unmount();
    });

    it('answers UNSUPPORTED for mix when no mix is mounted, never PLAYBACK_OWNER_UNAVAILABLE', async () => {
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: MIX_DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(mixWire('m-2', 'mix', { channel: 'music', step: 1 }));
      await waitFor(() => expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'm-2', ok: false, code: 'UNSUPPORTED' })]));
      expect(ops).toEqual([]);
      unmount();
    });

    it('a legacy volume goes to the mix as Master when one is mounted, not to the Player', async () => {
      const mix = render(<MixProvider app="fitness" declaration={DECL} toast={false} />);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: MIX_DEVICE, onPlay: vi.fn() }));
      await act(async () => { wsService._dispatch(mixWire('m-3', 'volume', 42)); });
      await waitFor(() => expect(acks(send)).toHaveLength(1));
      expect(acks(send)[0]).toMatchObject({ commandId: 'm-3', ok: true, appliedAs: { channel: 'master', level: 40 } });
      expect(ops).toEqual([]);
      unmount(); mix.unmount();
    });

    it('passes a refusal through with its code', async () => {
      const mix = render(<MixProvider app="fitness" declaration={DECL} toast={false} />);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: MIX_DEVICE, onPlay: vi.fn() }));
      await act(async () => { wsService._dispatch(mixWire('m-4', 'mix', { channel: 'voice', step: 1 })); });
      await waitFor(() => expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'm-4', ok: false, code: 'CHANNEL_NOT_DECLARED' })]));
      unmount(); mix.unmount();
    });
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

  describe('the phone D-pad, Home and Back on the garage', () => {
    const input = (commandId, params) => onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'input', commandId, params });
    let player; let unplayer;
    beforeEach(() => {
      // FitnessPlayer's own controls (the same ones a Bluetooth remote's buttons use).
      player = { id: 'fitness-player', playPause: vi.fn(() => 'toggle'), volumeUp: vi.fn(() => true), volumeDown: vi.fn(() => true), close: vi.fn() };
      unplayer = registerPlaybackTarget(player);
    });
    afterEach(() => unplayer?.());

    it('OK plays or pauses, left/right seek 10 s, up/down step the volume; each acked', () => {
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(input('k-ok', { action: 'select' }));
      wsService._dispatch(input('k-left', { action: 'navigate', direction: 'left' }));
      wsService._dispatch(input('k-right', { action: 'navigate', direction: 'right' }));
      wsService._dispatch(input('k-up', { action: 'navigate', direction: 'up' }));
      wsService._dispatch(input('k-down', { action: 'navigate', direction: 'down' }));
      expect(player.playPause).toHaveBeenCalledTimes(1);
      expect(ops).toEqual([
        expect.objectContaining({ op: 'seek-rel', value: -10, commandId: 'k-left' }),
        expect.objectContaining({ op: 'seek-rel', value: 10, commandId: 'k-right' }),
      ]);
      expect(player.volumeUp).toHaveBeenCalledTimes(1);
      expect(player.volumeDown).toHaveBeenCalledTimes(1);
      expect(acks(send).map((a) => [a.commandId, a.ok])).toEqual([
        ['k-ok', true], ['k-left', true], ['k-right', true], ['k-up', true], ['k-down', true],
      ]);
      unmount();
    });

    it('OK on a video the workout has locked is refused, not acked as done', () => {
      player.playPause.mockReturnValue('governed');
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(input('k-ok', { action: 'select' }));
      expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'k-ok', ok: false, code: 'GOVERNED' })]);
      unmount();
    });

    it("the phone's Play on a video the workout has locked is refused and never reaches the player", () => {
      player.playIsGoverned = vi.fn(() => true);
      const transport = (commandId, action) => onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId, params: { action } });
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(transport('t-play', 'play'));
      wsService._dispatch(transport('t-pause', 'pause'));
      expect(ops).toEqual([expect.objectContaining({ op: 'pause', commandId: 't-pause' })]);
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([
        ['t-play', false, 'GOVERNED'],
        ['t-pause', true, undefined],
      ]);
      unmount();
    });

    it("the phone's Play on an unlocked video still plays", () => {
      player.playIsGoverned = vi.fn(() => false);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 't-play', params: { action: 'play' } }));
      expect(ops).toEqual([expect.objectContaining({ op: 'play', commandId: 't-play' })]);
      expect(acks(send)).toEqual([expect.objectContaining({ commandId: 't-play', ok: true })]);
      unmount();
    });

    it('acks only what happened: OK that played or paused nothing, a volume step with no volume', () => {
      player.playPause.mockReturnValue('none');
      player.volumeUp.mockReturnValue(false);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(input('k-ok', { action: 'select' }));
      wsService._dispatch(input('k-up', { action: 'navigate', direction: 'up' }));
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([
        ['k-ok', false, 'PLAYBACK_OWNER_UNAVAILABLE'],
        ['k-up', false, 'VOLUME_UNAVAILABLE'],
      ]);
      unmount();
    });

    it('with no video up, OK and the arrows refuse at once; Home and Back still work', () => {
      unplayer(); unplayer = null;
      unregister(); unregister = null;
      const onHome = vi.fn();
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn(), onHome }));
      wsService._dispatch(input('k-ok', { action: 'select' }));
      wsService._dispatch(input('k-left', { action: 'navigate', direction: 'left' }));
      wsService._dispatch(input('k-up', { action: 'navigate', direction: 'up' }));
      wsService._dispatch(input('k-home', { action: 'home' }));
      wsService._dispatch(input('k-back', { action: 'escape' }));
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code ?? null])).toEqual([
        ['k-ok', false, 'PLAYBACK_OWNER_UNAVAILABLE'],
        ['k-left', false, 'PLAYBACK_OWNER_UNAVAILABLE'],
        ['k-up', false, 'PLAYBACK_OWNER_UNAVAILABLE'],
        ['k-home', true, null],
        ['k-back', true, null],
      ]);
      expect(onHome.mock.calls).toEqual([['home'], ['escape']]);
      unmount();
    });

    it('Back closes the video the way the garage\'s own Back does; Home goes home', () => {
      const onHome = vi.fn();
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn(), onHome }));
      wsService._dispatch(input('k-back', { action: 'escape' }));
      expect(player.close).toHaveBeenCalledTimes(1);
      expect(onHome).not.toHaveBeenCalled();
      wsService._dispatch(input('k-home', { action: 'home' }));
      expect(onHome.mock.calls).toEqual([['home']]);
      expect(acks(send).map((a) => [a.commandId, a.ok])).toEqual([['k-back', true], ['k-home', true]]);
      unmount();
    });
  });

  describe('fullscreen from the phone', () => {
    const fullscreen = (commandId, value) => onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'config', commandId, params: { setting: 'fullscreen', value } });

    afterEach(() => resetPlaybackFullscreen());

    it('turns the offered fullscreen on and off', () => {
      const request = vi.fn();
      const withdraw = offerPlaybackFullscreen(false, request);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(fullscreen('f-on', true));
      wsService._dispatch(fullscreen('f-off', false));
      expect(request.mock.calls).toEqual([[true], [false]]);
      expect(acks(send).map((a) => [a.commandId, a.ok])).toEqual([['f-on', true], ['f-off', true]]);
      unmount(); withdraw();
    });

    it('refuses at once when no player offers a fullscreen, in study mode, or when the screen is too short to leave it', () => {
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(fullscreen('f-none', true));
      const request = vi.fn(() => 'study');
      const withdraw = offerPlaybackFullscreen(false, request);
      wsService._dispatch(fullscreen('f-study', true));
      request.mockReturnValue('layout');
      wsService._dispatch(fullscreen('f-layout', false));
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([
        ['f-none', false, 'PLAYBACK_OWNER_UNAVAILABLE'],
        ['f-study', false, 'UNSUPPORTED'],
        ['f-layout', false, 'LAYOUT_FULLSCREEN'],
      ]);
      unmount(); withdraw();
    });

    // Only 'applied' (or a handler that answers nothing, true) is a change that happened;
    // an answer the receiver does not know is a refusal with the player's reason.
    it('acks ok only for applied; any other answer is refused with the reason', () => {
      const request = vi.fn(() => 'applied');
      const withdraw = offerPlaybackFullscreen(false, request);
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      wsService._dispatch(fullscreen('f-applied', true));
      request.mockReturnValue('busy');
      wsService._dispatch(fullscreen('f-busy', true));
      const out = acks(send);
      expect(out.map((a) => [a.commandId, a.ok, a.code ?? null])).toEqual([
        ['f-applied', true, null],
        ['f-busy', false, 'UNSUPPORTED'],
      ]);
      expect(out[1].error).toContain('busy');
      unmount(); withdraw();
    });

    // A command that throws must still answer, or the phone waits out its timeout.
    it('acks COMMAND_FAILED when running the command throws', () => {
      const withdraw = offerPlaybackFullscreen(false, () => { throw new Error('layout exploded'); });
      const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn() }));
      expect(() => wsService._dispatch(fullscreen('f-throw', true))).not.toThrow();
      expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([['f-throw', false, 'COMMAND_FAILED']]);
      unmount(); withdraw();
    });
  });
});
