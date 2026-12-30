import { expect, it } from 'vitest';
import { ComposePresentationUseCase } from '../../../../__capabilities/playback/server/application/usecases/ComposePresentationUseCase.mjs';
import { StarterContentProvider } from '../../../../__capabilities/starter-library/server/adapters/StarterContentProvider.mjs';
import pack from '../../../../__capabilities/starter-library/packs/photo-albums/pack.json' with { type: 'json' };

const compose = (name, adapter) => new ComposePresentationUseCase({
  contentSourceRegistry: new Map([[name, adapter]]), logger: {},
});

it('presents a folder of photos as slides and keeps individual images selectable', async () => {
  const photo = { id: 'files:album/1.jpg', mediaType: 'image', mediaUrl: '/1.jpg' };
  const player = compose('files', {
    getItem: id => id === 'album' ? { itemType: 'container' } : photo,
    getList: () => [photo, { ...photo, id: 'files:album/2.jpg', mediaUrl: '/2.jpg' }],
  });
  expect((await player.compose(['files:album'])).visual.items.map(i => i.url)).toEqual(['/1.jpg', '/2.jpg']);
  expect((await player.compose([photo.id])).visual.items).toHaveLength(1);
});

it('keeps installed photo albums ordered and separate from art, books and withdrawn photos', async () => {
  expect(pack.category).toBe('photos');
  let rows = pack.items.map(item => ({
    ...item, id: item.alias, itemId: item.id, packId: pack.id, version: pack.version, credits: [],
    assets: item.assets.map(asset => ({ ...asset, url: '/' + asset.path })),
  })).reverse();
  const provider = new StarterContentProvider({ resolveItem: () => null, listInstalledItems: () => rows });
  const player = compose('starter', provider);
  for (const [name, count] of [['birthday', 5], ['fitness', 4]]) {
    const id = 'starter:album-' + name;
    const slides = (await player.compose([id])).visual.items;
    expect(slides).toHaveLength(count);
    expect(slides.map(s => s.url)).toEqual(pack.items.filter(i => i.metadata.albumId === id)
      .map(i => '/' + i.assets[0].path));
    expect((await provider.resolvePlayables(id)).every(item => item.mediaType === 'image')).toBe(true);
  }
  rows = rows.filter(r => r.metadata.album !== 'Birthday');
  expect(await provider.getItem('starter:album-birthday')).toBeNull();
  expect(await provider.getList('starter:album-birthday')).toEqual([]);
});
