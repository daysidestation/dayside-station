import { describe, it, expect } from 'vitest';
import { ProgramJobs } from './ProgramJobs.mjs';
import { RunHousekeeping } from './usecases/RunHousekeeping.mjs';
import { OccurrenceLists } from './OccurrenceLists.mjs';

const calendar = { frequency: 'weekly', timezone: 'UTC', meeting_day: 'wednesday', rollover: '03:00' };
// The program shape SeriesProgramView computes from the series file.
const series = { schema: 'agenda-series/v2', status: 'active', calendar };

const list = (items) => ({ list: { sections: [{ id: 'main', items }] } });

/**
 * OccurrenceLists' openLists, counting each check; `fails` makes the read throw.
 * Its rows are read the real way (`contentIdOf`): a list comes out of the codec
 * normalized, with no `input`.
 */
function openListsFake({ order = null, lists = [], fails = false } = {}) {
  const checked = [];
  return {
    checked,
    contentIdOf: (item) => OccurrenceLists.prototype.contentIdOf.call(null, item),
    openLists: async (ids) => {
      checked.push(ids.seriesId);
      order?.push('check');
      if (fails) throw new Error('list unreadable');
      return { lists };
    },
  };
}

const playable = { canPlay: async () => ({ state: 'ok', sourceId: 'src' }) };

function jobsAt(clock, { lists = [], playability = playable, logger = { info() {}, warn() {}, debug() {}, error() {} } } = {}) {
  const store = {
    listSeriesIds: async () => ['one'],
    readSeries: async () => ({ document: series }),
  };
  const openLists = openListsFake({ lists });
  const jobs = new ProgramJobs({ householdId: 'h', store, lists: openLists, playability, clock, logger });
  return { jobs, checked: openLists.checked };
}

describe('ProgramJobs', () => {
  it('checks a series\' open lists once per rollover day', async () => {
    let now = new Date('2026-01-07T12:00:00Z');
    const { jobs, checked } = jobsAt(() => now);
    await jobs.run('boot');
    await jobs.run('daily');
    expect(checked).toEqual(['one']);
    now = new Date('2026-01-08T02:59:00Z');
    await jobs.run('daily');
    expect(checked).toEqual(['one']);
    now = new Date('2026-01-08T03:01:00Z');
    await jobs.run('daily');
    expect(checked).toEqual(['one', 'one']);
  });

  it('warns about a row whose content is gone, notes an unknown one at debug, and skips inactive rows', async () => {
    const logs = [];
    const logger = { info() {}, warn: (event, data) => logs.push({ event, data }), debug: (event, data) => logs.push({ event, data }), error() {} };
    const states = { 'plex:1': 'missing', 'plex:2': 'unknown', 'plex:3': 'ok', 'plex:4': 'missing' };
    const playability = { canPlay: async (input) => ({ state: states[input], sourceId: 'plex' }) };
    // Normalized rows, as the codec gives them: what a row plays is its action's content id, never an `input`.
    const lists = [{ date: '2026-01-07', document: list([
      { uid: 'r1', play: { contentId: 'plex:1' } },
      { uid: 'r2', queue: { contentId: 'plex:2' } },
      { uid: 'r3', play: { contentId: 'plex:3' } },
      { uid: 'r4', play: { contentId: 'plex:4' }, active: false },
      { uid: 'r5', android: { package: 'com.example.gone', activity: '' } },
    ]) }];
    states['android:com.example.gone'] = 'missing';
    const { jobs } = jobsAt(() => new Date('2026-01-07T12:00:00Z'), { lists, playability, logger });
    await jobs.run('boot');
    expect(logs).toEqual([
      { event: 'agenda.occurrence.cannot_play', data: { seriesId: 'one', date: '2026-01-07', rowId: 'r1', input: 'plex:1', sourceId: 'plex' } },
      { event: 'agenda.occurrence.playability_unknown', data: { seriesId: 'one', date: '2026-01-07', rowId: 'r2', input: 'plex:2', sourceId: 'plex' } },
      { event: 'agenda.occurrence.cannot_play', data: { seriesId: 'one', date: '2026-01-07', rowId: 'r5', input: 'android:com.example.gone', sourceId: 'plex' } },
    ]);
  });

  it('passes over a series that is not active', async () => {
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: { ...series, status: 'archived' } }) };
    const openLists = openListsFake();
    const closed = [];
    const closing = { execute: async (ids) => { closed.push(ids.seriesId); return { closed: [], deferred: [], waiting: [], nextClosesAt: null }; } };
    const jobs = new ProgramJobs({ householdId: 'h', store, lists: openLists, playability: playable, closing, clock: () => new Date('2026-01-07T12:00:00Z'), logger: { info() {}, error() {} } });
    await jobs.run('boot');
    expect(openLists.checked).toEqual([]);
    expect(closed).toEqual([]);
  });
});

