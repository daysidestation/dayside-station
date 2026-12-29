import { expect, it } from 'vitest';
import { sharePath } from '../../../__app_modules/household/share/chromium/share/index.js';
import { readShare } from '../../../__app_modules/media/media-library/browser/share/shareInput.js';

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part';
const address = input => new URL(sharePath(input), 'https://station.test/').href;

it('hands the share view exactly what the extension sent, and nothing in a query', () => {
  expect(new URL(address({ url: video })).search).toBe('');
  expect(readShare(address({ url: video })).url).toBe(video);
  expect(readShare(address({ text: 'Hello + café' }))).toEqual({ kind: 'text', text: 'Hello + café' });
  expect(sharePath({ url: 'javascript:alert(1)' })).toBeNull();
});
