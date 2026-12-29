/** What a different content source or a different catalog must still satisfy (SD06.3, SD06.4, C03.5). */
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ContentSourceRegistry } from './ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from './RegistryContentCatalogGateway.mjs';
import { PlexAdapter } from './providers/plex/PlexAdapter.mjs';
import { RetroArchAdapter } from './providers/retroarch/RetroArchAdapter.mjs';
import { AppRegistryAdapter } from './providers/app-registry/AppRegistryAdapter.mjs';
import { IContentCatalogGateway, assertContentCatalogGateway } from '../application/ports/IContentCatalogGateway.mjs';
import { ContentAlternatesService } from '../application/ContentAlternatesService.mjs';
import { ContentQueryService } from '../application/ContentQueryService.mjs';
import { createContentRouter } from '../api/content.mjs';
import { UpdateContentProgress } from '../../../playback/server/application/usecases/UpdateContentProgress.mjs';
import { StreamAdapter } from '../../../playback/server/adapters/stream/StreamAdapter.mjs';
import { FilesystemCanvasAdapter } from '../../../../__app_modules/media/art/server/adapters/canvas/filesystem/FilesystemCanvasAdapter.mjs';
import { ImmichCanvasAdapter } from '../../../../__app_modules/media/art/server/adapters/canvas/immich/ImmichCanvasAdapter.mjs';
import { FreshVideoAdapter } from '../../../../__app_modules/media/media-library/server/adapters/providers/freshvideo/FreshVideoAdapter.mjs';
import { IntakeContentSource } from '../../../../__app_modules/media/media-library/server/adapters/intake/IntakeContentSource.mjs';
import { YouTubeContentSource } from '#adapters/content/media/youtube/YouTubeContentSource.mjs';
import { PlexLiveTvContentSource } from '#adapters/content/media/plex-live/PlexLiveTvContentSource.mjs';

const catalogOf = (...sources) => {
  const registry = new ContentSourceRegistry();
  sources.forEach((source) => registry.register(source));
  return new RegistryContentCatalogGateway({ registry });
};

/** Progress kept by namespace and content id, as the stored files are. */
function progressMemory() {
  const saved = new Map();
  const rows = (keep) => [...saved].filter(([namespace]) => keep(namespace)).flatMap(([, byId]) => [...byId.values()]);
  return {
    saved,
    findProgress: async (id, namespace) => saved.get(namespace)?.get(id) ?? null,
    saveProgress: async (state, namespace) => { saved.set(namespace, new Map(saved.get(namespace)).set(state.contentId, state)); },
    listProgress: async (namespace) => rows((name) => name === namespace),
    listSourceProgress: async (source) => rows((name) => name === source || name.startsWith(`${source}/`)),
  };
}

class Films {
  get source() { return 'films'; }
  get progressIdentity() { return 'films'; }
  get prefixes() { return [{ prefix: 'films' }]; }
  async getItem(id) { return { id: `films:${id}`, title: 'Harbor' }; }
  async getList() { return []; }
}
class RenamedFilms extends Films { get source() { return 'cinema'; } }

