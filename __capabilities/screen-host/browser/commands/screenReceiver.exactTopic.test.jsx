/**
 * The screen framework's handler table on an EXACT-topic receiver (no wildcard): it hears a load (wake-and-load,
 * homeline:<id>), transport, volume and input (SessionControlService, screen:<id>), and an envelope on the topic its
 * device is configured to (content_control.topic, WebSocketContentAdapter) when that topic is given to it. A topic it
 * was not given is not heard. useScreenCommands is this receiver, fed those topics.
 */
import React from 'react';
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { useDeviceCommandReceiver } from './DeviceCommandReceiver.jsx';
import { screenHandlerTable } from './screenCapabilities.js';

const DEVICE = 'screen-a';
const onWire = (topic, command) => ({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: DEVICE, ...command }), topic });

describe('the screen framework table on exact topics only', () => {
  let handle;
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    vi.spyOn(wsService, 'send').mockImplementation(() => true);
    handle = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  const mount = () => renderHook(() => useDeviceCommandReceiver({
    deviceId: DEVICE, handlers: screenHandlerTable(handle), topics: [HOMELINE_TOPIC(DEVICE)], dedupe: false,
  }));

  it('asks the server for screen:<id> and homeline:<id>, and never for the wildcard', () => {
    const sent = [];
    vi.spyOn(wsService, 'sendEphemeral').mockImplementation((frame) => { sent.push(frame); return true; });
    const was = { connected: wsService.connected, ws: wsService.ws, synced: wsService._syncedTopics };
    wsService.connected = true; wsService.ws = { readyState: WebSocket.OPEN }; wsService._syncedTopics = new Set();
    try {
      const { unmount } = mount();
      expect(sent.filter((f) => f.action === 'subscribe').flatMap((f) => f.topics).sort()).toEqual([HOMELINE_TOPIC(DEVICE), SCREEN_COMMAND_TOPIC(DEVICE)]);
      unmount();
    } finally {
      wsService.connected = was.connected; wsService.ws = was.ws; wsService._syncedTopics = was.synced;
    }
  });

  it('hears a load, transport, volume and input', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'queue', commandId: 'load', params: { op: 'play-now', contentId: 'plex:1' } }));
    wsService._dispatch(onWire(HOMELINE_TOPIC(DEVICE), { command: 'display', commandId: 'display', params: { contentId: 'plex:2' } }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'transport', commandId: 'transport', params: { action: 'seekRel', value: 10 } }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'config', commandId: 'volume', params: { setting: 'volume', value: 40 } }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'input', commandId: 'input', params: { action: 'navigate', direction: 'left' } }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'queue', commandId: 'edit', params: { op: 'clear' } }));
    wsService._dispatch(onWire(SCREEN_COMMAND_TOPIC(DEVICE), { command: 'system', commandId: 'system', params: { action: 'sleep' } }));
    expect(handle.mock.calls.map(([env]) => env.commandId)).toEqual(['load', 'display', 'transport', 'volume', 'input', 'edit', 'system']);
    unmount();
  });

  it('hears a configured topic when it is given one, and a topic it was not given not at all', () => {
    const { unmount } = renderHook(() => useDeviceCommandReceiver({
      deviceId: DEVICE, handlers: screenHandlerTable(handle), topics: [HOMELINE_TOPIC(DEVICE), 'screen-topic-x'], dedupe: false,
    }));
    wsService._dispatch(onWire('screen-topic-x', { command: 'display', commandId: 'configured', params: { contentId: 'plex:3' } }));
    wsService._dispatch(onWire('another-topic', { command: 'display', commandId: 'stray', params: { contentId: 'plex:3' } }));
    expect(handle.mock.calls.map(([env]) => env.commandId)).toEqual(['configured']);
    unmount();
  });

  it('does not hear the configured topic when it is not given', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire('screen-topic-x', { command: 'display', commandId: 'configured', params: { contentId: 'plex:3' } }));
    expect(handle).not.toHaveBeenCalled();
    unmount();
  });
});
