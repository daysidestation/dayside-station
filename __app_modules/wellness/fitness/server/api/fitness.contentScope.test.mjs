// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createFitnessRouter } from './fitness.mjs';
import { FitnessConfigService } from '../application/FitnessConfigService.mjs';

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
    fitnessContentService, fitnessPlayableService, fitnessConfigService,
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
