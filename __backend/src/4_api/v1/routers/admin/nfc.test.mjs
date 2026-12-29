import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAdminNfcRouter } from './nfc.mjs';
it('requires a household session and refuses supplied identities', async () => {
  const manager = {
    handle: vi.fn(async () => {
      throw Object.assign(new Error(), { status: 409 });
    }),
  };
  const app = express()
    .use(express.json())
    .use((req, res, next) => {
      if (req.headers.cookie) req.authIdentity = { actor: { kind: 'account' }, session: {}, householdId: 'home' };
      next();
    })
    .use(createAdminNfcRouter({ manager, authorize: (_req, effect) => effect({ canRead: true, canMap: true }) }));
  const anonymous = await request(app).post('/').send({ op: 'read' });
  const send = (body) => request(app).post('/').set('Cookie', 'sid=x').send(body);
  const foreignHousehold = await send({ op: 'read', householdId: 'other' });
  for (const key of ['deviceId', 'userId', 'hid', 'homeId', 'household']) {
    await send({ op: 'read', [key]: null }).expect(403);
  }
  await send({ op: 'read', unknown: 'value' }).expect(400);
  await send({ op: 'read' }).set('X-Dayside-Device', 'fleet:phone').expect(403);
  const stale = await send({ op: 'map', revision: 'old', uid: '04aa', contentId: 'plex:1' });
  expect([anonymous.status, foreignHousehold.status, stale.status]).toEqual([401, 403, 409]);
  expect(manager.handle).toHaveBeenCalledOnce();
});

import { createDeviceRouter } from '../device.mjs';
import { build } from '../../../../../../tests/isolated/composition/phoneNfcFixtures.mjs';
import { NfcTagManager } from '../../../../../../__capabilities/device-dispatch/server/application/NfcTagManager.mjs';
import { createPhoneNfcTagAdmin } from '../../../../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';

function clients() {
  const { repo: tags } = build();
  const dispatch = vi.fn();
  const grants = { canRead: true, canMap: true, canRemove: true };
  const manager = new NfcTagManager({
    tags,
    householdId: 'home',
    userService: { getHouseholdRoster: () => [{ id: 'a', name: 'Ana' }] },
    nfcUsage: {
      usageFor: () => ({
        events: [{ eventId: 'use', reader: 'desk', atMs: 10, kind: 'content', outcome: 'played' }],
      }),
    },
  });
  const phoneNfcAdmin = createPhoneNfcTagAdmin({ tags, manager, deviceConfigOf: () => ({ nfc_admin: true }) });
  const phoneInbox = { serves: () => true, authorize: (_, token) => ({ ok: token === 'Bearer t' }) };
  const app = express()
    .use(express.json())
    .use('/device', createDeviceRouter({ phoneInbox, phoneNfcAdmin, phoneNfcTaps: { handleTap: dispatch } }))
    .use((req, res, next) => {
      req.user = { sid: 'session', hid: 'home' };
      next();
    })
    .use(createAdminNfcRouter({ manager, authorize: (_, effect) => effect(grants) }));
  let id = 0;
  return {
    dispatch,
    grants,
    web: (body) => request(app).post('/').send(body),
    phone: async (body) =>
      (
        await request(app)
          .post('/device/phone/nfc/admin')
          .set('Authorization', 'Bearer t')
          .send({ requestId: 'request-' + ++id, lockState: 'unlocked', ...body })
          .expect(200)
      ).body,
  };
}

it('browserChangeVisibleToPhone', async () => {
  const { web, phone, dispatch } = clients();
  const uid = '04aa';
  const before = await phone({ op: 'read', uid });
  await web({ op: 'map', uid, revision: before.admin.revision, personId: 'a' }).expect(200);
  const phoneRead = await phone({ op: 'read', uid });
  expect(phoneRead.admin.state).toBe('person');
  await web({ op: 'remove', uid, revision: phoneRead.admin.revision }).expect(200);
  const afterRemoval = await phone({ op: 'read', uid });
  expect(afterRemoval.admin.state).toBe('unmapped');
  expect(afterRemoval.admin.history).toEqual(before.admin.history);
  expect(dispatch).not.toHaveBeenCalled();
});

it('phoneWriteInvalidatesOpenBrowserForm', async () => {
  const { web, phone, dispatch, grants } = clients();
  const uid = '04aa';
  const {
    body: {
      admin: { revision },
    },
  } = await web({ op: 'read', uid }).expect(200);
  await phone({ op: 'map', uid, revision, trigger: { action: 'scene', scene: 'dusk' } });
  const staleBrowserSave = await web({ op: 'map', uid, revision, personId: 'a' });
  expect(staleBrowserSave.status).toBe(409);
  const current = await phone({ op: 'read', uid });
  expect(current.admin.mapping.trigger.scene).toBe('scene.dusk');
  grants.canMap = false;
  await web({ op: 'map', uid, revision: current.admin.revision, personId: 'a' }).expect(403);
  const protectedTag = await phone({ op: 'read', uid: '04bb' });
  await web({ op: 'remove', uid: '04bb', revision: protectedTag.admin.revision }).expect(403);
  expect(dispatch).not.toHaveBeenCalled();
});

import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';

const operations = loadContractManifests(['__capabilities/device-dispatch'])[0].operations
  .filter(row => row.operation === 'POST /api/v1/admin/household/nfc');
const { requestBody, responses } = operations[0].http;
const bodySchema = requestBody.content['application/json'].schema;
const accepts = (schema, value) => validateApiPayload(schema, value, {}).length === 0;

it('documents every answer the household NFC command gives (IF11.1)', async () => {
  expect(operations.map(row => row.variant)).toEqual(['read', 'map', 'remove']);
  const { web } = clients();
  const uid = '04aa';
  const json = status => responses[status].content['application/json'].schema;
  const list = await web({ op: 'read' }).expect(200);
  const before = await web({ op: 'read', uid }).expect(200);
  const map = { op: 'map', uid, revision: before.body.admin.revision, personId: 'a' };
  const mapped = await web(map).expect(200);
  const remove = { op: 'remove', uid, revision: mapped.body.admin.revision };
  const stale = await web(map).expect(409);
  const removed = await web(remove).expect(200);
  for (const { body } of [list, before, mapped, removed]) expect(validateApiPayload(json(200), body, {})).toEqual([]);
  expect(validateApiPayload(json(409), stale.body, {})).toEqual([]);
  for (const body of [{ op: 'read' }, { op: 'read', uid }, map, remove]) expect(accepts(bodySchema, body)).toBe(true);
  for (const body of [{ ...map, note: 'extra' }, { op: 'other' }, { ...map, revision: 'old' }, {}]) {
    expect(accepts(bodySchema, body)).toBe(false);
    expect((await web(body)).status).toBe(400);
  }
  for (const status of [400, 401, 403, 503]) expect(responses[status].content).toHaveProperty(['text/plain']);
});

it('refuses a writer who may not read, with nothing changed (IF11.1)', async () => {
  const { web, grants } = clients();
  const uid = '04aa';
  const { revision } = (await web({ op: 'read', uid }).expect(200)).body.admin;
  grants.canRead = false;
  await web({ op: 'read', uid }).expect(403);
  await web({ op: 'map', uid, revision, personId: 'a' }).expect(403);
  await web({ op: 'remove', uid, revision }).expect(403);
  grants.canRead = true;
  expect((await web({ op: 'read', uid }).expect(200)).body.admin.revision).toBe(revision);
});
