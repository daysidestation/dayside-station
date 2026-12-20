import { ContentSourceRegistry } from '../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installParticipantRuntime } from './installedRuntime.mjs';

const people = ['alex', 'bailey', 'casey'].map((id) => ({
  person: { kind: 'user', id },
  display: { name: id, avatar: null },
  active: true,
}));
const viewer = { participant_id: 'tv', householdId: 'h', role: 'host' };
const target = {
  kind: 'app',
  appId: 'lesson',
  path: 'plants',
  participantConsumer: { id: 'lesson', version: 1 },
};
const lesson = {
  id: 'plants',
  revision: 2,
  beats: [{ id: 'a', use: 'choice@1', with: { options: ['a', 'b'] }, response: 'each', answerKey: 1 }],
};
function fixture({
  enabled = true,
  participants = people,
  publication = lesson,
  root,
  logger = { info() {}, warn() {}, error() {} },
} = {}) {
  let now = '2026-11-17T00:00:00Z';
  const dir = root ?? mkdtempSync(join(tmpdir(), 'learning-'));
  if (!root) afterCleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const configService = {
    getDefaultHouseholdId: () => 'h',
    getHouseholdPath: () => dir,
    getHouseholdAppConfigPath: () => dir + '/agendas/config.yml',
    getMediaDir: () => dir,
    getHouseholdTimezone: () => 'UTC',
  };
  const runtime = installParticipantRuntime({
    enabled,
    configService,
    learning: {
      rootDir: dir,
      lessons: {
        getPublished: async () => publication,
        openReference: async () => ({ material: { text: 'Transient text' } }),
      },
    },
    peopleDirectory: {
      resolve: ({ person }) => people.find((p) => p.person.id === person.id),
      list: () => participants,
    },
    contentRegistry: new ContentSourceRegistry(),
    contentServices: {
      contentIdResolver: { resolve: () => null },
      contentCatalog: { getItem: async () => null, capabilities: () => [] },
    },
    gaming: {
      gamingApplication: { getLaunchDescriptor: async () => null },
      definitions: {},
      manifestStore: {},
    },
    logger,
    clock: () => new Date(now),
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-screen')) {
      req.screen = { id: req.get('x-screen') };
      req.roles = ['parent'];
    } else req.user = { sub: 'tv', hid: 'h', roles: ['parent'] };
    next();
  });
  app.use('/agendas', runtime.agenda.adminRouter);
  app.use(runtime.participantRouter);
  return {
    dir,
    runtime,
    app,
    advance: (value) => {
      now = value;
    },
  };
}
const afterCleanup = [];
afterEach(() => afterCleanup.splice(0).forEach((fn) => fn()));
const start = (app, source) =>
  request(app)
    .post('/begin')
    .send({ action: 'open', intent: 'new', requestId: 'retry', ...source })
    .then((r) => {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    });
