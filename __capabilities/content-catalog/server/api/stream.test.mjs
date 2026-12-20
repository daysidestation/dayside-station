import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createNeutralStreamRouter } from './stream.mjs';
import { MintPlaybackStream } from '../application/proxy/MintPlaybackStream.mjs';
import { SourcePlaybackStreamGateway } from '../../../../__backend/src/1_adapters/proxy/SourcePlaybackStreamGateway.mjs';
import { resolvingRegistry } from '../../../../tests/_lib/resolvingRegistry.mjs';

const quiet = { info() {}, warn() {}, sampled() {} };

/** The route over the real use case and gateway; only the source is faked. */
function app(mintStream, { before } = {}) {
  const a = express();
  const gateway = new SourcePlaybackStreamGateway({ registry: resolvingRegistry(new Map([['plex', { mintStream }]])), logger: quiet });
  const releaseStreamSession = { execute: vi.fn(async ({ streamSessionId }) => ({ streamSessionId, released: true, alreadyReleased: false })) };
  const routers = [createNeutralStreamRouter({ mintPlaybackStream: new MintPlaybackStream({ gateway }), releaseStreamSession, logger: quiet })];
  a.use('/api/v1/stream', ...(before ? [before, ...routers] : routers));
  return a;
}
const found = (extra = {}) => vi.fn(async () => ({ kind: 'found', url: '/api/v1/proxy/plex/video/x.m3u8', streamSessionId: null, deliveredQuality: '240', ...extra }));

