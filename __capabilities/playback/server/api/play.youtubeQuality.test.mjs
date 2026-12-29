// @vitest-environment node
import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createPlayRouter } from './play.mjs';
import { createNeutralStreamRouter } from '../../../content-catalog/server/api/stream.mjs';
import { PlaybackReadService } from '../application/services/PlaybackReadService.mjs';
import { PlayResponseService } from '../application/services/PlayResponseService.mjs';
import { RegistryContentCatalogGateway } from '../../../content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { MintPlaybackStream } from '../../../content-catalog/server/application/proxy/MintPlaybackStream.mjs';
import { SourcePlaybackStreamGateway } from '../../../../__backend/src/1_adapters/proxy/SourcePlaybackStreamGateway.mjs';
import { YouTubeAdapter } from '../../../../__backend/src/1_adapters/content/media/youtube/YouTubeAdapter.mjs';
import { YouTubeContentSource } from '../../../../__backend/src/1_adapters/content/media/youtube/YouTubeContentSource.mjs';
import { PIPED_STREAMS } from '../../../../__backend/src/1_adapters/content/media/youtube/fixtures/pipedStreams.fixture.mjs';
import { YouTubeYtDlpLookup } from '../../../../__backend/src/1_adapters/content/media/youtube/YouTubeYtDlpLookup.mjs';
import { YTDLP_INFO, dashMp4Head } from '../../../../__backend/src/1_adapters/content/media/youtube/fixtures/ytDlpInfo.fixture.mjs';
import { pickPlayableFormat } from '../../../../__app_modules/media/media-library/server/adapters/YtDlpAdapter.mjs';
import { resolvingRegistry } from '../../../../tests/_lib/resolvingRegistry.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {}, sampled() {} };
const VID = 'Fx7uR2sQ0aB';

/** The real routes, DTO, catalog, stream gateway and YouTube source; only Piped's HTTP answer is faked. */
function setup({ path = 'piped' } = {}) {
  const get = vi.fn(async () => ({ data: PIPED_STREAMS }));
  const piped = new YouTubeAdapter({ host: 'http://piped.invalid', httpClient: { get }, logger });
  // The yt-dlp path: Piped absent, yt-dlp's run (the fixture) and the stream heads faked.
  const chosen = pickPlayableFormat(YTDLP_INFO);
  const probe = vi.fn(async () => ({ ...YTDLP_INFO, url: chosen?.url ?? null, pick: chosen?.kind ?? null, protocol: 'https', formats: YTDLP_INFO.formats, isLive: false }));
  const ytdlpLookup = new YouTubeYtDlpLookup({ probe, fetchFn: async () => new Response(dashMp4Head(), { status: 206 }), logger });
  const youtube = path === 'piped'
    ? new YouTubeContentSource({ pipedAdapter: piped, logger })
    : new YouTubeContentSource({ ytdlpLookup, logger });
  const registry = new Map([['youtube', youtube]]);
  const contentCatalog = new RegistryContentCatalogGateway({ registry });
  const playResponseService = new PlayResponseService({ mediaProgressMemory: { findProgress: () => null }, logger });
  const playbackReadService = new PlaybackReadService({ contentCatalog, playResponseService,
    contentIdResolver: { resolve: (id) => ({ source: 'youtube', localId: String(id).replace(/^youtube:/, '') }) }, logger });
  const app = express();
  app.use('/api/v1/play', createPlayRouter({ playbackReadService, logger }));
  app.use('/api/v1/stream', createNeutralStreamRouter({ mintPlaybackStream: new MintPlaybackStream({ gateway: new SourcePlaybackStreamGateway({ registry: resolvingRegistry(registry), logger }) }), logger }));
  app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ code: error.code, error: error.message }));
  return { app, get, probe };
}

