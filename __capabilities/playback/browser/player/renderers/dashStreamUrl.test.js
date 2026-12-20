import { describe, expect, it } from 'vitest';
import { withExplicitStart, withSegmentStream } from './dashStreamUrl.js';

describe('withExplicitStart', () => {
  const video = { mediaType: 'dash_video', mediaUrl: '/api/v1/stream/plex:643870?session=s1' };

  it('a video stream started at an explicit place is transcoded from there (start=)', () => {
    expect(withExplicitStart(video, 978.6).mediaUrl).toBe('/api/v1/stream/plex:643870?session=s1&start=978');
  });

  describe('withSegmentStream', () => {
    it('replaces a progressive Plex clip URL with a neutral DASH stream at the clip source', () => {
      const info = withSegmentStream({
        mediaType: 'video',
        format: 'video',
        mediaUrl: '/api/v1/proxy/plex/library/parts/653584/1732327702/file.mp4',
      }, {
        contentId: 'plex:460829#13',
        session: 'player-1',
        maxResolution: 720,
        adaptive: false,
      });

      expect(info).toMatchObject({
        mediaType: 'dash_video',
        format: 'dash_video',
        mediaUrl: '/api/v1/stream/plex:460829?session=player-1&maxResolution=720&adaptive=false&transport=dash',
      });
    });

    it('does not rewrite non-Plex or non-progressive clip transports', () => {
      const immich = { mediaType: 'video', mediaUrl: '/api/v1/proxy/immich/assets/a/video/playback' };
      expect(withSegmentStream(immich, { contentId: 'immich:a#seg0' })).toBe(immich);
    });
  });
  it('replaces a resume start the server put on the stream', () => {
    const resumed = { ...video, mediaUrl: '/api/v1/stream/plex:643870?start=120&session=s1' };
    expect(withExplicitStart(resumed, 978).mediaUrl).toBe('/api/v1/stream/plex:643870?start=978&session=s1');
  });
  it('puts a DASH clip start on the server request without a second client seek', () => {
    const clip = { mediaType: 'dash_video', mediaUrl: '/api/v1/stream/plex:643870?transport=dash' };
    expect(withExplicitStart(clip, 978.6).mediaUrl).toBe('/api/v1/stream/plex:643870?transport=dash&start=978');
  });
  it('leaves audio, other urls, and a start at the top alone', () => {
    const audio = { mediaType: 'audio', mediaUrl: '/api/v1/stream/plex:5' };
    expect(withExplicitStart(audio, 50)).toBe(audio);
    const hls = { mediaType: 'video', mediaUrl: 'https://cdn.example/x.m3u8' };
    expect(withExplicitStart(hls, 50)).toBe(hls);
    expect(withExplicitStart(video, 0)).toBe(video);
    expect(withExplicitStart(video, null)).toBe(video);
    expect(withExplicitStart(null, 5)).toBe(null);
  });
});

it('seeks an offset DASH manifest still at zero and leaves an aligned clock alone', async () => {
  const { dashStartAligned } = await import('./dashStreamUrl.js');
  expect(dashStartAligned(0, 2148.4)).toBe(false);
  expect(dashStartAligned(2148.42, 2148.4)).toBe(true);
});
