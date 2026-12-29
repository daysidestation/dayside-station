import { expect, it } from 'vitest';
import { sharedExtras } from './sharedDetails.mjs';

it('keeps what will do and drops the rest, value by value', () => {
  expect(sharedExtras({ play: ['immich:a', 'javascript:alert(1) x', 7, 'nonsense', 'url:https://a.example/f.mp4'],
    details: { title: ' A\n\tfilm\u0000 ', cover: 'http://a.example/x.jpg', author: 4, length: '1:02', other: 'x' } }))
    .toEqual({ play: ['immich:a', 'url:https://a.example/f.mp4'], details: { title: 'A film', durationSec: 62 } });
  expect(sharedExtras({ details: { cover: 'https://a.example/x.jpg', length: '90', title: 'x'.repeat(900) } }).details)
    .toEqual({ cover: 'https://a.example/x.jpg', durationSec: 90, title: 'x'.repeat(300) });
});
it.each([undefined, null, {}, { play: 'immich:a', details: 'x' }, { details: { length: '-1', cover: 'https://u:p@a.example/' } }])('nothing usable is nothing: %j', body => {
  expect(sharedExtras(body)).toEqual({ play: [], details: null });
});
it('takes five ids at most', () => expect(sharedExtras({ play: Array(9).fill('a1:b') }).play).toHaveLength(5));
it.each([[62.9, 62], [0, undefined], [-4, undefined], ['62', undefined], [NaN, undefined], [1e9, undefined]])('starts at %j as %j', (startSeconds, kept) => {
  expect(sharedExtras({ startSeconds }).startSeconds).toBe(kept);
});
