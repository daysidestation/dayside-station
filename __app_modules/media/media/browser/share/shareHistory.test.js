import { beforeEach, expect, it } from 'vitest';
import { clearHistory, forgetShare, readHistory, recordShare } from './shareHistory.js';
import { shareHref } from './shareLocation.js';

beforeEach(() => localStorage.clear());

it('keeps the newest first and one entry per link', () => {
  recordShare({ url: 'https://a.test/1', title: 'A' }, 1);
  recordShare({ url: 'https://b.test/2', title: 'B' }, 2);
  recordShare({ url: 'https://a.test/1', title: 'A again', screen: 'TV' }, 3);
  expect(readHistory().map(e => [e.url, e.title, e.screen])).toEqual([
    ['https://a.test/1', 'A again', 'TV'], ['https://b.test/2', 'B', ''],
  ]);
});

it('caps the list and can forget or clear', () => {
  for (let i = 0; i < 40; i++) recordShare({ url: `https://a.test/${i}` }, i);
  expect(readHistory()).toHaveLength(30);
  expect(forgetShare('https://a.test/39')).toHaveLength(29);
  expect(clearHistory()).toEqual([]);
  expect(readHistory()).toEqual([]);
});

it('survives unreadable storage', () => {
  localStorage.setItem('dayside.share.history', '{oops');
  expect(readHistory()).toEqual([]);
});

it('puts links and meeting invitations, never notes, in the address', () => {
  expect(shareHref({ kind: 'link', url: 'https://video.example/x?t=62' })).toBe('/share#url=' + encodeURIComponent('https://video.example/x?t=62'));
  expect(shareHref({ kind: 'join', url: 'https://meet.example/j/1?pwd=secret' })).toBe('/share#url=' + encodeURIComponent('https://meet.example/j/1?pwd=secret'));
  expect(shareHref({ kind: 'text', text: 'private' })).toBe('/share');
  expect(shareHref({ kind: 'empty' })).toBe('/share');
});
