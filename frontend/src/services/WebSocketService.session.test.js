// @vitest-environment dayside-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearToken, setToken } from '../lib/auth.js';
import { submitBrowserSession } from '../modules/Auth/browserEnrollment.js';
import { wsService } from './WebSocketService.js';

vi.mock('../lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({
  info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn(),
}) }) }));

const sockets = [];
const release = [];
class Socket {
  static CONNECTING = 0;
  static OPEN = 1;
  readyState = Socket.CONNECTING;
  close = vi.fn();
  send = vi.fn();
  constructor(url) { this.url = url; sockets.push(this); }
  open() { this.readyState = Socket.OPEN; this.onopen(); }
}

beforeEach(() => vi.stubGlobal('WebSocket', Socket));
afterEach(() => {
  wsService.disconnect();
  release.splice(0).forEach(unsubscribe => unsubscribe());
  sockets.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
});

function signIn(sessionId) {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, { headers: { 'X-Dayside-Session-Id': 'issued' } }))
    .mockResolvedValueOnce(Response.json({ householdId: 'home', sessionId })));
  return submitBrowserSession('/api/v1/auth/session', {}, 'home');
}

it('reopens a live socket on sign-in, keeping subscriptions but no earlier commands or credentials', () => {
  release.push(wsService.subscribe('ambient', vi.fn()));
  release.push(wsService.subscribeAuthorized({ topic: 'homeline-call:previous', credential: 'private' }, vi.fn()));
  wsService.send({ type: 'earlier-command' });
  setToken('new-session');
  expect(sockets).toHaveLength(2);
  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(sockets[0].onclose).toBeNull();
  expect(sockets[1].url).toBe(sockets[0].url);
  sockets[1].open();
  expect(sockets[1].send.mock.calls.map(([msg]) => JSON.parse(msg))).toEqual([
    { type: 'bus_command', action: 'subscribe', topics: ['ambient'] },
  ]);
  clearToken();
  expect(sockets[1].close).toHaveBeenCalledOnce();
  expect(sockets).toHaveLength(3);
});

it.each([true, false])('reconnects once after cookie verification with a prior token present = %s', async prior => {
  if (prior) setToken('previous');
  expect(sockets).toHaveLength(0);
  wsService.connect();
  sockets[0].open();
  await expect(signIn('other')).rejects.toMatchObject({ code: 'cookie_missing' });
  expect(sockets[0].close).not.toHaveBeenCalled();
  await signIn('issued');
  expect(sockets[0].close).toHaveBeenCalledOnce();
  expect(sockets).toHaveLength(2);
});

it('keeps the verified session even when the new socket cannot open', async () => {
  wsService.connect();
  sockets[0].open();
  vi.stubGlobal('WebSocket', class extends Socket {
    constructor() { throw new Error('Socket unavailable'); }
  });
  await expect(signIn('issued')).resolves.toMatchObject({ sessionId: 'issued' });
  expect(wsService.getStatus()).toMatchObject({ connecting: false, connected: false });
  expect(sockets[0].close).toHaveBeenCalledOnce();
});
