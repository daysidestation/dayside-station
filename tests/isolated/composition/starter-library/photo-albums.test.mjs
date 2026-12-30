import { expect, it } from 'vitest';
import { ComposePresentationUseCase } from '../../../../__capabilities/playback/server/application/usecases/ComposePresentationUseCase.mjs';
import { StarterContentProvider } from '../../../../__capabilities/starter-library/server/adapters/StarterContentProvider.mjs';
import { validateAdapter } from '../../../../__capabilities/content-catalog/server/application/ports/IContentSource.mjs';
import { ListBrowseService } from '../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs';
import { LibraryService } from '../../../../__capabilities/content-catalog/server/application/LibraryService.mjs';
import { RegistryContentCatalogGateway } from '../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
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
  validateAdapter(provider);
  const catalog = new RegistryContentCatalogGateway({ registry: new Map([['starter', provider]]) });
  const listBrowse = new ListBrowseService({ contentCatalog: catalog, contentIdResolver: {
    resolve: id => catalog.resolveSource('starter', id.slice('starter:'.length)),
  } });
  const library = new LibraryService({ contentCatalog: catalog, listBrowse, readMediaConfig: () => ({}), logger: {} });
  const shelves = (await library.overview()).groups.flatMap(group => group.shelves);
  expect(shelves.map(row => row.key)).toEqual(['starter:photos']);
  const shelf = await library.shelf('starter:photos');
  expect(shelf.browseResult?.kind).toBe('found');
  const albums = await provider.getList({ from: 'starter:photos' });
  expect(albums.map(row => [row.title, row.childCount])).toEqual([['Birthday', 5], ['Fitness', 4]]);
  expect(albums[0].thumbnail).toBe('/birthday/01-party-lights.jpg');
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
  expect((await provider.getList('photos')).map(album => album.title)).toEqual(['Fitness']);
  rows = [];
  expect(await provider.getItem('photos')).toBeNull();
  expect(await provider.getList('photos')).toEqual([]);
});
