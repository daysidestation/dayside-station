import { expect, it } from 'vitest';
import { readShare } from './shareInput.js';

const read = suffix => readShare('https://house.test/share' + suffix);
const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part';
it.each(['/' + video, '/' + encodeURIComponent(video), '?url=' + encodeURIComponent(video), '#url=' + encodeURIComponent(video)])('preserves the complete link in %s', suffix => {
  expect(read(suffix)).toMatchObject({ kind: 'link', url: video });
});
it('protects invitations even alongside ordinary URLs', () => {
  const invite = 'https://zoom.us/j/123456789?pwd=ab%2Bcd';
  expect(read('#' + new URLSearchParams({ text: video + '\n' + invite }))).toEqual({ kind: 'join', url: invite });
  expect(read('#text=zoom.us%2Fmy%2Froom')).toEqual({ kind: 'unsupported' });
});
it('accepts prose and rejects malformed or ambiguous URLs', () => {
  expect(read('#text=A%2BB')).toEqual({ kind: 'text', text: 'A+B' });
  for (const bad of ['/%zz', '?url=javascript:alert(0)', '?url=https://a/&url=https://b/', '?url=https://a:b@example.org/']) {
    expect(read(bad).kind).toBe('invalid');
  }
});

it('round trips the extension payload through the same route without a query', async () => {
  const { shareAddress, stationOrigin } = await import('../../../../../_extensions/dayside-share/destination.js');
  expect(stationOrigin('https://user:pass@station.test')).toBeNull();
  expect(stationOrigin('http://station.test')).toBeNull();
  expect(stationOrigin('https://station.test/other')).toBeNull();
  const href = shareAddress('https://station.test/', { url: video });
  expect(new URL(href).search).toBe('');
  expect(readShare(href).url).toBe(video);
  expect(shareAddress('https://station.test/', { url: 'javascript:alert(1)' })).toBeNull();
  expect(readShare(shareAddress('https://station.test/', { text: 'Hello + café' }))).toEqual({ kind: 'text', text: 'Hello + café' });
});
