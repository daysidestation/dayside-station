import { describe, expect, it, vi } from 'vitest';
import { PlexProxyAdapter } from './PlexProxyAdapter.mjs';

/**
 * Playlist art fallback.
 *
 * Once the content adapter prefers a playlist's custom `thumb` over its auto
 * `composite`, the handful of playlists whose thumb field is set but whose image
 * file is missing upstream (321212, 347692, 672290 on this server) would render
 * a broken <img>. Plex stamps both fields with the same key, so the composite is
 * derivable from the thumb path — recover it on the 404 rather than guessing at
 * request time which playlists have real art.
 */

function adapter() {
  return new PlexProxyAdapter({ host: 'http://plex.test:32400', token: 'tok' });
}

describe('PlexProxyAdapter playlist art fallback', () => {
  const playlist = () => new PlexProxyAdapter({ host: 'http://plex.test:32400', token: 'tok' },
    { fetch: vi.fn(async () => ({ ok: true, json: async () => ({ MediaContainer: { Metadata: [{ type: 'playlist' }] } }) })) });

  it('falls back from a missing playlist thumb to the auto composite', async () => {
    expect(await playlist().getFallbackPath('/library/metadata/321212/thumb/1788294115', 404))
      .toBe('/playlists/321212/composite/1788294115');
  });

  it('keeps the fallback for a thumb reached through the proxy prefix', async () => {
    expect(await playlist().getFallbackPath('/api/v1/proxy/plex/library/metadata/321212/thumb/9', 404))
      .toBe('/playlists/321212/composite/9');
  });

  it('offers no fallback when the thumb resolves', () => {
    expect(adapter().getFallbackPath('/library/metadata/672606/thumb/1788293999', 200))
      .toBeNull();
  });

  it('offers no fallback for non-thumb paths', () => {
    expect(adapter().getFallbackPath('/library/metadata/321212', 404)).toBeNull();
    expect(adapter().getFallbackPath('/photo/:/transcode?url=x', 404)).toBeNull();
  });

  it('offers no fallback for a non-numeric rating key', () => {
    expect(adapter().getFallbackPath('/library/metadata/..%2Fetc/thumb/9', 404)).toBeNull();
  });
});

// 2026-10-07: HLS refusals are invisible — the manifest answers 200 and the
// refusal surfaces later as a transcode SEGMENT 404, which the proxy passed
// through as a plain 404 (only /library/parts/... was replaced with 503).
describe('PlexProxyAdapter transcode segment refusals', () => {
  const SEGMENTS = [
    '/video/:/transcode/universal/session/abc-123/base/00012.ts',
    '/video/:/transcode/universal/session/abc-123/base/00012.ts?X-Plex-Token=t',
    '/api/v1/proxy/plex/video/:/transcode/universal/session/abc-123/0/12.m4s',
    '/video/:/transcode/universal/session/abc-123/base/header',
  ];

  it('replaces a persistent segment 404 with the same 503 source-unreadable as a part', () => {
    for (const path of SEGMENTS) {
      expect(adapter().getErrorReplacement(path, 404)).toMatchObject({
        status: 503,
        body: { reason: 'source-unreadable' },
      });
    }
  });

  it('retries a segment 404 briefly (3x) before replacing', () => {
    const a = adapter();
    expect(a.shouldRetry(404, 0, SEGMENTS[0])).toBe(true);
    expect(a.shouldRetry(404, 2, SEGMENTS[0])).toBe(true);
    expect(a.shouldRetry(404, 3, SEGMENTS[0])).toBe(false);
  });

  it('leaves other transcode and non-media 404s alone', () => {
    const a = adapter();
    expect(a.getErrorReplacement('/video/:/transcode/universal/start.m3u8?x=1', 404)).toBeNull();
    expect(a.getErrorReplacement('/video/:/transcode/universal/session/abc/base/00012.ts', 500)).toBeNull();
    // playlists are not segment files: their 404 is passed through
    expect(a.getErrorReplacement('/video/:/transcode/universal/session/abc/base/index.m3u8', 404)).toBeNull();
    expect(a.shouldRetry(404, 0, '/video/:/transcode/universal/session/abc/base/index.m3u8')).toBe(false);
    expect(a.getErrorReplacement('/library/metadata/1/thumb/2', 404)).toBeNull();
  });
});