describe('GET /api/v1/stream/:contentId', () => {
  it('redirects to the minted stream and says what it delivers', async () => {
    const mintStream = found({ streamSessionId: 'abcd-1234-efgh' });
    const res = await request(app(mintStream)).get('/api/v1/stream/plex:41?quality=240&streamSession=abcd-1234-efgh').expect(302);
    expect(res.headers.location).toBe('/api/v1/proxy/plex/video/x.m3u8');
    expect(res.headers['x-delivered-quality']).toBe('240');
    expect(res.headers['x-stream-session']).toBe('abcd-1234-efgh');
    expect(mintStream).toHaveBeenCalledWith('41', { quality: '240', streamSessionId: 'abcd-1234-efgh' });
  });

  it('answers a manifest the source minted itself, uncached, with what it delivers', async () => {
    const mintStream = vi.fn(async () => ({ kind: 'found', document: { contentType: 'application/dash+xml', body: '<MPD/>' }, streamSessionId: null, deliveredQuality: '720' }));
    const res = await request(app(mintStream)).get('/api/v1/stream/plex:41?quality=720').expect(200);
    expect(res.headers['content-type']).toMatch(/^application\/dash\+xml/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-delivered-quality']).toBe('720');
    expect(res.text).toBe('<MPD/>');
  });

  it('reads start, rate, session and the web ladder caps', async () => {
    const mintStream = found();
    await request(app(mintStream)).get('/api/v1/stream/plex:41?start=300&rate=2&session=phone-1&maxResolution=720&maxVideoBitrate=4000&adaptive=false').expect(302);
    expect(mintStream).toHaveBeenCalledWith('41', {
      quality: 'auto', startSec: 300, playbackRate: 2, session: 'phone-1',
      caps: { maxResolution: '720', maxVideoBitrate: 4000, adaptive: false },
    });
  });

  it('passes an explicitly selected transport to the source', async () => {
    const mintStream = found();
    await request(app(mintStream)).get('/api/v1/stream/plex:41?transport=dash').expect(302);
    expect(mintStream).toHaveBeenCalledWith('41', { quality: 'auto', transport: 'dash' });
  });

  it('passes the chosen audio and subtitle streams', async () => {
    const mintStream = found();
    await request(app(mintStream)).get('/api/v1/stream/plex:665638?subtitleStreamID=1278358&audioStreamID=1278356').expect(302);
    expect(mintStream.mock.calls[0][1].tracks).toEqual({ audioStreamId: '1278356', subtitleStreamId: '1278358' });
  });

  it('ignores malformed track ids', async () => {
    const mintStream = found();
    await request(app(mintStream)).get('/api/v1/stream/plex:665638?subtitleStreamID=abc').expect(302);
    expect(mintStream.mock.calls[0][1]).not.toHaveProperty('tracks');
  });

  it('a bad quality or stream session is a 400 that never reaches the source', async () => {
    const mintStream = found();
    await request(app(mintStream)).get('/api/v1/stream/plex:41?quality=4k').expect(400);
    await request(app(mintStream)).get('/api/v1/stream/plex:41?streamSession=a%2Fb-cdefgh').expect(400);
    expect(mintStream).not.toHaveBeenCalled();
  });

  it('a content id with slashes reaches its source whole', async () => {
    const mintStream = vi.fn(async () => ({ kind: 'found', url: '/f', streamSessionId: null, deliveredQuality: 'source' }));
    const a = express();
    const gateway = new SourcePlaybackStreamGateway({ registry: resolvingRegistry(new Map([['files', { mintStream }]])), logger: quiet });
    a.use('/api/v1/stream', createNeutralStreamRouter({ mintPlaybackStream: new MintPlaybackStream({ gateway }), logger: quiet }));
    await request(a).get('/api/v1/stream/files:video/a%20b.mp4?quality=audio').expect(302);
    expect(mintStream).toHaveBeenCalledWith('video/a b.mp4', { quality: 'audio' });
  });

  it('a source that cannot stream answers 404 unsupported', async () => {
    const res = await request(app(found())).get('/api/v1/stream/nowhere:1').expect(404);
    expect(res.body).toMatchObject({ reason: 'unsupported' });
  });

  it('a transient failure is 503 with Retry-After, not 404', async () => {
    const res = await request(app(vi.fn(async () => ({ kind: 'transient', reason: 'metadata-unavailable' })))).get('/api/v1/stream/plex:665638').expect(503);
    expect(res.headers['retry-after']).toBe('10');
    expect(res.body).toMatchObject({ reason: 'transient', retryable: true });
  });

  it('keeps 404 for an item that is not there', async () => {
    const res = await request(app(vi.fn(async () => ({ kind: 'not_found', reason: 'metadata-missing' })))).get('/api/v1/stream/plex:665638').expect(404);
    expect(res.body).toMatchObject({ reason: 'metadata-missing' });
  });

  it('passes the singalong, readalong and ambient paths on', async () => {
    const before = express.Router();
    before.get('/singalong/:collection/:id', (req, res) => res.json({ singalong: req.params.id }));
    const mintStream = found();
    const a = app(mintStream, { before });
    await request(a).get('/api/v1/stream/singalong/hymn/2').expect(200);
    await request(a).get('/api/v1/stream/readalong/scripture/x').expect(404);
    expect(mintStream).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/stream/:contentId — a released stream session', () => {
  it('answers 410 and starts nothing', async () => {
    const mintStream = vi.fn();
    const a = express();
    const gateway = new SourcePlaybackStreamGateway({ registry: resolvingRegistry(new Map([['plex', { mintStream }]])), logger: quiet });
    const releasedSessions = { isReleased: (key) => key === 'abcd-1234-efgh' };
    a.use('/api/v1/stream', createNeutralStreamRouter({ mintPlaybackStream: new MintPlaybackStream({ gateway, releasedSessions }), logger: quiet }));
    const res = await request(a).get('/api/v1/stream/plex:41?streamSession=abcd-1234-efgh').expect(410);
    expect(res.body.reason).toBe('stream-session-released');
    expect(mintStream).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/stream/release', () => {
  const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  function releaseApp(execute) {
    const a = express();
    a.use('/api/v1/stream', createNeutralStreamRouter({ mintPlaybackStream: { execute: vi.fn() }, releaseStreamSession: { execute }, logger: quiet }));
    return a;
  }

  it('releases the named stream session of the item', async () => {
    const execute = vi.fn(async () => ({ streamSessionId: ID, released: true, alreadyReleased: false }));
    const res = await request(releaseApp(execute)).post('/api/v1/stream/release').send({ streamSessionId: ID, contentId: 'plex:41' }).expect(200);
    expect(execute).toHaveBeenCalledWith({ streamSessionId: ID, contentId: 'plex:41' });
    expect(res.body).toEqual({ streamSessionId: ID, released: true, alreadyReleased: false });
  });

  it('a malformed id is 400', async () => {
    const error = Object.assign(new Error('streamSessionId must be ...'), { name: 'ValidationError', field: 'streamSessionId' });
    const res = await request(releaseApp(vi.fn(async () => { throw error; }))).post('/api/v1/stream/release').send({ streamSessionId: '../x' }).expect(400);
    expect(res.body.field).toBe('streamSessionId');
  });
});
