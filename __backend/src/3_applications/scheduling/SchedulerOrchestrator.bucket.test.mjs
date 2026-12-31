// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SchedulerOrchestrator } from './SchedulerOrchestrator.mjs';

describe('SchedulerOrchestrator bucket run', () => {
  it('runs every job in the bucket, including ones never run before', async () => {
    const saveState = vi.fn(async () => {});
    const execute = vi.fn(async () => {});
    const orchestrator = new SchedulerOrchestrator({
      schedulerService: { computeNextRun: () => new Date(0) },
      timestampCodec: { format: date => date.toISOString() },
      newExecutionId: () => 'execution-id',
      scheduler: { withDeadline: work => work },
      jobStore: { loadJobs: async () => [{ id: 'first', bucket: 'hourly' }, { id: 'second', bucket: 'hourly' }] },
      stateStore: { loadStates: async () => new Map(), saveState },
      applicationExecutor: { canHandle: () => true, execute },
    });

    const executions = await orchestrator.runBucket('hourly');

    expect(executions.map(e => e.status)).toEqual(['success', 'success']);
    expect(saveState.mock.calls.map(([id, state]) => [id, state.status])).toEqual([['first', 'success'], ['second', 'success']]);
  });
});
