import { describe, expect, it, vi } from 'vitest';
import { SchedulerOrchestrator } from './SchedulerOrchestrator.mjs';

describe('SchedulerOrchestrator application dispatch', () => {
  it('dispatches a job by its id, ignoring an old module reference', async () => {
    const applicationExecutor = {
      canHandle: vi.fn().mockReturnValue(true),
      execute: vi.fn().mockResolvedValue({ status: 'success' }),
    };
    const orchestrator = new SchedulerOrchestrator({
      schedulerService: {},
      timestampCodec: { format: String },
      newExecutionId: () => 'execution-id',
      scheduler: { withDeadline: (work) => work },
      jobStore: {},
      stateStore: {},
      harvesterExecutor: { canHandle: () => false },
      applicationExecutor,
    });
    const job = {
      id: 'budget',
      name: 'Buxfer Budget Sync',
      module: '../lib/budget.mjs',
      timeout: 30_000,
      options: { skipCategorization: true },
    };

    const execution = await orchestrator.executeJob(
      job,
      'execution-id',
      false,
      '2026-08-30T12:00:00.000Z',
    );

    expect(execution.status).toBe('success');
    expect(applicationExecutor.execute).toHaveBeenCalledWith(
      'budget',
      { skipCategorization: true },
      { executionId: 'execution-id' },
    );
  });
  it('fails a job no executor claims, and never loads code named in configuration', async () => {
    const orchestrator = new SchedulerOrchestrator({
      schedulerService: {}, timestampCodec: { format: String }, newExecutionId: () => 'execution-id',
      scheduler: { withDeadline: (work) => work }, jobStore: {}, stateStore: {},
    });
    globalThis.jobModuleRan = false;
    const module = 'data:text/javascript,globalThis.jobModuleRan = true; export default () => {}';
    const execution = await orchestrator.executeJob({ id: 'mystery', name: 'Mystery', module, timeout: 1000 }, 'execution-id', true, '2026-08-30T12:00:00.000Z');
    expect(execution.status).toBe('failed');
    expect(JSON.stringify(execution)).toContain('mystery');
    expect(globalThis.jobModuleRan).toBe(false);
    delete globalThis.jobModuleRan;
  });
});
