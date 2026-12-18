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

import { Readable } from 'node:stream';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ProxyService } from '#system/proxy/ProxyService.mjs';
import { createProxyPassthroughHandlers } from '#api/v1/routers/proxy.mjs';
import { ScopedPolicyBindings } from '#apps/auth/ScopedPolicyBindings.mjs';
import { createMediaPlaybackEvaluator } from '#composition/access/mediaPlaybackEvaluator.mjs';
import { createContentFilterRouter } from '../../../../__app_modules/media/media/server/api/contentFilter.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { SESSION_COOKIE, tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { installMediaRequestAccess } from '#composition/access/householdDispatch.mjs';

const movie = '/media/movie';
const contentStream = '/media/stream/movie';
const audio = '/audio/plex/42?stream=audio';
const subtitle = '/plex/subtitles/42/7.vtt';
const dynamicStream = '/stream?src=https%3A%2F%2Fmedia.example%2Fmovie.mp4';

const direct = '/plex/library/parts/9/1/file.mp4';
const manifest = '/plex/video/:/transcode/universal/session/42/base/index.m3u8';
const segment = '/plex/video/:/transcode/universal/session/42/base/00012.ts';

function playbackFixture({ householdId = 'visitor', proxyService } = {}) {
  const mediaOwner = 'host';
  const data = Buffer.from('abcdef');
  const member = { personId: 'sam', accountId: 'acct', householdId, active: true, ageClass: 'adult', roles: ['member'], revision: 1 };
  const session = { id: 'sid', expiresAt: Date.now() + 60000, credentialRevision: 1 };
  const memberships = { forAccount: (hid, aid) => hid === member.householdId && aid === member.accountId ? member : null };
  const sessions = { resolve: ({ sid, accountId, householdId: hid }) =>
    sid === session.id && accountId === member.accountId && hid === member.householdId ? session : null };
  const jwtConfig = { issuer: 'tests', algorithm: 'HS256' };
  const secret = 'fixture-playback';
  const token = signToken({ sub: member.personId, aid: member.accountId, hid: householdId, sid: session.id },
    secret, { issuer: jwtConfig.issuer, expiresIn: 60 });
  const catalog = createFoundationActionCatalog();
  for (const id of ['media.play', 'media.queue']) {
    catalog.registerAction({ id, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] });
  }
  const policy = { householdId, revision: 1, bindings: [], groupProfiles: [], grants: ['media.play', 'media.queue'].map(action =>
    ({ action, scope: 'household', grantee: { kind: 'role', id: 'member' }, effect: 'allow' })) };
  const policies = { read: hid => hid === householdId ? policy : { householdId: hid, revision: 1, bindings: [], groupProfiles: [] } };
  memberships.snapshot = hid => ({ revision: 1, members: hid === householdId ? [member] : [] });
  const access = new AccessService({ catalog, policies, memberships, clock: Date.now, logger: {} });
  const paths = [movie, contentStream, audio, subtitle, dynamicStream, direct, manifest, segment];
  const shares = new Set(paths);
  const rules = paths.map(itemId => ({ itemId, contentId: 'plex:42', audience: 'sam',
    operations: ['play', 'audio', 'subtitle', 'range'], requirements: [] }));
  rules.push({ itemId: 'plex:42', audience: 'sam', operations: ['play'], requirements: [] },
    { itemId: 'plex:42/profile:older', audience: 'sam', operations: ['preview'], requirements: [] },
    { itemId: '/queue', audience: 'sam', operations: ['queue'], requirements: [] },
    ...['sam', 'household:host'].map(audience => ({ itemId: 'film', audience, operations: ['cast', 'resume'], requirements: [] })));
  const evaluator = createMediaPlaybackEvaluator({ ownerId: mediaOwner, accessService: access,
    bindings: new ScopedPolicyBindings({ policies, memberships }),
    dataService: { household: { readStrictEntry: (path, owner) =>
      ({ value: { rules: owner === mediaOwner && path === 'auth/media' ? rules : [] } }) } } });
  const playbackPolicy = (_req, ownerId) => new PlaybackAudiencePolicy({ ownerId, evaluator,
    participationFor: (person, host, action, now, item) => person === member.personId && host === mediaOwner
      && action === 'media.play' && shares.has(item) ? { expiresAt: session.expiresAt } : null,
    authorize: access.authorize.bind(access), runAuthorized: access.runAuthorized.bind(access),
    current: () => member.active && session.expiresAt > Date.now(),
  });
  const lookup = vi.fn();
  const reads = vi.fn(({ start = 0, end = 5 } = {}) => Readable.from([data.subarray(start, end + 1)]));
  const resource = { size: data.length, mimeType: 'application/octet-stream', open: reads };
  const tree = vi.fn(async () => { await lookup(); return { kind: 'file', resource }; });
  const getAudio = vi.fn(async () => { await lookup(); return { kind: 'audio_stream', open: () => reads() }; });
  const sidecar = vi.fn(async () => { await lookup(); return { kind: 'found', vtt: 'WEBVTT' }; });
  const open = vi.fn(async () => {
    await lookup();
    return { kind: 'stream', contentType: 'application/octet-stream', contentRange: 'bytes 0-2/6',
      contentLength: '3', acceptRanges: 'bytes', status: 206, body: Readable.toWeb(reads({ start: 0, end: 2 })) };
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.householdId = householdId; next(); });
  app.use(tokenResolver({ jwtSecret: secret, jwtConfig, sessionStore: sessions,
    scopedSessions: { memberships, credentialRevision: () => 1 } }));
  app.use(installMediaRequestAccess({ routes: { enabledFor: () => true }, mediaOwner, playbackPolicy }));
  app.use('/proxy', createProxyRouter({ logger: {}, passthroughHandlers: createProxyPassthroughHandlers(proxyService), proxyMediaService: { getMediaTreeResource: tree,
    getContentMedia: tree, getProviderAudio: getAudio }, getSubtitleSidecar: { execute: sidecar }, dynamicStreamService: { open } }));
  const filter = vi.fn(async ({ profileName }) => ({ edl: { cues: [] }, profile: { name: profileName } }));
  app.use('/content-filter', createContentFilterRouter({ getContentFilter: { execute: filter }, logger: {} }));
  const history = vi.fn(() => []);
  const save = vi.fn();
  const load = async () => new MediaQueue({ items: [{ queueId: 'first', contentId: 'film' }] });
  app.use('/media', createMediaRouter({ mediaOwner, createMediaQueue: data => new MediaQueue(data),
    householdMediaMemory: { history }, mediaQueueEvents: { changed: vi.fn() }, mediaQueueService: new MediaQueueService({ queueStore: { load, save }, logger: {} }) }));
  const send = (method, path) => request(app)[method](path).set('Cookie', SESSION_COOKIE + '=' + token);
  return { app, send, member, reads, lookup, tree, getAudio, sidecar, open, history, save, rules, policy, filter,
    revoke: () => shares.clear() };
}

