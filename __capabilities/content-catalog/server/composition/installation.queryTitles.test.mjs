import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistryContentCatalogGateway } from '../adapters/RegistryContentCatalogGateway.mjs';
import { createCatalogSources, createQueryTitles } from './installation.mjs';

let dir;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

describe('query titles, composed', () => {
  it('reads a saved query file, its lists and its films through the registered sources', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'query-titles-'));
    for (const folder of ['queries', 'menus']) mkdirSync(path.join(dir, 'content', 'lists', folder), { recursive: true });
    writeFileSync(path.join(dir, 'content/lists/queries/sample.yml'), [
      'title: Sample', 'items:', '  - { type: list, id: "menu:evening" }', '  - { type: films, library: 6, ratings: [G] }', '',
    ].join('\n'));
    writeFileSync(path.join(dir, 'content/lists/menus/evening.yml'), [
      'title: Evening', 'items:', '  - { input: "plex:11", label: A film we like, action: Play }', '',
    ].join('\n'));
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const answer = { data: { MediaContainer: { totalSize: 1, Metadata: [{ ratingKey: '12', type: 'movie', title: 'Sample film', thumb: '/t/12', contentRating: 'G' }] } } };
    const httpClient = { get: vi.fn(async () => answer), request: vi.fn(async () => answer) };
    const { registry, savedQueryService } = createCatalogSources({ listDataPath: dir, plex: { host: 'http://plex.test', token: 't' } }, { httpClient, logger });
    const queryTitles = createQueryTitles({
      registry, savedQueryService, contentCatalog: new RegistryContentCatalogGateway({ registry, logger }), logger,
      describeMany: async (ids) => new Map(ids.map((id) => [id, { title: 'Its own name', type: 'movie', art: { url: '/t/11', shape: 'tall' } }])),
    });
    const { titles, failed } = await queryTitles.titlesOf('sample');
    expect(failed).toEqual([]);
    expect(titles.map(({ id, title, art }) => [id, title, art])).toEqual([
      ['plex:11', 'A film we like', { url: '/t/11', shape: 'tall' }],
      ['plex:12', 'Sample film', { url: '/api/v1/proxy/plex/t/12', shape: 'tall' }],
    ]);
  });

  it('is null where there are no saved queries', () => {
    const { registry, savedQueryService } = createCatalogSources({});
    expect(createQueryTitles({ registry, savedQueryService, contentCatalog: {}, describeMany: async () => new Map() })).toBeNull();
  });
});