// 2026-11-27: a re-encode delivered at ~0.68x real time and the proxy logged no
// throughput for it — only direct-play files were metered. Segments now are,
// per transcode session; the adapter names the session and the segment.
describe('PlexProxyAdapter.classifyMeteredPath', () => {
  const a = adapter();

  it('names an HLS .ts segment: session, variant, index, the requested 3 s', () => {
    expect(a.classifyMeteredPath('/video/:/transcode/universal/session/abc-123/base/00012.ts?X-Plex-Token=t'))
      .toEqual({
        kind: 'segment', sessionKey: 'abc-123', track: 'base', index: 12,
        mediaSeconds: 3, mediaSecondsSource: 'requested',
      });
  });

  it('names a DASH .m4s segment (behind the proxy prefix) without claiming a duration', () => {
    expect(a.classifyMeteredPath('/api/v1/proxy/plex/video/:/transcode/universal/session/abc-123/0/12.m4s'))
      .toEqual({
        kind: 'segment', sessionKey: 'abc-123', track: '0', index: 12,
        mediaSeconds: null, mediaSecondsSource: null,
      });
  });

  it('does not count init headers, playlists, decisions or start URLs as segments', () => {
    for (const path of [
      '/video/:/transcode/universal/session/abc-123/base/header',
      '/video/:/transcode/universal/session/abc-123/0/header',
      '/video/:/transcode/universal/session/abc-123/base/index.m3u8',
      '/video/:/transcode/universal/start.m3u8?path=x',
      '/video/:/transcode/universal/start.mpd?path=x',
      '/video/:/transcode/universal/decision?path=x',
      '/video/:/transcode/universal/session/abc-123/base/init.m4s',
    ]) expect(a.classifyMeteredPath(path)).toBeNull();
  });

  it('classifies a direct-play part as a stream, anything else as nothing', () => {
    expect(a.classifyMeteredPath('/library/parts/762015/1788293067/file.mp4')).toEqual({ kind: 'stream' });
    expect(a.classifyMeteredPath('/library/metadata/1')).toBeNull();
  });
});

