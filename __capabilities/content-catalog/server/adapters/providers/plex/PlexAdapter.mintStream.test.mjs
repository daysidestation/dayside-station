import { describe, expect, it, vi } from 'vitest';
import { PlexAdapter } from './PlexAdapter.mjs';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const film = {
  ratingKey: '42', type: 'movie', title: 'Fixture film', duration: 5_400_000,
  Media: [{ width: 1920, height: 1080, bitrate: 6000, videoCodec: 'h264', audioCodec: 'aac', container: 'mp4',
    Part: [{ id: '7', key: '/library/parts/7/file.mp4', container: 'mp4', Stream: [
      { streamType: 1, codec: 'h264', width: 1920, height: 1080, bitDepth: 8 },
      { streamType: 2, codec: 'aac', channels: 2 },
    ] }] }],
};

function plexWith(metadata = film, protocol = 'hls') {
  const decisions = [];
  const plex = new PlexAdapter({ host: 'plex.test', token: 'test-secret', protocol, logger: quiet }, { httpClient: { request() {} } });
  plex.client = {
    getMetadata: vi.fn(async () => ({ MediaContainer: { Metadata: [metadata] } })),
    request: vi.fn(async (path) => {
      decisions.push(new URL(path, 'http://plex.test'));
      return { MediaContainer: { generalDecisionCode: '2000', transcodeDecisionCode: '1000', Video: [{ Media: [{ Part: [{ key: '/library/parts/7/file.mp4' }] }] }] } };
    }),
  };
  return { plex, decisions };
}

describe('PlexAdapter.mintStream — the neutral request', () => {
  it('quality 240 caps the transcode at the 240 rung', async () => {
    const { plex } = plexWith();
    const result = await plex.mintStream('42', { quality: '240' });
    const params = new URL(result.url, 'http://x').searchParams;
    expect(params.get('maxVideoBitrate')).toBe('320');
    expect(params.get('videoResolution')).toBe('426x240');
    expect(params.get('maxVideoResolution')).toBe('240');
    expect(result).toMatchObject({ kind: 'found', deliveredQuality: '240', streamSessionId: null });
  });

  it('the lower of the rung and the caps wins', async () => {
    const { plex } = plexWith();
    const result = await plex.mintStream('42', { quality: '720', caps: { maxVideoBitrate: 1500 } });
    const params = new URL(result.url, 'http://x').searchParams;
    expect(params.get('maxVideoBitrate')).toBe('1500');
    expect(params.get('maxVideoResolution')).toBe('720');
  });

  it('auto keeps the direct-play policy and says it sends the source', async () => {
    const { plex } = plexWith();
    const result = await plex.mintStream('42', { quality: 'auto' });
    expect(result.url).toContain('/library/parts/7/file.mp4');
    expect(result.deliveredQuality).toBe('source');
  });

  it('a named stream session is the Plex session identifier, on the decision and the URL', async () => {
    const { plex, decisions } = plexWith();
    const result = await plex.mintStream('42', { quality: '480', streamSessionId: 'abcd-1234-efgh', session: 'phone-1' });
    expect(new URL(result.url, 'http://x').searchParams.get('X-Plex-Session-Identifier')).toBe('abcd-1234-efgh');
    expect(decisions.at(-1).searchParams.get('X-Plex-Session-Identifier')).toBe('abcd-1234-efgh');
    expect(result.streamSessionId).toBe('abcd-1234-efgh');
  });

  // Task 28 (2026-12-10 Plex logs): the transcode is named by `session=`, not by
  // X-Plex-Session-Identifier. Named, its segments live under session/<ours>/ and
  // universal/stop?session=<ours> ends it; unnamed, Plex mints its own GUID.
  it('a named stream session names the Plex transcode (session=) on the decision and the start URL', async () => {
    const { plex, decisions } = plexWith();
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const result = await plex.mintStream('42', { quality: '480', streamSessionId: id, session: 'phone-1' });
    expect(new URL(result.url, 'http://x').searchParams.get('session')).toBe(id);
    expect(decisions.at(-1).searchParams.get('session')).toBe(id);
  });

  it('an unnamed stream leaves the transcode for Plex to name', async () => {
    const { plex } = plexWith();
    const result = await plex.mintStream('42', { quality: '480', session: 'phone-1' });
    expect(new URL(result.url, 'http://x').searchParams.has('session')).toBe(false);
  });

  it('audio only names its transcode too', async () => {
    const { plex, decisions } = plexWith();
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const result = await plex.mintStream('42', { quality: 'audio', streamSessionId: id });
    expect(new URL(result.url, 'http://x').searchParams.get('session')).toBe(id);
    expect(decisions.at(-1).searchParams.get('session')).toBe(id);
  });

  it('a 720p source asked at auto through a transcode delivers 720, not the 1080 cap', async () => {
    const hevc = { ...film, Media: [{ ...film.Media[0], width: 1280, height: 720, videoCodec: 'hevc', Part: [{ ...film.Media[0].Part[0], Stream: [
      { streamType: 1, codec: 'hevc', width: 1280, height: 720, bitDepth: 10 }, { streamType: 2, codec: 'aac', channels: 2 }] }] }] };
    const { plex } = plexWith(hevc);
    const result = await plex.mintStream('42', { quality: 'auto' });
    expect(result.url).toContain('/transcode/universal/start');
    expect(result.deliveredQuality).toBe('720');
  });

  it('starts at startSec on DASH', async () => {
    const { plex } = plexWith(film, 'dash');
    const result = await plex.mintStream('42', { quality: '480', startSec: 300 });
    expect(new URL(result.url, 'http://x').searchParams.get('offset')).toBe('300');
  });

  it('can select DASH for a clip while the adapter default remains HLS', async () => {
    const { plex } = plexWith(film, 'hls');
    const result = await plex.mintStream('42', { quality: '480', transport: 'dash', startSec: 300 });
    expect(new URL(result.url, 'http://x').searchParams.get('offset')).toBe('300');
    expect(new URL(result.url, 'http://x').searchParams.get('protocol')).toBe('dash');
  });

  it('a metadata failure is transient; a missing item is not found', async () => {
    const { plex } = plexWith();
    plex.client.getMetadata = vi.fn(async () => { throw new Error('ECONNRESET'); });
    await expect(plex.mintStream('42', {})).resolves.toMatchObject({ kind: 'transient' });
    plex.client.getMetadata = vi.fn(async () => ({ MediaContainer: { Metadata: [] } }));
    await expect(plex.mintStream('42', {})).resolves.toMatchObject({ kind: 'not_found', reason: 'metadata-missing' });
  });
});

