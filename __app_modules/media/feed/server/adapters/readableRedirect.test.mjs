import dns from 'node:dns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebContentAdapter } from './WebContentAdapter.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const words = 'The committee met on Tuesday and agreed to repair the footbridge before winter arrives. '.repeat(12);
const page = `<html><head><title>Footbridge repairs</title></head><body><article><h1>Footbridge repairs</h1><p>${words}</p><p>${words}</p></article></body></html>`;

describe('readable content fetching', () => {
  let asked;
  let answer;

  beforeEach(() => {
    asked = [];
    vi.spyOn(dns.promises, 'lookup').mockImplementation(async (name) => (name === 'intranet.example'
      ? [{ address: '192.168.1.20', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]));
    // Behaves as fetch does: follows redirects itself unless told not to.
    vi.stubGlobal('fetch', vi.fn(async function fake(input, init = {}) {
      const url = String(input);
      asked.push(url);
      const res = answer(url);
      const location = res.headers.get('location');
      if (location && init.redirect !== 'manual') return fake(new URL(location, url).href, init);
      return res;
    }));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  const redirect = to => new Response(null, { status: 302, headers: { location: to } });
  const html = () => new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });

  it.each(['http://127.0.0.1:3111/secret', 'http://192.168.1.20/admin', 'http://intranet.example/'])(
    'never follows a redirect to %s', async (target) => {
      answer = url => (url.startsWith('https://public.example') ? redirect(target) : html());
      await expect(new WebContentAdapter({ logger, httpClient: {} })
        .extractReadableContent('https://public.example/story')).rejects.toThrow(/Blocked address/);
      expect(asked).not.toContain(target);
    });

  it('still reads an article behind a public redirect', async () => {
    answer = url => (url.endsWith('/short') ? redirect('https://public.example/story') : html());
    const result = await new WebContentAdapter({ logger, httpClient: {} })
      .extractReadableContent('https://public.example/short');
    expect(result.title).toBe('Footbridge repairs');
    expect(result.content).toContain('footbridge');
  });

  it('decodes a page in the character set it declares', async () => {
    const latin = Buffer.from(page.replaceAll('Footbridge repairs', 'Café repairs'), 'latin1');
    answer = () => new Response(latin, { status: 200, headers: { 'content-type': 'text/html; charset=iso-8859-1' } });
    const result = await new WebContentAdapter({ logger, httpClient: {} })
      .extractReadableContent('https://public.example/latin');
    expect(result.title).toBe('Café repairs');
  });
});
