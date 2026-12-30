import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('../../services/WebSocketService.js', () => ({
  wsService: { send: vi.fn(), onStatusChange: () => () => {} },
}));

const handlers = new Map();
const fakeBus = {
  subscribe(event, handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(handler);
    return () => handlers.get(event)?.delete(handler);
  },
  emit: vi.fn((event, payload) => handlers.get(event)?.forEach((h) => h(payload))),
};
vi.mock('../../../../__capabilities/screen-host/browser/input/ActionBus.js', () => ({ getActionBus: () => fakeBus }));

const subscriptions = [];
vi.mock('../../hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (filter, callback) => { subscriptions.push({ filter, callback }); },
}));

import { wsService } from '../../services/WebSocketService.js';
import { ScreenCommandReceiver } from './ScreenCommandReceiver.jsx';

const topicsOf = (topic) => wsService.send.mock.calls.map(([m]) => m).filter((m) => m?.topic === topic || m?.topic?.startsWith(`${topic}:`));

describe('ScreenCommandReceiver: hearing commands and being online are one mount', () => {
  beforeEach(() => { wsService.send.mockClear(); subscriptions.length = 0; handlers.clear(); fakeBus.emit.mockClear(); });

  it('a screen with commands and publishState announces handler presence and device state together', () => {
    render(<ScreenCommandReceiver wsConfig={{ commands: true, publishState: true, guardrails: { device: 'dev-1' }, commandTopics: ['screen-topic-x'] }} screenId="s" />);
    expect(topicsOf('command-handler-presence').length).toBeGreaterThan(0);
    expect(topicsOf('device-state').length).toBeGreaterThan(0);
    const last = subscriptions.at(-1).filter;
    expect([...last].sort()).toEqual(['homeline:dev-1', 'screen-topic-x', 'screen:dev-1']);
  });

  it('acks a command it hears', () => {
    render(<ScreenCommandReceiver wsConfig={{ commands: true, guardrails: { device: 'dev-1' } }} screenId="s" />);
    const { callback } = subscriptions.at(-1);
    callback({ type: 'command', command: 'queue', commandId: 'c-1', targetDevice: 'dev-1', params: { op: 'play-now', contentId: 'plex:1' } });
    expect(fakeBus.emit).toHaveBeenCalledWith('media:queue-op', expect.objectContaining({ commandId: 'c-1' }));
    // Not on receipt: the screen's handler answers once it has applied the load.
    expect(topicsOf('device-ack')).toHaveLength(0);
    fakeBus.emit('media:queue-op-applied', { op: 'play-now', commandId: 'c-1' });
    expect(topicsOf('device-ack')[0]).toMatchObject({ commandId: 'c-1', ok: true });
  });

  it('renders nothing, sends nothing and hears nothing without a device id', () => {
    const { container } = render(<ScreenCommandReceiver wsConfig={{ commands: true, publishState: true }} screenId="s" />);
    expect(container.firstChild).toBeNull();
    expect(wsService.send).not.toHaveBeenCalled();
    const { filter } = subscriptions.at(-1);
    expect(typeof filter === 'function' ? filter({ type: 'command' }) : filter).toSatisfy((v) => v === false || (Array.isArray(v) && v.length === 0));
  });

  it('hears and announces nothing when commands are off', () => {
    render(<ScreenCommandReceiver wsConfig={{ publishState: true, guardrails: { device: 'dev-1' } }} screenId="s" />);
    expect(topicsOf('command-handler-presence')).toEqual([]);
    expect(topicsOf('device-state').length).toBeGreaterThan(0);
  });
});
