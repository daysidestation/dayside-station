// @vitest-environment dayside-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

// The real socket service on a fake socket: what matters is what arrives, and in which order.
let sockets;
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  readyState = FakeSocket.CONNECTING; sent = [];
  constructor() { sockets.push(this); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.drop(); }
  open() { this.readyState = FakeSocket.OPEN; this.onopen(); }
  drop() { this.readyState = FakeSocket.CLOSED; this.onclose?.({ code: 1006 }); }
}
const reports = () => sockets.at(-1).sent.filter(({ type }) => type === 'screen.presence').map(({ active }) => active);
const comesBack = async () => {
  const before = sockets.length;
  while (sockets.length === before) await vi.advanceTimersByTimeAsync(1_000);
  sockets.at(-1).open();
};

let wsService, useScreenPresencePublisher;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal('WebSocket', FakeSocket);
  sockets = [];
  ({ wsService } = await import('../../../../frontend/src/services/WebSocketService.js'));
  ({ useScreenPresencePublisher } = await import('./useScreenPresencePublisher.js'));
  wsService.connect();
});
afterEach(() => { wsService.disconnect(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const mount = active => renderHook(props => useScreenPresencePublisher({ deviceId: 'tv', ...props }), { initialProps: { active } });

it('says once that it is idle, and once more each time the socket comes back', async () => {
  sockets[0].open();
  const { unmount } = mount(false);
  wsService._notifyStatusListeners();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reports()).toEqual([false]);
  for (let times = 0; times < 2; times += 1) {
    sockets.at(-1).drop();
    await comesBack();
    wsService._notifyStatusListeners();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reports()).toEqual([false]);
  }
  unmount();
  sockets.at(-1).drop();
  await comesBack();
  expect(reports()).toEqual([]);
});

it('says once what it shows when it was there before the socket', () => {
  mount(false);
  sockets[0].open();
  expect(reports()).toEqual([false]);
});

it('says only what it shows now after an absence, and nothing older behind it', async () => {
  sockets[0].open();
  const { rerender } = mount(true);
  sockets[0].drop();
  rerender({ active: false });
  rerender({ active: true });
  rerender({ active: false });
  await comesBack();
  expect(reports()).toEqual([false]);
});
