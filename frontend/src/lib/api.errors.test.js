// @vitest-environment dayside-dom
// What a failed call throws. A proxy that answers 502 while the backend
// restarts sends an HTML page; that page used to become the error message
// every ErrorState printed.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DaysideAPI, DaysideAPIText, daysideApiResponse } from './api.mjs';
import { noteFailure, noteSuccess, isUnavailable, __resetForTests } from './backendAvailability.mjs';

const logger = vi.hoisted(() => {
  const spy = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  spy.child = () => spy;
  return spy;
});
vi.mock('./logging/Logger.js', () => ({ default: () => logger, getLogger: () => logger }));
// The real episode, with its two reporting calls observable.
vi.mock('./backendAvailability.mjs', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, noteFailure: vi.fn(actual.noteFailure), noteSuccess: vi.fn(actual.noteSuccess) };
});
const logged = event => ['debug', 'info', 'warn', 'error']
  .filter(level => logger[level].mock.calls.some(([name]) => name === event));

const response = ({ status = 200, statusText = 'OK', body = '', json } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText,
  redirected: false,
  text: async () => body,
  json: json || (async () => JSON.parse(body)),
});

const NGINX_502 = '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>';

describe('DaysideAPI failures', () => {
  let fetchMock;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const failure = async () => DaysideAPI('api/v1/health/day?date=2026-09-25').then(() => null, err => err);

  it('a proxy 502 page is transient and never lands in the message', async () => {
    fetchMock.mockResolvedValue(response({ status: 502, statusText: 'Bad Gateway', body: NGINX_502 }));
    const err = await failure();
    expect(err.message).toBe('HTTP 502: Bad Gateway');
    expect(err.status).toBe(502);
    expect(err.transient).toBe(true);
  });

  it('a text request also says which status refused it', async () => {
    fetchMock.mockResolvedValue(response({ status: 404, statusText: 'Not Found' }));
    await expect(DaysideAPIText('api/v1/starter-library/assets/a')).rejects.toMatchObject({ status: 404, message: 'HTTP 404: Not Found' });
  });

  it.each([503, 504])('%i is transient', async status => {
    fetchMock.mockResolvedValue(response({ status, statusText: 'Unavailable', body: '' }));
    expect((await failure()).transient).toBe(true);
  });

  it('keeps a JSON error body in the message, where callers parse it', async () => {
    fetchMock.mockResolvedValue(response({ status: 409, statusText: 'Conflict', body: '{"error":"stale revision"}' }));
    const err = await failure();
    expect(err.message).toBe('HTTP 409: Conflict - {"error":"stale revision"}');
    expect(err.transient).toBe(false);
  });

  it('attaches a JSON error body as `body`, leaving the message as it was', async () => {
    fetchMock.mockResolvedValue(response({ status: 402, statusText: 'Payment Required', body: '{"code":"PASS_UNAFFORDABLE","shortfall":2}' }));
    const err = await failure();
    expect(err.body).toEqual({ code: 'PASS_UNAFFORDABLE', shortfall: 2 });
    expect(err.message).toBe('HTTP 402: Payment Required - {"code":"PASS_UNAFFORDABLE","shortfall":2}');
  });

  it('leaves a large JSON body off `error.body`, so a logged error stays small', async () => {
    const big = JSON.stringify({ code: 'X', detail: 'y'.repeat(5000) });
    fetchMock.mockResolvedValue(response({ status: 400, statusText: 'Bad Request', body: big }));
    expect((await failure()).body).toBeUndefined();
  });

  it('leaves `body` unset when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue(response({ status: 502, statusText: 'Bad Gateway', body: NGINX_502 }));
    expect((await failure()).body).toBeUndefined();
    fetchMock.mockResolvedValue(response({ status: 500, statusText: 'Internal Server Error', body: 'plain words' }));
    expect((await failure()).body).toBeUndefined();
  });

  it('caps a long plain-text body', async () => {
    fetchMock.mockResolvedValue(response({ status: 500, statusText: 'Internal Server Error', body: 'x'.repeat(5000) }));
    expect((await failure()).message.length).toBeLessThan(400);
  });

  it('logs the address without its query, which can say what somebody was looking at', async () => {
    fetchMock.mockResolvedValue(response({ status: 400, body: '{"error":"no"}' }));
    await DaysideAPI('api/v1/media/some?title=plex:1#3').catch(() => {});
    fetchMock.mockResolvedValue(response({ status: 200, body: 'no JSON' }));
    await DaysideAPI('api/v1/media/some?title=plex:1#3').catch(() => {});
    const said = (level, event) => logger[level].mock.calls.findLast(([name]) => name === event)[1].path;
    expect([said('error', 'api.response.error'), said('warn', 'api.response.unreadable')]).toEqual(Array(2).fill('api/v1/media/some'));
  });

  it('refuses invalid request bodies before fetch without claiming a transient failure', async () => {
    const data = { value: 1n };
    const error = await DaysideAPI('api/v1/example', data, 'POST').catch(err => err);
    expect(error).toBeInstanceOf(TypeError);
    expect(error.transient).toBeUndefined();
    await expect(daysideApiResponse('api/v1/example', { method: 'POST', data })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a cookie-authenticated request when local storage is unavailable', async () => {
    vi.stubGlobal('localStorage', { getItem() { throw new DOMException('Denied', 'SecurityError'); } });
    const reply = response({ status: 409 });
    fetchMock.mockResolvedValue(reply);
    expect(await daysideApiResponse('/api/v1/example')).toBe(reply);
    const { headers } = fetchMock.mock.calls[0][1];
    expect(headers.Authorization).toBeUndefined();
    expect(headers['X-Dayside-Device']).toBeTruthy();
  });

  it('a dropped connection is transient', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await failure();
    expect(err.transient).toBe(true);
    expect(err.message).toBe('Network error: Failed to fetch');
  });

  it('an abort stays an abort', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    fetchMock.mockRejectedValue(abort);
    expect(await failure()).toBe(abort);
  });

  it.each([200, 409])('preserves cancellation while reading the HTTP %i response body', async status => {
    const controller = new AbortController();
    const { signal } = controller;
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    const body = new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"unfinished":'));
        signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
      },
    });
    const reply = new Response(body, { status });
    fetchMock.mockResolvedValue(reply);

    const request = DaysideAPI('api/v1/example', {}, 'GET', { signal });
    const canceled = expect(request).rejects.toBe(abort);
    await expect.poll(() => reply.bodyUsed).toBe(true);
    controller.abort(abort);
    await canceled;
  });

  it('a 200 that is not JSON says so instead of a parser error', async () => {
    fetchMock.mockResolvedValue(response({ body: '<!doctype html><html></html>' }));
    const err = await failure();
    expect(err.message).toBe('Unreadable response (HTTP 200)');
    expect(err.restart).toBe(false);
    expect(err.status).toBe(200);
  });
});

