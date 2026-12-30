import { describe, it, expect, vi } from 'vitest';
import { ImageSizeProbe, isOwnPicture } from './ImageSizeProbe.mjs';

const svg = (width, height) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
const answer = (body, init) => new Response(body, init);
const build = ({ own = vi.fn(), outside = vi.fn() } = {}) => ({
  own, outside, probe: new ImageSizeProbe({ ownBaseUrl: 'http://localhost:1', fetchOwn: own, openOutside: outside, allowHosts: () => ['pictures.home.example'] }),
});

describe('isOwnPicture', () => {
  it.each([
    '/api/v1/proxy/plex/library/metadata/12/thumb/17', '/api/v1/proxy/immich/assets/ab-12/thumbnail?size=preview',
    '/api/v1/proxy/abs/items/ab-12/cover', '/api/v1/local/thumbnail/video%2Fnews%2F1.mp4',
    '/api/v1/local-content/collection-cover/readalong/scripture/ot?v=1', '/api/v1/display/plex/12',
    '/api/v1/static/img/library/a.png', '/media/img/lists/a.jpg', '/api/v1/proxy/media/stream/video%2Fnews%2Fshow.jpg',
  ])('%s is a picture', (path) => expect(isOwnPicture(path)).toBe(true));

  // An address in a favourite or a queue is the caller's: only a picture route may be asked.
  it.each([
    '/api/v1/device/tv/load?play=1', '/api/v1/proxy/plex/library/sections/1/refresh', '/api/v1/proxy/plex/:/scrobble?key=1',
    '/api/v1/display/../device/tv/off', '/api/v1/display/%2e%2e/device/tv/off', '/api/v1/display/x%2F..%2F..%2Fdevice',
    '/api/v1/proxy/media/stream/video%2Ffilm.mp4', '//elsewhere.example/a.png', '/api/v1/static/img/a\\b.png',
  ])('%s is not', (path) => expect(isOwnPicture(path)).toBe(false));
});

describe('ImageSizeProbe', () => {
  it('reads the size of one of the station\'s own pictures', async () => {
    const { probe, own } = build();
    own.mockResolvedValue(answer(svg(500, 500)));
    expect(await probe.measure('/media/img/lists/a.svg')).toEqual({ width: 500, height: 500 });
    expect(own.mock.calls[0][0]).toBe('http://localhost:1/media/img/lists/a.svg');
    expect(own.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('never takes the stand-in for a picture that failed as its size', async () => {
    const { probe, own } = build();
    own.mockResolvedValue(answer(svg(1, 1), { headers: { 'X-Proxy-Fallback': 'true' } }));
    expect(await probe.measure('/api/v1/display/plex/1')).toBeNull();
  });

  it('an outside address goes through the guarded opener, with the names the household allows', async () => {
    const { probe, own, outside } = build();
    outside.mockResolvedValue({ response: answer(svg(400, 600)) });
    expect(await probe.measure('https://pictures.example/a.svg')).toEqual({ width: 400, height: 600 });
    expect(outside).toHaveBeenCalledWith('https://pictures.example/a.svg', expect.objectContaining({ allowHosts: ['pictures.home.example'] }));
    expect(own).not.toHaveBeenCalled();
  });

  it('the default opener refuses an address inside the house', async () => {
    const probe = new ImageSizeProbe({ ownBaseUrl: 'http://localhost:1', fetchOwn: vi.fn() });
    await expect(probe.measure('http://192.168.1.5/a.png')).rejects.toThrow(/Blocked/);
    await expect(probe.measure('http://localhost:1/api/v1/device')).rejects.toThrow(/Blocked/);
  });

  it('a redirect is checked like the address it came from', async () => {
    const { probe, own, outside } = build();
    own.mockResolvedValueOnce(answer(null, { status: 302, headers: { location: '/api/v1/proxy/plex/library/metadata/1/thumb/2' } })).mockResolvedValueOnce(answer(svg(2, 3)));
    expect(await probe.measure('/api/v1/display/plex/1')).toEqual({ width: 2, height: 3 });
    own.mockResolvedValueOnce(answer(null, { status: 302, headers: { location: '/api/v1/device/tv/off' } }));
    expect(await probe.measure('/api/v1/display/plex/1')).toBeNull();
    expect(own).toHaveBeenCalledTimes(3);
    expect(outside).not.toHaveBeenCalled();
  });

  it('is null for anything else, and for an answer that is not a picture', async () => {
    const { probe, own } = build();
    for (const url of ['data:image/png;base64,AA', 'file:///etc/hosts', '/api/v1/device', null]) expect(await probe.measure(url)).toBeNull();
    expect(own).not.toHaveBeenCalled();
    own.mockResolvedValue(answer('Not Found', { status: 404 }));
    expect(await probe.measure('/media/img/a.png')).toBeNull();
    own.mockResolvedValue(answer('<html></html>'));
    expect(await probe.measure('/media/img/a.png')).toBeNull();
  });

  it('reads no more of a picture than its first part', async () => {
    const { probe, own } = build();
    let pulled = 0;
    const head = new TextEncoder().encode(svg(16, 9));
    own.mockResolvedValue(answer(new ReadableStream({ pull(c) { pulled += 1; c.enqueue(pulled === 1 ? head : new Uint8Array(64 * 1024)); } })));
    expect(await probe.measure('/media/img/a.svg')).toEqual({ width: 16, height: 9 });
    expect(pulled).toBeLessThan(12);
  });
});
