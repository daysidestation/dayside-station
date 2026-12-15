import {it,expect,describe,beforeEach,afterEach} from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,existsSync,readdirSync,readFileSync} from 'node:fs';
import yaml from 'js-yaml';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgendaRuntime} from './composition.mjs';
import {ListMenuProjector} from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {EmbeddedListCodec as ListConfigCodec} from '../../../../__capabilities/content-catalog/server/list-codec.mjs';
import {ParticipantConsumerRegistry} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { writtenListFile } from './testing/writtenListIds.mjs';
import { OccurrenceId } from './domain/ids.mjs';

it('installs the actual scoped Agenda admin router with shared provider and source', async () => {
 const dir=mkdtempSync(join(tmpdir(),'agenda-composition-'));
 try {
  const warned=[];const logger={info(){},warn:(event)=>warned.push(event),error(){}};
  const runtime=createAgendaRuntime({configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir},peopleDirectory:{resolve:()=>null},listCodec:ListConfigCodec,listProjector:new ListMenuProjector(),consumerRegistry:new ParticipantConsumerRegistry(),gaming:{resolveTarget:async()=>null,resolveItemImage:async()=>null},logger,clock:()=>new Date('2026-11-17T00:00:00Z')});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/api/v1/admin/content/agendas',runtime.adminRouter);
  const response=await request(app).get('/api/v1/admin/content/agendas');
  expect(response.status).toBe(200);expect(response.body).toEqual({series:[]});
  expect(runtime.contentAdapter.source).toBe('agenda');expect(runtime.contextProvider.id).toBe('agenda');expect(runtime.launchRepository).toBeTruthy();
  // No repository injected: launches are kept in memory, and it says so.
  expect(warned).toContain('agenda.launch.runtime_dir_unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('ItemLaunched from the launch marks the date launched in its own file, as composition wires it', async () => {
 const dir=mkdtempSync(join(tmpdir(),'agenda-launched-'));
 try {
  const logger={info(){},warn(){},error(){},debug(){}};
  const runtime=createAgendaRuntime({configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir},peopleDirectory:{resolve:()=>null},listCodec:ListConfigCodec,listProjector:new ListMenuProjector(),consumerRegistry:new ParticipantConsumerRegistry(),gaming:{resolveTarget:async()=>null,resolveItemImage:async()=>null},logger,clock:()=>new Date('2030-01-06T19:00:00Z')});
  const provider=runtime.contextProvider;
  await provider.itemLaunched(provider.codec.encode({householdId:'h',occurrenceId:OccurrenceId.of('series-a','2030-01-06'),itemId:'row-a',action:'play'}));
  const file=join(dir,'agendas','series-a','20300106.yml');
  expect(existsSync(file)).toBe(true);
  expect(yaml.load(readFileSync(file,'utf8')).launchedAt).toBe('2030-01-06T19:00:00.000Z');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('rejects a series timezone outside the installed household policy', async () => {
 const dir=mkdtempSync(join(tmpdir(),'agenda-timezone-'));
 try {
  const logger={info(){},warn(){},error(){}};
  const runtime=createAgendaRuntime({configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getHouseholdTimezone:()=> 'America/Los_Angeles'},peopleDirectory:{resolve:()=>null},listCodec:ListConfigCodec,listProjector:new ListMenuProjector(),consumerRegistry:new ParticipantConsumerRegistry(),gaming:{resolveTarget:async()=>null,resolveItemImage:async()=>null},logger});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.adminRouter);
  const series={schema:'agenda-series/v1',series_id:'s',household_id:'h',revision:0,title:'Together',calendar:{frequency:'weekly',timezone:'UTC',week_starts_on:'monday',default_day:'monday'},status:'active',defaults:{participants:[],list:{sections:[]},activity_settings:{}}};
  expect((await request(app).post('/agendas').send({series})).status).toBe(422);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('warns once, when the runtime is created, that no content sequences are wired', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agenda-composition-'));
  try {
    const warnings = [];
    const logger = {
      info() {},
      error() {},
      warn(event, data) {
        warnings.push({ event, data });
      },
    };
    const parts = {
      configService: { getDefaultHouseholdId: () => 'h', getHouseholdPath: () => dir },
      peopleDirectory: { resolve: () => null },
      listCodec: ListConfigCodec,
      listProjector: new ListMenuProjector(),
      consumerRegistry: new ParticipantConsumerRegistry(),
      gaming: { resolveTarget: async () => null, resolveItemImage: async () => null },
      logger,
    };
    createAgendaRuntime(parts);
    const noSource = warnings.filter((entry) => entry.event === 'agenda.program.no_sequence_source');
    expect(noSource).toHaveLength(1);
    warnings.length = 0;
    createAgendaRuntime({ ...parts, sequenceSource: { sequence: async () => ({ ids: [] }) } });
    expect(warnings.filter((entry) => entry.event === 'agenda.program.no_sequence_source')).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the jobs that keep program series written', () => {
  const span = { from: '2026-01-07', until: null };
  const calendar = { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' };
  const seriesV2 = {
    schema: 'agenda-series/v2',
    household_id: 'h',
    series_id: 'midweek',
    revision: 0,
    title: 'Midweek',
    status: 'active',
    calendar,
  };
  const program = {
    schema: 'agenda-program/v1',
    household_id: 'h',
    series_id: 'midweek',
    revision: 1,
    people: [],
    sections: [{ uid: 'main', rows: ['a'] }],
    rows: { a: { title: 'Song', item: { input: 'src:song/1' }, rule: { kind: 'repeat' }, span } },
    occurrences: {},
  };
  const weekly = {
    schema: 'agenda-series/v1',
    series_id: 'weekly',
    household_id: 'h',
    revision: 0,
    title: 'Weekly',
    calendar: { frequency: 'weekly', timezone: 'UTC', week_starts_on: 'monday', default_day: 'monday' },
    status: 'active',
    defaults: { participants: [], list: { sections: [] }, activity_settings: {} },
  };
  let dir;
  let logs;
  let ticks;
  const seriesDir = (seriesId) => join(dir, 'agendas', 'series', seriesId);
  const scheduler = {
    every(intervalMs, task) {
      ticks.push({ intervalMs, task });
      return () => {};
    },
    after(delayMs, task) {
      const timer = setTimeout(task, delayMs);
      return () => clearTimeout(timer);
    },
  };
  const runtimeWith = (options) => createAgendaRuntime({
    configService: { getDefaultHouseholdId: () => 'h', getHouseholdPath: () => dir },
    peopleDirectory: { resolve: async () => null },
    listCodec: ListConfigCodec,
    listProjector: new ListMenuProjector(),
    consumerRegistry: new ParticipantConsumerRegistry(),
    gaming: { resolveTarget: async () => null, resolveItemImage: async () => null },
    logger: {
      debug: (event, data) => logs.push({ event, data }),
      info: (event, data) => logs.push({ event, data }),
      warn: (event, data) => logs.push({ event, data }),
      error: (event, data) => logs.push({ event, data }),
    },
    clock: () => new Date('2026-01-05T20:00:00Z'),
    sequenceSource: { sequence: async () => ({ ids: [] }) },
    scheduler,
    ...options,
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'agenda-jobs-'));
    logs = [];
    ticks = [];
    mkdirSync(seriesDir('midweek'), { recursive: true });
    writeFileSync(join(seriesDir('midweek'), 'series.yml'), yaml.dump(seriesV2));
    writeFileSync(join(seriesDir('midweek'), 'program.yml'), yaml.dump(program));
    mkdirSync(seriesDir('weekly'), { recursive: true });
    writeFileSync(join(seriesDir('weekly'), 'series.yml'), yaml.dump(weekly));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes nothing and schedules nothing when program_jobs is not on', () => {
    const runtime = runtimeWith({ programJobs: false });
    expect(runtime.program.jobs).toBeNull();
    expect(ticks).toEqual([]);
    expect(existsSync(join(seriesDir('midweek'), 'plans'))).toBe(false);
  });

  it('writes the current and next list at boot and schedules the daily pass', async () => {
    const weeklyBefore = readdirSync(seriesDir('weekly'));
    const runtime = runtimeWith({ programJobs: true });
    await runtime.program.jobs.booted;
    const written = readdirSync(join(seriesDir('midweek'), 'plans')).sort();
    expect(written).toEqual([writtenListFile('2026-01-07'), writtenListFile('2026-01-14')]);
    expect(ticks).toHaveLength(1);
    const ran = logs.filter((entry) => entry.event === 'agenda.program.keep');
    expect(ran.map((entry) => entry.data.seriesId)).toEqual(['midweek']);
    expect(ran[0].data).toMatchObject({ reason: 'boot', durationMs: expect.any(Number) });
    // A series still on weekly plans is left exactly as it was.
    expect(readdirSync(seriesDir('weekly'))).toEqual(weeklyBefore);
  });

  it('retires a finished migration only when this process settled it at boot', async () => {
    const seed = () => {
      writeFileSync(join(dir, 'agendas', 'config.yml'), 'enabled: true\nmigration:\n  series_id: midweek\nprogram_jobs: true\n');
      mkdirSync(join(dir, 'agendas', 'migrations'), { recursive: true });
      writeFileSync(join(dir, 'agendas', 'migrations', 'midweek.json'), JSON.stringify({ phase: 'complete' }));
    };
    seed();
    await runtimeWith({ programJobs: true, ownership: { settledAtBoot: false, assertAgendaWritable() {} } }).program.jobs.booted;
    expect(logs).toContainEqual(expect.objectContaining({ event: 'agenda.housekeeping.step_failed', data: expect.objectContaining({ stepId: '2026-12-14-retire-series-migration', code: 'migration_unsettled' }) }));
    expect(existsSync(join(dir, 'agendas', 'migrations', 'midweek.json'))).toBe(true);
    logs = [];
    await runtimeWith({ programJobs: true, ownership: { settledAtBoot: true, assertAgendaWritable() {} } }).program.jobs.booted;
    expect(existsSync(join(dir, 'agendas', 'migrations'))).toBe(false);
  });

  it('the job closes nothing until the backfill of closed dates is recorded done', async () => {
    // A held history the backfill cannot read: its step fails, so closing must wait on it.
    writeFileSync(join(seriesDir('midweek'), 'history.yml'), 'held: [');
    const runtime = runtimeWith({ programJobs: true });
    await runtime.program.jobs.booted;
    expect(logs).toContainEqual({
      event: 'agenda.occurrence.close_held_back',
      data: { seriesId: 'midweek', reason: 'step_pending', stepId: '2026-12-15-backfill-closed-occurrences' },
    });
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.closed' || entry.event === 'agenda.occurrence.close_failed')).toEqual([]);
  });

  it('logs a failing series and goes on, never throwing into the scheduler', async () => {
    writeFileSync(join(seriesDir('midweek'), 'program.yml'), 'rows: [');
    const runtime = runtimeWith({ programJobs: true });
    await runtime.program.jobs.booted;
    await expect(Promise.resolve(ticks[0].task())).resolves.toBeUndefined();
    const failed = logs.filter((entry) => entry.event === 'agenda.program.job_failed');
    expect(failed[0].data).toMatchObject({ seriesId: 'midweek', reason: 'boot' });
  });

  it('warns about a row whose source answers its content is gone, and only notes an unknown one', async () => {
    let state = 'missing';
    const playability = { canPlay: async () => ({ state, sourceId: 'library' }) };
    const runtime = runtimeWith({ programJobs: true, playability });
    await runtime.program.jobs.booted;
    const warnings = logs.filter((entry) => entry.event === 'agenda.occurrence.cannot_play');
    expect(warnings.map((entry) => entry.data.date)).toEqual(['2026-01-07', '2026-01-14']);
    const expected = { seriesId: 'midweek', rowId: 'a', input: 'src:song/1', sourceId: 'library' };
    expect(warnings[0].data).toMatchObject(expected);
    logs.length = 0;
    state = 'unknown';
    await runtimeWith({ programJobs: true, playability }).program.jobs.booted;
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.cannot_play')).toEqual([]);
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.playability_unknown')).toHaveLength(2);
  });

  it('the planner\'s table marks a row whose source answers its content is gone', async () => {
    const playability = { canPlay: async () => ({ state: 'missing', sourceId: 'library' }) };
    const runtime = runtimeWith({ programJobs: false, playability });
    const table = await runtime.program.service.table({ householdId: 'h', seriesId: 'midweek' });
    const open = table.columns.find((column) => !column.held && column.rows.length);
    expect(open.rows.find((row) => row.rowId === 'a').flags).toContain('cannot_play');
  });

  const viewer = { participant_id: 'host', householdId: 'h' };
  const plans = () => (existsSync(join(seriesDir('midweek'), 'plans')) ? readdirSync(join(seriesDir('midweek'), 'plans')) : []);

  it('a screen that finds its list missing asks the job, which writes it off the request path', async () => {
    const runtime = runtimeWith({ programJobs: true });
    await runtime.program.jobs.booted;
    rmSync(join(seriesDir('midweek'), 'plans', writtenListFile('2026-01-07')));
    const menu = await runtime.contentAdapter.getList('agenda:midweek', { viewer, participantLaunchVersion: 1 });
    expect(menu.notice).toBe("Showing Wed Jan 14's list");
    expect(plans()).not.toContain(writtenListFile('2026-01-07'));
    expect(logs.filter((entry) => entry.event === 'agenda.program.keep_requested')).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(plans()).toContain(writtenListFile('2026-01-07'));
  });

  it('a screen read with program_jobs off writes nothing and says no job can write the list', async () => {
    const runtime = runtimeWith({ programJobs: false });
    const menu = await runtime.contentAdapter.getList('agenda:midweek', { viewer, participantLaunchVersion: 1 });
    expect(menu.notice).toBe('No list is available.');
    expect(plans()).toEqual([]);
    expect(logs.filter((entry) => entry.event === 'agenda.screen.keep_unavailable')).toHaveLength(1);
  });
});
