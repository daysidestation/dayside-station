import { expect, it } from 'vitest';
import { ArtPresetService } from './ArtPresetService.mjs';

it('recognizes only owned nonseasonal collections', async () => {
  const catalog = {load:async () => ({collections:{seasonal:{seasonal:[]},americana:{source:'plex'}}})};
  const service = new ArtPresetService({catalog,artSource:{selectFeatured(){}}});
  expect(await service.isFixedCollection('seasonal')).toBe(false);
  expect(await service.isFixedCollection('americana')).toBe(true);
  expect(await service.isFixedCollection('constructor')).toBe(false);
});
