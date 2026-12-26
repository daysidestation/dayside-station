import { describe, expect, it } from 'vitest';
import { AUTOPLAY_ACTIONS, autoplayToAction, parseAutoplayParams } from './parseAutoplayParams.js';

describe('parseAutoplayParams queue operation routing', () => {
  it('routes cold URL queue+op=add through media:queue-op with its dispatch correlator', () => {
    const parsed = parseAutoplayParams(
      '?queue=plex%3A123&op=add&dispatchId=dispatch-cold-1&shader=dark',
      AUTOPLAY_ACTIONS,
    );

    expect(autoplayToAction(parsed)).toEqual({
      event: 'media:queue-op',
      payload: {
        op: 'add', contentId: 'plex:123', commandId: 'dispatch-cold-1', shader: 'dark',
      },
    });
  });

  it('routes correlated cold URL Play through the acknowledged play-now owner path', () => {
    const parsed = parseAutoplayParams(
      '?play=plex%3A456&dispatchId=dispatch-cold-play',
      AUTOPLAY_ACTIONS,
    );

    expect(autoplayToAction(parsed)).toEqual({
      event: 'media:queue-op',
      payload: { op: 'play-now', contentId: 'plex:456', commandId: 'dispatch-cold-play' },
    });
  });
});

it('preserves validated quality on cold correlated TV loads', () => {
  const result = autoplayToAction(parseAutoplayParams('?play=plex:42&dispatchId=cold&maxResolution=720p&maxVideoBitrate=4000&transcode=force&adaptive=false', AUTOPLAY_ACTIONS));
  expect(result.payload).toMatchObject({ contentId: 'plex:42', maxResolution: '720', maxVideoBitrate: 4000, transcode: 'force', adaptive: false });
});

describe('start-seek params ride along', () => {
  it('?start / ?goto never become content and keep the play action', () => {
    expect(parseAutoplayParams('?play=plex:662169&start=0', ['play']).play.contentId).toBe('plex:662169');
    expect(parseAutoplayParams('?start=0', ['play'])).toBeNull();
    expect(parseAutoplayParams('?goto=30', ['play'])).toBeNull();
  });
});

describe('direct playback seek URL', () => {
  it('maps startSeconds to the Player initial offset for an uncorrelated play URL', () => {
    const action = autoplayToAction(parseAutoplayParams(
      '?play=readalong%3Apsalm-rehearsal-web%2F23&startSeconds=34.1',
      AUTOPLAY_ACTIONS,
    ));

    expect(action).toEqual({
      event: 'media:play',
      payload: {
        contentId: 'readalong:psalm-rehearsal-web/23',
        startSeconds: '34.1',
        seconds: '34.1',
      },
    });
  });
});

describe('endOfQueue (a cast\'s end mode)', () => {
  it('rides on the queue op and is never read as content', () => {
    expect(parseAutoplayParams('?play=plex:1&dispatchId=d&endOfQueue=off', AUTOPLAY_ACTIONS))
      .toEqual({ queueOp: { op: 'play-now', contentId: 'plex:1', commandId: 'd', endOfQueue: 'off' } });
    expect(parseAutoplayParams('?endOfQueue=off', AUTOPLAY_ACTIONS)).toBeNull();
  });
});

describe('a share\'s load from a cold screen URL', () => {
  it('keeps shareJob / sharePlaylist beside the video\'s own id (metadata, never content)', () => {
    expect(parseAutoplayParams('?play=youtube%3Aqr0f6t2UbOo&shareJob=s000000000001', AUTOPLAY_ACTIONS))
      .toMatchObject({ play: { contentId: 'youtube:qr0f6t2UbOo', shareJob: 's000000000001' } });
    expect(parseAutoplayParams('?queue=youtube%3Alist%2FPLx&sharePlaylist=pl-0a1b2c3d', AUTOPLAY_ACTIONS))
      .toMatchObject({ queue: { contentId: 'youtube:list/PLx', sharePlaylist: 'pl-0a1b2c3d' } });
  });
});

describe('a malformed key is never content', () => {
  it('`tv?play=663034` does not become the id `tv?play:663034`', () => {
    expect(parseAutoplayParams('?tv%3Fplay=663034&overlay=672290', AUTOPLAY_ACTIONS)).toBeNull();
  });
  it('a real source key still aliases to play (?hymn=198)', () => {
    expect(parseAutoplayParams('?hymn=198', AUTOPLAY_ACTIONS)).toMatchObject({ play: { contentId: 'hymn:198' } });
  });
});

describe('a hand-off from the phone (position and speed)', () => {
  it('startItem, startSeconds and playbackRate ride on the queue op, never as content', () => {
    expect(parseAutoplayParams('?queue=plex%3A226458&startItem=plex%3A643870&startSeconds=978.4&playbackRate=2&dispatchId=d', AUTOPLAY_ACTIONS))
      .toEqual({ queue: { contentId: 'plex:226458', startItem: 'plex:643870', startSeconds: '978.4', playbackRate: '2' } });
    expect(parseAutoplayParams('?play=plex%3A643870&startSeconds=978&playbackRate=2&dispatchId=d', AUTOPLAY_ACTIONS))
      .toEqual({ queueOp: { op: 'play-now', contentId: 'plex:643870', commandId: 'd', startSeconds: '978', playbackRate: '2' } });
    expect(parseAutoplayParams('?play=plex%3A643870&startSeconds=978&paused=1&dispatchId=d', AUTOPLAY_ACTIONS))
      .toEqual({ queueOp: { op: 'play-now', contentId: 'plex:643870', commandId: 'd', startSeconds: '978', paused: true } });
  });
});

it('preserves the dispatch correlator on a cold art display', () => {
  const action = autoplayToAction(parseAutoplayParams('?display=art%3Aquiet&dispatchId=scene-1',AUTOPLAY_ACTIONS));
  expect(action).toEqual({event:'display:content',payload:{id:'art:quiet',commandId:'scene-1'}});
});

describe('a document opened at a place', () => {
  const at = (query) => autoplayToAction(parseAutoplayParams(query, AUTOPLAY_ACTIONS))?.payload;
  it('carries the page, the article range and the dispatch id', () => {
    expect(at('?display=komga%3Ab&page=125&range=125-128&dispatchId=d-1'))
      .toEqual({ id: 'komga:b', page: 125, range: [125, 128], commandId: 'd-1' });
  });
  it('leaves out a page or a range that is not one', () => {
    expect(at('?display=komga%3Ab&page=0&range=9-3')).toEqual({ id: 'komga:b' });
    expect(at('?display=komga%3Ab&page=1.5&range=5')).toEqual({ id: 'komga:b' });
  });
});
