import { describe, expect, it } from 'vitest';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { streamRequestOf } from './streamRequestOf.mjs';

describe('streamRequestOf — the neutral stream request', () => {
  it('normalizes a full request', () => {
    expect(streamRequestOf({
      contentId: 'plex:41', quality: '240p', playbackRate: '2', startSec: '300.7',
      streamSessionId: 'abcd-1234-efgh', session: 'phone#1', caps: { maxVideoBitrate: '1500' },
      tracks: { audioStreamId: '9' }, transport: 'dash',
    })).toEqual({
      contentId: 'plex:41', quality: '240', playbackRate: 2, startSec: 300,
      streamSessionId: 'abcd-1234-efgh', session: 'phone#1', caps: { maxVideoBitrate: 1500 },
      tracks: { audioStreamId: '9' }, transport: 'dash',
    });
  });

  it('a request with only an id asks for auto', () => {
    expect(streamRequestOf({ contentId: 'files:video/a.mp4' })).toEqual({ contentId: 'files:video/a.mp4', quality: 'auto' });
  });

  it.each([
    [{ contentId: 'plex:41', quality: '4k' }, 'quality'],
    [{ contentId: 'plex:41', streamSessionId: 'a/b-cdefgh' }, 'streamSessionId'],
    [{ contentId: 'plex:41', streamSessionId: 'short' }, 'streamSessionId'],
    [{ contentId: 'plex:41', playbackRate: 4 }, 'playbackRate'],
    [{ contentId: 'plex:41', startSec: -1 }, 'startSec'],
    [{ contentId: '41' }, 'contentId'],
    [{ contentId: 'plex:' }, 'contentId'],
    [{ contentId: 'plex:41', caps: { maxResolution: 'potato' } }, 'caps'],
    [{ contentId: 'plex:41', transport: 'webm' }, 'transport'],
  ])('rejects %j (400)', (raw, field) => {
    let error;
    try { streamRequestOf(raw); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.field).toBe(field);
  });

  it('caps pass through the web ladder contract', () => {
    expect(streamRequestOf({ contentId: 'plex:41', caps: { maxResolution: '720', maxVideoBitrate: 4000, transcode: 'force', adaptive: 'false' } }).caps)
      .toEqual({ maxResolution: '720', maxVideoBitrate: 4000, transcode: 'force', adaptive: false });
  });
});
