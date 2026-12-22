import request from 'supertest';
import { expect, it } from 'vitest';
import { contentAgendaFixture, contentOwner, agendaOwner } from '../../../tests/_lib/api-contract/contentAgendaFixture.mjs';

it('reconciles agenda mounts and guards creation and revision-checked edits', async () => {
  const { app, planning, member, session, compiled, validate } = await contentAgendaFixture({ reviewBaseline: true });
  const call = request(app);
  const auth = req => req.set('Authorization', 'Bearer verified');
  const route = '/api/v1/admin/content/agendas';
  const body = { title: 'Together', meeting_day: 'sunday' };
  const created = await auth(call.post(route)).send(body).expect(201);
  validate('post', 'admin/content/agendas', body, created);
  const picture = { image: '/media/img/lists/art.jpg' };
  const pictured = await auth(call.put(route + '/together/image')).set('If-Match', created.headers.etag).send(picture).expect(200);
  validate('put', 'admin/content/agendas/{seriesId}/image', picture, pictured);
  const before = await planning.listSeries({ householdId: 'home' });
  const archive = () => call.post(route + '/together/archive').set('If-Match', pictured.headers.etag).send({});
  await archive().expect(401);
  await auth(call.post(route + '?household=foreign')).send({ title: 'Other', meeting_day: 'sunday' }).expect(403);
  member.roles = ['member'];
  await auth(archive()).expect(403);
  member.roles = ['admin'];
  session.live = false;
  await auth(archive()).expect(403);
  expect(await planning.listSeries({ householdId: 'home' })).toEqual(before);
  expect(before[0].document.image).toBe(picture.image);
  session.live = true;
  const stale = await auth(call.put(route + '/together/image')).set('If-Match', created.headers.etag).send({ image: null }).expect(409);
  validate('put', 'admin/content/agendas/{seriesId}/image', { image: null }, stale);
  expect(await planning.listSeries({ householdId: 'home' })).toEqual(before);
  for (const [method, action] of [['get', 'admin.content.read'], ['post', 'admin.content.write']]) {
    expect(compiled.openApi.paths[route][method]['x-dayside-iam'].variants[''].permissionRef).toEqual({ owner: contentOwner, action });
    expect(compiled.permissions.find(p => p.id === action).sharedWith).toEqual([agendaOwner]);
  }
}, 90000);
