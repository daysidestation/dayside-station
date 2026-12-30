import { expect, it } from 'vitest';
import { hasScreens, knownSite } from './known-sites.js';

it.each([
  'https://www.youtube.com/watch?v=amlOe66kYTw', 'https://m.youtube.com/shorts/amlOe66kYTw', 'https://www.youtube.com/@channel',
  'https://youtu.be/amlOe66kYTw?t=62', 'https://archive.org/details/an-item', 'https://www.facebook.com/reel/1702109984832082',
  'https://www.facebook.com/watch/?v=1', 'https://www.facebook.com/a.page/videos/123/', 'https://fb.watch/abc/', 'https://www.instagram.com/reel/abc/',
  'https://www.tiktok.com/@someone/video/671', 'https://www.ted.com/talks/a_talk',
  'https://photos.example/photos/11111111-2222-4333-8444-555555555555', 'https://media.example/films/One.MP4?download=1',
  'https://comics.example/book/0ABCDEFGHJKMN', `https://films.example/web/index.html#!/server/${'ab'.repeat(20)}/details?key=%2Flibrary%2Fmetadata%2F1234`,
])('plays on a screen: %s', url => expect(knownSite(url)).toBe(true));

it.each([
  'https://www.linkedin.com/in/someone/', 'https://www.youtube.com/', 'https://www.facebook.com/someone', 'https://www.instagram.com/someone/',
  'https://example.org/story', 'https://example.org/?next=youtube.com/watch?v=amlOe66kYTw', 'https://notyoutube.com/watch?v=amlOe66kYTw',
  'https://example.org/youtu.be/amlOe66kYTw', 'ftp://media.example/one.mp4', 'not an address', '',
])('is a note: %s', url => expect(knownSite(url)).toBe(false));

it('counts a meeting, and any page that the household\'s own mapping read', () => {
  const share = fields => 'https://station.example/share#' + new URLSearchParams(fields);
  expect(hasScreens(share({ url: 'https://us02web.zoom.us/j/123456789?pwd=x' }))).toBe(true);
  expect(hasScreens(share({ url: 'https://example.org/films/1', play: 'url:https://example.org/1.mp4' }))).toBe(true);
  expect(hasScreens(share({ url: 'https://example.org/films/1', missed: 'play' }))).toBe(true);
  expect(hasScreens(share({ url: 'https://example.org/films/1', title: 'Films' }))).toBe(false);
  expect(hasScreens(share({ text: 'https://youtu.be/amlOe66kYTw' }))).toBe(false);
});