it.each([movie, contentStream, dynamicStream])('delivers the admitted range just once at %s', async path => {
  const { send, reads, lookup, revoke } = playbackFixture();
  const range = () => send('get', '/proxy' + path);
  const response = await range().set('Range', 'bytes=0-2').expect(206).expect('Content-Range', 'bytes 0-2/6');
  expect(response.body).toEqual(Buffer.from('abc'));
  expect(response.headers['cache-control']).toBe('private, no-store');
  revoke();
  await range().set('Range', 'bytes=3-5').expect(403);
  expect(lookup).toHaveBeenCalledOnce();
  expect(reads).toHaveBeenCalledOnce();
});

it('serves HEAD range metadata without opening the byte source', async () => {
  const { send, reads, tree, revoke } = playbackFixture();
  const head = () => send('head', '/proxy' + movie).set('Range', 'bytes=0-2');
  await head().expect(206).expect('Content-Length', '3').expect('Content-Range', 'bytes 0-2/6');
  revoke();
  await head().expect(403);
  expect(tree).toHaveBeenCalledOnce();
  expect(reads).not.toHaveBeenCalled();
});

it.each([[audio, 'getAudio'], [subtitle, 'sidecar']])('delivers %s and denies the revoked retry before lookup', async (path, provider) => {
  const fixture = playbackFixture();
  const get = () => fixture.send('get', '/proxy' + path).set('Range', 'bytes=0-2');
  const response = await get().expect(200).expect('Cache-Control', 'private, no-store');
  if (path === audio) expect(Buffer.from(response.body)).toEqual(Buffer.from('abcdef'));
  else expect(response.text).toBe('WEBVTT');
  fixture.revoke();
  await get().expect(403);
  expect(fixture[provider]).toHaveBeenCalledOnce();
});

