import { expect, it } from 'vitest';
import { guardPhotoClient } from './guardPhotoClient.mjs';

const desk = { id: 'desk' }, beach = { id: 'beach' };
const client = { getPersonAssets: async () => [desk, beach], searchMetadata: async () => ({ items: [desk, beach], total: 2, nextPage: '2' }),
  getAlbum: async () => ({ id: 'a', assets: [desk, beach] }), getAsset: async id => ({ id }), getPeople: async () => ['Ada'] };
const registry = { get: () => ({ permittedContent: async items => items.filter(item => item.id !== 'desk') }) };

it('applies the registered photo source\'s decision to every photo a direct reader gets', async () => {
  const guarded = guardPhotoClient(client, { registry, current: () => ({ labels: ['work'] }) });
  expect(await guarded.getPersonAssets('p')).toEqual([beach]);
  expect(await guarded.searchMetadata({})).toEqual({ items: [beach], total: 1, nextPage: '2' });
  expect((await guarded.getAlbum('a')).assets).toEqual([beach]);
  expect(await guarded.getAsset('beach')).toEqual(beach);
  await expect(guarded.getAsset('desk')).rejects.toMatchObject({ response: { status: 404 } });
  expect(await guarded.getPeople()).toEqual(['Ada']);
});

it('returns everything without a limited caller, and nothing when no photo source can decide', async () => {
  expect(await guardPhotoClient(client, { registry, current: () => null }).getPersonAssets('p')).toHaveLength(2);
  expect(await guardPhotoClient(client, { registry: null, current: () => ({}) }).getPersonAssets('p')).toEqual([]);
});
