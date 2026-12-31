import dns from 'node:dns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FetchAdminImageSource } from './FetchAdminImageSource.mjs';

const PNG = [0x89, 0x50, 0x4e, 0x47];
const answer = (body, init = {}) => new Response(body, { status: 200, headers: { 'content-type': 'image/png' }, ...init });

describe('FetchAdminImageSource', () => {
  let fetchMock;

  beforeEach(() => {
    vi.spyOn(dns.promises, 'lookup').mockImplementation(async () => [{ address: '93.184.216.34', family: 4 }]);
    fetchMock = vi.fn(async () => answer(Uint8Array.from(PNG)));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('buffers successful image responses', async () => {
    await expect(new FetchAdminImageSource().download('https://public.example/image')).resolves.toEqual({
      ok: true, status: 200, contentType: 'image/png', buffer: Buffer.from(PNG),
    });
  });

  it('does not consume a failed response body', async () => {
    const pull = vi.fn();
    fetchMock.mockResolvedValue(new Response(new ReadableStream({ pull }, { highWaterMark: 0 }),
      { status: 404, headers: { 'content-type': 'text/plain' } }));
    await expect(new FetchAdminImageSource().download('https://public.example/missing')).resolves.toEqual({
      ok: false, status: 404, contentType: 'text/plain', buffer: null,
    });
    expect(pull).not.toHaveBeenCalled();
  });

  it.each(['http://127.0.0.1:3111/api', 'http://192.168.1.20/cam.png', 'file:///etc/hosts'])(
    'does not ask %s', async (url) => {
      await expect(new FetchAdminImageSource().download(url)).resolves.toMatchObject({ ok: false, buffer: null });
      expect(fetchMock).not.toHaveBeenCalled();
    });

  it('does not follow a redirect into the household network', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/x.png' } }));
    await expect(new FetchAdminImageSource().download('https://public.example/r')).resolves.toMatchObject({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');
  });

  it('stops reading at the size cap', async () => {
    let sent = 0;
    fetchMock.mockResolvedValue(answer(new ReadableStream({
      pull(controller) { sent += 1; controller.enqueue(new Uint8Array(1024)); },
    })));
    await expect(new FetchAdminImageSource({ maxBytes: 4096 }).download('https://public.example/huge'))
      .resolves.toMatchObject({ ok: true, buffer: null, tooLarge: true });
    expect(sent).toBeLessThan(10);
  });

  it('gives up on a server that never answers', async () => {
    fetchMock.mockImplementation((url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await expect(new FetchAdminImageSource({ timeoutMs: 20 }).download('https://public.example/slow'))
      .resolves.toMatchObject({ ok: false, buffer: null });
  });
});
