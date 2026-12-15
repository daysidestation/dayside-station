import { describe, it, expect } from 'vitest';
import { ProgramJobs } from './ProgramJobs.mjs';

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
