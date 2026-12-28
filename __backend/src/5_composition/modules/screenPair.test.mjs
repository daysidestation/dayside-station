import { expect, it } from 'vitest';
import { screenPairs } from './screenPair.mjs';

it('takes a device whose first screen is switched and has one beside it', () => {
  const tv = { id: 'tv', page: 'den', display: 'tv' }, desk = { id: 'desk', page: 'den-desk', display: null };
  const found = (...screens) => screenPairs([{ deviceId: 'den', screens }]);
  expect(found(tv, desk)).toEqual([{ deviceId: 'den', tv: 'den', monitor: 'den-desk', display: 'tv' }]);
  for (const wrong of [[{ ...tv, display: null }, desk], [tv], [tv, desk, { id: 'wall', page: 'den-wall' }]]) expect(found(...wrong)).toEqual([]);
  expect(screenPairs(undefined)).toEqual([]);
});
