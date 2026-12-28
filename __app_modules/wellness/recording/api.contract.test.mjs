import { afterEach, expect, it } from 'vitest';
import request from 'supertest';
import { simulatedStudio } from '../../../tests/_lib/recording/simulatedStudio.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createRecordingStation } from './server/composition-station.mjs';

const admin = '/api/v1/admin/recording', control = '/api/v1/recording/control';
const posts = ['/presentation', '/takes', '/acquire', '/display/bind', '/start', '/renew', '/end', '/handback', '/generation'];
const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/** The configured station's own routers behind the installed access policy. */
async function setup() {
  const studio = await simulatedStudio(cleanups);
  const administrators = new Set(['admin']);
  const checkAuthority = async req => ({ allowed: administrators.has(req.user.sub) });
  let station;
  const fixture = await routerFixture({ owner: '__app_modules/wellness/recording', count: 14, owned: () => true, mount(app) {
    station = createRecordingStation({ config: studio.config, householdId: 'home', checkAuthority, logger: { info() {}, error() {} } });
    cleanups.push(station.close);
    app.use((req, _res, next) => { if (req.user) req.user.sid = 'session'; next(); });
    app.use(admin, station.operatorRouter);
    app.use('/api/v1/recording', station.controlRouter);
  } });
  await station.start();
  const display = request(`http://127.0.0.1:${studio.config.displayPort}`);
  const show = (method, body) => display.post('/display/' + method).set('Origin', `http://127.0.0.1:${studio.config.displayPort}`).send(body);
  return { ...fixture, studio, station, administrators, show };
}

it('lets only an administrator who holds the permission operate a take', async () => {
  const f = await setup();
  const refused = async (who, status) => {
    for (const method of ['get', 'head']) for (const route of ['/status', '/overview']) await f.as(who)[method](admin + route).expect(status);
    for (const route of posts) await f.as(who).post(admin + route).send({}).expect(status);
  };
  // The module answers a stranger as if nothing were there. An administrator
  // still needs the household's permission.
  for (const action of ['admin.recording.read', 'admin.recording.write']) f.grant(action);
  await refused(null, 404);
  await refused('member', 404);
  await refused('admin', 403);

  f.grant('admin.recording.read', 'admin');
  const as = f.as('admin');
  await as.get(admin + '/status').expect(200, 'null');
  expect((await as.head(admin + '/status').expect(200)).text).toBeFalsy();
  f.valid('get', admin + '/overview', await as.get(admin + '/overview').expect(200));
  expect((await as.head(admin + '/overview').expect(200)).text).toBeFalsy();
  await as.post(admin + '/generation').send({}).expect(403);
  // The station asks the stored account again, whatever the access policy said.
  f.grant('admin.recording.write', 'admin');
  f.administrators.clear();
  for (const route of ['/status', '/overview']) f.valid('get', admin + route, await as.get(admin + route).expect(404));
  f.valid('post', admin + '/generation', await as.post(admin + '/generation').send({}).expect(404));
  expect(f.studio.ledger().grants).toEqual([]);
});

it('runs a whole take through its declared routes', async () => {
  const f = await setup();
  for (const action of ['admin.recording.read', 'admin.recording.write']) f.grant(action, 'admin');
  const { ref } = f.studio;
  const takeSeen = async () => f.valid('get', admin + '/overview', await f.as('admin').get(admin + '/overview').expect(200)).take;
  const post = async (route, body, status = 200) => f.valid('post', admin + route, await f.as('admin').post(admin + route).send(body).expect(status));
  expect(await f.station.readTake()).toBeNull();
  const { confirmation } = await post('/presentation', { ...ref, programId: 'bike-ride' });
  await post('/takes', { ...f.studio.selection(confirmation.reportDigest), participantId: 'olive' }, 404);
  const { id: grantId } = await post('/takes', f.studio.selection(confirmation.reportDigest), 201);
  expect(await post('/acquire', ref)).toMatchObject({ state: 'armed', stoppedReceivers: ['receiver-1'] });
  expect(await takeSeen()).toMatchObject({ state: 'armed', screen: 'unassigned' });
  const { displayToken, controllerToken } = await post('/display/bind', { ...ref, screenId: 'studio-screen', controllerId: 'controller-1' });
  const { body: { sessionToken } } = await f.show('attach', { token: displayToken }).expect(200);
  await post('/renew', ref);
  expect(await post('/start', ref)).toEqual({ state: 'recording' });
  expect(await f.station.readTake()).toEqual({ state: 'recording', open: true });

  // The controller carries no account. Its token opens this one route and nothing else.
  const command = { ...ref, instanceId: 'studio', screenId: 'studio-screen', controllerId: 'controller-1', sequence: 1, action: 'play' };
  const press = token => f.as(null).post(control).set('Authorization', 'Bearer ' + token).send(command);
  f.valid('post', control, await f.as(null).post(control).send(command).expect(404));
  f.valid('post', control, await press(displayToken).expect(404));
  f.valid('post', control, await press(controllerToken).expect(200));
  // Refused with the very request that ends the take for an administrator below.
  const end = { ...ref, grantId, reason: 'operator-ended' };
  await f.as(null).post(admin + '/end').set('Authorization', 'Bearer ' + controllerToken).send(end).expect(404);
  await f.as('member').post(admin + '/end').send(end).expect(404);
  expect((await f.show('read', { sessionToken, ...ref }).expect(200)).body).toMatchObject({ playback: 'playing', program: { title: 'Synthetic ride' } });

  expect(f.valid('get', admin + '/status', await f.as('admin').get(admin + '/status').expect(200))).toMatchObject({ grantId, state: 'recording' });
  expect(await takeSeen()).toMatchObject({ grantId, state: 'recording', screen: 'connected', playback: 'playing' });
  await post('/end', end);
  expect(await f.station.readTake()).toEqual({ state: 'ended', open: false });
  await f.show('read', { sessionToken, ...ref }).expect(404);
  await post('/generation', {}, 404);
  expect(await takeSeen()).toMatchObject({ state: 'ended', end: { reason: 'operator-ended' } });
  expect(await post('/handback', { generation: ref.generation, grantId, receivers: ['receiver-1'], operatorConfirmed: true })).toMatchObject({ restored: true });
  expect(await takeSeen()).toBeNull();
  await post('/generation', {});
});