it('starts once, pairs only on confirmation and preserves simultaneous votes', async () => {
  const { app } = fixture();
  const [a, b] = await Promise.all([start(app, { target }), start(app, { target })]);
  expect(a).toEqual(b);
  const path = '/rooms/' + a.output.data.roomId;
  const resume = await request(app).post('/resume').send({ target, action: 'open', launchId: a.launch_id });
  expect(resume.body).toEqual(a);
  const send = (type, revision, extra = {}) =>
    request(app)
      .post(path)
      .send({ type, revision, commandId: type + revision, ...extra });
  const { invite } = (await request(app).get(path)).body;
  expect(
    (
      await request(app)
        .post(path + '/pair')
        .set('x-phone', 'new')
        .send({ invite: 'invalid' })
    ).status,
  ).toBe(403);
  const phone = await request(app)
    .post(path + '/pair')
    .set('x-phone', 'new')
    .send({ invite });
  const token = phone.body.token;
  const control = () =>
    request(app)
      .post(path)
      .set('x-phone', token)
      .send({ type: 'close', revision: 4, commandId: 'close', pollId });
  let pollId;
  expect((await request(app).get(path).set('x-phone', token)).status).toBe(403);
  expect((await request(app).get(path).set('x-phone', 'invalid')).status).toBe(403);
  expect((await control()).status).toBe(403);
  expect((await send('approve', 0, { pairId: phone.body.pairId, participantId: 'alex' })).status).toBe(200);
  expect((await request(app).get(path).set('x-phone', token)).body).toMatchObject({
    canHelp: false,
    canTakeOver: false,
  });
  const opened = await send('open', 1);
  expect(opened.body.beat.answerKey).toBeUndefined();
  pollId = opened.body.poll.id;
  const cast = (choice) =>
    send('vote', 2, { pollId, deviceId: 'pad' + choice, choice, commandId: 'vote' + choice });
  await Promise.all([cast(0), cast(1)]);
  expect((await cast(0)).body.revision).toBe(4);
  expect((await send('vote', 2, { pollId, deviceId: 'pad0', choice: 1, commandId: 'late' })).status).toBe(409);
  expect((await control()).body.poll.totals).toEqual([1, 1]);
  expect(
    (
      await request(app)
        .post(path)
        .set('x-phone', token)
        .send({ type: 'takeover', revision: 5, participantId: 'casey', commandId: 'fake' })
    ).status,
  ).toBe(403);
  expect((await send('end', 5)).body.ended).toBe(true);
  expect(
    (await request(app).post(path).set('x-phone', token).send({ type: 'next', revision: 6, commandId: 'late' }))
      .status,
  ).toBe(409);
});
it('expires QR invitations and pending requests, and rejects anonymous authority', async () => {
  const { app } = fixture();
  const ready = await start(app, { target });
  const path = '/rooms/' + ready.output.data.roomId;
  const { invite } = (await request(app).get(path)).body;
  const submit = () =>
    request(app)
      .post(path + '/pair')
      .set('x-phone', 'new')
      .send({ invite });
  const { pairId } = (await submit()).body;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300000);
  try {
    expect((await submit()).status).toBe(403);
    expect(
      (
        await request(app)
          .post(path)
          .send({ type: 'approve', participantId: 'alex', revision: 0, commandId: 'approve', pairId })
      ).status,
    ).toBe(403);
    expect((await request(app).get(path).set('x-phone', 'wrong')).status).toBe(403);
  } finally {
    clock.mockRestore();
  }
});
it('returns to the meeting row and retries an acknowledged once selection without changing the rotation', async () => {
  const { app, runtime, advance, dir } = fixture();
  await request(app).post('/agendas').send({ title: 'Together', meeting_day: 'monday', series_id: 's' });
  const added = await request(app)
    .post('/agendas/s/commands')
    .send({
      op_id: 'setup',
      commands: [
        ...people.map(({ person }) => ({ aggregate: 'series', type: 'addStanding', ref: 'user:' + person.id })),
        {
          aggregate: 'series',
          type: 'addItem',
          item: {
            id: 'teach',
            title: 'Teach',
            rule: { kind: 'rotate', values: people.map((p) => 'app:lesson/plants/' + p.person.id) },
            action: 'Open',
            availability: { span: { from: '2026-11-16' } },
          },
          placement: { section: 'main' },
        },
      ],
    });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  const row = async () =>
    (await runtime.agenda.contentAdapter.getList('s', { viewer, participantLaunchVersion: 1 })).items.find(
      (i) => i.metadata?.uid === 'teach',
    );
  const close = async (date) => {
    advance(date + 'T00:00:00Z');
    await runtime.agenda.program.closing.execute({ householdId: 'h', seriesId: 's' });
  };
  expect((await row()).id).toBe('app:lesson/plants/alex');
  await start(app, { ref: (await row()).participantLaunches.open });
  await close('2026-11-24');
  expect((await row()).id).toBe('app:lesson/plants/bailey');
  const ref = (await row()).participantLaunches.open;
  const ready = await start(app, { ref });
  expect(ready.return_to.item_uid).toBe('teach');
  const path = '/rooms/' + ready.output.data.roomId;
  const change = (type, revision, participantId) =>
    request(app)
      .post(path)
      .send({ type, revision, participantId, commandId: type + revision });
  const real = runtime.agenda.substitute;
  let storedAtDispatch;
  const substitute = vi.spyOn(runtime.agenda, 'substitute').mockImplementationOnce(async (input) => {
    storedAtDispatch = JSON.parse(readFileSync(join(dir, '.rooms', ready.launch_id + '.json'), 'utf8'));
    await real(input);
    throw Error('lost');
  });
  expect((await change('help', 0, 'alex')).body.roles).toMatchObject({
    alex: ['helper'],
    bailey: ['presenter'],
  });
  expect(substitute).not.toHaveBeenCalled();
  expect((await change('takeover', 1, 'casey')).status).toBe(503);
  expect((await request(app).get(path)).body.roles.bailey).toEqual(['presenter']);
  expect(storedAtDispatch.pendingSubstitution.operation).toEqual(substitute.mock.calls[0][0]);
  expect(storedAtDispatch.roster.roles.bailey).toEqual(['presenter']);
  const restart = fixture({ root: dir });
  restart.advance('2026-11-24T00:00:00Z');
  const replay = vi.spyOn(restart.runtime.agenda, 'substitute').mockRejectedValueOnce(Error('offline'));
  expect(
    (await request(restart.app).post(path).send({ type: 'end', revision: 1, commandId: 'blocked' })).status,
  ).toBe(503);
  expect(
    (await request(restart.app).post(path).send({ type: 'open', revision: 1, commandId: 'intervening' }))
      .status,
  ).toBe(409);
  expect(replay.mock.calls[0]).toEqual(substitute.mock.calls[0]);
  expect(replay.mock.calls[1]).toEqual(substitute.mock.calls[0]);
  expect((await change('takeover', 1, 'casey')).body.roles.casey).toEqual(['presenter']);
  expect(substitute).toHaveBeenCalledTimes(1);
  expect((await row()).id).toBe('app:lesson/plants/casey');
  await close('2026-12-01');
  expect((await row()).id).toBe('app:lesson/plants/bailey');
  expect((await change('takeover', 2, 'alex')).status).toBe(409);
  expect((await change('help', 2, 'bailey')).body.roles.bailey).toEqual(['helper']);
  expect((await request(app).get(path)).body.roles.casey).toEqual(['presenter']);
});

