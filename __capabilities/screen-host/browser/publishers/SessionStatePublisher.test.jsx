import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({
  wsService: { send: vi.fn() },
}));

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { SessionStatePublisher } from './SessionStatePublisher.jsx';

describe('SessionStatePublisher (standalone)', () => {
  beforeEach(() => wsService.send.mockClear());

  it('publishes initial device-state when deviceId is present', () => {
    render(<SessionStatePublisher deviceId="tv-1" />);
    const initialCalls = wsService.send.mock.calls.filter(
      ([m]) => m?.topic === 'device-state' && m.reason === 'initial',
    );
    expect(initialCalls.length).toBeGreaterThanOrEqual(1);
    expect(initialCalls[0][0].deviceId).toBe('tv-1');
  });

  it('renders nothing and publishes nothing when deviceId is missing', () => {
    const { container } = render(<SessionStatePublisher />);
    expect(container.firstChild).toBeNull();
    const stateCalls = wsService.send.mock.calls.filter(
      ([m]) => m?.topic === 'device-state',
    );
    expect(stateCalls.length).toBe(0);
  });

  it('reports each queue row with its words and picture shape, and only the current item with its relations', () => {
    const terms = { unit: 'track' }, relations = { tree: [], credits: [] }, art = { url: '/a', shape: 'square' };
    const item = { contentId: 'plex:1', format: 'audio', terms, relations, art };
    const source = { subscribe: () => () => {}, getSnapshot: () => ({ sessionId: 's', state: 'playing', position: 0, currentItem: item,
      queue: { items: [{ queueItemId: 'q1', ...item }], currentIndex: 0, upNextCount: 0 }, config: {}, meta: {} }) };
    render(<SessionStatePublisher deviceId="tv-1" source={source} />);
    const { snapshot } = wsService.send.mock.calls.find(([m]) => m?.topic === 'device-state')[0];
    expect(snapshot.currentItem).toEqual(item);
    expect(snapshot.queue.items[0]).toEqual({ queueItemId: 'q1', contentId: 'plex:1', format: 'audio', terms, art: { shape: 'square' } });
  });
});
