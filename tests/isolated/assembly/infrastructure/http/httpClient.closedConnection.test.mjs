import { createServer } from 'node:http';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { httpClient } from '#backend/src/0_system/http/httpClient.mjs';

/** A server that keeps a connection open after its first answer, then hangs up on whatever comes next on it. */
let server;
let base;
let asked;
let hangUpAlways;

beforeEach(async () => {
  asked = [];
  hangUpAlways = false;
  const answered = new WeakSet();
  server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    if (hangUpAlways || answered.has(req.socket)) { req.socket.destroy(); return; }
    answered.add(req.socket);
    res.end('{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });

const usedConnection = async () => {
  await httpClient.get(`${base}/first`);
  await new Promise((resolve) => setImmediate(resolve)); // the connection goes back to be used again
};

it('a read sent on a connection the server had closed is asked once more on a new one', async () => {
  await usedConnection();
  const answer = await httpClient.get(`${base}/second`);
  expect(answer.data).toEqual({ ok: true });
  expect(asked).toEqual(['GET /first', 'GET /second', 'GET /second']);
});

it('a write is never sent twice', async () => {
  await usedConnection();
  await expect(httpClient.post(`${base}/second`, {})).rejects.toMatchObject({ code: 'ECONNRESET' });
  expect(asked).toEqual(['GET /first', 'POST /second']);
});

it('a server that hangs up on a new connection is not asked again', async () => {
  hangUpAlways = true;
  await expect(httpClient.get(`${base}/down`)).rejects.toMatchObject({ code: 'ECONNRESET' });
  expect(asked).toEqual(['GET /down']);
});
