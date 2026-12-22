import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { inheritHttp } from './inheritedHttp.mjs';

it('lets HEAD skip earlier unsupported command layers but refuses a supported unclassified method', async () => {
  const catalog = createFoundationActionCatalog();
  const runtime = { catalog, routes: { enabledFor: () => true } };
  const opaque = [];
  const inherited = inheritHttp({ runtime, primary: 'home', enforce: true }, opaque);
  const app = express();
  app.use((req, _res, next) => {
    req.householdId = 'home';
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' }, session: { id: 's' } };
    req.personal = { personId: 'p', storageKey: 'reader' };
    req.personalAdmission = ['GET', 'HEAD'].includes(req.method) ? 'life.history' : 'life.write';
    next();
  });
  const path = '/api/v1/life/fixture';
  const post = vi.fn((_req, res) => res.sendStatus(201));
  const patch = vi.fn((_req, res) => res.sendStatus(204));
  const read = vi.fn((_req, res) => res.json({ subject: 'reader' }));
  const unclassified = vi.fn((_req, res) => res.sendStatus(204));
  app.post(path, post);
  inherited.classify('POST', path, app.router.stack.at(-1), false);
  app.patch(path, patch);
  inherited.classify('PATCH', path, app.router.stack.at(-1), false);
  app.route(path).get(read).delete(unclassified);
  const layer = app.router.stack.at(-1);
  inherited.classify('GET', path, layer, false);
  inherited.classify('HEAD', path, layer, false);
  // The same fallback must not reach a GET handler when a matching layer
  // supports HEAD but classification did not register that exact method.
  const unclassifiedHeadPath = '/api/v1/life/unclassified-head';
  app.get(unclassifiedHeadPath, read);
  inherited.classify('GET', unclassifiedHeadPath, app.router.stack.at(-1), false);
  inherited.install();
  expect(opaque).toEqual([]);
  await request(app).head(path).expect(200);
  expect(read).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
  expect(patch).not.toHaveBeenCalled();
  await request(app).get(path).expect(200, { subject: 'reader' });
  await request(app).post(path).expect(201);
  await request(app).patch(path).expect(204);
  await request(app).delete(path).expect(403);
  await request(app).head(unclassifiedHeadPath).expect(403);
  expect(post).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(unclassified).not.toHaveBeenCalled();
});