describe('PlexAdapter.mintStream — audio only', () => {
  it('a video plays its sound alone: the video transcoder told to send no video', async () => {
    const { plex, decisions } = plexWith();
    const result = await plex.mintStream('42', { quality: 'audio', session: 'phone-1', streamSessionId: 'abcd-1234-efgh' });
    expect(result).toMatchObject({ kind: 'found', deliveredQuality: 'audio', streamSessionId: 'abcd-1234-efgh' });
    const url = new URL(result.url, 'http://x');
    // The music transcoder still sends a video item's video (2026-12-10, plex:643870):
    // the item's own kind picks the profile, so only a video target with no video codec works.
    expect(url.pathname).toBe('/api/v1/proxy/plex/video/:/transcode/universal/start.m3u8');
    const q = url.searchParams;
    expect(q.get('path')).toBe('/library/metadata/42');
    expect(q.get('protocol')).toBe('hls');
    expect(q.get('directStreamAudio')).toBe('0');
    expect(q.get('X-Plex-Session-Identifier')).toBe('abcd-1234-efgh');
    expect(q.get('X-Plex-Client-Identifier')).toBe('phone-1-audio');
    // Generic has no HLS target of its own, so the one below is the only one Plex can pick.
    expect(q.get('X-Plex-Client-Profile-Name')).toBe('Generic');
    const extra = q.get('X-Plex-Client-Profile-Extra');
    expect(extra).toContain('add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=&audioCodec=aac)');
    expect(extra).toContain('add-limitation(scope=videoAudioCodec&scopeName=aac&type=upperBound&name=audio.bitrate&value=128)');
    expect(extra).toContain('add-limitation(scope=videoAudioCodec&scopeName=aac&type=upperBound&name=audio.channels&value=2)');
    expect(extra).not.toContain('musicProfile');
    // Content time 0 = stream time 0: never an offset, never video caps.
    expect(q.has('offset')).toBe(false);
    expect(q.has('maxVideoBitrate')).toBe(false);
    expect(q.has('X-Plex-Token')).toBe(false);
    // The decision authorizes the same session, with the same query, on the same endpoint.
    const decision = decisions.at(-1);
    expect(decision.pathname).toBe('/video/:/transcode/universal/decision');
    expect(decision.searchParams.get('X-Plex-Session-Identifier')).toBe('abcd-1234-efgh');
    expect(decision.searchParams.get('X-Plex-Client-Profile-Name')).toBe('Generic');
    expect(decision.searchParams.get('X-Plex-Client-Profile-Extra')).toBe(extra);
  });

  it('ignores startSec: the phone seeks after load', async () => {
    const { plex } = plexWith();
    const result = await plex.mintStream('42', { quality: 'audio', startSec: 600 });
    expect(new URL(result.url, 'http://x').searchParams.has('offset')).toBe(false);
  });

  it('a refused decision still gets the start URL', async () => {
    const { plex } = plexWith();
    plex.client.request = vi.fn(async () => { throw new Error('400'); });
    await expect(plex.mintStream('42', { quality: 'audio' })).resolves.toMatchObject({ kind: 'found', deliveredQuality: 'audio' });
  });

  it('a video with no sound track has no audio only', async () => {
    const silent = { ...film, Media: [{ ...film.Media[0], audioCodec: undefined, Part: [{ ...film.Media[0].Part[0], Stream: [film.Media[0].Part[0].Stream[0]] }] }] };
    const { plex } = plexWith(silent);
    await expect(plex.mintStream('42', { quality: 'audio' })).resolves.toEqual({ kind: 'not_found', reason: 'no-audio-track' });
  });

  it('a track asked for audio plays as it is', async () => {
    const track = { ratingKey: '43', type: 'track', title: 'Song', duration: 200_000,
      Media: [{ audioCodec: 'mp3', container: 'mp3', Part: [{ id: '8', key: '/library/parts/8/file.mp3', Stream: [{ streamType: 2, codec: 'mp3' }] }] }] };
    const { plex } = plexWith(track);
    const result = await plex.mintStream('43', { quality: 'audio' });
    expect(result).toMatchObject({ kind: 'found', deliveredQuality: 'source' });
    expect(result.url).toContain('/library/parts/8/file.mp3');
  });
});