describe('a renamed source', () => {
  const save = (catalog, memory, seconds) => new UpdateContentProgress({
    contentCatalog: catalog, mediaProgressMemory: memory, nowTimestamp: () => '2026-01-01 10:00:00',
  }).execute({ source: 'films', localId: '7', seconds, duration: 100 });

  it('keeps writing to the partition the old name made', async () => {
    const memory = progressMemory();
    await save(catalogOf(new Films()), memory, 20);
    await save(catalogOf(new RenamedFilms()), memory, 60);
    expect([...memory.saved.keys()]).toEqual(['films']);
    expect(await memory.findProgress('films:7', 'films')).toMatchObject({ playhead: 60, watchTime: 60 });
  });

  it('still shows the progress stored under the old name', async () => {
    const memory = progressMemory();
    await save(catalogOf(new Films()), memory, 20);
    const query = new ContentQueryService({ contentCatalog: catalogOf(new RenamedFilms()), mediaProgressMemory: memory, logger: {} });
    const [item] = await query.enrichWithWatchState([{ id: 'films:7' }], 'cinema');
    expect(item).toMatchObject({ playhead: 20, progressNamespace: 'films' });
  });

  it('has no alternates and does not fail', async () => {
    const service = new ContentAlternatesService({ contentCatalog: catalogOf(new RenamedFilms()) });
    expect(await service.findAlternates('films:7')).toEqual([]);
  });

  it('an art source keeps its asset ID and its progress name', async () => {
    class Gallery extends FilesystemCanvasAdapter { get source() { return 'gallery'; } }
    const fs = { existsSync: () => true, statSync: () => ({ isDirectory: () => false }), readdirSync: () => [], readFileSync: () => null };
    const art = (Adapter) => catalogOf(new Adapter({ basePath: '/art' }, { fs }));
    for (const catalog of [art(FilesystemCanvasAdapter), art(Gallery)]) {
      const ref = catalog.resolve('canvas:harbor/dawn.jpg');
      expect((await catalog.getItem(ref)).id).toBe('canvas:harbor/dawn.jpg');
      expect(await catalog.progressNamespace(ref)).toBe('canvas-filesystem');
    }
  });

  it('progress filed per library is recognised by the source saying so, not by its name', () => {
    class Shelf extends RenamedFilms { get progressByLibrary() { return true; } }
    const ref = { source: 'cinema', localId: '7' };
    expect(catalogOf(new Shelf()).usesSourceProgress(ref)).toBe(true);
    expect(catalogOf(new Shelf()).progressIdentity(ref)).toBe('films');
    expect(catalogOf(new RenamedFilms()).usesSourceProgress(ref)).toBe(false);
  });
});

it.each([
  [PlexAdapter, 'plex'], [StreamAdapter, 'stream'], [YouTubeContentSource, 'youtube'], [PlexLiveTvContentSource, 'plex-live'],
  [FreshVideoAdapter, 'freshvideo'], [RetroArchAdapter, 'retroarch'], [IntakeContentSource, 'intake'], [AppRegistryAdapter, 'app'],
  [FilesystemCanvasAdapter, 'canvas-filesystem'], [ImmichCanvasAdapter, 'canvas-immich'],
])('%o files progress under its first name', (Source, name) => {
  // Stored in people's history: this value may not change, whatever `source` becomes.
  expect(Object.getOwnPropertyDescriptor(Source.prototype, 'progressIdentity').get.call({})).toBe(name);
});

describe('a substitute catalog', () => {
  class Bare extends IContentCatalogGateway {
    resolve(id) { return { source: 'bare', localId: id }; }
    resolveSource(source, localId) { return { source, localId }; }
    hasSource() { return true; }
    async getItem() { return null; }
    async getList() { return []; }
    async resolvePlayables() { return null; }
    async resolveLaunchables() { return null; }
    sourceNames() { return []; }
    sourcesFor() { return []; }
    resolveQueryScope() { return { kind: null, sources: [] }; }
    async search() { return { items: [] }; }
    async progressNamespace() { return 'bare'; }
    describeItem() { return {}; }
  }
  const route = (findContentAlternates) => {
    const app = express();
    app.use(createContentRouter({ contentDiscovery: {}, findContentAlternates }));
    return request(app).get('/alternates/bare/7');
  };

  it('that extends the port answers the alternates route with an empty list', async () => {
    const service = new ContentAlternatesService({ contentCatalog: assertContentCatalogGateway(new Bare()) });
    const response = await route((id) => service.findAlternates(id));
    expect([response.status, response.body]).toEqual([200, { contentId: 'bare:7', alternates: [] }]);
  });

  it('that lacks the lookup, or holds something else in its place, is refused at start', () => {
    const plain = Object.fromEntries(Object.getOwnPropertyNames(IContentCatalogGateway.prototype).map((name) => [name, () => null]));
    expect(() => assertContentCatalogGateway(plain)).not.toThrow();
    for (const findAlternates of [undefined, true, {}]) {
      expect(() => assertContentCatalogGateway({ ...plain, findAlternates })).toThrow(/findAlternates/);
      expect(() => new ContentAlternatesService({ contentCatalog: { ...plain, findAlternates } })).toThrow(/findAlternates/);
    }
  });

  it('every operation the real catalog offers is declared by the port', () => {
    const names = (type) => Object.getOwnPropertyNames(type.prototype);
    expect(names(RegistryContentCatalogGateway).filter((name) => !names(IContentCatalogGateway).includes(name))).toEqual([]);
  });

  it('a station built without the lookup answers 501', async () => {
    expect((await route(undefined)).status).toBe(501);
  });
});
