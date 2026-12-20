import { describe, expect, it } from 'vitest';
import { PhoneNfcTagAdmin } from './PhoneNfcTagAdmin.mjs';
import { build } from '../../../../tests/isolated/composition/phoneNfcFixtures.mjs';

function setup() {
  const { repo: tags } = build({
    files: {
      'triggers/bindings/nfc/stickers': {
        '04aa': { note: 'Movie night', phone_action: true, action: 'scene', scene: 'scene.movie_night' },
      },
      'triggers/bindings/nfc/books': {},
    },
  });
  return { admin: new PhoneNfcTagAdmin({ tags, adminOf: () => ({ require: 'unlock' }) }), tags };
}

describe('action tags on an admin phone', () => {
  it('execute normally, but open the editor only in edit mode', async () => {
    const { admin } = setup();
    expect(await admin.describe({ deviceId: 'phone', uid: '04aa' })).toBeNull();
    const view = await admin.describe({ deviceId: 'phone', uid: '04aa', edit: true });
    expect(view).toMatchObject({
      state: 'action',
      mapping: { title: 'Movie night', trigger: { action: 'scene', scene: 'scene.movie_night' } },
    });
  });

  it('requires the inspected revision and normalizes a trigger', async () => {
    const { admin, tags } = setup();
    const request = {
      deviceId: 'phone',
      requestId: 'request-1',
      op: 'map',
      uid: '04aa',
      trigger: { action: 'scene', scene: 'movie_day' },
      lockState: 'unlocked',
    };
    expect((await admin.handle(request)).status).toBe('BAD_REQUEST');
    const out = await admin.handle({ ...request, revision: tags.revisionFor('04aa') });
    expect(out).toMatchObject({
      ok: true,
      status: 'admin',
      admin: { mapping: { trigger: { action: 'scene', scene: 'scene.movie_day' } } },
    });
  });
});
