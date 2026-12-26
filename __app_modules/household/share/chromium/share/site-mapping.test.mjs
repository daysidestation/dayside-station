// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { applyMapping, joinSites, mapped, matchSite, parseMapping, readPage, splitSites } from './site-mapping.js';
import { templates } from './site-templates.js';
import { sharePath } from './index.js';

const photo = 'site: photos.example.net/*photos/{id}\nplay: immich:{id}';
const film = `# mine
site: my.example/watch/*
read:
  file:
    - video @src
    - video source @src
  name: h1
play:
  - url:{file}
  - url:{page}
title: "{name}"
cover: /covers/{name}.jpg`;
const page = html => { document.body.innerHTML = html; };
const share = (text, url, html) => {
  const mapping = parseMapping(text);
  if (html !== undefined) page(html);
  return applyMapping(mapping, url, html === undefined ? null : readPage(mapping.read))?.share;
};

describe('the site a mapping is for', () => {
  it.each([
    ['photos.example.net/*photos/{id}', 'https://photos.example.net/photos/a-1', { id: 'a-1' }],
    ['photos.example.net/*photos/{id}', 'https://photos.example.net/albums/9/photos/a-1?at=3#x', { id: 'a-1' }],
    ['photos.example.net/*photos/{id}', 'https://photos.example.net/photos/a-1/edit', null],
    ['photos.example.net/*photos/{id}', 'https://evil.example/photos.example.net/photos/a-1', null],
    ['photos.example.net/*photos/{id}', 'https://photos.example.net.evil.example/photos/a-1', null],
    ['a.example', 'https://a.example/', {}],
    ['a.example', 'https://a.example/x', {}],
    ['a.example:8443/{id}', 'https://a.example:8443/caf%C3%A9', { id: 'café' }],
    ['a.example:8443/{id}', 'https://a.example/x', null],
    ['a.example/w?v={id}*', 'https://a.example/w?v=1&t=2', { id: '1' }],
    ['a.example/{a}-{b}', 'https://a.example/x-y-z', { a: 'x-y', b: 'z' }],
    ['a.example/a.b', 'https://a.example/axb', null],
  ])('%s on %s', (site, url, parts) => {
    const found = matchSite(parseMapping(`site: ${site}\nplay: url:{page}`), url);
    expect(found).toEqual(parts && { page: url, ...parts });
  });
});

describe('what it makes of a page', () => {
  it('an id from the address', () => expect(share(photo, 'https://photos.example.net/photos/a1')).toEqual({ url: 'https://photos.example.net/photos/a1', play: ['immich:a1'], missed: [] }));

  it('values from the page, each from its first choice that has one, addresses made whole', () => {
    expect(share(film, 'https://my.example/watch/1', '<h1> One\n film </h1><video><source src="../f/1.mp4"></video>')).toEqual({
      url: 'https://my.example/watch/1', play: ['url:https://my.example/f/1.mp4', 'url:https://my.example/watch/1'], name: 'One film', cover: 'https://my.example/covers/One%20film.jpg', missed: [] });
  });

  it('a value that is gone spoils nothing else, and is named', () => {
    expect(share(film, 'https://my.example/watch/1', '<video src="/1.mp4"></video>')).toMatchObject({ play: ['url:https://my.example/1.mp4', 'url:https://my.example/watch/1'], missed: ['title', 'cover'] });
    expect(share(film, 'https://my.example/watch/1', '<h1>One</h1>')).toMatchObject({ play: ['url:https://my.example/watch/1'], name: 'One', missed: [] });
    expect(share(film.replace('  - url:{page}\n', ''), 'https://my.example/watch/1', '<h1>One</h1>')).toMatchObject({ play: [], name: 'One', missed: ['play'] });
  });

  it('several recordings are never guessed between; two files of one are', () => {
    expect(share(film, 'https://my.example/watch/1', '<video src="/1.mp4"></video><video src="/2.mp4"></video>')).toMatchObject({ play: ['url:https://my.example/watch/1'] });
    expect(share(film, 'https://my.example/watch/1', '<video><source src="/1.mp4"><source src="/1.webm"></video>').play[0]).toBe('url:https://my.example/1.mp4');
  });

  it('a page that is not open to read is no failure', () => expect(share(film, 'https://my.example/watch/1')).toEqual({ url: 'https://my.example/watch/1', play: ['url:https://my.example/watch/1'], missed: [] }));

  it.each(['blob:https://my.example/1', 'javascript:alert(1)', 'data:video/mp4;base64,AA', 'file:///etc/passwd'])('never an address of another kind: %s', src => {
    expect(share(film, 'https://my.example/watch/1', `<video src="${src}"></video>`).play).toEqual(['url:https://my.example/watch/1']);
  });

  it('page text stays text', () => {
    expect(share('site: a.example/*\nread:\n  t: h1\nplay: immich:{t}\ntitle: "{t}"', 'https://a.example/1', '<h1>&lt;b&gt; {page} x</h1>')).toMatchObject({ play: [], name: '<b> {page} x', missed: ['play'] });
  });
});

