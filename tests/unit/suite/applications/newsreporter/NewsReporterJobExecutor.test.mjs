import { describe, it, expect } from 'vitest';
import { NewsReporterJobExecutor } from "../../../../../__app_modules/media/newsreporter/server/application/NewsReporterJobExecutor.mjs";
import { NewsReporterService } from "../../../../../__app_modules/media/newsreporter/server/application/NewsReporterService.mjs";
import { SchedulerOrchestrator } from '#apps/scheduling/SchedulerOrchestrator.mjs';

const nullLogger = { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} };

describe('NewsReporterJobExecutor', () => {
  it('canHandle is true for a known reporter id and false otherwise', () => {
    const executor = new NewsReporterJobExecutor({
      newsReporterService: { run: async () => ({ status: 'ok' }) },
      reporterIdProvider: () => new Set(['world-cup-reporter']),
      logger: nullLogger,
    });
    expect(executor.canHandle('world-cup-reporter')).toBe(true);
    expect(executor.canHandle('nope')).toBe(false);
  });

  it('re-reads the provider on each canHandle call', () => {
    let ids = new Set(['a']);
    const executor = new NewsReporterJobExecutor({
      newsReporterService: { run: async () => ({}) },
      reporterIdProvider: () => ids,
      logger: nullLogger,
    });
    expect(executor.canHandle('b')).toBe(false);
    ids = new Set(['a', 'b']);
    expect(executor.canHandle('b')).toBe(true);
  });

  it('execute delegates to service.run and returns its result', async () => {
    const calls = [];
    const executor = new NewsReporterJobExecutor({
      newsReporterService: {
        run: async (id) => {
          calls.push(id);
          return { status: 'ok', sourceCounts: { matches: 3 } };
        },
      },
      reporterIdProvider: () => new Set(['world-cup-reporter']),
      logger: nullLogger,
    });
    const result = await executor.execute('world-cup-reporter', {}, { executionId: 'x1' });
    expect(calls).toEqual(['world-cup-reporter']);
    expect(result).toMatchObject({ status: 'ok', sourceCounts: { matches: 3 } });
  });

  it('execute rethrows when service.run throws', async () => {
    const executor = new NewsReporterJobExecutor({
      newsReporterService: { run: async () => { throw new Error('boom'); } },
      reporterIdProvider: () => new Set(['r']),
      logger: nullLogger,
    });
    await expect(executor.execute('r', {}, {})).rejects.toThrow('boom');
  });

  it('AUD01: a resolved error result is thrown, with the run error as the message', async () => {
    const executor = new NewsReporterJobExecutor({
      newsReporterService: { run: async () => ({ status: 'error', sourceCounts: {}, error: 'wire down' }) },
      reporterIdProvider: () => new Set(['r']),
      logger: nullLogger,
    });
    await expect(executor.execute('r', {}, {})).rejects.toThrow('wire down');
  });

  it('AUD01: an error result with no message still throws and names the reporter', async () => {
    const executor = new NewsReporterJobExecutor({
      newsReporterService: { run: async () => ({ status: 'error', sinkResults: [{ status: 'error' }] }) },
      reporterIdProvider: () => new Set(['r']),
      logger: nullLogger,
    });
    await expect(executor.execute('r', {}, {})).rejects.toThrow(/r.*every sink failed/);
  });

  it('AUD01: empty and composed results resolve', async () => {
    for (const status of ['empty', 'composed']) {
      const executor = new NewsReporterJobExecutor({
        newsReporterService: { run: async () => ({ status }) },
        reporterIdProvider: () => new Set(['r']),
        logger: nullLogger,
      });
      await expect(executor.execute('r', {}, {})).resolves.toMatchObject({ status });
    }
  });
});

/**
 * AUD01 end to end: the real service and the real executor under the real
 * scheduler dispatch, with fake sources, sinks and history.
 */