describe('YouTube on the quality interface', () => {
  it('the play answer announces real rungs, and auto still plays the muxed stream', async () => {
    const { app, get } = setup();
    const res = await request(app).get(`/api/v1/play/youtube:${VID}`).expect(200);
    expect(res.body.qualityOptions).toEqual([
      { id: 'auto' }, { id: '1080', format: 'dash' }, { id: '720', format: 'dash' }, { id: '480', format: 'dash' },
      { id: '360', format: 'dash' }, { id: '240', format: 'dash' }, { id: 'audio', format: 'dash' },
    ]);
    expect(res.body.mediaUrl).toMatch(/^\/api\/v1\/proxy\/stream\?src=/);
    expect(res.body.mediaType).toBe('video');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('a play at a rung answers the neutral stream request, which serves that rung as DASH through the proxy', async () => {
    const { app } = setup();
    const play = await request(app).get(`/api/v1/play/youtube:${VID}?quality=720&session=viewer-one`).expect(200);
    expect(play.body).toMatchObject({ quality: '720', mediaType: 'video', format: 'dash_video' });
    expect(play.body.qualitySource).toBeUndefined();
    const media = new URL(play.body.mediaUrl, 'http://app.test');
    expect(media.pathname).toBe(`/api/v1/stream/youtube:${VID}/manifest.mpd`);
    expect(media.searchParams.get('quality')).toBe('720');

    const stream = await request(app).get(media.pathname + media.search).expect(200);
    expect(stream.headers['content-type']).toMatch(/^application\/dash\+xml/);
    expect(stream.headers['x-delivered-quality']).toBe('720');
    expect(stream.headers['cache-control']).toBe('no-store');
    expect(stream.text).toContain('<BaseURL>/api/v1/proxy/stream?src=');
    expect(stream.text).toContain('itag%3D136');
  });

  it('the phone\'s request at auto redirects to the muxed stream as before', async () => {
    const { app } = setup();
    const res = await request(app).get(`/api/v1/stream/youtube:${VID}?quality=auto&session=dayside-phone`).expect(302);
    expect(res.headers.location).toMatch(/^\/api\/v1\/proxy\/stream\?src=.*itag%3D18/);
    expect(res.headers['x-delivered-quality']).toBe('360');
  });

  it('audio only from the phone is the DASH manifest of the sound', async () => {
    const { app } = setup();
    const res = await request(app).get(`/api/v1/stream/youtube:${VID}?quality=audio`).expect(200);
    expect(res.headers['x-delivered-quality']).toBe('audio');
    expect(res.text).not.toContain('contentType="video"');
  });
});

describe('YouTube on the quality interface, resolved through yt-dlp', () => {
  it('the play answer announces the rungs from the one yt-dlp run; a rung plays as DASH', async () => {
    const { app, probe } = setup({ path: 'ytdlp' });
    const play = await request(app).get(`/api/v1/play/youtube:${VID}`).expect(200);
    expect(play.body.qualityOptions.map((o) => o.id)).toEqual(['auto', '1080', '720', '480', '360', '240', 'audio']);
    expect(play.body.metadata).toMatchObject({ strategy: 'ytdlp', autoDash: true });
    // No muxed format: auto is a DASH rung, said as such.
    expect(play.body).toMatchObject({ quality: 'auto', qualitySource: 'auto-dash', mediaType: 'video', format: 'dash_video' });
    const media = new URL(play.body.mediaUrl, 'http://app.test');
    expect(media.pathname).toBe(`/api/v1/stream/youtube:${VID}/manifest.mpd`);
    const auto = await request(app).get(media.pathname + media.search).expect(200);
    expect(auto.headers['x-delivered-quality']).toBe('720');
    expect(auto.text).toContain('itag%3D298');
    const stream = await request(app).get(`/api/v1/stream/youtube:${VID}?quality=1080`).expect(200);
    expect(stream.headers['x-delivered-quality']).toBe('1080');
    expect(stream.text).toContain('itag%3D299');
    expect(stream.text).toContain('<SegmentBase indexRange="724-2223">');
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe('auto DASH and a start position (resume, a hand-off)', () => {
  it('the manifest is the whole video from 0, so the player seeks to any start itself', async () => {
    const { app } = setup({ path: 'ytdlp' });
    const play = await request(app).get(`/api/v1/play/youtube:${VID}?resume=false`).expect(200);
    expect(play.body.contentTimeline).toMatchObject({ expectedEndSeconds: 754, rendererStartSeconds: 0, contentStartSeconds: 0 });
    const media = new URL(play.body.mediaUrl, 'http://app.test');
    expect(media.searchParams.get('start')).toBeNull();
    // A start= (as a server resume would append) changes nothing in the manifest: it is not an offset stream.
    const plain = await request(app).get(media.pathname).expect(200);
    const started = await request(app).get(`${media.pathname}?start=300`).expect(200);
    expect(started.text).toBe(plain.text);
    expect(plain.text).toContain('mediaPresentationDuration="PT754S"');
  });
});