// 2026-12-07: an episode (452949) whose own thumb file Plex lost 404'd on every
// Home load; its season's image shows instead.
describe('PlexProxyAdapter ancestor thumb fallback', () => {
  const make = (fetch) => new PlexProxyAdapter({ host: 'http://plex:32400', token: 't' }, { fetch, logger: { warn() {}, debug() {} } });
  const answer = (item) => vi.fn(async () => ({ ok: true, json: async () => ({ MediaContainer: { Metadata: [item] } }) }));
  const THUMB = '/library/metadata/452949/thumb/1778942788';

  it('names the parent thumb', async () => {
    const fetch = answer({ type: 'episode', parentThumb: '/library/metadata/452895/thumb/1726228355', grandparentThumb: '/library/metadata/452894/thumb/1' });
    expect(await make(fetch).getFallbackPath(THUMB, 404)).toBe('/library/metadata/452895/thumb/1726228355');
    expect(String(fetch.mock.calls[0][0])).toContain('/library/metadata/452949');
  });

  it('falls to the grandparent when there is no parent thumb', async () => {
    const fetch = answer({ type: 'episode', grandparentThumb: '/library/metadata/452894/thumb/9' });
    expect(await make(fetch).getFallbackPath(THUMB, 404)).toBe('/library/metadata/452894/thumb/9');
  });

  it('ignores an ancestor path that is not a plain thumb path', async () => {
    const fetch = answer({ type: 'episode', parentThumb: 'http://evil/x', grandparentThumb: '/library/metadata/1/thumb/2?x=../' });
    expect(await make(fetch).getFallbackPath(THUMB, 404)).toBeNull();
  });

  it('remembers the answer per rating key', async () => {
    const fetch = answer({ type: 'episode', parentThumb: '/library/metadata/5/thumb/6' });
    const a = make(fetch);
    await a.getFallbackPath('/library/metadata/7/thumb/8', 404);
    await a.getFallbackPath('/library/metadata/7/thumb/8', 404);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

// 2026-12-11: every Silly Symphony episode's own thumb 404s. The fallback
// guessed "a playlist" first and asked for /playlists/<episode>/composite —
// Plex answered that with SOME OTHER playlist's 2x2 mosaic (Star Trek, Santa
// Clause 2…), so an episode row showed strangers' posters. The item's type
// decides now: a playlist gets its composite, anything else its ancestor's.
describe('PlexProxyAdapter thumb fallback by item type', () => {
  const make = (fetch) => new PlexProxyAdapter({ host: 'http://plex:32400', token: 't' }, { fetch, logger: { warn() {}, debug() {} } });
  const answer = (item) => vi.fn(async () => ({ ok: true, json: async () => ({ MediaContainer: { Metadata: [item] } }) }));

  it('an episode whose thumb is gone shows its season, never a playlist mosaic', async () => {
    const fetch = answer({ type: 'episode', parentThumb: '/library/metadata/452895/thumb/1726228355', grandparentThumb: '/library/metadata/452894/thumb/1795969841' });
    expect(await make(fetch).getFallbackPath('/library/metadata/452896/thumb/1778942781', 404))
      .toBe('/library/metadata/452895/thumb/1726228355');
    expect(String(fetch.mock.calls[0][0])).toContain('/library/metadata/452896');
  });

  it('a resized request falls back the same way', async () => {
    const fetch = answer({ type: 'episode', parentThumb: '/library/metadata/452895/thumb/1' });
    expect(await make(fetch).getFallbackPath('/library/metadata/452896/thumb/9?w=1200&h=1200', 404))
      .toBe('/library/metadata/452895/thumb/1');
  });

  it('a playlist whose thumb is gone gets its own composite', async () => {
    const fetch = answer({ type: 'playlist' });
    expect(await make(fetch).getFallbackPath('/library/metadata/321212/thumb/1788294115', 404))
      .toBe('/playlists/321212/composite/1788294115');
  });

  describe('a collection whose thumb is gone', () => {
    const THUMB = '/library/metadata/407563/thumb/17';
    const collection = (childCount, children = []) => vi.fn(async (url) => ({ ok: true, json: async () => ({ MediaContainer: { Metadata: String(url).includes('/children') ? children : [{ type: 'collection', childCount }] } }) }));
    const album = (id) => ({ type: 'album', thumb: `/library/metadata/${id}/thumb/5` });

    it('of four or more shows its own composite', async () => {
      const fetch = collection(4);
      expect(await make(fetch).getFallbackPath(THUMB, 404)).toBe('/library/collections/407563/composite/17');
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('of one to three shows the first cover it has, whole: Plex would repeat them to fill four places', async () => {
      const fetch = collection(2, [{ type: 'album' }, album(150820)]);
      const plex = make(fetch);
      expect(await plex.getFallbackPath(THUMB, 404)).toBe('/library/metadata/150820/thumb/5');
      expect(String(fetch.mock.calls[1][0])).toContain('/library/collections/407563/children');
      expect(await plex.getFallbackPath(THUMB, 404)).toBe('/library/metadata/150820/thumb/5');
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('with nothing in it, or no cover among them, names nothing', async () => {
      expect(await make(collection(undefined)).getFallbackPath(THUMB, 404)).toBeNull();
      expect(await make(collection(1, [{ type: 'album', thumb: 'http://elsewhere/x' }])).getFallbackPath(THUMB, 404)).toBeNull();
    });

    it('whose items cannot be read names nothing now, and is asked again', async () => {
      const read = collection(1, [album(150820)]);
      let down = true;
      const plex = make(vi.fn(async (url) => { if (down && String(url).includes('/children')) throw new Error('down'); return read(url); }));
      expect(await plex.getFallbackPath(THUMB, 404)).toBeNull();
      down = false;
      expect(await plex.getFallbackPath(THUMB, 404)).toBe('/library/metadata/150820/thumb/5');
    });
  });

  it('a missing composite has nowhere further to go', async () => {
    const fetch = answer({ type: 'playlist' });
    expect(await make(fetch).getFallbackPath('/playlists/321212/composite/1', 404)).toBeNull();
  });

  it('a failed lookup names nothing (a plain 404, not a guess)', async () => {
    const fetch = vi.fn(async () => { throw new Error('down'); });
    expect(await make(fetch).getFallbackPath('/library/metadata/452896/thumb/9', 404)).toBeNull();
  });
});

// 2026-12-11: the phone asks for ?w=&h=, which the router turns into Plex's
// /photo/:/transcode?…&url=<thumb>. A missing still came back as a bare 404 there.
describe('PlexProxyAdapter fallback through the resize wrapper', () => {
  const make = (item) => new PlexProxyAdapter({ host: 'http://plex:32400', token: 't' },
    { fetch: vi.fn(async () => ({ ok: true, json: async () => ({ MediaContainer: { Metadata: [item] } }) })), logger: { warn() {}, debug() {} } });
  const wrapped = (p) => `/photo/:/transcode?width=1200&height=1200&upscale=1&url=${encodeURIComponent(p)}`;

  it('a resized missing episode still resizes its season poster instead', async () => {
    expect(await make({ type: 'episode', parentThumb: '/library/metadata/452895/thumb/1726228355' })
      .getFallbackPath(wrapped('/library/metadata/452896/thumb/1778942781'), 404))
      .toBe(wrapped('/library/metadata/452895/thumb/1726228355'));
  });

  it('a resized missing playlist thumb resizes its composite', async () => {
    expect(await make({ type: 'playlist' }).getFallbackPath(wrapped('/library/metadata/321212/thumb/9'), 404))
      .toBe(wrapped('/playlists/321212/composite/9'));
  });

  it('a wrapper around anything else names nothing', async () => {
    expect(await make({ type: 'episode' }).getFallbackPath(wrapped('/library/metadata/1'), 404)).toBeNull();
  });
});
