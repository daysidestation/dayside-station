import request from 'supertest';
import { expect, it } from 'vitest';
import { contentAgendaFixture, contentOwner, agendaOwner, learningOwner } from '../../../tests/_lib/api-contract/contentAgendaFixture.mjs';

it('reconciles agenda mounts and guards creation and revision-checked edits', async () => {
  const { app, planning, member, session, compiled, validate } = await contentAgendaFixture({ reviewBaseline: true });
  const call = request(app);
  const auth = req => req.set('Authorization', 'Bearer verified');
  const route = '/api/v1/admin/content/agendas';
  const body = { title: 'Together', meeting_day: 'sunday', series_id: null, people: ['user:parent-1', { person: { kind: 'user', id: 'parent-2' } }] };
  const created = await auth(call.post(route)).send(body).expect(201);
  validate('post', 'admin/content/agendas', body, created);
  const checkBody = { within: 'plex:123' };
  const checked = await auth(call.post(route + '/together/rules/check')).send(checkBody).expect(200);
  expect(checked.body).toEqual({ ok: true, title: null, count: 1 });
  validate('post', 'admin/content/agendas/{seriesId}/rules/check', checkBody, checked);
  const command = { op_id: 'op-1', commands: [{ aggregate: 'together/2026-11-22', type: 'addItem', item: { title: 'Visitor talk', target: 'video:1' } }] };
  const first = await auth(call.post(route + '/together/commands')).send(command).expect(200);
  validate('post', 'admin/content/agendas/{seriesId}/commands', command, first);
  const replay = { ...command, said: null, commands: [{ ...command.commands[0], item: { title: 'Visitor talk' } }] };
  const again = await auth(call.post(route + '/together/commands')).send(replay).expect(200);
  expect(again.body).toMatchObject({ replayed: true, results: first.body.results });
  validate('post', 'admin/content/agendas/{seriesId}/commands', replay, again);
  const bonus = { op_id: 'op-2', date: '2026-11-25', basis: null };
  const occurrence = await auth(call.post(route + '/together/occurrences')).send(bonus).expect(201);
  validate('post', 'admin/content/agendas/{seriesId}/occurrences', bonus, occurrence);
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
    expect(compiled.permissions.find(p => p.id === action).sharedWith).toEqual([agendaOwner, learningOwner]);
  }
}, 90000);

it('lets an owner with the enforcing grant read the installed agenda environment', async () => {
  const { app, member } = await contentAgendaFixture();
  member.roles = ['owner'];
  await request(app).get('/api/v1/admin/content/agendas/_environment')
    .set('Authorization', 'Bearer verified').expect(200, { dataRoot: 'household' });
});
