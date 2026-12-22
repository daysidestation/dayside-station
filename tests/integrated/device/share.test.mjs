import { expect, it } from 'vitest';
import { readShare } from '../../../__app_modules/media/media/browser/share/shareInput.js';

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part';

it('round trips the extension payload through the same route without a query', async () => {
  const { shareAddress, stationOrigin } = await import('../../../__app_modules/household/share/chromium/share/destination.js');
  expect(stationOrigin('https://user:pass@station.test')).toBeNull();
  expect(stationOrigin('http://station.test')).toBeNull();
  expect(stationOrigin('https://station.test/other')).toBeNull();
  const href = shareAddress('https://station.test/', { url: video });
  expect(new URL(href).search).toBe('');
  expect(readShare(href).url).toBe(video);
  expect(shareAddress('https://station.test/', { url: 'javascript:alert(1)' })).toBeNull();
  expect(readShare(shareAddress('https://station.test/', { text: 'Hello + café' }))).toEqual({ kind: 'text', text: 'Hello + café' });
});
