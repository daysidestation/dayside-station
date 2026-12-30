/**
 * Unwatched counts on tiles, asked for by people with different content limits.
 */
import { describe, expect, it, vi } from 'vitest';
import { currentContentAccess, runWithContentAccess as as } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../iam/server/public.mjs';
import { ContentSourceRegistry } from '../adapters/ContentSourceRegistry.mjs';
import { createContentQueryContext } from './api-context.mjs';

const child = { labels: [], decide: (facts) => decideContent([{ maxRating: 'PG' }], facts) };
const adult = null;
const whole = { 'films:box': { unwatched: 3, total: 3 } };
const allowed = { 'films:box': { unwatched: 1, total: 1 } };

function setup() {
  const film = (id, contentRating) => ({ id: `films:${id}`, title: id, duration: 600, metadata: { type: 'movie', contentRating } });
  const source = {
    source: 'films', prefixes: [{ prefix: 'films' }], getItem: async () => null, getList: async () => [],
    resolvePlayables: vi.fn(async () => [film('a', 'R'), film('b', 'G'), film('c', 'R')]),
  };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(source, { category: 'media' });
  const { contentQueryService } = createContentQueryContext({
    prefixAliases: {}, registry, configService: { getAppConfig: () => null }, mediaProgressMemory: null,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  return { source, counts: (access) => as(access, () => contentQueryService.unwatchedCounts(['films:box'])) };
}

describe('unwatched counts', () => {
  it('an adult, then a child: the child is told only of the film they may see', async () => {
    const { counts } = setup();
    expect(await counts(adult)).toEqual(whole);
    expect(await counts(child)).toEqual(allowed);
  });

  it('a child, then an adult: the adult is told of every film, and that answer is still kept', async () => {
    const { counts, source } = setup();
    expect(await counts(child)).toEqual(allowed);
    expect(await counts(adult)).toEqual(whole);
    expect(await counts(adult)).toEqual(whole);
    expect(source.resolvePlayables).toHaveBeenCalledTimes(2);
  });
});
