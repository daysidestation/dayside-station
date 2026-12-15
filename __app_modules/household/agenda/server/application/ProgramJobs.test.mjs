import { describe, it, expect } from 'vitest';
import { ProgramJobs } from './ProgramJobs.mjs';
import { RunHousekeeping } from './usecases/RunHousekeeping.mjs';

const calendar = { frequency: 'weekly', timezone: 'UTC', meeting_day: 'wednesday', rollover: '03:00' };
const series = { schema: 'agenda-series/v2', status: 'active', calendar };

function jobsAt(clock) {
  const kept = [];
  const store = {
    listSeriesIds: async () => ['one'],
    readSeries: async () => ({ document: series }),
    listOccurrences: async () => [],
  };
  const service = {
    keepCurrent: async (ids) => {
      kept.push(ids.seriesId);
      return { current: { date: '2026-01-07' }, held: [], written: [] };
    },
  };
  const logger = { info() {}, warn() {}, error() {} };
  const jobs = new ProgramJobs({ householdId: 'h', store, service, clock, logger });
  return { jobs, kept };
}

describe('ProgramJobs', () => {
  it('keeps a series once per rollover day', async () => {
    let now = new Date('2026-01-07T12:00:00Z');
    const { jobs, kept } = jobsAt(() => now);
    await jobs.run('boot');
    await jobs.run('daily');
    expect(kept).toEqual(['one']);
    now = new Date('2026-01-08T02:59:00Z');
    await jobs.run('daily');
    expect(kept).toEqual(['one']);
    now = new Date('2026-01-08T03:01:00Z');
    await jobs.run('daily');
    expect(kept).toEqual(['one', 'one']);
  });
});

describe('ProgramJobs housekeeping', () => {
  it('runs housekeeping once before the first keep pass, then on each tick', async () => {
    const order = [];
    const store = { listSeriesIds: async () => { order.push('keep'); return []; }, readSeries: async () => null, listOccurrences: async () => [] };
    const service = { keepCurrent: async () => ({ current: { date: '2026-01-07' }, held: [], written: [] }) };
    const housekeeping = { execute: async ({ householdId, reason }) => { order.push(`housekeeping:${householdId}:${reason}`); return null; } };
    let tick;
    const scheduler = { every: (_ms, fn) => { tick = fn; return () => {}; } };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger: { info() {}, error() {} }, housekeeping });
    await jobs.start({ scheduler }).booted;
    expect(order).toEqual(['housekeeping:h:boot', 'keep']);
    await (tick(), jobs.running);
    expect(order).toEqual(['housekeeping:h:boot', 'keep', 'housekeeping:h:daily', 'keep']);
  });

  it('a throwing housekeeping never stops the keep pass', async () => {
    const kept = [];
    const store = { listSeriesIds: async () => { kept.push('keep'); return []; } };
    const service = { keepCurrent: async () => ({}) };
    const housekeeping = { execute: async () => { throw new Error('boom'); } };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger: { info() {}, error() {} }, housekeeping });
    await jobs.run('boot');
    expect(kept).toEqual(['keep']);
  });
});

