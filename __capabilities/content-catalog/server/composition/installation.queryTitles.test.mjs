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
    const film = (key, title) => ({ data: { MediaContainer: { totalSize: 1, librarySectionID: 6, Metadata: [{ ratingKey: key, type: 'movie', title, thumb: `/t/${key}`, contentRating: 'G' }] } } });
    const answer = async (asked) => (JSON.stringify(asked).includes('/metadata/11') ? film('11', 'Its own name') : film('12', 'Sample film'));
    const httpClient = { get: vi.fn(answer), request: vi.fn(answer) };
    const { registry, savedQueryService } = createCatalogSources({ listDataPath: dir, plex: { host: 'http://plex.test', token: 't' } }, { httpClient, logger });
    const queryTitles = createQueryTitles({
      registry, savedQueryService, contentCatalog: new RegistryContentCatalogGateway({ registry, logger }), logger,
    });
    const { titles, failed } = await queryTitles.titlesOf('sample');
    expect(failed).toEqual([]);
    expect(titles.map(({ id, title, art }) => [id, title, art])).toEqual([
      ['plex:11', 'A film we like', { url: '/api/v1/proxy/plex/t/11', shape: 'tall' }],
      ['plex:12', 'Sample film', { url: '/api/v1/proxy/plex/t/12', shape: 'tall' }],
    ]);
  });

  it('is null where there are no saved queries', () => {
    const { registry, savedQueryService } = createCatalogSources({});
    expect(createQueryTitles({ registry, savedQueryService, contentCatalog: {} })).toBeNull();
  });
});
