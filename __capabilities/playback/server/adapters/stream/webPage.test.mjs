// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mediaFormat, readLength, readPage } from './webPage.mjs';

const PAGE = 'https://films.example/watch/7';

describe('mediaFormat', () => {
  it.each([
    ['https://a.example/f.mp4', '', 'video'], ['https://a.example/f.mp3?x=1', undefined, 'audio'], ['https://a.example/f.JPG', '', 'image'],
    ['https://a.example/live.m3u8', 'application/octet-stream', 'hls_video'], ['https://a.example/x', 'application/vnd.apple.mpegurl', 'hls_video'],
    ['https://a.example/x', 'audio/mpeg', 'audio'], ['https://a.example/f.mp4', 'text/html; charset=utf-8', null],
    ['https://a.example/x.svg', 'image/svg+xml', null], ['https://a.example/page', '', null], ['nonsense', '', null],
  ])('%s as %s is %s', (url, type, format) => expect(mediaFormat(url, type)).toBe(format));
});

it.each([['PT1H2M3S', 3723], ['PT90S', 90], ['1:02:03', 3723], ['4:05', 245], ['12.4', 12], ['soon', null], ['', null], ['P', null]])('reads the length %s', (text, seconds) => {
  expect(readLength(text)).toBe(seconds);
});

describe('readPage', () => {
  it('reads what the page names as its own', () => {
    expect(readPage(`<head><title>Films</title><meta property="og:title" content="Garden &amp; tour">
      <meta content='/still.jpg' property='og:image'><meta property="og:video" content="https://cdn.example/a.mp4?x=1&amp;y=2">
      <meta property="og:site_name" content="Films Example"><link rel="shortcut icon" href="/icon.png"></head>`, PAGE)).toMatchObject({
      title: 'Garden & tour', covers: ['https://films.example/still.jpg'], declared: ['https://cdn.example/a.mp4?x=1&y=2'],
      author: 'Films Example', icons: ['https://films.example/icon.png'],
    });
  });

  it('an embed address is a player, not a recording', () => {
    expect(readPage('<meta property="og:video:type" content="text/html"><meta property="og:video" content="https://v.example/embed/7">', PAGE))
      .toMatchObject({ declared: [], recordings: [], hasPlayer: true });
  });

  it('one player with several files is one recording, relative to the page', () => {
    const page = readPage('<h1>My <b>film</b></h1><video poster="p.jpg" controls><source src="a.webm"><source src="a.mp4"></video>', PAGE);
    expect(page).toMatchObject({ title: 'My film', covers: ['https://films.example/watch/p.jpg'] });
    expect(page.recordings.map((r) => r.urls)).toEqual([['https://films.example/watch/a.webm', 'https://films.example/watch/a.mp4']]);
  });

  it('two players are two recordings; a moving background is none', () => {
    const page = readPage('<video muted loop autoplay src="/bg.mp4"></video><video controls title="One" src="/1.mp4"></video><video controls src="/2.mp4"></video>', PAGE);
    expect(page.recordings.map((r) => [r.title, r.urls[0]])).toEqual([['One', 'https://films.example/1.mp4'], [null, 'https://films.example/2.mp4']]);
  });

  it('reads schema.org, and joins it with the player of the same file', () => {
    const page = readPage(`<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["VideoObject"],"name":"Tour","contentUrl":"/a.mp4",
      "thumbnailUrl":["/t.jpg"],"duration":"PT2M","author":{"name":"Ada"}}]}</script><video src="/a.mp4" controls></video>`, PAGE);
    expect(page).toMatchObject({ title: 'Tour', author: 'Ada', durationSec: 120, covers: ['https://films.example/t.jpg'] });
    expect(page.recordings).toHaveLength(1);
  });

  it('a broken part spoils nothing else, and no address leaves the web', () => {
    expect(readPage(`<!-- <video src="/no.mp4"> --><script type="application/ld+json">{oops</script><script>var x='<video src="/no2.mp4">'</script>
      <video src="blob:https://films.example/1"></video><video src="javascript:alert(1)"></video><title>Still here</title>`, PAGE))
      .toMatchObject({ title: 'Still here', recordings: [], declared: [], hasPlayer: true });
  });

  it('hostile markup is read in a moment', () => {
    for (const piece of ['<!--', '<video ', '<a b="', "<script>", '<meta property=" ', '<h1>', '<title>', '<h1></h1>', '<video src="a.mp4">', '<meta property="og:image" content="x">', '<source src="a.mp4">', '< = = =', '{"@type":']) {
      const started = Date.now();
      readPage(piece.repeat(Math.floor(1_000_000 / piece.length)), PAGE);
      expect(Date.now() - started, piece).toBeLessThan(1500);
    }
  });
});