describe('PlexAdapter.releaseStream', () => {
  const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('stops the transcode the stream session named, and names it as the provider key', async () => {
    const { plex, decisions } = plexWith();
    await expect(plex.releaseStream(ID.toUpperCase())).resolves.toEqual({ released: true, providerKeys: [ID] });
    const stop = decisions.at(-1);
    expect(stop.pathname).toBe('/video/:/transcode/universal/stop');
    expect(stop.searchParams.get('session')).toBe(ID);
  });

  it('a session it never named is not stopped, but is still a key', async () => {
    const { plex, decisions } = plexWith();
    await expect(plex.releaseStream('abcd-1234-efgh')).resolves.toEqual({ released: false, providerKeys: ['abcd-1234-efgh'] });
    expect(decisions).toHaveLength(0);
  });

  it('a stop Plex refuses (already ended) is not a failure', async () => {
    const { plex } = plexWith();
    plex.client.request = vi.fn(async () => { throw new Error('404'); });
    await expect(plex.releaseStream(ID)).resolves.toEqual({ released: false, providerKeys: [ID] });
  });

  it('a session Plex has no transcode for (direct file, already ended) counts as released', async () => {
    const { plex } = plexWith();
    plex.client.request = vi.fn(async () => { throw Object.assign(new Error('Media API request failed'), { status: 404 }); });
    await expect(plex.releaseStream(ID)).resolves.toEqual({ released: true, providerKeys: [ID] });
  });
});