describe('ProgramJobs.request', () => {
  function requested() {
    const kept = [];
    const logs = [];
    const scheduled = [];
    let release = () => {};
    const service = {
      keepCurrent: async (ids) => {
        kept.push(ids.seriesId);
        await new Promise((resolve) => { release = resolve; });
        return { current: { date: '2026-01-07' }, held: [], written: [] };
      },
    };
    const store = { listSeriesIds: async () => [], readSeries: async () => ({ document: series }), listOccurrences: async () => [] };
    const logger = { info: (event, data) => logs.push({ event, data }), warn() {}, error: (event, data) => logs.push({ event, data }) };
    const scheduler = { after: (ms, task) => { scheduled.push({ ms, task }); return () => {}; }, every: () => () => {} };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger });
    jobs.start({ scheduler });
    return { jobs, kept, logs, scheduled, release: () => release() };
  }

  it('schedules one keep pass off the request path, however often it is asked', async () => {
    const { jobs, kept, logs, scheduled, release } = requested();
    await jobs.running;
    const ids = { householdId: 'h', seriesId: 'one' };
    jobs.request(ids);
    jobs.request(ids);
    expect(kept).toEqual([]);
    expect(scheduled.map((entry) => entry.ms)).toEqual([0]);
    const pass = scheduled[0].task();
    // Asked again while the pass runs: the pass in flight writes the list.
    jobs.request(ids);
    expect(scheduled).toHaveLength(1);
    release();
    await pass;
    expect(kept).toEqual(['one']);
    expect(logs.filter((entry) => entry.event === 'agenda.program.keep_requested')).toEqual([
      { event: 'agenda.program.keep_requested', data: { seriesId: 'one' } },
    ]);
    // Once it is done, a request inside KEEP_REQUEST_INTERVAL_MS waits (see the rate-limit test below).
    jobs.request(ids);
    expect(scheduled).toHaveLength(1);
  });

  it('keeps each series on its own', async () => {
    const { jobs, scheduled } = requested();
    await jobs.running;
    jobs.request({ householdId: 'h', seriesId: 'one' });
    jobs.request({ householdId: 'h', seriesId: 'two' });
    expect(scheduled).toHaveLength(2);
  });

  it('logs a failed requested pass and never throws into the scheduler', async () => {
    const logs = [];
    const service = { keepCurrent: async () => { throw Object.assign(new Error('disk full'), { code: 'EIO' }); } };
    const store = { listSeriesIds: async () => [] };
    const scheduled = [];
    const scheduler = { after: (_ms, task) => { scheduled.push(task); return () => {}; }, every: () => () => {} };
    const logger = { info() {}, warn() {}, error: (event, data) => logs.push({ event, data }) };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger });
    jobs.start({ scheduler });
    jobs.request({ householdId: 'h', seriesId: 'one' });
    await expect(scheduled[0]()).resolves.toBeUndefined();
    expect(logs.find((entry) => entry.event === 'agenda.program.job_failed').data)
      .toMatchObject({ seriesId: 'one', reason: 'requested', code: 'EIO' });
  });
});

describe('ProgramJobs timing', () => {
  it('a keep pass logs its duration and counts', async () => {
    let ms = Date.parse('2026-01-07T12:00:00Z');
    // Each reading of the clock is 5 ms after the last.
    const clock = () => new Date((ms += 5));
    const logs = [];
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }), listOccurrences: async () => [] };
    const service = {
      keepCurrent: async () => {
        clock();
        return { current: { date: '2026-01-07' }, held: ['2025-12-31'], written: ['2026-01-07', '2026-01-14'] };
      },
    };
    const logger = { info: (event, data) => logs.push({ event, data }), warn() {}, error() {} };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, clock, logger });
    await jobs.run('boot');
    const kept = logs.filter((entry) => entry.event === 'agenda.program.keep');
    expect(kept).toHaveLength(1);
    expect(kept[0].data).toMatchObject({
      seriesId: 'one', reason: 'boot', current: '2026-01-07', held: ['2025-12-31'], written: ['2026-01-07', '2026-01-14'],
    });
    expect(kept[0].data.durationMs).toBeGreaterThan(0);
  });

  it('a requested pass logs its duration too', async () => {
    let ms = Date.parse('2026-01-07T12:00:00Z');
    const clock = () => new Date((ms += 5));
    const logs = [];
    const scheduled = [];
    const scheduler = { after: (_ms, task) => { scheduled.push(task); return () => {}; }, every: () => () => {} };
    const service = { keepCurrent: async () => ({ current: { date: '2026-01-07' }, held: [], written: ['2026-01-07'] }) };
    const logger = { info: (event, data) => logs.push({ event, data }), warn() {}, error() {} };
    const jobs = new ProgramJobs({ householdId: 'h', store: { listSeriesIds: async () => [] }, service, clock, logger, scheduler });
    jobs.request({ householdId: 'h', seriesId: 'one' });
    await scheduled[0]();
    const kept = logs.find((entry) => entry.event === 'agenda.program.keep');
    expect(kept.data).toMatchObject({ seriesId: 'one', reason: 'requested', written: ['2026-01-07'] });
    expect(kept.data.durationMs).toBeGreaterThan(0);
  });
});