it.each([
  ['', 1, /which site/], ['site: a.example/{id}\n\n', 2, /what to play/],
  ['site: a.example\nplay: {page}', 2, /start with what plays it/], ['site: a.example\nplay: url:{nope}', 2, /nothing is called “nope”. You can use \{page\}/],
  ['site: a.example\nplay: url:{page}\nscript: x', 3, /not one of/], ['site: a.example\nplay: url:{page}\n  stray: x', 3, /does not belong/],
  ['site: a.example\n???', 2, /name: value/], ['site: /x\nplay: url:{page}', 1, /address/], ['site: a.example/{a}{b}\nplay: url:{page}', 1, /between/],
  ['site: a.example/**\nplay: url:{page}', 1, /between/], ['site: a.example\nread:\n  x: "[["\nplay: url:{x}', 3, /selector/],
  ['site: a.example\nread:\n  page: h1\nplay: url:{page}', 3, /always/], ['site: a.example\nplay: url:{page}\nplay: url:{page}', 3, /twice/],
])('a mistake names its line: %j', (text, line, message) => {
  const check = selector => { try { document.querySelector(selector); return true; } catch { return false; } };
  let error;
  try { parseMapping(text, check); } catch (thrown) { error = thrown; }
  expect(error).toMatchObject({ line, message: expect.stringMatching(message) });
});

it('an address made to be slow is not', () => {
  const mapping = parseMapping('site: a.example/*a{y}a*a*a*b{x}\nplay: url:{page}');
  const began = performance.now();
  matchSite(mapping, 'https://a.example/' + 'a'.repeat(2000));
  expect(performance.now() - began).toBeLessThan(1000);
});

it('export and import carry the same text', () => expect(splitSites(joinSites([photo, film]))).toEqual([photo, film]));

it('the first mapping that fits is used; a broken one is passed over; Chrome refusing the page costs only what was on it', async () => {
  const browser = { storage: { local: { get: async () => ({ sites: ['broken', photo, film] }) } }, scripting: { executeScript: vi.fn(async () => { throw new Error('no access'); }) } };
  expect((await mapped(browser, 'https://photos.example.net/photos/1', 5)).play).toEqual(['immich:1']);
  expect(browser.scripting.executeScript).not.toHaveBeenCalled();
  expect(await mapped(browser, 'https://my.example/watch/1', 5)).toMatchObject({ play: ['url:https://my.example/watch/1'], missed: ['title', 'cover'] });
  expect(await mapped(browser, 'https://other.example/', 5)).toEqual({});
});

it('the share address carries it all, and nothing that is missing', () => {
  const params = new URLSearchParams(sharePath({ url: 'https://a.example/', title: ' Tab ', play: ['immich:1', 'url:https://a.example/?a=1&b=2'], name: 'N', missed: ['cover'] }).slice(7));
  expect([...params]).toEqual([['url', 'https://a.example/'], ['title', 'Tab'], ['name', 'N'], ['missed', 'cover'], ['play', 'immich:1'], ['play', 'url:https://a.example/?a=1&b=2']]);
});

it('a site that keeps films, songs and covers on another host needs only its address', () => {
  const text = `site: music.example/opus/{opus}/play/{id}
play:
  - url:https://media.music.example/video/{id}.mp4
  - url:https://media.music.example/audio/{id}.mp3
cover: https://media.music.example/cover/OPUS_{opus}.jpg
author: A. Composer`;
  expect(share(text, 'https://music.example/opus/75/play/28a1')).toEqual({ url: 'https://music.example/opus/75/play/28a1', missed: [], author: 'A. Composer',
    play: ['url:https://media.music.example/video/28a1.mp4', 'url:https://media.music.example/audio/28a1.mp3'], cover: 'https://media.music.example/cover/OPUS_75.jpg' });
  expect(share(text, 'https://music.example/opus/75')).toBeUndefined();
});

describe('templates', () => {
  const made = (id, answer) => templates.find(t => t.id === id).make(answer);
  it.each([
    ['immich', 'photos.example.net', 'https://photos.example.net/albums/2/photos/a1', ['immich:a1']],
    ['immich', 'http://10.1.1.1:2283/', 'http://10.1.1.1:2283/photos/a1', ['immich:a1']],
    ['plex', 'https://app.plex.tv/desktop/#!/server/abc123/details?key=%2Flibrary%2Fmetadata%2F5&context=x', 'https://app.plex.tv/desktop/#!/server/abc123/details?key=%2Flibrary%2Fmetadata%2F77&context=y', ['plex:77']],
    ['jellyfin', 'https://jf.example/web/', 'https://jf.example/web/#/details?id=f00&serverId=1', ['url:https://jf.example/Videos/f00/stream?static=true']],
  ])('%s', (id, answer, url, play) => expect(share(made(id, answer), url).play).toEqual(play));
  it('someone else’s Plex is not yours', () => {
    const text = made('plex', 'https://app.plex.tv/desktop/#!/server/mine/details?key=%2Flibrary%2Fmetadata%2F5');
    expect(share(text, 'https://app.plex.tv/desktop/#!/server/theirs/details?key=%2Flibrary%2Fmetadata%2F5')).toBeUndefined();
    expect(made('plex', 'app.plex.tv')).toBeNull();
  });
  it.each(['immich', 'jellyfin'])('a page of some other site is not a %s address', id => {
    expect(made(id, 'https://videos.example.org/watch/first-steps')).toBeNull();
    expect(made(id, 'videos.example.org')).toContain('site: videos.example.org/');
  });
  it('a page with a video reads all three', () => {
    document.head.innerHTML = '<meta property="og:image" content="/c.jpg">';
    expect(share(made('video', 'my.example/watch/one'), 'https://my.example/watch/two', '<h1>Two</h1><video src="/2.mp4"></video>')).toEqual({ url: 'https://my.example/watch/two', play: ['url:https://my.example/2.mp4'], name: 'Two', cover: 'https://my.example/c.jpg', missed: [] });
  });
  it('each is a mapping whatever the address', () => templates.filter(t => t.id !== 'plex').forEach(t => expect(() => parseMapping(t.make('a.example'))).not.toThrow()));
});
