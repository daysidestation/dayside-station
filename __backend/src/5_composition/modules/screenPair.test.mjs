import { expect, it } from 'vitest';
import { screenPairs } from './screenPair.mjs';

it('takes only a pair whose screens and display are all there', () => {
  const tv = pair => ({ pair, device_control: { displays: { tv: {} } } });
  const found = pair => screenPairs({ 'den-tv': tv(pair), 'den-desk': {} });
  expect(found({ with: 'den-desk', display: 'tv' })).toEqual([{ tv: 'den-tv', monitor: 'den-desk', display: 'tv' }]);
  for (const wrong of [undefined, { with: 'den-desk' }, { with: 'gone', display: 'tv' }, { with: 'den-tv', display: 'tv' }]) expect(found(wrong)).toEqual([]);
  expect(screenPairs(undefined)).toEqual([]);
});
