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
import { useScreenSubscriptions } from '../subscriptions/useScreenSubscriptions.js';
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
    // The input press is answered by where it went; the pause, the volume and the play-now by their outcome (no
    // screen handler or Player is mounted here to apply them, so they are not answered at all).
    expect(acked).toContain('w-in');
    expect(acked).not.toContain('w-load');
    expect(acked).not.toContain('w-vol');
    expect(acked).not.toContain('w-play');
    unmount();
  });

  it('takes a load from homeline:<id> (wake-and-load)', () => {
    const { unmount } = mount();
    act(() => { wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'queue', commandId: 'h-1', params: { op: 'play-now', contentId: 'plex:9' } })); });
    expect(bus.emit).toHaveBeenCalledWith('media:queue-op', expect.objectContaining({ op: 'play-now', contentId: 'plex:9', commandId: 'h-1' }));
    // A load is answered by its outcome, which no handler is mounted here to give.
    expect(frames(send, 'device-ack')).toHaveLength(0);
    unmount();
  });

  const CONFIGURED = 'screen-topic-x';
  const configured = { commands: true, guardrails: { device: DEVICE }, commandTopics: [CONFIGURED] };

  it('takes a display and every command kind from the topic its device is configured to (commandTopics)', () => {
    const { unmount } = mount(configured);
    const dispatch = (command) => act(() => { wsService._dispatch(onWire(CONFIGURED, command)); });
    dispatch({ command: 'display', commandId: 'o-1', params: { contentId: 'plex:3' } });
    dispatch({ command: 'queue', commandId: 'o-2', params: { op: 'play-now', contentId: 'plex:4' } });
    expect(bus.emit).toHaveBeenCalledWith('display:content', { id: 'plex:3', commandId: 'o-1' });
    expect(bus.emit).toHaveBeenCalledWith('media:queue-op', expect.objectContaining({ commandId: 'o-2' }));
    unmount();
  });

  it('carries a document\'s page and range from a display command to display:content', () => {
    const { unmount } = mount(configured);
    act(() => { wsService._dispatch(onWire(CONFIGURED, { command: 'display', commandId: 'd-1', params: { contentId: 'komga:book', page: 125, range: [125, 128] } })); });
    expect(bus.emit).toHaveBeenCalledWith('display:content', { id: 'komga:book', commandId: 'd-1', page: 125, range: [125, 128] });
    unmount();
  });

  it('hears an envelope on a topic it was not told of only when it is exactly screen:<id> or homeline:<id>', () => {
    const { unmount } = mount();
    act(() => { wsService._dispatch(onWire('office', { command: 'display', commandId: 'x-1', params: { contentId: 'plex:3' } })); });
    act(() => { wsService._dispatch(onWire(CONFIGURED, { command: 'display', commandId: 'x-2', params: { contentId: 'plex:3' } })); });
    expect(bus.emit).not.toHaveBeenCalled();
    unmount();
  });

  function captureWire() {
    const sent = [];
    vi.spyOn(wsService, 'sendEphemeral').mockImplementation((frame) => { sent.push(frame); return true; });
    const was = { connected: wsService.connected, ws: wsService.ws, synced: wsService._syncedTopics };
    wsService.connected = true; wsService.ws = { readyState: WebSocket.OPEN }; wsService._syncedTopics = new Set();
    return {
      take: () => sent.splice(0).map(({ action, topics }) => [action, ...topics]),
      // The socket's onopen handler discards old subscriptions before reasserting them.
      reconnect() { wsService._syncedTopics.clear(); wsService._syncSubscriptions(); },
      restore() { wsService.connected = was.connected; wsService.ws = was.ws; wsService._syncedTopics = was.synced; },
    };
  }

  it('requests only the configured command topics across reconnect, disablement and reactivation', () => {
    const wire = captureWire();
    const off = { ...configured, commands: false };
    const screen = mount(off);
    const change = config => screen.rerender(<Screen bus={bus} wsConfig={config} />);
    const exact = [CONFIGURED, HOMELINE_TOPIC(DEVICE), SCREEN_COMMAND_TOPIC(DEVICE)].sort();
    const deliver = id => act(() => wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE),
      { command: 'transport', commandId: id, params: { action: 'play' } })));
    try {
      wire.reconnect();
      expect(wire.take()).toEqual([]);
      deliver('disabled');
      expect(bus.emit).not.toHaveBeenCalled();
      change(configured);
      expect(wire.take()).toEqual([['subscribe', ...exact]]);
      wire.reconnect();
      expect(wire.take()).toEqual([['subscribe', ...exact]]);
      change({ commands: true });
      expect(wire.take()).toEqual([['unsubscribe', ...exact]]);
      wire.reconnect();
      expect(wire.take()).toEqual([]);
      deliver('missing-id');
      expect(bus.emit).not.toHaveBeenCalled();
      change(configured);
      expect(wire.take()).toEqual([['subscribe', ...exact]]);
      deliver('resumed');
      expect(bus.emit.mock.calls.map(([event]) => event)).toContain('media:playback');
      change(off);
      expect(wire.take()).toEqual([['unsubscribe', ...exact]]);
    } finally {
      screen.unmount();
      wire.restore();
    }
  });

  it('releases overlay topics while paused and only replays missed events when catch-up is on', () => {
    const wire = captureWire();
    const show = vi.fn(), dismiss = vi.fn(), widgets = { get: () => Screen };
    const config = { midi: { response: { overlay: 'piano' } } };
    const receiver = renderHook(({ subscriptions, paused, catchUp }) => {
      useScreenSubscriptions(subscriptions, show, dismiss, widgets, { paused, catchUp });
    }, { initialProps: { subscriptions: {} } });
    const hear = () => act(() => wsService._dispatch({ topic: 'midi', event: 'start' }));
    const change = (paused, catchUp = false) => receiver.rerender({ subscriptions: config, paused, catchUp });
    try {
      wire.reconnect();
      expect(wire.take()).toEqual([]);
      change(false);
      expect(wire.take()).toEqual([['subscribe', 'midi']]);
      change(true);
      expect(wire.take()).toEqual([['unsubscribe', 'midi']]);
      wire.reconnect();
      expect(wire.take()).toEqual([]);
      hear();
      change(false);
      expect(show).not.toHaveBeenCalled();
      expect(wire.take()).toEqual([['subscribe', 'midi']]);
      hear();
      expect(show).toHaveBeenCalledTimes(1);
      change(true, true);
      expect(wire.take().flat()).not.toContain('*');
      wire.reconnect();
      expect(wire.take()).toEqual([['subscribe', 'midi']]);
      hear();
      expect(show).toHaveBeenCalledTimes(1);
      change(false, true);
      expect(show).toHaveBeenCalledTimes(2);
      receiver.rerender({ subscriptions: undefined });
      expect(wire.take()).toEqual([['unsubscribe', 'midi']]);
      wire.reconnect();
      expect(wire.take()).toEqual([]);
    } finally {
      receiver.unmount();
      wire.restore();
    }
  });

  it.each([
    ['screen:<id>', () => SCREEN_COMMAND_TOPIC(DEVICE), { commands: true, guardrails: { device: DEVICE } }],
    ['homeline:<id>', () => HOMELINE_TOPIC(DEVICE), { commands: true, guardrails: { device: DEVICE } }],
    ['the configured topic', () => 'screen-topic-x', { commands: true, guardrails: { device: DEVICE }, commandTopics: ['screen-topic-x'] }],
  ])('on %s: a load, transport, volume, input and queue edit all arrive', (_name, topicOf, config) => {
    const { unmount } = mount(config);
    const topic = topicOf();
    const dispatch = (command) => act(() => { wsService._dispatch(onWire(topic, command)); });
    dispatch({ command: 'queue', commandId: 't-load', params: { op: 'play-now', contentId: 'plex:1' } });
    dispatch({ command: 'transport', commandId: 't-tr', params: { action: 'seekRel', value: 10 } });
    dispatch({ command: 'config', commandId: 't-vol', params: { setting: 'volume', value: 30 } });
    dispatch({ command: 'input', commandId: 't-in', params: { action: 'navigate', direction: 'left' } });
    dispatch({ command: 'queue', commandId: 't-edit', params: { op: 'clear' } });
    const events = bus.emit.mock.calls.map(([event, payload]) => [event, payload?.commandId]);
    expect(events).toEqual(expect.arrayContaining([
      ['media:queue-op', 't-load'], ['media:seek-rel', 't-tr'], ['media:config-set', 't-vol'],
      ['remote:input-delivered', 't-in'], ['media:queue-op', 't-edit'],
    ]));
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

  it('a screen with commands on but no device id hears nothing and acks nothing (no wildcard)', () => {
    const { unmount } = mount({ commands: true });
    const { targetDevice: _none, ...untargeted } = onWire(SCREEN_COMMAND_TOPIC('x'), { command: 'transport', commandId: 'd-1', params: { action: 'pause' } });
    act(() => { wsService._dispatch(untargeted); });
    expect(bus.emit).not.toHaveBeenCalled();
    expect(frames(send, 'device-ack')).toEqual([]);
    unmount();
  });
});