describe('ProgramJobs housekeeping', () => {
  it('runs housekeeping once before the first series pass, then on each tick', async () => {
    const order = [];
    const store = { listSeriesIds: async () => { order.push('series'); return []; }, readSeries: async () => null };
    const housekeeping = { execute: async ({ householdId, reason }) => { order.push(`housekeeping:${householdId}:${reason}`); return null; } };
    let tick;
    const scheduler = { every: (_ms, fn) => { tick = fn; return () => {}; } };
    const jobs = new ProgramJobs({ householdId: 'h', store, logger: { info() {}, error() {} }, housekeeping });
    await jobs.start({ scheduler }).booted;
    expect(order).toEqual(['housekeeping:h:boot', 'series']);
    await (tick(), jobs.running);
    expect(order).toEqual(['housekeeping:h:boot', 'series', 'housekeeping:h:daily', 'series']);
  });

  it('a throwing housekeeping never stops the series pass', async () => {
    const passed = [];
    const store = { listSeriesIds: async () => { passed.push('series'); return []; }, readSeries: async () => null };
    const housekeeping = { execute: async () => { throw new Error('boom'); } };
    const jobs = new ProgramJobs({ householdId: 'h', store, logger: { info() {}, error() {} }, housekeeping });
    await jobs.run('boot');
    expect(passed).toEqual(['series']);
  });
});

describe('ProgramJobs closing', () => {
  function closingJobs({ now, results = [], checkFails = false, closeFails = false, housekeeping = null, closingNeedsStep = null } = {}) {
    const order = [];
    const logs = [];
    const scheduled = [];
    const clock = { now };
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }) };
    const lists = openListsFake({ order, fails: checkFails });
    const closing = {
      execute: async (ids) => {
        order.push(`close:${ids.householdId}:${ids.seriesId}`);
        if (closeFails) throw Object.assign(new Error('unreadable'), { code: 'invalid_document', field: 'one/20260107.yml' });
        return results.shift() ?? { closed: [], deferred: [], waiting: [], nextClosesAt: null };
      },
    };
    const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
    const scheduler = {
      after: (ms, task) => { const entry = { ms, task, cancelled: false }; scheduled.push(entry); return () => { entry.cancelled = true; }; },
      every: () => () => {},
    };
    const jobs = new ProgramJobs({ householdId: 'h', store, lists, playability: playable, logger, closing, clock: () => clock.now, housekeeping, closingNeedsStep });
    return { jobs, order, logs, scheduled, scheduler, clock };
  }

  it('closes due dates after the playability check, on every pass, even when the check is already done for the day', async () => {
    const { jobs, order } = closingJobs({ now: new Date('2026-01-07T12:00:00Z') });
    await jobs.run('boot');
    await jobs.run('daily');
    expect(order).toEqual(['check', 'close:h:one', 'close:h:one']);
  });

  it('a failed check still closes; a failed close is logged with its cause', async () => {
    const { jobs, order, logs } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), checkFails: true, closeFails: true });
    await jobs.run('boot');
    expect(order).toEqual(['check', 'close:h:one']);
    expect(logs.find((line) => line.event === 'agenda.program.job_failed').data).toMatchObject({ seriesId: 'one', reason: 'boot', message: 'list unreadable' });
    expect(logs.find((line) => line.event === 'agenda.occurrence.close_failed').data).toMatchObject({ seriesId: 'one', code: 'invalid_document', field: 'one/20260107.yml' });
  });

  it('wakes at the next closing time, and keeps only the earliest wake', async () => {
    const next = new Date('2026-01-08T03:00:00Z');
    const later = new Date('2026-01-15T03:00:00Z');
    const { jobs, scheduled, scheduler, order, clock } = closingJobs({
      now: new Date('2026-01-07T12:00:00Z'),
      results: [{ closed: [], deferred: [], waiting: [], nextClosesAt: next }, { closed: [], deferred: [], waiting: [], nextClosesAt: later }],
    });
    await jobs.start({ scheduler }).booted;
    const wakes = () => scheduled.filter((entry) => !entry.cancelled);
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0].ms).toBe(next.getTime() - clock.now.getTime() + 1000);
    await jobs.run('daily');
    // A later closing time does not replace the earlier wake.
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0].ms).toBe(next.getTime() - clock.now.getTime() + 1000);
    clock.now = new Date(next.getTime() + 1000);
    const before = order.length;
    wakes()[0].task();
    await jobs.running;
    // The wake runs a whole pass: past rollover, so the lists are checked again, then the close.
    expect(order.slice(before)).toEqual(['check', 'close:h:one']);
  });

  it('logs a pass that closed or deferred something', async () => {
    const { jobs, logs } = closingJobs({
      now: new Date('2026-01-08T03:30:00Z'),
      results: [{ closed: [{ occurrenceId: 'one/2026-01-07', outcome: 'lapsed', heldLate: false }], deferred: [], waiting: [], nextClosesAt: null }],
    });
    await jobs.run('boot');
    expect(logs.find((line) => line.event === 'agenda.occurrence.close_pass').data).toMatchObject({ seriesId: 'one', reason: 'boot', closed: 1, deferred: [], waiting: [] });
  });

  it('a failed backfill holds closing back until a later pass backfills; nothing is closed from an empty past', async () => {
    const STEP = 'backfill-step';
    const done = new Set();
    let attempts = 0;
    const port = {
      runPending: async () => {
        attempts += 1;
        if (attempts < 3) return { ran: [{ stepId: STEP, outcome: 'failed', code: 'invalid_document' }], expired: [] };
        done.add(STEP);
        return { ran: [{ stepId: STEP, outcome: 'done', written: ['one/20260107.yml'] }], expired: [] };
      },
      completed: async ({ householdId, stepId }) => householdId === 'h' && done.has(stepId),
    };
    const silent = { info() {}, warn() {}, error() {} };
    const { jobs, order, logs } = closingJobs({
      now: new Date('2026-01-07T12:00:00Z'), housekeeping: new RunHousekeeping({ housekeeping: port, logger: silent }), closingNeedsStep: STEP,
    });
    await jobs.run('boot');
    await jobs.run('daily');
    expect(order).toEqual(['check']);
    expect(logs.filter((line) => line.event === 'agenda.occurrence.close_held_back')).toEqual([
      { event: 'agenda.occurrence.close_held_back', data: { seriesId: 'one', reason: 'step_pending', stepId: STEP } },
    ]);
    // The third pass reruns the step, which now succeeds; closing follows it.
    await jobs.run('daily');
    expect(order).toEqual(['check', 'close:h:one']);
  });

  it('closing waits for every step it needs: the backfill and the reconcile', async () => {
    const done = new Set(['backfill-step']);
    const housekeeping = { runPending: async () => ({ ran: [], expired: [] }), completed: async ({ stepId }) => done.has(stepId) };
    const { jobs, order, logs } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), housekeeping, closingNeedsStep: ['backfill-step', 'reconcile-again'] });
    await jobs.run('boot');
    expect(order).toEqual(['check']);
    expect(logs.find((line) => line.event === 'agenda.occurrence.close_held_back').data).toMatchObject({ stepId: 'reconcile-again' });
    done.add('reconcile-again');
    await jobs.run('closing');
    expect(order.at(-1)).toBe('close:h:one');
  });

  it('closing waits when it needs a step and no housekeeping can say the step is done', async () => {
    const { jobs, order } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), closingNeedsStep: 'backfill-step' });
    await jobs.run('boot');
    expect(order).toEqual(['check']);
  });
});


