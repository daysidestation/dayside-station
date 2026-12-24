import { expect, it } from 'vitest';
import { ArtPresetService } from './ArtPresetService.mjs';

it('recognizes only owned nonseasonal collections', async () => {
  const catalog = {load:async () => ({collections:{seasonal:{seasonal:[]},americana:{source:'plex'}}})};
  const service = new ArtPresetService({catalog,artSource:{selectFeatured(){}}});
  expect(await service.isFixedCollection('seasonal')).toBe(false);
  expect(await service.isFixedCollection('americana')).toBe(true);
  expect(await service.isFixedCollection('constructor')).toBe(false);
});

it('has a black screen in every home, unless the home named its own', async () => {
  const service = (presets) => new ArtPresetService({ catalog: { load: async () => ({ presets }) }, artSource: { selectFeatured() {} } });
  expect(await service({}).getPreset('black')).toEqual({ kind: 'found', value: { black: true, title: 'Black screen' } });
  expect((await service({ black: { collection: 'night' } }).getPreset('black')).value).toEqual({ collection: 'night' });
  expect(await service({}).getPreset('blue')).toMatchObject({ kind: 'not_found' });
});
