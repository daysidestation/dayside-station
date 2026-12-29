import { expect, it } from 'vitest';
import { resolveReference } from '../application/ResolveReference.mjs';
import { plexProvider, scriptureProvider, wikipediaProvider } from './ReferenceProviders.mjs';

const fingerprint = value => JSON.stringify(value);
const chapter = { id: 'readalong:scripture/test/edition/1', title: 'Chapter 1',
  metadata: { canStore: true, textKind: 'scripture', match: { kind: 'reference', verse: '2' } } };
const present = {
  SC: scriptureProvider({ search: async () => ({ items: [chapter] }),
    textDocuments: async () => [{ id: chapter.id, load: async () => [{ t: 'verse', n: '2', lines: [{ text: 'A verse.' }] }] }] }),
  PX: plexProvider({ getItem: async id => ({ id, title: 'Clip' }) }),
  WP: wikipediaProvider({ getArticle: async () => ({ title: 'Seeds', text: 'Seeds grow.', canStore: true }) }),
};
const absent = { SC: scriptureProvider(null), PX: plexProvider(null), WP: wikipediaProvider(undefined) };
const fail = async () => { throw new Error('private address'); };
const failing = { SC: scriptureProvider({ search: fail }), PX: plexProvider({ getItem: fail }), WP: wikipediaProvider({ getArticle: fail }) };
const queries = { SC: 'Test 1:2', PX: '123', WP: 'Seeds' };

it.each(Object.keys(queries))('IF13.2: %s that is not installed is no match, and one that fails is unavailable', async code => {
  const reported = [];
  const ask = providers => resolveReference({ id: 'ref', code, query: queries[code] },
    { providers, fingerprint, snapshotPolicy: {}, reportFailure: failed => reported.push(failed) });
  expect((await ask(present)).matches).toHaveLength(1);
  expect(await ask({ ...present, [code]: absent[code] })).toEqual({ id: 'ref', matches: [], reason: 'No matching source' });
  expect(reported).toEqual([]);
  expect(await ask({ ...present, [code]: failing[code] })).toEqual({ id: 'ref', matches: [], reason: 'Source unavailable' });
  expect(reported).toEqual([code]);
});

it('IF13.2: an approved article is not replaced by the near title a fuzzy search returns', async () => {
  const ref = { id: 'ref', code: 'WP', query: 'Seeds' };
  const ask = source => resolveReference(ref, { providers: present, fingerprint, snapshotPolicy: { WP: true } }, source);
  expect((await ask('wikipedia:Seeds')).matches).toMatchObject([{ id: 'wikipedia:Seeds', mode: 'snapshot' }]);
  expect(await ask('wikipedia:Seed bank')).toEqual({ id: 'ref', matches: [], reason: 'No matching source' });
});
