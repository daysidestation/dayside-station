// @vitest-environment node
/** What each kind of album grant lets out. The album here has more in it than any guest may see. */
import Ajv2020 from 'ajv/dist/2020.js';
import { expect, it } from 'vitest';
import { Sharing } from '../../server/public.mjs';
import { albumOperations } from './albums.mjs';

const album = { title: 'Lake days', folder: '/private/lake', photos: [
  { id: 'one', caption: 'The boat', png: 'BYTES', location: { lat: 1, lon: 2 } },
  { id: 'two', caption: 'Lunch', png: 'BYTES', location: { lat: 3, lon: 4 } }] };
const operations = albumOperations(() => ({ lake: album }));

/** The answer of albums.view, exactly. A new field on a photo must be added here on purpose. */
const contract = new Ajv2020().compile({ type: 'object', additionalProperties: false, properties: {
  title: { type: 'string' },
  photos: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' }, caption: { type: 'string' } } } } } });

async function guest(...grants) {
  let saved, next = 0;
  const sharing = new Sharing({ createId: () => 'id-' + (next += 1), digest: async text => text,
    store: { read: async () => saved, change: async act => { saved = act(saved); } } });
  const { id } = await sharing.invite({ grants, lastsMs: 1000, expiresAt: Date.now() + 1000 });
  const session = await sharing.sessions.redeem({ invitation: id, key: 'k', prove: async () => true });
  return async (operation, input) => {
    const decision = await sharing.access.decide({ session, operation, resource: 'lake' });
    return decision && decision.project(await operations[operation].run({ resource: 'lake', input }));
  };
}
const photos = [{ id: 'one', caption: 'The boat' }, { id: 'two', caption: 'Lunch' }];

it('IF12.3: the contract refuses a photo with an unknown field', () => {
  expect(contract({ title: 'Lake days', photos })).toBe(true);
  for (const extra of [{ png: 'BYTES' }, { location: { lat: 1, lon: 2 } }]) {
    expect(contract({ title: 'Lake days', photos: [{ ...photos[0], ...extra }] })).toBe(false);
  }
});

it('IF12.3: a view-only grant carries titles, IDs and captions, and no photo', async () => {
  const ask = await guest({ operation: 'albums.view', resource: 'lake', fields: ['title', 'photos'] });
  const answer = await ask('albums.view');
  expect(answer).toEqual({ title: 'Lake days', photos });
  expect(contract(answer)).toBe(true);
  expect(await ask('albums.photo', { id: 'one' })).toBeNull();
});

it('IF12.3: a grant with no field list, or one that names a private field, gets no more', async () => {
  for (const fields of [null, ['title', 'photos', 'folder']]) {
    const answer = await (await guest({ operation: 'albums.view', resource: 'lake', fields }))('albums.view');
    expect(answer).toEqual({ title: 'Lake days', photos });
    expect(contract(answer)).toBe(true);
  }
});

it('IF12.3: a photo-only grant gives one photo and never the album', async () => {
  const ask = await guest({ operation: 'albums.photo', resource: 'lake' });
  expect(await ask('albums.view')).toBeNull();
  expect(await ask('albums.photo', { id: 'one' })).toEqual({ png: 'BYTES' });
  await expect(ask('albums.photo', { id: 'other' })).rejects.toMatchObject({ code: 'forbidden' });
});
