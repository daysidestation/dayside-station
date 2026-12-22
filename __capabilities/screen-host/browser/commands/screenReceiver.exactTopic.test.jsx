/**
 * Can the screen framework drop its wildcard? Its handler table on an EXACT-topic receiver (no wildcard) hears a
 * load (wake-and-load, homeline:<id>), transport, volume and input (SessionControlService, screen:<id>): that part is
 * proven here. What it would lose is every envelope sent to a topic of the device's own (content_control.topic,
 * WebSocketContentAdapter): proven below too, which is why useScreenCommands keeps its wildcard until the household's
 * configured topics are retired (see media-app-technical.md, "One receiver for every surface").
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

  it('would NOT hear an envelope sent to the device\'s own configured topic: why the wildcard stays', () => {
    const { unmount } = mount();
    wsService._dispatch(onWire('office', { command: 'display', commandId: 'configured', params: { contentId: 'plex:3' } }));
    expect(handle).not.toHaveBeenCalled();
    unmount();
  });
});
