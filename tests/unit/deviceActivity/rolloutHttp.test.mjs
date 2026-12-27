import { it, expect } from 'vitest';
import request from 'supertest';
import { stationFixture } from '../../_lib/device-activity-server.mjs';

it('uses the same gate for paired stations', async () => {
  const origin = 'https://station.invalid';
  const path = '/api/v1/device/tv/activities?version=1';
  const rollout = {version:1,publishers:['tv'],readers:['viewer']};
  const get = app => request(app.set('trust proxy','loopback')).get(path)
    .set('Host',new URL(origin).host).set('X-Forwarded-Proto','https')
    .set('Origin',origin).set('X-Dayside-Device','fleet:viewer');
  const read = ({app,viewer}) => get(app).set('Cookie','__Host-dayside_station='+viewer.credential);
  const disabled = await read(await stationFixture(origin));
  const station = await stationFixture(origin,{rollout});
  await get(station.app).expect(403);
  const enabled = await read(station);
  await station.viewer.revoke();
  const revoked = await read(station);
  expect([disabled.status,enabled.status,revoked.status]).toEqual([403,200,401]);
  const limited = await stationFixture(origin,{rollout,viewerGrants:[['device.read','fleet','test']]});
  await read(limited).expect(403);
  await read(limited).query({view:'detail'}).expect(403);
});

it('checks current household refusals before opening a paired publisher', async () => {
  const origin = 'https://station.invalid';
  const rollout = { version: 1, publishers: ['tv'], readers: ['viewer'] };
  const { app, kiosk, grants } = await stationFixture(origin, { rollout });
  const open = () => request(app.set('trust proxy', 'loopback')).post('/api/v1/device/tv/activities?version=1')
    .set('Host', new URL(origin).host).set('X-Forwarded-Proto', 'https').set('Origin', origin)
    .set('X-Dayside-Device', 'fleet:tv').set('Cookie', '__Host-dayside_station=' + kiosk.credential)
    .send({ protocol: 'device-activities.v1', action: 'open', slot: 'browser', instanceId: 'fixture' });
  await open().expect(200);
  grants.push({ id: 'deny-tv', effect: 'deny', action: 'device.write', scope: 'resource',
    grantee: { kind: 'device', id: 'tv' }, resource: { type: 'device', id: 'tv' } });
  await open().expect(403);
});
