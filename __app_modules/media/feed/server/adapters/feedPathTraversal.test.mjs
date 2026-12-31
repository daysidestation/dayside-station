import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlHeadlineCacheStore } from '#adapters/persistence/yaml/YamlHeadlineCacheStore.mjs';
import { YamlFeedSessionStore } from './persistence/YamlFeedSessionStore.mjs';
import { ABSEbookFeedAdapter } from './sources/ABSEbookFeedAdapter.mjs';
import { KomgaFeedAdapter } from './sources/KomgaFeedAdapter.mjs';
import { createFeedRouter } from '../api/feed.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

describe('feed paths built from caller input', () => {
  let root;
  let dataService;
  const file = relative => path.join(root, relative);
  const write = (relative, text) => {
    fs.mkdirSync(path.dirname(file(relative)), { recursive: true });
    fs.writeFileSync(file(relative), text);
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-paths-'));
    dataService = new DataService({ configService: { getDataDir: () => root, getHeadOfHousehold: () => 'alpha' } });
    write('users/beta/current/feed/diary.yml', 'items:\n  - title: fixture-secret\n');
    fs.mkdirSync(file('users/alpha/current/feed'), { recursive: true });
    fs.mkdirSync(file('users/alpha/feed/sessions'), { recursive: true });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const escape = '../../../beta/current/feed/diary';

  it('GET /headlines/:source does not follow an encoded ../ into another user', async () => {
    const store = new YamlHeadlineCacheStore({ dataService, logger });
    const stub = {};
    const app = express().use('/feed', createFeedRouter({
      headlineService: { getSourceHeadlines: (id, user) => store.loadSource(id, user) },
      feedPrincipalResolver: { resolve: () => 'alpha' },
      feedReaderService: stub, feedAssemblyService: stub, feedContentService: stub,
      feedReaderTimelineService: stub, feedScrollSessionService: stub, logger,
    }));
    const res = await request(app).get(`/feed/headlines/${encodeURIComponent(escape)}`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('fixture-secret');
  });

  it('the headline store neither reads nor writes outside its folder, and still serves a plain source', async () => {
    const store = new YamlHeadlineCacheStore({ dataService, logger });
    expect(await store.loadSource(escape, 'alpha')).toBeNull();
    expect(await store.pruneOlderThan(escape, new Date(), 'alpha')).toBe(0);
    expect(await store.saveSource('../../config/feed', { items: [] }, 'alpha')).toBe(false);
    expect(fs.existsSync(file('users/alpha/config/feed.yml'))).toBe(false);
    expect(await store.saveSource('ars-technica.com', { items: [] }, 'alpha')).toBe(true);
  });

  it('a scroll session id cannot read or overwrite another file', () => {
    const now = new Date().toISOString();
    write('users/beta/feed/sessions/theirs.yml', `updatedAt: '${now}'\nsnapshot:\n  pool: []\n`);
    const store = new YamlFeedSessionStore({ dataService });
    expect(store.load('alpha', '../../../beta/feed/sessions/theirs')).toBeNull();
    write('users/alpha/config/feed.yml', 'keep: true\n');
    expect(store.save('alpha', '../../config/feed', { pool: [] })).toBe(false);
    expect(fs.readFileSync(file('users/alpha/config/feed.yml'), 'utf8')).toBe('keep: true\n');
    expect(store.save('alpha', '0b9f6f3e-1111-4222-8333-444455556666', { pool: [] })).toBe(true);
  });

  it('an ebook detail id cannot read YAML outside the chapter cache', async () => {
    write('outside.yml', 'chapters:\n  - id: 1\n    content: fixture-secret\n');
    const adapter = new ABSEbookFeedAdapter({ absClient: {}, token: 't', mediaDir: file('media'), httpClient: {}, logger });
    fs.mkdirSync(file('media/archives/abs/chapters'), { recursive: true });
    const detail = await adapter.getDetail('../../../../outside:1');
    expect(JSON.stringify(detail)).not.toContain('fixture-secret');
  });

  it('a Komga detail id cannot read YAML outside the contents cache', async () => {
    const read = vi.fn(() => null);
    const adapter = new KomgaFeedAdapter({
      client: { host: 'http://komga.invalid' }, apiKey: 'k', dataService: { content: { read } }, httpClient: {}, logger,
    });
    await adapter.getDetail('../../../users/beta/current/feed/diary:1', {});
    expect(read).not.toHaveBeenCalled();
  });
});
