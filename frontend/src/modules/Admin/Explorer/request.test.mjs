import { afterEach, expect, it, vi } from 'vitest';
import { selectOperation, sendExample, copyCurl } from './request.mjs';

afterEach(() => vi.unstubAllGlobals());

const path = '/api/v1/things/{id}';
const document = { paths: { [path]: { post: {
  operationId: 'things.update',
  parameters: [
    { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    { name: 'search', in: 'query', schema: { type: 'string' } },
    { name: 'If-Match', in: 'header', schema: { type: 'string' } },
    { name: 'Authorization', in: 'header', schema: { type: 'string' } },
  ],
  requestBody: { content: { 'application/json': {} } },
} } } };

it('prevents token forwarding and export', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const offOriginCalls = [];
  const fetcher = vi.fn(async (url, options) => {
    if (new URL(url).origin !== 'https://station.test') offOriginCalls.push(url);
    return new Response('{"ok":true}', { headers: {
      'Content-Type': 'application/json', 'X-Request-Id': 'request-1',
      'Set-Cookie': 'CANARY', 'Location': 'https://evil.test',
    } });
  });
  vi.stubGlobal('fetch', fetcher);
  const clipboard = { writeText: vi.fn() };
  vi.stubGlobal('navigator', { clipboard });
  const operation = selectOperation(document, path, 'post');
  const params = { id: 'a b', search: 'CANARY', 'If-Match': '"1"' };
  const body = { nested: { password: 'CANARY', arbitrary: 'CANARY' } };
  const result = await sendExample({ operation, params, body, token: 'CANARY' });
  const [url, fetchOptions] = fetcher.mock.calls[0];
  expect(url).toBe('https://station.test/api/v1/things/a%20b?search=CANARY');
  expect(fetchOptions.redirect).toBe('error');
  expect(fetchOptions.credentials).toBe('omit');
  expect(fetchOptions.headers.Authorization).toBe('Bearer CANARY');
  expect(result.headers).toEqual({ 'content-type': 'application/json', 'x-request-id': 'request-1' });
  expect(result.requestId).toBe('request-1');
  const curl = copyCurl(operation, params, body);
  await navigator.clipboard.writeText(curl);
  expect(clipboard.writeText).toHaveBeenCalledWith(curl);
  expect(curl).not.toMatch(/CANARY|Cookie|Assumption/i);

  for (const target of ['https://evil.test/api/v1/x', '//evil.test/api/v1/x', '/api/v1/%2e%2e/x']) {
    expect(() => selectOperation({ paths: { [target]: document.paths[path] } }, target, 'post')).toThrow();
  }
  for (const id of ['..', '%2e%2e', '%252f', 'a/b', 'a\\b']) {
    await expect(sendExample({ operation, params: { id }, token: 'CANARY' })).rejects.toThrow();
  }
  await expect(sendExample({ operation: { ...operation }, params, token: 'CANARY' })).rejects.toThrow();
  await expect(sendExample({ operation, params: { ...params, Authorization: 'CANARY' } })).rejects.toThrow();
  await expect(sendExample({ operation, params: { ...params, 'If-Match': 'x\r\nCookie: CANARY' } })).rejects.toThrow();
  await expect(sendExample({ operation, params, token: 'CANARY', handle: 'CANARY' })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);

  fetcher.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://evil.test' } }));
  await expect(sendExample({ operation, params, token: 'CANARY' })).rejects.toThrow('Request failed');
  expect(offOriginCalls).toHaveLength(0);
});

