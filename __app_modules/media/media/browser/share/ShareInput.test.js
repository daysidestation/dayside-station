import { expect, it } from 'vitest';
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
