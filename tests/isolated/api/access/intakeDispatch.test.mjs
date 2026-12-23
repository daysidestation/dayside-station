import { InMemoryRequestDeduplicationStore } from '#adapters/http/InMemoryRequestDeduplicationStore.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createNutribotRouter } from '../../../../__app_modules/wellness/nutribot/server/api/routers/nutribot.mjs';
import { createJournalistRouter } from '../../../../__app_modules/personal/journalist/server/api/journalist.mjs';
import { createHomebotRouter } from '../../../../__app_modules/household/homebot/server/api/homebot.mjs';
import { createPlaybackSettingsRouter } from '../../../../__capabilities/playback/server/api/playbackSettings.mjs';

async function fixture() {
  const catalog = createFoundationActionCatalog();
  const dispatch = vi.fn(async () => ({}));
  const member = { householdId: 'home', personId: 'p', storageKey: 'owner', accountId: 'a', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const phone = { id: 'phone', kind: 'device', householdId: 'home', credentialId: 'cred', version: 1,
    owner: member, grants: [{ action: 'nutrition.intake.write', scope: 'resource', grantee: { kind: 'device', id: 'phone' },
      resource: { type: 'person', id: 'p' }, effect: 'allow' }] };
  const grants = ['nutrition.report.read', 'playback-settings.write', 'feed.export'].map(action => ({
    id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  })).concat(phone.grants);
  const runtime = {
    catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => true },
    accessService: new AccessService({
      catalog, memberships: directory, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) },
    }),
  };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use((req, _res, next) => {
        req.householdId = 'home';
        if (req.get('test-session')) req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
          session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        if (req.get('test-phone')) req.verifyWorkload = async () => phone;
        next();
      });
      app.use('/api/v1', permissionGate({ requireAdmission: true,
        appRoutes: { nutribot: ['nutribot/*'], journalist: ['journalist/*'], homebot: ['homebot/*'], playback: ['playback-settings/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use('/api/v1/nutribot/webhook', express.json());
      app.use('/api/v1/nutribot', createNutribotRouter({ report: dispatch }, {
        idempotencyStore: new InMemoryRequestDeduplicationStore(), secretToken: 'fixture', webhookHandler: (req, res) => { dispatch(req.body.update_id); res.sendStatus(200); },
        logger: { warn() {}, info() {}, debug() {}, error() {} },
        quickInput: { text: {
          available: () => true, deviceAllowed: () => true, conversationFor: () => 'bot:one',
          admission: () => ({ allowed: true }), submit: async data => { await dispatch(data); return { kind: 'accepted' }; },
        } },
      }));
      const bot = () => ({
        idempotencyStore: new InMemoryRequestDeduplicationStore(), secretToken: 'fixture', webhookHandler: (req, res) => { dispatch(req.body.update_id); res.sendStatus(200); },
        logger: { warn() {}, info() {}, debug() {}, error() {} },
      });
      app.use('/api/v1/journalist', express.json(), createJournalistRouter({}, bot()));
      app.use('/api/v1/homebot', express.json(), createHomebotRouter(bot()));
      app.use('/api/v1/playback-settings', express.json(), createPlaybackSettingsRouter({
        viewerForRequest: () => ({ participant_id: 'other' }),
        recordPlaybackChoice: { execute: dispatch },
      }));
      return app;
    },
  });
  return { app: request(result), dispatch, phone };
}

it('binds reports and playback choices to the current storage owner', async () => {
  const { app, dispatch } = await fixture();
  const path = '/api/v1/nutribot/report';
  await app.get(path).set('test-session', 'yes').expect(200);
  await app.get(path + '?chatId=other').set('test-session', 'yes').expect(403);
  await app.post('/api/v1/playback-settings/choice').set('test-session', 'yes').send({ contentId: 'one', choice: {} }).expect(200);
  expect(dispatch.mock.calls).toEqual([[{ userId: 'owner' }], [expect.objectContaining({ participantId: 'owner', deviceId: null })]]);
});

it('requires a device credential for the named meal owner and rechecks the grant', async () => {
  const { app, dispatch, phone } = await fixture();
  const post = () => app.post('/api/v1/nutribot/text?user=owner').set('X-Dayside-Device', 'fleet:phone')
    .set('X-Dayside-Input-Id', 'meal-1').type('text/plain').send('soup');
  await post().expect(403);
  await post().set('test-phone', 'yes').expect(200);
  phone.grants.length = 0;
  await post().set('test-phone', 'yes').expect(403);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0].username).toBe('owner');
});

it.each(['nutribot', 'journalist', 'homebot'])('requires the %s webhook secret before remembering the update or delivering it', async bot => {
  const { app, dispatch } = await fixture();
  const update = { update_id: 1, message: { chat: { id: 4 }, message_id: 1, text: 'meal' } };
  const send = () => app.post(`/api/v1/${bot}/webhook`).send(update);
  const post = token => send().set('X-Telegram-Bot-Api-Secret-Token', token);
  await send().expect(403);
  await post('fixture').set('test-session', 'yes').expect(403);
  await post('wrong').expect(200);
  expect(dispatch).not.toHaveBeenCalled();
  await post('fixture').expect(200);
  await post('fixture').expect(200);
  expect(dispatch.mock.calls).toEqual([[1]]);
});