it('runs without Agenda or participants and opens only transient pinned references', async () => {
  const publication = {
    ...lesson,
    beats: [{ ...lesson.beats[0], references: [{ id: 'source', code: 'WP' }] }],
  };
  const { app, dir } = fixture({ enabled: false, participants: [], publication });
  const launch = await request(app)
    .post('/begin')
    .set('x-screen', 'tv')
    .send({ target, action: 'open', intent: 'new', requestId: 'first' });
  const id = launch.body.output.data.roomId;
  const path = '/rooms/' + id;
  expect((await request(app).get(path).set('x-screen', 'other')).status).toBe(403);
  const send = (type, revision, fields = {}) =>
    request(app)
      .post(path)
      .set('x-screen', 'tv')
      .send({ type, revision, deviceId: 'gamepad:1', commandId: type + revision, ...fields });
  expect((await send('open', 0)).body.poll.status).toBe('open');
  expect((await send('reference', 1, { referenceId: 'unknown' })).status).toBe(422);
  const opened = await send('reference', 1, { referenceId: 'source' });
  expect(opened.body.reference.material.text).toBe('Transient text');
  expect(readFileSync(join(dir, '.rooms', id + '.json'), 'utf8')).not.toContain('Transient text');
  expect((await send('return', 2)).body.poll.status).toBe('open');
});

it('allows the TV to choose tally before the first beat and enforces the presenter pad', async () => {
  const { app } = fixture();
  const launch = await start(app, { target });
  const path = '/rooms/' + launch.output.data.roomId;
  const send = (type, revision, fields = {}) =>
    request(app)
      .post(path)
      .send({ type, revision, commandId: type + revision, ...fields });
  expect((await send('mode', 0, { mode: 'tally' })).body.mode).toBe('tally');
  expect((await send('claim', 1, { participantId: 'alex', deviceId: 'pad' })).body.roles).toEqual({});
  expect((await send('takeover', 2, { participantId: 'alex' })).body.roles.alex).toEqual(['presenter']);
  expect((await send('open', 3, { deviceId: 'other' })).status).toBe(403);
  expect((await send('open', 3, { deviceId: 'pad' })).body.poll.attributed).toBe(true);
  expect((await send('mode', 4, { mode: 'anonymous' })).status).toBe(409);
});

it('rejects absent planned presenters during setup', async () => {
  const { app } = fixture();
  const body = { action: 'open', target: { ...target, path: 'plants/absent' } };
  expect((await request(app).post('/inspect').send(body)).status).toBe(422);
  expect(
    (
      await request(app)
        .post('/begin')
        .send({ ...body, intent: 'new', requestId: 'invalid' })
    ).status,
  ).toBe(422);
});

it('reports unexpected storage failures without logging private material', async () => {
  const logger = { warn() {}, info() {}, error: vi.fn() };
  const publication = {
    ...lesson,
    beats: [{ ...lesson.beats[0], references: [{ id: 'source', code: 'WP' }] }],
  };
  const { app, dir } = fixture({ logger, publication });
  const result = await start(app, { target });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, '.rooms', result.launch_id + '.json'), 'secret source text');
  const response = await request(app).get('/rooms/' + result.launch_id);
  expect(response.status).toBe(500);
  expect(response.body).toEqual({ code: 'internal_error' });
  expect(logger.error).toHaveBeenCalledWith('learning.room.failed', { method: 'GET' });
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain('secret');
});

