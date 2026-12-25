// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createFitnessRouter } from './fitness.mjs';
import { MediaDescriber } from '../../../../../__capabilities/content-catalog/server/media-describer.mjs';
import { FitnessConfigService } from '../application/FitnessConfigService.mjs';
import * as contentScope from "../application/contentScope.mjs";

const show = (lib) => ({ title: 'Show', thumbnail: '/t', metadata: { librarySectionID: lib } });

const appWith = ({ lib, config = { plex: { library_id: 14 } } }) => {
  const warn = vi.fn();
  const fitnessContentService = {
    getShow: vi.fn().mockResolvedValue({ kind: 'found', compoundId: 'plex:1', item: show(lib), info: {} }),
  };
  const fitnessPlayableService = {
    getPlayableEpisodes: vi.fn().mockResolvedValue({ compoundId: 'plex:1', containerItem: show(lib), info: {}, parents: {}, items: [] }),
  };
  const fitnessConfigService = Object.create(FitnessConfigService.prototype);
  fitnessConfigService.configProjection = { raw: () => config };
  const app = express();
  app.use('/', createFitnessRouter({
    fitnessContentService, fitnessPlayableService, fitnessConfigService, contentScope,
    logger: { info() {}, warn, error() {} },
  }));
  return { app, warn };
};

describe('fitness show content scope', () => {
  it('serves a show in the fitness library', async () => {
    const { app } = appWith({ lib: 14 });
    expect((await request(app).get('/show/1')).status).toBe(200);
    expect((await request(app).get('/show/1/playable')).status).toBe(200);
  });

  it('refuses a show from another library and logs it', async () => {
    const { app, warn } = appWith({ lib: 8 });
    const a = await request(app).get('/show/1');
    const b = await request(app).get('/show/1/playable');
    expect(a.status).toBe(403);
    expect(b.status).toBe(403);
    expect(a.body.code).toBe('out_of_scope');
    expect(warn).toHaveBeenCalledWith('fitness.content_scope.denied', expect.objectContaining({ library: '8', allowed: ['14'] }));
  });

  it('widens by config', async () => {
    const { app } = appWith({ lib: 8, config: { plex: { library_id: 14 }, content_scope: { show_libraries: [14, 8] } } });
    expect((await request(app).get('/show/1')).status).toBe(200);
  });
});

describe('fitness menu content scope', () => {
  const item = (lib, id) => ({ id: `plex:${id}`, title: `T${id}`, thumbnail: '/t', librarySectionID: lib, metadata: {} });
  const menuApp = ({ items, config = { plex: { library_id: 14 } }, mediaDescriber }) => {
    const warn = vi.fn();
    const fitnessContentService = { listMenu: vi.fn().mockResolvedValue({ kind: 'found', items }) };
    const fitnessConfigService = Object.create(FitnessConfigService.prototype);
    fitnessConfigService.configProjection = { raw: () => config };
    const app = express();
    app.use('/', createFitnessRouter({ fitnessContentService, fitnessConfigService, mediaDescriber, contentScope, logger: { info() {}, warn, error() {} } }));
    return { app, warn };
  };

  it('lists only items in the fitness library by default and logs the rest', async () => {
    const { app, warn } = menuApp({ items: [item(14, 1), item(8, 2), item(14, 3)] });
    const res = await request(app).get('/menu/55');
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.id)).toEqual(['plex:1', 'plex:3']);
    expect(warn).toHaveBeenCalledWith('fitness.content_scope.menu_filtered', expect.objectContaining({ menuId: '55', dropped: 1, kept: 2 }));
  });

  it('refuses every menu when menus are off', async () => {
    const { app, warn } = menuApp({ items: [item(14, 1)], config: { plex: { library_id: 14 }, content_scope: { menus: 'off' } } });
    const res = await request(app).get('/menu/55');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('menus_disabled');
    expect(warn).toHaveBeenCalledWith('fitness.content_scope.denied', expect.objectContaining({ kind: 'menu', reason: 'menus_disabled' }));
  });

  it('widens by config', async () => {
    const { app } = menuApp({ items: [item(14, 1), { ...item(8, 2), metadata: { type: 'collection' } }], config: { plex: { library_id: 14 }, content_scope: { menus: [14, 8] } } });
    expect((await request(app).get('/menu/55')).body.items).toHaveLength(2);
  });

  it("says what each item is: its words, what it belongs to and its picture", async () => {
    const mediaDescriber = new MediaDescriber({ readConfig: () => ({ library_kinds: { 14: 'sessions' } }) });
    const workouts = { id: 'plex:1', title: 'Sample Workouts', thumbnail: '/t', itemType: 'container', metadata: { type: 'show', librarySectionID: 14 } };
    const { app } = menuApp({ items: [workouts, item(8, 2)], mediaDescriber });
    const { items } = (await request(app).get('/menu/55')).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'plex:1', ...mediaDescriber.describe(workouts) });
    expect(items[0].terms.kind).toBe('sessions');
  });

  it('still lists the menu when an item cannot be described', async () => {
    const { app, warn } = menuApp({ items: [item(14, 1)], mediaDescriber: { attach() { throw new Error('no words'); } } });
    const res = await request(app).get('/menu/55');
    expect(res.body.items.map((i) => i.id)).toEqual(['plex:1']);
    expect(warn).toHaveBeenCalledWith('fitness.menu.describe_failed', { menuId: '55', error: 'no words' });
  });

  it('drops an item whose library is unknown', async () => {
    const { app } = menuApp({ items: [{ id: 'plex:9', title: 'X', metadata: {} }] });
    expect((await request(app).get('/menu/55')).body.items).toEqual([]);
  });
});
