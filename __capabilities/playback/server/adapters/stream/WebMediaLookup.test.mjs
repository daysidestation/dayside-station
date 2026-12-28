// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMediaLookup, shortTitle } from './WebMediaLookup.mjs';
import { WebMediaContentSource } from './WebMediaContentSource.mjs';
import { webMediaAddress, webMediaId } from '../../domain/webMediaId.mjs';

const PAGE = 'https://films.example/watch/7';
const html = (body) => ({ type: 'text/html', body });
let web; let now; let probe; let frame; let lookup; let asked;

beforeEach(() => {
  web = {}; now = 1_000_000; asked = [];
  probe = vi.fn(async () => { throw new Error('Unsupported URL'); });
  frame = vi.fn(async () => null);
  lookup = new WebMediaLookup({
    probe: (...args) => probe(...args), frame: (...args) => frame(...args), clock: () => now,
    logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn() },
    open: async (url) => {
      asked.push(url);
      if (/^https?:\/\/10\./.test(url)) throw new Error('Blocked address (reserved/private range): ' + url);
      const it = web[url];
      if (it?.never) return new Promise(() => {});
      return { url, response: new Response(it?.body ?? '', { status: it ? 200 : 404, headers: { 'content-type': it?.type ?? 'text/html' } }) };
    },
  });
});

