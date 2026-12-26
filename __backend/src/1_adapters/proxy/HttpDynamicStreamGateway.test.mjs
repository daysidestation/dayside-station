import { createServer } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { HttpDynamicStreamGateway } from './HttpDynamicStreamGateway.mjs';

let server;
afterEach(() => { server?.closeAllConnections(); server?.close(); });

/** A gateway whose upstream is a real local server: only a real body shows whether a limit cuts it. */
async function upstream(answer) {
  server = createServer(answer);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return new HttpDynamicStreamGateway({ connectMs: 100, fetchFn: (_url, options) => fetch(`http://127.0.0.1:${port}/`, options) });
}

it('plays a stream for longer than it waits for an answer', async () => {
  const gateway = await upstream((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.write('first ');
    setTimeout(() => res.end('last'), 300);
  });
  const { body } = await gateway.open({ sourceUrl: 'https://films.example.org/film.mp4' });
  expect(await new Response(body).text()).toBe('first last');
});

it('gives up on a server that never answers', async () => {
  const gateway = await upstream(() => {});
  await expect(gateway.open({ sourceUrl: 'https://films.example.org/film.mp4' })).rejects.toMatchObject({ name: 'TimeoutError', host: 'films.example.org' });
});

it('asks about every address on the way, so a redirect to a name that leads home is refused', async () => {
  const asked = [], fetched = [];
  const gateway = new HttpDynamicStreamGateway({
    checkUrl: async (url) => { asked.push(url); if (url.includes('home')) throw new Error('Blocked address'); },
    fetchFn: async (url) => { fetched.push(String(url)); return new Response(null, { status: 302, headers: { Location: 'https://home.example.org/film.mp4' } }); },
  });
  await expect(gateway.open({ sourceUrl: 'https://films.example.org/film.mp4' })).rejects.toThrow(/Blocked/);
  expect(asked).toEqual(['https://films.example.org/film.mp4', 'https://home.example.org/film.mp4']);
  expect(fetched).toEqual(['https://films.example.org/film.mp4']);
});
