import { describe, expect, it } from 'vitest';
import { RegistryContentCatalogGateway } from "./RegistryContentCatalogGateway.mjs";

describe('RegistryContentCatalogGateway prewarm compatibility', () => {
  it('owns the legacy unsupported-provider reason returned to the API', async () => {
    const source = { source: 'poem' };
    const registry = {
      get: (name) => name === 'poem' ? source : null,
      list: () => ['poem'],
      getByProvider: () => [],
      getByCategory: () => [],
    };
    const catalog = new RegistryContentCatalogGateway({ registry });

    await expect(catalog.preparePlayback(
      { source: 'poem', localId: 'remedy/01' },
      { id: 'poem:remedy/01' },
      { startOffset: 0 },
    )).resolves.toEqual({ kind: 'unsupported', reason: 'not plex' });
  });

  it('knows by its type what plays; one that does not say plays all it has, one that resolves nothing none', () => {
    const resolvePlayables = async () => [];
    const books = { source: 'books', resolvePlayables, plays: (type) => type !== 'ebook' };
    const registry = { get: (name) => ({ books, films: { resolvePlayables }, words: {} })[name] ?? null, list: () => [], getByProvider: () => [], getByCategory: () => [] };
    const catalog = new RegistryContentCatalogGateway({ registry });
    expect([catalog.plays({ source: 'books' }, 'ebook'), catalog.plays({ source: 'books' }, 'audiobook'), catalog.plays({ source: 'films' }, 'film'), catalog.plays({ source: 'words' })])
      .toEqual([false, true, true, false]);
  });

  it('answers from the source alone whether playback can be prepared', () => {
    const plex = { source: 'plex', loadMediaUrl: async () => ({ url: '/x.mpd' }) };
    const youtube = { source: 'youtube' };
    const registry = {
      get: (name) => ({ plex, youtube })[name] ?? null,
      list: () => ['plex', 'youtube'],
    };
    const catalog = new RegistryContentCatalogGateway({ registry });

    expect(catalog.playbackPreparation({ source: 'plex', localId: '1' })).toEqual({ supported: true });
    expect(catalog.playbackPreparation({ source: 'youtube', localId: 'V-pMq-Grr0A' }))
      .toEqual({ supported: false, reason: 'not plex' });
    expect(catalog.playbackPreparation(null)).toEqual({ supported: false, reason: 'not plex' });
  });
});

describe('RegistryContentCatalogGateway.qualityOptions', () => {
  const registryOf = (source) => ({ get: (name) => (name === source.source ? source : null), list: () => [source.source] });

  it('a source without the hook announces only auto', async () => {
    const catalog = new RegistryContentCatalogGateway({ registry: registryOf({ source: 'poem' }) });
    await expect(catalog.qualityOptions({ id: 'poem:x' }, { source: 'poem', localId: 'x' })).resolves.toEqual([{ id: 'auto' }]);
  });

  it('a source with the hook answers for its item', async () => {
    const source = { source: 'plex', qualityOptions: async () => [{ id: 'auto' }, { id: '480', format: 'hls' }] };
    const catalog = new RegistryContentCatalogGateway({ registry: registryOf(source) });
    await expect(catalog.qualityOptions({ id: 'plex:1' }, { source: 'plex', localId: '1' }))
      .resolves.toEqual([{ id: 'auto' }, { id: '480', format: 'hls' }]);
  });

  it('a source whose hook answers nothing announces only auto', async () => {
    const source = { source: 'plex', qualityOptions: () => null };
    const catalog = new RegistryContentCatalogGateway({ registry: registryOf(source) });
    await expect(catalog.qualityOptions({ id: 'plex:1' }, { source: 'plex', localId: '1' })).resolves.toEqual([{ id: 'auto' }]);
  });
});

describe('RegistryContentCatalogGateway siblings', () => {
  it('says which recording a songbook song plays, and nothing for what has none', async () => {
    const recording = { choice: 'preferred', folder: '_a', label: 'Conference' };
    const source = { source: 'singalong', resolveSiblings: async () => ({ parent: null, items: [
      { id: 'singalong:hymn/1', title: 'One', metadata: { recording, number: 1 } }, { id: 'singalong:hymn/2', title: 'Two', metadata: {} },
    ] }) };
    const registry = { get: () => source, list: () => ['singalong'], getByProvider: () => [], getByCategory: () => [] };
    const catalog = new RegistryContentCatalogGateway({ registry });
    const { items } = await catalog.resolveSiblings({ source: 'singalong', localId: 'hymn/1' }, 'singalong:hymn/1');
    expect(items.map(({ metadata }) => metadata)).toEqual([{ recording }, undefined]);
  });
});
