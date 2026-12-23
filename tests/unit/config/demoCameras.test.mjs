import fs from 'node:fs';
import yaml from 'js-yaml';
import { afterEach, expect, it } from 'vitest';
import { ReolinkCameraAdapter } from '../../../__app_modules/household/camera/server/adapters/ReolinkCameraAdapter.mjs';
import { createCamera, daylight, makeCertificate } from '../../../tools/config/demo-cameras.mjs';

const { devices } = yaml.load(fs.readFileSync(new URL('../../../__docs/configuration/demo/data/household/hardware/devices.example.yml', import.meta.url), 'utf8').replace(/\{\{\w+\}\}/g, 'x'));
const cameras = Object.entries(devices).filter(([, device]) => device.type === 'ip-camera');
const logger = { info() {}, warn() {}, error() {} };
const running = [];
afterEach(() => Promise.all(running.splice(0).map((server) => new Promise((done) => { server.close(done); server.closeAllConnections(); }))));

it('gives the app a picture from every camera the demo lists, and another by night', async () => {
  expect(cameras.map(([id]) => id)).toEqual(['front-door', 'harbor']);
  const certificate = makeCertificate();
  for (const [id, device] of cameras) {
    const pictures = [];
    for (const time of ['2026-03-02T17:00:00Z', '2026-03-03T04:00:00Z']) {
      const server = createCamera({ scene: id, certificate, timeZone: 'America/New_York', now: () => Date.parse(time) });
      running.push(server);
      await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
      const adapter = new ReolinkCameraAdapter({ devicesConfig: { [id]: { ...device, host: `127.0.0.1:${server.address().port}` } }, getAuth: () => null, logger });
      const { buffer, contentType } = await adapter.fetchSnapshot(id);
      expect(contentType).toBe('image/jpeg');
      expect([...buffer.subarray(0, 2)]).toEqual([0xff, 0xd8]);
      pictures.push(buffer);
    }
    expect(pictures[0].equals(pictures[1])).toBe(false);
  }
}, 30_000);

it('gets light in the morning and dark in the evening', () => {
  expect([3, 6.5, 12, 18.5, 22].map(daylight)).toEqual([0, 0.5, 1, 0.5, 0]);
});