describe('what plays', () => {
  it.each([['f.mp4', 'video/mp4', 'video'], ['f.mp3', 'audio/mpeg', 'audio'], ['f.jpg', 'image/jpeg', 'image'], ['f.m3u8', 'application/vnd.apple.mpegurl', 'hls_video']])('the file %s itself', async (name, type, format) => {
    const url = 'https://files.example/My_' + name;
    web[url] = { type };
    expect(await lookup.find(url)).toMatchObject({ kind: 'media', via: 'file', format, mediaUrl: url, title: null, guess: 'My f' });
    expect(probe).not.toHaveBeenCalled();
  });

  it('a page: its own recording, then its player when that is dead', async () => {
    web[PAGE] = html('<title>Tour</title><meta property="og:video" content="/gone.mp4"><video controls src="/here.mp4"></video>');
    web['https://films.example/here.mp4'] = { type: 'video/mp4' };
    expect(await lookup.find(PAGE)).toMatchObject({ via: 'player', mediaUrl: 'https://films.example/here.mp4', title: 'Tour' });
  });

  it('plays with no title, no cover and no length', async () => {
    web[PAGE] = html('<video controls src="/v/one.mp4"></video>');
    web['https://films.example/v/one.mp4'] = { type: 'video/mp4' };
    const found = await lookup.find(PAGE);
    expect(found).toMatchObject({ kind: 'media', title: null, guess: 'one', durationSec: null });
    expect(await lookup.cover(PAGE)).toEqual({ cover: null, settled: true });
  });

  it('several and nothing to tell them apart: all of them, never one', async () => {
    web[PAGE] = html('<title>Clips</title><video controls title="One" src="/1.mp4"></video><video controls src="/two_b.mp4"></video>');
    expect(await lookup.find(PAGE)).toEqual({ kind: 'several', title: 'Clips', choices: [
      { url: 'https://films.example/1.mp4', title: 'One', cover: null }, { url: 'https://films.example/two_b.mp4', title: 'two b', cover: null }] });
  });

  it('yt-dlp answers for a site it knows, and for any page that has a player', async () => {
    probe.mockImplementation(async (url, { anySite }) => { if (!anySite) throw new Error('no'); return { url: 'https://cdn.example/m.m3u8', protocol: 'm3u8_native', title: null }; });
    web[PAGE] = html('<title>Tour</title><iframe src="https://p.example/embed/1"></iframe>');
    expect(await lookup.find(PAGE)).toMatchObject({ via: 'yt-dlp-any', format: 'hls_video', title: 'Tour' });
    web['https://news.example/a'] = html('<title>An article</title><p>Words');
    expect(await lookup.find('https://news.example/a')).toBeNull();
    expect(probe).toHaveBeenLastCalledWith('https://news.example/a', expect.objectContaining({ anySite: false }));
  });

  it('an ordinary page does not wait for a slow yt-dlp', async () => {
    vi.useFakeTimers();
    try {
      probe.mockReturnValue(new Promise(() => {}));
      web[PAGE] = html('<title>An article</title>');
      const answer = lookup.find(PAGE);
      await vi.advanceTimersByTimeAsync(6100);
      expect(await answer).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('a private address is refused, whatever yt-dlp would say', async () => {
    probe.mockResolvedValue({ url: 'http://10.0.0.1/cam' });
    expect(await lookup.find('http://10.0.0.1/')).toBeNull();
  });

  it('is one lookup for everyone who asks, and looks again when the media address has expired', async () => {
    web[PAGE] = html('<video controls src="/a.mp4"></video>');
    web['https://films.example/a.mp4'] = { type: 'video/mp4' };
    await Promise.all([lookup.find(PAGE), lookup.find(PAGE)]);
    expect(asked.filter((u) => u === PAGE)).toHaveLength(1);
    now += 5 * 60_000;
    delete web['https://films.example/a.mp4'];
    web[PAGE] = html('<video controls src="/b.mp4"></video>');
    web['https://films.example/b.mp4'] = { type: 'video/mp4' };
    expect((await lookup.find(PAGE)).mediaUrl).toBe('https://films.example/b.mp4');
  });
});

describe('the cover', () => {
  const page = (covers) => {
    web[PAGE] = html(covers.map((c) => `<meta property="og:image" content="${c}">`).join('') + '<link rel="icon" href="/icon.png"><video controls src="/a.mp4"></video>');
    web['https://films.example/a.mp4'] = { type: 'video/mp4' };
  };
  it('one that answers 404 gives way to the next', async () => {
    page(['/gone.jpg', '/good.jpg']);
    web['https://films.example/good.jpg'] = { type: 'image/jpeg' };
    expect(await lookup.cover(PAGE)).toEqual({ cover: 'https://films.example/good.jpg', settled: true });
  });
  it('then a frame of the video, then the icon', async () => {
    page([]);
    web['https://films.example/icon.png'] = { type: 'image/png' };
    frame.mockResolvedValueOnce('data:image/jpeg;base64,AA==');
    expect((await lookup.cover(PAGE)).cover).toBe('data:image/jpeg;base64,AA==');
    const other = PAGE + '?2';
    web[other] = web[PAGE];
    expect((await lookup.cover(other)).cover).toBe('https://films.example/icon.png');
  });
  it('a slow one holds nothing up', async () => {
    page(['/slow.jpg']);
    web['https://films.example/slow.jpg'] = { never: true };
    expect(await lookup.cover(PAGE, { waitMs: 5 })).toEqual({ cover: null, settled: false });
    const item = await new WebMediaContentSource({ lookup }).getItem(webMediaId(PAGE));
    expect(item).toMatchObject({ mediaType: 'video', thumbnail: null, mediaUrl: { kind: 'stream-proxy', sourceUrl: 'https://films.example/a.mp4' } });
  });
});

describe('the website a page is on', () => {
  const png = (body = 'icon') => ({ type: 'image/png', body });
  it('its own name and its largest icon, asked for once', async () => {
    web[PAGE] = html('<meta property="og:site_name" content="Film &amp; Co"><link rel="icon" sizes="16x16" href="/16.png"><link rel="apple-touch-icon" href="/big.png">');
    web['https://films.example/big.png'] = png(); web['https://films.example/16.png'] = png('small');
    const site = { name: 'Film & Co', icon: 'data:image/png;base64,' + Buffer.from('icon').toString('base64') };
    expect(await lookup.site(PAGE)).toEqual(site);
    expect(await lookup.site('https://films.example/other')).toEqual(site);
    expect(asked).toEqual([PAGE, 'https://films.example/big.png']);
  });
  it('else its host, and the usual icon address', async () => {
    web['https://www.films.example/7'] = html('<title>Tour</title><link rel="icon" href="/gone.png">');
    web['https://www.films.example/favicon.ico'] = { type: 'image/x-icon', body: 'i' };
    expect(await lookup.site('https://www.films.example/7')).toEqual({ name: 'films.example', icon: 'data:image/x-icon;base64,aQ==' });
  });
  it('a page for an icon, one too large, or no answer: the name alone', async () => {
    web['https://a.example/favicon.ico'] = html('<p>Not found</p>');
    web['https://b.example/favicon.ico'] = png('x'.repeat(100 * 1024 + 1));
    expect(await lookup.site('https://a.example/1')).toEqual({ name: 'a.example', icon: null });
    expect(await lookup.site('https://b.example/1')).toEqual({ name: 'b.example', icon: null });
    expect(await lookup.site('https://10.0.0.9/1')).toEqual({ name: '10.0.0.9', icon: null });
    expect(await lookup.site('nonsense')).toEqual({ name: null, icon: null });
  });
});

describe('url: ids', () => {
  it('are safe in a path, and read back however they were written', () => {
    expect(webMediaId(PAGE)).toMatch(/^url:[\w-]+$/);
    for (const id of [PAGE, 'url:' + PAGE, webMediaId(PAGE)]) expect(webMediaAddress(id)).toBe(PAGE);
    for (const id of ['url:file:///etc/passwd', 'url:', 'url:javascript:1']) expect(webMediaAddress(id)).toBeNull();
  });
  it('sent details win over found ones', async () => {
    web[PAGE] = html('<title>Found</title><video controls src="/a.mp4"></video>');
    web['https://films.example/a.mp4'] = { type: 'video/mp4' };
    const content = new WebMediaContentSource({ lookup });
    content.remember(PAGE, { title: 'Sent', durationSec: 9 });
    expect(await content.getItem(webMediaId(PAGE))).toMatchObject({ title: 'Sent', duration: 9 });
    content.remember(PAGE, { tabTitle: 'Tab' });
    expect((await content.getItem(webMediaId(PAGE))).title).toBe('Found');
  });
});

describe('a file that answers and will not play on the screen', () => {
  const mp4 = (...urls) => { for (const url of urls) web[url] = { type: 'video/mp4' }; };
  const sourceOf = (item) => item.mediaUrl.sourceUrl;

  it('gives way to the page’s next choice; after the last, the first comes back', async () => {
    web[PAGE] = html('<title>Tour</title><meta property="og:video" content="/odd.mp4"><video controls src="/plain.mp4"></video>');
    mp4('https://films.example/odd.mp4', 'https://films.example/plain.mp4');
    const content = new WebMediaContentSource({ lookup });
    const id = webMediaId(PAGE);
    expect(sourceOf(await content.getItem(id))).toBe('https://films.example/odd.mp4');
    expect(sourceOf(await content.getItem(id, { unplayable: true }))).toBe('https://films.example/plain.mp4');
    expect(sourceOf(await content.getItem(id))).toBe('https://films.example/plain.mp4');
    expect(sourceOf(await content.getItem(id, { unplayable: true }))).toBe('https://films.example/odd.mp4');
  });

  it('gives way to the choices sent after it, under the same id and with the sent details', async () => {
    const film = 'https://media.example/7.mp4'; const song = 'https://media.example/7.mp3';
    mp4(film);
    web[song] = { type: 'audio/mpeg' };
    const content = new WebMediaContentSource({ lookup });
    content.remember(film, { title: 'Sent', others: ['url:https://media.example/none.mp4', `url:${song}`, `url:${PAGE}`] });
    const next = await content.getItem(webMediaId(film), { unplayable: true });
    expect(next).toMatchObject({ id: webMediaId(film), title: 'Sent', mediaType: 'audio', mediaUrl: { sourceUrl: song } });
  });
});

describe('shortTitle', () => {
  it.each([
    ['33K views · 1K reactions | We are in the thick of it. But a lot of people have not noticed yet, and there is much more to say about it here. | Ann Example', 'Ann Example', 'We are in the thick of it.'],
    ['12 reactions | A short caption | Ann Example', 'Ann Example', 'A short caption'],
    ['1.2M views | Ann Example', 'Ann Example', 'Ann Example'],
    ['Tour of the house | Part 2', 'Ann Example', 'Tour of the house | Part 2'],
    ['word '.repeat(40).trim(), null, `${'word '.repeat(18).trim()}…`],
    ['', null, null], [null, null, null],
  ])('%s', (title, author, expected) => expect(shortTitle(title, author)).toBe(expected));
});