it.each([movie, contentStream, audio, subtitle, dynamicStream])('holds delivery if the audience changes during %s lookup', async path => {
  const { lookup, send, revoke } = playbackFixture();
  lookup.mockImplementationOnce(revoke);
  await send('get', '/proxy' + path).set('Range', 'bytes=0-2').expect(403);
});

it('holds stream open when the effective profile changes during lookup', async () => {
  const { lookup, send, reads, policy } = playbackFixture();
  lookup.mockImplementationOnce(() => {
    policy.bindings.push({ id: 'viewer', action: 'media.play', target: { kind: 'person', id: 'sam' },
      profileId: 'children', resource: { type: 'media', id: 'plex:42' } });
    policy.revision++;
  });
  await send('get', '/proxy' + movie).set('Range', 'bytes=0-2').expect(403);
  expect(reads).not.toHaveBeenCalled();
});

it('binds admission to the signed session and exact target and keeps library history private', async () => {
  const { app, send, lookup, history } = playbackFixture();
  await request(app).get('/proxy' + movie).expect(403);
  await send('get', '/proxy' + movie + '?item=other').expect(403);
  await send('get', '/media/household/history').expect(403);
  expect(lookup).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
});

it.each([['put', '/queue', 'cast'], ['get', '/queue', 'resume']])('checks the current receiver before %s %s', async (method, path, operation) => {
  const { send, rules, save } = playbackFixture({ householdId: 'host' });
  const play = () => {
    const call = send(method, '/media' + path);
    return method === 'put' ? call.send({ items: [{ contentId: 'film' }] }) : call;
  };
  await play().expect(200);
  save.mockClear();
  const receiver = rules.find(rule => rule.audience === 'household:host');
  receiver.operations = receiver.operations.filter(op => op !== operation);
  await play().expect(403);
  expect(save).not.toHaveBeenCalled();
});

it('reads an explicitly granted preview for the named title and profile only', async () => {
  const { send, app, member, policy, filter, rules, lookup } = playbackFixture({ householdId: 'host' });
  const path = '/content-filter/42/preview/older';
  const grant = { action: 'media.profile.preview', scope: 'resource', resource: { type: 'media', id: 'plex:42/profile:older' },
    grantee: { kind: 'role', id: 'member' }, effect: 'allow' };
  member.roles.push('admin');
  await send('get', path).expect(403);
  policy.grants.push(grant);
  await request(app).get(path).expect(403);
  member.ageClass = 'child';
  await send('get', path).expect(403);
  member.ageClass = 'adult';
  member.roles = ['member'];
  await send('get', path).expect(403);
  member.roles.push('admin');
  await send('get', '/content-filter/42?profile=older').expect(403);
  await send('get', '/content-filter/43/preview/older').expect(403);
  expect(filter).not.toHaveBeenCalled();
  const response = await send('get', path).expect(200).expect('Cache-Control', 'private, no-store');
  expect(response.body.profile.name).toBe('older');
  expect(filter).toHaveBeenCalledExactlyOnceWith({ ratingKey: '42', profileName: 'older' });
  rules.splice(rules.findIndex(rule => rule.itemId === movie), 1);
  await send('get', '/proxy' + movie).expect(403);
  expect(lookup).not.toHaveBeenCalled();
  policy.grants.pop();
  await send('get', path).expect(403);
  expect(filter).toHaveBeenCalledOnce();

  const foreign = playbackFixture();
  foreign.member.roles.push('admin');
  foreign.policy.grants.push(grant);
  await foreign.send('get', path).expect(403);
  expect(foreign.filter).not.toHaveBeenCalled();
});

