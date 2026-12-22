/**
 * Characterization of the garage receiver's observable behaviour (protocol step 5): written BEFORE it moved onto the
 * shared DeviceCommandReceiver, and left green by that move. The wire spec covers transport, mix, D-pad and
 * fullscreen; this one pins the rest: the load path, every refusal's words, the single answer per command, and
 * what happens with no identity.
 */
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { getPlayerQueueOpRegistry, __resetPlayerQueueOpRegistryForTests } from '../../../../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js';
import { getActionBus, resetActionBus } from '../../../../../../__capabilities/screen-host/browser/input.mjs';
import { useFitnessCastReceiver } from './useFitnessCastReceiver.js';

const DEVICE = 'garage-tv';
const onWire = (topic, command, targetDevice = DEVICE) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice, ...command }), topic });
const frames = (send, topic) => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === topic);
const acks = (send) => frames(send, 'device-ack');

describe('useFitnessCastReceiver: behaviour the shared receiver must keep', () => {
  let send; let ops; let unregister;
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    __resetPlayerQueueOpRegistryForTests?.();
    ops = [];
    unregister = getPlayerQueueOpRegistry().register((payload) => { ops.push(payload); return true; });
  });
  afterEach(() => { unregister?.(); vi.restoreAllMocks(); resetActionBus?.(); });

  const mount = (opts = {}) => renderHook(() => useFitnessCastReceiver({ deviceId: DEVICE, onPlay: vi.fn(), ...opts }));

  it('a load is acked after onPlay has run (step 7), and hands onPlay what the move carried', () => {
    const order = [];
    send.mockImplementation((frame) => { if (frame?.topic === 'device-ack') order.push('ack'); return true; });
    const onPlay = vi.fn(() => order.push('play'));
    const { unmount } = mount({ onPlay });
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'queue', commandId: 'l-1', params: { op: 'play-now', contentId: 'plex:42', startSeconds: 30, paused: true } }));
    expect(order).toEqual(['play', 'ack']);
    expect(onPlay).toHaveBeenCalledWith('42', expect.objectContaining({ commandId: 'l-1', start: { startSeconds: 30, paused: true } }));
    expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'l-1', ok: true, deviceId: DEVICE })]);
    unmount();
  });

  it('a throwing onPlay is refused LOAD_FAILED, once (it used to be acked ok on receipt)', () => {
    const { unmount } = mount({ onPlay: () => { throw new Error('queue gone'); } });
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'queue', commandId: 'l-2', params: { op: 'play-now', contentId: 'plex:42' } }));
    expect(acks(send).map((a) => [a.commandId, a.ok, a.code])).toEqual([['l-2', false, 'LOAD_FAILED']]);
    unmount();
  });

  it.each([
    ['a non-Plex source', { command: 'queue', params: { op: 'play-now', contentId: 'youtube:abc' } }, 'UNSUPPORTED_SOURCE', 'The garage screen plays Plex items only'],
    ['a queue edit', { command: 'queue', params: { op: 'clear' } }, 'UNSUPPORTED', 'The garage screen plays one item at a time'],
    ['an add', { command: 'queue', params: { op: 'add', contentId: 'plex:1' } }, 'UNSUPPORTED', 'The garage screen plays one item at a time'],
    ['skipNext', { command: 'transport', params: { action: 'skipNext' } }, 'UNSUPPORTED', 'The garage screen does not take "skipNext"'],
    ['a setting it has not got', { command: 'config', params: { setting: 'shuffle', value: true } }, 'UNSUPPORTED', 'The garage screen does not take the "shuffle" setting'],
    ['a display', { command: 'display', params: { contentId: 'plex:1' } }, 'UNSUPPORTED', 'The garage screen does not take "display" commands'],
    ['a system command', { command: 'system', params: { action: 'reload' } }, 'UNSUPPORTED', 'The garage screen does not take "system" commands'],
  ])('refuses %s at once, in its own words, and runs nothing', (_label, command, code, error) => {
    const onPlay = vi.fn();
    const { unmount } = mount({ onPlay });
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { ...command, commandId: 'r-1' }));
    expect(acks(send)).toEqual([expect.objectContaining({ commandId: 'r-1', ok: false, code, error })]);
    expect(ops).toEqual([]);
    expect(onPlay).not.toHaveBeenCalled();
    unmount();
  });

  it('a refused command seen on both topics is refused once', () => {
    const { unmount } = mount();
    const skip = { command: 'transport', commandId: 'r-2', params: { action: 'skipNext' } };
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), skip));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), skip));
    expect(acks(send)).toHaveLength(1);
    unmount();
  });

  it('a transport command is not heard twice for one commandId', async () => {
    const { unmount } = mount();
    const seek = { command: 'transport', commandId: 't-1', params: { action: 'seekRel', value: 5 } };
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), seek));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), seek));
    expect(ops).toHaveLength(1);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(acks(send)).toHaveLength(1);
    unmount();
  });

  it('ignores a command for another device on its own topic, and anything that is not a command envelope', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'transport', commandId: 'o-1', params: { action: 'play' } }, 'office-tv'));
    wsService._dispatch({ topic: SCREEN_COMMAND_TOPIC(DEVICE), type: 'command', command: 'transport', params: { action: 'play' } });
    wsService._dispatch({ topic: HOMELINE_TOPIC(DEVICE), type: 'wake-progress', step: 'power' });
    expect(ops).toEqual([]);
    expect(acks(send)).toEqual([]);
    unmount();
  });

  it('hears nothing outside screen:<id> and homeline:<id>', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire('screen:someone-else', { command: 'transport', commandId: 'x-1', params: { action: 'play' } }, undefined));
    wsService._dispatch(onWire('office', { command: 'transport', commandId: 'x-2', params: { action: 'play' } }, undefined));
    expect(ops).toEqual([]);
    unmount();
  });

  it('the action bus Home (the move card) goes to onHome, and stops with the receiver', () => {
    const onHome = vi.fn();
    const { unmount } = mount({ onHome });
    getActionBus().emit('home', {});
    expect(onHome).toHaveBeenCalledWith('home');
    unmount();
    getActionBus().emit('home', {});
    expect(onHome).toHaveBeenCalledTimes(1);
  });

  it('with no identity it subscribes to nothing and announces nothing', () => {
    const { unmount } = renderHook(() => useFitnessCastReceiver({ deviceId: null, onPlay: vi.fn() }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'n-1', params: { action: 'play' } }));
    expect(send).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
    unmount();
  });

  it('stops hearing and says offline when it unmounts', () => {
    const { unmount } = mount();
    unmount();
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'u-1', params: { action: 'play' } }));
    expect(ops).toEqual([]);
    expect(frames(send, `command-handler-presence:${DEVICE}`).at(-1)).toMatchObject({ online: false });
  });
});
