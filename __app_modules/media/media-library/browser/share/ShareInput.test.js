import { shareHref } from './shareLocation.js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());
import { readShare } from './shareInput.js';

const read = suffix => readShare('https://house.test/share' + suffix);
const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part';
it.each(['/' + video, '/' + encodeURIComponent(video), '?url=' + encodeURIComponent(video), '#url=' + encodeURIComponent(video)])('preserves the complete link in %s', suffix => {
  expect(read(suffix)).toMatchObject({ kind: 'link', url: video });
});
it('protects invitations even alongside ordinary URLs', () => {
  const invite = 'https://zoom.us/j/123456789?pwd=ab%2Bcd';
  expect(read('#' + new URLSearchParams({ text: video + '\n' + invite }))).toMatchObject({ kind: 'link', url: invite });
  expect(read('#text=zoom.us%2Fmy%2Froom')).toEqual({ kind: 'unsupported', problem: 'Use one direct Zoom meeting or webinar link.' });
});
it('accepts prose and rejects malformed or ambiguous URLs', () => {
  expect(read('#text=A%2BB')).toEqual({ kind: 'text', text: 'A+B' });
  for (const bad of ['/%zz', '?url=javascript:alert(0)', '?url=https://a/&url=https://b/', '?url=https://a:b@example.org/']) {
    expect(read(bad).kind).toBe('invalid');
  }
});

it('a mapped share survives a reload: what it writes in the address reads back the same', () => {
  const href = 'https://dayside.example/share#url=https%3A%2F%2Fp.example%2F1&title=Tab&play=immich%3A1&play=url%3Ahttps%3A%2F%2Fp.example%2Ff.mp4&name=Beach%20%26%20sea&length=1%3A02';
  const read = readShare(href);
  expect(read.sent).toEqual({ play: ['immich:1', 'url:https://p.example/f.mp4'], details: { title: 'Beach & sea', length: '1:02' } });
  expect(readShare('https://dayside.example' + shareHref(read))).toEqual(read);
});

it('sharing the share page shares what it shows, however often', () => {
  vi.stubGlobal('location', new URL('https://house.test/share'));
  let address = location.origin + '/share#url=' + encodeURIComponent(video) + '&title=Song';
  for (let i = 0; i < 20; i++) {
    const again = readShare(location.origin + '/share#url=' + encodeURIComponent(address) + '&title=Dayside%20Dispatch');
    expect(again).toMatchObject({ kind: 'link', url: video, title: 'Song' });
    address = location.origin + shareHref(again);
  }
});

it('keeps words from a page as words with that page as their source, whatever links are among them', () => {
  const source = 'https://example.org/bees';
  const words = 'See https://youtu.be/amlOe66kYTw for the dance';
  expect(read('#' + new URLSearchParams({ text: words, source }))).toEqual({ kind: 'text', text: words, source });
  expect(read('#' + new URLSearchParams({ text: 'https://youtu.be/amlOe66kYTw', source }))).toMatchObject({ kind: 'link', url: 'https://youtu.be/amlOe66kYTw' });
  expect(read('#' + new URLSearchParams({ text: 'Bees dance', source: 'javascript:alert(1)' }))).toEqual({ kind: 'text', text: 'Bees dance' });
});

it('takes one named place for a page, and no other', () => {
  expect(read('#url=https%3A%2F%2Fexample.org%2F&to=note')).toMatchObject({ kind: 'link', to: 'note' });
  expect(read('#url=https%3A%2F%2Fexample.org%2F&to=food').to).toBeUndefined();
});

it('opens on a picture only where Dispatch holds one', async () => {
  const { hostPage } = await import('../search/link/sharedPage.js');
  const entry = '#picture=1&title=Messages&source=https%3A%2F%2Fchat.example%2F';
  expect(read(entry).kind).not.toBe('picture');
  hostPage({ carried: { data: 'data:,' } });
  try { expect(read(entry)).toEqual({ kind: 'picture', text: 'Messages', title: 'Messages', to: 'note', source: 'https://chat.example/' }); } finally { hostPage(null); }
});
