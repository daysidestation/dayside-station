import { describe, it, expect, vi } from 'vitest';
import { DaysideAndroidFileSource } from './DaysideAndroidFileSource.mjs';
import { isDeviceFileSource, DeviceFileSourceError } from '#apps/devices/ports/IDeviceFileSource.mjs';

const TOKEN = 'tok-file-secret';
const quiet = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

/** A file source over the real REST client and a fake axios-shaped http client. */
function build(respond) {
  const httpClient = { get: vi.fn(async (url, config) => respond(url, config)), post: vi.fn(), delete: vi.fn() };
  const source = new DaysideAndroidFileSource(
    { host: 'device.test', port: 8780, token: TOKEN },
    { httpClient, logger: quiet() },
  );
  return { source, httpClient };
}

const json = (status, body) => ({ status, data: Buffer.from(JSON.stringify(body)), headers: { 'content-type': 'application/json' } });

describe('DaysideAndroidFileSource', () => {
  it('implements IDeviceFileSource and needs a transport', () => {
    expect(isDeviceFileSource(new DaysideAndroidFileSource({}, { restClient: { get: vi.fn() } }))).toBe(true);
    expect(() => new DaysideAndroidFileSource({}, {})).toThrow(/httpClient or restClient/);
  });

  it('lists a directory in the port\'s words, token in the header only', async () => {
    const { source, httpClient } = build(() => ({
      status: 200,
      data: {
        ok: true,
        path: '/storage/emulated/0/RetroArch/playlists',
        entries: [
          { name: 'Nintendo 64.lpl', dir: false, size: 123, modifiedMs: 1733700000000 },
          { name: 'old', dir: true, size: 0, modifiedMs: 1733600000000 },
          { name: '', dir: false },
        ],
      },
    }));

    const entries = await source.list('/storage/emulated/0/RetroArch/playlists');

    expect(entries).toEqual([
      { name: 'Nintendo 64.lpl', isDirectory: false, size: 123, modifiedMs: 1733700000000 },
      { name: 'old', isDirectory: true, size: 0, modifiedMs: 1733600000000 },
    ]);
    const [url, config] = httpClient.get.mock.calls[0];
    expect(url).toBe('http://device.test:8780/files/list?path=%2Fstorage%2Femulated%2F0%2FRetroArch%2Fplaylists');
    expect(url).not.toContain(TOKEN);
    expect(config.headers['X-Dayside-Token']).toBe(TOKEN);
  });

  it('reports missing size and time as null', async () => {
    const { source } = build(() => ({ status: 200, data: { ok: true, entries: [{ name: 'a.srm' }] } }));
    expect(await source.list('/saves')).toEqual([{ name: 'a.srm', isDirectory: false, size: null, modifiedMs: null }]);
  });

  it('reads raw bytes with the device\'s content type', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const { source, httpClient } = build(() => ({ status: 200, data: png, headers: { 'content-type': 'image/png' } }));

    const file = await source.read('/thumbs/Nintendo 64/Named_Boxarts/Mario Kart.png');

    expect(file.contentType).toBe('image/png');
    expect(Buffer.isBuffer(file.bytes)).toBe(true);
    expect(file.bytes.equals(png)).toBe(true);
    const [url, config] = httpClient.get.mock.calls[0];
    expect(url).toBe('http://device.test:8780/files/read?path=%2Fthumbs%2FNintendo+64%2FNamed_Boxarts%2FMario+Kart.png');
    expect(config.responseType).toBe('arraybuffer');
  });

  it('falls back to a content type by extension', async () => {
    const { source } = build(() => ({ status: 200, data: Buffer.from('{"items":[]}'), headers: {} }));
    const file = await source.read('/playlists/Nintendo 64.lpl');
    expect(file.contentType).toBe('application/json');
    expect(JSON.parse(file.bytes.toString('utf8'))).toEqual({ items: [] });
  });

  it.each([
    [404, 'not_found', 'not_found'],
    [403, 'outside_roots', 'forbidden'],
    [413, 'too_large', 'too_large'],
    [401, 'unauthorized', 'unavailable'],
    [500, 'boom', 'unavailable'],
  ])('maps HTTP %s (%s) to %s', async (status, deviceError, code) => {
    const { source } = build(() => json(status, { error: deviceError }));
    for (const call of [() => source.read('/x/y.png'), () => source.list('/x')]) {
      const error = await call().catch(e => e);
      expect(error).toBeInstanceOf(DeviceFileSourceError);
      expect(error.code).toBe(code);
    }
  });

  it('maps an unreachable device to unavailable without leaking the token', async () => {
    const { source } = build(() => { throw Object.assign(new Error(`connect ECONNREFUSED ${TOKEN}`), { code: 'ECONNREFUSED' }); });
    const error = await source.list('/x').catch(e => e);
    expect(error.code).toBe('unavailable');
    expect(error.message).not.toContain(TOKEN);
  });

  it('rejects a listing without entries', async () => {
    const { source } = build(() => ({ status: 200, data: { ok: true, path: '/x' } }));
    await expect(source.list('/x')).rejects.toMatchObject({ code: 'unavailable' });
  });
});
