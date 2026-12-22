/**
 * The screen framework's receiver on the wire (useScreenCommands + CommandAckPublisher, as ScreenRenderer mounts
 * them), with the real socket client: what arrives, on which topic, and what is answered. Written before the
 * receiver moved onto DeviceCommandReceiver and left green by that move.
 */
import React from 'react';
import { render, act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { useScreenCommands } from './useScreenCommands.js';
import { CommandAckPublisher } from '../publishers/CommandAckPublisher.jsx';
import { SCREEN_COMMAND_CAPABILITIES } from './screenCapabilities.js';

const DEVICE = 'screen-a';

function makeBus() {
  const handlers = new Map();
  return {
    emit: vi.fn((event, payload) => { for (const h of handlers.get(event) ?? []) h(payload); }),
    subscribe(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(handler);
      return () => handlers.get(event)?.delete(handler);
    },
    hasSubscribers: () => true,
  };
}

const onWire = (topic, command, targetDevice = DEVICE) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice, ...command }), topic });
const frames = (send, topic) => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === topic);

function Screen({ bus, wsConfig }) {
  useScreenCommands(wsConfig, bus, 'living-room', null);
  return <CommandAckPublisher deviceId={wsConfig?.guardrails?.device} actionBus={bus} />;
}

describe('screen framework receiver on the wire', () => {
  let send; let bus;
  const wsConfig = { commands: true, guardrails: { device: DEVICE } };
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    bus = makeBus();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const mount = (config = wsConfig) => render(<Screen bus={bus} wsConfig={config} />);

  it('takes transport, volume, input and a load from screen:<id>, and acks each', () => {
    const { unmount } = mount();
    const dispatch = (command) => act(() => { wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), command)); });
    dispatch({ command: 'transport', commandId: 'w-play', params: { action: 'pause' } });
    dispatch({ command: 'config', commandId: 'w-vol', params: { setting: 'volume', value: 30 } });
    dispatch({ command: 'input', commandId: 'w-in', params: { action: 'navigate', direction: 'up' } });
    dispatch({ command: 'queue', commandId: 'w-load', params: { op: 'play-now', contentId: 'plex:1' } });
    const events = bus.emit.mock.calls.map(([event]) => event);
    expect(events).toEqual(expect.arrayContaining(['media:playback', 'media:config-set', 'remote:input-delivered', 'media:queue-op']));
    const acked = frames(send, 'device-ack').map((a) => a.commandId);
    // pause, the input press and the play-now are acked on receipt; the volume by its outcome (nothing applies it here).
    expect(acked).toEqual(expect.arrayContaining(['w-play', 'w-in', 'w-load']));
    expect(acked).not.toContain('w-vol');
    unmount();
  });

  it('takes a load from homeline:<id> (wake-and-load)', () => {
    const { unmount } = mount();
    act(() => { wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'queue', commandId: 'h-1', params: { op: 'play-now', contentId: 'plex:9' } })); });
    expect(bus.emit).toHaveBeenCalledWith('media:queue-op', expect.objectContaining({ op: 'play-now', contentId: 'plex:9', commandId: 'h-1' }));
    expect(frames(send, 'device-ack').map((a) => a.commandId)).toEqual(['h-1']);
    unmount();
  });

  it('takes an envelope on any other topic too (a device configured to a topic of its own)', () => {
    const { unmount } = mount();
    act(() => { wsService._dispatch(onWire('office', { command: 'display', commandId: 'o-1', params: { contentId: 'plex:3' } })); });
    expect(bus.emit).toHaveBeenCalledWith('display:content', { id: 'plex:3', commandId: 'o-1' });
    unmount();
  });

  it('ignores a command for another device, and a screen with commands off hears nothing', () => {
    const { unmount } = mount();
    act(() => { wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC('office-tv'), { command: 'transport', commandId: 'i-1', params: { action: 'play' } }, 'office-tv')); });
    expect(bus.emit).not.toHaveBeenCalled();
    unmount();
    const off = mount({ commands: false, guardrails: { device: DEVICE } });
    act(() => { wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'i-2', params: { action: 'play' } })); });
    expect(bus.emit).not.toHaveBeenCalled();
    off.unmount();
  });

  it('swallows playback_state broadcasts and anything that is not an envelope', () => {
    const { unmount } = mount();
    act(() => {
      wsService._dispatch({ topic: 'playback_state', state: 'playing' });
      wsService._dispatch({ topic: 'office', play: 'plex:1' });
      wsService._dispatch({ topic: SCREEN_COMMAND_TOPIC(DEVICE), type: 'command', command: 'transport', params: { action: 'play' } });
    });
    expect(bus.emit).not.toHaveBeenCalled();
    unmount();
  });

  it('announces the framework capabilities while mounted and goes offline when it leaves', () => {
    const { unmount } = mount();
    const beacons = () => frames(send, `command-handler-presence:${DEVICE}`);
    expect(beacons()[0]).toMatchObject({ online: true, capabilities: SCREEN_COMMAND_CAPABILITIES });
    unmount();
    expect(beacons().at(-1)).toMatchObject({ online: false });
    expect(beacons().at(-1)).not.toHaveProperty('capabilities');
  });

  it('a screen with commands on but no device id still runs an untargeted command, and acks nothing', () => {
    const { unmount } = mount({ commands: true });
    const { targetDevice: _none, ...untargeted } = onWire(SCREEN_COMMAND_TOPIC('x'), { command: 'transport', commandId: 'd-1', params: { action: 'pause' } });
    act(() => { wsService._dispatch(untargeted); });
    expect(bus.emit).toHaveBeenCalledWith('media:playback', expect.objectContaining({ command: 'pause', commandId: 'd-1' }));
    expect(frames(send, 'device-ack')).toEqual([]);
    unmount();
  });
});