it('reads the serving audience’s named profile and refuses a superseded exact item grant', async () => {
  const { policy, rules, send, filter, reads } = playbackFixture({ householdId: 'host' });
  policy.bindings.push({ id: 'assignment', action: 'media.play', target: { kind: 'person', id: 'sam' },
    resource: { type: 'media', id: 'plex:42' }, profileId: 'family' });
  rules.find(rule => rule.itemId === movie).profileId = 'family';
  await send('get', '/proxy' + movie).set('Range', 'bytes=0-2').expect(206);
  policy.bindings[0].profileId = 'children';
  policy.revision++;
  await send('get', '/proxy' + movie).set('Range', 'bytes=3-5').expect(403);
  await send('get', '/content-filter/42?profile=family').expect(403);
  const data = await send('get', '/content-filter/42').expect(200);
  expect(data.body.profile.name).toBe('children');
  expect(filter).toHaveBeenCalledOnce();
  expect(reads).toHaveBeenCalledOnce();
});

it('checks each Plex manifest and segment at actual upstream open', async ({ onTestFinished }) => {
  const upstream = vi.fn();
  const server = createServer((req, res) => {
    upstream(req);
    res.writeHead(req.headers.range ? 206 : 200, { 'content-type': req.url.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream',
      'cache-control': 'public' });
    res.end(req.url.endsWith('.m3u8') ? '#EXTM3U\n00012.ts' : 'abcdef');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => new Promise(resolve => server.close(resolve)));
  const proxyService = new ProxyService({ logger: {} });
  proxyService.register({ getServiceName: () => 'plex', getBaseUrl: () => 'http://127.0.0.1:' + server.address().port,
    isConfigured: () => true });
  const { send, revoke } = playbackFixture({ proxyService });
  for (const path of [manifest, segment]) {
    await send('get', '/proxy' + path).expect(200).expect('Cache-Control', 'private, no-store');
  }
  await send('get', '/proxy' + segment.replace('00012', '00013')).expect(403);
  upstream.mockImplementationOnce(revoke);
  await send('get', '/proxy' + segment).expect(403);
  await send('get', '/proxy' + manifest).expect(403);
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(upstream.mock.calls[0][0].headers.cookie).toBeUndefined();

  const review = playbackFixture({ proxyService, householdId: 'host' });
  review.member.roles.push('admin');
  const grant = { action: 'media.profile.preview', scope: 'resource', resource: { type: 'media', id: 'plex:42/profile:older' },
    grantee: { kind: 'role', id: 'admin' }, effect: 'allow' };
  review.policy.grants.push(grant);
  const preview = '/proxy/preview/42/older';
  await review.send('get', preview + direct).set('Range', 'bytes=0-2').expect(206);
  await review.send('get', preview + subtitle).expect(200);
  await review.send('get', preview + manifest).expect(403);
  await review.send('get', preview + segment).expect(403);
  await review.send('get', preview + '/content-filter/42/clips/example.mp4').expect(403);
  await review.send('get', preview + '/plex/video/:/transcode/universal/start.mpd').expect(403);
  const part = review.rules.find(rule => rule.itemId === direct);
  part.contentId = 'plex:43';
  await review.send('get', preview + direct).expect(403);
  part.contentId = 'plex:42';
  upstream.mockImplementationOnce(() => review.policy.grants.pop());
  await review.send('get', preview + direct).set('Range', 'bytes=3-5').expect(403);
  await review.send('head', preview + direct).set('Range', 'bytes=0-2').expect(403);
  await review.send('get', preview + subtitle).expect(403);
  expect(review.sidecar).toHaveBeenCalledOnce();
  expect(upstream).toHaveBeenCalledTimes(5);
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
