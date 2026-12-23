import { expect, it, vi } from 'vitest';
import { PlexContentFacts } from './plexContentFacts.mjs';

const records = [
  { ratingKey: '1', type: 'show', contentRating: 'TV-MA', librarySectionID: 2, Label: [{ tag: 'grown-ups' }] },
  { ratingKey: '2', type: 'season', parentRatingKey: '1', librarySectionID: 2 },
  { ratingKey: '3', type: 'movie', librarySectionID: 1, Media: [{ Part: [{ id: 77 }] }] },
  { ratingKey: '4', type: 'track', librarySectionID: 5 },
];
const reader = () => vi.fn(async keys => ({ MediaContainer: { Metadata: records.filter(row => keys.split(',').includes(row.ratingKey)) } }));

it('reads what a list row leaves out, and gives a season its show\'s rating and labels', async () => {
  const read = reader(), facts = new PlexContentFacts({ read });
  const items = ['plex:2', 'plex:3', 'plex:4', 'plex:99', 'plex:library/sections/1'].map(id => ({ id }));
  const found = await facts.forItems(items);
  expect(found.get(items[0])).toMatchObject({ rating: 'TV-MA', libraryId: '2', labels: ['grown-ups'], lineage: ['plex:2', 'plex:1'], applies: { rating: true } });
  expect(found.get(items[1])).toMatchObject({ rating: null, labels: [], applies: { rating: true } });
  expect(found.get(items[2]).applies.rating).toBe(false);
  expect(found.get(items[3])).toEqual({});
  expect(found.get(items[4])).toMatchObject({ labels: [], applies: { rating: false } });
  expect(read).toHaveBeenCalledTimes(2);
  await facts.forItems(items);
  expect(read).toHaveBeenCalledTimes(2);
  expect(facts.itemForPart(77)).toBe('3');
  expect(facts.itemForPart(78)).toBeNull();
});

it('asks again after a failed read', async () => {
  const read = reader().mockRejectedValueOnce(new Error('unreachable')), facts = new PlexContentFacts({ read });
  await expect(facts.forItems([{ id: 'plex:3' }])).rejects.toThrow('unreachable');
  expect((await facts.forItems([{ id: 'plex:3' }])).size).toBe(1);
});
