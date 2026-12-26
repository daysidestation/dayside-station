import { expect, it, vi } from 'vitest';
import { YtDlpAdapter } from './YtDlpAdapter.mjs';

const adapter = (probed) => Object.assign(new YtDlpAdapter({ logger: { info() {}, warn() {}, debug() {} } }), { probe: vi.fn(async () => ({ title: 'T', author: 'A', thumbnail: null, duration: 9, isLive: false, pick: 'progressive', protocol: 'https', url: 'https://a.example/v.mp4', formats: [{ url: 'https://a.example/v.mp4', vcodec: 'h264' }], ...probed })) });
const page = 'https://a.example/watch';

it('asks only sites it knows unless told any, and goes through the proxy', async () => {
  const y = adapter();
  expect(await y.describePlayable(page, { anySite: false, proxy: 'http://127.0.0.1:9' })).toEqual({ url: 'https://a.example/v.mp4', protocol: 'https', audioOnly: false, isLive: false, title: 'T', author: 'A', thumbnail: null, duration: 9 });
  expect(y.probe.mock.calls[0][1].args).toEqual(['--proxy', 'http://127.0.0.1:9', '--ies', 'all,-generic']);
  await y.describePlayable(page, { anySite: true });
  expect(y.probe.mock.calls[1][1].args).toEqual([]);
});
it('takes a stream’s whole list when picture and sound are apart', async () => {
  const formats = [{ url: 'https://a.example/v', vcodec: 'h264', protocol: 'm3u8_native', manifest_url: 'https://a.example/all.m3u8' }];
  expect(await adapter({ url: null, formats }).describePlayable(page, { anySite: true })).toMatchObject({ url: 'https://a.example/all.m3u8', protocol: 'm3u8_native', audioOnly: false });
});
it('knows a recording with no picture', async () => {
  expect(await adapter({ url: 'https://a.example/s.m4a', formats: [{ url: 'https://a.example/s.m4a', vcodec: 'none' }] }).describePlayable(page, { anySite: true })).toMatchObject({ audioOnly: true });
});