describe('ProgramJobs.request when scheduling fails or repeats', () => {
  function jobsWith({ after, clock = () => new Date('2026-01-07T12:00:00Z') }) {
    const logs = [];
    const kept = [];
    const service = { keepCurrent: async (ids) => { kept.push(ids.seriesId); return { current: { date: '2026-01-07' }, held: [], written: [] }; } };
    const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
    const scheduler = { after, every: () => () => {} };
    const jobs = new ProgramJobs({ householdId: 'h', store: { listSeriesIds: async () => [] }, service, clock, logger, scheduler });
    return { jobs, logs, kept };
  }
  const ids = { householdId: 'h', seriesId: 'one' };

  it('a request the scheduler refuses does not leave the series stuck', () => {
    const scheduled = [];
    let refuse = true;
    const after = (_ms, task) => {
      if (refuse) { refuse = false; throw new Error('scheduler stopped'); }
      scheduled.push(task);
      return () => {};
    };
    const { jobs } = jobsWith({ after });
    expect(() => jobs.request(ids)).toThrow('scheduler stopped');
    jobs.request(ids);
    expect(scheduled).toHaveLength(1);
  });

  it('asks again at most once a minute per series, and says so once', async () => {
    let now = Date.parse('2026-01-07T12:00:00Z');
    const scheduled = [];
    const after = (_ms, task) => { scheduled.push(task); return () => {}; };
    const { jobs, logs, kept } = jobsWith({ after, clock: () => new Date(now) });
    jobs.request(ids);
    await scheduled.shift()();
    // The pass wrote nothing a screen can show; screens keep asking.
    now += 10_000;
    jobs.request(ids);
    jobs.request(ids);
    jobs.request({ householdId: 'h', seriesId: 'two' });
    expect(scheduled).toHaveLength(1);
    await scheduled.shift()();
    expect(kept).toEqual(['one', 'two']);
    expect(logs.filter((entry) => entry.event === 'agenda.program.keep_request_throttled')).toEqual([
      { event: 'agenda.program.keep_request_throttled', data: { seriesId: 'one', retryInMs: 50_000 } },
    ]);
    now += 60_000;
    jobs.request(ids);
    expect(scheduled).toHaveLength(1);
    expect(logs.filter((entry) => entry.event === 'agenda.program.keep_requested')).toHaveLength(3);
  });
});

