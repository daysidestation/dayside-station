/** Shelves, covers and libraries kept for the household, asked for by people with different content limits. */
import { describe, expect, it } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../iam/server/public.mjs';
import { ContentSourceRegistry } from '../adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../adapters/RegistryContentCatalogGateway.mjs';
import { createCallerContent } from '../adapters/CallerContent.mjs';
import { LibraryService } from './LibraryService.mjs';

const film = (key, title, labels = []) => ({ id: `plex:${key}`, title, thumbnail: `/t/${title}`, itemType: 'container', metadata: { labels } });
const section = (key, title, labels) => ({ id: `plex:library/sections/${key}/all`, title, itemType: 'container', metadata: { sectionId: String(key), labels } });
const FILMS = [film(1, 'Scary', ['scary']), film(2, 'Kind')];
const child = { labels: ['scary'], decide: (facts) => decideContent([{ blockLabels: ['scary'] }], facts) };

function library(shelf) {
  const lists = (id) => {
    const at = id.replace(/^plex:/, '');
    if (at === '') return [section(1, 'Films'), section(2, 'More films'), section(9, 'Scary library', ['scary'])];
    if (/genre|decade/.test(at)) return [];
    return FILMS.map((item) => ({ ...item }));
  };
  const plex = {
    source: 'plex', prefixes: [{ prefix: 'plex' }], getItem: async () => null, resolvePlayables: async () => [],
    getList: async (id) => lists(String(id)), getListPage: async (id) => ({ items: lists(String(id)), total: 2 }),
  };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(plex, { category: 'media' });
  const service = new LibraryService({
    contentCatalog: new RegistryContentCatalogGateway({ registry, logger: { info() {}, warn() {} } }),
    listBrowse: { browse: async ({ localId }) => ({ kind: 'found', items: await registry.get('plex').getList(localId) }) },
    readMediaConfig: () => ({ library: { groups: [{ title: 'Watch', shelves: [shelf] }] } }),
    callerContent: createCallerContent({ registry, current: currentContentAccess, run: runWithContentAccess, logger: { warn() {} } }),
    logger: { info() {}, warn() {} },
  });
  return service;
}

const oneSection = { key: 'films', title: 'Films', from: ['plex:1'] };
const reads = {
  'tiles and other libraries': [oneSection, (service) => service.overview()],
  'a panel of collections': [oneSection, (service) => service.shelf('films', { query: { panel: 'collections' } })],
  'a shelf merged from two sources': [{ ...oneSection, from: ['plex:1', 'plex:2'] }, (service) => service.shelf('films', { query: { panel: 'all' } })],
};

describe.each(Object.entries(reads))('%s', (_name, [shelf, read]) => {
  const ask = async (service, access) => JSON.stringify(await runWithContentAccess(access, () => read(service)));

  it('an adult, then a child: the child is told nothing of what is hidden', async () => {
    const service = library(shelf);
    expect(await ask(service, null)).toContain('Scary');
    const told = await ask(service, child);
    expect(told).not.toContain('Scary');
    expect(told).toContain('Kind');
  });

  it('a child, then an adult: the adult is told everything', async () => {
    const service = library(shelf);
    expect(await ask(service, child)).not.toContain('Scary');
    expect(await ask(service, null)).toContain('Scary');
  });
});

it('a child is told no count of a shelf, and cannot open a hidden library by its key', async () => {
  const service = library(oneSection);
  const tile = async (access) => (await runWithContentAccess(access, () => service.overview())).groups[0].shelves[0];
  expect((await tile(null)).count).toBe(2);
  expect(await tile(child)).not.toHaveProperty('count');
  expect(await runWithContentAccess(child, () => service.shelf('plex:9'))).toBeNull();
  expect(await service.shelf('plex:9')).not.toBeNull();
});