it.each(['transfer', 'disconnect'])(
  'restores a phone-first presenter to a pad after %s without a second named ballot',
  async (method) => {
    const { app } = fixture();
    const ready = await start(app, { target: { ...target, path: 'plants/alex' } });
    const path = '/rooms/' + ready.output.data.roomId;
    const send = (type, revision, extra = {}) =>
      request(app)
        .post(path)
        .send({ type, revision, commandId: type + revision, ...extra });
    const { invite } = (await send('mode', 0, { mode: 'named' })).body;
    const { pairId, token } = (
      await request(app)
        .post(path + '/pair')
        .set('x-phone', 'new')
        .send({ invite })
    ).body;
    const read = () => request(app).get(path).set('x-phone', token);
    expect((await read()).status).toBe(403);
    await send('approve', 1, { pairId, participantId: 'alex' });
    const { deviceId } = (await read()).body;
    const post = (body) => request(app).post(path).set('x-phone', token).send(body);
    const pollId = (await post({ type: 'open', revision: 2, commandId: 'open' })).body.poll.id;
    expect(
      (await post({ type: 'vote', revision: 3, commandId: 'vote', deviceId, pollId, choice: 0 })).body.poll
        .count,
    ).toBe(1);
    let revision = 4;
    const pad = { deviceId: 'gamepad:1:Twin', participantId: 'alex' };
    if (method === 'disconnect') {
      const leave = () =>
        request(app)
          .post(path + '/disconnect')
          .set('x-phone', token)
          .send({});
      expect((await leave()).status).toBe(200);
      expect((await leave()).status).toBe(200);
      revision++;
      expect((await send('claim', revision++, pad)).status).toBe(200);
    } else expect((await send('transfer', revision++, pad)).status).toBe(200);
    expect((await read()).status).toBe(403);
    expect((await post({ type: 'close', revision, commandId: 'stale', pollId })).status).toBe(403);
    expect((await send('vote', revision++, { ...pad, pollId, choice: 1 })).body.poll.count).toBe(1);
    expect((await send('close', revision++, { ...pad, pollId })).body.poll.totals).toEqual([0, 1]);
    expect((await send('reveal', revision, { ...pad, pollId })).body.poll.answerKey).toBe(1);
  },
);

it('launches a certified one-date target with a helper, preserves its pin on substitution and fulfills once',async()=>{
 const {app,runtime,dir}=fixture({publication:{...lesson,certification:{revision:2},beats:[{id:'a',use:'text@1',with:{text:'Plant'}}]}});
 await request(app).post('/agendas').send({title:'Family',meeting_day:'monday',series_id:'s'});
 const item={id:'once-lesson-plants',title:'Plants',action:'Open',target:'app:lesson/plants.r2/alex/bailey',placement:{section:'main',after:'start'}};
 const add=await request(app).post('/agendas/s/commands').send({op_id:'setup',commands:[
 ...people.map(({person})=>({aggregate:'series',type:'addStanding',ref:'user:'+person.id})),
 {aggregate:'s/2026-11-16',type:'addItem',item}]});
 expect(add.status,JSON.stringify(add.body)).toBe(200);
 const row=async()=>(await runtime.agenda.contentAdapter.getList('s',{viewer,participantLaunchVersion:1})).items.find(i=>i.id.startsWith('app:lesson/'));
 expect((await row())?.id).toBe(item.target);
 const ready=await start(app,{ref:(await row()).participantLaunches.open});
 const path='/rooms/'+ready.output.data.roomId;
 expect((await request(app).get(path)).body.roles).toMatchObject({alex:['presenter'],bailey:['helper']});
 const change=await request(app).post(path).send({type:'takeover',revision:0,participantId:'casey',commandId:'swap'});
 expect(change.status,JSON.stringify(change.body)).toBe(200);
 expect((await row()).id).toBe('app:lesson/plants.r2/casey/bailey');
 const finish=()=>request(app).post(path).send({type:'end',revision:1,commandId:'finish'});
 expect((await finish()).status).toBe(200);
 expect((await finish()).status).toBe(200);
 const folder=join(dir,'agendas','.completion');
 const files=(await import('node:fs')).readdirSync(folder);
 expect(files).toHaveLength(1);
 expect(JSON.parse(readFileSync(join(folder,files[0])))).toMatchObject({revision:2,presenter:'casey',session:ready.output.data.roomId,occurrenceId:'s/2026-11-16'});
});