describe('DaysideAPI and the server-restart episode', () => {
  let fetchMock;
  beforeEach(() => {
    __resetForTests();
    vi.clearAllMocks();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const call = path => DaysideAPI(path).then(value => value, err => err);
  const down = () => fetchMock.mockResolvedValue(response({ status: 502, statusText: 'Bad Gateway', body: NGINX_502 }));

  it.each([502, 503, 504])('a %i does not log api.response.error; it notes a failure', async status => {
    fetchMock.mockResolvedValue(response({ status, statusText: 'Unavailable' }));
    const err = await call('/api/v1/health/day?date=2026-09-25');
    expect(err.transient).toBe(true);
    expect(err.restart).toBe(true);
    expect(logged('api.response.error')).toEqual([]);
    expect(noteFailure).toHaveBeenCalledTimes(1);
    expect(noteFailure).toHaveBeenCalledWith({ path: 'api/v1/health/day', status });
  });

  it('a network failure does not log api.network.error; it notes a failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await call('api/v1/health/day?date=2026-09-25');
    expect(err.transient).toBe(true);
    expect(err.restart).toBe(true);
    expect(logged('api.network.error')).toEqual([]);
    expect(noteFailure).toHaveBeenCalledTimes(1);
    expect(noteFailure).toHaveBeenCalledWith({ path: 'api/v1/health/day', network: true });
  });

  const upstream = '{"error":"upstream unavailable"}';

  it('a proxy HTML page is a restart', async () => {
    down();
    const err = await call('api/v1/example');
    expect(err.restart).toBe(true);
    expect(noteFailure).toHaveBeenCalledTimes(1);
    expect(logged('api.response.error')).toEqual([]);
  });

  it.each([
    [502, upstream],
    [503, upstream],
    [504, upstream],
    [503, JSON.stringify({ error: 'upstream unavailable', detail: 'y'.repeat(5000) })],
    [503, 'upstream unavailable'],
  ])('an app-answered %i is logged at warn and is not a restart', async (status, body) => {
    fetchMock.mockResolvedValue(response({ status, statusText: 'Unavailable', body }));
    const err = await call('api/v1/example');
    expect(logged('api.response.error')).toEqual(['warn']);
    expect(noteFailure).not.toHaveBeenCalled();
    expect(noteSuccess).not.toHaveBeenCalled();
    expect(isUnavailable()).toBe(false);
    expect(err.transient).toBe(true);
    expect(err.restart).toBe(false);
  });

  it('an app-answered 503 keeps its parsed body', async () => {
    fetchMock.mockResolvedValue(response({ status: 503, statusText: 'Unavailable', body: upstream }));
    expect((await call('api/v1/example')).body).toEqual({ error: 'upstream unavailable' });
  });

  it('an app-answered 503 during an open episode leaves it open', async () => {
    down();
    await call('api/v1/health/day');
    vi.clearAllMocks();
    fetchMock.mockResolvedValue(response({ status: 503, statusText: 'Unavailable', body: upstream }));
    await call('api/v1/example');
    expect(noteFailure).not.toHaveBeenCalled();
    expect(noteSuccess).not.toHaveBeenCalled();
    expect(isUnavailable()).toBe(true);
  });

  it('a refusal is not a restart', async () => {
    fetchMock.mockResolvedValue(response({ status: 404, statusText: 'Not Found' }));
    expect((await call('api/v1/example')).restart).toBe(false);
  });

  it('an abort is never reported', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'));
    await call('api/v1/example');
    expect(noteFailure).not.toHaveBeenCalled();
    expect(noteSuccess).not.toHaveBeenCalled();
  });

  it.each([404, 500])('a %i during an open episode still logs at error and leaves the episode open', async status => {
    down();
    await call('api/v1/health/day');
    vi.clearAllMocks();
    fetchMock.mockResolvedValue(response({ status, statusText: 'Nope' }));
    const err = await call('api/v1/example');
    expect(err.transient).toBe(false);
    expect(logged('api.response.error')).toEqual(['error']);
    expect(noteFailure).not.toHaveBeenCalled();
    expect(noteSuccess).not.toHaveBeenCalled();
    expect(isUnavailable()).toBe(true);
  });

  it.each([
    ['a 200', { body: '{"ok":true}' }],
    ['a 204', { status: 204, statusText: 'No Content' }],
    ['an unreadable 200', { body: '<!doctype html>' }],
  ])('%s calls noteSuccess and closes the episode', async (_label, reply) => {
    down();
    await call('api/v1/health/day');
    expect(isUnavailable()).toBe(true);
    fetchMock.mockResolvedValue(response(reply));
    await call('api/v1/example');
    expect(noteSuccess).toHaveBeenCalledTimes(1);
    expect(isUnavailable()).toBe(false);
  });
});
