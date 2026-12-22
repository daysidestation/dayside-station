import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { createShareRouter } from './server/api/share.mjs';
import { ShareRouter } from './server/application/ShareRouter.mjs';
import { ShareGateway } from './server/application/ShareGateway.mjs';
import { sharePolicy } from './server/domain/sharePolicy.mjs';

const owner = '__app_modules/household/share';
const path = '/api/v1/share/preview';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

it('describes a shared link only for a caller holding the matching household grant', async () => {
  const catalog = new ActionCatalog([]);
  const member = { householdId: 'home', personId: 'p', storageKey: 'reader', accountId: 'a', ageClass: 'adult', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const grants = [];
  const grant = action => grants.push({ id: action, action, effect: 'allow', scope: 'household', grantee: { kind: 'account', id: 'a' } });
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const handler = { kind: 'media', matches: url => url.startsWith('https://video.example/'), accept: vi.fn(),
    preview: vi.fn(async () => ({ kind: 'video', provider: 'example', title: 'Garden tour', channel: 'Example', thumbnail: null, durationSec: 90 })) };
  const gateway = new ShareGateway({ destinations: [], labels: {}, fallback: null, logger });
  const policy = sharePolicy({ default_target: 'den-tv', targets: { 'den-tv': { label: 'Den' } } });
  const endpoint = (_req, res) => res.sendStatus(500);
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use((req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer account-fixture') {
          req.user = { sub: 'p', hid: 'home' };
          req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1/share', createShareRouter({ policy, logger, endpoints: { default: endpoint, byTarget: new Map() },
        router: new ShareRouter({ handlers: [handler], gateway, logger }) }));
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 3,
    owned: row => row.operation.endsWith(' ' + path) });
  const app = request(capture.result);
  const account = req => req.set('Authorization', 'Bearer account-fixture');
  const valid = (method, response) => expect(validateApiPayload(
    compiled.openApi.paths[path][method].responses[response.status].content['application/json'].schema, response.body, compiled.openApi)).toEqual([]);
  const link = { url: 'https://video.example/a' };
  await app.post(path).send(link).expect(401);
  await account(app.post(path)).send(link).expect(403);
  await account(app.get(path)).query(link).expect(403);
  expect(handler.preview).not.toHaveBeenCalled();
  grant('share.read');
  valid('get', await account(app.get(path)).query(link).expect(200));
  await account(app.head(path)).query(link).expect(200);
  // Reading never implies the posted form.
  await account(app.post(path)).send(link).expect(403);
  grant('share.write');
  const posted = await account(app.post(path)).send(link).expect(200);
  expect(posted.body.title).toBe('Garden tour');
  valid('post', posted);
  valid('post', await account(app.post(path)).send({ text: '1' }).expect(200));
  valid('post', await account(app.post(path)).send({}).expect(400));
  valid('post', await account(app.post(path)).type('text').send('x').expect(415));
  expect(handler.accept).not.toHaveBeenCalled();
});
