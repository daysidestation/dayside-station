// The admin list routes take :type and :name from the caller; neither may name
// a file outside {dataDir}/content/lists/<type>/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { YamlListDatastore } from '../../../../__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs';
import { ListConfigCodec } from '../../../../__capabilities/content-catalog/server/adapters/providers/list/ListConfigCodec.mjs';
import { ListManagementService } from '../../../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs';
import { createAdminContentRouter } from '../../../../__capabilities/content-catalog/server/api/admin/content.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const SECRET = 'token: fixture-secret\n';
const ESCAPES = ['../../../household/auth/sample', '..', '.', '', 'nested/name', 'back\\slash', '/etc/hosts', 'nul\0byte'];

describe('content lists stay inside the lists tree', () => {
  let dataDir;
  let secret;
  let store;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'list-traversal-'));
    secret = path.join(dataDir, 'household', 'auth', 'sample.yml');
    fs.mkdirSync(path.dirname(secret), { recursive: true });
    fs.writeFileSync(secret, SECRET);
    fs.mkdirSync(path.join(dataDir, 'content', 'lists', 'menus'), { recursive: true });
    store = new YamlListDatastore({ dataDir, listConfigCodec: ListConfigCodec });
  });
  afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const operations = {
    getList: (type, name) => store.getList(type, name),
    saveList: (type, name) => store.saveList(type, name, undefined, { metadata: {}, sections: [{ items: [] }] }),
    createList: (type, name) => store.createList(type, name),
    deleteList: (type, name) => store.deleteList(type, name),
  };

  for (const [operation, run] of Object.entries(operations)) {
    it(`${operation} refuses a name that is not one file name`, () => {
      for (const name of ESCAPES) {
        expect(() => run('menus', name), JSON.stringify(name)).toThrow(expect.objectContaining({ name: 'ValidationError' }));
      }
      expect(fs.readFileSync(secret, 'utf8')).toBe(SECRET);
    });

    it(`${operation} refuses an unknown type`, () => {
      expect(() => run('../../household/auth', 'sample')).toThrow(expect.objectContaining({ name: 'ValidationError' }));
      expect(fs.readFileSync(secret, 'utf8')).toBe(SECRET);
    });
  }

  it('listByType refuses an unknown type', () => {
    expect(() => store.listByType('../../household/auth')).toThrow(expect.objectContaining({ name: 'ValidationError' }));
  });

  it('keeps hand-written names with spaces, capitals, dots and underscores', () => {
    for (const name of ['Kids Movies', 'fhe_2.0', "mom's-list", '..draft']) {
      expect(store.createList('menus', name), name).toBe(true);
      expect(store.getList('menus', name)).not.toBeNull();
      expect(store.deleteList('menus', name)).toBe(true);
    }
  });

  it('answers 400 over HTTP and leaves the outside file alone', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1/admin/content', createAdminContentRouter({
      householdContext: { resolve: () => 'home' },
      listManagementService: new ListManagementService({ listStore: store, logger: {} }),
      logger: {},
    }));
    app.use(errorHandlerMiddleware());
    const url = '/api/v1/admin/content/lists/menus/..%2F..%2F..%2Fhousehold%2Fauth%2Fsample';

    for (const call of [
      request(app).get(url),
      request(app).delete(url),
      request(app).put(url).send({ items: [] }),
      request(app).put(`${url}/settings`).send({ title: 'x' }),
    ]) {
      const response = await call;
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).not.toContain('fixture-secret');
    }
    expect(fs.readFileSync(secret, 'utf8')).toBe(SECRET);
  });
});
