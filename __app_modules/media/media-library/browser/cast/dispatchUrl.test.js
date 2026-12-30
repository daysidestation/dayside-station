import { describe, it, expect } from 'vitest';
import { buildDispatchUrl } from "./dispatchUrl.js";

describe('buildDispatchUrl', () => {
  it('builds a minimal URL for play only', () => {
    const url = buildDispatchUrl({ deviceId: 'lr', play: 'plex:1', dispatchId: 'd1' });
    expect(url).toBe('api/v1/device/lr/load?play=plex%3A1&dispatchId=d1');
  });

  it('appends shader, volume, shuffle params when provided', () => {
    const url = buildDispatchUrl({
      deviceId: 'lr', play: 'plex:1', dispatchId: 'd1',
      shader: 'dark', volume: 50, shuffle: true,
    });
    expect(url).toContain('shader=dark');
    expect(url).toContain('volume=50');
    expect(url).toContain('shuffle=1');
  });

  it('uses queue= instead of play= when mode is queue', () => {
    const url = buildDispatchUrl({ deviceId: 'lr', queue: 'plex:coll', dispatchId: 'd1' });
    expect(url).toContain('queue=plex%3Acoll');
    expect(url).not.toContain('play=');
  });

  it('throws when deviceId is missing', () => {
    expect(() => buildDispatchUrl({ play: 'plex:1', dispatchId: 'd1' })).toThrow(/deviceId/i);
  });

  it('throws when dispatchId is missing', () => {
    expect(() => buildDispatchUrl({ deviceId: 'lr', play: 'plex:1' })).toThrow(/dispatchId/i);
  });

  it('throws when neither play nor queue is provided', () => {
    expect(() => buildDispatchUrl({ deviceId: 'lr', dispatchId: 'd1' })).toThrow(/play|queue/i);
  });
});

describe('buildDispatchUrl installId (phone inbox)', () => {
  it('names the picked phone install; drops a malformed one', () => {
    expect(buildDispatchUrl({ deviceId: 'phone', play: 'plex:1', dispatchId: 'd', installId: 'install-aaaa-1111' })).toContain('installId=install-aaaa-1111');
    expect(buildDispatchUrl({ deviceId: 'phone', play: 'plex:1', dispatchId: 'd', installId: 'x y' })).not.toContain('installId');
  });
});

describe('buildDispatchUrl document', () => {
  it('opens a document at its page, with the article within it', () => {
    const url = new URL(buildDispatchUrl({
      deviceId: 'office-tv', dispatchId: 'd', show: { contentId: 'komga:b1', page: 125, range: [125, 128] },
    }), 'http://x/');
    expect(Object.fromEntries(url.searchParams)).toEqual({ display: 'komga:b1', page: '125', range: '125-128', dispatchId: 'd' });
  });
  it('needs neither a page nor a range', () => {
    expect(buildDispatchUrl({ deviceId: 'tv', dispatchId: 'd', show: { contentId: 'komga:b1' } })).not.toMatch(/[?&](page|range|play|queue)=/);
  });

  describe('a game', () => {
    const GAME = 'retroarch:gb/sample-game';
    const of = (show, rest = {}) => new URLSearchParams(buildDispatchUrl({ deviceId: 'den-tv', dispatchId: 'd', show: { contentId: GAME, ...show }, ...rest }).split('?')[1]);
    it('is shown on the screen, for whom it is sent, and asks before it replaces anything', () => {
      const query = of({ player: 'child-a', start: 'new' });
      expect(Object.fromEntries(query)).toEqual({ display: GAME, dispatchId: 'd', ifBusy: 'ask', player: 'child-a', start: 'new' });
    });
    it('names nobody when nobody is chosen, and says yes only after the person did', () => {
      expect([...of({}).keys()]).toEqual(['display', 'ifBusy', 'dispatchId']);
      expect(of({}, { replaceOk: true }).get('replaceOk')).toBe('1');
    });
    it('asks this for a game only', () => {
      expect(buildDispatchUrl({ deviceId: 'den-tv', dispatchId: 'd', show: { contentId: 'komga:b1' } })).not.toMatch(/ifBusy/);
    });
  });
});
