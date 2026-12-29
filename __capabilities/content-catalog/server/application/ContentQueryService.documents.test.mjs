import { describe, it, expect } from 'vitest';
import { ContentQueryService } from './ContentQueryService.mjs';
import { ContentCategory } from '../domain/value-objects/ContentCategory.mjs';
import { KomgaAdapter } from '../adapters/providers/readable/komga/KomgaAdapter.mjs';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';

const logger = { info() {}, warn() {}, debug() {}, error() {} };
const later = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
const TITLE = 'Example Waltz';
const films = {
  film: { id: 'plex:1', source: 'plex', title: TITLE, metadata: { type: 'movie', category: ContentCategory.WORK } },
  show: { id: 'plex:2', source: 'plex', title: TITLE, metadata: { type: 'show', category: ContentCategory.SERIES } },
  song: { id: 'plex:3', source: 'plex', title: TITLE, metadata: { type: 'track', category: ContentCategory.TRACK } },
  // The household's own songs say how they matched, and score by that.
  hymn: { id: 'singalong:4', source: 'singalong', title: TITLE, metadata: { textKind: 'hymn', match: { kind: 'name' } } },
};

/** Two single items of that title, as the adapter makes them. */
async function documents() {
  const series = [1, 2].map((n) => ({ id: `s${n}`, name: `0${n} - file`, libraryId: 'lib', oneshot: true, metadata: { title: TITLE } }));
  const books = series.map((row, i) => ({ id: `b${i + 1}`, name: row.name, seriesId: row.id, libraryId: 'lib', oneshot: true, metadata: { title: TITLE } }));
  const get = async (url) => ({ data: { content: url.includes('/api/v1/series') ? series : books } });
  const adapter = new KomgaAdapter({ host: 'http://komga.test', apiKey: 'k' }, { httpClient: { get }, logger });
  return (await adapter.search({ text: TITLE })).items;
}

async function run(others, { documentsFirst }) {
  const rows = { komga: await documents(), other: others };
  const contentCatalog = {
    search: (source) => later((source === 'komga') === documentsFirst ? 0 : 30, { items: rows[source] }),
    sourcesFor: () => ['komga', 'other'], hasSource: () => true, queryMappings: () => ({}), parseDirectReference: () => null,
    searchCapabilities: () => ({ canonical: ['text'], specific: [] }),
  };
  const service = new ContentQueryService({ contentCatalog, logger, deadline: new NodePromiseDeadline(), topWaitMs: 1000 });
  const events = [];
  for await (const event of service.searchStream({ text: TITLE })) events.push(event);
  const streamed = events.filter(({ event }) => event === 'results').flatMap(({ items }) => items).sort((a, b) => b.score - a.score);
  return { top: events.find(({ event }) => event === 'top').items.map(({ id }) => id), streamed: streamed.map(({ id }) => id) };
}

describe('a single item beside something of the same title', () => {
  for (const [name, item] of Object.entries(films)) {
    for (const documentsFirst of [true, false]) {
      it(`comes after a ${name}, when its source answers ${documentsFirst ? 'first' : 'last'}`, async () => {
        const { top, streamed } = await run([item], { documentsFirst });
        expect(top[0]).toBe(item.id);
        expect(streamed[0]).toBe(item.id);
        expect([...streamed].sort()).toEqual(['komga:b1', 'komga:b2', item.id].sort());
      });
    }
  }

  it('is found when nothing else matches, and before a film that only starts with its title', async () => {
    expect((await run([], { documentsFirst: true })).streamed).toEqual(['komga:b1', 'komga:b2']);
    const longer = { ...films.film, title: `${TITLE} at Midnight` };
    expect((await run([longer], { documentsFirst: false })).streamed.at(-1)).toBe('plex:1');
  });
});