it('uses session credentials and honours cancellation', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const operation = selectOperation(document, path, 'post');
  const controller = new AbortController();
  await sendExample({ operation, params: { id: 'one' }, handle: 'opaque', signal: controller.signal });
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    credentials: 'same-origin', mode: 'same-origin', signal: controller.signal,
    headers: { 'X-Explorer-Assumption': 'opaque' },
  });
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBeUndefined();
  controller.abort();
  await expect(sendExample({ operation, params: { id: 'one' }, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('binds selected variants and snapshots catalog metadata', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const catalog = structuredClone(document);
  catalog.paths[path].post['x-dayside-iam'] = { variants: {
    read: { selector: { in: 'body', name: 'op', value: 'read' } },
    write: { selector: { in: 'body', name: 'op', value: 'write' } },
  } };
  const operation = selectOperation(catalog, path, 'post', 'read');
  expect(Object.isFrozen(operation)).toBe(true);
  expect(() => selectOperation(catalog, path, 'post', 'hidden')).toThrow();
  expect(() => selectOperation(catalog, path, 'get')).toThrow();
  await expect(sendExample({ operation, params: { id: 'one' }, body: { op: 'write' } })).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  await sendExample({ operation, params: { id: 'one' }, body: { op: 'read' } });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([{ token: 'CANARY' }, { handle: 'CANARY' }])('redacts decoded credentials in response keys and values', async credentials => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const payload = '{"nested":[{"prefix-\\u0043ANARY":"\\u0043ANARY","number":3,"ok":true,"null":null}],"plain":"CANARY"}';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(payload, { headers: { 'Content-Type': 'application/json' } })));
  const operation = selectOperation(document, path, 'post');
  const result = await sendExample({ operation, params: { id: 'one' }, ...credentials });
  expect(result.body).toEqual({
    nested: [{ 'prefix-[redacted]': '[redacted]', number: 3, ok: true, null: null }],
    plain: '[redacted]',
  });
  expect(JSON.stringify(result.body)).not.toContain('CANARY');
});

it('redacts credentials in non-JSON response text', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('echo CANARY')));
  const result = await sendExample({ operation: selectOperation(document, path, 'post'), params: { id: 'one' }, token: 'CANARY' });
  expect(result.body).toBe('echo [redacted]');
});

it.each(['/api/v1/things/*', '/api/v1/things/*splat', '/api/v1/things/{*splat}', '/api/v1/things/:id'])('never sends a literal wildcard or unresolved mount %s', async target => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const source = { paths: { [target]: { get: { operationId: 'things.get' } } } };
  expect(() => selectOperation(source, target, 'get')).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['get', 'head'])('allows the explicit build report %s and no other outside path', async method => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const report = { operationId: 'platform.build.' + method, 'x-dayside-iam': { variants: { '': { action: null, access: 'public' } } } };
  const source = { paths: { '/build.txt': { [method]: report, post: report }, '/other': { [method]: report } } };
  const operation = selectOperation(source, '/build.txt', method, '');
  await sendExample({ operation });
  expect(fetcher).toHaveBeenCalledWith('https://station.test/build.txt', expect.objectContaining({ method: method.toUpperCase(), credentials: 'same-origin' }));
  expect(() => selectOperation(source, '/build.txt', 'post', '')).toThrow();
  expect(() => selectOperation(source, '/other', method, '')).toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(['text/plain', 'multipart/form-data', 'application/octet-stream'])('does not expose a transport for %s bodies', type => {
  const source = structuredClone(document);
  source.paths[path].post.requestBody.content = { [type]: {} };
  expect(() => selectOperation(source, path, 'post')).toThrow();
});

it('keeps an optional playback session out of transport and export even when redacted', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://station.test' } });
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const target = '/api/v1/play/{source}';
  const model = { paths: { [target]: { get: {
    operationId: 'play.item.get',
    parameters: [
      { name: 'source', in: 'path', required: true },
      { name: 'session', in: 'query', example: '[redacted]' },
      { name: 'maxResolution', in: 'query', example: '720' },
    ],
  } } } };
  const operation = selectOperation(model, target, 'get');
  const params = { source: 'example:garden-tour', maxResolution: '720' };
  for (const session of ['[redacted]', 'invented-session-marker']) {
    await expect(sendExample({ operation, params: { ...params, session } })).rejects.toThrow();
    expect(() => copyCurl(operation, { ...params, session })).toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
  await sendExample({ operation, params });
  expect(fetcher.mock.calls[0][0]).toBe('https://station.test/api/v1/play/example%3Agarden-tour?maxResolution=720');
  expect(copyCurl(operation, params)).not.toContain('session');
});