describe('ProgramJobs closing', () => {
  function closingJobs({ now, results = [], keepFails = false, closeFails = false, housekeeping = null, closingNeedsStep = null, heldReads = () => 'legacy' } = {}) {
    const order = [];
    const logs = [];
    const scheduled = [];
    const clock = { now };
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }), listOccurrences: async () => [] };
    const service = {
      keepCurrent: async () => {
        order.push('keep');
        if (keepFails) throw new Error('keep broke');
        return { current: { date: '2026-01-07' }, held: [], written: [] };
      },
      rewriteFails: 0,
      async rewriteLists(ids) {
        order.push(`rewrite:${ids.seriesId}`);
        if (this.rewriteFails > 0) { this.rewriteFails -= 1; throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }
      },
    };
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
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger, closing, clock: () => clock.now, housekeeping, closingNeedsStep, heldReads });
    return { jobs, order, logs, scheduled, scheduler, clock, service };
  }

  it('closes due dates after the keep pass, on every pass, even when the keep is already done for the day', async () => {
    const { jobs, order } = closingJobs({ now: new Date('2026-01-07T12:00:00Z') });
    await jobs.run('boot');
    await jobs.run('daily');
    expect(order).toEqual(['keep', 'close:h:one', 'close:h:one']);
  });

  it('a failed keep pass still closes; a failed close is logged with its cause', async () => {
    const { jobs, order, logs } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), keepFails: true, closeFails: true });
    await jobs.run('boot');
    expect(order).toEqual(['keep', 'close:h:one']);
    expect(logs.find((line) => line.event === 'agenda.occurrence.close_failed').data).toMatchObject({ seriesId: 'one', code: 'invalid_document', field: 'one/20260107.yml' });
  });

  it('wakes at the next closing time, and keeps only the earliest wake', async () => {
    const next = new Date('2026-01-08T03:00:00Z');
    const later = new Date('2026-01-15T03:00:00Z');
    const { jobs, scheduled, scheduler, order, logs, clock } = closingJobs({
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
    wakes()[0].task();
    await jobs.running;
    expect(order.at(-1)).toBe('close:h:one');
    expect(logs.some((line) => line.event === 'agenda.program.keep' && line.data.reason === 'closing')).toBe(true);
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
    expect(order).toEqual(['keep']);
    expect(logs.filter((line) => line.event === 'agenda.occurrence.close_held_back')).toEqual([
      { event: 'agenda.occurrence.close_held_back', data: { seriesId: 'one', reason: 'step_pending', stepId: STEP } },
    ]);
    // The third pass reruns the step, which now succeeds; closing follows it.
    await jobs.run('daily');
    expect(order).toEqual(['keep', 'close:h:one']);
  });

  it('closing waits for every step it needs: the backfill and the reconcile run again before the held read switch', async () => {
    const done = new Set(['backfill-step']);
    const housekeeping = { runPending: async () => ({ ran: [], expired: [] }), completed: async ({ stepId }) => done.has(stepId) };
    const { jobs, order, logs } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), housekeeping, closingNeedsStep: ['backfill-step', 'reconcile-again'] });
    await jobs.run('boot');
    expect(order).toEqual(['keep']);
    expect(logs.find((line) => line.event === 'agenda.occurrence.close_held_back').data).toMatchObject({ stepId: 'reconcile-again' });
    done.add('reconcile-again');
    await jobs.run('closing');
    expect(order.at(-1)).toBe('close:h:one');
  });

  it('under closed held reads a pass that closed a date writes the open lists again; under legacy, or with nothing closed, it does not', async () => {
    const closedOne = () => ({ closed: [{ occurrenceId: 'one/2026-01-04', outcome: 'lapsed', heldLate: false }], deferred: [], waiting: [], nextClosesAt: null });
    let reads = 'closed';
    const { jobs, order, logs } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), results: [closedOne(), { closed: [], deferred: [], waiting: [], nextClosesAt: null }, closedOne()], heldReads: () => reads });
    await jobs.run('boot');
    expect(order).toEqual(['keep', 'close:h:one', 'rewrite:one']);
    expect(logs.find((line) => line.event === 'agenda.held.lists_rewritten').data).toEqual({ seriesId: 'one' });
    await jobs.run('closing');
    expect(order.at(-1)).toBe('close:h:one');
    reads = 'legacy';
    await jobs.run('closing');
    expect(order.at(-1)).toBe('close:h:one');
  });

  it('a list rewrite after a close that fails is retried on the next pass until it succeeds, logged as its own event', async () => {
    const closedOne = { closed: [{ occurrenceId: 'one/2026-01-04', outcome: 'held', heldLate: false }], deferred: [], waiting: [], nextClosesAt: null };
    const { jobs, order, logs, service } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), results: [closedOne], heldReads: () => 'closed' });
    service.rewriteFails = 1;
    await jobs.run('boot');
    expect(order).toEqual(['keep', 'close:h:one', 'rewrite:one']);
    expect(logs.find((line) => line.event === 'agenda.held.lists_rewrite_failed').data).toMatchObject({ seriesId: 'one', code: 'ENOSPC' });
    expect(logs.some((line) => line.event === 'agenda.occurrence.close_failed')).toBe(false);
    // The next pass closes nothing, and still writes the lists again; then it is done.
    await jobs.run('closing');
    expect(order.slice(3)).toEqual(['close:h:one', 'rewrite:one']);
    expect(logs.filter((line) => line.event === 'agenda.held.lists_rewritten')).toHaveLength(1);
    await jobs.run('closing');
    expect(order.slice(5)).toEqual(['close:h:one']);
  });

  it('closing waits when it needs a step and no housekeeping can say the step is done', async () => {
    const { jobs, order } = closingJobs({ now: new Date('2026-01-07T12:00:00Z'), closingNeedsStep: 'backfill-step' });
    await jobs.run('boot');
    expect(order).toEqual(['keep']);
  });
});