describe('ProgramJobs resumes interrupted commands', () => {
  function resumingJobs({ resumeFails = false } = {}) {
    const order = [];
    const logs = [];
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }) };
    const lists = openListsFake({ order });
    const closing = { execute: async () => { order.push('close'); return { closed: [], deferred: [], waiting: [], nextClosesAt: null }; } };
    const resumeCommands = async (ids) => {
      order.push(`resume:${ids.householdId}:${ids.seriesId}`);
      if (resumeFails) throw Object.assign(new Error('journal unreadable'), { code: 'invalid_document', field: 'one/journal/2026-01.ndjson' });
      return ['op-1'];
    };
    const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
    const jobs = new ProgramJobs({ householdId: 'h', store, lists, playability: playable, logger, closing, clock: () => new Date('2026-01-07T12:00:00Z'), resumeCommands });
    return { jobs, order, logs };
  }

  it('finishes a series\' interrupted ops at boot, once, before its first close', async () => {
    const { jobs, order, logs } = resumingJobs();
    await jobs.run('boot');
    await jobs.run('daily');
    expect(order).toEqual(['check', 'resume:h:one', 'close', 'close']);
    expect(logs.find((line) => line.event === 'agenda.command.resumed').data).toEqual({ seriesId: 'one', ops: ['op-1'] });
  });

  it('a failed resume is logged with its cause and boot goes on', async () => {
    const { jobs, order, logs } = resumingJobs({ resumeFails: true });
    await jobs.run('boot');
    expect(order).toEqual(['check', 'resume:h:one', 'close']);
    expect(logs.find((line) => line.event === 'agenda.command.resume_failed').data).toMatchObject({ seriesId: 'one', code: 'invalid_document', field: 'one/journal/2026-01.ndjson' });
  });
});
