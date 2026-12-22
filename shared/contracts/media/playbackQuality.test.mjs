// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizePlaybackQuality, playbackQualityChange } from './playbackQuality.mjs';

describe('playback quality input', () => {
  it('leaves an ordinary play request unchanged', () => {
    expect(normalizePlaybackQuality({ play: 'plex:42' })).toEqual({});
    expect(normalizePlaybackQuality({ maxResolution: null, maxVideoBitrate: undefined })).toEqual({});
  });

  it('normalizes HTTP values without losing an explicit false', () => {
    expect(normalizePlaybackQuality({ maxResolution: '720p', maxVideoBitrate: '4000', transcode: 'force', adaptive: 'false' }))
      .toEqual({ maxResolution: '720', maxVideoBitrate: 4000, transcode: 'force', adaptive: false });
    expect(normalizePlaybackQuality({ maxVideoResolution: 480, adaptive: true }))
      .toEqual({ maxResolution: '480', adaptive: true });
  });

  it.each([
    { maxResolution: 'garbage' }, { maxResolution: ['720', '1080'] },
    { maxResolution: '720', maxVideoResolution: '1080' },
    { maxVideoBitrate: '4000oops' }, { maxVideoBitrate: 0 }, { maxVideoBitrate: -1 },
    { maxVideoBitrate: Infinity }, { maxVideoBitrate: 1.5 },
    { transcode: 'yes' }, { adaptive: 'sometimes' }, { adaptive: 0 },
  ])('rejects malformed or conflicting settings: %j', input => {
    expect(() => normalizePlaybackQuality(input)).toThrow(expect.objectContaining({ status: 400, code: 'VALIDATION' }));
  });
});

describe('changing the current visit quality', () => {
  const snapshot = () => ({ sessionId: 's1', state: 'paused', position: 4320,
    currentItem: { contentId: 'plex:42', format: 'video', maxResolution: '1080', transcode: 'force', subtitleStreamId: '22' },
    queue: { currentIndex: 0, items: [{ queueItemId: 'q1', contentId: 'plex:42', maxResolution: '1080' }, { queueItemId: 'q2', contentId: 'plex:43' }] },
    config: { volume: 33, shader: 'night', shuffle: true },
  });
  it('changes only the current visit, retaining pause, position, tracks and queue identity', () => {
    const before = snapshot();
    const result = playbackQualityChange(before, { contentId: 'plex:42', queueItemId: 'q1', quality: { maxResolution: '720', adaptive: false } });
    expect(result.ok).toBe(true);
    expect(result.snapshot).toMatchObject({ state: 'paused', position: 4320, config: before.config,
      currentItem: { contentId: 'plex:42', maxResolution: '720', adaptive: false, subtitleStreamId: '22' } });
    expect(result.snapshot.currentItem).not.toHaveProperty('transcode');
    expect(result.snapshot.queue.items[0]).toMatchObject({ queueItemId: 'q1', maxResolution: '720', adaptive: false });
    expect(result.snapshot.queue.items[1]).toEqual(before.queue.items[1]);
    expect(before.currentItem.maxResolution).toBe('1080');
  });
  it.each([{ contentId: 'plex:42', format: 'audio' }, { contentId: 'shelf:42', format: 'video' }])('refuses unsupported active media: %j', currentItem => {
    expect(playbackQualityChange({ ...snapshot(), currentItem }, { contentId: currentItem.contentId, quality: { maxResolution: '720' } }))
      .toMatchObject({ ok: false, code: 'QUALITY_UNSUPPORTED' });
  });
  it('clears overrides without changing playback or leaving stale caps', () => {
    const result = playbackQualityChange(snapshot(), { contentId: 'plex:42', quality: {} });
    expect(result.snapshot.currentItem).not.toHaveProperty('maxResolution');
    expect(result.snapshot.currentItem).not.toHaveProperty('transcode');
    expect(result.snapshot.queue.items[0]).not.toHaveProperty('maxResolution');
    expect(result.snapshot.position).toBe(4320);
  });
  it.each([{ contentId: 'plex:43' }, { contentId: 'plex:42', queueItemId: 'old-visit' }, { contentId: 'plex:42', sessionId: 'old-session' }])('refuses stale controls: %j', target => {
    expect(playbackQualityChange(snapshot(), { ...target, quality: { maxResolution: '720' } })).toMatchObject({ ok: false, code: 'PLAYBACK_CHANGED' });
  });
});

describe('the quality ladder table', () => {
  it('lists every rung high to low, then audio', async () => {
    const { QUALITY_IDS } = await import('./playbackQuality.mjs');
    expect(QUALITY_IDS).toEqual(['2160', '1440', '1080', '720', '480', '360', '240', 'audio']);
  });

  it('reads a quality id from what people and URLs write', async () => {
    const { qualityIdOf } = await import('./playbackQuality.mjs');
    expect(qualityIdOf('240p')).toBe('240');
    expect(qualityIdOf(480)).toBe('480');
    expect(qualityIdOf('auto')).toBe('auto');
    expect(qualityIdOf('audio')).toBe('audio');
    expect(qualityIdOf('4k')).toBeNull();
    expect(qualityIdOf(null)).toBeNull();
  });

  it('turns an id into the caps a source applies', async () => {
    const { capsForQuality } = await import('./playbackQuality.mjs');
    expect(capsForQuality('480')).toEqual({ maxResolution: '480', maxVideoBitrate: 2000 });
    expect(capsForQuality('240')).toEqual({ maxResolution: '240', maxVideoBitrate: 320 });
    expect(capsForQuality('360')).toEqual({ maxResolution: '360', maxVideoBitrate: 750 });
    expect(capsForQuality('audio')).toEqual({ audioOnly: true });
    expect(capsForQuality('auto')).toEqual({});
    expect(capsForQuality('2160')).toEqual({ maxResolution: '2160' });
  });

  it('names the rung that holds a frame', async () => {
    const { rungOfFrame } = await import('./playbackQuality.mjs');
    expect(rungOfFrame(1280, 536)).toBe('720');
    expect(rungOfFrame(640, 360)).toBe('360');
    expect(rungOfFrame(1920, 1088)).toBe('1080');
    expect(rungOfFrame(4096, 2160)).toBe('2160');
    expect(rungOfFrame(0, 0)).toBeNull();
  });

  it('accepts a quality id beside the caps', () => {
    expect(normalizePlaybackQuality({ quality: 'audio' })).toEqual({ quality: 'audio' });
    expect(normalizePlaybackQuality({ quality: '240p' })).toEqual({ quality: '240' });
    expect(() => normalizePlaybackQuality({ quality: '4k' })).toThrow(/quality/);
  });
});

describe('supportsPlaybackQuality — the announced options decide', () => {
  it('an item offering only auto cannot change quality', async () => {
    const { supportsPlaybackQuality } = await import('./playbackQuality.mjs');
    expect(supportsPlaybackQuality({ id: 'plex:41', qualityOptions: [{ id: 'auto' }] })).toBe(false);
  });

  it('an item offering more than auto can, whatever its source', async () => {
    const { supportsPlaybackQuality } = await import('./playbackQuality.mjs');
    expect(supportsPlaybackQuality({ id: 'files:a.mp4', qualityOptions: [{ id: 'auto' }, { id: 'audio', format: 'mp3' }] })).toBe(true);
  });
});