describe('ProgramJobs resumes interrupted commands', () => {
  function resumingJobs({ resumeFails = false, materializer = () => 'series' } = {}) {
    const order = [];
    const logs = [];
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }), listOccurrences: async () => [] };
    const service = { keepCurrent: async () => { order.push('keep'); return { current: { date: '2026-01-07' }, held: [], written: [] }; } };
    const closing = { execute: async () => { order.push('close'); return { closed: [], deferred: [], waiting: [], nextClosesAt: null }; } };
    const resumeCommands = async (ids) => {
      order.push(`resume:${ids.householdId}:${ids.seriesId}`);
      if (resumeFails) throw Object.assign(new Error('journal unreadable'), { code: 'invalid_document', field: 'one/journal/2026-01.ndjson' });
      return ['op-1'];
    };
    const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger, closing, clock: () => new Date('2026-01-07T12:00:00Z'), resumeCommands, materializer });
    return { jobs, order, logs };
  }

  it('finishes a series\' interrupted ops at boot, once, before its first close', async () => {
    const { jobs, order, logs } = resumingJobs();
    await jobs.run('boot');
    await jobs.run('daily');
    expect(order).toEqual(['keep', 'resume:h:one', 'close', 'close']);
    expect(logs.find((line) => line.event === 'agenda.command.resumed').data).toEqual({ seriesId: 'one', ops: ['op-1'] });
  });

  it('a failed resume is logged with its cause and boot goes on', async () => {
    const { jobs, order, logs } = resumingJobs({ resumeFails: true });
    await jobs.run('boot');
    expect(order).toEqual(['keep', 'resume:h:one', 'close']);
    expect(logs.find((line) => line.event === 'agenda.command.resume_failed').data).toMatchObject({ seriesId: 'one', code: 'invalid_document', field: 'one/journal/2026-01.ndjson' });
  });

  it('while the flag is legacy no pending op is applied to the series files; it is once the flag is series', async () => {
    let flag = 'legacy';
    const { jobs, order } = resumingJobs({ materializer: () => flag });
    await jobs.run('boot');
    expect(order).toEqual(['keep', 'close']);
    flag = 'series';
    await jobs.run('daily');
    expect(order).toEqual(['keep', 'close', 'resume:h:one', 'close']);
  });
});

describe('ProgramJobs keeps the series files in step with the program', () => {
  function syncingJobs({ fails = false } = {}) {
    const order = [];
    const logs = [];
    const store = { listSeriesIds: async () => ['one'], readSeries: async () => ({ document: series }), listOccurrences: async () => [] };
    const service = { keepCurrent: async () => { order.push('keep'); return { current: { date: '2026-01-07' }, held: [], written: [] }; } };
    const syncSeries = async (ids) => {
      order.push(`sync:${ids.seriesId}`);
      if (fails) throw Object.assign(new Error('series file unreadable'), { code: 'invalid_document', field: 'one.yml' });
      return null;
    };
    const logger = { info: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
    const jobs = new ProgramJobs({ householdId: 'h', store, service, logger, clock: () => new Date('2026-01-07T12:00:00Z'), syncSeries });
    return { jobs, order, logs };
  }

  it('every pass syncs before the lists are kept', async () => {
    const { jobs, order } = syncingJobs();
    await jobs.run('boot');
    await jobs.run('hourly');
    expect(order).toEqual(['sync:one', 'keep', 'sync:one']);
  });

  it('a failed sync is logged and the pass goes on', async () => {
    const { jobs, order, logs } = syncingJobs({ fails: true });
    await jobs.run('boot');
    expect(order).toEqual(['sync:one', 'keep']);
    expect(logs.find((line) => line.event === 'agenda.series.sync_failed').data).toMatchObject({ seriesId: 'one', code: 'invalid_document', field: 'one.yml' });
  });
});