describe('AUD01: scheduler outcome of a reporter run', () => {
  const TIMESTAMP = '2026-06-21T12:00:00.000Z';
  const job = { id: 'sample-reporter', name: 'newsreporter:sample-reporter', enabled: true, timeout: 120000, options: {} };

  function wire({ gather, sinks, sections = [{ type: 'note', text: 'hello' }] }) {
    const recorded = [];
    const service = new NewsReporterService({
      configProjection: {
        reporter: () => ({ enabled: true, sources: [{ type: 'fake', id: 'wire' }], sinks: sinks.map((_, i) => ({ type: `sink${i}` })) }),
        timezone: () => 'UTC',
      },
      sourceRegistry: { create: () => ({ gather }) },
      consolidator: { consolidate: async () => ({ sections }) },
      sinkRegistry: { create: (type) => ({ emit: sinks[Number(type.slice(4))] }) },
      history: { record: async (_id, run) => { recorded.push(run); } },
      logger: nullLogger,
      clock: { now: () => new Date(TIMESTAMP) },
    });
    const executor = new NewsReporterJobExecutor({
      newsReporterService: service,
      reporterIdProvider: () => new Set([job.id]),
      logger: nullLogger,
    });
    const orchestrator = new SchedulerOrchestrator({
      scheduler: { withDeadline: (work) => work },
      schedulerService: {},
      timestampCodec: { format: value => value instanceof Date ? value.toISOString() : String(value) },
      newExecutionId: () => 'fixed-execution-id',
      jobStore: { loadJobs: async () => [] },
      stateStore: { loadStates: async () => new Map() },
      newsReporterExecutor: executor,
    });
    return { service, orchestrator, recorded };
  }

  const okSink = async () => ({ status: 'ok' });
  const badSink = async () => ({ status: 'error' });
  const throwingSink = async () => { throw new Error('paper jam'); };
  const items = async () => ({ items: [{ headline: 'a' }] });

  it('a gather rejection is a failed execution', async () => {
    const { orchestrator, recorded } = wire({ gather: async () => { throw new Error('wire down'); }, sinks: [okSink] });
    const execution = await orchestrator.executeJob(job, 'e1', false, TIMESTAMP);
    expect(execution.status).toBe('failed');
    expect(execution.error).toBe('wire down');
    expect(recorded).toEqual([expect.objectContaining({ status: 'error', error: 'wire down' })]);
  });

  it('every sink failing is a failed execution', async () => {
    const { orchestrator } = wire({ gather: items, sinks: [badSink, throwingSink] });
    const execution = await orchestrator.executeJob(job, 'e2', false, TIMESTAMP);
    expect(execution.status).toBe('failed');
    expect(execution.error).toMatch(/every sink failed/);
  });

  it('one sink succeeding is a successful execution', async () => {
    const { orchestrator } = wire({ gather: items, sinks: [throwingSink, okSink] });
    const execution = await orchestrator.executeJob(job, 'e3', false, TIMESTAMP);
    expect(execution.status).toBe('success');
  });

  it('empty input is a successful execution', async () => {
    const { orchestrator, recorded } = wire({ gather: async () => ({ items: [] }), sinks: [okSink] });
    const execution = await orchestrator.executeJob(job, 'e4', false, TIMESTAMP);
    expect(execution.status).toBe('success');
    expect(recorded).toEqual([expect.objectContaining({ status: 'empty' })]);
  });

  it('the manual run still resolves with the error result', async () => {
    const { service } = wire({ gather: async () => { throw new Error('wire down'); }, sinks: [okSink] });
    await expect(service.run(job.id)).resolves.toEqual({ status: 'error', sourceCounts: {}, error: 'wire down' });
    const allFail = wire({ gather: items, sinks: [badSink] });
    await expect(allFail.service.run(job.id)).resolves.toMatchObject({ status: 'error', sinkResults: [{ status: 'error' }] });
  });
});
