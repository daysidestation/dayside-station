/**
 * No list is owned elsewhere any more (the agenda's legacy aliases are gone):
 * the routers take no alias resolver. `_ownership` keeps its answer's shape,
 * `{alias: null}`, for the screens that still ask it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import { createListRouter } from './list.mjs';
import { createAdminContentRouter } from './admin/content.mjs';

// A resolver as the retired one answered: were it still read, a list would move.
const aliases = { resolve: () => ({ owner: 'agenda', canonicalContentId: 'agenda:moved', adminUrl: '/admin/moved' }) };

let server;
const serve = async (path, router) => {
  const app = express();
  app.use(express.json());
  app.use(path, router);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  return `http://127.0.0.1:${server.address().port}${path}`;
};
afterEach(() => new Promise((resolve) => (server ? server.close(resolve) : resolve())));

describe('list ownership', () => {
  it('answers no alias from _ownership, whatever is passed in', async () => {
    const base = await serve('/list', createListRouter({ browseCatalog: {}, listBrowse: { browse: async () => ({}) }, resourceAliases: aliases, logger: { debug() {}, info() {}, warn() {}, error() {} } }));
    const response = await fetch(`${base}/_ownership/menu/fhe`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ alias: null });
  });

  it('never answers an admin list request as moved', async () => {
    const listManagementService = { canonicalCreateName: (name) => name, getOverview: () => ({}), getList: () => ({ name: 'fhe', items: [] }) };
    const base = await serve('/content', createAdminContentRouter({
      householdContext: { resolve: () => 'home' }, listManagementService, resourceAliases: aliases,
      logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } },
    }));
    const response = await fetch(`${base}/lists/menus/fhe`);
    expect(response.status).not.toBe(409);
  });
});
