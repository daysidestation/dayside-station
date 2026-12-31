import { describe, it, expect, vi } from 'vitest';
import { RegistryContentCatalogGateway } from './RegistryContentCatalogGateway.mjs';
import { ContentSourceRegistry } from './ContentSourceRegistry.mjs';
import { PlexAdapter } from './providers/plex/PlexAdapter.mjs';
import { KomgaAdapter } from './providers/readable/komga/KomgaAdapter.mjs';
import { ImmichAdapter } from './providers/gallery/immich/ImmichAdapter.mjs';
import { AudiobookshelfAdapter } from './providers/readable/audiobookshelf/AudiobookshelfAdapter.mjs';

const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
const config = { host: 'http://source.test', token: 't', apiKey: 'k', logger };

/** Every request of the source fails: with an HTTP status, or with no answer at all. */
function failing(Adapter, status) {
  const fail = vi.fn(async () => { throw Object.assign(new Error('request failed'), status ? { response: { status } } : { code: 'ECONNREFUSED' }); });
  const adapter = new Adapter(config, { httpClient: { get: fail, post: fail, request: fail }, logger });
  const registry = new ContentSourceRegistry();
  registry.register(adapter, { category: 'media', provider: adapter.source });
  return { adapter, gateway: new RegistryContentCatalogGateway({ registry, logger }) };
}

describe('readList: a list that is empty, gone or could not be read', () => {
  it.each([
    ['plex', PlexAdapter, '123'], ['komga', KomgaAdapter, 'series:abc'], ['abs', AudiobookshelfAdapter, 'author:abc'],
    ['immich', ImmichAdapter, 'album:abc'],
  ])('%s: throws when it cannot be reached, null when it has no such list, and getList still answers []', async (source, Adapter, localId) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ref = `${source}:${localId}`;
    const at = { source, localId };
    await expect(failing(Adapter).gateway.readList(at, ref)).rejects.toThrow();
    expect(await failing(Adapter, 404).gateway.readList(at, ref)).toBeNull();
    expect(await failing(Adapter).gateway.getList(at, ref)).toEqual([]);
  });

  it.each([
    ['plex', PlexAdapter, '123'], ['plex', PlexAdapter, 'library/sections/1/all'], ['abs', AudiobookshelfAdapter, 'abc'], ['immich', ImmichAdapter, 'album:abc'],
  ])('%s: what plays, asked strictly, tells the same apart (%#)', async (source, Adapter, localId) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const at = { source, localId };
    await expect(failing(Adapter).gateway.resolvePlayables(at, null, { strict: true })).rejects.toThrow();
    expect(await failing(Adapter, 404).gateway.resolvePlayables(at, null, { strict: true })).toEqual([]);
    expect(await failing(Adapter).gateway.resolvePlayables(at)).toEqual([]);
  });

  it('an audiobook that is gone is null when asked strictly; a server that is down, or broken, throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await failing(AudiobookshelfAdapter, 404).adapter.getItem('abs:x', { strict: true })).toBeNull();
    await expect(failing(AudiobookshelfAdapter, 500).adapter.getItem('abs:x', { strict: true })).rejects.toThrow();
    await expect(failing(AudiobookshelfAdapter).adapter.getItem('abs:x', { strict: true })).rejects.toThrow();
  });

  it('a source that has nothing special to say answers as getList does', async () => {
    const registry = { get: () => ({ getList: vi.fn(async (...args) => ({ children: args })) }) };
    expect(await new RegistryContentCatalogGateway({ registry, logger }).readList({ source: 'menu', localId: 'a' }, 'menu:a')).toEqual({ children: ['menu:a'] });
  });

  it.each([['komga', KomgaAdapter], ['abs', AudiobookshelfAdapter]])('%s tells an item that is gone from no answer', async (source, Adapter) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const at = { source, localId: 'abc' };
    expect(await failing(Adapter, 404).gateway.findItem(at, `${source}:abc`)).toEqual({ item: null, presence: 'missing' });
    expect(await failing(Adapter).gateway.findItem(at, `${source}:abc`)).toEqual({ item: null, presence: 'unreachable' });
  });
});
