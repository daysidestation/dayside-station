// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { MediaQueueService } from "../../../../__app_modules/media/media/server/application/MediaQueueService.mjs";
import { MediaQueue } from "../../../../__app_modules/media/media/server/domain/entities/MediaQueue.mjs";
import { MediaQueueCommandService } from "../../../../__app_modules/media/media/server/application/MediaQueueCommandService.mjs";
import request from 'supertest';
import express from 'express';
import { createProxyRouter } from '#api/v1/routers/proxy.mjs';
import { createMediaRouter } from '../../../../__app_modules/media/media/server/api/media.mjs';
import { PlaybackAudiencePolicy } from '../../../../__app_modules/media/media/server/application/PlaybackAudiencePolicy.mjs';

it('Authorize shared media delivery', async () => {
  const actor = { householdId: 'visitor', membership: { personId: 'sam' } };
  const audience = 'sam';
  let shared = true;
  const evaluator = { check: vi.fn(() => ({ effect: 'allow' })) };
  const policy = new PlaybackAudiencePolicy({
    ownerId: 'host', clock: () => 10, evaluator,
    participationFor: (person, host, action, itemTime, item) =>
      shared && item === '/media/movie' && action === 'media.play' ? { expiresAt: 15 } : null,
    runAuthorized: async (input, effect) => await input.revalidate() && effect(),
    current: () => true,
  });
  const authorize = (itemId, operation) => policy.authorizePlayback({ actor, itemId, audience, operation });
  const sharedPlay = await authorize('/media/movie', 'play');
  expect(sharedPlay).toMatchObject({ ownerId: 'host', audience, expiresAt: 15 });
  const libraryAdmin = await authorize('/media/movie', 'admin');
  const history = vi.fn(() => []);
  const read = vi.fn(() => ({ kind: 'not_found' }));
  const app = express();
  app.use((req, res, next) => { req.householdId = actor.householdId; req.authorizePlayback = authorize; next(); });
  app.use('/proxy', createProxyRouter({ proxyMediaService: { getMediaTreeResource: read } }));
  app.use('/media', createMediaRouter({ createMediaQueue: vi.fn(), householdMediaMemory: { history } }));
  await request(app).get('/media/household/history').expect(403);
  await request(app).get('/proxy/media/movie').set('Range', 'bytes=0-10').expect(404);
  expect(read).toHaveBeenCalledOnce();
  evaluator.check.mockReturnValueOnce({ effect: 'deny' });
  expect((await authorize('/media/movie', 'cast')).ok).toBe(false);
  shared = false;
  read.mockClear();
  for (const path of ['/media/movie','/audio/plex/movie','/plex/subtitles/1/2']) {
    await request(app).get('/proxy' + path).set('Range', 'bytes=11-20').expect(403);
  }
  expect([sharedPlay.ok, libraryAdmin.ok, history.mock.calls.length, read.mock.calls.length]).toEqual([true,false,0,0]);
});

it('rechecks the audience, expiry and every queued item before mutation', async () => {
  let now = 10;
  const actor = { householdId: 'host', membership: { personId: 'sam' } };
  const policy = new PlaybackAudiencePolicy({
    ownerId: 'host', clock: () => now, current: () => true,
    evaluator: { check: ({ resource }) => ({ effect: resource.id === 'blocked' ? 'deny' : 'allow', validUntil: 20 }) },
    runAuthorized: async (input, effect) => await input.revalidate() && effect(),
  });
  const authorize = (itemId, operation, audience = 'sam') =>
    policy.authorizePlayback({ actor, itemId, audience, operation });
  expect((await authorize('film', 'resume', 'other')).ok).toBe(false);
  const replace = vi.fn();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.householdId = actor.householdId; req.authorizePlayback = authorize; next(); });
  app.use(createMediaRouter({ createMediaQueue: data => new MediaQueue(data), mediaQueueService: new MediaQueueService({ queueStore: { save: replace } }) }));
  await request(app).put('/queue').send({ items: [{ contentId: 'film' }, { contentId: 'blocked', addedFrom: 'CAST' }] }).expect(403);
  expect(replace).not.toHaveBeenCalled();
  now = 20;
  expect((await authorize('film', 'resume')).ok).toBe(false);
});

it('checks the household receiving a cast and permits removal of revoked items', async () => {
  const save = vi.fn();
  const load = async () => new MediaQueue({ items: [{ queueId: 'old', contentId: 'revoked' }] });
  const queues = new MediaQueueService({ queueStore: { save, load }, logger: {} });
  const changed = vi.fn();
  const app = express();
  const policy = new PlaybackAudiencePolicy({
    ownerId: 'host', current: () => true,
    evaluator: { check: ({ audience, operation, resource }) => ({
      effect: resource.id === 'revoked' || (operation === 'cast' && audience === 'household:host') ? 'deny' : 'allow',
    }) },
    runAuthorized: async (input, effect) => await input.revalidate() && effect(),
  });
  app.use(express.json());
  app.use((req, res, next) => {
    req.householdId = 'host';
    req.authorizePlayback = (itemId, operation) => policy.authorizePlayback({
      actor: { householdId: 'host', membership: { personId: 'sam' } }, audience: 'sam', itemId, operation,
    });
    next();
  });
  app.use(createMediaRouter({ createMediaQueue: data => new MediaQueue(data), mediaQueueService: queues, mediaQueueEvents: { changed } }));
  await request(app).put('/queue').send({ items: [{ contentId: 'film', addedFrom: 'SEARCH' }] }).expect(403);
  const commands = new MediaQueueCommandService({ queues, publications: { changed }, createQueueId: () => 'new' });
  await commands.execute({ action: 'queue', householdId: 'host', contentId: 'film' });
  expect(save).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  await request(app).delete('/queue/items/old').expect(200);
  expect(save).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ items: [] }), undefined);
});
